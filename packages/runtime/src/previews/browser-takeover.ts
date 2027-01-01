import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'

export interface BrowserTakeoverEntry {
  resourceId: string
  deviceId: string
  reason?: string
  takenAt: string
}

/** Tracks per-tab human takeover locks on agent-driven browser tabs.
 * Persisted to SQLite when `db` is provided so active human control survives viewer disconnects
 * and runtime restarts until an authorized paired device explicitly hands control back. */
export class BrowserTakeoverRegistry {
  private readonly locks = new Map<string, BrowserTakeoverEntry>()
  private _revision = 0

  constructor(
    private readonly db?: Database.Database,
    private readonly onChange?: () => void,
  ) {
    if (this.db) {
      this.db.exec(`CREATE TABLE IF NOT EXISTS browser_takeovers (
        resource_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        reason TEXT,
        taken_at TEXT NOT NULL
      )`)
      const rows = this.db
        .prepare('SELECT resource_id, device_id, reason, taken_at FROM browser_takeovers')
        .all() as Array<{
        resource_id: string
        device_id: string
        reason: string | null
        taken_at: string
      }>
      for (const row of rows) {
        this.locks.set(row.resource_id, {
          resourceId: row.resource_id,
          deviceId: row.device_id,
          ...(row.reason ? { reason: row.reason } : {}),
          takenAt: row.taken_at,
        })
      }
    }
  }

  get revision(): number {
    return this._revision
  }

  private bump(): void {
    this._revision += 1
    this.onChange?.()
  }

  takeControl(resourceId: string, deviceId: string, reason?: string): BrowserTakeoverEntry {
    const trimmed = reason?.trim().slice(0, 200)
    const entry: BrowserTakeoverEntry = {
      resourceId,
      deviceId,
      ...(trimmed ? { reason: trimmed } : {}),
      takenAt: new Date().toISOString(),
    }
    this.db
      ?.prepare(
        `INSERT INTO browser_takeovers (resource_id, device_id, reason, taken_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(resource_id) DO UPDATE SET
           device_id = excluded.device_id,
           reason = excluded.reason,
           taken_at = excluded.taken_at`,
      )
      .run(entry.resourceId, entry.deviceId, entry.reason ?? null, entry.takenAt)
    this.locks.set(resourceId, entry)
    this.bump()
    return entry
  }

  handBack(resourceId: string): boolean {
    const existed = this.locks.has(resourceId)
    this.db?.prepare('DELETE FROM browser_takeovers WHERE resource_id = ?').run(resourceId)
    const deleted = this.locks.delete(resourceId)
    if (existed || deleted) this.bump()
    return deleted
  }

  get(resourceId: string): BrowserTakeoverEntry | undefined {
    return this.locks.get(resourceId)
  }

  list(): BrowserTakeoverEntry[] {
    return [...this.locks.values()]
  }

  isHumanInControl(resourceId: string): boolean {
    return this.locks.has(resourceId)
  }

  assertAgentAllowed(resourceId: string): void {
    const lock = this.locks.get(resourceId)
    if (!lock) return
    const reason = lock.reason ? ` (${lock.reason})` : ''
    throw new HttpError(
      409,
      `A human has taken control of this browser tab${reason}. Wait until control is handed back before interacting with the page.`,
    )
  }
}
