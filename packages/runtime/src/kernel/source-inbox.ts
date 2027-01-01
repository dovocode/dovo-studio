import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { RuntimeCommit } from '../storage/runtime-commit.js'

export type SourceInboxKind =
  | 'webhook'
  | 'github_trigger'
  | 'local_connector'
  | 'mcp_event'
  | 'dead_letter_replay'

export type SourceInboxState =
  | 'received'
  | 'review_required'
  | 'prepared'
  | 'accepted'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'dead_letter'
  | 'uncertain'
  | 'rejected'

export type TrustLevel = 'untrusted' | 'verified_signature' | 'paired_peer'

/** Provenance wrapper making untrusted external payloads explicit at every consumer boundary. */
export interface Untrusted<T = unknown> {
  readonly source: SourceInboxKind
  readonly trustLevel: TrustLevel
  readonly verified: boolean
  readonly receivedAt: string
  readonly payload: T
}

export interface SourceInboxRecord<T = unknown> {
  id: string
  source: SourceInboxKind
  sourceKey: string
  externalDeliveryId: string
  state: SourceInboxState
  envelope: Untrusted<T>
  replayCount: number
  lastReplayKey?: string
  reason?: string
  createdAt: string
  updatedAt: string
}

export interface SourceInboxGap {
  id: string
  sourceKey: string
  fromCursor: string
  toCursor: string
  reason: string
  recordedAt: string
}

type InboxRow = {
  id: string
  source: string
  source_key: string
  external_delivery_id: string
  state: string
  trust_level: string
  verified: number
  payload_json: string
  replay_count: number
  last_replay_key: string | null
  reason: string | null
  created_at: string
  updated_at: string
}

