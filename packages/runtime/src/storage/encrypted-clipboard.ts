import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { clipboardExchangeSchema, decode, type ClipboardEnvelope } from '@dovo/protocol'
import { HttpError } from '../errors.js'

export class EncryptedClipboard {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS encrypted_clipboard (
      vault TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, ciphertext TEXT NOT NULL,
      PRIMARY KEY(vault,id));
      CREATE INDEX IF NOT EXISTS clipboard_expiry ON encrypted_clipboard(expires);
      CREATE TABLE IF NOT EXISTS removed_clips (
        vault TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(vault,id));
      CREATE INDEX IF NOT EXISTS removed_clip_expiry ON removed_clips(expires)`)
    this.expire(Date.now())
  }
  expire(now: number) {
    this.db.prepare('DELETE FROM encrypted_clipboard WHERE expires<=?').run(now)
    this.db.prepare('DELETE FROM removed_clips WHERE expires<=?').run(now)
  }
  exchange(raw: unknown, now: number) {
    const { vault, add, remove, cursor } = decode(clipboardExchangeSchema, raw)
    if (add.some((item) => item.expires <= now || item.expires > now + 31 * 86400000))
      throw new HttpError(400, 'Invalid clipboard expiration')
    return this.db.transaction(() => {
      this.expire(now)
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO encrypted_clipboard(vault,id,expires,ciphertext)
        SELECT @vault,@id,@expires,@ciphertext WHERE NOT EXISTS
        (SELECT 1 FROM removed_clips WHERE vault=@vault AND id=@id)`,
      )
      for (const entry of add) insert.run({ vault, ...entry })
      // A retry after a lost response must not restore a copy someone already deleted.
      const remember = this.db.prepare(`INSERT OR IGNORE INTO removed_clips SELECT vault,id,expires
        FROM encrypted_clipboard WHERE vault=? AND id=?`)
      const drop = this.db.prepare('DELETE FROM encrypted_clipboard WHERE vault=? AND id=?')
      for (const id of remove) {
        remember.run(vault, id)
        drop.run(vault, id)
      }
      if (add.length) {
        this.db
          .prepare(
            'DELETE FROM encrypted_clipboard WHERE rowid IN (SELECT rowid FROM encrypted_clipboard WHERE vault=? ORDER BY rowid DESC LIMIT -1 OFFSET 100)',
          )
          .run(vault)
        if (
          (this.db.prepare('SELECT count(*) FROM encrypted_clipboard').pluck().get() as number) >
            2000 ||
          (this.db.prepare('SELECT count(*) FROM removed_clips').pluck().get() as number) > 100000
        )
          throw new HttpError(409, 'Clipboard storage is full')
      }
      const ids = this.db
        .prepare('SELECT id,rowid FROM encrypted_clipboard WHERE vault=? ORDER BY rowid DESC')
        .all(vault)
      const next = createHash('sha256').update(JSON.stringify(ids)).digest('hex')
      if (next === cursor) return { cursor: next }
      const entries = this.db
        .prepare(
          'SELECT id,expires,ciphertext FROM encrypted_clipboard WHERE vault=? ORDER BY rowid DESC',
        )
        .all(vault) as ClipboardEnvelope[]
      return { cursor: next, entries }
    })()
  }
}
