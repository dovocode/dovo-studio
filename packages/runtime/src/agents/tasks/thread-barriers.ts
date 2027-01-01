import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  createThreadWaitBarrierRequestSchema,
  decode,
  evaluateThreadWaitBarrier,
  threadWaitBarrierToolInputSchema,
  type CreateThreadWaitBarrierRequest,
  type ThreadBarrierAction,
  type ThreadBarrierTargetStatus,
  type ThreadObservedSnapshot,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

export interface ThreadBarrierRuntimeHooks {
  lookupTask: (taskId: string, runtimeId?: string) => ThreadObservedSnapshot | undefined
  resolveTaskTitle: (taskId: string) => string | undefined
  sendPromptToTask: (
    taskId: string,
    messageId: string,
    prompt: string,
  ) => Promise<{ taskId: string; messageId: string }>
  createThreadAndSend: (input: {
    barrierId: string
    repositoryId?: string
    title?: string
    prompt: string
    messageId: string
  }) => Promise<{ taskId: string; messageId: string }>
  releaseScheduledQueueEntry?: (taskId: string, messageId: string) => void
  onChanged?: () => void
}

const MAX_SCHEDULE_TIMEOUT_MS = 2_147_483_647

interface ScheduledQueueRow {
  task_id: string
  message_id: string
  release_at: number
  created_at: string
}

interface BarrierRow {
  id: string
  status: ThreadWaitBarrier['status']
  mode: ThreadWaitBarrier['mode']
  targets_json: string
  action_json: string
  created_by_task_id: string | null
  created_at: string
  updated_at: string
  triggered_at: string | null
  result_task_id: string | null
  result_message_id: string | null
  error: string | null
}

/**
 * Durable SQLite-backed coordinator for multi-thread Wait Barriers.
 * Survives runtime restarts and offline reconnects, evaluates atomically on workspace commits,
 * and triggers follow-up prompts or new threads at most once.
 */
