import { createWebCryptoClipboardCipher, type ClipboardCipherBridge } from '@dovo/protocol'
import { requireOptionalNativeModule } from 'expo'
import { Linking, Platform } from 'react-native'
import {
  DEFAULT_KEYBOARD_CONFIG,
  parseClipboardHistory,
  parseKeyboardConfig,
  parseSnippets,
  type KeyboardClipboardEntry,
  type KeyboardConfig,
  type KeyboardPendingDictation,
  type KeyboardRuntimeCatalog,
  type KeyboardSnippet,
} from './keyboard-store'

export type NativeKeyboardStatus = {
  readonly supported: boolean
  readonly enabled: boolean
  readonly fullAccessLikely: boolean
  readonly active?: boolean
  readonly platform: 'ios' | 'android' | 'web'
}

type DovoKeyboardNativeModule = {
  readFile(name: string): Promise<string | null>
  writeFile(name: string, content: string): Promise<boolean>
  getStatus(): Promise<{
    enabled?: boolean
    fullAccessLikely?: boolean
    active?: boolean
  }>
  openKeyboardSettings(): Promise<boolean>
  showInputMethodPicker?: () => Promise<boolean>
  sealClipboardClip?: (
    keyBase64: string,
    vault: string,
    id: string,
    expires: number,
    payloadJson: string,
  ) => Promise<string>
  openClipboardClip?: (
    keyBase64: string,
    vault: string,
    id: string,
    expires: number,
    ciphertext: string,
  ) => Promise<string>
}

export type KeyboardClipboardSyncState = {
  readonly enabled: boolean
  readonly autoShare: boolean
  readonly runtimeId: string
  readonly runtimeName: string
  readonly endpoint: string
  readonly token: string
  readonly vault: string
  readonly keyBase64: string
  readonly cursor?: string
  readonly deviceLabel: string
  readonly retentionDays: 1 | 7 | 30
  readonly pendingRemove: readonly string[]
  readonly lastSyncedAt?: string
}

const nativeKeyboard = requireOptionalNativeModule<DovoKeyboardNativeModule>('DovoKeyboard')

const FILE_NAMES = {
  clipboardHistory: 'clipboard-history.json',
  clipboardSync: 'clipboard-sync.json',
  snippets: 'snippets.json',
  config: 'config.json',
  catalog: 'catalog.json',
  pendingDictation: 'pending-dictation.json',
  userPredictions: 'user-predictions.json',
} as const

// In-memory fallback for web, Storybook, or dev clients built before adding the native module.
const memoryStore = new Map<string, string>()

async function readStoreFile(name: string): Promise<string | null> {
  if (nativeKeyboard?.readFile) {
    try {
      return await nativeKeyboard.readFile(name)
    } catch {
      return memoryStore.get(name) ?? null
    }
  }
  return memoryStore.get(name) ?? null
}

async function writeStoreFile(name: string, content: string): Promise<void> {
  memoryStore.set(name, content)
  if (nativeKeyboard?.writeFile) {
    try {
      await nativeKeyboard.writeFile(name, content)
    } catch {
      // Keep the in-memory copy if shared container storage is unavailable (e.g. Simulator tests).
    }
  }
}

export async function getKeyboardStatus(): Promise<NativeKeyboardStatus> {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web'
  if (!nativeKeyboard?.getStatus) {
    return {
      supported: platform !== 'web',
      enabled: false,
      fullAccessLikely: platform === 'android',
      platform,
    }
  }
  try {
    const status = await nativeKeyboard.getStatus()
    return {
      supported: true,
      enabled: Boolean(status.enabled),
      fullAccessLikely: Boolean(status.fullAccessLikely),
      active: status.active,
      platform,
    }
  } catch {
    return {
      supported: platform !== 'web',
      enabled: false,
      fullAccessLikely: false,
      platform,
    }
  }
}

export async function openSystemKeyboardSettings(): Promise<void> {
  if (nativeKeyboard?.openKeyboardSettings) {
    const opened = await nativeKeyboard.openKeyboardSettings()
    if (opened) return
  }
  if (Platform.OS === 'ios') {
    await Linking.openSettings()
  }
}

export async function showAndroidInputMethodPicker(): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeKeyboard?.showInputMethodPicker) return false
  try {
    return await nativeKeyboard.showInputMethodPicker()
  } catch {
    return false
  }
}

export async function readKeyboardConfig(): Promise<KeyboardConfig> {
  return parseKeyboardConfig(await readStoreFile(FILE_NAMES.config))
}

export async function writeKeyboardConfig(config: KeyboardConfig): Promise<void> {
  await writeStoreFile(FILE_NAMES.config, JSON.stringify(config))
}

