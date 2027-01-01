import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { CommitContext, RuntimeCommit } from '../storage/runtime-commit.js'

export type AttemptKind = 'thread' | 'job'

export type AttemptState =
  | 'pending'
  | 'starting'
  | 'accepted'
  | 'streaming'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export interface ProviderAcceptance {
  providerSessionId: string
  nativeTurnId?: string
  contextEpochId?: string
  deliveredRefKeys?: readonly string[]
  acceptedAt?: string
}

export interface AttemptRecord {
  id: string
  kind: AttemptKind
  ownerId: string
  provider: string
  state: AttemptState
  providerSessionId?: string
  acceptedAt?: string
  settledAt?: string
  error?: string
  retryable?: boolean
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

const VALID_TRANSITIONS: Record<AttemptState, readonly AttemptState[]> = {
  pending: ['starting', 'cancelled', 'failed', 'interrupted'],
  starting: ['accepted', 'cancelled', 'failed', 'interrupted'],
  accepted: ['streaming', 'completed', 'failed', 'cancelled', 'interrupted'],
  streaming: ['completed', 'failed', 'cancelled', 'interrupted'],
  completed: [],
  failed: [],
  cancelled: [],
  interrupted: [],
}

type AttemptRow = {
  id: string
  kind: string
  owner_id: string
  provider: string
  state: string
  provider_session_id: string | null
  accepted_at: string | null
  settled_at: string | null
  error: string | null
  retryable: number
  metadata_json: string
  created_at: string
  updated_at: string
}

function rowToAttempt(row: AttemptRow): AttemptRecord {
  let metadata: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(row.metadata_json) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      metadata = parsed as Record<string, unknown>
    }
  } catch {
    metadata = {}
  }
  return {
    id: row.id,
    kind: row.kind as AttemptKind,
    ownerId: row.owner_id,
    provider: row.provider,
    state: row.state as AttemptState,
    providerSessionId: row.provider_session_id ?? undefined,
    acceptedAt: row.accepted_at ?? undefined,
    settledAt: row.settled_at ?? undefined,
    error: row.error ?? undefined,
    retryable: row.retryable === 1,
    metadata,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Explicit persisted Attempt state machine for both interactive threads and background jobs.
 *
 * Enforces legal state transitions, provides a single atomic `acceptProvider` commit boundary,
 * and applies distinct startup recovery rules for `thread` vs `job` attempts.
 */
export class AttemptStore {
  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kernel_attempts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        state TEXT NOT NULL,
        provider_session_id TEXT,
        accepted_at TEXT,
        settled_at TEXT,
        error TEXT,
        retryable INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS kernel_attempts_owner_idx
        ON kernel_attempts (owner_id, created_at);
      CREATE INDEX IF NOT EXISTS kernel_attempts_state_idx
        ON kernel_attempts (state, kind);
    `)
  }

  create(input: {
    id?: string
    kind: AttemptKind
    ownerId: string
    provider: string
    metadata?: Record<string, unknown>
  }): AttemptRecord {
    const id = input.id ?? `att_${randomUUID()}`
    const nowIso = new Date().toISOString()
    return this.commit.commit('attempts', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO kernel_attempts
             (id, kind, owner_id, provider, state, provider_session_id, accepted_at, settled_at, error, retryable, metadata_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, 0, ?, ?, ?)`,
        )
        .run(
          id,
          input.kind,
          input.ownerId,
          input.provider,
          JSON.stringify(input.metadata ?? {}),
          nowIso,
          nowIso,
        )
      ctx.emit('attempt.created', input.ownerId, { id, kind: input.kind, provider: input.provider })
      return this.require(id)
    })
  }

  get(id: string): AttemptRecord | undefined {
    const row = this.db.prepare('SELECT * FROM kernel_attempts WHERE id = ?').get(id) as
      | AttemptRow
      | undefined
    return row ? rowToAttempt(row) : undefined
  }

  require(id: string): AttemptRecord {
    const found = this.get(id)
    if (!found) throw new HttpError(404, `Attempt ${id} not found.`)
    return found
  }

  listByOwner(ownerId: string, limit = 50): AttemptRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM kernel_attempts WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(ownerId, limit) as AttemptRow[]
    return rows.map(rowToAttempt)
  }

  transition(
    id: string,
    nextState: AttemptState,
    opts?: { error?: string; retryable?: boolean; metadataPatch?: Record<string, unknown> },
  ): AttemptRecord {
    return this.commit.commit('attempts', (ctx) => {
      const current = this.require(id)
      if (!VALID_TRANSITIONS[current.state].includes(nextState)) {
        throw new HttpError(
          409,
          `Illegal attempt transition from "${current.state}" to "${nextState}" for ${id}.`,
        )
      }
      const nowIso = new Date().toISOString()
      const isTerminal =
        nextState === 'completed' ||
        nextState === 'failed' ||
        nextState === 'cancelled' ||
        nextState === 'interrupted'
      const nextMeta = opts?.metadataPatch
        ? { ...current.metadata, ...opts.metadataPatch }
        : current.metadata
      this.db
        .prepare(
          `UPDATE kernel_attempts
           SET state = ?, settled_at = COALESCE(?, settled_at), error = COALESCE(?, error),
               retryable = ?, metadata_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextState,
          isTerminal ? nowIso : null,
          opts?.error ?? null,
          opts?.retryable ? 1 : current.retryable ? 1 : 0,
          JSON.stringify(nextMeta),
          nowIso,
          id,
        )
      ctx.emit(`attempt.${nextState}`, current.ownerId, {
        id,
        kind: current.kind,
        state: nextState,
      })
      return this.require(id)
    })
  }

  /**
   * Single atomic commit boundary when a provider accepts a prompt/turn.
   * Allows caller to atomically commit companion records (e.g., ContextLedger delivery receipts)
   * inside the same SQLite transaction.
   */
  acceptProvider(
    id: string,
    acceptance: ProviderAcceptance,
    onAtomicAccept?: (ctx: CommitContext, attempt: AttemptRecord) => void,
  ): AttemptRecord {
    return this.commit.commit('attempts', (ctx) => {
      const current = this.require(id)
      if (current.state !== 'starting' && current.state !== 'pending') {
        throw new HttpError(
          409,
          `Attempt ${id} cannot record provider acceptance from state "${current.state}".`,
        )
      }
      const acceptedAt = acceptance.acceptedAt ?? new Date().toISOString()
      const nextMeta: Record<string, unknown> = {
        ...current.metadata,
        ...(acceptance.nativeTurnId ? { nativeTurnId: acceptance.nativeTurnId } : {}),
        ...(acceptance.contextEpochId ? { contextEpochId: acceptance.contextEpochId } : {}),
        ...(acceptance.deliveredRefKeys
          ? { deliveredRefKeys: [...acceptance.deliveredRefKeys] }
          : {}),
      }
      this.db
        .prepare(
          `UPDATE kernel_attempts
           SET state = 'accepted', provider_session_id = ?, accepted_at = ?,
               metadata_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(acceptance.providerSessionId, acceptedAt, JSON.stringify(nextMeta), acceptedAt, id)
      const updated = this.require(id)
      onAtomicAccept?.(ctx, updated)
      ctx.emit('attempt.accepted', updated.ownerId, {
        id: updated.id,
        provider: updated.provider,
        providerSessionId: acceptance.providerSessionId,
      })
      return updated
    })
  }

  /**
   * Restart recovery with distinct policies for interactive threads vs background jobs:
   * - Active `thread` attempts -> `interrupted` (resumable by user).
   * - Pre-acceptance `job` attempts (`pending`/`starting`) -> `failed` (`retryable: true`).
   * - Post-acceptance `job` attempts (`accepted`/`streaming`) -> `interrupted` (inspect before replay).
   */
  recoverOnStartup(): {
    threadsInterrupted: number
    jobsFailedRetryable: number
    jobsInterrupted: number
  } {
    return this.commit.commit('attempts', (ctx) => {
      const rows = this.db
        .prepare(
          "SELECT * FROM kernel_attempts WHERE state IN ('pending', 'starting', 'accepted', 'streaming')",
        )
        .all() as AttemptRow[]
      const nowIso = new Date().toISOString()
      let threadsInterrupted = 0
      let jobsFailedRetryable = 0
      let jobsInterrupted = 0

      for (const row of rows) {
        const attempt = rowToAttempt(row)
        if (attempt.kind === 'thread') {
          this.db
            .prepare(
              `UPDATE kernel_attempts
               SET state = 'interrupted', settled_at = ?, error = COALESCE(error, 'Runtime restarted during turn'), updated_at = ?
               WHERE id = ?`,
            )
            .run(nowIso, nowIso, attempt.id)
          ctx.emit('attempt.interrupted', attempt.ownerId, { id: attempt.id, kind: 'thread' })
          threadsInterrupted += 1
        } else if (attempt.state === 'pending' || attempt.state === 'starting') {
          this.db
            .prepare(
              `UPDATE kernel_attempts
               SET state = 'failed', settled_at = ?, retryable = 1,
                   error = COALESCE(error, 'Runtime restarted before job acceptance'), updated_at = ?
               WHERE id = ?`,
            )
            .run(nowIso, nowIso, attempt.id)
          ctx.emit('attempt.failed', attempt.ownerId, {
            id: attempt.id,
            kind: 'job',
            retryable: true,
          })
          jobsFailedRetryable += 1
        } else {
          this.db
            .prepare(
              `UPDATE kernel_attempts
               SET state = 'interrupted', settled_at = ?, retryable = 0,
                   error = COALESCE(error, 'Runtime restarted after job acceptance; verify state before replay'), updated_at = ?
               WHERE id = ?`,
            )
            .run(nowIso, nowIso, attempt.id)
          ctx.emit('attempt.interrupted', attempt.ownerId, { id: attempt.id, kind: 'job' })
          jobsInterrupted += 1
        }
      }
      return { threadsInterrupted, jobsFailedRetryable, jobsInterrupted }
    })
  }
}
