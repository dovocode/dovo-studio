import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { clipboardExchangeSchema, decode, type ClipboardEnvelope } from '@dovo/protocol'
import { HttpError } from '../errors.js'

export class EncryptedClipboard {
  private readonly stmtExpireClips: Database.Statement<[number]>
  private readonly stmtExpireRemoved: Database.Statement<[number]>
  private readonly stmtInsertClip: Database.Statement<
    [{ vault: string; id: string; expires: number; ciphertext: string }]
  >
  private readonly stmtRememberRemoved: Database.Statement<[string, string]>
  private readonly stmtDropClip: Database.Statement<[string, string]>
  private readonly stmtTrimVault: Database.Statement<[string]>
  private readonly stmtCountClips: Database.Statement<[], number>
  private readonly stmtCountRemoved: Database.Statement<[], number>
  private readonly stmtVaultIds: Database.Statement<[string], { id: string; rowid: number }>
  private readonly stmtVaultEntries: Database.Statement<[string], ClipboardEnvelope>
  private readonly exchangeTx: (
    vault: string,
    add: readonly ClipboardEnvelope[],
    remove: readonly string[],
    cursor: string | undefined,
    now: number,
  ) => { cursor: string; entries?: ClipboardEnvelope[] }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS encrypted_clipboard (
      vault TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, ciphertext TEXT NOT NULL,
      PRIMARY KEY(vault,id));
      CREATE INDEX IF NOT EXISTS clipboard_expiry ON encrypted_clipboard(expires);
      CREATE TABLE IF NOT EXISTS removed_clips (
        vault TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(vault,id));
      CREATE INDEX IF NOT EXISTS removed_clip_expiry ON removed_clips(expires)`)
    this.stmtExpireClips = db.prepare('DELETE FROM encrypted_clipboard WHERE expires<=?')
    this.stmtExpireRemoved = db.prepare('DELETE FROM removed_clips WHERE expires<=?')
    this.stmtInsertClip = db.prepare(
      `INSERT OR IGNORE INTO encrypted_clipboard(vault,id,expires,ciphertext)
      SELECT @vault,@id,@expires,@ciphertext WHERE NOT EXISTS
      (SELECT 1 FROM removed_clips WHERE vault=@vault AND id=@id)`,
    )
    // A retry after a lost response must not restore a copy someone already deleted.
    this.stmtRememberRemoved =
      db.prepare(`INSERT OR IGNORE INTO removed_clips SELECT vault,id,expires
      FROM encrypted_clipboard WHERE vault=? AND id=?`)
    this.stmtDropClip = db.prepare('DELETE FROM encrypted_clipboard WHERE vault=? AND id=?')
    this.stmtTrimVault = db.prepare(
      'DELETE FROM encrypted_clipboard WHERE rowid IN (SELECT rowid FROM encrypted_clipboard WHERE vault=? ORDER BY rowid DESC LIMIT -1 OFFSET 100)',
    )
    this.stmtCountClips = db
      .prepare('SELECT count(*) FROM encrypted_clipboard')
      .pluck() as Database.Statement<[], number>
    this.stmtCountRemoved = db
      .prepare('SELECT count(*) FROM removed_clips')
      .pluck() as Database.Statement<[], number>
    this.stmtVaultIds = db.prepare(
      'SELECT id,rowid FROM encrypted_clipboard WHERE vault=? ORDER BY rowid DESC',
    )
    this.stmtVaultEntries = db.prepare(
      'SELECT id,expires,ciphertext FROM encrypted_clipboard WHERE vault=? ORDER BY rowid DESC',
    )
    this.exchangeTx = db.transaction(
      (
        vault: string,
        add: readonly ClipboardEnvelope[],
        remove: readonly string[],
        cursor: string | undefined,
        now: number,
      ) => {
        this.expire(now)
        for (const entry of add) this.stmtInsertClip.run({ vault, ...entry })
        for (const id of remove) {
          this.stmtRememberRemoved.run(vault, id)
          this.stmtDropClip.run(vault, id)
        }
        if (add.length) {
          this.stmtTrimVault.run(vault)
          if (this.stmtCountClips.get()! > 2000 || this.stmtCountRemoved.get()! > 100000)
            throw new HttpError(409, 'Clipboard storage is full')
        }
        const ids = this.stmtVaultIds.all(vault)
        const next = createHash('sha256').update(JSON.stringify(ids)).digest('hex')
        if (next === cursor) return { cursor: next }
        const entries = this.stmtVaultEntries.all(vault)
        return { cursor: next, entries }
      },
    )
    this.expire(Date.now())
  }
  expire(now: number) {
    this.stmtExpireClips.run(now)
    this.stmtExpireRemoved.run(now)
  }
  exchange(raw: unknown, now: number) {
    const { vault, add, remove, cursor } = decode(clipboardExchangeSchema, raw)
    if (add.some((item) => item.expires <= now || item.expires > now + 31 * 86400000))
      throw new HttpError(400, 'Invalid clipboard expiration')
    return this.exchangeTx(vault, add, remove, cursor, now)
  }
}
