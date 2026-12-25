import type { ManagedLiveActivity, ManagedPushSubscription } from '@dovo/protocol'
import type { AccountStore, MaintenanceResult } from './store.js'
import {
  DEFAULT_MAINTENANCE_LIMIT,
  deleteByRowids,
  hash,
  maintenanceLimit,
  secret,
} from './store.js'
import { RequestError } from './http.js'

/** Grants are bound to the phone's account session and a single paired runtime profile. */
export class PushStore {
  constructor(private readonly accounts: AccountStore) {
    accounts.db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS push_subscriptions (
      session TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE, runtime TEXT NOT NULL, token TEXT NOT NULL UNIQUE, value TEXT NOT NULL,
      PRIMARY KEY(session,runtime));
      CREATE TABLE IF NOT EXISTS live_activity_grants (
      session TEXT NOT NULL REFERENCES sessions(token) ON DELETE CASCADE, runtime TEXT NOT NULL,
      activity TEXT NOT NULL, token TEXT NOT NULL UNIQUE, value TEXT NOT NULL, expires INTEGER NOT NULL,
      PRIMARY KEY(session,runtime,activity));
      CREATE INDEX IF NOT EXISTS live_activity_grants_expires ON live_activity_grants(expires);`)
  }
  subscribe(session: string, value: ManagedPushSubscription) {
    const token = secret()
    const count = this.accounts.db
      .prepare('SELECT count(*) AS n FROM push_subscriptions WHERE session=?')
      .get(hash(session))
    const exists = this.accounts.db
      .prepare('SELECT runtime FROM push_subscriptions WHERE session=? AND runtime=?')
      .get(hash(session), value.runtimeId)
    if (Number(count?.n) >= 100 && !exists)
      throw new RequestError(429, 'This session already has 100 push subscriptions')
    this.accounts.db
      .prepare('INSERT OR REPLACE INTO push_subscriptions VALUES(?,?,?,?)')
      .run(hash(session), value.runtimeId, hash(token), JSON.stringify(value))
    return { token }
  }
  subscription(token: string): ManagedPushSubscription | undefined {
    const row = this.accounts.db
      .prepare(`SELECT p.value,s.user FROM push_subscriptions p JOIN sessions s ON s.token=p.session
      WHERE p.token=? AND s.expires>?`)
      .get(hash(token), this.accounts.now())
    if (
      typeof row?.value !== 'string' ||
      typeof row.user !== 'string' ||
      this.accounts.deleting(row.user)
    )
      return
    const value: ManagedPushSubscription = JSON.parse(row.value)
    return value
  }
  subscribeActivity(session: string, value: ManagedLiveActivity) {
    const sessionId = hash(session)
    const now = this.accounts.now()
    this.accounts.db
      .prepare('DELETE FROM live_activity_grants WHERE session=? AND expires<=?')
      .run(sessionId, now)
    const existing = this.accounts.db
      .prepare(
        'SELECT expires FROM live_activity_grants WHERE session=? AND runtime=? AND activity=? AND expires>?',
      )
      .get(sessionId, value.runtimeId, value.activityId, now)
    const count = this.accounts.db
      .prepare('SELECT count(*) AS n FROM live_activity_grants WHERE session=? AND expires>?')
      .get(sessionId, now)
    if (Number(count?.n) >= 8 && !existing)
      throw new RequestError(429, 'This session already has 8 Live Activities')
    const token = secret()
    this.accounts.db
      .prepare('INSERT OR REPLACE INTO live_activity_grants VALUES(?,?,?,?,?,?)')
      .run(
        sessionId,
        value.runtimeId,
        value.activityId,
        hash(token),
        JSON.stringify(value),
        existing ? Number(existing.expires) : now + 8 * 60 * 60_000,
      )
    return { token }
  }
  activity(token: string): ManagedLiveActivity | undefined {
    const row = this.accounts.db
      .prepare(`SELECT p.value,s.user FROM live_activity_grants p JOIN sessions s ON s.token=p.session
      WHERE p.token=? AND p.expires>? AND s.expires>?`)
      .get(hash(token), this.accounts.now(), this.accounts.now())
    if (
      typeof row?.value !== 'string' ||
      typeof row.user !== 'string' ||
      this.accounts.deleting(row.user)
    )
      return
    const value: ManagedLiveActivity = JSON.parse(row.value)
    return value
  }
  retainActivities(session: string, activities: Array<{ runtimeId: string; activityId: string }>) {
    const keep = new Set(
      activities.map((value) => JSON.stringify([value.runtimeId, value.activityId])),
    )
    for (const row of this.accounts.db
      .prepare('SELECT runtime,activity FROM live_activity_grants WHERE session=?')
      .all(hash(session)))
      if (!keep.has(JSON.stringify([row.runtime, row.activity])))
        this.accounts.db
          .prepare('DELETE FROM live_activity_grants WHERE session=? AND runtime=? AND activity=?')
          .run(hash(session), row.runtime, row.activity)
  }
  invalidateActivity(token: string) {
    this.accounts.db.prepare('DELETE FROM live_activity_grants WHERE token=?').run(hash(token))
  }
  retain(session: string, runtimeIds: string[]) {
    const keep = new Set(runtimeIds)
    for (const row of this.accounts.db
      .prepare('SELECT runtime FROM push_subscriptions WHERE session=?')
      .all(hash(session)))
      if (typeof row.runtime === 'string' && !keep.has(row.runtime))
        this.accounts.db
          .prepare('DELETE FROM push_subscriptions WHERE session=? AND runtime=?')
          .run(hash(session), row.runtime)
  }
  invalidate(token: string) {
    this.accounts.db.prepare('DELETE FROM push_subscriptions WHERE token=?').run(hash(token))
  }
  cleanup(limit = DEFAULT_MAINTENANCE_LIMIT): MaintenanceResult {
    const batch = maintenanceLimit(limit)
    const now = this.accounts.now()
    const db = this.accounts.db
    let deleted = 0
    let hasMore = false
    const expiredActivities = deleteByRowids(
      db,
      'live_activity_grants',
      db
        .prepare('SELECT rowid FROM live_activity_grants WHERE expires<=? ORDER BY expires LIMIT ?')
        .all(now, batch),
    )
    deleted += expiredActivities
    if (
      expiredActivities > 0 &&
      db
        .prepare('SELECT 1 FROM live_activity_grants WHERE expires<=? ORDER BY expires LIMIT 1')
        .get(now)
    )
      hasMore = true
    const expiredSessionActivities = deleteByRowids(
      db,
      'live_activity_grants',
      db
        .prepare(
          `SELECT g.rowid FROM sessions s CROSS JOIN live_activity_grants g ON g.session=s.token
          WHERE s.expires<=? ORDER BY s.expires LIMIT ?`,
        )
        .all(now, batch),
    )
    deleted += expiredSessionActivities
    if (
      expiredSessionActivities > 0 &&
      db
        .prepare(
          `SELECT 1 FROM sessions s CROSS JOIN live_activity_grants g ON g.session=s.token
          WHERE s.expires<=? ORDER BY s.expires LIMIT 1`,
        )
        .get(now)
    )
      hasMore = true
    const expiredSubscriptions = deleteByRowids(
      db,
      'push_subscriptions',
      db
        .prepare(
          `SELECT p.rowid FROM sessions s CROSS JOIN push_subscriptions p ON p.session=s.token
          WHERE s.expires<=? ORDER BY s.expires LIMIT ?`,
        )
        .all(now, batch),
    )
    deleted += expiredSubscriptions
    if (
      expiredSubscriptions > 0 &&
      db
        .prepare(
          `SELECT 1 FROM sessions s CROSS JOIN push_subscriptions p ON p.session=s.token
          WHERE s.expires<=? ORDER BY s.expires LIMIT 1`,
        )
        .get(now)
    )
      hasMore = true
    return { deleted, hasMore }
  }
}
