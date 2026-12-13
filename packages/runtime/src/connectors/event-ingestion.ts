import { evaluateExternalTriggerTrust } from '@dovo/protocol'
import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { ExternalExecutionMode, LocalConnectorKind } from '@dovo/protocol'

export const MAX_BOT_ITEM_DESCRIPTION_CHARS = 8000
export const DEFAULT_MAX_PAGES_PER_POLL = 20
export const DEFAULT_LINEAR_PAGE_SIZE = 20
const MIN_BACKOFF_MS = 30_000
const MAX_BACKOFF_MS = 15 * 60_000
const MAX_RETRY_AFTER_MS = 60 * 60_000

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const SLACK_TS_RE = /^(\d{9,12})\.(\d{1,9})$/
const INTEGER_RE = /^\d+$/
const PREFIXED_INTEGER_RE = /^([a-zA-Z_-]+[:#-]?|\w+\/)(\d+)$/

export type ConnectorEventStatus =
  | 'pending'
  | 'access-requested'
  | 'blocked'
  | 'review-queued'
  | 'review-recovery-needed'
  | 'dispatch-started'
  | 'started-turn'
  | 'uncertain-side-effect'
  | 'stale-ignored'

export type RevisionComparison = 'equal' | 'newer' | 'stale' | 'incomparable'

export interface NormalizedConnectorEvent {
  entityKey: string
  revision: string
  envelopeId?: string
  senderId: string
  senderName: string
  title?: string
  text: string
  sourceLabel?: string
  url?: string
  itemKind?: 'issue' | 'pr' | 'url'
}

export interface ConnectorCheckpoint {
  connectorId: string
  pendingPageUrl?: string
  pendingCursor?: string
  pendingPageToken?: string
  etag?: string
  syncToken?: string
  highWatermark?: string
  consecutiveErrors: number
  nextRetryAfterMs?: number
  lastError?: string
  updatedAt: string
}

export interface ConnectorEntityState {
  connectorId: string
  entityKey: string
  latestRevision: string
  latestStatus: ConnectorEventStatus
  botItemId?: string
  taskId?: string
  accessRequestId?: string
  updatedAt: string
}

export interface ConnectorEventRecord {
  id: string
  connectorId: string
  botId: string
  connectorKind: LocalConnectorKind
  entityKey: string
  revision: string
  envelopeId?: string
  senderId: string
  senderName: string
  sourceLabel?: string
  title?: string
  text: string
  url?: string
  itemKind?: 'issue' | 'pr' | 'url'
  status: ConnectorEventStatus
  executionMode?: ExternalExecutionMode
  botItemId?: string
  taskId?: string
  accessRequestId?: string
  error?: string
  attempts: number
  createdAt: string
  updatedAt: string
}

export type StageEventResult =
  | { action: 'process'; record: ConnectorEventRecord }
  | { action: 'recover-uncertain'; record: ConnectorEventRecord }
  | { action: 'duplicate'; record: ConnectorEventRecord }
  | { action: 'stale'; record: ConnectorEventRecord }

// --- Pure functional helpers ---

export function clampBotItemDescription(text: string): string {
  if (text.length <= MAX_BOT_ITEM_DESCRIPTION_CHARS) return text
  const suffix = '\n...[truncated]'
  return text.slice(0, MAX_BOT_ITEM_DESCRIPTION_CHARS - suffix.length) + suffix
}

export function normalizeRevisionToken(raw: string): string {
  const trimmed = raw.trim()
  if (ISO_DATETIME_RE.test(trimmed)) {
    const ms = Date.parse(trimmed)
    if (Number.isFinite(ms)) return new Date(ms).toISOString()
  }
  return trimmed
}

export function computeEventRevision(input: {
  revision?: string
  updatedAt?: string
  createdAt?: string
  etag?: string
  senderId: string
  title?: string
  text: string
}): string {
  const explicit =
    input.revision?.trim() ||
    input.updatedAt?.trim() ||
    input.etag?.trim() ||
    input.createdAt?.trim()
  if (explicit) return normalizeRevisionToken(explicit)
  const digest = createHash('sha256')
    .update(`${input.senderId}\0${input.title ?? ''}\0${input.text}`)
    .digest('hex')
    .slice(0, 24)
  return `sha256:${digest}`
}

export function compareRevisions(incomingRaw: string, existingRaw: string): RevisionComparison {
  const incoming = normalizeRevisionToken(incomingRaw)
  const existing = normalizeRevisionToken(existingRaw)
  if (incoming === existing) return 'equal'

  if (ISO_DATETIME_RE.test(incoming) && ISO_DATETIME_RE.test(existing)) {
    const a = Date.parse(incoming)
    const b = Date.parse(existing)
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (a === b) return 'equal'
      return a > b ? 'newer' : 'stale'
    }
  }

  const slackA = SLACK_TS_RE.exec(incoming)
  const slackB = SLACK_TS_RE.exec(existing)
  if (slackA && slackB) {
    const secA = BigInt(slackA[1]!)
    const secB = BigInt(slackB[1]!)
    if (secA !== secB) return secA > secB ? 'newer' : 'stale'
    const fracA = BigInt(slackA[2]!.padEnd(9, '0'))
    const fracB = BigInt(slackB[2]!.padEnd(9, '0'))
    if (fracA === fracB) return 'equal'
    return fracA > fracB ? 'newer' : 'stale'
  }

  if (INTEGER_RE.test(incoming) && INTEGER_RE.test(existing)) {
    const a = BigInt(incoming)
    const b = BigInt(existing)
    if (a === b) return 'equal'
    return a > b ? 'newer' : 'stale'
  }

  const prefA = PREFIXED_INTEGER_RE.exec(incoming)
  const prefB = PREFIXED_INTEGER_RE.exec(existing)
  if (prefA && prefB && prefA[1] === prefB[1]) {
    const a = BigInt(prefA[2]!)
    const b = BigInt(prefB[2]!)
    if (a === b) return 'equal'
    return a > b ? 'newer' : 'stale'
  }

  return 'incomparable'
}

/** Parse RFC 5988 Link header and return resolved rel="next" HTTP(S) URL. */
export function parseLinkNextUrl(
  linkHeader: string | null | undefined,
  baseUrl: string,
): string | undefined {
  if (!linkHeader) return undefined
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>/.exec(part)
    if (!match?.[1]) continue
    const hasNextRel = /;\s*rel\s*=\s*(?:"[^"]*\bnext\b[^"]*"|next(?:\s|;|$))/i.test(part)
    if (!hasNextRel) continue
    return resolveHttpUrl(match[1], baseUrl)
  }
  return undefined
}

