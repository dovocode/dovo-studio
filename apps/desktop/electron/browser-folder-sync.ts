import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  mergeSealedSyncEnvelopes,
  opaqueRecordFilename,
  sealSyncRecord,
  type SealedSyncEnvelope,
  type SyncKeyHierarchy,
  type SyncMergeOutcome,
  type SyncPlaintextRecord,
} from '@dovo/protocol'

export const FOLDER_SYNC_EXTENSION = '.dovo-sync'

function atomicWritePrivateFile(targetPath: string, content: string) {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  const fd = openSync(tmpPath, 'wx', 0o600)
  try {
    writeSync(fd, content, 0, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmpPath, targetPath)
}

/**
 * Optional folder-backed zero-knowledge sync adapter (zero server, zero account required).
 * Stores each sealed record under an HMAC-obfuscated filename so the folder reveals neither
 * record scopes, IDs, nor URLs, and applies pulls via durable-before-visible HLC CRDT merge.
 */
export function createFolderSyncAdapter(directory: string, keys: SyncKeyHierarchy) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })

  const pushRecord = async <T = Record<string, unknown>>(record: SyncPlaintextRecord<T>) => {
    const envelope = await sealSyncRecord(keys, record)
    const fileName = `${await opaqueRecordFilename(keys, record.scope, record.id)}${FOLDER_SYNC_EXTENSION}`
    const fullPath = join(directory, fileName)
    atomicWritePrivateFile(fullPath, JSON.stringify(envelope))
    return { fileName, fullPath, envelope }
  }

  const pullAndMerge = async <T = Record<string, unknown>>(
    current: ReadonlyMap<string, SyncPlaintextRecord<T>>,
  ): Promise<SyncMergeOutcome<T> & { malformedFiles: string[] }> => {
    const envelopes: SealedSyncEnvelope[] = []
    const malformedFiles: string[] = []
    for (const entry of readdirSync(directory)) {
      if (!entry.endsWith(FOLDER_SYNC_EXTENSION)) continue
      const fullPath = join(directory, entry)
      try {
        const parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as SealedSyncEnvelope
        envelopes.push(parsed)
      } catch {
        malformedFiles.push(entry)
      }
    }
    const merged = await mergeSealedSyncEnvelopes<T>(keys, current, envelopes)
    return { ...merged, malformedFiles }
  }

  return {
    directory,
    pushRecord,
    pullAndMerge,
  }
}
