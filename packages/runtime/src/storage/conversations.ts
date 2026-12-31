import type Database from 'better-sqlite3'
import { Schema } from 'effect'
import {
  checkpointFileCount,
  conversationPageMessages,
  conversationWindowPage,
  decode,
  messageSchema,
  turnSchema,
  mutableArray,
  mutableStruct,
  taskSearchHit,
  taskSearchQuery,
  taskSearchText,
  type ConversationPage,
  type Task,
  type TaskSearchResult,
  type TaskTurn,
} from '@dovo/protocol'
import { deferCheckpoint } from '../http/support/checkpoint-previews.js'
import { CheckpointBlobs } from './checkpoint-blobs.js'
import { compressText, decompressText, storedTextSchema } from './compression.js'
const valuesSchema = mutableArray(mutableStruct({ value: Schema.String }))
const turnRefSchema = mutableArray(
  mutableStruct({ item_id: Schema.String, ordinal: Schema.Number }),
)
const turnValueSchema = mutableArray(
  mutableStruct({ item_id: Schema.String, value: storedTextSchema }),
)
const rawTurnValueSchema = mutableArray(
  mutableStruct({ item_id: Schema.String, ordinal: Schema.Number, value: Schema.String }),
)
const ordinalSchema = Schema.UndefinedOr(mutableStruct({ ordinal: Schema.Number }))
const messageOrdinalValueSchema = Schema.UndefinedOr(
  mutableStruct({ ordinal: Schema.Number, value: Schema.String }),
)
const countSchema = mutableStruct({ items: Schema.Number, indexed: Schema.Number })
const maxDeferredTurns = 512
const pageByteLimit = 1024 * 1024
const encodedItemSizes = new WeakMap<object, number>()
function encodedItemSize(value: object) {
  let size = encodedItemSizes.get(value)
  if (size === undefined) {
    size = JSON.stringify(value).length * 3
    encodedItemSizes.set(value, size)
  }
  return size
}
function turnCacheKey(taskId: string, turnId: string) {
  return `${taskId}\0${turnId}`
}
interface CachedPage {
  taskId: string
  beforeOrdinal: number
  page: ConversationPage
  byteLimited: boolean
  totalBytes: number
  messageBytes: Map<string, number>
}
const sourceSchema = mutableArray(
  mutableStruct({
    row: Schema.Number,
    task_id: Schema.String,
    kind: Schema.String,
    item_id: Schema.String,
    ordinal: Schema.Number,
    value: Schema.String,
  }),
)
const indexVersion = '3'
const candidateLimit = 1000
const liveSearchLimit = 256
const liveSearchBytes = 1024 * 1024
const pendingSchema = mutableArray(
  mutableStruct({
    row: Schema.Number,
    task_id: Schema.String,
    item_id: Schema.String,
    value: Schema.String,
  }),
)
const searchTriggers = `
  CREATE TRIGGER IF NOT EXISTS conversation_search_insert AFTER INSERT ON conversation_index
  WHEN NEW.kind = 'message' BEGIN
    INSERT INTO conversation_search(rowid, search_text) VALUES (NEW.rowid, NEW.search_text);
  END;
  CREATE TRIGGER IF NOT EXISTS conversation_search_delete AFTER DELETE ON conversation_index
  WHEN OLD.kind = 'message' BEGIN
    INSERT INTO conversation_search(conversation_search, rowid, search_text)
    VALUES ('delete', OLD.rowid, OLD.search_text);
  END;
  CREATE TRIGGER IF NOT EXISTS conversation_search_update AFTER UPDATE ON conversation_index
  WHEN NEW.kind = 'message' AND OLD.search_text IS NOT NEW.search_text BEGIN
    INSERT INTO conversation_search(conversation_search, rowid, search_text)
    VALUES ('delete', OLD.rowid, OLD.search_text);
    INSERT INTO conversation_search(rowid, search_text) VALUES (NEW.rowid, NEW.search_text);
  END;`

/** History is authoritative in SQLite; workspace metadata never rewrites old messages.
 * `conversation_index` is derived from `conversation_items` in the same transactions: it keeps
 * ordering, turn ownership and folded message text out of the large JSON rows so paging and
 * search read only the records they return. */
function turnStatsRow(turn: TaskTurn) {
  const checkpoint = turn.checkpoint
  const changed = checkpoint && checkpointFileCount(checkpoint) > 0 ? 1 : 0
  const pending = checkpoint?.restorePending ? 1 : 0
  const backup =
    checkpoint &&
    !checkpoint.undoBackupReviewed &&
    (checkpoint.undone?.backup !== undefined ||
      !!checkpoint.linked?.some((link) => link.undone?.backup !== undefined))
      ? 1
      : 0
  return {
    started: turn.startedAt,
    finished: turn.finishedAt ?? null,
    tokens: turn.tokens ?? null,
    changed,
    pending,
    backup,
  }
}