export function resolveHttpUrl(
  candidate: string | null | undefined,
  baseUrl: string,
): string | undefined {
  if (!candidate?.trim()) return undefined
  try {
    const resolved = new URL(candidate.trim(), baseUrl)
    return (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
      resolved.origin === new URL(baseUrl).origin &&
      !resolved.username &&
      !resolved.password
      ? resolved.toString()
      : undefined
  } catch {
    return undefined
  }
}

export function appendQueryParam(targetUrl: string, key: string, value: string): string {
  const url = new URL(targetUrl)
  url.searchParams.set(key, value)
  return url.toString()
}

export function parseRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (!retryAfterHeader?.trim()) return undefined
  const raw = retryAfterHeader.trim()
  if (/^\d+$/.test(raw)) {
    const sec = Number(raw)
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, sec * 1000))
    }
  }
  const dateMs = Date.parse(raw)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - nowMs
    if (delta > 0) return Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, delta))
  }
  return undefined
}

export function parseGitHubRateLimitResetMs(
  remainingHeader: string | null | undefined,
  resetHeader: string | null | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (remainingHeader?.trim() !== '0' || !resetHeader?.trim()) return undefined
  const resetSec = Number(resetHeader.trim())
  if (!Number.isFinite(resetSec)) return undefined
  const delta = resetSec * 1000 - nowMs
  return delta > 0 ? Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, delta)) : undefined
}

export function computeBackoffMs(consecutiveErrors: number, retryAfterMs?: number): number {
  const step = Math.max(1, consecutiveErrors)
  const exp = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** (step - 1))
  return retryAfterMs !== undefined ? Math.max(exp, retryAfterMs) : exp
}

