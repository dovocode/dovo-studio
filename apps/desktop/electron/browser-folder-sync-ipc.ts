import { BrowserWindow, dialog, ipcMain, safeStorage } from 'electron'
import { Schema } from 'effect'
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  asSecret,
  browserWebLink,
  createHlcClock,
  deriveSyncKeyHierarchy,
  formatHlc,
  generateRecoveryPhrase,
  reveal,
  validateRecoveryPhrase,
  type BrowserFolderSyncCommand,
  type BrowserFolderSyncStatus,
  type SyncPlaintextRecord,
} from '@dovo/protocol'
import { createFolderSyncAdapter } from './browser-folder-sync.js'
import { trustedRendererUrl } from './renderer-trust.js'

type SyncedRecordState = {
  digest: string
  hlc: string
  deleted?: boolean
  localId?: string
  pendingImport?: string
}

type StoredFolderSyncConfig = {
  enabled: boolean
  folderPath: string | null
  deviceId: string
  nextSeq: number
  phraseCipherBase64?: string
  phrasePlainFallback?: string
  lastSyncedAt: number | null
  lastMergedCount: number
  syncedRecords?: Record<string, SyncedRecordState>
}

function stableSyncDigest(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return ''
  }
}

const isBookmark = Schema.is(
  Schema.Struct({
    url: Schema.String,
    title: Schema.String,
    folder: Schema.optional(Schema.String),
  }),
)

function bookmarkKey(payload: unknown) {
  return isBookmark(payload) ? JSON.stringify(browserWebLink(payload)) : undefined
}

function bindBookmarkIds(
  bookmarks: Extract<BrowserFolderSyncCommand, { action: 'sync-now' }>['bookmarks'],
  prevSynced: Record<string, SyncedRecordState>,
) {
  // The renderer imports a new link into its selected profile with a fresh local ID.
  // Bind that ID once, without exporting the receiving profile back to the sender.
  const localIds = new Set(bookmarks.map((item) => item.id))
  const aliases = new Map<string, string>()
  const pending = new Map<string, string>()
  for (const [key, prev] of Object.entries(prevSynced)) {
    if (!key.startsWith('bookmarks:') || prev.deleted) continue
    const id = key.slice('bookmarks:'.length)
    if (localIds.has(id)) continue
    if (prev.localId) aliases.set(prev.localId, id)
    if (prev.pendingImport) pending.set(prev.pendingImport, id)
  }
  const bySyncId = new Map<string, (typeof bookmarks)[number]>()
  const canonical = bookmarks.map((item) => {
    const link = bookmarkKey(item.payload)
    const imported =
      link && !aliases.has(item.id) && !prevSynced['bookmarks:' + item.id]
        ? pending.get(link)
        : undefined
    const id = aliases.get(item.id) ?? imported ?? item.id
    if (imported && link) pending.delete(link)
    bySyncId.set(id, item)
    if (id === item.id || !isBookmark(item.payload)) return item
    let previous: unknown
    try {
      previous = JSON.parse(prevSynced['bookmarks:' + id]!.digest)
    } catch {
      throw new Error('Cannot read the previous bookmark. Check the folder sync configuration.')
    }
    return {
      ...item,
      id,
      payload:
        isBookmark(previous) && link !== bookmarkKey(previous)
          ? { ...previous, folder: undefined, ...browserWebLink(item.payload), id }
          : previous,
    }
  })
  return { canonical, bySyncId }
}

