import { DatabaseSync } from 'node:sqlite'
import type { DeliveryResult } from './delivery.js'

/** One shared file per relay deployment. Only the digest and delivery flags are retained. */
export class DeliveryReceipts {
  private db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA busy_timeout=1000;
   CREATE TABLE IF NOT EXISTS deliveries (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, delivered INTEGER, invalid INTEGER);
   CREATE INDEX IF NOT EXISTS deliveries_expiry ON deliveries(expires)`)
  }
  claim(key: string, now: number): 'send' | 'unknown' | DeliveryResult {
    this.db
      .prepare(
        'DELETE FROM deliveries WHERE rowid IN (SELECT rowid FROM deliveries WHERE expires<=? ORDER BY expires LIMIT 128)',
      )
      .run(now)
    const result = this.db
      .prepare(
        'INSERT INTO deliveries(digest,expires) VALUES(?,?) ON CONFLICT(digest) DO UPDATE SET expires=excluded.expires,delivered=NULL,invalid=NULL WHERE expires<=?',
      )
      .run(key, now + 3600000, now)
    if (result.changes) return 'send'
    const row = this.db.prepare('SELECT delivered,invalid FROM deliveries WHERE digest=?').get(key)
    if (row?.delivered == null) return 'unknown'
    return { delivered: row.delivered === 1, invalidToken: row.invalid === 1 }
  }
  finish(key: string, result: DeliveryResult) {
    this.db
      .prepare('UPDATE deliveries SET delivered=?,invalid=? WHERE digest=?')
      .run(Number(result.delivered), Number(result.invalidToken), key)
  }
  close() {
    this.db.close()
  }
}
