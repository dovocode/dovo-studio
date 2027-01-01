import type Database from 'better-sqlite3'
import { randomBytes, randomUUID } from 'node:crypto'

/** Ensure a stable persisted runtime identity UUID exists in SQLite `documents`. */
export function ensureRuntimeIdentity(db: Database.Database): string {
  db.prepare("INSERT OR IGNORE INTO documents (id, value) VALUES ('runtime-identity', ?)").run(
    JSON.stringify(randomUUID()),
  )
  const identity = db
    .prepare("SELECT value FROM documents WHERE id = 'runtime-identity'")
    .pluck()
    .get()
  if (typeof identity !== 'string') throw new Error('Missing runtime identity')
  const runtimeId: unknown = JSON.parse(identity)
  if (typeof runtimeId !== 'string' || !runtimeId)
    throw new Error('Invalid persisted runtime identity')
  return runtimeId
}

/** Ensure a stable 256-bit hex device sync key exists in SQLite `documents`. */
export function ensureDeviceSyncKey(db: Database.Database): string {
  db.prepare("INSERT OR IGNORE INTO documents (id, value) VALUES ('device-sync-key', ?)").run(
    JSON.stringify(randomBytes(32).toString('hex')),
  )
  const rawSyncKey = db
    .prepare("SELECT value FROM documents WHERE id = 'device-sync-key'")
    .pluck()
    .get()
  if (typeof rawSyncKey !== 'string') throw new Error('Missing device sync key')
  const deviceSyncKey: unknown = JSON.parse(rawSyncKey)
  if (typeof deviceSyncKey !== 'string' || !/^[a-f0-9]{64}$/.test(deviceSyncKey))
    throw new Error('Invalid persisted device sync key')
  return deviceSyncKey
}
