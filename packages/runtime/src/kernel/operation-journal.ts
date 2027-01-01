import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { RuntimeCommit } from '../storage/runtime-commit.js'

export type OperationJournalState =
  | 'prepared'
  | 'awaiting_decision'
  | 'dispatched'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'unknown'

export interface OperationJournalPayload {
  kind?: string
  title?: string
  target: Record<string, unknown>
  input: Record<string, unknown>
  approvedByDeviceId?: string
  approvedAt?: string
  rejectedByDeviceId?: string
  rejectedAt?: string
  decisionNote?: string
  result?: unknown
  error?: string
  reconciledByDeviceId?: string
  reconciledAt?: string
  reconciliationNote?: string
}

export interface OperationJournalEntry {
  id: string
  actionKey: string
  idempotencyKey?: string
  taskId?: string
  state: OperationJournalState
  digest: string
  receiptId?: string
  payload: OperationJournalPayload
  createdAt: string
  updatedAt: string
}

export interface PrepareOperationInput {
  actionKey: string
  idempotencyKey?: string
  taskId?: string
  kind?: string
  title?: string
  target: Record<string, unknown>
  input: Record<string, unknown>
  requiresDecision?: boolean
  /** Optional explicit pre-verified digest (e.g. from prepareRuntimePrStackMerge). */
  digest?: string
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(canonicalize)
  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    const v = record[key]
    if (v !== undefined) out[key] = canonicalize(v)
  }
  return out
}

