import {
  clipboardAutoPassphrase,
  clipboardResultSchema,
  deriveClipboardVaultMaterial,
  deviceSyncKeySchema,
  openSharedClipboardEnvelope,
  randomUUID,
  runtimeComputerName,
  sealSharedClipboardClip,
  type ClipboardCipherBridge,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import type { Schema } from 'effect'
import { Platform } from 'react-native'
import {
  createNativeClipboardCipher,
  readKeyboardClipboardHistory,
  readKeyboardClipboardSyncState,
  writeKeyboardClipboardHistory,
  writeKeyboardClipboardSyncState,
  type KeyboardClipboardSyncState,
} from './keyboard-native'
import { KEYBOARD_CLIPBOARD_MAX_ITEMS, type KeyboardClipboardEntry } from './keyboard-store'

export type RuntimeRequestFn = <T extends Schema.Codec<unknown, unknown>>(
  profile: RuntimeProfile,
  path: string,
  input: unknown,
  schema: T,
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE',
) => Promise<T['Type']>

export type ClipboardSyncRuntimeOption = {
  readonly profile: RuntimeProfile
  readonly runtimeId: string
  readonly name: string
  readonly online: boolean
  readonly supportsAutoSync: boolean
  readonly supportsEncryptedClipboard: boolean
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function listClipboardSyncRuntimes(
  profiles: readonly RuntimeProfile[],
  overviews: readonly RuntimeOverview[],
): readonly ClipboardSyncRuntimeOption[] {
  return profiles.map((profile) => {
    const overview = overviews.find((item) => item.profile.id === profile.id)
    const snapshot = overview?.snapshot
    const runtimeId = snapshot?.runtimeId ?? profile.connection.runtimeId ?? ''
    const name = runtimeComputerName({ profile, snapshot })
    return {
      profile,
      runtimeId,
      name,
      online: Boolean(overview?.connected),
      supportsEncryptedClipboard:
        snapshot?.encryptedClipboardSupported === true && Boolean(runtimeId),
      supportsAutoSync:
        snapshot?.encryptedClipboardSupported === true &&
        snapshot?.deviceSyncKeySupported === true &&
        Boolean(runtimeId),
    }
  })
}

function defaultDeviceLabel(): string {
  return Platform.OS === 'android' ? 'Android' : 'iPhone'
}

export function resolveProfileEndpoint(profile: RuntimeProfile): string {
  const raw = profile.connection.address.trim()
  return raw.endsWith('/') ? raw.slice(0, -1) : raw
}

export async function enableClipboardSharing(options: {
  readonly profile: RuntimeProfile
  readonly runtimeId: string
  readonly runtimeName: string
  readonly autoShare: boolean
  readonly retentionDays?: 1 | 7 | 30
  readonly passphrase?: string
  readonly readRuntime: RuntimeRequestFn
}): Promise<KeyboardClipboardSyncState> {
  const customPass = options.passphrase?.trim() ?? ''
  let secret = customPass
  if (!secret) {
    const { key } = await options.readRuntime(
      options.profile,
      '/api/device-sync-key',
      undefined,
      deviceSyncKeySchema,
      'GET',
    )
    secret = clipboardAutoPassphrase(key)
  }
  const material = await deriveClipboardVaultMaterial(secret, options.runtimeId)
  const state: KeyboardClipboardSyncState = {
    enabled: true,
    autoShare: options.autoShare,
    runtimeId: options.runtimeId,
    runtimeName: options.runtimeName,
    endpoint: resolveProfileEndpoint(options.profile),
    token: options.profile.connection.token,
    vault: material.vault,
    keyBase64: material.keyBase64,
    deviceLabel: defaultDeviceLabel(),
    retentionDays: options.retentionDays ?? 7,
    pendingRemove: [],
    lastSyncedAt: new Date().toISOString(),
  }
  await writeKeyboardClipboardSyncState(state)
  return state
}

export async function disableClipboardSharing(): Promise<KeyboardClipboardSyncState | null> {
  const current = await readKeyboardClipboardSyncState()
  if (!current) return null
  const next: KeyboardClipboardSyncState = {
    ...current,
    enabled: false,
  }
  await writeKeyboardClipboardSyncState(next)
  return next
}

/** Saves a removal before the request, so an offline computer still removes the clip later. */
export async function queueClipboardRemoval(
  id: string,
): Promise<KeyboardClipboardSyncState | null> {
  const current = await readKeyboardClipboardSyncState()
  if (!current?.enabled || current.pendingRemove.includes(id)) return current
  const next = { ...current, pendingRemove: [...current.pendingRemove, id] }
  await writeKeyboardClipboardSyncState(next)
  return next
}

export function mergeSyncedClipboardEntries(
  current: readonly KeyboardClipboardEntry[],
  pulled: readonly KeyboardClipboardEntry[],
  pushedIdMap: ReadonlyMap<string, string>,
  deviceLabel: string,
): readonly KeyboardClipboardEntry[] {
  const updatedCurrent = current.map((entry) => {
    const mappedId = pushedIdMap.get(entry.id)
    if (!mappedId) return entry
    return {
      ...entry,
      id: mappedId,
      source: 'synced' as const,
      sourceLabel: entry.sourceLabel ?? deviceLabel,
    }
  })
  const pinnedTexts = new Set(updatedCurrent.filter((item) => item.pinned).map((item) => item.text))
  const seenSyncedTexts = new Set<string>()
  const synced: KeyboardClipboardEntry[] = []
  for (const item of pulled) {
    const text = item.text.trim()
    if (!text || seenSyncedTexts.has(text)) continue
    seenSyncedTexts.add(text)
    synced.push({
      ...item,
      text,
      source: 'synced',
      pinned: pinnedTexts.has(text),
    })
  }
  const localOnly = updatedCurrent.filter(
    (item) => item.source !== 'synced' && !seenSyncedTexts.has(item.text),
  )
  const combined = [...synced, ...localOnly].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.updatedAt.localeCompare(a.updatedAt)
  })
  if (combined.length <= KEYBOARD_CLIPBOARD_MAX_ITEMS) return combined
  const pinned = combined.filter((item) => item.pinned).slice(0, KEYBOARD_CLIPBOARD_MAX_ITEMS)
  const unpinned = combined
    .filter((item) => !item.pinned)
    .slice(0, Math.max(0, KEYBOARD_CLIPBOARD_MAX_ITEMS - pinned.length))
  return [...pinned, ...unpinned]
}