export class ThreadWaitBarrierStore {
  private hooks?: ThreadBarrierRuntimeHooks
  private evaluating = false
  private rerunRequested = false
  private hasWaitingBarriers?: boolean
  private scheduleTimer?: ReturnType<typeof setTimeout>
  private dispatchRetries = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; attempts: number }
  >()
  private disposed = false

  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS thread_wait_barriers (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        mode TEXT NOT NULL,
        targets_json TEXT NOT NULL,
        action_json TEXT NOT NULL,
        created_by_task_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        triggered_at TEXT,
        result_task_id TEXT,
        result_message_id TEXT,
        error TEXT
      );
      CREATE TABLE IF NOT EXISTS scheduled_queue_releases (
        task_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        release_at INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (task_id, message_id)
      );
      CREATE INDEX IF NOT EXISTS idx_scheduled_queue_releases_at
        ON scheduled_queue_releases (release_at);
    `)
  }

  attachHooks(hooks: ThreadBarrierRuntimeHooks, options?: { deferStartupSweep?: boolean }) {
    this.hooks = hooks
    if (!options?.deferStartupSweep) {
      this.sweepScheduledQueueReleases()
      void this.recoverInterruptedDispatches()
    }
  }

  /** Recover barriers that crashed mid-dispatch (`status = 'dispatching'`) on a previous process.
   * Because dispatch uses the deterministic `barrier:<id>` messageId, replaying is idempotent. */
  async recoverInterruptedDispatches(): Promise<number> {
    if (!this.hooks) return 0
    const stuck = this.db
      .prepare(`SELECT * FROM thread_wait_barriers WHERE status = 'dispatching'`)
      .all() as BarrierRow[]
    for (const row of stuck) {
      await this.dispatchClaimed(this.rowToBarrier(row))
    }
    return stuck.length
  }

  dispose() {
    this.disposed = true
    if (this.scheduleTimer) {
      clearTimeout(this.scheduleTimer)
      this.scheduleTimer = undefined
    }
    for (const entry of this.dispatchRetries.values()) clearTimeout(entry.timer)
    this.dispatchRetries.clear()
  }

  /** Durably persist a scheduled queue release (survives runtime restarts and delays > 24.8 days). */
  scheduleQueueRelease(taskId: string, messageId: string, releaseAtMs: number): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO scheduled_queue_releases (task_id, message_id, release_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(task_id, message_id) DO UPDATE SET release_at = excluded.release_at`,
      )
      .run(taskId, messageId, Math.floor(releaseAtMs), now)
    this.sweepScheduledQueueReleases()
  }

  cancelScheduledQueueRelease(taskId: string, messageId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM scheduled_queue_releases WHERE task_id = ? AND message_id = ?')
      .run(taskId, messageId)
    if (res.changes > 0) this.armScheduleTimer()
    return res.changes > 0
  }

  scheduledQueueReleases(taskId: string): Map<string, string> {
    const rows = this.db
      .prepare('SELECT message_id, release_at FROM scheduled_queue_releases WHERE task_id = ?')
      .all(taskId) as Array<{ message_id: string; release_at: number }>
    return new Map(rows.map((row) => [row.message_id, new Date(row.release_at).toISOString()]))
  }

  sweepScheduledQueueReleases(nowMs = Date.now()): number {
    if (!this.hooks?.releaseScheduledQueueEntry) {
      this.armScheduleTimer(nowMs)
      return 0
    }
    const due = this.db
      .prepare(
        'SELECT task_id, message_id, release_at, created_at FROM scheduled_queue_releases WHERE release_at <= ? ORDER BY release_at ASC',
      )
      .all(nowMs) as ScheduledQueueRow[]
    let released = 0
    for (const row of due) {
      try {
        this.hooks.releaseScheduledQueueEntry(row.task_id, row.message_id)
        const deleted = this.db
          .prepare('DELETE FROM scheduled_queue_releases WHERE task_id = ? AND message_id = ?')
          .run(row.task_id, row.message_id)
        if (deleted.changes > 0) released++
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error
            ? Number((error as { status?: unknown }).status)
            : undefined
        if (status === 404 || status === 410) {
          this.db
            .prepare('DELETE FROM scheduled_queue_releases WHERE task_id = ? AND message_id = ?')
            .run(row.task_id, row.message_id)
        } else {
          // Transient failure: retain row and retry after backoff instead of dropping the scheduled item.
          this.db
            .prepare(
              'UPDATE scheduled_queue_releases SET release_at = ? WHERE task_id = ? AND message_id = ?',
            )
            .run(nowMs + 5000, row.task_id, row.message_id)
          console.error(
            `[thread-barriers] failed to release scheduled queue entry ${row.task_id}/${row.message_id}:`,
            error,
          )
        }
      }
    }
    this.armScheduleTimer(nowMs)
    return released
  }

  private armScheduleTimer(nowMs = Date.now()) {
    if (this.scheduleTimer) {
      clearTimeout(this.scheduleTimer)
      this.scheduleTimer = undefined
    }
    const next = this.db
      .prepare('SELECT release_at FROM scheduled_queue_releases ORDER BY release_at ASC LIMIT 1')
      .get() as { release_at: number } | undefined
    if (!next) return
    const delayMs = Math.max(0, Math.min(next.release_at - nowMs, MAX_SCHEDULE_TIMEOUT_MS))
    this.scheduleTimer = setTimeout(() => {
      this.scheduleTimer = undefined
      try {
        this.sweepScheduledQueueReleases()
      } catch (error) {
        console.error('[thread-barriers] scheduled queue release sweep failed:', error)
      }
    }, delayMs)
    this.scheduleTimer.unref()
  }

  private rowToBarrier(row: BarrierRow): ThreadWaitBarrier {
    return {
      id: row.id,
      status: row.status,
      mode: row.mode,
      targets: JSON.parse(row.targets_json) as ThreadBarrierTargetStatus[],
      action: JSON.parse(row.action_json) as ThreadBarrierAction,
      ...(row.created_by_task_id ? { createdByTaskId: row.created_by_task_id } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...(row.triggered_at ? { triggeredAt: row.triggered_at } : {}),
      ...(row.result_task_id ? { resultTaskId: row.result_task_id } : {}),
      ...(row.result_message_id ? { resultMessageId: row.result_message_id } : {}),
      ...(row.error ? { error: row.error } : {}),
    }
  }

  create(input: CreateThreadWaitBarrierRequest): ThreadWaitBarrier {
    if (!input.targets.length) {
      throw new HttpError(400, 'Select at least one thread to wait for.')
    }
    const now = new Date().toISOString()
    const deduped = new Map<string, ThreadBarrierTargetStatus>()
    for (const target of input.targets) {
      const key = `${target.runtimeId ?? ''}:${target.taskId}`
      if (deduped.has(key)) continue
      const title = target.title?.trim() || this.hooks?.resolveTaskTitle(target.taskId)
      deduped.set(key, {
        taskId: target.taskId,
        ...(target.runtimeId ? { runtimeId: target.runtimeId } : {}),
        ...(title ? { title } : {}),
        desiredStates: target.desiredStates.length > 0 ? [...target.desiredStates] : ['done'],
        satisfied: false,
      })
    }
    const barrier: ThreadWaitBarrier = {
      id: randomUUID(),
      status: 'waiting',
      mode: input.mode ?? 'all',
      targets: [...deduped.values()],
      action: input.action,
      ...(input.createdByTaskId ? { createdByTaskId: input.createdByTaskId } : {}),
      createdAt: now,
      updatedAt: now,
    }
    this.db
      .prepare(
        `INSERT INTO thread_wait_barriers
         (id, status, mode, targets_json, action_json, created_by_task_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        barrier.id,
        barrier.status,
        barrier.mode,
        JSON.stringify(barrier.targets),
        JSON.stringify(barrier.action),
        barrier.createdByTaskId ?? null,
        barrier.createdAt,
        barrier.updatedAt,
      )
    this.hasWaitingBarriers = true
    this.hooks?.onChanged?.()
    void this.evaluateAll()
    return this.get(barrier.id) ?? barrier
  }

  /** Return destination task IDs that currently have at least one waiting `send` barrier. */
  waitingDestinationTaskIds(): Set<string> {
    if (this.hasWaitingBarriers === false) return new Set()
    const rows = this.db
      .prepare(`SELECT action_json FROM thread_wait_barriers WHERE status = 'waiting'`)
      .all() as { action_json: string }[]
    this.hasWaitingBarriers = rows.length > 0
    const ids = new Set<string>()
    for (const row of rows) {
      try {
        const action = JSON.parse(row.action_json) as ThreadBarrierAction
        if (action.kind === 'send' && action.taskId) ids.add(action.taskId)
      } catch {
        // Ignore malformed action payloads.
      }
    }
    return ids
  }

  get(id: string): ThreadWaitBarrier | undefined {
    const row = this.db.prepare('SELECT * FROM thread_wait_barriers WHERE id = ?').get(id) as
      | BarrierRow
      | undefined
    if (!row) return undefined
    const barrier = this.rowToBarrier(row)
    if (barrier.status === 'waiting' && this.hooks) {
      const evaluated = evaluateThreadWaitBarrier(barrier, this.hooks.lookupTask)
      return { ...barrier, targets: evaluated.targets }
    }
    return barrier
  }

  list(filter?: {
    status?: ThreadWaitBarrier['status']
    destinationTaskId?: string
  }): ThreadWaitBarrier[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM thread_wait_barriers
         WHERE (@status IS NULL OR status = @status)
           AND (@taskId IS NULL
             OR created_by_task_id = @taskId
             OR (json_extract(action_json, '$.kind') = 'send'
               AND json_extract(action_json, '$.taskId') = @taskId))
         ORDER BY created_at DESC LIMIT 200`,
      )
      .all({
        status: filter?.status ?? null,
        taskId: filter?.destinationTaskId ?? null,
      }) as BarrierRow[]
    return rows.map((row) => {
      const barrier = this.rowToBarrier(row)
      if (barrier.status !== 'waiting' || !this.hooks) return barrier
      const evaluated = evaluateThreadWaitBarrier(barrier, this.hooks.lookupTask)
      return { ...barrier, targets: evaluated.targets }
    })
  }

  cancel(id: string): ThreadWaitBarrier {
    const now = new Date().toISOString()
    const info = this.db
      .prepare(
        `UPDATE thread_wait_barriers
         SET status = 'cancelled', updated_at = ?
         WHERE id = ? AND status = 'waiting'`,
      )
      .run(now, id)
    if (info.changes > 0) {
      this.hasWaitingBarriers = undefined
      this.hooks?.onChanged?.()
    }
    const found = this.get(id)
    if (!found) throw new HttpError(404, 'Wait barrier not found.')
    if (info.changes === 0 && found.status !== 'cancelled') {
      throw new HttpError(409, `Wait barrier is already ${found.status}.`)
    }
    return found
  }

  async triggerNow(id: string): Promise<ThreadWaitBarrier> {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Wait barrier not found.')
    if (current.status !== 'waiting') {
      throw new HttpError(409, `Wait barrier is already ${current.status}.`)
    }
    return this.claimAndDispatch(current)
  }

  /** Re-evaluate all waiting barriers against current runtime state and fire any that are satisfied. */
  async evaluateAll(): Promise<void> {
    if (!this.hooks || this.hasWaitingBarriers === false) return
    if (this.evaluating) {
      this.rerunRequested = true
      return
    }
    this.evaluating = true
    try {
      do {
        this.rerunRequested = false
        const rows = this.db
          .prepare(`SELECT * FROM thread_wait_barriers WHERE status = 'waiting'`)
          .all() as BarrierRow[]
        if (rows.length === 0) {
          this.hasWaitingBarriers = false
          continue
        }
        this.hasWaitingBarriers = true
        for (const row of rows) {
          const barrier = this.rowToBarrier(row)
          const now = new Date().toISOString()
          const evaluated = evaluateThreadWaitBarrier(barrier, this.hooks.lookupTask, now)
          if (JSON.stringify(evaluated.targets) !== row.targets_json) {
            this.db
              .prepare(
                `UPDATE thread_wait_barriers SET targets_json = ?, updated_at = ? WHERE id = ? AND status = 'waiting'`,
              )
              .run(JSON.stringify(evaluated.targets), now, barrier.id)
          }
          if (evaluated.ready) {
            await this.claimAndDispatch({ ...barrier, targets: evaluated.targets })
            this.hasWaitingBarriers = undefined
          }
        }
      } while (this.rerunRequested)
    } finally {
      this.evaluating = false
    }
  }

  private async claimAndDispatch(barrier: ThreadWaitBarrier): Promise<ThreadWaitBarrier> {
    if (!this.hooks) throw new HttpError(503, 'Barrier runtime hooks not initialized.')
    const now = new Date().toISOString()
    const claim = this.db
      .prepare(
        `UPDATE thread_wait_barriers
         SET status = 'dispatching', targets_json = ?, updated_at = ?
         WHERE id = ? AND status = 'waiting'`,
      )
      .run(JSON.stringify(barrier.targets), now, barrier.id)
    if (claim.changes === 0) {
      return this.get(barrier.id) ?? barrier
    }
    this.hasWaitingBarriers = undefined
    return this.dispatchClaimed({ ...barrier, status: 'dispatching', updatedAt: now })
  }

  private clearDispatchRetry(id: string) {
    const existing = this.dispatchRetries.get(id)
    if (!existing) return
    clearTimeout(existing.timer)
    this.dispatchRetries.delete(id)
  }

  private isTransientDispatchError(error: unknown): boolean {
    return (
      error instanceof HttpError &&
      (error.status === 409 || error.status === 429 || error.status === 503)
    )
  }

  private async dispatchClaimed(barrier: ThreadWaitBarrier): Promise<ThreadWaitBarrier> {
    if (!this.hooks) throw new HttpError(503, 'Barrier runtime hooks not initialized.')
    const messageId = `barrier:${barrier.id}`
    try {
      const result =
        barrier.action.kind === 'send'
          ? await this.hooks.sendPromptToTask(
              barrier.action.taskId,
              messageId,
              barrier.action.prompt,
            )
          : await this.hooks.createThreadAndSend({
              barrierId: barrier.id,
              repositoryId: barrier.action.repositoryId,
              title: barrier.action.title,
              prompt: barrier.action.prompt,
              messageId,
            })
      this.clearDispatchRetry(barrier.id)
      const finishedAt = new Date().toISOString()
      this.db
        .prepare(
          `UPDATE thread_wait_barriers
           SET status = 'triggered', triggered_at = COALESCE(triggered_at, ?), result_task_id = ?, result_message_id = ?, error = NULL, updated_at = ?
           WHERE id = ? AND status = 'dispatching'`,
        )
        .run(finishedAt, result.taskId, result.messageId, finishedAt, barrier.id)
      this.hooks.onChanged?.()
    } catch (error) {
      if (!this.disposed && this.isTransientDispatchError(error)) {
        const delays = [350, 1000, 2500, 5000, 8000]
        const prev = this.dispatchRetries.get(barrier.id)
        const attempts = (prev?.attempts ?? 0) + 1
        if (attempts <= delays.length) {
          if (prev) clearTimeout(prev.timer)
          const delay = delays[attempts - 1] ?? 8000
          const timer = setTimeout(() => {
            const current = this.dispatchRetries.get(barrier.id)
            if (!current || current.timer !== timer || this.disposed) return
            const fresh = this.get(barrier.id)
            if (fresh && fresh.status === 'dispatching') {
              void this.dispatchClaimed(fresh)
            } else {
              this.dispatchRetries.delete(barrier.id)
            }
          }, delay)
          timer.unref?.()
          this.dispatchRetries.set(barrier.id, { timer, attempts })
          return this.get(barrier.id) ?? barrier
        }
      }
      this.clearDispatchRetry(barrier.id)
      const message = error instanceof Error ? error.message : String(error)
      this.db
        .prepare(
          `UPDATE thread_wait_barriers
           SET status = 'failed', error = ?, updated_at = ?
           WHERE id = ? AND status = 'dispatching'`,
        )
        .run(message.slice(0, 1000), new Date().toISOString(), barrier.id)
      this.hooks.onChanged?.()
    }
    return this.get(barrier.id) ?? barrier
  }
}