export function computeOperationDigest(
  actionKey: string,
  target: Record<string, unknown>,
  input: Record<string, unknown>,
): string {
  const canonical = JSON.stringify(canonicalize({ actionKey, target, input }))
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`
}

type OperationRow = {
  id: string
  action_key: string
  idempotency_key: string | null
  task_id: string | null
  state: string
  payload: string
  digest: string | null
  receipt_id: string | null
  created_at: string
  updated_at: string
}

function rowToEntry(row: OperationRow): OperationJournalEntry {
  let parsed: OperationJournalPayload
  try {
    const raw = JSON.parse(row.payload) as Partial<OperationJournalPayload>
    parsed = {
      kind: raw.kind,
      title: raw.title,
      target: raw.target && typeof raw.target === 'object' ? raw.target : {},
      input: raw.input && typeof raw.input === 'object' ? raw.input : {},
      approvedByDeviceId: raw.approvedByDeviceId,
      approvedAt: raw.approvedAt,
      rejectedByDeviceId: raw.rejectedByDeviceId,
      rejectedAt: raw.rejectedAt,
      decisionNote: raw.decisionNote,
      result: raw.result,
      error: raw.error,
      reconciledByDeviceId: raw.reconciledByDeviceId,
      reconciledAt: raw.reconciledAt,
      reconciliationNote: raw.reconciliationNote,
    }
  } catch {
    parsed = { target: {}, input: {} }
  }
  return {
    id: row.id,
    actionKey: row.action_key,
    idempotencyKey: row.idempotency_key ?? undefined,
    taskId: row.task_id ?? undefined,
    state: row.state as OperationJournalState,
    digest: row.digest ?? computeOperationDigest(row.action_key, parsed.target, parsed.input),
    receiptId: row.receipt_id ?? undefined,
    payload: parsed,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Durable external side-effect journal backed by core SQLite and `RuntimeCommit`.
 *
 * State machine:
 *   prepared <-> awaiting_decision -> dispatched -> succeeded | failed | unknown
 *   prepared | awaiting_decision -> cancelled
 *   dispatched -> cancelled ONLY when live cancellation is explicitly confirmed
 *   dispatched -> unknown on runtime startup recovery (never auto-replayed)
 *
 * Approvals and dispatches are strictly content-bound by SHA-256 digest of
 * `(actionKey, target, input)` so stale or mutated payloads cannot execute.
 */
export class OperationJournal {
  private readonly selectById: Database.Statement<[string]>
  private readonly selectByIdempotency: Database.Statement<[string, string]>
  private readonly insertStmt: Database.Statement<
    [
      string,
      string,
      string | null,
      string | null,
      string,
      string,
      string,
      string | null,
      string,
      string,
    ]
  >
  private readonly updateStmt: Database.Statement<[string, string, string | null, string, string]>

  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
    private readonly onChange?: () => void,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS operation_journal (
        id TEXT PRIMARY KEY,
        action_key TEXT NOT NULL,
        idempotency_key TEXT,
        task_id TEXT,
        state TEXT NOT NULL,
        payload TEXT NOT NULL,
        digest TEXT,
        receipt_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS operation_journal_state_idx
        ON operation_journal (state, updated_at);
      CREATE INDEX IF NOT EXISTS operation_journal_idem_idx
        ON operation_journal (action_key, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS operation_journal_digest_idx
        ON operation_journal (action_key, digest, state);
    `)
    this.selectById = this.db.prepare('SELECT * FROM operation_journal WHERE id = ?')
    this.selectByIdempotency = this.db.prepare(
      'SELECT * FROM operation_journal WHERE action_key = ? AND idempotency_key = ? ORDER BY created_at DESC LIMIT 1',
    )
    this.insertStmt = this.db.prepare(
      `INSERT INTO operation_journal
         (id, action_key, idempotency_key, task_id, state, payload, digest, receipt_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    this.updateStmt = this.db.prepare(
      `UPDATE operation_journal
       SET state = ?, payload = ?, receipt_id = COALESCE(?, receipt_id), updated_at = ?
       WHERE id = ?`,
    )
  }

  get revision(): number {
    return this.commit.topicRevision('operation-journal')
  }

  get(id: string): OperationJournalEntry | undefined {
    const row = this.selectById.get(id) as OperationRow | undefined
    return row ? rowToEntry(row) : undefined
  }

  require(id: string): OperationJournalEntry {
    const entry = this.get(id)
    if (!entry) throw new HttpError(404, `Operation ${id} not found.`)
    return entry
  }

  list(filter?: {
    state?: OperationJournalState
    taskId?: string
    actionKey?: string
    limit?: number
  }): OperationJournalEntry[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.state) {
      clauses.push('state = ?')
      params.push(filter.state)
    }
    if (filter?.taskId) {
      clauses.push('task_id = ?')
      params.push(filter.taskId)
    }
    if (filter?.actionKey) {
      clauses.push('action_key = ?')
      params.push(filter.actionKey)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit = Math.max(1, Math.min(filter?.limit ?? 200, 1000))
    const rows = this.db
      .prepare(`SELECT * FROM operation_journal ${where} ORDER BY updated_at DESC LIMIT ?`)
      .all(...params, limit) as OperationRow[]
    return rows.map(rowToEntry)
  }

  /** Find an already-approved prepared operation matching the exact content-bound digest. */
  findApprovedForDigest(
    actionKey: string,
    digest: string,
    taskId?: string,
  ): OperationJournalEntry | undefined {
    const rows = (
      taskId
        ? this.db
            .prepare(
              `SELECT * FROM operation_journal
               WHERE action_key = ? AND digest = ? AND task_id = ? AND state = 'prepared'
               ORDER BY updated_at DESC LIMIT 10`,
            )
            .all(actionKey, digest, taskId)
        : this.db
            .prepare(
              `SELECT * FROM operation_journal
               WHERE action_key = ? AND digest = ? AND state = 'prepared'
               ORDER BY updated_at DESC LIMIT 10`,
            )
            .all(actionKey, digest)
    ) as OperationRow[]
    for (const row of rows) {
      const entry = rowToEntry(row)
      if (entry.payload.approvedByDeviceId && entry.payload.approvedAt) {
        return entry
      }
    }
    return undefined
  }

  /** Stage a new operation or return the existing entry for a matching idempotency key and digest. */
  prepare(input: PrepareOperationInput): OperationJournalEntry {
    const digest =
      input.digest ?? computeOperationDigest(input.actionKey, input.target, input.input)
    return this.commit.commit('operation-journal', (ctx) => {
      if (input.idempotencyKey) {
        const existingRow = this.selectByIdempotency.get(input.actionKey, input.idempotencyKey) as
          | OperationRow
          | undefined
        if (existingRow) {
          const existing = rowToEntry(existingRow)
          if (existing.digest !== digest) {
            throw new HttpError(
              409,
              'Idempotency key already belongs to an operation with a different target or payload.',
            )
          }
          return existing
        }
      }
      const id = `op_${randomUUID()}`
      const nowIso = new Date().toISOString()
      const state: OperationJournalState = input.requiresDecision ? 'awaiting_decision' : 'prepared'
      const payload: OperationJournalPayload = {
        kind: input.kind,
        title: input.title,
        target: input.target,
        input: input.input,
      }
      this.insertStmt.run(
        id,
        input.actionKey,
        input.idempotencyKey ?? null,
        input.taskId ?? null,
        state,
        JSON.stringify(payload),
        digest,
        null,
        nowIso,
        nowIso,
      )
      ctx.emit(
        state === 'awaiting_decision' ? 'operation.awaiting_decision' : 'operation.prepared',
        input.taskId ?? id,
        { id, actionKey: input.actionKey, digest, state },
      )
      ctx.afterCommit(() => this.onChange?.())
      return this.require(id)
    })
  }

  /** Approve a staged operation, verifying that its content-bound digest has not changed. */
  approve(
    id: string,
    opts: { deviceId: string; expectedDigest: string; note?: string },
  ): OperationJournalEntry {
    return this.commit.commit('operation-journal', (ctx) => {
      const current = this.require(id)
      if (current.digest !== opts.expectedDigest) {
        throw new HttpError(
          409,
          'Operation target or payload changed since preparation; approval rejected.',
        )
      }
      if (current.state === 'prepared' && current.payload.approvedByDeviceId === opts.deviceId) {
        return current
      }
      if (current.state !== 'awaiting_decision' && current.state !== 'prepared') {
        throw new HttpError(
          409,
          `Operation ${id} is in state "${current.state}" and cannot be approved.`,
        )
      }
      const nowIso = new Date().toISOString()
      const nextPayload: OperationJournalPayload = {
        ...current.payload,
        approvedByDeviceId: opts.deviceId,
        approvedAt: nowIso,
        ...(opts.note ? { decisionNote: opts.note } : {}),
      }
      this.updateStmt.run('prepared', JSON.stringify(nextPayload), null, nowIso, id)
      ctx.emit('operation.approved', current.taskId ?? id, {
        id,
        actionKey: current.actionKey,
        digest: current.digest,
        deviceId: opts.deviceId,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.require(id)
    })
  }

  /** Reject or cancel an operation. Live dispatched operations require confirmed live cancellation. */
  cancel(
    id: string,
    opts?: { deviceId?: string; note?: string; liveCancelConfirmed?: boolean },
  ): OperationJournalEntry {
    return this.commit.commit('operation-journal', (ctx) => {
      const current = this.require(id)
      if (current.state === 'cancelled') return current
      if (current.state === 'dispatched' && !opts?.liveCancelConfirmed) {
        throw new HttpError(
          409,
          `Operation ${id} is already dispatched and cannot be silently cancelled without live cancel confirmation.`,
        )
      }
      if (
        current.state !== 'prepared' &&
        current.state !== 'awaiting_decision' &&
        !(current.state === 'dispatched' && opts?.liveCancelConfirmed)
      ) {
        throw new HttpError(
          409,
          `Operation ${id} is in terminal state "${current.state}" and cannot be cancelled.`,
        )
      }
      const nowIso = new Date().toISOString()
      const nextPayload: OperationJournalPayload = {
        ...current.payload,
        ...(opts?.deviceId ? { rejectedByDeviceId: opts.deviceId, rejectedAt: nowIso } : {}),
        ...(opts?.note ? { decisionNote: opts.note } : {}),
      }
      this.updateStmt.run('cancelled', JSON.stringify(nextPayload), null, nowIso, id)
      ctx.emit('operation.cancelled', current.taskId ?? id, {
        id,
        actionKey: current.actionKey,
        digest: current.digest,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.require(id)
    })
  }

  /** Commit pre-dispatch state before triggering an external side effect. */
  dispatch(
    id: string,
    opts: { expectedDigest: string; receiptId?: string },
  ): OperationJournalEntry {
    return this.commit.commit('operation-journal', (ctx) => {
      const current = this.require(id)
      if (current.digest !== opts.expectedDigest) {
        throw new HttpError(
          409,
          'Operation digest mismatch before dispatch; refusing to run mutated payload.',
        )
      }
      if (current.state !== 'prepared') {
        throw new HttpError(409, `Operation ${id} cannot dispatch from state "${current.state}".`)
      }
      const nowIso = new Date().toISOString()
      this.updateStmt.run(
        'dispatched',
        JSON.stringify(current.payload),
        opts.receiptId ?? null,
        nowIso,
        id,
      )
      ctx.emit('operation.dispatched', current.taskId ?? id, {
        id,
        actionKey: current.actionKey,
        digest: current.digest,
        receiptId: opts.receiptId,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.require(id)
    })
  }

  /** Record final outcome after dispatch. */
  settle(
    id: string,
    outcome:
      | { ok: true; result?: unknown; receiptId?: string }
      | { ok: false; error: string; uncertain?: boolean; receiptId?: string },
  ): OperationJournalEntry {
    return this.commit.commit('operation-journal', (ctx) => {
      const current = this.require(id)
      if (current.state !== 'dispatched' && current.state !== 'prepared') {
        throw new HttpError(409, `Operation ${id} cannot settle from state "${current.state}".`)
      }
      const nowIso = new Date().toISOString()
      const nextState: OperationJournalState = outcome.ok
        ? 'succeeded'
        : outcome.uncertain
          ? 'unknown'
          : 'failed'
      const nextPayload: OperationJournalPayload = outcome.ok
        ? { ...current.payload, result: outcome.result }
        : { ...current.payload, error: outcome.error }
      this.updateStmt.run(
        nextState,
        JSON.stringify(nextPayload),
        outcome.receiptId ?? null,
        nowIso,
        id,
      )
      ctx.emit('operation.settled', current.taskId ?? id, {
        id,
        actionKey: current.actionKey,
        state: nextState,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.require(id)
    })
  }

  /**
   * Dispatch an operation with durable pre-dispatch journaling and uncertainty preservation.
   * Confirmed 4xx pre-commit rejections settle as `failed`; transport/5xx/unexpected failures
   * settle as `unknown` so callers never auto-replay an uncertain external side effect.
   */
  async runDispatched<T>(
    id: string,
    opts: {
      expectedDigest: string
      receiptId?: string
      executor: () => Promise<T> | T
    },
  ): Promise<{ entry: OperationJournalEntry; output: T }> {
    const existing = this.require(id)
    if (existing.state === 'succeeded') {
      if (existing.digest !== opts.expectedDigest) {
        throw new HttpError(409, 'Operation digest mismatch on settled replay.')
      }
      return { entry: existing, output: existing.payload.result as T }
    }
    this.dispatch(id, { expectedDigest: opts.expectedDigest, receiptId: opts.receiptId })
    try {
      const output = await opts.executor()
      const settled = this.settle(id, { ok: true, result: output, receiptId: opts.receiptId })
      return { entry: settled, output }
    } catch (error) {
      const isConfirmedClientError =
        error instanceof HttpError && [400, 403, 404, 409, 422].includes(error.status)
      const message = error instanceof Error ? error.message : String(error)
      this.settle(id, {
        ok: false,
        error: message,
        uncertain: !isConfirmedClientError,
        receiptId: opts.receiptId,
      })
      throw error
    }
  }

  /** Startup reconciliation: move any stale `dispatched` operations to `unknown` (never auto-replay). */
  reconcileOnStartup(): number {
    return this.commit.commit('operation-journal', (ctx) => {
      const stale = this.db
        .prepare("SELECT * FROM operation_journal WHERE state = 'dispatched'")
        .all() as OperationRow[]
      if (stale.length === 0) return 0
      const nowIso = new Date().toISOString()
      for (const row of stale) {
        const entry = rowToEntry(row)
        const nextPayload: OperationJournalPayload = {
          ...entry.payload,
          error:
            entry.payload.error ??
            'Runtime restarted while this operation was dispatched. Verify external state before retrying.',
        }
        this.updateStmt.run('unknown', JSON.stringify(nextPayload), null, nowIso, entry.id)
        ctx.emit('operation.unknown', entry.taskId ?? entry.id, {
          id: entry.id,
          actionKey: entry.actionKey,
          reason: 'startup_recovery',
        })
      }
      ctx.afterCommit(() => this.onChange?.())
      return stale.length
    })
  }

  /** Explicit operator reconciliation for an `unknown` operation once external state is verified. */
  reconcileUnknown(
    id: string,
    opts: {
      outcome: 'succeeded' | 'failed'
      deviceId: string
      result?: unknown
      error?: string
      note?: string
    },
  ): OperationJournalEntry {
    return this.commit.commit('operation-journal', (ctx) => {
      const current = this.require(id)
      if (current.state !== 'unknown') {
        throw new HttpError(409, `Operation ${id} is in state "${current.state}", not "unknown".`)
      }
      const nowIso = new Date().toISOString()
      const nextPayload: OperationJournalPayload = {
        ...current.payload,
        reconciledByDeviceId: opts.deviceId,
        reconciledAt: nowIso,
        reconciliationNote: opts.note,
        ...(opts.outcome === 'succeeded'
          ? { result: opts.result }
          : { error: opts.error ?? opts.note }),
      }
      this.updateStmt.run(opts.outcome, JSON.stringify(nextPayload), null, nowIso, id)
      ctx.emit('operation.reconciled', current.taskId ?? id, {
        id,
        actionKey: current.actionKey,
        state: opts.outcome,
        deviceId: opts.deviceId,
      })
      ctx.afterCommit(() => this.onChange?.())
      return this.require(id)
    })
  }
}
