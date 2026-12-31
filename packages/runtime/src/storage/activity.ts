import {
  mutableStruct,
  mutableArray,
  redactCredentialText,
  recentTools,
  toolPresentation,
  terminalWrapperKey,
} from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import type { ChatMessage, TaskSummary } from '@dovo/protocol'
import type { WorkspaceChange, WorkspaceStore } from './workspace.js'
import { RemoteMcpEvents } from './remote-mcp-events.js'
import { compressText, decompressText, storedTextSchema } from './compression.js'
const SECRET_FLAG_RE = /^--?(token|secret|password|api-key|authorization)$/i
const SECRET_KEY_RE =
  /token|secret|password|authorization|ticket|apikey|managementkey|contentkey|signingseed|^(?:code|pairingcode|env|headerenv|envvalues|headervalues)$/i
const NON_ALNUM_RE = /[^a-z0-9]/gi
const VALIDATION_ERROR_RE = /Expected[\s\S]*, actual /
const secretKeyDecisionCache = new Map<string, boolean>()
function isRedactedKey(key: string): boolean {
  const cached = secretKeyDecisionCache.get(key)
  if (cached !== undefined) return cached
  const redacted = SECRET_KEY_RE.test(key.replace(NON_ALNUM_RE, ''))
  if (secretKeyDecisionCache.size < 2048) secretKeyDecisionCache.set(key, redacted)
  return redacted
}
export function redact(value: unknown): unknown {
  if (typeof value === 'string') return redactCredentialText(value)
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value))
    return value.map((v, i) =>
      i > 0 && typeof value[i - 1] === 'string' && SECRET_FLAG_RE.test(value[i - 1])
        ? '[redacted]'
        : redact(v),
    )
  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k in record) {
    if (!Object.hasOwn(record, k)) continue
    const v = record[k]
    out[k] = isRedactedKey(k)
      ? '[redacted]'
      : k === 'error' && typeof v === 'string' && VALIDATION_ERROR_RE.test(v)
        ? '[redacted validation error]'
        : redact(v)
  }
  return out
}
const MAX_ACTIVITY_PAYLOAD_BYTES = 64 * 1024
const MAX_MESSAGE_ACTIVITY_PAYLOAD_BYTES = 256 * 1024
const IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpe?g|gif|webp);base64,/i
const PRESERVED_METADATA_KEYS = new Set([
  'turnId',
  'toolId',
  'messageId',
  'textOffset',
  'status',
  'providerTool',
  'providerSessionId',
  'terminalCommand',
  'toolImages',
  'type',
  'kind',
  'title',
  'id',
  'tool_use_id',
  'mimeType',
  'media_type',
  'name',
  'tool',
  'command',
  'archiveId',
])

function isImageObject(record: Record<string, unknown>) {
  const type = record.type
  if (type === 'image' || type === 'imageGeneration' || type === 'base64') return true
  if (typeof record.mimeType === 'string' && record.mimeType.startsWith('image/')) return true
  if (typeof record.media_type === 'string' && record.media_type.startsWith('image/')) return true
  return false
}

function truncateStringHeadTail(text: string, maxChars: number) {
  if (text.length <= maxChars || IMAGE_DATA_URL_RE.test(text)) return text
  const head = Math.max(256, Math.floor(maxChars * 0.65))
  const tail = Math.max(128, maxChars - head)
  const omitted = text.length - head - tail
  if (omitted <= 64) return text
  return `${text.slice(0, head)}\n… [truncated ${omitted} chars] …\n${text.slice(text.length - tail)}`
}

function boundActivityValue(
  value: unknown,
  maxStringChars: number,
  maxArrayItems: number,
  maxObjectKeys: number,
  depth = 0,
): unknown {
  if (typeof value === 'string') return truncateStringHeadTail(value, maxStringChars)
  if (!value || typeof value !== 'object') return value
  if (depth >= 8) return '[truncated nested value]'
  if (Array.isArray(value)) {
    if (value.length <= maxArrayItems)
      return value.map((item) =>
        boundActivityValue(item, maxStringChars, maxArrayItems, maxObjectKeys, depth + 1),
      )
    const headCount = Math.max(1, Math.floor(maxArrayItems * 0.7))
    const tailCount = Math.max(0, maxArrayItems - headCount)
    const omitted = value.length - headCount - tailCount
    return [
      ...value
        .slice(0, headCount)
        .map((item) =>
          boundActivityValue(item, maxStringChars, maxArrayItems, maxObjectKeys, depth + 1),
        ),
      { truncatedItems: omitted },
      ...value
        .slice(value.length - tailCount)
        .map((item) =>
          boundActivityValue(item, maxStringChars, maxArrayItems, maxObjectKeys, depth + 1),
        ),
    ]
  }
  const obj = value as Record<string, unknown>
  const imageObject = isImageObject(obj)
  const keys = Object.keys(obj)
  const out: Record<string, unknown> = {}
  let kept = 0
  let omittedKeys = 0
  for (const key of keys) {
    const val = obj[key]
    if (
      imageObject &&
      (key === 'data' || key === 'result' || key === 'url') &&
      typeof val === 'string'
    ) {
      out[key] = val
      kept++
      continue
    }
    if (kept >= maxObjectKeys && !PRESERVED_METADATA_KEYS.has(key)) {
      omittedKeys++
      continue
    }
    out[key] = boundActivityValue(val, maxStringChars, maxArrayItems, maxObjectKeys, depth + 1)
    kept++
  }
  if (omittedKeys > 0) out._truncatedKeys = omittedKeys
  return out
}

function serializeBoundedPayload(
  redacted: unknown,
  preserveFull: boolean,
  maxBytes = MAX_ACTIVITY_PAYLOAD_BYTES,
) {
  const initial = JSON.stringify(redacted)
  if (preserveFull || Buffer.byteLength(initial) <= maxBytes) {
    return { value: redacted, serialized: initial }
  }
  const pass1 = boundActivityValue(redacted, 12 * 1024, 80, 120)
  const serialized1 = JSON.stringify(pass1)
  if (Buffer.byteLength(serialized1) <= maxBytes) {
    return { value: pass1, serialized: serialized1 }
  }
  const pass2 = boundActivityValue(redacted, 2 * 1024, 30, 40)
  return { value: pass2, serialized: JSON.stringify(pass2) }
}