function atomicWritePrivateJson(targetPath: string, value: unknown) {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  const fd = openSync(tmpPath, 'wx', 0o600)
  try {
    writeSync(fd, JSON.stringify(value, null, 2), 0, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmpPath, targetPath)
}

function protectPhrase(
  phrase: string,
): Pick<StoredFolderSyncConfig, 'phraseCipherBase64' | 'phrasePlainFallback'> {
  try {
    if (safeStorage?.isEncryptionAvailable?.()) {
      return { phraseCipherBase64: safeStorage.encryptString(phrase).toString('base64') }
    }
  } catch {
    /* Fall back to 0600 local-only file storage when OS keychain is unavailable. */
  }
  return { phrasePlainFallback: phrase }
}

function unprotectPhrase(config: StoredFolderSyncConfig): string | null {
  if (config.phraseCipherBase64) {
    try {
      if (safeStorage?.isEncryptionAvailable?.()) {
        return safeStorage.decryptString(Buffer.from(config.phraseCipherBase64, 'base64'))
      }
    } catch {
      return null
    }
  }
  return config.phrasePlainFallback ?? null
}

function loadConfig(configPath: string): StoredFolderSyncConfig {
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Partial<StoredFolderSyncConfig>
      return {
        enabled: Boolean(parsed.enabled),
        folderPath: typeof parsed.folderPath === 'string' ? parsed.folderPath : null,
        deviceId:
          typeof parsed.deviceId === 'string' && parsed.deviceId ? parsed.deviceId : randomUUID(),
        nextSeq:
          typeof parsed.nextSeq === 'number' &&
          Number.isSafeInteger(parsed.nextSeq) &&
          parsed.nextSeq >= 0
            ? parsed.nextSeq
            : 0,
        ...(parsed.phraseCipherBase64 ? { phraseCipherBase64: parsed.phraseCipherBase64 } : {}),
        ...(parsed.phrasePlainFallback ? { phrasePlainFallback: parsed.phrasePlainFallback } : {}),
        lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : null,
        lastMergedCount: typeof parsed.lastMergedCount === 'number' ? parsed.lastMergedCount : 0,
        ...(parsed.syncedRecords && typeof parsed.syncedRecords === 'object'
          ? { syncedRecords: parsed.syncedRecords }
          : {}),
      }
    } catch {
      /* Start clean on corrupted config without crashing startup. */
    }
  }
  return {
    enabled: false,
    folderPath: null,
    deviceId: randomUUID(),
    nextSeq: 0,
    lastSyncedAt: null,
    lastMergedCount: 0,
  }
}

function toStatus(config: StoredFolderSyncConfig): BrowserFolderSyncStatus {
  return {
    enabled: config.enabled,
    folderPath: config.folderPath,
    hasPhrase: Boolean(config.phraseCipherBase64 || config.phrasePlainFallback),
    lastSyncedAt: config.lastSyncedAt,
    lastMergedCount: config.lastMergedCount,
    deviceId: config.deviceId,
  }
}

