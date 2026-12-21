import { BrowserWindow, dialog, ipcMain, safeStorage } from 'electron'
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

type StoredFolderSyncConfig = {
  enabled: boolean
  folderPath: string | null
  deviceId: string
  nextSeq: number
  phraseCipherBase64?: string
  phrasePlainFallback?: string
  lastSyncedAt: number | null
  lastMergedCount: number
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
    if (!trustedRendererUrl(senderUrl, rendererTarget)) {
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

        const currentMap = new Map<string, SyncPlaintextRecord<unknown>>()
        const pushScope = async (
          scope: 'bookmarks' | 'pins',
          items: Array<{ id: string; payload: unknown; deleted?: boolean; updatedAt?: number }>,
        ) => {
          for (const item of items) {
            const hlc = formatHlc(clock.tick())
            const seq = ++config.nextSeq
            const record: SyncPlaintextRecord<unknown> = {
              id: item.id,
              scope,
              kind: item.deleted ? 'tombstone' : 'record',
              hlc,
              deviceId: config.deviceId,
              seq,
              data: item.payload,
            }
            currentMap.set(`${scope}:${item.id}`, record)
            await adapter.pushRecord(record)
          }
        }

        await pushScope('bookmarks', command.bookmarks ?? [])
        await pushScope('pins', command.pins ?? [])

        const outcome = await adapter.pullAndMerge<unknown>(currentMap)
        const mergedBookmarks: Array<{ id: string; payload: unknown; deleted: boolean }> = []
        const mergedPins: Array<{ id: string; payload: unknown; deleted: boolean }> = []
        for (const record of outcome.records.values()) {
          if (record.scope === 'bookmarks') {
            mergedBookmarks.push({
              id: record.id,
              payload: record.data,
              deleted: record.kind === 'tombstone',
            })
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