function extractToolIndexFields(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      turnId: null as string | null,
      toolId: null as string | null,
      hasBlocks: 0,
      terminalInput: null as string | null,
      providerTool: 0,
      providerSessionId: null as string | null,
    }
  }
  const obj = payload as Record<string, unknown>
  const turnId = typeof obj.turnId === 'string' ? obj.turnId : null
  const toolId = typeof obj.toolId === 'string' ? obj.toolId : null
  const event =
    obj.event && typeof obj.event === 'object' ? (obj.event as Record<string, unknown>) : undefined
  const message =
    event?.message && typeof event.message === 'object'
      ? (event.message as Record<string, unknown>)
      : undefined
  const hasBlocks = Array.isArray(message?.content) ? 1 : 0
  const presentation =
    obj.presentation && typeof obj.presentation === 'object'
      ? (obj.presentation as Record<string, unknown>)
      : undefined
  const terminalInput =
    (obj.terminalCommand === true || obj.terminalCommand === 1) &&
    typeof presentation?.input === 'string'
      ? presentation.input
      : null
  const providerTool = obj.providerTool === true || obj.providerTool === 1 ? 1 : 0
  const providerSessionId = typeof obj.providerSessionId === 'string' ? obj.providerSessionId : null
  return { turnId, toolId, hasBlocks, terminalInput, providerTool, providerSessionId }
}

const storedRecord = mutableStruct({
  id: Schema.String,
  time: Schema.String,
  kind: Schema.String,
  scope: Schema.String,
  summary: Schema.String,
  payload: storedTextSchema,
})
type ActivityRecord = {
  id: string
  time: string
  kind: string
  scope: string
  summary: string
  payload: string
}
function decodeActivityRow(raw: unknown): ActivityRecord {
  const row = decode(storedRecord, raw)
  return typeof row.payload === 'string'
    ? (row as ActivityRecord)
    : { ...row, payload: decompressText(row.payload) }
}
function decodeActivityRows(rows: unknown[]): ActivityRecord[] {
  const out: ActivityRecord[] = new Array(rows.length)
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as Record<string, unknown> | undefined
    if (
      row &&
      typeof row.id === 'string' &&
      typeof row.time === 'string' &&
      typeof row.kind === 'string' &&
      typeof row.scope === 'string' &&
      typeof row.summary === 'string' &&
      (typeof row.payload === 'string' || Buffer.isBuffer(row.payload))
    ) {
      out[i] =
        typeof row.payload === 'string'
          ? (row as unknown as ActivityRecord)
          : {
              id: row.id,
              time: row.time,
              kind: row.kind,
              scope: row.scope,
              summary: row.summary,
              payload: decompressText(row.payload),
            }
    } else {
      out[i] = decodeActivityRow(row)
    }
  }
  return out
}
const toolIndexCountSchema = mutableStruct({ total: Schema.Number, indexed: Schema.Number })
const toolRowForIndexSchema = mutableArray(
  mutableStruct({ id: Schema.String, scope: Schema.String, payload: storedTextSchema }),
)
const compactCandidateSchema = mutableArray(
  mutableStruct({
    id: Schema.String,
    scope: Schema.String,
    time: Schema.String,
    payload: storedTextSchema,
  }),
)
const byteSumSchema = mutableStruct({ bytes: Schema.Number })
export type RetainedToolOutput = {
  turnId: string
  sessionId?: string
  read: () => string
}

