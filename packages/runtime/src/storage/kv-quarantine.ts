import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'

export interface QuarantinedKvRecord {
  id: string
  storeName: string
  key: string
  rawPayload: string
  errorMessage: string
  quarantinedAt: string
}

export function ensureKvQuarantineTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kv_corruption_quarantine (
      id TEXT PRIMARY KEY,
      store_name TEXT NOT NULL,
      key TEXT NOT NULL,
      raw_payload TEXT NOT NULL,
      error_message TEXT NOT NULL,
      quarantined_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS kv_corruption_quarantine_store_key
      ON kv_corruption_quarantine (store_name, key);
  `)
}

export function recordCorruptKv(
  db: Database.Database,
  storeName: string,
  key: string,
  rawPayload: string,
  error: unknown,
): QuarantinedKvRecord {
  ensureKvQuarantineTable(db)
  const message = error instanceof Error ? error.message : String(error)
  const id = createHash('sha256')
    .update(`${storeName}\0${key}\0${rawPayload}`)
    .digest('hex')
    .slice(0, 32)
  const now = new Date().toISOString()
  db.prepare(
    `INSERT OR IGNORE INTO kv_corruption_quarantine
       (id, store_name, key, raw_payload, error_message, quarantined_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, storeName, key, rawPayload, message.slice(0, 500), now)
  return {
    id,
    storeName,
    key,
    rawPayload,
    errorMessage: message.slice(0, 500),
    quarantinedAt: now,
  }
}

export function readQuarantinedJson<T>(
  db: Database.Database,
  storeName: string,
  key: string,
  rawPayload: string,
  fallback: T,
): T {
  try {
    return JSON.parse(rawPayload) as T
  } catch (error) {
    try {
      recordCorruptKv(db, storeName, key, rawPayload, error)
    } catch {
      // Do not fail reads if quarantine insert fails (e.g. read-only DB).
    }
    console.error(`[${storeName}] quarantined malformed JSON for key "${key}":`, error)
    return fallback
  }
}

export function listQuarantinedKv(
  db: Database.Database,
  storeName?: string,
): QuarantinedKvRecord[] {
  ensureKvQuarantineTable(db)
  const rows = (
    storeName
      ? db
          .prepare(
            `SELECT id, store_name, key, raw_payload, error_message, quarantined_at
             FROM kv_corruption_quarantine WHERE store_name = ? ORDER BY quarantined_at DESC`,
          )
          .all(storeName)
      : db
          .prepare(
            `SELECT id, store_name, key, raw_payload, error_message, quarantined_at
             FROM kv_corruption_quarantine ORDER BY quarantined_at DESC`,
          )
          .all()
  ) as Array<{
    id: string
    store_name: string
    key: string
    raw_payload: string
    error_message: string
    quarantined_at: string
  }>
  return rows.map((row) => ({
    id: row.id,
    storeName: row.store_name,
    key: row.key,
    rawPayload: row.raw_payload,
    errorMessage: row.error_message,
    quarantinedAt: row.quarantined_at,
  }))
}