/** Execute the `thread_wait_barrier` MCP tool call from an active agent run. */
export async function runThreadWaitBarrierTool(
  s: Services,
  callerTaskId: string,
  rawPayload: unknown,
  readOnly = false,
): Promise<unknown> {
  const bodyObj =
    rawPayload && typeof rawPayload === 'object' && 'command' in rawPayload
      ? (rawPayload as { command: unknown }).command
      : rawPayload
  const cmd = decode(threadWaitBarrierToolInputSchema, bodyObj)

  if (cmd.action === 'list') {
    const barriers = s.threadBarriers.list({
      ...(cmd.status ? { status: cmd.status } : {}),
      ...(cmd.destinationTaskId ? { destinationTaskId: cmd.destinationTaskId } : {}),
    })
    return { barriers, count: barriers.length }
  }

  if (cmd.action === 'get') {
    if (!cmd.barrierId) throw new HttpError(400, 'barrierId is required for action="get".')
    const barrier = s.threadBarriers.get(cmd.barrierId)
    if (!barrier) throw new HttpError(404, 'Wait barrier not found.')
    return { barrier }
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] thread_wait_barrier.${cmd.action} requires write access.`)
  }

  if (cmd.action === 'cancel') {
    if (!cmd.barrierId) throw new HttpError(400, 'barrierId is required for action="cancel".')
    return { barrier: s.threadBarriers.cancel(cmd.barrierId) }
  }

  if (cmd.action === 'trigger_now') {
    if (!cmd.barrierId) throw new HttpError(400, 'barrierId is required for action="trigger_now".')
    return { barrier: await s.threadBarriers.triggerNow(cmd.barrierId) }
  }

  // action === 'create'
  if (!cmd.targets?.length) {
    throw new HttpError(400, 'targets (1+ thread IDs with desiredStates) is required for create.')
  }
  if (!cmd.prompt?.trim()) {
    throw new HttpError(400, 'prompt is required for action="create".')
  }
  const dest = cmd.destination ?? 'current_thread'
  const action: ThreadBarrierAction =
    dest === 'new_thread'
      ? {
          kind: 'new-thread',
          ...(cmd.repositoryId ? { repositoryId: cmd.repositoryId } : {}),
          ...(cmd.title ? { title: cmd.title } : {}),
          prompt: cmd.prompt.trim(),
        }
      : {
          kind: 'send',
          taskId:
            dest === 'target_thread' && cmd.destinationTaskId
              ? cmd.destinationTaskId
              : callerTaskId,
          prompt: cmd.prompt.trim(),
        }

  const req = decode(createThreadWaitBarrierRequestSchema, {
    mode: cmd.mode ?? 'all',
    targets: cmd.targets,
    action,
    createdByTaskId: callerTaskId,
  })
  const barrier = s.threadBarriers.create(req)
  return { barrier }
}