export class Conversations {
  private readonly checkpointBlobs: CheckpointBlobs
  private readonly pageCache = new Map<string, CachedPage>()
  private readonly deferredTurnCache = new Map<string, TaskTurn>()
  private writeStmt?: Database.Statement
  private writeTurnStatsStmt?: Database.Statement
  private removeTurnStatsStmt?: Database.Statement
  private writeTurnMetadataStmt?: Database.Statement
  private removeTurnMetadataStmt?: Database.Statement
  private indexStmt?: Database.Statement
  private deferredIndexStmt?: Database.Statement
  private insertPendingStmt?: Database.Statement
  private clearPendingStmt?: Database.Statement
  private removeStmt?: Database.Statement
  private unindexStmt?: Database.Statement
  private countPendingStmt?: Database.Statement
  private deleteTaskItemsStmt?: Database.Statement
  private deleteTaskIndexStmt?: Database.Statement
  private deleteTaskPendingStmt?: Database.Statement
  private deleteTaskTurnStatsStmt?: Database.Statement
  private deleteTaskTurnMetadataStmt?: Database.Statement
  private messageStmt?: Database.Statement
  private messageWithOrdinalStmt?: Database.Statement
  private turnStmt?: Database.Statement
  private completedTurnsStmt?: Database.Statement
  private messageOrdinalStmt?: Database.Statement
  private latestAssistantTextStmt?: Database.Statement
  private recentUserMessagesStmt?: Database.Statement
  private pageMessagesStmt?: Database.Statement
  private pageTurnsStmt?: Database.Statement
  private pageTurnRefsStmt?: Database.Statement
  private deferredTurnValuesStmt?: Database.Statement
  private rawTurnsByIdStmt?: Database.Statement
  private searchCandidatesStmt?: Database.Statement
  clearCaches() {
    this.pageCache.clear()
    this.deferredTurnCache.clear()
  }
  private invalidatePages(taskId?: string) {
    if (!taskId) {
      this.pageCache.clear()
      return
    }
    const prefix = `${taskId}\0`
    for (const key of this.pageCache.keys()) if (key.startsWith(prefix)) this.pageCache.delete(key)
  }
  private rememberDeferredTurn(taskId: string, turnId: string, turn: TaskTurn) {
    const key = turnCacheKey(taskId, turnId)
    this.deferredTurnCache.delete(key)
    this.deferredTurnCache.set(key, turn)
    if (this.deferredTurnCache.size > maxDeferredTurns) {
      const oldest = this.deferredTurnCache.keys().next().value
      if (oldest !== undefined) this.deferredTurnCache.delete(oldest)
    }
  }
  private invalidateDeferredTurns(taskId?: string) {
    if (!taskId) {
      this.deferredTurnCache.clear()
      return
    }
    const prefix = `${taskId}\0`
    for (const key of this.deferredTurnCache.keys())
      if (key.startsWith(prefix)) this.deferredTurnCache.delete(key)
  }
  private patchCachedMessage(taskId: string, item: Task['messages'][number], position: number) {
    for (const [key, entry] of [...this.pageCache.entries()]) {
      if (entry.taskId !== taskId) continue
      if (position >= entry.beforeOrdinal) continue
      const index = entry.page.messages.findIndex((message) => message.id === item.id)
      if (index === -1) {
        this.pageCache.delete(key)
        continue
      }
      const previous = entry.page.messages[index]!
      if (previous.role !== item.role || previous.turnId !== item.turnId) {
        this.pageCache.delete(key)
        continue
      }
      const oldBytes = entry.messageBytes.get(item.id) ?? encodedItemSize(previous)
      const newBytes = encodedItemSize(item)
      const nextTotalBytes = entry.totalBytes - oldBytes + newBytes
      if (
        (entry.page.messages.length > 1 && nextTotalBytes > pageByteLimit) ||
        (entry.byteLimited && newBytes < oldBytes)
      ) {
        this.pageCache.delete(key)
        continue
      }
      const nextMessages = entry.page.messages.slice()
      nextMessages[index] = item
      entry.page = { ...entry.page, messages: nextMessages }
      entry.totalBytes = nextTotalBytes
      entry.messageBytes.set(item.id, newBytes)
    }
  }
  private readonly deferredSearch = new Map<string, number>()
  message(taskId: string, messageId: string) {
    const stmt = (this.messageStmt ??= this.db.prepare(
      "SELECT value FROM conversation_items WHERE task_id = ? AND kind = 'message' AND item_id = ?",
    ))
    const row = stmt.get(taskId, messageId)
    if (!row) return undefined
    const { value } = decode(mutableStruct({ value: Schema.String }), row)
    return decode(messageSchema, JSON.parse(value))
  }
  messageWithOrdinal(taskId: string, messageId: string) {
    const stmt = (this.messageWithOrdinalStmt ??= this.db.prepare(
      "SELECT ordinal, value FROM conversation_items WHERE task_id = ? AND kind = 'message' AND item_id = ?",
    ))
    const row = decode(messageOrdinalValueSchema, stmt.get(taskId, messageId))
    if (!row) return undefined
    return { ordinal: row.ordinal, message: decode(messageSchema, JSON.parse(row.value)) }
  }
  updateMessageInPlace(taskId: string, message: Task['messages'][number], ordinal: number) {
    const write = (this.writeStmt ??= this.db
      .prepare(`INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(task_id, kind, item_id) DO UPDATE SET ordinal = excluded.ordinal, value = excluded.value`))
    write.run(taskId, 'message', message.id, ordinal, JSON.stringify(message))
    if (this.deferredSearch.has(taskId)) {
      const deferredIndex = (this.deferredIndexStmt ??= this.db
        .prepare(`INSERT INTO conversation_index VALUES (?, 'message', ?, ?, NULL, NULL)
        ON CONFLICT(task_id, kind, item_id) DO UPDATE SET ordinal = excluded.ordinal
        WHERE ordinal IS NOT excluded.ordinal`))
      const pending = (this.insertPendingStmt ??= this.db.prepare(
        'INSERT OR IGNORE INTO conversation_search_pending VALUES (?, ?)',
      ))
      deferredIndex.run(taskId, message.id, ordinal)
      if (pending.run(taskId, message.id).changes > 0) {
        const count = decode(
          mutableStruct({ count: Schema.Number }),
          (this.countPendingStmt ??= this.db.prepare(
            'SELECT COUNT(*) AS count FROM conversation_search_pending',
          )).get(),
        ).count
        if (count > liveSearchLimit) this.reconcileSearch(undefined, count - liveSearchLimit)
      }
    } else {
      const index = (this.indexStmt ??= this.indexStatement())
      const clearPending = (this.clearPendingStmt ??= this.db.prepare(
        'DELETE FROM conversation_search_pending WHERE task_id = ? AND item_id = ?',
      ))
      index.run(taskId, 'message', message.id, ordinal, null, taskSearchText(message.text))
      clearPending.run(taskId, message.id)
    }
    this.patchCachedMessage(taskId, message, ordinal)
  }
  turn(taskId: string, turnId: string) {
    const stmt = (this.turnStmt ??= this.db.prepare(
      "SELECT value FROM conversation_items WHERE task_id = ? AND kind = 'turn' AND item_id = ?",
    ))
    const row = stmt.get(taskId, turnId)
    if (!row) return undefined
    const { value } = decode(mutableStruct({ value: Schema.String }), row)
    return this.checkpointBlobs.hydrateTurn(taskId, decode(turnSchema, JSON.parse(value)))
  }
  completedTurns(taskId: string, limit: number, messageId?: string, turnId?: string) {
    const stmt = (this.completedTurnsStmt ??= this.db.prepare(`SELECT value FROM conversation_items
        WHERE task_id = ? AND kind = 'turn' AND json_extract(value, '$.status') = 'completed'
          AND (? IS NULL OR item_id = ? OR json_extract(value, '$.assistantId') = ?)
        ORDER BY ordinal DESC LIMIT ?`))
    const rows = stmt.all(taskId, messageId ?? null, turnId ?? null, messageId ?? null, limit)
    return this.checkpointBlobs.hydrateTurns(
      taskId,
      decode(valuesSchema, rows).map(({ value }) => decode(turnSchema, JSON.parse(value))),
    )
  }
  contextExcluded(
    taskId: string,
    messageId: string,
    resets: readonly { afterMessageId: string; throughMessageId: string }[],
  ) {
    if (!resets.length) return false
    const statement = (this.messageOrdinalStmt ??= this.db.prepare(
      "SELECT ordinal FROM conversation_items WHERE task_id = ? AND kind = 'message' AND item_id = ?",
    ))
    const position = (id: string) => decode(ordinalSchema, statement.get(taskId, id))?.ordinal
    const current = position(messageId)
    if (current === undefined) return false
    return resets.some((reset) => {
      const start = position(reset.afterMessageId),
        end = position(reset.throughMessageId)
      return start !== undefined && end !== undefined && current > start && current <= end
    })
  }
  latestAssistantText(taskId: string) {
    const stmt = (this.latestAssistantTextStmt ??= this.db.prepare(`
        SELECT json_extract(value, '$.text') AS text FROM conversation_items
        WHERE task_id = ? AND kind = 'message' AND json_extract(value, '$.role') = 'assistant'
        ORDER BY ordinal DESC LIMIT 1
      `))
    const row = stmt.get(taskId)
    return decode(Schema.UndefinedOr(mutableStruct({ text: Schema.String })), row)?.text
  }
  /** Composer recall reads only user messages and never materializes the conversation. */
  recentUserMessages(taskId: string, before?: string) {
    const ordinalStmt = (this.messageOrdinalStmt ??= this.db.prepare(
      "SELECT ordinal FROM conversation_items WHERE task_id = ? AND kind = 'message' AND item_id = ?",
    ))
    const cursor =
      before === undefined
        ? undefined
        : decode(ordinalSchema, ordinalStmt.get(taskId, before))?.ordinal
    if (before !== undefined && cursor === undefined) return undefined
    const stmt = (this.recentUserMessagesStmt ??= this.db.prepare(`
      SELECT value FROM conversation_items
      WHERE task_id = ? AND kind = 'message' AND json_extract(value, '$.role') = 'user'
        AND trim(json_extract(value, '$.text')) != ''
        AND (? IS NULL OR ordinal < ?)
      ORDER BY ordinal DESC LIMIT 51
    `))
    const rows = stmt.all(taskId, cursor ?? null, cursor ?? null)
    const messages = decode(valuesSchema, rows.slice(0, 50))
      .reverse()
      .map(({ value }) => decode(messageSchema, JSON.parse(value)))
    return { messages, ...(rows.length > 50 ? { before: messages[0]!.id } : {}) }
  }
  constructor(private readonly db: Database.Database) {
    this.checkpointBlobs = new CheckpointBlobs(db)
    const hadSearch = !!db
      .prepare(
        "SELECT name FROM sqlite_master WHERE name = 'conversation_search' AND type = 'table'",
      )
      .get()
    if (!db.readonly) {
      const legacyIndexes = db
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN ('conversation_items_role_order', 'conversation_items_turn_status_order', 'conversation_items_attachments')",
        )
        .all() as Array<{ name?: string; sql?: string | null }>
      for (const idx of legacyIndexes) {
        if (!idx.name || typeof idx.sql !== 'string') continue
        if (
          idx.name === 'conversation_items_attachments'
            ? !/\(\s*instr\s*\(/i.test(idx.sql)
            : !/\bWHERE\b/i.test(idx.sql)
        ) {
          db.exec(`DROP INDEX IF EXISTS ${idx.name}`)
        }
      }
    }
    db.exec(`CREATE TABLE IF NOT EXISTS conversation_items (
      task_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(task_id, kind, item_id));
      CREATE INDEX IF NOT EXISTS conversation_items_order ON conversation_items(task_id, kind, ordinal);
      CREATE INDEX IF NOT EXISTS conversation_items_role_order
        ON conversation_items(task_id, json_extract(value, '$.role'), ordinal DESC)
        WHERE kind = 'message';
      CREATE INDEX IF NOT EXISTS conversation_items_turn_status_order
        ON conversation_items(task_id, json_extract(value, '$.status'), ordinal DESC)
        WHERE kind = 'turn';
      CREATE INDEX IF NOT EXISTS conversation_items_attachments
        ON conversation_items(instr(value, '"attachments"'), task_id, item_id)
        WHERE kind = 'message' AND instr(value, '"attachments"') > 0;
      CREATE TABLE IF NOT EXISTS conversation_index (
      task_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
      assistant_id TEXT, search_text TEXT, PRIMARY KEY(task_id, kind, item_id));
      CREATE INDEX IF NOT EXISTS conversation_index_order ON conversation_index(task_id, kind, ordinal);
      CREATE INDEX IF NOT EXISTS conversation_index_assistant ON conversation_index(task_id, kind, assistant_id);
      CREATE TABLE IF NOT EXISTS conversation_search_pending (
        task_id TEXT NOT NULL, item_id TEXT NOT NULL, PRIMARY KEY(task_id, item_id));
      CREATE TABLE IF NOT EXISTS conversation_turn_stats (
        task_id TEXT NOT NULL, item_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, tokens INTEGER,
        changed INTEGER NOT NULL, pending INTEGER NOT NULL, backup INTEGER NOT NULL,
        PRIMARY KEY(task_id, item_id));
      CREATE INDEX IF NOT EXISTS conversation_turn_stats_order
        ON conversation_turn_stats(task_id, ordinal);
      CREATE TABLE IF NOT EXISTS conversation_turn_metadata (
        task_id TEXT NOT NULL, item_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
        value TEXT NOT NULL, PRIMARY KEY(task_id, item_id));
      CREATE INDEX IF NOT EXISTS conversation_turn_metadata_order
        ON conversation_turn_metadata(task_id, ordinal);
      CREATE VIRTUAL TABLE IF NOT EXISTS conversation_search USING fts5(
        search_text, content='conversation_index', content_rowid='rowid',
        tokenize='trigram case_sensitive 1', detail='none');`)
    this.ensureIndex(!hadSearch)
    db.exec(searchTriggers)
    // A crash may leave derived text behind its committed source. No run owns it after restart.
    this.reconcileSearch()
  }
  /** Only derived search text is deferred. Message JSON and paging metadata remain durable.
   * The owner must finish in its outermost finally, after its last authoritative flush. */
  deferSearch(taskId: string) {
    this.deferredSearch.set(taskId, (this.deferredSearch.get(taskId) ?? 0) + 1)
    let released = false
    return () => {
      if (!released) {
        const owners = this.deferredSearch.get(taskId) ?? 1
        if (owners === 1) this.deferredSearch.delete(taskId)
        else this.deferredSearch.set(taskId, owners - 1)
        released = true
      }
      // A failed index write must not leave a completed run owning future deferrals.
      // Pending rows remain durable, and this callback can safely retry reconciliation.
      if (!this.deferredSearch.has(taskId)) this.reconcileSearch(taskId)
    }
  }
  private pendingSearch(taskIds?: readonly string[], limit?: number) {
    return decode(
      pendingSchema,
      this.db
        .prepare(`SELECT entry.rowid AS row,
      pending.task_id, pending.item_id, item.value FROM conversation_search_pending AS pending
      JOIN conversation_index AS entry ON entry.task_id = pending.task_id
        AND entry.kind = 'message' AND entry.item_id = pending.item_id
      JOIN conversation_items AS item USING (task_id, kind, item_id)
      ${taskIds === undefined ? '' : 'WHERE pending.task_id IN (SELECT value FROM json_each(?))'}
      ORDER BY pending.rowid LIMIT ?`)
        .all(...(taskIds === undefined ? [] : [JSON.stringify(taskIds)]), limit ?? liveSearchLimit),
    )
  }
  private storedSearchText(value: string) {
    let item: unknown
    try {
      item = JSON.parse(value)
    } catch {
      return null
    }
    return item && typeof item === 'object' && 'text' in item && typeof item.text === 'string'
      ? taskSearchText(item.text)
      : null
  }
  private boundSearchOverlay(taskIds: readonly string[]) {
    // octet_length(column) uses SQLite's stored byte count without loading the JSON body.
    // Budget only when searching, so streaming saves never scan growing text for sizing.
    const rows = decode(
      mutableArray(mutableStruct({ task_id: Schema.String, bytes: Schema.Number })),
      this.db
        .prepare(`SELECT pending.task_id, octet_length(item.value) AS bytes
        FROM conversation_search_pending AS pending
        JOIN conversation_items AS item ON item.task_id = pending.task_id
          AND item.kind = 'message' AND item.item_id = pending.item_id
        WHERE pending.task_id IN (SELECT value FROM json_each(?)) ORDER BY pending.rowid`)
        .all(JSON.stringify(taskIds)),
    )
    let bytes = rows.reduce((total, row) => total + row.bytes, 0)
    for (const row of rows) {
      if (bytes <= liveSearchBytes) break
      // A single message can exceed the budget. Reconcile overflow one at a time, rather
      // than materializing a batch of oversized bodies while trying to shrink the overlay.
      this.reconcileSearch(row.task_id, 1)
      bytes -= row.bytes
    }
  }
  private reconcileSearch(taskId?: string, limit?: number) {
    this.db.transaction(() => {
      const write = this.db.prepare(`UPDATE conversation_index SET search_text = ?
        WHERE task_id = ? AND kind = 'message' AND item_id = ? AND search_text IS NOT ?`)
      const remove = this.db.prepare(
        'DELETE FROM conversation_search_pending WHERE task_id = ? AND item_id = ?',
      )
      let remaining = limit ?? Infinity
      while (remaining > 0) {
        const rows = this.pendingSearch(
          taskId === undefined ? undefined : [taskId],
          Math.min(remaining, liveSearchLimit),
        )
        if (!rows.length) break
        for (const row of rows) {
          const text = this.storedSearchText(row.value)
          write.run(text, row.task_id, row.item_id, text)
          remove.run(row.task_id, row.item_id)
        }
        remaining -= rows.length
      }
    })()
  }
  /** Rebuild the derived index after an upgrade, a restore from an older backup, or any drift. */
  private ensureIndex(force: boolean) {
    const marker = this.db
      .prepare("SELECT value FROM documents WHERE id = 'conversation-index-version'")
      .get()
    const counts = decode(
      countSchema,
      this.db
        .prepare(
          'SELECT (SELECT COUNT(*) FROM conversation_items) AS items, (SELECT COUNT(*) FROM conversation_index) AS indexed',
        )
        .get(),
    )
    if (
      !force &&
      marker &&
      decode(mutableStruct({ value: Schema.String }), marker).value === indexVersion &&
      counts.items === counts.indexed
    )
      return
    this.db.transaction(() => {
      // Rebuild from authoritative history without applying deletes to a newly created FTS index.
      this.db.exec(`DROP TRIGGER IF EXISTS conversation_search_insert;
        DROP TRIGGER IF EXISTS conversation_search_delete;
        DROP TRIGGER IF EXISTS conversation_search_update;`)
      this.db.prepare('DELETE FROM conversation_index').run()
      this.db.prepare('DELETE FROM conversation_search_pending').run()
      const read = this.db.prepare(
        'SELECT rowid AS row, task_id, kind, item_id, ordinal, value FROM conversation_items WHERE rowid > ? ORDER BY rowid LIMIT 500',
      )
      const write = this.indexStatement()
      let after = 0
      for (;;) {
        const rows = decode(sourceSchema, read.all(after))
        if (!rows.length) break
        for (const row of rows) {
          let item: unknown
          try {
            item = JSON.parse(row.value)
          } catch {
            // Unreadable rows stay verbatim for recovery; hydration reports them for live tasks.
            item = undefined
          }
          const fields = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
          write.run(
            row.task_id,
            row.kind,
            row.item_id,
            row.ordinal,
            row.kind === 'turn' && typeof fields.assistantId === 'string'
              ? fields.assistantId
              : null,
            row.kind === 'message' && typeof fields.text === 'string'
              ? taskSearchText(fields.text)
              : null,
          )
        }
        after = rows.at(-1)!.row
      }
      this.db
        .prepare("INSERT INTO conversation_search(conversation_search) VALUES ('rebuild')")
        .run()
      this.db.exec(searchTriggers)
      this.db
        .prepare(
          "INSERT INTO documents VALUES ('conversation-index-version', ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value",
        )
        .run(indexVersion)
    })()
  }
  private indexStatement() {
    return this.db.prepare(`INSERT INTO conversation_index VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id, kind, item_id) DO UPDATE SET ordinal = excluded.ordinal,
      assistant_id = excluded.assistant_id, search_text = excluded.search_text
      WHERE ordinal IS NOT excluded.ordinal OR assistant_id IS NOT excluded.assistant_id
        OR search_text IS NOT excluded.search_text`)
  }
  record(tasks: readonly Task[], previous: ReadonlyMap<string, Task>, seed: boolean) {
    try {
      if (seed) {
        this.clearCaches()
        this.db.prepare('DELETE FROM conversation_items').run()
        this.db.prepare('DELETE FROM conversation_index').run()
        this.db.prepare('DELETE FROM conversation_search_pending').run()
        this.db.prepare('DELETE FROM conversation_turn_stats').run()
        this.db.prepare('DELETE FROM conversation_turn_metadata').run()
        this.checkpointBlobs.clearRefs()
      }
      const write = (this.writeStmt ??= this.db
        .prepare(`INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(task_id, kind, item_id) DO UPDATE SET ordinal = excluded.ordinal, value = excluded.value`))
      const writeTurnStats = (this.writeTurnStatsStmt ??= this.db
        .prepare(`INSERT INTO conversation_turn_stats
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id, item_id) DO UPDATE SET
          ordinal = excluded.ordinal, started_at = excluded.started_at, finished_at = excluded.finished_at,
          tokens = excluded.tokens, changed = excluded.changed, pending = excluded.pending, backup = excluded.backup`))
      const removeTurnStats = (this.removeTurnStatsStmt ??= this.db.prepare(
        'DELETE FROM conversation_turn_stats WHERE task_id = ? AND item_id = ?',
      ))
      const writeTurnMetadata = (this.writeTurnMetadataStmt ??= this.db
        .prepare(`INSERT INTO conversation_turn_metadata VALUES (?, ?, ?, ?)
        ON CONFLICT(task_id, item_id) DO UPDATE SET ordinal = excluded.ordinal, value = excluded.value`))
      const removeTurnMetadata = (this.removeTurnMetadataStmt ??= this.db.prepare(
        'DELETE FROM conversation_turn_metadata WHERE task_id = ? AND item_id = ?',
      ))
      const index = (this.indexStmt ??= this.indexStatement())
      const deferredIndex = (this.deferredIndexStmt ??= this.db
        .prepare(`INSERT INTO conversation_index VALUES (?, 'message', ?, ?, NULL, NULL)
        ON CONFLICT(task_id, kind, item_id) DO UPDATE SET ordinal = excluded.ordinal
        WHERE ordinal IS NOT excluded.ordinal`))
      const pending = (this.insertPendingStmt ??= this.db.prepare(
        'INSERT OR IGNORE INTO conversation_search_pending VALUES (?, ?)',
      ))
      const clearPending = (this.clearPendingStmt ??= this.db.prepare(
        'DELETE FROM conversation_search_pending WHERE task_id = ? AND item_id = ?',
      ))
      const remove = (this.removeStmt ??= this.db.prepare(
        'DELETE FROM conversation_items WHERE task_id = ? AND kind = ? AND item_id = ?',
      ))
      const unindex = (this.unindexStmt ??= this.db.prepare(
        'DELETE FROM conversation_index WHERE task_id = ? AND kind = ? AND item_id = ?',
      ))
      let pendingWritten = false
      const persistItem = (
        taskId: string,
        kind: 'message' | 'turn',
        item: Task['messages'][number] | TaskTurn,
        position: number,
        inPlaceMessage = false,
      ) => {
        if (inPlaceMessage && kind === 'message')
          this.patchCachedMessage(taskId, item as Task['messages'][number], position)
        else this.invalidatePages(taskId)
        if (kind === 'turn') {
          const turn = item as TaskTurn
          const storedTurn = this.checkpointBlobs.externalizeTurn(taskId, turn)
          write.run(taskId, kind, item.id, position, JSON.stringify(storedTurn))
          const stats = turnStatsRow(turn)
          writeTurnStats.run(
            taskId,
            item.id,
            position,
            stats.started,
            stats.finished,
            stats.tokens,
            stats.changed,
            stats.pending,
            stats.backup,
          )
          const deferred = deferCheckpoint(turn)
          writeTurnMetadata.run(
            taskId,
            item.id,
            position,
            compressText(JSON.stringify(deferred), 512),
          )
          this.rememberDeferredTurn(taskId, item.id, deferred)
        } else {
          write.run(taskId, kind, item.id, position, JSON.stringify(item))
        }
        if (kind === 'message' && this.deferredSearch.has(taskId)) {
          deferredIndex.run(taskId, item.id, position)
          if (pending.run(taskId, item.id).changes > 0) pendingWritten = true
        } else {
          index.run(
            taskId,
            kind,
            item.id,
            position,
            kind === 'turn' && 'assistantId' in item ? item.assistantId : null,
            kind === 'message' && 'text' in item ? taskSearchText(item.text) : null,
          )
          if (kind === 'message') clearPending.run(taskId, item.id)
        }
      }
      for (const task of tasks) {
        const old = previous.get(task.id)
        if (!seed && task === old) continue
        for (const kind of ['message', 'turn'] as const) {
          const items = kind === 'message' ? task.messages : (task.turns ?? [])
          const before = kind === 'message' ? old?.messages : old?.turns
          if (!seed && items === before) continue
          if (!seed && before && items.length === before.length) {
            let changedIndex = -1
            let singleSameIdUpdate = true
            for (let i = 0; i < items.length; i++) {
              if (items[i] !== before[i]) {
                if (changedIndex !== -1 || items[i]!.id !== before[i]!.id) {
                  singleSameIdUpdate = false
                  break
                }
                changedIndex = i
              }
            }
            if (singleSameIdUpdate) {
              if (changedIndex !== -1)
                persistItem(task.id, kind, items[changedIndex]!, changedIndex, kind === 'message')
              continue
            }
          }
          const previousItems = new Map(before?.map((item, index) => [item.id, { item, index }]))
          const retained = new Set<string>()
          items.forEach((item, position) => {
            if (retained.has(item.id))
              throw new Error(
                `Duplicate ${kind} ID ${item.id} in ${task.id}. History was not changed.`,
              )
            retained.add(item.id)
            const prior = previousItems.get(item.id)
            if (seed || prior?.item !== item || prior.index !== position) {
              persistItem(task.id, kind, item, position)
            }
          })
          for (const id of previousItems.keys())
            if (!retained.has(id)) {
              this.invalidatePages(task.id)
              remove.run(task.id, kind, id)
              unindex.run(task.id, kind, id)
              if (kind === 'message') clearPending.run(task.id, id)
              else {
                removeTurnStats.run(task.id, id)
                removeTurnMetadata.run(task.id, id)
                this.checkpointBlobs.deleteTurn(task.id, id)
                this.deferredTurnCache.delete(turnCacheKey(task.id, id))
              }
            }
        }
      }
      if (previous.size > 0) {
        const retained = tasks.length === 1 ? undefined : new Set(tasks.map((task) => task.id))
        const singleId = tasks.length === 1 ? tasks[0]!.id : undefined
        for (const id of previous.keys())
          if (retained ? !retained.has(id) : id !== singleId) {
            this.invalidatePages(id)
            this.invalidateDeferredTurns(id)
            ;(this.deleteTaskItemsStmt ??= this.db.prepare(
              'DELETE FROM conversation_items WHERE task_id = ?',
            )).run(id)
            ;(this.deleteTaskIndexStmt ??= this.db.prepare(
              'DELETE FROM conversation_index WHERE task_id = ?',
            )).run(id)
            ;(this.deleteTaskPendingStmt ??= this.db.prepare(
              'DELETE FROM conversation_search_pending WHERE task_id = ?',
            )).run(id)
            ;(this.deleteTaskTurnStatsStmt ??= this.db.prepare(
              'DELETE FROM conversation_turn_stats WHERE task_id = ?',
            )).run(id)
            ;(this.deleteTaskTurnMetadataStmt ??= this.db.prepare(
              'DELETE FROM conversation_turn_metadata WHERE task_id = ?',
            )).run(id)
            this.checkpointBlobs.deleteTask(id)
          }
      }
      if (!pendingWritten) return
      // Bound live search work even for runs producing many separate assistant messages.
      const count = decode(
        mutableStruct({ count: Schema.Number }),
        (this.countPendingStmt ??= this.db.prepare(
          'SELECT COUNT(*) AS count FROM conversation_search_pending',
        )).get(),
      ).count
      if (count > liveSearchLimit) this.reconcileSearch(undefined, count - liveSearchLimit)
    } catch (error) {
      this.clearCaches()
      throw error
    }
  }
  private readRawPageTurns(taskId: string, messages: readonly Task['messages'][number][]) {
    if (!messages.length) return []
    const pageTurnsStmt = (this.pageTurnsStmt ??= this.db.prepare(
      `SELECT value FROM (
        SELECT item.value, item.ordinal FROM conversation_items AS item
        WHERE task_id = ? AND kind = 'turn' AND item_id IN (SELECT value FROM json_each(?))
        UNION
        SELECT item.value, item.ordinal FROM conversation_index AS entry
        JOIN conversation_items AS item USING (task_id, kind, item_id)
        WHERE entry.task_id = ? AND entry.kind = 'turn'
          AND entry.assistant_id IN (SELECT value FROM json_each(?))
      ) ORDER BY ordinal`,
    ))
    return this.checkpointBlobs.hydrateTurns(
      taskId,
      decode(
        valuesSchema,
        pageTurnsStmt.all(
          taskId,
          JSON.stringify(messages.flatMap((message) => (message.turnId ? [message.turnId] : []))),
          taskId,
          JSON.stringify(messages.map((message) => message.id)),
        ),
      ).map((row) => decode(turnSchema, JSON.parse(row.value))),
    )
  }
  private readDeferredPageTurns(taskId: string, messages: readonly Task['messages'][number][]) {
    if (!messages.length) return []
    const pageTurnRefsStmt = (this.pageTurnRefsStmt ??= this.db.prepare(
      `SELECT item_id, ordinal FROM (
        SELECT item_id, ordinal FROM conversation_index
        WHERE task_id = ? AND kind = 'turn' AND item_id IN (SELECT value FROM json_each(?))
        UNION
        SELECT item_id, ordinal FROM conversation_index
        WHERE task_id = ? AND kind = 'turn' AND assistant_id IN (SELECT value FROM json_each(?))
      ) ORDER BY ordinal`,
    ))
    const refs = decode(
      turnRefSchema,
      pageTurnRefsStmt.all(
        taskId,
        JSON.stringify(messages.flatMap((message) => (message.turnId ? [message.turnId] : []))),
        taskId,
        JSON.stringify(messages.map((message) => message.id)),
      ),
    )
    if (!refs.length) return []
    const missing: string[] = []
    for (const ref of refs) {
      const key = turnCacheKey(taskId, ref.item_id)
      const cached = this.deferredTurnCache.get(key)
      if (cached) {
        this.deferredTurnCache.delete(key)
        this.deferredTurnCache.set(key, cached)
      } else missing.push(ref.item_id)
    }
    if (missing.length) {
      const readMetaStmt = (this.deferredTurnValuesStmt ??= this.db.prepare(
        'SELECT item_id, value FROM conversation_turn_metadata WHERE task_id = ? AND item_id IN (SELECT value FROM json_each(?))',
      ))
      const found = new Set<string>()
      for (const row of decode(
        turnValueSchema,
        readMetaStmt.all(taskId, JSON.stringify(missing)),
      )) {
        const turn = decode(turnSchema, JSON.parse(decompressText(row.value)))
        this.rememberDeferredTurn(taskId, row.item_id, turn)
        found.add(row.item_id)
      }
      const legacy = missing.filter((id) => !found.has(id))
      if (legacy.length) {
        const readRawStmt = (this.rawTurnsByIdStmt ??= this.db.prepare(
          "SELECT item_id, ordinal, value FROM conversation_items WHERE task_id = ? AND kind = 'turn' AND item_id IN (SELECT value FROM json_each(?))",
        ))
        const backfill: { item_id: string; ordinal: number; value: string | Buffer }[] = []
        const rawRows = decode(rawTurnValueSchema, readRawStmt.all(taskId, JSON.stringify(legacy)))
        const hydrated = this.checkpointBlobs.hydrateTurns(
          taskId,
          rawRows.map((row) => decode(turnSchema, JSON.parse(row.value))),
        )
        for (let i = 0; i < rawRows.length; i++) {
          const row = rawRows[i]!
          const deferred = deferCheckpoint(hydrated[i]!)
          this.rememberDeferredTurn(taskId, row.item_id, deferred)
          if (!this.db.readonly)
            backfill.push({
              item_id: row.item_id,
              ordinal: row.ordinal,
              value: compressText(JSON.stringify(deferred), 512),
            })
        }
        if (backfill.length) {
          const writeTurnMetadata = (this.writeTurnMetadataStmt ??= this.db
            .prepare(`INSERT INTO conversation_turn_metadata VALUES (?, ?, ?, ?)
            ON CONFLICT(task_id, item_id) DO UPDATE SET ordinal = excluded.ordinal, value = excluded.value`))
          this.db.transaction(() => {
            for (const row of backfill)
              writeTurnMetadata.run(taskId, row.item_id, row.ordinal, row.value)
          })()
        }
      }
    }
    const turns: TaskTurn[] = []
    for (const ref of refs) {
      const turn = this.deferredTurnCache.get(turnCacheKey(taskId, ref.item_id))
      if (turn) turns.push(turn)
    }
    return turns
  }
  /** Reads one page from SQLite with `conversationPage` semantics. Undefined: the cursor is gone. */
  page(
    taskId: string,
    before: string | undefined,
    historyRevision: number | undefined,
    includeTurns = true,
    checkpointMetadata = false,
  ): ConversationPage | undefined {
    const cacheKey = `${taskId}\0${before ?? ''}\0${historyRevision ?? ''}\0${includeTurns ? 1 : 0}\0${checkpointMetadata ? 1 : 0}`
    const cached = this.pageCache.get(cacheKey)
    if (cached) {
      this.pageCache.delete(cacheKey)
      this.pageCache.set(cacheKey, cached)
      return cached.page
    }
    let end = Number.MAX_SAFE_INTEGER
    if (before !== undefined) {
      const ordinalStmt = (this.messageOrdinalStmt ??= this.db.prepare(
        "SELECT ordinal FROM conversation_items WHERE task_id = ? AND kind = 'message' AND item_id = ?",
      ))
      const cursor = decode(ordinalSchema, ordinalStmt.get(taskId, before))
      if (!cursor) return undefined
      end = cursor.ordinal
    }
    const pageMessagesStmt = (this.pageMessagesStmt ??= this.db.prepare(
      "SELECT value FROM conversation_items WHERE task_id = ? AND kind = 'message' AND ordinal < ? ORDER BY ordinal DESC LIMIT ?",
    ))
    const messages = decode(
      valuesSchema,
      pageMessagesStmt.all(taskId, end, conversationPageMessages + 1),
    )
      .reverse()
      .map((row) => decode(messageSchema, JSON.parse(row.value)))
    const turns = !includeTurns
      ? []
      : checkpointMetadata
        ? this.readDeferredPageTurns(taskId, messages)
        : this.readRawPageTurns(taskId, messages)
    const result = conversationWindowPage({ messages, turns, historyRevision })
    const messageBytes = new Map<string, number>()
    let totalBytes = 0
    let userMessages = 0
    for (const message of result.messages) {
      const size = encodedItemSize(message)
      messageBytes.set(message.id, size)
      totalBytes += size
      if (message.role === 'user') userMessages++
    }
    for (const turn of result.turns) totalBytes += encodedItemSize(turn)
    const byteLimited =
      result.before !== undefined &&
      result.messages.length < conversationPageMessages &&
      userMessages < 10
    this.pageCache.set(cacheKey, {
      taskId,
      beforeOrdinal: end,
      page: result,
      byteLimited,
      totalBytes,
      messageBytes,
    })
    if (this.pageCache.size > 32) {
      const oldest = this.pageCache.keys().next().value
      if (oldest !== undefined) this.pageCache.delete(oldest)
    }
    return result
  }
  /** `searchTaskMessages` over stored history. Every matching task is listed; hits are bounded. */
  search(
    orderedTaskIds: readonly string[],
    needle: string,
    limit = 50,
    before?: string,
    /** Threads that may supply hits. `taskIds` still lists every matching thread. */
    hitTaskIds?: ReadonlySet<string>,
  ): TaskSearchResult {
    const { words, phrases } = taskSearchQuery(needle)
    if ((!words.length && !phrases.length) || !orderedTaskIds.length)
      return { taskIds: [], hits: [] }
    let end = Number.MAX_SAFE_INTEGER
    if (before !== undefined) {
      if (orderedTaskIds.length !== 1) throw new Error('Choose one thread for paged search')
      const ordinalStmt = (this.messageOrdinalStmt ??= this.db.prepare(
        "SELECT ordinal FROM conversation_items WHERE task_id = ? AND kind = 'message' AND item_id = ?",
      ))
      const cursor = decode(ordinalSchema, ordinalStmt.get(orderedTaskIds[0], before))
      if (!cursor) throw new Error('The search cursor no longer exists. Search again.')
      end = cursor.ordinal
    }
    // SQLite encodes strings as UTF-8. For malformed UTF-16, replacement characters, and
    // NULs, match original JSON text in JS to preserve the protocol's exact semantics.
    if (/[\ud800-\udfff]/u.test(needle) || needle.includes('\ufffd') || needle.includes('\0'))
      return this.searchOriginalText(orderedTaskIds, needle, limit, end, hitTaskIds)
    this.boundSearchOverlay(orderedTaskIds)
    // The existing index narrows candidates. Exact phrase checks use the source text.
    const terms = [
      ...new Set([...words, ...phrases.flatMap((phrase) => taskSearchText(phrase).split(/\s+/u))]),
    ]
    const candidates = this.searchCandidates(terms)
    const candidateJson = candidates === undefined ? undefined : JSON.stringify(candidates)
    const live = this.pendingSearch(orderedTaskIds).map((row) => ({
      row: row.row,
      text: this.storedSearchText(row.value),
    }))
    // Only the bounded live overlay bypasses trigram narrowing. Exclude its stale indexed
    // text before merging, so edits can both add matches and remove old ones.
    const prefix = live.length
      ? `WITH live AS (
      SELECT json_extract(value, '$.row') AS row, json_extract(value, '$.text') AS search_text
      FROM json_each(?)
    ), entries AS (
      SELECT rowid, task_id, kind, item_id, ordinal, search_text
      FROM conversation_index WHERE rowid NOT IN (SELECT row FROM live)
        ${candidateJson === undefined ? '' : 'AND rowid IN (SELECT value FROM json_each(?))'}
      UNION ALL
      SELECT entry.rowid, entry.task_id, entry.kind, entry.item_id, entry.ordinal, live.search_text
      FROM live JOIN conversation_index AS entry ON entry.rowid = live.row
    ) `
      : ''
    const source = live.length ? 'entries' : 'conversation_index'
    const parameters = [
      ...(live.length ? [JSON.stringify(live)] : []),
      ...(candidateJson === undefined ? [] : [candidateJson]),
    ]
    const narrowed =
      candidateJson === undefined || live.length
        ? ''
        : 'entry.rowid IN (SELECT value FROM json_each(?)) AND'
    const matches = `NOT EXISTS (SELECT 1 FROM json_each(?) AS term
      WHERE coalesce(instr(entry.search_text, term.value), 0) = 0)
      ${phrases.length ? "AND NOT EXISTS (SELECT 1 FROM json_each(?) AS phrase WHERE dovo_search_phrase(item.value -> '$.text', phrase.value) = 0)" : ''}`
    const query = [JSON.stringify(terms), ...(phrases.length ? [JSON.stringify(phrases)] : [])]
    if (orderedTaskIds.length === 1) {
      const taskId = orderedTaskIds[0]
      const hitLimit = hitTaskIds && !hitTaskIds.has(taskId) ? 0 : Math.max(0, limit)
      const rows = decode(
        valuesSchema,
        this.db
          .prepare(`${prefix}SELECT item.value FROM ${source} AS entry
        JOIN conversation_items AS item USING (task_id, kind, item_id)
        WHERE ${narrowed}
          entry.task_id = ? AND entry.kind = 'message' AND ${matches} AND entry.ordinal < ?
        ORDER BY entry.ordinal DESC LIMIT ?`)
          .all(...parameters, taskId, ...query, end, Math.max(1, hitLimit)),
      )
      const hits = rows.flatMap((row) => {
        const hit = taskSearchHit(taskId, decode(messageSchema, JSON.parse(row.value)), needle)
        return hit ? [hit] : []
      })
      return { taskIds: hits.length ? [taskId] : [], hits: hits.slice(0, hitLimit) }
    }
    // Narrow by task before scanning common terms. Keep the global trigram index for rare
    // terms, but never scan unrelated histories when the caller already supplied a scope.
    const scope = JSON.stringify(orderedTaskIds)
    const matching = new Set(
      decode(
        mutableArray(mutableStruct({ task_id: Schema.String })),
        this.db
          .prepare(`${prefix}SELECT DISTINCT task_id FROM ${source} AS entry
            ${phrases.length ? 'JOIN conversation_items AS item USING (task_id, kind, item_id)' : ''}
            WHERE ${narrowed} entry.task_id IN (SELECT value FROM json_each(?))
              AND entry.kind = 'message' AND ${matches}`)
          .all(...parameters, scope, ...query),
      ).map((row) => row.task_id),
    )
    const read = this.db.prepare(`${prefix}SELECT item.value FROM ${source} AS entry
      JOIN conversation_items AS item USING (task_id, kind, item_id)
      WHERE ${narrowed}
        entry.task_id = ? AND entry.kind = 'message' AND ${matches}
      ORDER BY entry.ordinal DESC LIMIT ?`)
    const result: TaskSearchResult = { taskIds: [], hits: [] }
    for (const taskId of orderedTaskIds) {
      if (!matching.has(taskId)) continue
      result.taskIds.push(taskId)
      if (result.hits.length >= limit || (hitTaskIds && !hitTaskIds.has(taskId))) continue
      for (const row of decode(
        valuesSchema,
        read.all(...parameters, taskId, ...query, limit - result.hits.length),
      )) {
        const hit = taskSearchHit(taskId, decode(messageSchema, JSON.parse(row.value)), needle)
        if (hit) result.hits.push(hit)
      }
    }
    return result
  }
  /** Trigrams narrow rare substring searches. Common and short terms use a direct scan,
   * avoiding huge candidate lists while still returning every matching task ID. */
  private searchCandidates(terms: readonly string[]): number[] | undefined {
    const grams = new Set<string>()
    for (const term of terms) {
      const characters = Array.from(term)
      for (let index = 0; index + 2 < characters.length && grams.size < 8; index++)
        grams.add(characters.slice(index, index + 3).join(''))
      if (grams.size >= 8) break
    }
    if (!grams.size) return undefined
    const query = [...grams].map((gram) => `"${gram.replace(/"/g, '""')}"`).join(' AND ')
    const searchCandidatesStmt = (this.searchCandidatesStmt ??= this.db.prepare(
      'SELECT rowid FROM conversation_search WHERE conversation_search MATCH ? LIMIT ?',
    ))
    const candidates = decode(
      mutableArray(mutableStruct({ rowid: Schema.Number })),
      searchCandidatesStmt.all(query, candidateLimit + 1),
    )
    return candidates.length > candidateLimit ? undefined : candidates.map((row) => row.rowid)
  }
  private searchOriginalText(
    orderedTaskIds: readonly string[],
    needle: string,
    limit: number,
    end: number,
    hitTaskIds?: ReadonlySet<string>,
  ) {
    const result: TaskSearchResult = { taskIds: [], hits: [] }
    const read = this.db.prepare(
      "SELECT value FROM conversation_items WHERE task_id = ? AND kind = 'message' AND ordinal < ? ORDER BY ordinal DESC",
    )
    for (const taskId of orderedTaskIds) {
      let matched = false
      for (const row of read.iterate(taskId, end)) {
        const stored = decode(mutableStruct({ value: Schema.String }), row)
        const hit = taskSearchHit(taskId, decode(messageSchema, JSON.parse(stored.value)), needle)
        if (!hit) continue
        matched = true
        if (result.hits.length >= limit || (hitTaskIds && !hitTaskIds.has(taskId))) break
        result.hits.push(hit)
      }
      if (matched) result.taskIds.push(taskId)
    }
    return result
  }
}
