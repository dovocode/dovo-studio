import Database from 'better-sqlite3'
import { decode, mutableStruct, taskSearchPhraseMatches } from '@dovo/protocol'
import { Schema } from 'effect'
import { chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { prepareDatabaseDirectory } from './database-directory.js'

export function openDatabase(path: string): Database.Database {
  if (path !== ':memory:') prepareDatabaseDirectory(dirname(path))
  const db = new Database(path)
  db.function('dovo_search_phrase', { deterministic: true }, (json, phrase) => {
    // Keep escaped NULs and lone surrogates intact across the SQLite text boundary.
    const text: unknown = typeof json === 'string' ? JSON.parse(json) : undefined
    return typeof text === 'string' && typeof phrase === 'string'
      ? Number(taskSearchPhraseMatches(text, phrase))
      : 0
  })
  if (path !== ':memory:' && Number(db.pragma('page_count', { simple: true })) === 0) {
    db.pragma('auto_vacuum = INCREMENTAL')
  }
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 5000')
  db.pragma('temp_store = MEMORY')
  db.pragma('cache_size = -64000')
  if (path !== ':memory:') {
    // Keep mmap disabled by default so external truncation, I/O errors, or FUSE/network mounts
    // cannot raise an uncatchable SIGBUS; opt in via DOVO_SQLITE_MMAP_BYTES when verified safe.
    const rawMmap = Number(process.env.DOVO_SQLITE_MMAP_BYTES ?? 0)
    const mmapBytes = Number.isSafeInteger(rawMmap) && rawMmap > 0 ? rawMmap : 0
    db.pragma(`mmap_size = ${mmapBytes}`)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS job_runs (id TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_submissions (task_id TEXT NOT NULL, message_id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (task_id, message_id));
    CREATE TABLE IF NOT EXISTS queue_restore_receipts (task_id TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (task_id, id));
    CREATE TABLE IF NOT EXISTS question_responses (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deliveries (key TEXT PRIMARY KEY, created_at TEXT NOT NULL);`)
  const questionColumns = db
    .prepare('PRAGMA table_info(question_responses)')
    .all()
    .map((row) => decode(mutableStruct({ name: Schema.String }), row))
  if (!questionColumns.some((column) => column.name === 'attachments'))
    db.exec('ALTER TABLE question_responses ADD COLUMN attachments TEXT')
  // Receipts written before this column have no prompt identity; reads report that as null.
  if (!questionColumns.some((column) => column.name === 'prompt'))
    db.exec('ALTER TABLE question_responses ADD COLUMN prompt TEXT')
  if (path !== ':memory:') {
    chmodSync(path, 0o600)
    db.pragma('optimize = 0x10002')
  }
  return db
}