/** Register the `browser:folder-sync` IPC channel for zero-knowledge Encrypted Sync v2 folder sync. */
export function registerBrowserFolderSyncIpc(rendererTarget: string, dataDirectory: string) {
  const configPath = join(dataDirectory, 'browser-folder-sync.json')
  let config = loadConfig(configPath)
  let clock = createHlcClock(config.deviceId)

  const saveConfig = () => {
    atomicWritePrivateJson(configPath, config)
  }

  ipcMain.handle('browser:folder-sync', async (event, raw: unknown) => {
    const senderUrl = event.senderFrame?.url ?? ''
    if (!trustedRendererUrl(senderUrl, rendererTarget, process.env.VITE_DEV_SERVER_URL)) {
      throw new Error('Untrusted browser folder-sync caller.')
    }
    if (!raw || typeof raw !== 'object' || !('action' in raw)) {
      throw new Error('Invalid browser folder-sync request.')
    }
    const command = raw as BrowserFolderSyncCommand

    switch (command.action) {
      case 'status':
        return toStatus(config)

      case 'generate-phrase':
        return { phrase: reveal(await generateRecoveryPhrase()) }

      case 'pick-folder': {
        const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined
        const selection = owner
          ? await dialog.showOpenDialog(owner, {
              title: 'Choose encrypted browser sync folder',
              properties: ['openDirectory', 'createDirectory'],
            })
          : await dialog.showOpenDialog({
              title: 'Choose encrypted browser sync folder',
              properties: ['openDirectory', 'createDirectory'],
            })
        if (selection.canceled || !selection.filePaths.length) {
          return { folderPath: null }
        }
        return { folderPath: selection.filePaths[0] ?? null }
      }

      case 'configure': {
        let nextProtected: Pick<
          StoredFolderSyncConfig,
          'phraseCipherBase64' | 'phrasePlainFallback'
        > = {
          ...(config.phraseCipherBase64 ? { phraseCipherBase64: config.phraseCipherBase64 } : {}),
          ...(config.phrasePlainFallback
            ? { phrasePlainFallback: config.phrasePlainFallback }
            : {}),
        }
        if (typeof command.phrase === 'string' && command.phrase.trim() !== '') {
          const check = await validateRecoveryPhrase(command.phrase)
          if (!check.ok) {
            throw new Error(check.reason)
          }
          nextProtected = protectPhrase(command.phrase.trim())
        }
        const folderPath = command.folderPath?.trim() || null
        if (
          command.enabled &&
          (!folderPath || (!nextProtected.phraseCipherBase64 && !nextProtected.phrasePlainFallback))
        ) {
          throw new Error(
            'Choose a sync folder and enter a valid recovery phrase before enabling sync.',
          )
        }
        config = {
          enabled: Boolean(command.enabled),
          folderPath,
          deviceId: config.deviceId,
          nextSeq: config.nextSeq,
          ...nextProtected,
          lastSyncedAt: config.lastSyncedAt,
          lastMergedCount: config.lastMergedCount,
          ...(config.syncedRecords ? { syncedRecords: config.syncedRecords } : {}),
        }
        saveConfig()
        return toStatus(config)
      }

      case 'disable': {
        config = { ...config, enabled: false }
        saveConfig()
        return toStatus(config)
      }

      case 'sync-now': {
        if (!config.enabled || !config.folderPath) {
          throw new Error('Enable folder sync and choose a folder before syncing.')
        }
        const phrase = unprotectPhrase(config)
        if (!phrase) {
          throw new Error('Recovery phrase is unavailable. Re-enter your recovery phrase.')
        }
        const keys = await deriveSyncKeyHierarchy(asSecret(phrase, 'sync-recovery-phrase'))
        const adapter = createFolderSyncAdapter(config.folderPath, keys)

        // Pull and merge remote state FIRST so local stale items never overwrite newer remote
        // edits or remote tombstones with freshly ticked HLC timestamps.
        const remoteOutcome = await adapter.pullAndMerge<unknown>(new Map())
        for (const record of remoteOutcome.records.values()) {
          try {
            clock.receive(record.hlc)
          } catch {
            /* Ignore remote HLC drift errors; mergeSealedSyncEnvelopes already vetted them. */
          }
        }

        const prevSynced = config.syncedRecords ?? {}
        const currentMap = new Map<string, SyncPlaintextRecord<unknown>>(remoteOutcome.records)
        const reconcileScope = async (
          scope: 'bookmarks' | 'pins',
          items: Array<{ id: string; payload: unknown; deleted?: boolean; updatedAt?: number }>,
        ) => {
          const seenKeys = new Set<string>()
          for (const item of items) {
            const key = `${scope}:${item.id}`
            seenKeys.add(key)
            const digest = stableSyncDigest(item.payload)
            const prev = prevSynced[key]
            const remote = remoteOutcome.records.get(key)
            if (item.deleted) {
              if (!remote || remote.kind !== 'tombstone') {
                const hlc = formatHlc(clock.tick())
                const seq = ++config.nextSeq
                const record: SyncPlaintextRecord<unknown> = {
                  id: item.id,
                  scope,
                  kind: 'tombstone',
                  hlc,
                  deviceId: config.deviceId,
                  seq,
                  data: item.payload,
                }
                currentMap.set(key, record)
                await adapter.pushRecord(record)
              }
              continue
            }
            // If this local record has not changed since the last sync, let remote edits or
            // remote tombstones win rather than resurrecting or overwriting them.
            if (prev && !prev.deleted && prev.digest === digest && remote) {
              continue
            }
            // If remote already holds the exact same live payload, skip redundant push.
            if (
              !prev &&
              remote &&
              remote.kind === 'record' &&
              stableSyncDigest(remote.data) === digest
            ) {
              continue
            }
            const hlc = formatHlc(clock.tick())
            const seq = ++config.nextSeq
            const record: SyncPlaintextRecord<unknown> = {
              id: item.id,
              scope,
              kind: 'record',
              hlc,
              deviceId: config.deviceId,
              seq,
              data: item.payload,
            }
            currentMap.set(key, record)
            await adapter.pushRecord(record)
          }

          // Emit tombstones for previously synced records that were removed locally, unless
          // remote already tombstoned them or concurrently updated them after our last sync.
          const prefix = `${scope}:`
          for (const [key, prev] of Object.entries(prevSynced)) {
            if (!key.startsWith(prefix) || prev.deleted || seenKeys.has(key)) continue
            // An unconfirmed import may have been skipped by the profile's duplicate filter.
            if (prev.pendingImport && !prev.localId) continue
            const remote = remoteOutcome.records.get(key)
            if (remote?.kind === 'tombstone') continue
            if (remote && remote.hlc !== prev.hlc) continue
            const id = key.slice(prefix.length)
            const hlc = formatHlc(clock.tick())
            const seq = ++config.nextSeq
            const tombstone: SyncPlaintextRecord<unknown> = {
              id,
              scope,
              kind: 'tombstone',
              hlc,
              deviceId: config.deviceId,
              seq,
              data: null,
            }
            currentMap.set(key, tombstone)
            await adapter.pushRecord(tombstone)
          }
        }

        const { canonical, bySyncId } = bindBookmarkIds(command.bookmarks ?? [], prevSynced)
        await reconcileScope('bookmarks', canonical)
        await reconcileScope('pins', command.pins ?? [])

        const outcome = await adapter.pullAndMerge<unknown>(currentMap)
        const mergedBookmarks: Array<{ id: string; payload: unknown; deleted: boolean }> = []
        const mergedPins: Array<{ id: string; payload: unknown; deleted: boolean }> = []
        const nextSynced: Record<string, SyncedRecordState> = {}
        for (const [key, record] of outcome.records.entries()) {
          nextSynced[key] = {
            digest: stableSyncDigest(record.data),
            hlc: record.hlc,
            ...(record.kind === 'tombstone' ? { deleted: true } : {}),
          }
          if (record.scope === 'bookmarks') {
            const local = bySyncId.get(record.id)
            if (record.kind === 'tombstone') {
              mergedBookmarks.push({ id: local?.id ?? record.id, payload: null, deleted: true })
              continue
            }
            const link = bookmarkKey(record.data)
            if (!link) continue
            if (local) {
              nextSynced[key]!.localId = local.id
              if (bookmarkKey(local.payload) === link) continue
              mergedBookmarks.push({ id: local.id, payload: null, deleted: true })
            }
            nextSynced[key]!.pendingImport = link
            mergedBookmarks.push({ id: record.id, payload: record.data, deleted: false })
          } else if (record.scope === 'pins') {
            mergedPins.push({
              id: record.id,
              payload: record.data,
              deleted: record.kind === 'tombstone',
            })
          }
        }

        config = {
          ...config,
          lastSyncedAt: Date.now(),
          lastMergedCount: outcome.records.size,
          syncedRecords: nextSynced,
        }
        saveConfig()
        return {
          ok: true,
          status: toStatus(config),
          merged: {
            bookmarks: mergedBookmarks,
            pins: mergedPins,
          },
          rejectedCount: outcome.rejected.length,
          malformedFiles: outcome.malformedFiles,
        }
      }

      default:
        throw new Error('Unsupported browser folder-sync action.')
    }
  })

  return {
    dispose: () => {
      ipcMain.removeHandler('browser:folder-sync')
    },
  }
}