export class Activity {
  readonly remoteMcpEvents: RemoteMcpEvents
  private readonly recordListeners = new Set<(kind: string, scope: string) => void>()
  onRecorded(listener: (kind: string, scope: string) => void) {
    this.recordListeners.add(listener)
    return () => this.recordListeners.delete(listener)
  }
  private scopes = new Map<
    string,
    { revision: number; users: number; listeners: Set<() => void> }
  >()
  watchScope(scope: string, onChange?: () => void) {
    let entry = this.scopes.get(scope)
    if (!entry) {
      entry = { revision: this.revision, users: 0, listeners: new Set() }
      this.scopes.set(scope, entry)
    }
    entry.users++
    const current = entry
    const notify = () => onChange?.()
    if (onChange) current.listeners.add(notify)
    let stopped = false
    return {
      revision: () => current.revision,
      stop: () => {
        if (stopped) return
        stopped = true
        current.listeners.delete(notify)
        if (!--current.users) this.scopes.delete(scope)
      },
    }
  }
  private changed(scope?: string) {
    this.revision++
    if (scope !== undefined) {
      const watched = this.scopes.get(scope)
      if (watched) {
        watched.revision = this.revision
        for (const notify of watched.listeners) notify()
      }
    } else
      for (const watched of this.scopes.values()) {
        watched.revision = this.revision
        for (const notify of watched.listeners) notify()
      }
  }
  lastToolAt(scope: string) {
    return (
      decode(mutableStruct({ time: Schema.NullOr(Schema.String) }), this.lastToolAtStmt.get(scope))
        .time ?? undefined
    )
  }
  private pendingMessages = new Map<string, Map<string, ChatMessage>>()
  private nonArtifactBytesCache?: { bytes: number; totalChanges: number; dataVersion: number }
  private readonly lastToolAtStmt: Database.Statement
  private readonly totalChangesStmt: Database.Statement
  private readonly oldestNonArtifactBatchStmt: Database.Statement
  private readonly deleteByIdStmt: Database.Statement
  private readonly addStmt: Database.Statement
  private readonly upsertToolIndexStmt: Database.Statement
  private readonly toolIndexCountsStmt: Database.Statement
  private readonly unindexedToolsStmt: Database.Statement
  private readonly imagePayloadStmt: Database.Statement
  private readonly eventStmt: Database.Statement
  private readonly pruneStmt: Database.Statement
  private readonly pruneDiagnosticsStmt: Database.Statement
  private readonly nonArtifactBytesStmt: Database.Statement
  private readonly largeToolCandidatesStmt: Database.Statement
  private readonly updatePayloadStmt: Database.Statement
  private readonly removeArtifactsStmt: Database.Statement
  private readonly finishProviderToolsStmt: Database.Statement
  private readonly overviewSiblingsStmt: Database.Statement
  private readonly overviewBlockSiblingsStmt: Database.Statement
  private readonly overviewRecordedStmt: Database.Statement
  private readonly toolPayloadsStmt: Database.Statement
  private readonly listStmts = new Map<string, Database.Statement>()
  revision = 0
  constructor(private db: Database.Database) {
    this.remoteMcpEvents = new RemoteMcpEvents(db)
    db.exec(
      'CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY,time TEXT NOT NULL,kind TEXT NOT NULL,scope TEXT NOT NULL,summary TEXT NOT NULL,payload TEXT NOT NULL); CREATE INDEX IF NOT EXISTS activity_time ON activity(time DESC); CREATE INDEX IF NOT EXISTS activity_scope_time ON activity(scope,time DESC,id DESC)',
    )
    db.exec(`
      CREATE INDEX IF NOT EXISTS activity_kind_time
        ON activity(kind,time DESC,id DESC);
      CREATE INDEX IF NOT EXISTS activity_tool_time
        ON activity(time DESC,id DESC) WHERE kind='tool';
      CREATE INDEX IF NOT EXISTS activity_tool_scope_time
        ON activity(scope,time DESC,id DESC) WHERE kind='tool';
      CREATE INDEX IF NOT EXISTS activity_task_events
        ON activity(scope,time DESC,id DESC) WHERE kind IN ('task-activity','tool','reasoning');
      CREATE INDEX IF NOT EXISTS activity_task_artifacts
        ON activity(scope,time DESC,id DESC) WHERE kind='tool' AND id GLOB 'artifact:*';
      DROP INDEX IF EXISTS activity_tool_call;
      DROP INDEX IF EXISTS activity_tool_blocks;
      DROP INDEX IF EXISTS activity_terminal_receipt;
      CREATE TABLE IF NOT EXISTS activity_tool_index (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        turn_id TEXT,
        tool_id TEXT,
        has_blocks INTEGER NOT NULL DEFAULT 0,
        terminal_input TEXT,
        provider_tool INTEGER NOT NULL DEFAULT 0,
        provider_session_id TEXT
      );
      CREATE INDEX IF NOT EXISTS activity_tool_index_call
        ON activity_tool_index(scope, turn_id, tool_id);
      CREATE INDEX IF NOT EXISTS activity_tool_index_blocks
        ON activity_tool_index(scope, turn_id) WHERE has_blocks = 1;
      CREATE INDEX IF NOT EXISTS activity_tool_index_terminal
        ON activity_tool_index(scope, turn_id, terminal_input) WHERE terminal_input IS NOT NULL;
      CREATE INDEX IF NOT EXISTS activity_tool_index_provider_session
        ON activity_tool_index(scope, provider_session_id)
        WHERE provider_tool = 1 AND provider_session_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS activity_tool_index_provider_turn
        ON activity_tool_index(scope, turn_id)
        WHERE provider_tool = 1 AND turn_id IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS activity_tool_index_delete AFTER DELETE ON activity
      WHEN OLD.kind = 'tool' BEGIN
        DELETE FROM activity_tool_index WHERE id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS activity_tool_index_update AFTER UPDATE OF id, scope, kind ON activity
      WHEN OLD.kind = 'tool' OR NEW.kind = 'tool' BEGIN
        UPDATE activity_tool_index SET id = NEW.id, scope = NEW.scope WHERE id = OLD.id AND NEW.kind = 'tool';
        DELETE FROM activity_tool_index WHERE id = OLD.id AND NEW.kind != 'tool';
      END;
      CREATE TRIGGER IF NOT EXISTS activity_tool_index_payload_update AFTER UPDATE OF payload ON activity
      WHEN OLD.kind = 'tool' BEGIN
        DELETE FROM activity_tool_index WHERE id = OLD.id;
      END;
    `)
    // Remove previously recorded literal MCP values and API-key fields once per database.
    if (!db.prepare('SELECT value FROM documents WHERE id=?').get('activity-redaction-v4')) {
      db.transaction(() => {
        const rows = decodeActivityRows(db.prepare('SELECT * FROM activity').all())
        const update = db.prepare('UPDATE activity SET payload=?,summary=? WHERE id=?')
        const remove = db.prepare('DELETE FROM activity WHERE id=?')
        for (const row of rows) {
          let payload: unknown
          try {
            payload = JSON.parse(row.payload)
          } catch {
            // Unreadable historical payloads cannot be safely redacted.
            remove.run(row.id)
            continue
          }
          update.run(
            compressText(JSON.stringify(redact(payload)), 512),
            String(redact(row.summary)),
            row.id,
          )
        }
        db.prepare('INSERT INTO documents VALUES (?, ?)').run('activity-redaction-v4', 'done')
      })()
    }
    this.lastToolAtStmt = db.prepare(
      "SELECT MAX(time) AS time FROM activity WHERE scope=? AND kind='tool'",
    )
    this.totalChangesStmt = db.prepare('SELECT total_changes() AS changes')
    this.oldestNonArtifactBatchStmt = db.prepare(
      "SELECT id, octet_length(payload) AS bytes FROM activity WHERE NOT (kind='tool' AND id GLOB 'artifact:*') ORDER BY time ASC, id ASC LIMIT ?",
    )
    this.deleteByIdStmt = db.prepare('DELETE FROM activity WHERE id=?')
    this.addStmt = db.prepare(
      'INSERT INTO activity VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,summary=excluded.summary',
    )
    this.upsertToolIndexStmt = db.prepare(
      `INSERT INTO activity_tool_index VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        scope=excluded.scope,
        turn_id=excluded.turn_id,
        tool_id=excluded.tool_id,
        has_blocks=excluded.has_blocks,
        terminal_input=excluded.terminal_input,
        provider_tool=excluded.provider_tool,
        provider_session_id=excluded.provider_session_id`,
    )
    this.toolIndexCountsStmt = db.prepare(
      `SELECT
        (SELECT COUNT(*) FROM activity WHERE scope = ? AND kind = 'tool') AS total,
        (SELECT COUNT(*) FROM activity_tool_index WHERE scope = ?) AS indexed`,
    )
    this.unindexedToolsStmt = db.prepare(
      `SELECT a.id, a.scope, a.payload
      FROM activity AS a
      LEFT JOIN activity_tool_index AS idx ON idx.id = a.id
      WHERE a.scope = ? AND a.kind = 'tool' AND idx.id IS NULL`,
    )
    this.imagePayloadStmt = db.prepare('SELECT * FROM activity WHERE scope=? AND id=?')
    this.eventStmt = db.prepare('SELECT * FROM activity WHERE id=? AND (? IS NULL OR scope=?)')
    this.pruneStmt = db.prepare(
      "DELETE FROM activity WHERE id IN (SELECT id FROM activity WHERE time < ? AND NOT (kind='tool' AND id GLOB 'artifact:*') ORDER BY time LIMIT ?)",
    )
    this.pruneDiagnosticsStmt = db.prepare(
      "DELETE FROM activity WHERE id IN (SELECT id FROM activity WHERE time < ? AND kind IN ('command','agent-event','job-skipped') ORDER BY time LIMIT ?)",
    )
    this.nonArtifactBytesStmt = db.prepare(
      "SELECT COALESCE(SUM(octet_length(payload)), 0) AS bytes FROM activity WHERE NOT (kind='tool' AND id GLOB 'artifact:*')",
    )
    this.largeToolCandidatesStmt = db.prepare(
      `SELECT id, scope, time, payload FROM activity
      WHERE time < ? AND kind = 'tool' AND id NOT GLOB 'artifact:*'
        AND octet_length(payload) > ?
        AND (? IS NULL OR time > ? OR (time = ? AND id > ?))
      ORDER BY time ASC, id ASC LIMIT ?`,
    )
    this.updatePayloadStmt = db.prepare('UPDATE activity SET payload=? WHERE id=?')
    this.removeArtifactsStmt = db.prepare(
      "DELETE FROM activity WHERE scope=? AND kind='tool' AND id GLOB ?",
    )
    this.finishProviderToolsStmt = db.prepare(`
      SELECT activity.* FROM (
        SELECT id FROM activity_tool_index
        WHERE scope = ? AND provider_tool = 1 AND ? IS NOT NULL AND provider_session_id = ?
        UNION
        SELECT id FROM activity_tool_index
        WHERE scope = ? AND provider_tool = 1 AND ? IS NOT NULL AND turn_id = ?
      ) AS matched
      JOIN activity ON activity.id = matched.id
      ORDER BY activity.time, activity.id`)
    this.overviewSiblingsStmt = db.prepare(`
      WITH wanted AS MATERIALIZED (
        SELECT json_extract(value,'$[0]') AS scope, json_extract(value,'$[1]') AS turn_id,
               json_extract(value,'$[2]') AS tool_id FROM json_each(?)
      )
      SELECT activity.* FROM wanted
      JOIN activity_tool_index AS idx
        ON idx.scope = wanted.scope AND idx.turn_id = wanted.turn_id AND idx.tool_id = wanted.tool_id
      JOIN activity ON activity.id = idx.id`)
    this.overviewBlockSiblingsStmt = db.prepare(`
      WITH calls AS MATERIALIZED (
        SELECT DISTINCT json_extract(value,'$[0]') AS scope, json_extract(value,'$[1]') AS turn_id
        FROM json_each(?)
      )
      SELECT activity.* FROM calls
      JOIN activity_tool_index AS idx
        ON idx.scope = calls.scope AND idx.turn_id = calls.turn_id AND idx.has_blocks = 1
      JOIN activity ON activity.id = idx.id`)
    this.overviewRecordedStmt = db.prepare(`
      WITH wanted AS MATERIALIZED (
        SELECT json_extract(value,'$[0]') AS scope, json_extract(value,'$[1]') AS turn_id,
               json_extract(value,'$[2]') AS command FROM json_each(?)
      )
      SELECT DISTINCT idx.scope, idx.turn_id AS turnId, idx.terminal_input AS command
      FROM wanted
      JOIN activity_tool_index AS idx
        ON idx.scope = wanted.scope
       AND idx.turn_id = wanted.turn_id
       AND idx.terminal_input = wanted.command
    `)
    this.toolPayloadsStmt = db.prepare(
      "SELECT payload FROM activity WHERE scope=? AND kind='tool' ORDER BY time,id",
    )
  }
  private indexToolRow(id: string, scope: string, payload: unknown) {
    const fields = extractToolIndexFields(payload)
    this.upsertToolIndexStmt.run(
      id,
      scope,
      fields.turnId,
      fields.toolId,
      fields.hasBlocks,
      fields.terminalInput,
      fields.providerTool,
      fields.providerSessionId,
    )
  }
  /** Lazily backfills `activity_tool_index` for legacy or raw-SQL-inserted rows in the queried scopes. */
  private syncToolIndexScopes(scopes: Iterable<string>) {
    if (this.db.readonly) return
    const unique = new Set<string>()
    for (const scope of scopes) if (scope) unique.add(scope)
    for (const scope of unique) {
      const counts = decode(toolIndexCountSchema, this.toolIndexCountsStmt.get(scope, scope))
      if (counts.total <= counts.indexed) continue
      const missing = decode(toolRowForIndexSchema, this.unindexedToolsStmt.all(scope))
      if (!missing.length) continue
      this.db.transaction(() => {
        for (const row of missing) {
          let parsed: unknown
          try {
            parsed = JSON.parse(decompressText(row.payload))
          } catch {
            parsed = undefined
          }
          this.indexToolRow(row.id, row.scope, parsed)
        }
      })()
    }
  }
  private cachedListStmt(sql: string) {
    let stmt = this.listStmts.get(sql)
    if (!stmt) {
      stmt = this.db.prepare(sql)
      if (this.listStmts.size >= 32) {
        const oldest = this.listStmts.keys().next().value
        if (oldest !== undefined) this.listStmts.delete(oldest)
      }
      this.listStmts.set(sql, stmt)
    }
    return stmt
  }
  add(
    kind: string,
    scope: string,
    summary: string,
    payload: unknown = {},
    id: string = randomUUID(),
  ) {
    const redactedPayload = redact(payload)
    const { value: boundedPayload, serialized } = serializeBoundedPayload(
      redactedPayload,
      id.startsWith('artifact:'),
      kind === 'message' ? MAX_MESSAGE_ACTIVITY_PAYLOAD_BYTES : MAX_ACTIVITY_PAYLOAD_BYTES,
    )
    const now = new Date().toISOString()
    const redactedSummary = String(redact(summary))
    const storedPayload = compressText(serialized, 512)
    if (kind === 'tool') {
      this.db.transaction(() => {
        this.addStmt.run(id, now, kind, scope, redactedSummary, storedPayload)
        this.indexToolRow(id, scope, boundedPayload)
      })()
    } else {
      this.addStmt.run(id, now, kind, scope, redactedSummary, storedPayload)
    }
    if (kind === 'tool' || kind === 'reasoning' || kind === 'task-activity') this.changed(scope)
    else this.revision++
    for (const listener of this.recordListeners) listener(kind, scope)
  }
  imagePayload(scope: string, id: string) {
    const raw = this.imagePayloadStmt.get(scope, id)
    return raw ? decodeActivityRow(raw).payload : undefined
  }
  /** Conversation rows move with the transcript. Artifact tiles follow their own lifecycle. */
  archiveConversation(scope: string, archiveId: string, through?: string) {
    const changes = this.db
      .prepare(
        `UPDATE activity SET scope=? WHERE scope=?
          AND kind IN ('tool','reasoning','task-activity') AND id NOT GLOB 'artifact:*'
          ${through === undefined ? '' : 'AND time <= ?'}`,
      )
      .run(archiveId, scope, ...(through === undefined ? [] : [through])).changes
    if (!changes) return
    this.changed(scope)
    this.changed(archiveId)
  }
  /** Repair archives made before activity moved with the transcript. */
  recoverBotConversationActivity(store: WorkspaceStore) {
    const tasks = store.get().tasks
    const archivesByBot = new Map<string, Map<string, string>>()
    for (const task of tasks) {
      if (!task.botConversation || !task.archivedAt) continue
      const { botId } = task.botConversation
      const archives = archivesByBot.get(botId) ?? new Map()
      archives.set(task.id, task.archivedAt)
      archivesByBot.set(botId, archives)
    }
    for (const { id, bot, historyRevision } of tasks) {
      if (!bot || bot.conversationArchivedAt || !historyRevision) continue
      const archives = archivesByBot.get(id) ?? new Map<string, string>()
      // A deleted archive may still have activity under the Bot's ID.
      const audit = decode(
        mutableArray(mutableStruct({ time: Schema.String, payload: storedTextSchema })),
        this.db
          .prepare(
            `SELECT time, payload FROM activity
             WHERE scope=? AND kind='task' AND summary='Bot conversation archived'`,
          )
          .all(id),
      )
      for (const row of audit) {
        let parsed: unknown
        try {
          parsed = JSON.parse(decompressText(row.payload))
        } catch {
          continue
        }
        const archiveId =
          parsed && typeof parsed === 'object' && 'archiveId' in parsed
            ? (parsed as { archiveId?: unknown }).archiveId
            : undefined
        if (typeof archiveId === 'string' && archiveId !== id && !archives.has(archiveId))
          archives.set(archiveId, row.time)
      }
      const ordered = [...archives].sort((a, b) => a[1].localeCompare(b[1]))
      const latest = ordered.at(-1)?.[1]
      if (!latest) continue
      store.transaction(() => {
        for (const [archiveId, through] of ordered) this.archiveConversation(id, archiveId, through)
        store.updateTask(id, (task) => ({
          ...task,
          bot: { ...bot, conversationArchivedAt: latest },
        }))
      })
    }
  }
  /** Read current records, including tools outside the first activity page. App-owned work is excluded. */
  finishProviderTools(
    scope: string,
    owner: { sessionId?: string; turnId?: string },
    status: 'interrupted' | 'cancelled' | 'failed',
    retainedOutputs?: ReadonlyMap<string, RetainedToolOutput>,
  ) {
    if (!owner.sessionId && !owner.turnId) return
    this.syncToolIndexScopes([scope])
    const rows = decodeActivityRows(
      this.finishProviderToolsStmt.all(
        scope,
        owner.sessionId ?? null,
        owner.sessionId ?? null,
        scope,
        owner.turnId ?? null,
        owner.turnId ?? null,
      ),
    )
    for (const tool of recentTools(rows)) {
      if (!['started', 'running', 'in_progress', 'pending', 'inProgress'].includes(tool.status))
        continue
      const payload = decode(Schema.Record(Schema.String, Schema.Unknown), JSON.parse(tool.payload))
      const view = toolPresentation(tool.payload, tool.summary, tool.inputPayload)
      const retained = tool.toolId && retainedOutputs?.get(tool.toolId)
      const output =
        retained &&
        retained.turnId === tool.turnId &&
        retained.sessionId === payload.providerSessionId
          ? retained.read()
          : undefined
      this.add(
        'tool',
        scope,
        tool.summary,
        {
          turnId: tool.turnId,
          toolId: payload.toolId,
          messageId: tool.messageId,
          textOffset: tool.textOffset,
          providerTool: true,
          providerSessionId: payload.providerSessionId,
          presentation: output === undefined ? view : { ...view, output: output || view.output },
          status,
          error: 'Provider stopped before this tool completed.',
        },
        `provider-ended:${scope}:${tool.turnId}:${String(payload.toolId)}`,
      )
    }
  }
  /** Audits status changes, and messages wherever the update wrote history. */
  workspace({ before, after, histories }: WorkspaceChange) {
    if (before.tasks === after.tasks) return
    let sameTaskOrder = before.tasks.length === after.tasks.length
    if (sameTaskOrder) {
      for (let index = 0; index < after.tasks.length; index++) {
        if (before.tasks[index]!.id !== after.tasks[index]!.id) {
          sameTaskOrder = false
          break
        }
      }
    }
    let previousTasks: Map<string, TaskSummary> | undefined
    if (!sameTaskOrder) {
      previousTasks = new Map(before.tasks.map((task) => [task.id, task]))
      const currentIds = new Set(after.tasks.map((task) => task.id))
      for (const task of before.tasks) {
        if (!currentIds.has(task.id)) this.flushMessages(task)
      }
    }
    for (let index = 0; index < after.tasks.length; index++) {
      const task = after.tasks[index]!
      const previous = sameTaskOrder ? before.tasks[index] : previousTasks!.get(task.id)
      if (previous === task) continue
      this.remoteMcpEvents.turnFinished(previous, task)
      if (
        previous?.status !== task.status ||
        previous?.activity !== task.activity ||
        previous?.sessionId !== task.sessionId
      )
        this.add('task', task.id, `${task.title} · ${task.status}`, {
          activity: task.activity,
          error: task.error,
        })
      const finished =
        task.status !== 'running' ||
        task.runPhase === 'finalizing' ||
        previous?.activeRunId !== task.activeRunId
      const history = histories.get(task.id)
      if (!history || history.before?.messages === history.after.messages) {
        if (finished) {
          // A fresh Activity instance has no pending stream after a crash. The store's
          // startup transition still has the saved running turn; audit only its reply,
          // never historical messages or a completed turn interrupted in finalization.
          if (
            history?.before &&
            !this.pendingMessages.has(task.id) &&
            previous?.status === 'running' &&
            task.status === 'failed' &&
            task.restartRecovery?.kind === 'turn' &&
            previous.runPhase !== 'preparing' &&
            previous.runPhase !== 'finalizing'
          ) {
            const turn = history.before.turns?.at(-1)
            const message =
              turn?.status === 'running'
                ? history.after.messages.find((item) => item.id === turn.assistantId)
                : undefined
            if (message?.role === 'assistant')
              this.add(
                'message',
                task.id,
                `assistant · ${task.title}`,
                message,
                `message:${task.id}:${message.id}`,
              )
          }
          this.flushMessages(task, history?.after.messages)
        }
        continue
      }
      const beforeMessages = history.before?.messages
      const afterMessages = history.after.messages
      let sameMessageOrder = !!beforeMessages && beforeMessages.length === afterMessages.length
      if (sameMessageOrder) {
        for (let msgIndex = 0; msgIndex < afterMessages.length; msgIndex++) {
          if (beforeMessages![msgIndex]!.id !== afterMessages[msgIndex]!.id) {
            sameMessageOrder = false
            break
          }
        }
      }
      const previousMessages = sameMessageOrder
        ? undefined
        : new Map(beforeMessages?.map((message) => [message.id, message]))
      for (let msgIndex = 0; msgIndex < afterMessages.length; msgIndex++) {
        const message = afterMessages[msgIndex]!
        const old = sameMessageOrder ? beforeMessages![msgIndex] : previousMessages!.get(message.id)
        if (old === message) continue
        if (
          message.role === 'assistant' &&
          task.status === 'running' &&
          task.runPhase !== 'finalizing'
        ) {
          let pending = this.pendingMessages.get(task.id)
          if (!pending) this.pendingMessages.set(task.id, (pending = new Map()))
          pending.set(message.id, message)
          if (message.textBreaks?.length === old?.textBreaks?.length) continue
          pending.delete(message.id)
        } else this.pendingMessages.get(task.id)?.delete(message.id)
        if (JSON.stringify(old) !== JSON.stringify(message))
          this.add(
            'message',
            task.id,
            `${message.role} · ${task.title}`,
            message,
            `message:${task.id}:${message.id}`,
          )
      }
      if (finished) this.flushMessages(task, history.after.messages)
    }
  }
  /** Pending messages hold their latest streamed versions, unless a newer history is given. */
  private flushMessages(task: Pick<TaskSummary, 'id' | 'title'>, messages?: ChatMessage[]) {
    const pending = this.pendingMessages.get(task.id)
    if (!pending) return
    const current = new Map(messages?.map((message) => [message.id, message]))
    for (const message of pending.values())
      this.add(
        'message',
        task.id,
        `assistant · ${task.title}`,
        current.get(message.id) ?? message,
        `message:${task.id}:${message.id}`,
      )
    this.pendingMessages.delete(task.id)
  }
  /** Deletes up to `limit` log entries older than `before`, oldest first; returns how many.
   * Artifact tiles follow artifact retention. Small batches keep the database responsive. */
  pruneBefore(before: string, limit = 2000) {
    const changes = this.pruneStmt.run(before, limit).changes
    if (changes) this.changed()
    return changes
  }
  /** Diagnostics have a short lifetime even when useful activity history is kept forever.
   * Reuse the time index so existing large databases need no blocking index migration. */
  pruneDiagnosticsBefore(before: string, limit = 2000) {
    const changes = this.pruneDiagnosticsStmt.run(before, limit).changes
    if (changes) this.changed()
    return changes
  }
  /** Compacts oversized legacy tool payloads older than `before` in bounded batches,
   * preserving tool metadata, image blobs, and head+tail output excerpts. */
  compactLargeToolPayloadsBefore(
    before: string,
    limit = 100,
    after?: { time: string; id: string },
  ) {
    const rows = decode(
      compactCandidateSchema,
      this.largeToolCandidatesStmt.all(
        before,
        MAX_ACTIVITY_PAYLOAD_BYTES,
        after?.time ?? null,
        after?.time ?? null,
        after?.time ?? null,
        after?.id ?? null,
        limit,
      ),
    )
    if (!rows.length) return { compacted: 0, scanned: 0, nextCursor: undefined }
    let compacted = 0
    this.db.transaction(() => {
      for (const row of rows) {
        const text = decompressText(row.payload)
        let parsed: unknown
        try {
          parsed = JSON.parse(text)
        } catch {
          continue
        }
        const { value, serialized } = serializeBoundedPayload(parsed, false)
        const stored = compressText(serialized, 512)
        const oldBytes = Buffer.isBuffer(row.payload)
          ? row.payload.length
          : Buffer.byteLength(row.payload)
        const newBytes = Buffer.isBuffer(stored) ? stored.length : Buffer.byteLength(stored)
        if (newBytes < oldBytes) {
          this.updatePayloadStmt.run(stored, row.id)
          this.indexToolRow(row.id, row.scope, value)
          compacted++
        }
      }
    })()
    if (compacted) this.changed()
    const last = rows.at(-1)!
    return {
      compacted,
      scanned: rows.length,
      nextCursor: rows.length === limit ? { time: last.time, id: last.id } : undefined,
    }
  }
  /** Bounds total non-artifact activity payload bytes so infinite retention cannot grow SQLite without limit. */
  pruneToByteBudget(maxBytes: number, limit = 2000) {
    if (maxBytes <= 0) return 0
    const pageSize = Number(this.db.pragma('page_size', { simple: true }))
    const pageCount = Number(this.db.pragma('page_count', { simple: true }))
    if (pageSize * pageCount <= maxBytes) {
      this.nonArtifactBytesCache = undefined
      return 0
    }
    const readStamp = () => ({
      totalChanges: Number(
        (this.totalChangesStmt.get() as { changes?: number } | undefined)?.changes ?? 0,
      ),
      dataVersion: Number(this.db.pragma('data_version', { simple: true })),
    })
    const stamp = readStamp()
    let bytes: number
    if (
      this.nonArtifactBytesCache &&
      this.nonArtifactBytesCache.totalChanges === stamp.totalChanges &&
      this.nonArtifactBytesCache.dataVersion === stamp.dataVersion
    ) {
      bytes = this.nonArtifactBytesCache.bytes
    } else {
      bytes = decode(byteSumSchema, this.nonArtifactBytesStmt.get()).bytes
      this.nonArtifactBytesCache = { bytes, ...stamp }
    }
    if (bytes <= maxBytes) return 0
    const result = this.db.transaction(() => {
      const batch = this.oldestNonArtifactBatchStmt.all(limit) as Array<{
        id: string
        bytes: number
      }>
      let removed = 0
      let removedBytes = 0
      for (const row of batch) {
        if (this.deleteByIdStmt.run(row.id).changes > 0) {
          removed++
          removedBytes += Number(row.bytes)
        }
      }
      return { removed, removedBytes }
    })()
    if (result.removed) {
      this.nonArtifactBytesCache = {
        bytes: Math.max(0, bytes - result.removedBytes),
        ...readStamp(),
      }
      this.changed()
    }
    return result.removed
  }
  /** Artifact outputs follow the artifact's lifetime, rather than log retention. */
  removeArtifacts(scope: string, artifactId?: string) {
    const changes = this.removeArtifactsStmt.run(
      scope,
      artifactId ? `artifact:${artifactId}:*` : 'artifact:*',
    ).changes
    if (changes) this.changed(scope)
  }
  /** Removes all activity rows for a deleted thread scope. */
  deleteScope(scope: string) {
    const changes = this.db.prepare('DELETE FROM activity WHERE scope = ?').run(scope).changes
    if (changes) this.changed(scope)
    return changes
  }
  /** Removes orphaned artifact activity tiles whose underlying artifact revisions no longer exist. */
  pruneOrphanedArtifacts(validArtifactActivityIds: ReadonlySet<string>) {
    const rows = this.db
      .prepare("SELECT id FROM activity WHERE kind = 'tool' AND id GLOB 'artifact:*'")
      .all() as Array<{ id: string }>
    const stale = rows.filter((row) => !validArtifactActivityIds.has(row.id))
    if (!stale.length) return 0
    this.db.transaction(() => {
      for (const row of stale) this.deleteByIdStmt.run(row.id)
    })()
    this.changed()
    return stale.length
  }
  list(
    query: string,
    kind: string,
    offset: number,
    scope = '',
    toolPayloadsOnly = false,
    limit = 100,
  ) {
    const pageLimit = Math.min(100, Math.max(1, Math.trunc(limit)))
    const filters: string[] = []
    const values: (string | number)[] = []
    if (scope) {
      filters.push('scope=?')
      values.push(scope)
    }
    if (kind === 'task-activity') {
      filters.push("kind IN ('task-activity','tool','reasoning')")
    } else if (kind) {
      filters.push('kind=?')
      values.push(kind)
    }
    if (query) {
      const needle = query.toLowerCase()
      const sql = `SELECT * FROM activity${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''} ORDER BY time DESC,id DESC`
      const matched: ActivityRecord[] = []
      let skipped = 0
      for (const raw of this.cachedListStmt(sql).iterate(...values)) {
        const row = raw as {
          id: string
          time: string
          kind: string
          scope: string
          summary: string
          payload: string | Buffer
        }
        const headerHit =
          row.summary.toLowerCase().includes(needle) || row.scope.toLowerCase().includes(needle)
        let decodedPayload: string | undefined
        if (!headerHit) {
          decodedPayload = decompressText(row.payload)
          if (!decodedPayload.toLowerCase().includes(needle)) continue
        }
        if (skipped < offset) {
          skipped++
          continue
        }
        const payload =
          toolPayloadsOnly && row.kind !== 'tool'
            ? ''
            : (decodedPayload ?? decompressText(row.payload))
        matched.push({
          id: row.id,
          time: row.time,
          kind: row.kind,
          scope: row.scope,
          summary: row.summary,
          payload,
        })
        if (matched.length >= pageLimit) break
      }
      return { events: matched }
    }
    const columns = toolPayloadsOnly
      ? "id,time,kind,scope,summary,CASE WHEN kind='tool' THEN payload ELSE '' END AS payload"
      : '*'
    const page = `SELECT ${columns} FROM activity${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''} ORDER BY time DESC,id DESC LIMIT ? OFFSET ?`
    // Thread outputs must survive newer tool calls in both polling and live sync.
    const includeArtifacts = kind === 'task-activity' && !!scope && !query && offset === 0
    const sql = includeArtifacts
      ? `SELECT * FROM (${page}) UNION SELECT * FROM activity WHERE scope=? AND kind='tool' AND id GLOB 'artifact:*' ORDER BY time DESC,id DESC`
      : page
    const rows = this.cachedListStmt(sql).all(
      ...values,
      pageLimit,
      offset,
      ...(includeArtifacts ? [scope] : []),
    )
    return {
      events: decodeActivityRows(rows),
    }
  }
  event(id: string, scope?: string) {
    const raw = this.eventStmt.get(id, scope ?? null, scope ?? null)
    return raw === undefined ? undefined : decodeActivityRow(raw)
  }
  /** Page by saved events so collapsed tool calls do not make the next page skip a record. */
  overview(
    offset: number,
    scope = '',
    toolsOnly = false,
    options: { kind?: string; errorsOnly?: boolean; limit?: number } = {},
  ) {
    const requestedLimit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 100)))
    const scanLimit = options.errorsOnly ? 100 : requestedLimit
    const effectiveKind = toolsOnly ? 'tool' : (options.kind ?? '')
    const page = this.list('', effectiveKind, offset, scope, true, scanLimit).events
    const rawTools = page.filter((event) => event.kind === 'tool')
    const pageIds = new Set(rawTools.map((event) => event.id))
    const calls = recentTools(rawTools)
    // Even a completed call with input on this page may have an earlier start.
    const paginated = offset > 0 || page.length === scanLimit
    const callKeys = paginated
      ? calls.flatMap((tool) =>
          tool.turnId !== undefined && tool.toolId ? [[tool.scope, tool.turnId, tool.toolId]] : [],
        )
      : []
    if (callKeys.length) {
      this.syncToolIndexScopes(callKeys.map(([entryScope]) => entryScope))
    }
    const siblings: ActivityRecord[] = []
    if (callKeys.length) {
      const callKeysJson = JSON.stringify(callKeys)
      const seen = new Set(pageIds)
      for (const event of decodeActivityRows(this.overviewSiblingsStmt.all(callKeysJson))) {
        if (!seen.has(event.id)) {
          seen.add(event.id)
          siblings.push(event)
        }
      }
      const wantedKeys = new Set(callKeys.map(([s, t, id]) => `${s}\0${t}\0${id}`))
      for (const event of decodeActivityRows(this.overviewBlockSiblingsStmt.all(callKeysJson))) {
        if (seen.has(event.id)) continue
        let parsed: unknown
        try {
          parsed = JSON.parse(event.payload)
        } catch {
          continue
        }
        const obj =
          parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined
        const turnId = typeof obj?.turnId === 'string' ? obj.turnId : ''
        const content = (obj?.event as { message?: { content?: unknown } } | undefined)?.message
          ?.content
        if (!Array.isArray(content)) continue
        const matches = content.some((block) => {
          if (!block || typeof block !== 'object') return false
          const rec = block as Record<string, unknown>
          const blockId =
            typeof rec.tool_use_id === 'string'
              ? rec.tool_use_id
              : typeof rec.id === 'string'
                ? rec.id
                : ''
          return !!blockId && wantedKeys.has(`${event.scope}\0${turnId}\0${blockId}`)
        })
        if (matches) {
          seen.add(event.id)
          siblings.push(event)
        }
      }
    }
    const pageTools = (
      siblings.length
        ? recentTools(
            [...rawTools, ...siblings].sort(
              (a, b) => b.time.localeCompare(a.time) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
            ),
          )
        : calls
    ).filter((tool) => pageIds.has(tool.sourceEventId ?? tool.id))
    // A terminal receipt can be pages away from its wrapper, under a different provider ID.
    // Query only the identity of matching commands. Their output stays on its own page.
    const wrapperKeys = new Map<string, string>()
    if (paginated)
      for (const tool of pageTools) {
        const key = terminalWrapperKey(tool)
        if (key) wrapperKeys.set(tool.id, key)
      }
    if (wrapperKeys.size) {
      this.syncToolIndexScopes(
        [...wrapperKeys.values()].map((entry) => (JSON.parse(entry) as [string])[0]),
      )
    }
    const recorded = new Set(
      wrapperKeys.size
        ? decode(
            mutableArray(
              mutableStruct({
                scope: Schema.String,
                turnId: Schema.String,
                command: Schema.String,
              }),
            ),
            this.overviewRecordedStmt.all(JSON.stringify([...wrapperKeys.values()])),
          ).map((row) => JSON.stringify([row.scope, row.turnId, row.command]))
        : [],
    )
    const tools = pageTools
      .filter((tool) => !recorded.has(wrapperKeys.get(tool.id) ?? ''))
      .map((tool) => {
        const view = toolPresentation(tool.payload, tool.summary, tool.inputPayload)
        return {
          id: tool.sourceEventId ?? tool.id,
          ...(tool.sourceEventId ? { callId: tool.toolId } : {}),
          ...(tool.inputEventId ? { inputEventId: tool.inputEventId } : {}),
          time: tool.time,
          kind: tool.kind,
          scope: tool.scope,
          summary: view.title.slice(0, 200),
          status: tool.status,
          durationMs:
            tool.startedAt && tool.startedAt !== tool.time
              ? Math.max(0, Date.parse(tool.time) - Date.parse(tool.startedAt))
              : undefined,
          command: view.kind === 'command' && view.input ? view.input.slice(0, 400) : undefined,
          preview: view.output ? view.output.slice(-300) : undefined,
        }
      })
    const combined = [
      ...page.flatMap(({ id, time, kind, scope, summary }) =>
        kind === 'tool' ? [] : [{ id, time, kind, scope, summary: summary.slice(0, 200) }],
      ),
      ...tools,
    ].sort((a, b) => b.time.localeCompare(a.time) || b.id.localeCompare(a.id))
    const filtered = options.errorsOnly
      ? combined.filter((entry) =>
          'status' in entry
            ? entry.status === 'failed' || entry.status === 'error'
            : /\b(?:fail(?:ed|ure)?|error|timed?\s*out|crash(?:ed)?|exception)\b/i.test(
                entry.summary,
              ),
        )
      : combined
    return {
      events: filtered.slice(0, requestedLimit),
      before: page.length === scanLimit ? String(offset + page.length) : undefined,
    }
  }
  *toolPayloads(scope: string) {
    for (const row of this.toolPayloadsStmt.iterate(scope))
      yield decompressText(decode(mutableStruct({ payload: storedTextSchema }), row).payload)
  }
}
