import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import {
  browserTransferCheck,
  browserTransferRequest,
  decode,
  type BrowserTransfer,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

export class BrowserTransfers {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS browser_transfers (
      vault TEXT PRIMARY KEY, version TEXT NOT NULL, nonce TEXT NOT NULL,
      ciphertext TEXT NOT NULL, expires INTEGER NOT NULL)`)
    this.expire(Date.now())
  }

  expire(now: number) {
    this.db.prepare('DELETE FROM browser_transfers WHERE expires<=?').run(now)
  }

  check(raw: unknown, now: number) {
    const { vault } = decode(browserTransferCheck, raw)
    return (
      this.db
        .prepare('SELECT version,expires FROM browser_transfers WHERE vault=? AND expires>?')
        .get(vault, now) ?? null
    )
  }

  exchange(raw: unknown, now: number): BrowserTransfer {
    const input = decode(browserTransferRequest, raw)
    return this.db.transaction(() => {
      this.expire(now)
      const row = this.db
        .prepare('SELECT version,nonce,ciphertext,expires FROM browser_transfers WHERE vault=?')
        .get(input.vault) as
        | { version: string; nonce: string; ciphertext: string; expires: number }
        | undefined
      const current = row
        ? {
            version: row.version,
            expires: row.expires,
            box: { nonce: row.nonce, ciphertext: row.ciphertext },
          }
        : null
      if (input.action === 'read') return current
      if (input.action === 'remove') {
        if (!row) return null
        if (row.version !== input.previous)
          throw new HttpError(409, 'Transfer changed. Check the latest copy before removing it.')
        this.db.prepare('DELETE FROM browser_transfers WHERE vault=?').run(input.vault)
        return null
      }
      const { nonce, ciphertext } = input.box
      if (ciphertext.length > 4_000_000) throw new HttpError(413, 'Browser transfer is too large.')
      const version = createHash('sha256')
        .update(nonce + ciphertext)
        .digest('hex')
      if (current?.version === version) return current
      if ((current?.version ?? null) !== input.previous)
        throw new HttpError(409, 'Transfer changed. Check the latest copy before replacing it.')
      if (
        !row &&
        Number(this.db.prepare('SELECT count(*) FROM browser_transfers').pluck().get()) >= 32
      )
        throw new HttpError(409, 'Browser transfer storage is full.')
      const expires = now + 7 * 86400000
      this.db
        .prepare(
          'INSERT OR REPLACE INTO browser_transfers(vault,version,nonce,ciphertext,expires) VALUES (?,?,?,?,?)',
        )
        .run(input.vault, version, nonce, ciphertext, expires)
      return { box: input.box, version, expires }
    })()
  }
}
