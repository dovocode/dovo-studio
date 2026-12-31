import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { DeliveryResult } from './delivery.js'

/** One shared file per relay deployment. Only the digest and delivery flags are retained. */
export class DeliveryReceipts {
  private db: DatabaseSync
  private readonly pruneStmt: StatementSync
  private readonly claimStmt: StatementSync
  private readonly selectStmt: StatementSync
  private readonly finishStmt: StatementSync
  private readonly releaseStmt: StatementSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL;
   PRAGMA synchronous=NORMAL;
   PRAGMA busy_timeout=1000;
   PRAGMA temp_store=MEMORY;
   CREATE TABLE IF NOT EXISTS deliveries (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, delivered INTEGER, invalid INTEGER);
   CREATE INDEX IF NOT EXISTS deliveries_expiry ON deliveries(expires);
   PRAGMA optimize=0x10002;`)
    this.pruneStmt = this.db.prepare(
      'DELETE FROM deliveries WHERE rowid IN (SELECT rowid FROM deliveries WHERE expires<=? ORDER BY expires LIMIT 128)',
    )
    this.claimStmt = this.db.prepare(
      'INSERT INTO deliveries(digest,expires) VALUES(?,?) ON CONFLICT(digest) DO UPDATE SET expires=excluded.expires,delivered=NULL,invalid=NULL WHERE expires<=?',
    )
    this.selectStmt = this.db.prepare('SELECT delivered,invalid FROM deliveries WHERE digest=?')
    this.finishStmt = this.db.prepare('UPDATE deliveries SET delivered=?,invalid=? WHERE digest=?')
    this.releaseStmt = this.db.prepare(
      'DELETE FROM deliveries WHERE digest=? AND delivered IS NULL',
    )
  }
  claim(key: string, now: number): 'send' | 'unknown' | DeliveryResult {
    this.pruneStmt.run(now)
    const result = this.claimStmt.run(key, now + 3600000, now)
    if (result.changes) return 'send'
    const row = this.selectStmt.get(key)
    if (row?.delivered == null) return 'unknown'
    return { delivered: row.delivered === 1, invalidToken: row.invalid === 1 }
  }
  finish(key: string, result: DeliveryResult) {
    this.finishStmt.run(Number(result.delivered), Number(result.invalidToken), key)
  }
  release(key: string) {
    this.releaseStmt.run(key)
  }
  close() {
    this.db.close()
  }
}