function rowToRecord<T = unknown>(row: InboxRow): SourceInboxRecord<T> {
  let payload: T
  try {
    payload = JSON.parse(row.payload_json) as T
  } catch {
    payload = row.payload_json as unknown as T
  }
  return {
    id: row.id,
    source: row.source as SourceInboxKind,
    sourceKey: row.source_key,
    externalDeliveryId: row.external_delivery_id,
    state: row.state as SourceInboxState,
    envelope: {
      source: row.source as SourceInboxKind,
      trustLevel: row.trust_level as TrustLevel,
      verified: row.verified === 1,
      receivedAt: row.created_at,
      payload,
    },
    replayCount: row.replay_count,
    lastReplayKey: row.last_replay_key ?? undefined,
    reason: row.reason ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Unified row-indexed durable delivery inbox for webhooks, GitHub triggers, local connectors,
 * MCP events, and dead-letter replays.
 *
 * Guarantees:
 * - Atomic row-level ingestion + pull cursor advancement + outbox emission via `RuntimeCommit`.
 * - Deduplication on `(source, source_key, external_delivery_id)`.
 * - Push backpressure rejecting excess pending deliveries with 429 instead of unbounded growth.
 * - Deterministic dead-letter replay keyed by `replayKey` (never strands claims or duplicates).
 */
export class SourceInbox {
  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
    private readonly maxPendingPerSource = 500,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS source_inbox (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        source_key TEXT NOT NULL,
        external_delivery_id TEXT NOT NULL,
        state TEXT NOT NULL,
        trust_level TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        replay_count INTEGER NOT NULL DEFAULT 0,
        last_replay_key TEXT,
        reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (source, source_key, external_delivery_id)
      );
      CREATE INDEX IF NOT EXISTS source_inbox_state_idx
        ON source_inbox (source_key, state, created_at);

      CREATE TABLE IF NOT EXISTS source_inbox_cursors (
        source_key TEXT PRIMARY KEY,
        cursor TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS source_inbox_gaps (
        id TEXT PRIMARY KEY,
        source_key TEXT NOT NULL,
        from_cursor TEXT NOT NULL,
        to_cursor TEXT NOT NULL,
        reason TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );
    `)
  }

  /**
   * Ingest an external delivery atomically with optional pull-cursor advancement.
   * Returns `{ deduplicated: true }` if `(source, sourceKey, externalDeliveryId)` was already seen.
   */
  ingest<T>(input: {
    source: SourceInboxKind
    sourceKey: string
    externalDeliveryId: string
    trustLevel: TrustLevel
    verified: boolean
    payload: T
    initialState?: 'received' | 'review_required' | 'accepted'
    nextCursor?: string
  }): { record: SourceInboxRecord<T>; deduplicated: boolean } {
    return this.commit.commit('source-inbox', (ctx) => {
      const existing = this.db
        .prepare(
          'SELECT * FROM source_inbox WHERE source = ? AND source_key = ? AND external_delivery_id = ?',
        )
        .get(input.source, input.sourceKey, input.externalDeliveryId) as InboxRow | undefined
      if (existing) {
        return { record: rowToRecord<T>(existing), deduplicated: true }
      }

      const pendingRow = this.db
        .prepare(
          `SELECT COUNT(*) AS count FROM source_inbox
           WHERE source_key = ? AND state IN ('received', 'review_required', 'prepared', 'accepted', 'dispatched')`,
        )
        .get(input.sourceKey) as { count: number }
      if (pendingRow.count >= this.maxPendingPerSource) {
        throw new HttpError(
          429,
          `Source inbox backpressure limit (${this.maxPendingPerSource}) reached for "${input.sourceKey}".`,
        )
      }

      const id = `inb_${randomUUID()}`
      const nowIso = new Date().toISOString()
      const state: SourceInboxState = input.initialState ?? 'received'
      this.db
        .prepare(
          `INSERT INTO source_inbox
             (id, source, source_key, external_delivery_id, state, trust_level, verified, payload_json, replay_count, last_replay_key, reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?)`,
        )
        .run(
          id,
          input.source,
          input.sourceKey,
          input.externalDeliveryId,
          state,
          input.trustLevel,
          input.verified ? 1 : 0,
          JSON.stringify(input.payload),
          nowIso,
          nowIso,
        )
      if (input.nextCursor !== undefined) {
        this.db
          .prepare(
            `INSERT INTO source_inbox_cursors (source_key, cursor, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(source_key) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at`,
          )
          .run(input.sourceKey, input.nextCursor, nowIso)
      }
      ctx.emit('source_inbox.ingested', input.sourceKey, {
        id,
        source: input.source,
        state,
        externalDeliveryId: input.externalDeliveryId,
      })
      const row = this.db.prepare('SELECT * FROM source_inbox WHERE id = ?').get(id) as InboxRow
      return { record: rowToRecord<T>(row), deduplicated: false }
    })
  }

  transition(id: string, nextState: SourceInboxState, reason?: string): SourceInboxRecord {
    return this.commit.commit('source-inbox', (ctx) => {
      const existing = this.db.prepare('SELECT * FROM source_inbox WHERE id = ?').get(id) as
        | InboxRow
        | undefined
      if (!existing) throw new HttpError(404, `Source inbox entry ${id} not found.`)
      const nowIso = new Date().toISOString()
      this.db
        .prepare('UPDATE source_inbox SET state = ?, reason = ?, updated_at = ? WHERE id = ?')
        .run(nextState, reason ?? existing.reason, nowIso, id)
      ctx.emit(`source_inbox.${nextState}`, existing.source_key, { id, state: nextState })
      const updated = this.db.prepare('SELECT * FROM source_inbox WHERE id = ?').get(id) as InboxRow
      return rowToRecord(updated)
    })
  }

  /** Deterministically replay a dead-lettered delivery; identical `replayKey` is idempotent. */
  replayDeadLetter(
    id: string,
    replayKey: string,
  ): { record: SourceInboxRecord; replayed: boolean } {
    return this.commit.commit('source-inbox', (ctx) => {
      const row = this.db.prepare('SELECT * FROM source_inbox WHERE id = ?').get(id) as
        | InboxRow
        | undefined
      if (!row) throw new HttpError(404, `Source inbox entry ${id} not found.`)
      if (row.last_replay_key === replayKey) {
        return { record: rowToRecord(row), replayed: false }
      }
      if (row.state !== 'dead_letter' && row.state !== 'failed') {
        throw new HttpError(
          409,
          `Source inbox entry ${id} is in state "${row.state}" and cannot be replayed as a dead letter.`,
        )
      }
      const nowIso = new Date().toISOString()
      this.db
        .prepare(
          `UPDATE source_inbox
           SET state = 'prepared', replay_count = replay_count + 1, last_replay_key = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(replayKey, nowIso, id)
      ctx.emit('source_inbox.replayed', row.source_key, { id, replayKey })
      const updated = this.db.prepare('SELECT * FROM source_inbox WHERE id = ?').get(id) as InboxRow
      return { record: rowToRecord(updated), replayed: true }
    })
  }

  cursor(sourceKey: string): string | undefined {
    const row = this.db
      .prepare('SELECT cursor FROM source_inbox_cursors WHERE source_key = ?')
      .get(sourceKey) as { cursor: string } | undefined
    return row?.cursor
  }

  recordGap(
    sourceKey: string,
    fromCursor: string,
    toCursor: string,
    reason: string,
  ): SourceInboxGap {
    const id = `gap_${randomUUID()}`
    const recordedAt = new Date().toISOString()
    return this.commit.commit('source-inbox', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO source_inbox_gaps (id, source_key, from_cursor, to_cursor, reason, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, sourceKey, fromCursor, toCursor, reason, recordedAt)
      ctx.emit('source_inbox.gap', sourceKey, { id, fromCursor, toCursor, reason })
      return { id, sourceKey, fromCursor, toCursor, reason, recordedAt }
    })
  }

  listGaps(sourceKey: string): SourceInboxGap[] {
    const rows = this.db
      .prepare('SELECT * FROM source_inbox_gaps WHERE source_key = ? ORDER BY recorded_at ASC')
      .all(sourceKey) as Array<{
      id: string
      source_key: string
      from_cursor: string
      to_cursor: string
      reason: string
      recorded_at: string
    }>
    return rows.map((row) => ({
      id: row.id,
      sourceKey: row.source_key,
      fromCursor: row.from_cursor,
      toCursor: row.to_cursor,
      reason: row.reason,
      recordedAt: row.recorded_at,
    }))
  }

  list(filter?: {
    sourceKey?: string
    state?: SourceInboxState
    limit?: number
  }): SourceInboxRecord[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.sourceKey) {
      clauses.push('source_key = ?')
      params.push(filter.sourceKey)
    }
    if (filter?.state) {
      clauses.push('state = ?')
      params.push(filter.state)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit = Math.max(1, Math.min(filter?.limit ?? 200, 1000))
    const rows = this.db
      .prepare(`SELECT * FROM source_inbox ${where} ORDER BY created_at ASC LIMIT ?`)
      .all(...params, limit) as InboxRow[]
    return rows.map((row) => rowToRecord(row))
  }
}
