import { Schema } from 'effect'
import { decode } from '@dovo/protocol'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type Database from 'better-sqlite3'
import { deviceSchema } from '@dovo/protocol'
import { HttpError } from '../errors.js'
export const hashSecret = (value: string) => createHash('sha256').update(value).digest('hex')
export const newSecret = () => randomBytes(32).toString('base64url')
export function equalSecret(a: string, b: string) {
  return timingSafeEqual(Buffer.from(hashSecret(a)), Buffer.from(hashSecret(b)))
}
type DeviceRevision = { listeners: Set<(id: string) => void>; revision: number; checkAt: number }
const revisions = new WeakMap<Database.Database, DeviceRevision>()
export class Devices {
  private readonly ownerTokenHash: Buffer
  private readonly authStmt: Database.Statement
  private readonly listStmt: Database.Statement
  private readonly provisionalCheckStmt: Database.Statement
  private readonly provisionalMinStmt: Database.Statement
  private get state() {
    let state = revisions.get(this.db)
    if (!state) revisions.set(this.db, (state = { revision: 0, checkAt: 0, listeners: new Set() }))
    return state
  }
  private invalidate() {
    this.state.revision++
    this.state.checkAt = 0
  }
  version() {
    this.expireProvisional()
    return this.state.revision
  }
  constructor(
    private readonly db: Database.Database,
    private readonly ownerToken: string,
    private readonly onRevoked: (id: string) => void = () => {},
    private readonly onConfirmed: (id: string, name: string) => void = () => {},
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS provisional_devices (device_id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)',
    )
    this.ownerTokenHash = Buffer.from(hashSecret(ownerToken))
    this.authStmt = db.prepare('SELECT id FROM devices WHERE token_hash=? AND revoked_at IS NULL')
    this.listStmt = db.prepare(
      'SELECT id,name,created_at as createdAt,revoked_at as revokedAt FROM devices',
    )
    this.provisionalCheckStmt = db.prepare(
      'SELECT device_id FROM provisional_devices WHERE expires_at<=? LIMIT 1',
    )
    this.provisionalMinStmt = db.prepare('SELECT MIN(expires_at) AS at FROM provisional_devices')
    this.invalidate()
    this.expireProvisional()
  }
  private expireProvisional() {
    const now = Date.now()
    if (now < this.state.checkAt) return
    // Expiry is a deadline, not a polling delay. The bounded refresh also observes
    // changes made by another connection to the database.
    const nextCheck = () => {
      const next = this.provisionalMinStmt.get()
      const at =
        next && typeof next === 'object' && 'at' in next && typeof next.at === 'number'
          ? next.at
          : Infinity
      this.state.checkAt = Math.min(now + 15000, at)
    }
    if (!this.provisionalCheckStmt.get(now)) {
      nextCheck()
      return
    }
    const expired = this.db.transaction(() => {
      const ids = this.db
        .prepare(
          'SELECT devices.id FROM devices JOIN provisional_devices ON device_id=devices.id WHERE devices.revoked_at IS NULL AND expires_at<=?',
        )
        .all(now)
        .map((row) => decode(Schema.Struct({ id: Schema.String }), row).id)
      this.db
        .prepare(
          'UPDATE devices SET revoked_at=? WHERE revoked_at IS NULL AND id IN (SELECT device_id FROM provisional_devices WHERE expires_at<=?)',
        )
        .run(new Date(now).toISOString(), now)
      this.db.prepare('DELETE FROM provisional_devices WHERE expires_at<=?').run(now)
      return ids
    })()
    if (expired.length) this.state.revision++
    nextCheck()
    for (const id of expired) this.emitRevoked(id)
  }
  confirm(id: string) {
    this.expireProvisional()
    const changed = this.db.transaction(() => {
      const device = this.db
        .prepare('SELECT name FROM devices WHERE id=? AND revoked_at IS NULL')
        .pluck()
        .get(id)
      if (typeof device !== 'string') throw new HttpError(401, 'Device authentication required')
      if (!this.db.prepare('DELETE FROM provisional_devices WHERE device_id=?').run(id).changes)
        return false
      this.onConfirmed(id, device)
      return true
    })()
    if (changed) this.invalidate()
  }
  authenticate(token: string) {
    this.expireProvisional()
    const tokenHash = hashSecret(token)
    if (token && timingSafeEqual(Buffer.from(tokenHash), this.ownerTokenHash))
      return {
        id: 'owner',
        owner: true,
      }
    const row = this.authStmt.get(tokenHash) as { id?: unknown } | undefined
    if (!row || typeof row.id !== 'string')
      throw new HttpError(401, 'Device authentication required')
    return {
      id: row.id,
      owner: false,
    }
  }
  /** Saved work runs without the device's token, so check that its pairing still exists. */
  requirePaired(id: string) {
    if (id !== 'owner' && !this.list().some((device) => device.id === id && !device.revokedAt))
      throw new HttpError(403, 'The device that requested this is no longer paired.')
  }
  add(name: string, token: string, provisionalMs?: number) {
    const id = randomUUID()
    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO devices VALUES (?,?,?,?,NULL)')
        .run(id, name, hashSecret(token), new Date().toISOString())
      if (provisionalMs !== undefined)
        this.db
          .prepare('INSERT INTO provisional_devices VALUES (?, ?)')
          .run(id, Date.now() + provisionalMs)
    })()
    this.invalidate()
    return id
  }
  list() {
    this.expireProvisional()
    return this.listStmt.all().map((row) => decode(deviceSchema, row))
  }
  subscribeRevoked(listener: (id: string) => void) {
    const { listeners } = this.state
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  private emitRevoked(id: string) {
    for (const listener of this.state.listeners) listener(id)
    this.onRevoked(id)
  }
  revoke(id: string) {
    const changed = this.db.transaction(() => {
      this.db.prepare('DELETE FROM provisional_devices WHERE device_id=?').run(id)
      return (
        this.db
          .prepare('UPDATE devices SET revoked_at=? WHERE id=? AND revoked_at IS NULL')
          .run(new Date().toISOString(), id).changes > 0
      )
    })()
    if (!changed) return
    this.invalidate()
    this.emitRevoked(id)
  }
}
