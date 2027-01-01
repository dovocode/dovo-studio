import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { RuntimeCommit } from '../storage/runtime-commit.js'
import type { RuntimeScope } from './runtime-scope.js'

export type DurableWaitKind =
  | 'thread_settled'
  | 'child_complete'
  | 'bot_ask_reply'
  | 'pr_checks'
  | 'operation_complete'
  | 'deadline'
  | 'custom'

export type DurableWaitStatus = 'waiting' | 'matched' | 'timed_out' | 'cancelled'

export interface DurableWaitRecord {
  id: string
  taskId: string
  kind: DurableWaitKind
  targetId: string
  status: DurableWaitStatus
  condition: Record<string, unknown>
  deadlineAt?: string
  matchedAt?: string
  result?: unknown
  createdAt: string
  updatedAt: string
}

type WaitRow = {
  id: string
  task_id: string
  kind: string
  target_id: string
  status: string
  condition_json: string
  deadline_at: string | null
  matched_at: string | null
  result_json: string | null
  created_at: string
  updated_at: string
}

function rowToWait(row: WaitRow): DurableWaitRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    kind: row.kind as DurableWaitKind,
    targetId: row.target_id,
    status: row.status as DurableWaitStatus,
    condition: safeParseObj(row.condition_json),
    deadlineAt: row.deadline_at ?? undefined,
    matchedAt: row.matched_at ?? undefined,
    result: row.result_json ? safeParseUnknown(row.result_json) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function safeParseObj(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function safeParseUnknown(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/**
 * Event-driven durable waits and deadlines backed by core SQLite, `RuntimeCommit`
 * outbox events, and `RuntimeScope` deadline scheduling.
 *
 * Replaces 250ms SQLite polling loops with immediate commit-triggered wakeups.
 */
export class DurableWaitStore {
  private readonly topicWaiters = new Map<string, Set<() => void>>()
  private readonly unsubscribeCommit: () => void

  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
    private readonly scope?: RuntimeScope,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS durable_waits (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        status TEXT NOT NULL,
        condition_json TEXT NOT NULL,
        deadline_at TEXT,
        matched_at TEXT,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS durable_waits_status_idx
        ON durable_waits (status, kind, target_id);
      CREATE INDEX IF NOT EXISTS durable_waits_task_idx
        ON durable_waits (task_id, status);
    `)
    this.unsubscribeCommit = this.commit.subscribe('*', (event) => {
      this.notifyTopic(event.topic)
      this.notifyTopic(`${event.topic}:${event.scope}`)
    })
  }

  close(): void {
    this.unsubscribeCommit()
    for (const bucket of this.topicWaiters.values()) {
      for (const wake of bucket) wake()
    }
    this.topicWaiters.clear()
  }

  /** Signal any in-process event waiters listening on `topic` or wildcard `*`. */
  notifyTopic(topic: string): void {
    const exact = this.topicWaiters.get(topic)
    if (exact) {
      for (const wake of [...exact]) wake()
    }
    if (topic !== '*') {
      const wildcard = this.topicWaiters.get('*')
      if (wildcard) {
        for (const wake of [...wildcard]) wake()
      }
    }
  }

  /**
   * Event-driven wait that resolves immediately on any matching topic signal, deadline, or abort.
   * Used by `watch.wait` and coordinator waits instead of fixed-interval polling.
   */
  waitForSignal(opts: {
    topics: readonly string[]
    timeoutMs: number
    signal?: AbortSignal
  }): Promise<'signaled' | 'timeout' | 'aborted'> {
    if (opts.signal?.aborted) return Promise.resolve('aborted')
    const ms = Math.max(1, opts.timeoutMs)
    return new Promise((resolve) => {
      let settled = false
      const topics = opts.topics.length ? opts.topics : ['*']
      const cleanup = () => {
        clearTimeout(timer)
        opts.signal?.removeEventListener('abort', onAbort)
        for (const topic of topics) {
          const bucket = this.topicWaiters.get(topic)
          if (!bucket) continue
          bucket.delete(onSignal)
          if (bucket.size === 0) this.topicWaiters.delete(topic)
        }
      }
      const finish = (reason: 'signaled' | 'timeout' | 'aborted') => {
        if (settled) return
        settled = true
        cleanup()
        resolve(reason)
      }
      const onSignal = () => finish('signaled')
      const onAbort = () => finish('aborted')
      const timer = setTimeout(() => finish('timeout'), ms)
      timer.unref?.()
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      for (const topic of topics) {
        let bucket = this.topicWaiters.get(topic)
        if (!bucket) {
          bucket = new Set()
          this.topicWaiters.set(topic, bucket)
        }
        bucket.add(onSignal)
      }
    })
  }

  register(input: {
    id?: string
    taskId: string
    kind: DurableWaitKind
    targetId: string
    condition?: Record<string, unknown>
    deadlineAt?: string
  }): DurableWaitRecord {
    const id = input.id ?? `wait_${randomUUID()}`
    const nowIso = new Date().toISOString()
    const record = this.commit.commit('durable-waits', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO durable_waits
             (id, task_id, kind, target_id, status, condition_json, deadline_at, matched_at, result_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'waiting', ?, ?, NULL, NULL, ?, ?)`,
        )
        .run(
          id,
          input.taskId,
          input.kind,
          input.targetId,
          JSON.stringify(input.condition ?? {}),
          input.deadlineAt ?? null,
          nowIso,
          nowIso,
        )
      ctx.emit('wait.registered', input.targetId, { id, kind: input.kind, taskId: input.taskId })
      return this.require(id)
    })
    if (record.deadlineAt && this.scope) {
      const deadlineMs = Date.parse(record.deadlineAt)
      if (Number.isFinite(deadlineMs)) {
        this.scope.scheduler.scheduleDeadline(`durable-wait:${record.id}`, deadlineMs, () => {
          this.expireById(record.id)
        })
      }
    }
    return record
  }

  get(id: string): DurableWaitRecord | undefined {
    const row = this.db.prepare('SELECT * FROM durable_waits WHERE id = ?').get(id) as
      | WaitRow
      | undefined
    return row ? rowToWait(row) : undefined
  }

  require(id: string): DurableWaitRecord {
    const found = this.get(id)
    if (!found) throw new HttpError(404, `Durable wait ${id} not found.`)
    return found
  }

  list(filter?: {
    taskId?: string
    kind?: DurableWaitKind
    targetId?: string
    status?: DurableWaitStatus
  }): DurableWaitRecord[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.taskId) {
      clauses.push('task_id = ?')
      params.push(filter.taskId)
    }
    if (filter?.kind) {
      clauses.push('kind = ?')
      params.push(filter.kind)
    }
    if (filter?.targetId) {
      clauses.push('target_id = ?')
      params.push(filter.targetId)
    }
    if (filter?.status) {
      clauses.push('status = ?')
      params.push(filter.status)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM durable_waits ${where} ORDER BY created_at ASC`)
      .all(...params) as WaitRow[]
    return rows.map(rowToWait)
  }

  match(id: string, result?: unknown): DurableWaitRecord {
    return this.commit.commit('durable-waits', (ctx) => {
      const current = this.require(id)
      if (current.status !== 'waiting') return current
      const nowIso = new Date().toISOString()
      this.db
        .prepare(
          `UPDATE durable_waits
           SET status = 'matched', matched_at = ?, result_json = ?, updated_at = ?
           WHERE id = ? AND status = 'waiting'`,
        )
        .run(nowIso, result === undefined ? null : JSON.stringify(result), nowIso, id)
      ctx.emit('wait.matched', current.targetId, {
        id,
        taskId: current.taskId,
        kind: current.kind,
      })
      ctx.afterCommit(() => {
        this.scope?.scheduler.unregister(`durable-wait:${id}`)
        this.notifyTopic(`wait:${id}`)
        this.notifyTopic(`wait:${current.kind}:${current.targetId}`)
      })
      return this.require(id)
    })
  }

  /** Match every waiting record for a `(kind, targetId)` pair atomically. */
  matchByTarget(kind: DurableWaitKind, targetId: string, result?: unknown): DurableWaitRecord[] {
    const waiting = this.list({ kind, targetId, status: 'waiting' })
    return waiting.map((w) => this.match(w.id, result))
  }

  cancel(id: string): DurableWaitRecord {
    return this.commit.commit('durable-waits', (ctx) => {
      const current = this.require(id)
      if (current.status !== 'waiting') return current
      const nowIso = new Date().toISOString()
      this.db
        .prepare(
          `UPDATE durable_waits SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'waiting'`,
        )
        .run(nowIso, id)
      ctx.emit('wait.cancelled', current.targetId, { id, taskId: current.taskId })
      ctx.afterCommit(() => {
        this.scope?.scheduler.unregister(`durable-wait:${id}`)
        this.notifyTopic(`wait:${id}`)
      })
      return this.require(id)
    })
  }

  expireById(id: string): boolean {
    const current = this.get(id)
    if (!current || current.status !== 'waiting') return false
    return this.commit.commit('durable-waits', (ctx) => {
      const nowIso = new Date().toISOString()
      const info = this.db
        .prepare(
          `UPDATE durable_waits SET status = 'timed_out', updated_at = ? WHERE id = ? AND status = 'waiting'`,
        )
        .run(nowIso, id)
      if (info.changes > 0) {
        ctx.emit('wait.timed_out', current.targetId, { id, taskId: current.taskId })
        ctx.afterCommit(() => this.notifyTopic(`wait:${id}`))
      }
      return info.changes > 0
    })
  }

  /** Expire all waiting rows whose `deadline_at <= nowIso` and reschedule future ones on startup. */
  recoverOnStartup(nowMs = Date.now()): { expired: number; rescheduled: number } {
    const nowIso = new Date(nowMs).toISOString()
    const waiting = this.list({ status: 'waiting' })
    let expired = 0
    let rescheduled = 0
    for (const item of waiting) {
      if (!item.deadlineAt) continue
      if (item.deadlineAt <= nowIso) {
        if (this.expireById(item.id)) expired += 1
      } else if (this.scope) {
        const ms = Date.parse(item.deadlineAt)
        if (Number.isFinite(ms)) {
          this.scope.scheduler.scheduleDeadline(`durable-wait:${item.id}`, ms, () => {
            this.expireById(item.id)
          })
          rescheduled += 1
        }
      }
    }
    return { expired, rescheduled }
  }
}