export async function readKeyboardClipboardHistory(): Promise<readonly KeyboardClipboardEntry[]> {
  return parseClipboardHistory(await readStoreFile(FILE_NAMES.clipboardHistory))
}

export async function writeKeyboardClipboardHistory(
  entries: readonly KeyboardClipboardEntry[],
): Promise<void> {
  await writeStoreFile(FILE_NAMES.clipboardHistory, JSON.stringify(entries))
}

export async function readKeyboardSnippets(): Promise<readonly KeyboardSnippet[]> {
  return parseSnippets(await readStoreFile(FILE_NAMES.snippets))
}

let snippetUpdates: Promise<unknown> = Promise.resolve()

/** Keyboard settings and the saved prompt sync write the same file, so updates run one at a time. */
export function updateKeyboardSnippets(
  update: (snippets: readonly KeyboardSnippet[]) => readonly KeyboardSnippet[],
): Promise<readonly KeyboardSnippet[]> {
  const operation = snippetUpdates.then(async () => {
    const current = await readKeyboardSnippets()
    const next = update(current)
    if (JSON.stringify(next) !== JSON.stringify(current))
      await writeStoreFile(FILE_NAMES.snippets, JSON.stringify(next))
    return next
  })
  snippetUpdates = operation.catch(() => undefined)
  return operation
}

export async function writeKeyboardCatalog(catalog: KeyboardRuntimeCatalog): Promise<void> {
  await writeStoreFile(FILE_NAMES.catalog, JSON.stringify(catalog))
}

export async function writePendingKeyboardDictation(
  dictation: KeyboardPendingDictation | null,
): Promise<void> {
  await writeStoreFile(FILE_NAMES.pendingDictation, dictation ? JSON.stringify(dictation) : '')
}

export async function clearLearnedKeyboardPredictions(): Promise<void> {
  await writeStoreFile(
    FILE_NAMES.userPredictions,
    JSON.stringify({
      version: 1,
      unigrams: {},
      bigrams: {},
      sentenceStarters: {},
      rejectedAutoCorrections: [],
    }),
  )
}

export async function readKeyboardClipboardSyncState(): Promise<KeyboardClipboardSyncState | null> {
  const raw = await readStoreFile(FILE_NAMES.clipboardSync)
  if (!raw || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as Partial<KeyboardClipboardSyncState>
    if (!parsed || typeof parsed !== 'object') return null
    const days =
      parsed.retentionDays === 1 || parsed.retentionDays === 30 ? parsed.retentionDays : 7
    return {
      enabled: parsed.enabled === true,
      autoShare: parsed.autoShare !== false,
      runtimeId: typeof parsed.runtimeId === 'string' ? parsed.runtimeId : '',
      runtimeName: typeof parsed.runtimeName === 'string' ? parsed.runtimeName : '',
      endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : '',
      token: typeof parsed.token === 'string' ? parsed.token : '',
      vault: typeof parsed.vault === 'string' ? parsed.vault : '',
      keyBase64: typeof parsed.keyBase64 === 'string' ? parsed.keyBase64 : '',
      cursor: typeof parsed.cursor === 'string' && parsed.cursor ? parsed.cursor : undefined,
      deviceLabel:
        typeof parsed.deviceLabel === 'string' && parsed.deviceLabel.trim()
          ? parsed.deviceLabel.trim()
          : Platform.OS === 'android'
            ? 'Android'
            : 'iPhone',
      retentionDays: days,
      pendingRemove: Array.isArray(parsed.pendingRemove)
        ? parsed.pendingRemove.filter((item): item is string => typeof item === 'string')
        : [],
      lastSyncedAt:
        typeof parsed.lastSyncedAt === 'string' && parsed.lastSyncedAt
          ? parsed.lastSyncedAt
          : undefined,
    }
  } catch {
    return null
  }
}

export async function writeKeyboardClipboardSyncState(
  state: KeyboardClipboardSyncState | null,
): Promise<void> {
  await writeStoreFile(FILE_NAMES.clipboardSync, state ? JSON.stringify(state) : '')
}

export function createNativeClipboardCipher(): ClipboardCipherBridge | null {
  if (nativeKeyboard?.sealClipboardClip && nativeKeyboard?.openClipboardClip) {
    const seal = nativeKeyboard.sealClipboardClip
    const open = nativeKeyboard.openClipboardClip
    return {
      seal: ({ keyBase64, vault, id, expires, payloadJson }) =>
        seal(keyBase64, vault, id, expires, payloadJson),
      open: ({ keyBase64, vault, id, expires, ciphertext }) =>
        open(keyBase64, vault, id, expires, ciphertext),
    }
  }
  return createWebCryptoClipboardCipher()
}

export function defaultKeyboardConfig(): KeyboardConfig {
  return DEFAULT_KEYBOARD_CONFIG
}