// --- Durable SQLite store ---

interface CheckpointRow {
  connector_id: string
  pending_page_url: string | null
  pending_cursor: string | null
  pending_page_token: string | null
  etag: string | null
  sync_token: string | null
  high_watermark: string | null
  consecutive_errors: number
  next_retry_after_ms: number | null
  last_error: string | null
  updated_at: string
}

interface EntityStateRow {
  connector_id: string
  entity_key: string
  latest_revision: string
  latest_status: string
  bot_item_id: string | null
  task_id: string | null
  access_request_id: string | null
  updated_at: string
}

interface EventRow {
  id: string
  connector_id: string
  bot_id: string
  connector_kind: string
  entity_key: string
  revision: string
  envelope_id: string | null
  sender_id: string
  sender_name: string
  source_label: string | null
  title: string | null
  text: string
  url: string | null
  item_kind: string | null
  status: string
  execution_mode: string | null
  bot_item_id: string | null
  task_id: string | null
  access_request_id: string | null
  error: string | null
  attempts: number
  created_at: string
  updated_at: string
}

function rowToCheckpoint(row: CheckpointRow): ConnectorCheckpoint {
  return {
    connectorId: row.connector_id,
    ...(row.pending_page_url ? { pendingPageUrl: row.pending_page_url } : {}),
    ...(row.pending_cursor ? { pendingCursor: row.pending_cursor } : {}),
    ...(row.pending_page_token ? { pendingPageToken: row.pending_page_token } : {}),
    ...(row.etag ? { etag: row.etag } : {}),
    ...(row.sync_token ? { syncToken: row.sync_token } : {}),
    ...(row.high_watermark ? { highWatermark: row.high_watermark } : {}),
    consecutiveErrors: row.consecutive_errors,
    ...(row.next_retry_after_ms !== null ? { nextRetryAfterMs: row.next_retry_after_ms } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    updatedAt: row.updated_at,
  }
}

function rowToEntityState(row: EntityStateRow): ConnectorEntityState {
  return {
    connectorId: row.connector_id,
    entityKey: row.entity_key,
    latestRevision: row.latest_revision,
    latestStatus: row.latest_status as ConnectorEventStatus,
    ...(row.bot_item_id ? { botItemId: row.bot_item_id } : {}),
    ...(row.task_id ? { taskId: row.task_id } : {}),
    ...(row.access_request_id ? { accessRequestId: row.access_request_id } : {}),
    updatedAt: row.updated_at,
  }
}

function rowToEvent(row: EventRow): ConnectorEventRecord {
  return {
    id: row.id,
    connectorId: row.connector_id,
    botId: row.bot_id,
    connectorKind: row.connector_kind as LocalConnectorKind,
    entityKey: row.entity_key,
    revision: row.revision,
    ...(row.envelope_id ? { envelopeId: row.envelope_id } : {}),
    senderId: row.sender_id,
    senderName: row.sender_name,
    ...(row.source_label ? { sourceLabel: row.source_label } : {}),
    ...(row.title ? { title: row.title } : {}),
    text: row.text,
    ...(row.url ? { url: row.url } : {}),
    ...(row.item_kind ? { itemKind: row.item_kind as 'issue' | 'pr' | 'url' } : {}),
    status: row.status as ConnectorEventStatus,
    ...(row.execution_mode ? { executionMode: row.execution_mode as ExternalExecutionMode } : {}),
    ...(row.bot_item_id ? { botItemId: row.bot_item_id } : {}),
    ...(row.task_id ? { taskId: row.task_id } : {}),
    ...(row.access_request_id ? { accessRequestId: row.access_request_id } : {}),
    ...(row.error ? { error: row.error } : {}),
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Durable SQLite ingestion ledger, monotonic entity revision watermarks, and paging checkpoints
 * for local Bot connectors (GitHub, Linear, Google, Slack, Telegram). */
export class ConnectorIngestionStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS local_connector_checkpoints (
      connector_id TEXT PRIMARY KEY,
      pending_page_url TEXT,
      pending_cursor TEXT,
      pending_page_token TEXT,
      etag TEXT,
      sync_token TEXT,
      high_watermark TEXT,
      consecutive_errors INTEGER NOT NULL DEFAULT 0,
      next_retry_after_ms INTEGER,
      last_error TEXT,
      updated_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS local_connector_entity_state (
      connector_id TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      latest_revision TEXT NOT NULL,
      latest_status TEXT NOT NULL,
      bot_item_id TEXT,
      task_id TEXT,
      access_request_id TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (connector_id, entity_key)
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS local_connector_events (
      id TEXT PRIMARY KEY,
      connector_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      connector_kind TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      revision TEXT NOT NULL,
      envelope_id TEXT,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      source_label TEXT,
      title TEXT,
      text TEXT NOT NULL,
      url TEXT,
      item_kind TEXT,
      status TEXT NOT NULL,
      execution_mode TEXT,
      bot_item_id TEXT,
      task_id TEXT,
      access_request_id TEXT,
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (connector_id, entity_key, revision)
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_lce_connector_status ON local_connector_events (connector_id, status, created_at ASC)`,
    )
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_lce_bot ON local_connector_events(bot_id,updated_at DESC)',
    )
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_lce_task ON local_connector_events(task_id,updated_at DESC)',
    )
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_lce_access ON local_connector_events(access_request_id) WHERE access_request_id IS NOT NULL',
    )
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_lce_envelope ON local_connector_events (connector_id, envelope_id)`,
    )
  }

  getCheckpoint(connectorId: string): ConnectorCheckpoint | undefined {
    const row = this.db
      .prepare<[string], CheckpointRow>(
        'SELECT * FROM local_connector_checkpoints WHERE connector_id = ?',
      )
      .get(connectorId)
    return row ? rowToCheckpoint(row) : undefined
  }

  saveCheckpoint(
    connectorId: string,
    patch: {
      pendingPageUrl?: string | null
      pendingCursor?: string | null
      pendingPageToken?: string | null
      etag?: string | null
      syncToken?: string | null
      highWatermark?: string | null
      consecutiveErrors?: number
      nextRetryAfterMs?: number | null
      lastError?: string | null
    },
    nowIso = new Date().toISOString(),
  ): ConnectorCheckpoint {
    const cur = this.getCheckpoint(connectorId)
    const next: ConnectorCheckpoint = {
      connectorId,
      pendingPageUrl:
        patch.pendingPageUrl === undefined
          ? cur?.pendingPageUrl
          : (patch.pendingPageUrl ?? undefined),
      pendingCursor:
        patch.pendingCursor === undefined ? cur?.pendingCursor : (patch.pendingCursor ?? undefined),
      pendingPageToken:
        patch.pendingPageToken === undefined
          ? cur?.pendingPageToken
          : (patch.pendingPageToken ?? undefined),
      etag: patch.etag === undefined ? cur?.etag : (patch.etag ?? undefined),
      syncToken: patch.syncToken === undefined ? cur?.syncToken : (patch.syncToken ?? undefined),
      highWatermark:
        patch.highWatermark === undefined ? cur?.highWatermark : (patch.highWatermark ?? undefined),
      consecutiveErrors: patch.consecutiveErrors ?? cur?.consecutiveErrors ?? 0,
      nextRetryAfterMs:
        patch.nextRetryAfterMs === undefined
          ? cur?.nextRetryAfterMs
          : (patch.nextRetryAfterMs ?? undefined),
      lastError: patch.lastError === undefined ? cur?.lastError : (patch.lastError ?? undefined),
      updatedAt: nowIso,
    }
    this.db
      .prepare(
        `INSERT INTO local_connector_checkpoints (
           connector_id, pending_page_url, pending_cursor, pending_page_token,
           etag, sync_token, high_watermark, consecutive_errors, next_retry_after_ms,
           last_error, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(connector_id) DO UPDATE SET
           pending_page_url = excluded.pending_page_url,
           pending_cursor = excluded.pending_cursor,
           pending_page_token = excluded.pending_page_token,
           etag = excluded.etag,
           sync_token = excluded.sync_token,
           high_watermark = excluded.high_watermark,
           consecutive_errors = excluded.consecutive_errors,
           next_retry_after_ms = excluded.next_retry_after_ms,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at`,
      )
      .run(
        next.connectorId,
        next.pendingPageUrl ?? null,
        next.pendingCursor ?? null,
        next.pendingPageToken ?? null,
        next.etag ?? null,
        next.syncToken ?? null,
        next.highWatermark ?? null,
        next.consecutiveErrors,
        next.nextRetryAfterMs ?? null,
        next.lastError ?? null,
        next.updatedAt,
      )
    return next
  }

  getEntityState(connectorId: string, entityKey: string): ConnectorEntityState | undefined {
    const row = this.db
      .prepare<[string, string], EntityStateRow>(
        'SELECT * FROM local_connector_entity_state WHERE connector_id = ? AND entity_key = ?',
      )
      .get(connectorId, entityKey)
    return row ? rowToEntityState(row) : undefined
  }

  private upsertEntityState(
    connectorId: string,
    entityKey: string,
    revision: string,
    status: ConnectorEventStatus,
    refs: { botItemId?: string; taskId?: string; accessRequestId?: string },
    nowIso = new Date().toISOString(),
  ): void {
    const existing = this.getEntityState(connectorId, entityKey)
    if (existing && compareRevisions(revision, existing.latestRevision) === 'stale') {
      return
    }
    this.db
      .prepare(
        `INSERT INTO local_connector_entity_state (
           connector_id, entity_key, latest_revision, latest_status,
           bot_item_id, task_id, access_request_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(connector_id, entity_key) DO UPDATE SET
           latest_revision = excluded.latest_revision,
           latest_status = excluded.latest_status,
           bot_item_id = COALESCE(excluded.bot_item_id, local_connector_entity_state.bot_item_id),
           task_id = COALESCE(excluded.task_id, local_connector_entity_state.task_id),
           access_request_id = COALESCE(excluded.access_request_id, local_connector_entity_state.access_request_id),
           updated_at = excluded.updated_at`,
      )
      .run(
        connectorId,
        entityKey,
        normalizeRevisionToken(revision),
        status,
        refs.botItemId ?? existing?.botItemId ?? null,
        refs.taskId ?? existing?.taskId ?? null,
        refs.accessRequestId ?? existing?.accessRequestId ?? null,
        nowIso,
      )
  }

  requestedEvent(requestId: string) {
    const row = this.db
      .prepare<[string], EventRow>(
        "SELECT * FROM local_connector_events WHERE access_request_id=? AND status='access-requested'",
      )
      .get(requestId)
    return row && rowToEvent(row)
  }

  getEvent(id: string): ConnectorEventRecord | undefined {
    const row = this.db
      .prepare<[string], EventRow>('SELECT * FROM local_connector_events WHERE id = ?')
      .get(id)
    return row ? rowToEvent(row) : undefined
  }

  recentDecisions(
    taskId: string,
    trust: Pick<import('./external-connectors.js').ExternalTrustAndConnectorStore, 'getPolicy'>,
  ) {
    const events = this.db
      .prepare<
        [string, string],
        {
          id: string
          connector: LocalConnectorKind
          revision: string
          status: string
          updatedAt: string
          botId: string
          externalUserId: string
        }
      >(
        'SELECT id,connector_kind AS connector,revision,status,updated_at AS updatedAt,bot_id AS botId,sender_id AS externalUserId FROM local_connector_events WHERE bot_id=? OR task_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 100',
      )
      .all(taskId, taskId)
    const policies = new Map<string, ReturnType<typeof trust.getPolicy>>()
    return events.map(({ botId, externalUserId, ...event }) => {
      const policy = policies.get(botId) ?? trust.getPolicy(botId)
      policies.set(botId, policy)
      const decision = evaluateExternalTriggerTrust({
        policy,
        connector: event.connector,
        externalUserId,
        isOwner: false,
        hasExistingPendingRequest: true,
      })
      return { ...event, currentAccess: decision.allowed ? decision.executionMode : 'blocked' }
    })
  }
  listEvents(
    connectorId: string,
    options?: { statuses?: readonly ConnectorEventStatus[]; limit?: number },
  ): ConnectorEventRecord[] {
    const limit = Math.max(1, Math.min(500, options?.limit ?? 200))
    if (options?.statuses?.length) {
      const placeholders = options.statuses.map(() => '?').join(', ')
      const rows = this.db
        .prepare<unknown[], EventRow>(
          `SELECT * FROM local_connector_events
           WHERE connector_id = ? AND status IN (${placeholders})
           ORDER BY created_at ASC, rowid ASC LIMIT ?`,
        )
        .all(connectorId, ...options.statuses, limit)
      return rows.map(rowToEvent)
    }
    const rows = this.db
      .prepare<[string, number], EventRow>(
        `SELECT * FROM local_connector_events
         WHERE connector_id = ?
         ORDER BY created_at ASC, rowid ASC LIMIT ?`,
      )
      .all(connectorId, limit)
    return rows.map(rowToEvent)
  }

  /** Durably stage a single inbound event, deduplicating exact revisions & rejecting reordered stale revisions. */
  stageEvent(input: {
    connectorId: string
    botId: string
    connectorKind: LocalConnectorKind
    event: NormalizedConnectorEvent
    nowIso?: string
  }): StageEventResult {
    const nowIso = input.nowIso ?? new Date().toISOString()
    const revision = normalizeRevisionToken(input.event.revision)

    if (input.event.envelopeId) {
      const byEnv = this.db
        .prepare<[string, string], EventRow>(
          'SELECT * FROM local_connector_events WHERE connector_id = ? AND envelope_id = ? LIMIT 1',
        )
        .get(input.connectorId, input.event.envelopeId)
      if (byEnv) {
        const rec = rowToEvent(byEnv)
        if (rec.status === 'pending' || rec.status === 'review-recovery-needed') {
          return { action: 'process', record: rec }
        }
        if (rec.status === 'dispatch-started') {
          return { action: 'recover-uncertain', record: rec }
        }
        return { action: 'duplicate', record: rec }
      }
    }

    const existingExact = this.db
      .prepare<[string, string, string], EventRow>(
        `SELECT * FROM local_connector_events
         WHERE connector_id = ? AND entity_key = ? AND revision = ? LIMIT 1`,
      )
      .get(input.connectorId, input.event.entityKey, revision)
    if (existingExact) {
      const rec = rowToEvent(existingExact)
      if (rec.status === 'pending' || rec.status === 'review-recovery-needed') {
        return { action: 'process', record: rec }
      }
      if (rec.status === 'dispatch-started') {
        return { action: 'recover-uncertain', record: rec }
      }
      return { action: 'duplicate', record: rec }
    }

    const entityState = this.getEntityState(input.connectorId, input.event.entityKey)
    if (entityState) {
      const cmp = compareRevisions(revision, entityState.latestRevision)
      if (cmp === 'equal') {
        const fallback = this.db
          .prepare<[string, string, string], EventRow>(
            `SELECT * FROM local_connector_events
             WHERE connector_id = ? AND entity_key = ? AND revision = ? LIMIT 1`,
          )
          .get(input.connectorId, input.event.entityKey, entityState.latestRevision)
        if (fallback) return { action: 'duplicate', record: rowToEvent(fallback) }
      }
      if (cmp === 'stale') {
        const staleRecord = this.insertEvent(input, revision, 'stale-ignored', nowIso)
        return { action: 'stale', record: staleRecord }
      }
    }

    // Check any currently-pending/recovery events for this entity (handles same-page reordered revisions)
    const pendingSiblings = this.db
      .prepare<[string, string], EventRow>(
        `SELECT * FROM local_connector_events
         WHERE connector_id = ? AND entity_key = ? AND status IN ('pending', 'review-recovery-needed')`,
      )
      .all(input.connectorId, input.event.entityKey)

    for (const sibling of pendingSiblings) {
      const cmp = compareRevisions(revision, sibling.revision)
      if (cmp === 'equal') {
        return { action: 'process', record: rowToEvent(sibling) }
      }
      if (cmp === 'stale') {
        const staleRecord = this.insertEvent(input, revision, 'stale-ignored', nowIso)
        return { action: 'stale', record: staleRecord }
      }
      if (cmp === 'newer') {
        this.db
          .prepare(
            `UPDATE local_connector_events SET status = 'stale-ignored', updated_at = ? WHERE id = ?`,
          )
          .run(nowIso, sibling.id)
      }
    }

    const record = this.insertEvent(input, revision, 'pending', nowIso)
    return { action: 'process', record }
  }

  /** Atomically stage a full fetched page of events and advance the durable paging checkpoint in one SQLite transaction. */
  stagePageAtomic(input: {
    connectorId: string
    botId: string
    connectorKind: LocalConnectorKind
    events: readonly NormalizedConnectorEvent[]
    checkpointPatch?:
      | Parameters<ConnectorIngestionStore['saveCheckpoint']>[1]
      | ((summary: {
          toProcess: ConnectorEventRecord[]
          toRecoverUncertain: ConnectorEventRecord[]
          duplicateCount: number
          staleCount: number
        }) => Parameters<ConnectorIngestionStore['saveCheckpoint']>[1] | undefined)
    nowIso?: string
  }): {
    toProcess: ConnectorEventRecord[]
    toRecoverUncertain: ConnectorEventRecord[]
    duplicateCount: number
    staleCount: number
  } {
    const nowIso = input.nowIso ?? new Date().toISOString()
    const run = this.db.transaction(() => {
      const stagedById = new Map<string, ConnectorEventRecord>()
      const toRecoverUncertain: ConnectorEventRecord[] = []
      let duplicateCount = 0
      let staleCount = 0

      for (const event of input.events) {
        const res = this.stageEvent({
          connectorId: input.connectorId,
          botId: input.botId,
          connectorKind: input.connectorKind,
          event,
          nowIso,
        })
        if (res.action === 'process') {
          stagedById.set(res.record.id, res.record)
        } else if (res.action === 'recover-uncertain') {
          toRecoverUncertain.push(res.record)
        } else if (res.action === 'duplicate') {
          duplicateCount++
        } else {
          staleCount++
        }
      }

      // Filter out any staged record that was superseded by a newer revision later in the same page.
      const toProcess: ConnectorEventRecord[] = []
      for (const id of stagedById.keys()) {
        const fresh = this.getEvent(id)
        if (fresh && (fresh.status === 'pending' || fresh.status === 'review-recovery-needed')) {
          toProcess.push(fresh)
        }
      }

      const summary = { toProcess, toRecoverUncertain, duplicateCount, staleCount }
      const patch =
        typeof input.checkpointPatch === 'function'
          ? input.checkpointPatch(summary)
          : input.checkpointPatch
      if (patch) {
        this.saveCheckpoint(input.connectorId, patch, nowIso)
      }

      return summary
    })
    return run()
  }

  private insertEvent(
    input: {
      connectorId: string
      botId: string
      connectorKind: LocalConnectorKind
      event: NormalizedConnectorEvent
    },
    revision: string,
    status: ConnectorEventStatus,
    nowIso: string,
  ): ConnectorEventRecord {
    const id = randomUUID()
    const ev = input.event
    this.db
      .prepare(
        `INSERT INTO local_connector_events (
           id, connector_id, bot_id, connector_kind, entity_key, revision, envelope_id,
           sender_id, sender_name, source_label, title, text, url, item_kind,
           status, attempts, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        input.connectorId,
        input.botId,
        input.connectorKind,
        ev.entityKey,
        revision,
        ev.envelopeId ?? null,
        ev.senderId,
        ev.senderName,
        ev.sourceLabel ?? null,
        ev.title ?? null,
        ev.text,
        ev.url ?? null,
        ev.itemKind ?? null,
        status,
        nowIso,
        nowIso,
      )
    return this.getEvent(id)!
  }

  markAccessRequested(
    event: Pick<ConnectorEventRecord, 'id' | 'connectorId' | 'entityKey' | 'revision'>,
    accessRequestId: string,
  ): void {
    const nowIso = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE local_connector_events
           SET status = 'access-requested', access_request_id = ?, error = NULL, attempts = attempts + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(accessRequestId, nowIso, event.id)
      this.upsertEntityState(
        event.connectorId,
        event.entityKey,
        event.revision,
        'access-requested',
        { accessRequestId },
        nowIso,
      )
    })()
  }

  markBlocked(
    event: Pick<ConnectorEventRecord, 'id' | 'connectorId' | 'entityKey' | 'revision'>,
    reason?: string,
  ): void {
    const nowIso = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE local_connector_events
           SET status = 'blocked', error = ?, attempts = attempts + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(reason ?? null, nowIso, event.id)
      this.upsertEntityState(
        event.connectorId,
        event.entityKey,
        event.revision,
        'blocked',
        {},
        nowIso,
      )
    })()
  }

  markReviewQueued(
    event: Pick<ConnectorEventRecord, 'id' | 'connectorId' | 'entityKey' | 'revision'>,
    botItemId: string,
  ): void {
    const nowIso = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE local_connector_events
           SET status = 'review-queued', execution_mode = 'review-first', bot_item_id = ?, error = NULL, attempts = attempts + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(botItemId, nowIso, event.id)
      this.upsertEntityState(
        event.connectorId,
        event.entityKey,
        event.revision,
        'review-queued',
        { botItemId },
        nowIso,
      )
    })()
  }

  markReviewRecoveryNeeded(eventId: string, error: string): void {
    const nowIso = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE local_connector_events
         SET status = 'review-recovery-needed', execution_mode = 'review-first', error = ?, attempts = attempts + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(error.slice(0, 1000), nowIso, eventId)
  }

  /** Durably record in-flight automatic execution BEFORE creating/starting the worker so crashes never replay it. */
  markDispatchStarted(
    event: Pick<ConnectorEventRecord, 'id' | 'connectorId' | 'entityKey' | 'revision'>,
    executionMode: ExternalExecutionMode,
    taskId: string,
  ): void {
    const nowIso = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE local_connector_events
           SET status = 'dispatch-started', execution_mode = ?, task_id = ?, attempts = attempts + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(executionMode, taskId, nowIso, event.id)
      this.upsertEntityState(
        event.connectorId,
        event.entityKey,
        event.revision,
        'dispatch-started',
        { taskId },
        nowIso,
      )
    })()
  }

  markStartedTurn(
    event: Pick<ConnectorEventRecord, 'id' | 'connectorId' | 'entityKey' | 'revision'>,
    taskId: string,
  ): void {
    const nowIso = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE local_connector_events
           SET status = 'started-turn', task_id = ?, error = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(taskId, nowIso, event.id)
      this.upsertEntityState(
        event.connectorId,
        event.entityKey,
        event.revision,
        'started-turn',
        { taskId },
        nowIso,
      )
    })()
  }

  markUncertainSideEffect(
    event: Pick<ConnectorEventRecord, 'id' | 'connectorId' | 'entityKey' | 'revision'>,
    details: { error: string; botItemId?: string; taskId?: string },
  ): void {
    const nowIso = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE local_connector_events
           SET status = 'uncertain-side-effect',
               bot_item_id = COALESCE(?, bot_item_id),
               task_id = COALESCE(?, task_id),
               error = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          details.botItemId ?? null,
          details.taskId ?? null,
          details.error.slice(0, 1000),
          nowIso,
          event.id,
        )
      this.upsertEntityState(
        event.connectorId,
        event.entityKey,
        event.revision,
        'uncertain-side-effect',
        { botItemId: details.botItemId, taskId: details.taskId },
        nowIso,
      )
    })()
  }

  markStaleIgnored(eventId: string): void {
    const nowIso = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE local_connector_events SET status = 'stale-ignored', updated_at = ? WHERE id = ?`,
      )
      .run(nowIso, eventId)
  }

  deleteByConnector(connectorId: string): void {
    this.db.transaction(() => {
      this.db
        .prepare('DELETE FROM local_connector_checkpoints WHERE connector_id = ?')
        .run(connectorId)
      this.db
        .prepare('DELETE FROM local_connector_entity_state WHERE connector_id = ?')
        .run(connectorId)
      this.db.prepare('DELETE FROM local_connector_events WHERE connector_id = ?').run(connectorId)
    })()
  }
}
