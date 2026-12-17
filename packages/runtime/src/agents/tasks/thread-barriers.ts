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
    repositoryId?: string
    title?: string
    prompt: string
    messageId: string
  }) => Promise<{ taskId: string; messageId: string }>
  onChanged?: () => void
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
    `)
  }

  attachHooks(hooks: ThreadBarrierRuntimeHooks) {
    this.hooks = hooks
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
      .prepare('SELECT * FROM thread_wait_barriers ORDER BY created_at DESC LIMIT 200')
      .all() as BarrierRow[]
    const out: ThreadWaitBarrier[] = []
    for (const row of rows) {
      let barrier = this.rowToBarrier(row)
      if (filter?.status && barrier.status !== filter.status) continue
      if (
        filter?.destinationTaskId &&
        !(barrier.action.kind === 'send' && barrier.action.taskId === filter.destinationTaskId) &&
        barrier.createdByTaskId !== filter.destinationTaskId
      ) {
        continue
      }
      if (barrier.status === 'waiting' && this.hooks) {
        const evaluated = evaluateThreadWaitBarrier(barrier, this.hooks.lookupTask)
        barrier = { ...barrier, targets: evaluated.targets }
      }
      out.push(barrier)
    }
    return out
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
         SET status = 'triggered', targets_json = ?, triggered_at = ?, updated_at = ?
         WHERE id = ? AND status = 'waiting'`,
      )
      .run(JSON.stringify(barrier.targets), now, now, barrier.id)
    if (claim.changes === 0) {
      return this.get(barrier.id) ?? barrier
    }
    this.hasWaitingBarriers = undefined
    this.hooks?.onChanged?.()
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
              repositoryId: barrier.action.repositoryId,
              title: barrier.action.title,
              prompt: barrier.action.prompt,
              messageId,
            })
      this.db
        .prepare(
          `UPDATE thread_wait_barriers
           SET result_task_id = ?, result_message_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(result.taskId, result.messageId, new Date().toISOString(), barrier.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.db
        .prepare(
          `UPDATE thread_wait_barriers
           SET status = 'failed', error = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(message.slice(0, 1000), new Date().toISOString(), barrier.id)
    }
    return this.get(barrier.id) ?? barrier
  }
}

/** Execute the `thread_wait_barrier` MCP tool call from an active agent run. */
export async function runThreadWaitBarrierTool(
  s: Services,
  callerTaskId: string,
  rawPayload: unknown,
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