export async function exchangeClipboardHistory(options: {
  readonly profile: RuntimeProfile
  readonly syncState: KeyboardClipboardSyncState
  readonly readRuntime: RuntimeRequestFn
  readonly pushEntries?: readonly KeyboardClipboardEntry[]
  readonly cipher?: ClipboardCipherBridge | null
  readonly nowMs?: number
}): Promise<{
  readonly entries: readonly KeyboardClipboardEntry[]
  readonly syncState: KeyboardClipboardSyncState
}> {
  const cipher = options.cipher ?? createNativeClipboardCipher()
  if (!cipher) {
    throw new Error('Clipboard encryption is unavailable on this device.')
  }
  const sync = options.syncState
  const nowMs = options.nowMs ?? Date.now()
  const ttlMs = sync.retentionDays * 86_400_000
  const removeIds = sync.pendingRemove.filter((id) => UUID_PATTERN.test(id)).slice(0, 200)

  const pushedIdMap = new Map<string, string>()
  const add = []
  for (const entry of (options.pushEntries ?? []).slice(0, 25)) {
    const id = UUID_PATTERN.test(entry.id) ? entry.id.toLowerCase() : randomUUID().toLowerCase()
    const createdMs = Number.isFinite(Date.parse(entry.createdAt))
      ? Date.parse(entry.createdAt)
      : nowMs
    const envelope = await sealSharedClipboardClip(cipher, sync.keyBase64, sync.vault, {
      id,
      expires: nowMs + ttlMs,
      text: entry.text.slice(0, 8000),
      source: (entry.sourceLabel ?? sync.deviceLabel).slice(0, 256),
      created: Math.trunc(createdMs),
    })
    add.push(envelope)
    pushedIdMap.set(entry.id, id)
  }

  const result = await options.readRuntime(
    options.profile,
    '/api/desktop/clipboard',
    {
      vault: sync.vault,
      cursor: add.length === 0 && removeIds.length === 0 ? sync.cursor : undefined,
      add,
      remove: removeIds,
    },
    clipboardResultSchema,
    'POST',
  )

  // A clip can be deleted while this request runs. Keep its removal and hide its old copy.
  const latest = await readKeyboardClipboardSyncState()
  const pendingRemove = [
    ...new Set([
      ...sync.pendingRemove,
      ...(latest?.vault === sync.vault ? latest.pendingRemove : []),
    ]),
  ].filter((id) => !removeIds.includes(id))
  const nextSyncState: KeyboardClipboardSyncState = {
    ...sync,
    endpoint: resolveProfileEndpoint(options.profile),
    token: options.profile.connection.token,
    cursor: result.cursor,
    pendingRemove,
    lastSyncedAt: new Date(nowMs).toISOString(),
  }
  await writeKeyboardClipboardSyncState(nextSyncState)

  const current = await readKeyboardClipboardHistory()
  if (result.entries) {
    const pulled: KeyboardClipboardEntry[] = []
    for (const env of result.entries) {
      if (pendingRemove.includes(env.id)) continue
      try {
        const opened = await openSharedClipboardEnvelope(cipher, sync.keyBase64, sync.vault, env)
        const iso = new Date(opened.created).toISOString()
        pulled.push({
          id: opened.id,
          text: opened.text,
          source: 'synced',
          sourceLabel: opened.source || sync.runtimeName,
          pinned: false,
          createdAt: iso,
          updatedAt: iso,
        })
      } catch {
        // Ignore entries encrypted with another key or corrupted envelopes.
      }
    }
    const merged = mergeSyncedClipboardEntries(current, pulled, pushedIdMap, sync.deviceLabel)
    await writeKeyboardClipboardHistory(merged)
    return { entries: merged, syncState: nextSyncState }
  }

  if (pushedIdMap.size > 0) {
    const updated = current.map((item) => {
      const mappedId = pushedIdMap.get(item.id)
      if (!mappedId) return item
      return {
        ...item,
        id: mappedId,
        source: 'synced' as const,
        sourceLabel: item.sourceLabel ?? sync.deviceLabel,
      }
    })
    await writeKeyboardClipboardHistory(updated)
    return { entries: updated, syncState: nextSyncState }
  }

  return { entries: current, syncState: nextSyncState }
}
