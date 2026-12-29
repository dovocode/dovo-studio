import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { decode } from '@dovo/protocol'
import type { Schema } from 'effect'
import { HttpError } from '../errors.js'

export const sha256 = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex')
export const now = () => new Date().toISOString()

export function required<T>(value: T | undefined, field: string): T {
  if (value === undefined || value === '') throw new HttpError(400, 'Missing ' + field)
  return value
}

export class RuntimeRecordStore {
  private folder?: string
  constructor(readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS runtime_records(
      collection TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(collection,id))`)
  }
  get directory() {
    if (!this.folder) {
      this.folder = this.db.memory
        ? mkdtempSync(join(tmpdir(), 'dovo-runtime-'))
        : join(dirname(resolve(this.db.name)), 'local-services')
      mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    }
    return this.folder
  }
  close() {
    if (this.folder && this.db.memory) rmSync(this.folder, { recursive: true, force: true })
  }
  collection<S extends Schema.Codec<unknown, unknown>>(name: string, schema: S) {
    const db = this.db
    const parse = (row: { payload: string }) => decode(schema, JSON.parse(row.payload))
    const get = (id: string) => {
      const row = db
        .prepare<[string, string], { payload: string }>(
          'SELECT payload FROM runtime_records WHERE collection=? AND id=?',
        )
        .get(name, id)
      return row && parse(row)
    }
    return {
      get,
      require(id: string) {
        const value = get(id)
        if (!value) throw new HttpError(404, 'Unknown ' + name + ' record')
        return value
      },
      list: () =>
        db
          .prepare<[string], { payload: string }>(
            'SELECT payload FROM runtime_records WHERE collection=? ORDER BY rowid DESC',
          )
          .all(name)
          .map(parse),
      put(id: string, value: S['Type']) {
        const record = decode(schema, value)
        db.prepare(
          'INSERT INTO runtime_records VALUES (?,?,?) ON CONFLICT(collection,id) DO UPDATE SET payload=excluded.payload',
        ).run(name, id, JSON.stringify(record))
        return record
      },
      remove: (id: string) =>
        db.prepare('DELETE FROM runtime_records WHERE collection=? AND id=?').run(name, id),
    }
  }
}
