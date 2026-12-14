import type Database from 'better-sqlite3'
import {
  canStructuredChatSend,
  decode,
  DEFAULT_HIBERNATION_IDLE_MINUTES,
  evaluateHibernationEligibility,
  hibernatedSessionStateSchema,
  hibernationSettingsSchema,
  threadExecutionOwnerSchema,
  transitionChatToPty,
  transitionPtyToChat,
  type HibernatedSessionState,
  type HibernationEligibilityInput,
  type HibernationSettings,
  type ThreadExecutionOwner,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

/** Durable single-writer ownership store for Chat <-> Interactive PTY Handoff
 * and Safe Idle Session Hibernation state. */
export class SessionLifecycleStore {
  private _revision = 0
  private activePtyCache?: Record<string, ThreadExecutionOwner>

  get revision(): number {
    return this._revision
  }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS thread_execution_owners (
      task_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS hibernated_sessions (
      task_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS hibernation_settings (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    )`)
  }

  // --- Chat <-> PTY Handoff ---

  getOwner(taskId: string): ThreadExecutionOwner {
    const row = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM thread_execution_owners WHERE task_id = ?',
      )
      .get(taskId)
    if (!row) return { kind: 'structured-chat' }
    return decode(threadExecutionOwnerSchema, JSON.parse(row.payload))
  }

  private setOwner(taskId: string, owner: ThreadExecutionOwner): void {
    this.db
      .prepare(
        `INSERT INTO thread_execution_owners (task_id, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(taskId, JSON.stringify(owner), new Date().toISOString())
    this.activePtyCache = undefined
    this._revision++
  }

  canSendStructuredMessage(taskId: string): boolean {
    return canStructuredChatSend(this.getOwner(taskId))
  }

  listActivePtyOwners(): Record<string, ThreadExecutionOwner> {
    if (!this.activePtyCache) {
      const rows = this.db
        .prepare<[], { task_id: string; payload: string }>(
          'SELECT task_id, payload FROM thread_execution_owners',
        )
        .all()
      const active: Record<string, ThreadExecutionOwner> = {}
      for (const row of rows) {
        const owner = decode(threadExecutionOwnerSchema, JSON.parse(row.payload))
        if (owner.kind === 'interactive-pty') active[row.task_id] = owner
      }
      this.activePtyCache = active
    }
    return this.activePtyCache
  }

  handoffToTerminal(input: {
    taskId: string
    threadIdle: boolean
    queueEmptyOrPaused: boolean
    providerSupportsResume: boolean
    terminalId: string
    providerSessionId: string
    transcriptWatermark: number
  }): ThreadExecutionOwner {
    const result = transitionChatToPty({
      owner: this.getOwner(input.taskId),
      threadIdle: input.threadIdle,
      queueEmptyOrPaused: input.queueEmptyOrPaused,
      providerSupportsResume: input.providerSupportsResume,
      terminalId: input.terminalId,
      providerSessionId: input.providerSessionId,
      transcriptWatermark: input.transcriptWatermark,
      nowIso: new Date().toISOString(),
    })
    if (!result.ok) throw new HttpError(409, result.reason)
    this.setOwner(input.taskId, result.nextOwner)
    return result.nextOwner
  }

  returnFromTerminal(input: {
    taskId: string
    ptyProcessExited: boolean
    watermarkCommitted: boolean
  }): ThreadExecutionOwner {
    const result = transitionPtyToChat({
      owner: this.getOwner(input.taskId),
      ptyProcessExited: input.ptyProcessExited,
      watermarkCommitted: input.watermarkCommitted,
    })
    if (!result.ok) throw new HttpError(409, result.reason)
    this.setOwner(input.taskId, result.nextOwner)
    return result.nextOwner
  }

  // --- Safe Idle Session Hibernation ---

  getHibernationSettings(): HibernationSettings {
    const row = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM hibernation_settings WHERE id = ?',
      )
      .get('default')
    if (!row) return { enabled: false, idleMinutes: DEFAULT_HIBERNATION_IDLE_MINUTES }
    return decode(hibernationSettingsSchema, JSON.parse(row.payload))
  }

  setHibernationSettings(settings: HibernationSettings): HibernationSettings {
    const validated = decode(hibernationSettingsSchema, settings)
    this.db
      .prepare(
        `INSERT INTO hibernation_settings (id, payload) VALUES ('default', ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`,
      )
      .run(JSON.stringify(validated))
    return validated
  }

  tryHibernate(
    taskId: string,
    providerSessionId: string,
    eligibility: Omit<HibernationEligibilityInput, 'enabled' | 'thresholdMs'>,
  ): { hibernated: true; state: HibernatedSessionState } | { hibernated: false; reason: string } {
    const settings = this.getHibernationSettings()
    const check = evaluateHibernationEligibility({
      ...eligibility,
      enabled: settings.enabled,
      thresholdMs: settings.idleMinutes * 60_000,
    })
    if (!check.eligible) return { hibernated: false, reason: check.reason }
    const state = decode(hibernatedSessionStateSchema, {
      taskId,
      providerSessionId,
      hibernatedAt: new Date().toISOString(),
    })
    this.db
      .prepare(
        `INSERT INTO hibernated_sessions (task_id, payload) VALUES (?, ?)
         ON CONFLICT(task_id) DO UPDATE SET payload = excluded.payload`,
      )
      .run(taskId, JSON.stringify(state))
    return { hibernated: true, state }
  }

  resumeHibernated(taskId: string): HibernatedSessionState | undefined {
    const row = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM hibernated_sessions WHERE task_id = ?',
      )
      .get(taskId)
    if (!row) return undefined
    const state = decode(hibernatedSessionStateSchema, JSON.parse(row.payload))
    this.db.prepare('DELETE FROM hibernated_sessions WHERE task_id = ?').run(taskId)
    return state
  }

  listHibernated(): HibernatedSessionState[] {
    return this.db
      .prepare<[], { payload: string }>('SELECT payload FROM hibernated_sessions')
      .all()
      .map((r) => decode(hibernatedSessionStateSchema, JSON.parse(r.payload)))
  }
}
