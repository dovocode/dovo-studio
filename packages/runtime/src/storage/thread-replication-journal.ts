import type Database from 'better-sqlite3'
import { hostname } from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import { Schema } from 'effect'
import { compareVersions, nextRevision, type StateStorage } from '@dovo/durable-connections'
import {
  decode,
  mutableStruct,
  mutableArray,
  threadRecordSchema,
  messageSchema,
  threadRecordKey,
  threadReplicationChannel,
  validateThreadVersion,
  recoverThreadParentVersion,
  replicatedThreadList,
  replicatedThread,
  ThreadHistoryChangedError,
  taskSearchNeedle,
  taskSearchQuery,
  taskSearchText,
  taskSearchHit,
  taskSearchOrder,
  type TaskSearchResult,
  type ThreadRecord,
  type ThreadVersion,
  type Task,
  type TaskSummary,
  type WorkspaceSummary,
} from '@dovo/protocol'
import type { WorkspaceChange, WorkspaceStore } from './workspace.js'
import { compressText, decompressText, storedTextSchema } from './compression.js'
import { replicationIdentity } from './replication-identity.js'
import { getTelemetryDatabase } from './telemetry-db.js'

const STATE_LOG_REF_PREFIX = '@v:'
const REPLICATION_COMPRESS_THRESHOLD = 256

const versionSchema = mutableStruct({
  key: Schema.String,
  updatedAt: Schema.Int,
  changeId: Schema.String,
  deleted: Schema.Literal(false),
  value: threadRecordSchema,
})
const HOST_NAME = hostname().slice(0, 200)
const valueRowSchema = mutableStruct({ value: storedTextSchema })
const valueRowsSchema = mutableArray(valueRowSchema)
const rowSchema = Schema.UndefinedOr(valueRowSchema)
const textRowSchema = Schema.UndefinedOr(mutableStruct({ value: Schema.String }))
const rowsSchema = mutableArray(mutableStruct({ sequence: Schema.Int, value: storedTextSchema }))
const snapshotSchema = mutableStruct({
  protocol: Schema.Literal(1),
  channel: Schema.Literal(threadReplicationChannel),
  replicaId: Schema.String,
  journal: mutableArray(mutableStruct({ sequence: Schema.Int, version: versionSchema })),
  checkpoints: Schema.Record(Schema.String, Schema.Int),
  sources: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})

function tableColumns(db: Database.Database, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  return new Set(rows.map((row) => row.name))
}

function registerColumnsOf(version: ThreadVersion) {
  if (version.deleted || !version.value) {
    return {
      ownerRuntimeId: '',
      threadId: '',
      kind: '',
      position: null as number | null,
      messageId: null as string | null,
      hasMessage: 0,
    }
  }
  const v = version.value
  return {
    ownerRuntimeId: v.ownerRuntimeId,
    threadId: v.threadId,
    kind: v.kind,
    position: v.kind === 'message' ? v.position : null,
    messageId: v.kind === 'message' ? v.messageId : null,
    hasMessage: v.kind === 'message' && v.message != null ? 1 : 0,
  }
}

function decodeStoredJson(raw: string | Buffer): unknown {
  return JSON.parse(decompressText(raw))
}

/** Domain changes enter this archive in the workspace transaction. The generic replica imports
 * this immutable outbox after commit; it can never miss edits accepted before a restart. */
export class ThreadReplicationJournal {
  readonly generation?: string
  readonly replicaId: string
  private readonly searchDb: Database.Database
  private summaries?: { revision: number; tasks: Task[] }
  private disabled = false
  private initializationFailed = false
  private cachedStmts?: {
    getRegister: Database.Statement<[string]>
    getVersion: Database.Statement<[string]>
    insertVersion: Database.Statement<[string, string | Buffer, number, string]>
    upsertRegister: Database.Statement<
      [string, string | Buffer, string, string, string, number | null, string | null, number]
    >
    upsertSearch: Database.Statement<[string, string]>
    deleteSearch: Database.Statement<[string]>
    latestClock: Database.Statement<[]>
    maxVersionSequence: Database.Statement<[]>
    metadataRevision: Database.Statement<[]>
    allMetadataRegisters: Database.Statement<[]>
    threadMetadataRegisters: Database.Statement<[string, string]>
  }
  private stmtConversationMessages?: Database.Statement<[string]>
  private stmts() {
    return (this.cachedStmts ??= {
      getRegister: this.db.prepare('SELECT value FROM thread_registers WHERE key=?'),
      getVersion: this.db.prepare('SELECT value FROM thread_versions WHERE identity=?'),
      insertVersion: this.db.prepare(
        'INSERT OR IGNORE INTO thread_versions(identity,value,updated_at,kind) VALUES (?,?,?,?)',
      ),
      upsertRegister: this.db.prepare(
        `INSERT INTO thread_registers(key,value,owner_runtime_id,thread_id,kind,position,message_id,has_message)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(key) DO UPDATE SET
           value=excluded.value,
           owner_runtime_id=excluded.owner_runtime_id,
           thread_id=excluded.thread_id,
           kind=excluded.kind,
           position=excluded.position,
           message_id=excluded.message_id,
           has_message=excluded.has_message`,
      ),
      upsertSearch: this.searchDb.prepare(
        'INSERT INTO thread_search VALUES (?,?) ON CONFLICT(key) DO UPDATE SET search_text=excluded.search_text',
      ),
      deleteSearch: this.searchDb.prepare('DELETE FROM thread_search WHERE key=?'),
      latestClock: this.db.prepare('SELECT MAX(updated_at) FROM thread_versions').pluck(),
      maxVersionSequence: this.db
        .prepare('SELECT COALESCE(MAX(sequence),0) FROM thread_versions')
        .pluck(),
      metadataRevision: this.db
        .prepare("SELECT COALESCE(MAX(sequence),0) FROM thread_versions WHERE kind!='message'")
        .pluck(),
      allMetadataRegisters: this.db.prepare(
        "SELECT value FROM thread_registers WHERE kind!='message'",
      ),
      threadMetadataRegisters: this.db.prepare(
        "SELECT value FROM thread_registers WHERE owner_runtime_id=? AND thread_id=? AND kind!='message'",
      ),
    })
  }
  disable() {
    this.disabled = true
  }
  constructor(
    private db: Database.Database,
    readonly runtimeId: string,
    searchDb: Database.Database = getTelemetryDatabase(db),
  ) {
    this.replicaId = runtimeId
    this.searchDb = searchDb
    try {
      const identity = replicationIdentity(db, runtimeId)
      this.generation = identity.generation
      this.replicaId = identity.source
      db.exec(`CREATE TABLE IF NOT EXISTS thread_versions (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, identity TEXT NOT NULL UNIQUE, value TEXT NOT NULL,
      updated_at INTEGER, kind TEXT);
      CREATE TABLE IF NOT EXISTS thread_registers (
        key TEXT PRIMARY KEY, value TEXT NOT NULL,
        owner_runtime_id TEXT, thread_id TEXT, kind TEXT, position INTEGER, message_id TEXT,
        has_message INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS thread_state_log (sequence INTEGER PRIMARY KEY, value TEXT NOT NULL);
      DROP INDEX IF EXISTS thread_state_sequences;
      DROP INDEX IF EXISTS thread_versions_clock;
      DROP INDEX IF EXISTS thread_versions_metadata_revision;
      DROP INDEX IF EXISTS thread_registers_thread;
      DROP INDEX IF EXISTS thread_registers_history;
      DROP INDEX IF EXISTS thread_registers_metadata;`)

      const versionCols = tableColumns(db, 'thread_versions')
      if (!versionCols.has('updated_at'))
        db.exec('ALTER TABLE thread_versions ADD COLUMN updated_at INTEGER')
      if (!versionCols.has('kind')) db.exec('ALTER TABLE thread_versions ADD COLUMN kind TEXT')

      const registerCols = tableColumns(db, 'thread_registers')
      if (!registerCols.has('owner_runtime_id'))
        db.exec('ALTER TABLE thread_registers ADD COLUMN owner_runtime_id TEXT')
      if (!registerCols.has('thread_id'))
        db.exec('ALTER TABLE thread_registers ADD COLUMN thread_id TEXT')
      if (!registerCols.has('kind')) db.exec('ALTER TABLE thread_registers ADD COLUMN kind TEXT')
      if (!registerCols.has('position'))
        db.exec('ALTER TABLE thread_registers ADD COLUMN position INTEGER')
      if (!registerCols.has('message_id'))
        db.exec('ALTER TABLE thread_registers ADD COLUMN message_id TEXT')
      if (!registerCols.has('has_message'))
        db.exec('ALTER TABLE thread_registers ADD COLUMN has_message INTEGER NOT NULL DEFAULT 0')

      this.backfillIndexedColumns()

      db.exec(`
      CREATE INDEX IF NOT EXISTS thread_versions_updated_at ON thread_versions(updated_at);
      CREATE INDEX IF NOT EXISTS thread_versions_metadata_seq ON thread_versions(sequence)
        WHERE kind != 'message';
      CREATE INDEX IF NOT EXISTS thread_registers_owner_thread_kind
        ON thread_registers(owner_runtime_id, thread_id, kind);
      CREATE INDEX IF NOT EXISTS thread_registers_history_v2
        ON thread_registers(owner_runtime_id, thread_id, kind, position, message_id);
      CREATE INDEX IF NOT EXISTS thread_registers_metadata_v2
        ON thread_registers(owner_runtime_id, thread_id)
        WHERE kind != 'message';`)

      searchDb.exec(
        'CREATE TABLE IF NOT EXISTS thread_search (key TEXT PRIMARY KEY, search_text TEXT NOT NULL)',
      )
      if (!searchDb.prepare("SELECT 1 FROM documents WHERE id='thread-search:v1'").get()) {
        searchDb.transaction(() => {
          searchDb.prepare('DELETE FROM thread_search').run()
          for (const version of this.rows(
            "SELECT value FROM thread_registers WHERE kind='message'",
          ))
            this.indexMessage(version)
          searchDb
            .prepare("INSERT OR REPLACE INTO documents VALUES ('thread-search:v1','true')")
            .run()
        })()
      }
    } catch {
      // Index creation can encounter unreadable legacy records before start() runs.
      // Keep their tables intact and let the channel report its startup failure.
      this.initializationFailed = true
      this.disabled = true
    }
  }
  private backfillIndexedColumns() {
    if (this.db.readonly) return
    if (
      this.db
        .prepare('SELECT 1 FROM thread_versions WHERE updated_at IS NULL OR kind IS NULL LIMIT 1')
        .get()
    ) {
      const select = this.db.prepare(
        'SELECT sequence, value FROM thread_versions WHERE sequence > ? AND (updated_at IS NULL OR kind IS NULL) ORDER BY sequence ASC LIMIT 1000',
      )
      const update = this.db.prepare(
        'UPDATE thread_versions SET updated_at=?, kind=? WHERE sequence=?',
      )
      let after = 0
      for (;;) {
        const batch = select.all(after) as Array<{ sequence: number; value: string | Buffer }>
        if (!batch.length) break
        this.db.transaction(() => {
          for (const row of batch) {
            after = row.sequence
            const parsed = decodeStoredJson(row.value) as {
              updatedAt?: unknown
              value?: { kind?: unknown }
            }
            const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0
            const kind = typeof parsed.value?.kind === 'string' ? parsed.value.kind : ''
            update.run(updatedAt, kind, row.sequence)
          }
        })()
        if (batch.length < 1000) break
      }
    }
    if (
      this.db
        .prepare(
          'SELECT 1 FROM thread_registers WHERE owner_runtime_id IS NULL OR kind IS NULL LIMIT 1',
        )
        .get()
    ) {
      const select = this.db.prepare(
        'SELECT rowid AS row, key, value FROM thread_registers WHERE rowid > ? AND (owner_runtime_id IS NULL OR kind IS NULL) ORDER BY rowid ASC LIMIT 1000',
      )
      const update = this.db.prepare(
        `UPDATE thread_registers
         SET owner_runtime_id=?, thread_id=?, kind=?, position=?, message_id=?, has_message=?
         WHERE key=?`,
      )
      let after = 0
      for (;;) {
        const batch = select.all(after) as Array<{
          row: number
          key: string
          value: string | Buffer
        }>
        if (!batch.length) break
        this.db.transaction(() => {
          for (const row of batch) {
            after = row.row
            const parsed = decodeStoredJson(row.value) as {
              value?: {
                ownerRuntimeId?: unknown
                threadId?: unknown
                kind?: unknown
                position?: unknown
                messageId?: unknown
                message?: unknown
              }
            }
            const val = parsed.value
            update.run(
              typeof val?.ownerRuntimeId === 'string' ? val.ownerRuntimeId : '',
              typeof val?.threadId === 'string' ? val.threadId : '',
              typeof val?.kind === 'string' ? val.kind : '',
              typeof val?.position === 'number' ? val.position : null,
              typeof val?.messageId === 'string' ? val.messageId : null,
              val?.kind === 'message' && val.message != null ? 1 : 0,
              row.key,
            )
          }
        })()
        if (batch.length < 1000) break
      }
    }
  }
  private identity(version: ThreadVersion) {
    return JSON.stringify([version.key, version.updatedAt, version.changeId])
  }
  private rows(query: string, ...params: string[]): ThreadVersion[] {
    return decode(valueRowsSchema, this.db.prepare(query).all(...params)).map((row) =>
      decode(versionSchema, decodeStoredJson(row.value)),
    )
  }
  private decodeVersionRows(rawRows: unknown[]): ThreadVersion[] {
    return decode(valueRowsSchema, rawRows).map((row) =>
      decode(versionSchema, decodeStoredJson(row.value)),
    )
  }
  current(): ThreadVersion[] {
    return this.rows('SELECT value FROM thread_registers ORDER BY key')
  }
  thread(owner: string, id: string) {
    return this.rows(
      'SELECT value FROM thread_registers WHERE owner_runtime_id=? AND thread_id=? ORDER BY key',
      owner,
      id,
    )
  }
  private get(key: string) {
    const row = decode(rowSchema, this.stmts().getRegister.get(key))
    return row ? decode(versionSchema, decodeStoredJson(row.value)) : undefined
  }
  private indexMessage(version: ThreadVersion) {
    if (version.deleted || version.value.kind !== 'message') return
    if (version.value.message)
      this.stmts().upsertSearch.run(version.key, taskSearchText(version.value.message.text))
    else this.stmts().deleteSearch.run(version.key)
  }
  private merge(version: ThreadVersion, knownPrevious?: { value: ThreadVersion | undefined }) {
    validateThreadVersion(version)
    const encoded = JSON.stringify(version)
    const id = this.identity(version)
    const stmts = this.stmts()
    const existing = decode(rowSchema, stmts.getVersion.get(id))
    if (existing) {
      const existingJson = decompressText(existing.value)
      if (
        existingJson !== encoded &&
        !isDeepStrictEqual(JSON.parse(existingJson), JSON.parse(encoded))
      )
        throw new Error('A replicated thread revision was reused')
    }
    const stored = compressText(encoded, REPLICATION_COMPRESS_THRESHOLD)
    const kind = version.deleted || !version.value ? '' : version.value.kind
    stmts.insertVersion.run(id, stored, version.updatedAt, kind)
    const previous = knownPrevious ? knownPrevious.value : this.get(version.key)
    if (!previous || compareVersions(version, previous) > 0) {
      this.indexMessage(version)
      const cols = registerColumnsOf(version)
      stmts.upsertRegister.run(
        version.key,
        stored,
        cols.ownerRuntimeId,
        cols.threadId,
        cols.kind,
        cols.position,
        cols.messageId,
        cols.hasMessage,
      )
    }
  }
  record(value: ThreadRecord) {
    const normalized = decode(threadRecordSchema, value)
    const key = threadRecordKey(normalized)
    const previous = this.get(key)
    if (
      previous &&
      !previous.deleted &&
      JSON.stringify(previous.value) === JSON.stringify(normalized)
    )
      return
    const latest = this.stmts().latestClock.get()
    const updatedAt = nextRevision(
      previous ? [previous] : [],
      Math.max(Date.now(), typeof latest === 'number' ? latest + 1 : 0),
    )
    this.merge(
      {
        key,
        updatedAt,
        changeId: `${this.replicaId}:${updatedAt}`,
        deleted: false,
        value: normalized,
      },
      { value: previous },
    )
  }
  private descriptorRevision(threadId: string) {
    const entry = this.get(JSON.stringify([this.runtimeId, threadId, 'thread']))
    return entry && !entry.deleted && entry.value.kind === 'thread'
      ? entry.value.historyRevision
      : 0
  }
  private descriptorParent(task: TaskSummary | Task) {
    return task.delegation
      ? { runtimeId: this.runtimeId, threadId: task.delegation.parentTaskId }
      : task.spawnParent
        ? {
            runtimeId: task.spawnParent.runtimeId,
            threadId: task.spawnParent.threadId,
          }
        : undefined
  }
  private descriptorProjectName(task: TaskSummary | Task, workspace: WorkspaceSummary) {
    return (
      workspace.repositories.find((repo) => repo.id === task.repositoryId)?.name ?? 'General'
    ).slice(0, 400)
  }
  private sameDescriptorInputs(
    previous: TaskSummary | Task,
    before: WorkspaceSummary,
    task: TaskSummary | Task,
    after: WorkspaceSummary,
  ) {
    if (
      previous.createdAt !== task.createdAt ||
      previous.status !== task.status ||
      (previous.archived ?? false) !== (task.archived ?? false) ||
      (previous.archivedAt || undefined) !== (task.archivedAt || undefined) ||
      (previous.historyRevision ?? 0) !== (task.historyRevision ?? 0)
    )
      return false
    if (
      (previous.repositoryId !== task.repositoryId || before.repositories !== after.repositories) &&
      this.descriptorProjectName(previous, before) !== this.descriptorProjectName(task, after)
    )
      return false
    const prevParent = this.descriptorParent(previous)
    const nextParent = this.descriptorParent(task)
    return (
      prevParent?.runtimeId === nextParent?.runtimeId &&
      prevParent?.threadId === nextParent?.threadId
    )
  }
  private descriptor(
    task: TaskSummary | Task,
    workspace: WorkspaceSummary,
    removed: boolean,
    existingRevision?: number,
  ): ThreadRecord {
    const parent = this.descriptorParent(task)
    return {
      ownerRuntimeId: this.runtimeId,
      threadId: task.id,
      kind: 'thread',
      ownerName: HOST_NAME,
      projectName: this.descriptorProjectName(task, workspace),
      createdAt: task.createdAt,
      status: task.status,
      archived: task.archived ?? false,
      ...(task.archivedAt ? { archivedAt: task.archivedAt } : {}),
      historyRevision: Math.max(
        task.historyRevision ?? 0,
        existingRevision ?? this.descriptorRevision(task.id),
      ),
      removed,
      ...(parent ? { parent } : {}),
    }
  }
  private metadata(task: TaskSummary | Task, previous?: TaskSummary | Task) {
    const identity = { ownerRuntimeId: this.runtimeId, threadId: task.id }
    if (!previous || previous.title !== task.title)
      this.record({ ...identity, kind: 'title', value: task.title.slice(0, 2000) })
    if (!previous || previous.pinned !== task.pinned)
      this.record({ ...identity, kind: 'pinned', value: task.pinned ?? false })
    if (!previous || previous.snoozedUntil !== task.snoozedUntil)
      this.record({ ...identity, kind: 'snoozedUntil', value: task.snoozedUntil ?? null })
  }
  private history(task: Task, previous?: Task) {
    const identity = { ownerRuntimeId: this.runtimeId, threadId: task.id }
    let reset = false
    const recordMessage = (value: Extract<ThreadRecord, { kind: 'message' }>) => {
      const existing = this.get(threadRecordKey(value))
      if (
        existing &&
        !existing.deleted &&
        existing.value.kind === 'message' &&
        existing.value.message &&
        JSON.stringify(existing.value) !== JSON.stringify(value)
      )
        reset = true
      this.record(value)
    }
    const retained = new Set(task.messages.map((message) => message.id))
    const old = new Map(
      previous?.messages.map((message, position) => [message.id, { message, position }]),
    )
    task.messages.forEach((message, position) => {
      // Streaming stays on the existing live stream. Archive a completed message once, rather
      // than retaining a complete copy for every token. User input is durable immediately.
      const running =
        message.turnId &&
        task.turns?.some((turn) => turn.id === message.turnId && turn.status === 'running')
      if (
        message.role === 'assistant' &&
        task.status === 'running' &&
        (running || position === task.messages.length - 1)
      )
        return
      const prior = old.get(message.id)
      if (
        prior?.message === message &&
        prior.position === position &&
        !(
          message.role === 'assistant' &&
          previous?.status === 'running' &&
          (task.status !== 'running' || prior.position === previous.messages.length - 1)
        )
      )
        return
      recordMessage({
        ...identity,
        kind: 'message',
        messageId: message.id,
        position,
        message: {
          id: message.id,
          role: message.role,
          text:
            message.text.length <= 1024 * 1024
              ? message.text
              : message.text.slice(0, 1024 * 1024) +
                '\n[Shared copy shortened; the full message is on the owning runtime.]',
          ...(message.createdAt ? { createdAt: message.createdAt } : {}),
        },
      })
    })
    previous?.messages.forEach((message, position) => {
      if (!retained.has(message.id))
        recordMessage({
          ...identity,
          kind: 'message',
          messageId: message.id,
          position,
          message: null,
        })
    })
    if (reset) {
      const descriptor = this.get(JSON.stringify([this.runtimeId, task.id, 'thread']))
      if (descriptor && !descriptor.deleted && descriptor.value.kind === 'thread')
        this.record({ ...descriptor.value, historyRevision: descriptor.value.historyRevision + 1 })
    }
  }
  /** Publish a removed descriptor and withdraw shared message copies of a Bot that an
   * earlier build replicated. Peers then drop the copy. Nothing on the owner is deleted. */
  private retireBot(task: TaskSummary | Task, workspace: WorkspaceSummary) {
    const descriptor = this.get(JSON.stringify([this.runtimeId, task.id, 'thread']))
    if (!descriptor || descriptor.deleted || descriptor.value.kind !== 'thread') return
    if (!descriptor.value.removed) this.record(this.descriptor(task, workspace, true))
    for (const version of this.thread(this.runtimeId, task.id))
      if (!version.deleted && version.value.kind === 'message' && version.value.message)
        this.record({ ...version.value, message: null })
  }
  capture(change: WorkspaceChange) {
    if (this.disabled) return
    const before = new Map(change.before.tasks.map((task) => [task.id, task]))
    for (const task of change.after.tasks) {
      if (task.example || task.replica) continue
      // A Bot stays on its home runtime: it is never shared, and an earlier copy is retired.
      const previous = before.get(task.id)
      if (task.bot) {
        // Only the change that makes a shared thread a Bot can leave a copy to retire. Startup
        // seeding retires copies from earlier builds; other Bot updates touch nothing here.
        if (previous && !previous.bot) this.retireBot(task, change.after)
        continue
      }
      if (previous === task && change.before.repositories === change.after.repositories) continue
      if (!previous) {
        this.record(this.descriptor(task, change.after, false))
      } else if (!this.sameDescriptorInputs(previous, change.before, task, change.after)) {
        const existingRevision = this.descriptorRevision(task.id)
        const nextDescriptor = this.descriptor(task, change.after, false, existingRevision)
        if (
          JSON.stringify(this.descriptor(previous, change.before, false, existingRevision)) !==
          JSON.stringify(nextDescriptor)
        ) {
          this.record(nextDescriptor)
        }
      }
      this.metadata(task, previous)
      const history = change.histories.get(task.id)
      if (history) this.history(history.after, history.before)
      else if (previous?.status === 'running' && task.status !== 'running') {
        // A completion may update metadata only. History is already committed in this same
        // transaction; read it once at finalization, never on a token or ordinary title edit.
        const stmt = (this.stmtConversationMessages ??= this.db.prepare(
          "SELECT value FROM conversation_items WHERE task_id=? AND kind='message' ORDER BY ordinal",
        ))
        const messages = decode(valueRowsSchema, stmt.all(task.id)).map((row) =>
          decode(messageSchema, decodeStoredJson(row.value)),
        )
        this.history({ ...task, messages })
      }
    }
    const retained = new Set(change.after.tasks.map((task) => task.id))
    for (const task of change.before.tasks)
      if (!task.example && !task.replica && !retained.has(task.id))
        if (task.bot) this.retireBot(task, change.before)
        else this.record(this.descriptor(task, change.before, true))
  }
  seed(store: WorkspaceStore) {
    if (this.initializationFailed)
      throw new Error('Thread replication storage could not initialize')
    // Development builds shared Bots before Bots stayed on their home runtime. Retire those
    // copies once; the owner keeps the Bot, its history and settings.
    if (!this.db.prepare("SELECT 1 FROM documents WHERE id='thread-replication-bots:v1'").get())
      store.transaction(() => {
        const workspace = store.get()
        for (const task of workspace.tasks) if (task.bot) this.retireBot(task, workspace)
        this.db
          .prepare("INSERT OR IGNORE INTO documents VALUES ('thread-replication-bots:v1','true')")
          .run()
      })
    const seeded = !!this.db
      .prepare("SELECT 1 FROM documents WHERE id='thread-replication-seeded:v1'")
      .get()
    if (
      seeded &&
      this.db.prepare("SELECT 1 FROM documents WHERE id='thread-replication-parents:v1'").get()
    )
      return
    store.transaction(() => {
      const workspace = store.get()
      for (const task of workspace.tasks) {
        if (task.example || task.replica) continue
        if (task.bot) {
          this.retireBot(task, workspace)
          continue
        }
        this.record(this.descriptor(task, workspace, false))
        if (!seeded) {
          this.metadata(task)
          this.history(store.task(task.id))
        }
      }
      this.db
        .prepare("INSERT OR IGNORE INTO documents VALUES ('thread-replication-seeded:v1','true')")
        .run()
      this.db
        .prepare("INSERT OR IGNORE INTO documents VALUES ('thread-replication-parents:v1','true')")
        .run()
    })
  }
  versions(after: number) {
    return decode(
      rowsSchema,
      this.db
        .prepare('SELECT sequence,value FROM thread_versions WHERE sequence>? ORDER BY sequence')
        .all(after),
    ).map((row) => ({
      sequence: row.sequence,
      version: decode(versionSchema, decodeStoredJson(row.value)),
    }))
  }
  version() {
    const value = this.stmts().maxVersionSequence.get()
    if (typeof value !== 'number') throw new Error('Invalid thread journal revision')
    return value
  }
  has(version: ThreadVersion) {
    const row = decode(rowSchema, this.stmts().getVersion.get(this.identity(version)))
    if (!row) return false
    const previous = decode(versionSchema, decodeStoredJson(row.value))
    return isDeepStrictEqual(previous, version) || !!recoverThreadParentVersion(previous, version)
  }
  storage(store: WorkspaceStore): StateStorage {
    const append: NonNullable<StateStorage['append']> = (
      after,
      rawChanges,
      checkpoints,
      sources,
      repairs = [],
    ) => {
      const changes = decode(snapshotSchema.fields.journal, rawChanges)
      store.transaction(() => {
        const count = this.db.prepare('SELECT COUNT(*) FROM thread_state_log').pluck().get()
        if (count !== after) throw new Error('Thread journal history changed')
        if (changes.some((change, index) => change.sequence !== after + index + 1))
          throw new Error('Invalid thread journal sequence')
        const changed = new Map<string, ThreadVersion>()
        for (const repair of repairs) {
          const previous = decode(versionSchema, repair.previous)
          const version = decode(versionSchema, repair.version)
          if (!isDeepStrictEqual(recoverThreadParentVersion(previous, version), version))
            throw new Error('Invalid thread parent recovery')
          const identity = this.identity(version)
          const stored = decode(
            rowSchema,
            this.db.prepare('SELECT value FROM thread_versions WHERE identity=?').get(identity),
          )
          if (!stored || !isDeepStrictEqual(decodeStoredJson(stored.value), previous))
            throw new Error('Thread recovery history changed')
          const encoded = JSON.stringify(version)
          const compressed = compressText(encoded, REPLICATION_COMPRESS_THRESHOLD)
          this.db
            .prepare('UPDATE thread_versions SET value=?, updated_at=?, kind=? WHERE identity=?')
            .run(compressed, version.updatedAt, version.value.kind, identity)
          this.db
            .prepare(
              `UPDATE thread_state_log SET value=?
               WHERE typeof(value) = 'text' AND substr(value, 1, 3) != '${STATE_LOG_REF_PREFIX}'
                 AND json_valid(value)
                 AND json_extract(value,'$.key')=? AND json_extract(value,'$.updatedAt')=? AND json_extract(value,'$.changeId')=?`,
            )
            .run(STATE_LOG_REF_PREFIX + identity, version.key, version.updatedAt, version.changeId)
          const current = this.get(version.key)
          if (current && this.identity(current) === identity) {
            const cols = registerColumnsOf(version)
            this.db
              .prepare(
                `UPDATE thread_registers
                 SET value=?, owner_runtime_id=?, thread_id=?, kind=?, position=?, message_id=?, has_message=?
                 WHERE key=?`,
              )
              .run(
                compressed,
                cols.ownerRuntimeId,
                cols.threadId,
                cols.kind,
                cols.position,
                cols.messageId,
                cols.hasMessage,
                version.key,
              )
          }
          this.summaries = undefined
        }
        const insert = this.db.prepare('INSERT INTO thread_state_log VALUES (?,?)')
        for (const change of changes) {
          const previous = this.get(change.version.key)
          if (!previous || compareVersions(change.version, previous) > 0)
            changed.set(change.version.key, change.version)
          this.merge(change.version, { value: previous })
          insert.run(change.sequence, STATE_LOG_REF_PREFIX + this.identity(change.version))
        }
        this.db
          .prepare(
            "INSERT INTO documents VALUES ('thread-state-checkpoints:v1',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
          )
          .run(JSON.stringify(checkpoints))
        this.db
          .prepare(
            "INSERT INTO documents VALUES ('thread-state-sources:v1',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
          )
          .run(JSON.stringify(sources ?? {}))
        const local = new Map(store.get().tasks.map((task) => [task.id, task]))
        // Locally captured records are already authoritative. Apply only newly winning
        // edits, never normalize the owner back from its bounded shared projection.
        for (const version of changed.values()) {
          if (version.deleted || version.value.ownerRuntimeId !== this.runtimeId) continue
          const value = version.value,
            task = local.get(value.threadId)
          // A Bot is not shared; a stale peer edit can never rename or pin it.
          if (!task || task.replica || task.bot) continue
          if (value.kind === 'title' && task.title !== value.value)
            local.set(task.id, { ...task, title: value.value })
          if (value.kind === 'pinned' && (task.pinned ?? false) !== value.value)
            local.set(task.id, { ...task, pinned: value.value })
          if (value.kind === 'snoozedUntil' && (task.snoozedUntil ?? null) !== value.value)
            local.set(task.id, { ...task, snoozedUntil: value.value })
        }
        if (store.get().tasks.some((task) => local.get(task.id) !== task))
          store.update((workspace) => ({
            ...workspace,
            tasks: workspace.tasks.map((task) => local.get(task.id) ?? task),
          }))
      })
    }
    const read = (after: number) => {
      const count = this.db.prepare('SELECT COUNT(*) FROM thread_state_log').pluck().get()
      if (typeof count !== 'number' || count < after)
        throw new Error('Thread journal history changed')
      const checkpoints = decode(
        textRowSchema,
        this.db.prepare("SELECT value FROM documents WHERE id='thread-state-checkpoints:v1'").get(),
      )
      const rows = decode(
        rowsSchema,
        this.db
          .prepare(
            `SELECT
               s.sequence,
               CASE
                 WHEN typeof(s.value) = 'text' AND substr(s.value, 1, 3) = '${STATE_LOG_REF_PREFIX}'
                   THEN v.value
                 ELSE s.value
               END AS value
             FROM thread_state_log AS s
             LEFT JOIN thread_versions AS v
               ON typeof(s.value) = 'text'
              AND substr(s.value, 1, 3) = '${STATE_LOG_REF_PREFIX}'
              AND v.identity = substr(s.value, 4)
             WHERE s.sequence > ?
             ORDER BY s.sequence`,
          )
          .all(after),
      )
      const sources = decode(
        textRowSchema,
        this.db.prepare("SELECT value FROM documents WHERE id='thread-state-sources:v1'").get(),
      )
      if (rows.length !== count - after) throw new Error('Thread journal history changed')
      return {
        protocol: 1,
        channel: threadReplicationChannel,
        replicaId: this.replicaId,
        after,
        journal: rows.map((row) => ({
          sequence: row.sequence,
          version: decodeStoredJson(row.value),
        })),
        checkpoints: checkpoints ? JSON.parse(checkpoints.value) : {},
        ...(sources ? { sources: JSON.parse(sources.value) } : {}),
      }
    }
    return {
      load: () => read(0),
      readChanges: read,
      append,
      save: (raw) => {
        const snapshot = decode(snapshotSchema, raw)
        const count = this.db.prepare('SELECT COUNT(*) FROM thread_state_log').pluck().get()
        if (typeof count !== 'number' || count > snapshot.journal.length)
          throw new Error('Thread journal history changed')
        return append(count, snapshot.journal.slice(count), snapshot.checkpoints, snapshot.sources)
      },
    }
  }
  page(owner: string, id: string, before?: string) {
    const metadata = this.decodeVersionRows(this.stmts().threadMetadataRegisters.all(owner, id))
    const cursor =
      before === undefined ? undefined : this.get(JSON.stringify([owner, id, 'message', before]))
    if (
      before !== undefined &&
      (!cursor || cursor.deleted || cursor.value.kind !== 'message' || !cursor.value.message)
    )
      throw new ThreadHistoryChangedError(
        'This conversation changed. Reload before loading older messages.',
      )
    const position =
      cursor && !cursor.deleted && cursor.value.kind === 'message'
        ? cursor.value.position
        : undefined
    const query = `SELECT value FROM thread_registers
      WHERE owner_runtime_id=? AND thread_id=?
        AND kind='message'
        AND has_message=1
        ${before === undefined ? '' : 'AND (position, message_id) < (?, ?)'}
      ORDER BY position DESC, message_id DESC LIMIT 41`
    const messages = this.decodeVersionRows(
      this.db
        .prepare(query)
        .all(...(before === undefined ? [owner, id] : [owner, id, position, before])),
    )
    return replicatedThread([...metadata, ...messages], owner, id)
  }
  summary(owner: string, id: string) {
    return replicatedThread(
      this.decodeVersionRows(this.stmts().threadMetadataRegisters.all(owner, id)),
      owner,
      id,
      undefined,
      false,
    )
  }
  private replicaSummaries() {
    // Message streaming does not change summaries. The partial index keeps this lookup bounded
    // while SQLite owns the revision, including transaction rollback and imported records.
    const revision = this.stmts().metadataRevision.get()
    if (typeof revision !== 'number') throw new Error('Invalid thread metadata revision')
    // Do not retain projections of uncommitted data. Rolled-back sequence numbers can be reused.
    if (!this.db.inTransaction && this.summaries?.revision === revision) return this.summaries.tasks
    const metadata = this.decodeVersionRows(this.stmts().allMetadataRegisters.all())
    const previous = new Map(this.summaries?.tasks.map((task) => [task.id, task]))
    let tasks = replicatedThreadList(metadata, this.runtimeId, []).map((task) => {
      const before = previous.get(task.id)
      return before && JSON.stringify(before) === JSON.stringify(task) ? before : task
    })
    if (
      this.summaries &&
      tasks.length === this.summaries.tasks.length &&
      tasks.every((task, index) => task === this.summaries?.tasks[index])
    )
      tasks = this.summaries.tasks
    if (!this.db.inTransaction) this.summaries = { revision, tasks }
    return tasks
  }
  search(query: string, id?: string, before?: string): TaskSearchResult {
    const needle = taskSearchNeedle(query)
    const { words, phrases } = taskSearchQuery(needle)
    const result: TaskSearchResult = { taskIds: [], hits: [] }
    if (!words.length && !phrases.length) return result
    const tasks = taskSearchOrder(
      this.replicaSummaries().filter((task) => id === undefined || task.id === id),
    )
    const originalText =
      /[\ud800-\udfff]/u.test(needle) || needle.includes('\ufffd') || needle.includes('\0')
    const terms = [
      ...new Set([...words, ...phrases.flatMap((phrase) => taskSearchText(phrase).split(/\s+/u))]),
    ]
    for (const task of tasks) {
      if (!task.replica) continue
      const { ownerRuntimeId, threadId } = task.replica
      const cursor =
        before === undefined
          ? undefined
          : this.get(JSON.stringify([ownerRuntimeId, threadId, 'message', before]))
      if (
        before !== undefined &&
        (!cursor || cursor.value.kind !== 'message' || !cursor.value.message)
      )
        throw new ThreadHistoryChangedError('The search cursor no longer exists. Search again.')
      const position =
        cursor?.value.kind === 'message' ? cursor.value.position : Number.MAX_SAFE_INTEGER
      const maxHits = id ? 51 : 50
      let rows: Iterable<unknown>
      if (originalText) {
        rows = this.db
          .prepare(
            `SELECT value FROM thread_registers
             WHERE owner_runtime_id=? AND thread_id=? AND kind='message' AND has_message=1
               AND (position, message_id) < (?, ?)
             ORDER BY position DESC, message_id DESC`,
          )
          .iterate(ownerRuntimeId, threadId, position, before ?? '')
      } else {
        const keyBase = JSON.stringify([ownerRuntimeId, threadId, 'message']).slice(0, -1)
        const keyPrefix = keyBase + ','
        const keyEnd = keyBase + '-'
        const matchedKeys = this.searchDb
          .prepare(
            `SELECT key FROM thread_search
             WHERE key >= ? AND key < ?
               AND NOT EXISTS (SELECT 1 FROM json_each(?) AS term WHERE instr(search_text, term.value) = 0)`,
          )
          .pluck()
          .all(keyPrefix, keyEnd, JSON.stringify(terms)) as string[]
        if (!matchedKeys.length) continue
        rows = this.db
          .prepare(
            `SELECT value FROM thread_registers
             WHERE key IN (SELECT value FROM json_each(?))
               AND owner_runtime_id=? AND thread_id=? AND kind='message' AND has_message=1
               AND (position, message_id) < (?, ?)
             ORDER BY position DESC, message_id DESC`,
          )
          .iterate(JSON.stringify(matchedKeys), ownerRuntimeId, threadId, position, before ?? '')
      }
      let matched = false
      for (const row of rows) {
        const { value } = decode(valueRowSchema, row)
        const version = decode(versionSchema, decodeStoredJson(value))
        if (version.value.kind !== 'message' || !version.value.message) continue
        const hit = taskSearchHit(task.id, version.value.message, needle)
        if (!hit) continue
        matched = true
        if (result.hits.length < maxHits) result.hits.push(hit)
        if (result.hits.length >= maxHits) break
      }
      if (matched) result.taskIds.push(task.id)
    }
    if (id && result.hits.length > 50) {
      result.hits = result.hits.slice(0, 50)
      result.nextBefore = result.hits.at(-1)?.messageId
    }
    return result
  }
  replicas(detailIds?: readonly string[]) {
    const summaries = this.replicaSummaries()
    if (detailIds?.length === 0) return summaries
    const wanted = detailIds === undefined ? undefined : new Set(detailIds)
    return summaries.map((task) => {
      if (!task.replica || (wanted && !wanted.has(task.id))) return task
      return this.page(task.replica.ownerRuntimeId, task.replica.threadId) ?? task
    })
  }
}

function hasTable(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

export interface ReplicationCompactionResult {
  compressedVersions: number
  compressedRegisters: number
  deduplicatedStateLog: number
  done: boolean
}

/** Upgrades legacy replication tables to indexed scalar columns, compresses `thread_versions`
 * and `thread_registers` JSON values with zstd, and deduplicates `thread_state_log` entries
 * to `@v:<identity>` references into `thread_versions`. Safe to call repeatedly. */
export function compactThreadReplicationStorage(
  db: Database.Database,
  options: { maxRows?: number } = {},
): ReplicationCompactionResult {
  if (db.readonly) {
    return {
      compressedVersions: 0,
      compressedRegisters: 0,
      deduplicatedStateLog: 0,
      done: true,
    }
  }
  const maxRows = options.maxRows ?? Infinity
  let compressedVersions = 0
  let compressedRegisters = 0
  let deduplicatedStateLog = 0
  let done = true

  if (hasTable(db, 'thread_versions')) {
    const versionCols = tableColumns(db, 'thread_versions')
    db.exec(`
      DROP INDEX IF EXISTS thread_versions_clock;
      DROP INDEX IF EXISTS thread_versions_metadata_revision;
    `)
    if (!versionCols.has('updated_at'))
      db.exec('ALTER TABLE thread_versions ADD COLUMN updated_at INTEGER')
    if (!versionCols.has('kind')) db.exec('ALTER TABLE thread_versions ADD COLUMN kind TEXT')

    const select = db.prepare(
      `SELECT sequence, value, updated_at, kind FROM thread_versions
       WHERE sequence > ?
         AND (updated_at IS NULL OR kind IS NULL OR (typeof(value) = 'text' AND octet_length(value) >= ?))
       ORDER BY sequence ASC LIMIT ?`,
    )
    const update = db.prepare(
      'UPDATE thread_versions SET value=?, updated_at=?, kind=? WHERE sequence=?',
    )
    let after = 0
    let scanned = 0
    while (scanned < maxRows) {
      const limit = Math.min(1000, maxRows - scanned)
      const batch = select.all(after, REPLICATION_COMPRESS_THRESHOLD, limit) as Array<{
        sequence: number
        value: string | Buffer
        updated_at: number | null
        kind: string | null
      }>
      if (!batch.length) break
      db.transaction(() => {
        for (const row of batch) {
          after = row.sequence
          scanned++
          const text = decompressText(row.value)
          let updatedAt = row.updated_at
          let kind = row.kind
          if (updatedAt === null || kind === null) {
            try {
              const parsed = JSON.parse(text) as {
                updatedAt?: unknown
                value?: { kind?: unknown } | null
              }
              updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0
              kind = typeof parsed.value?.kind === 'string' ? parsed.value.kind : ''
            } catch {
              continue
            }
          }
          const nextValue =
            typeof row.value === 'string'
              ? compressText(text, REPLICATION_COMPRESS_THRESHOLD)
              : row.value
          if (Buffer.isBuffer(nextValue) && typeof row.value === 'string') compressedVersions++
          update.run(nextValue, updatedAt, kind, row.sequence)
        }
      })()
      if (batch.length < limit) break
      if (scanned >= maxRows) done = false
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS thread_versions_updated_at ON thread_versions(updated_at);
      CREATE INDEX IF NOT EXISTS thread_versions_metadata_seq ON thread_versions(sequence)
        WHERE kind != 'message';
    `)
  }

  if (hasTable(db, 'thread_registers')) {
    const registerCols = tableColumns(db, 'thread_registers')
    db.exec(`
      DROP INDEX IF EXISTS thread_registers_thread;
      DROP INDEX IF EXISTS thread_registers_history;
      DROP INDEX IF EXISTS thread_registers_metadata;
    `)
    if (!registerCols.has('owner_runtime_id'))
      db.exec('ALTER TABLE thread_registers ADD COLUMN owner_runtime_id TEXT')
    if (!registerCols.has('thread_id'))
      db.exec('ALTER TABLE thread_registers ADD COLUMN thread_id TEXT')
    if (!registerCols.has('kind')) db.exec('ALTER TABLE thread_registers ADD COLUMN kind TEXT')
    if (!registerCols.has('position'))
      db.exec('ALTER TABLE thread_registers ADD COLUMN position INTEGER')
    if (!registerCols.has('message_id'))
      db.exec('ALTER TABLE thread_registers ADD COLUMN message_id TEXT')
    if (!registerCols.has('has_message'))
      db.exec('ALTER TABLE thread_registers ADD COLUMN has_message INTEGER NOT NULL DEFAULT 0')

    const select = db.prepare(
      `SELECT rowid AS row, key, value, owner_runtime_id, kind FROM thread_registers
       WHERE rowid > ?
         AND (owner_runtime_id IS NULL OR kind IS NULL OR (typeof(value) = 'text' AND octet_length(value) >= ?))
       ORDER BY rowid ASC LIMIT ?`,
    )
    const updateFull = db.prepare(
      `UPDATE thread_registers
       SET value=?, owner_runtime_id=?, thread_id=?, kind=?, position=?, message_id=?, has_message=?
       WHERE key=?`,
    )
    const updateVal = db.prepare('UPDATE thread_registers SET value=? WHERE key=?')
    let after = 0
    let scanned = 0
    while (scanned < maxRows) {
      const limit = Math.min(1000, maxRows - scanned)
      const batch = select.all(after, REPLICATION_COMPRESS_THRESHOLD, limit) as Array<{
        row: number
        key: string
        value: string | Buffer
        owner_runtime_id: string | null
        kind: string | null
      }>
      if (!batch.length) break
      db.transaction(() => {
        for (const row of batch) {
          after = row.row
          scanned++
          const text = decompressText(row.value)
          const nextValue =
            typeof row.value === 'string'
              ? compressText(text, REPLICATION_COMPRESS_THRESHOLD)
              : row.value
          if (row.owner_runtime_id === null || row.kind === null) {
            let parsed: {
              value?: {
                ownerRuntimeId?: unknown
                threadId?: unknown
                kind?: unknown
                position?: unknown
                messageId?: unknown
                message?: unknown
              } | null
            }
            try {
              parsed = JSON.parse(text) as typeof parsed
            } catch {
              continue
            }
            const val = parsed.value
            updateFull.run(
              nextValue,
              typeof val?.ownerRuntimeId === 'string' ? val.ownerRuntimeId : '',
              typeof val?.threadId === 'string' ? val.threadId : '',
              typeof val?.kind === 'string' ? val.kind : '',
              typeof val?.position === 'number' ? val.position : null,
              typeof val?.messageId === 'string' ? val.messageId : null,
              val?.kind === 'message' && val.message != null ? 1 : 0,
              row.key,
            )
            if (Buffer.isBuffer(nextValue) && typeof row.value === 'string') compressedRegisters++
          } else if (Buffer.isBuffer(nextValue) && typeof row.value === 'string') {
            updateVal.run(nextValue, row.key)
            compressedRegisters++
          }
        }
      })()
      if (batch.length < limit) break
      if (scanned >= maxRows) done = false
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS thread_registers_owner_thread_kind
        ON thread_registers(owner_runtime_id, thread_id, kind);
      CREATE INDEX IF NOT EXISTS thread_registers_history_v2
        ON thread_registers(owner_runtime_id, thread_id, kind, position, message_id);
      CREATE INDEX IF NOT EXISTS thread_registers_metadata_v2
        ON thread_registers(owner_runtime_id, thread_id)
        WHERE kind != 'message';
    `)
  }

  if (hasTable(db, 'thread_state_log') && hasTable(db, 'thread_versions')) {
    const select = db.prepare(
      `SELECT sequence, value FROM thread_state_log
       WHERE sequence > ? AND (typeof(value) != 'text' OR substr(value, 1, 3) != '${STATE_LOG_REF_PREFIX}')
       ORDER BY sequence ASC LIMIT ?`,
    )
    const hasVersion = db.prepare('SELECT 1 FROM thread_versions WHERE identity = ?')
    const insertVersion = db.prepare(
      'INSERT OR IGNORE INTO thread_versions(identity, value, updated_at, kind) VALUES (?, ?, ?, ?)',
    )
    const updateLog = db.prepare('UPDATE thread_state_log SET value = ? WHERE sequence = ?')
    let after = 0
    let scanned = 0
    while (scanned < maxRows) {
      const limit = Math.min(1000, maxRows - scanned)
      const batch = select.all(after, limit) as Array<{ sequence: number; value: string | Buffer }>
      if (!batch.length) break
      db.transaction(() => {
        for (const row of batch) {
          after = row.sequence
          scanned++
          let parsed: {
            key?: unknown
            updatedAt?: unknown
            changeId?: unknown
            value?: { kind?: unknown } | null
          }
          let text: string
          try {
            text = decompressText(row.value)
            parsed = JSON.parse(text) as typeof parsed
          } catch {
            continue
          }
          if (
            typeof parsed.key !== 'string' ||
            typeof parsed.updatedAt !== 'number' ||
            typeof parsed.changeId !== 'string'
          )
            continue
          const identity = JSON.stringify([parsed.key, parsed.updatedAt, parsed.changeId])
          if (!hasVersion.get(identity)) {
            const kind = typeof parsed.value?.kind === 'string' ? parsed.value.kind : ''
            insertVersion.run(
              identity,
              compressText(text, REPLICATION_COMPRESS_THRESHOLD),
              parsed.updatedAt,
              kind,
            )
          }
          updateLog.run(STATE_LOG_REF_PREFIX + identity, row.sequence)
          deduplicatedStateLog++
        }
      })()
      if (batch.length < limit) break
      if (scanned >= maxRows) done = false
    }
  }

  return {
    compressedVersions,
    compressedRegisters,
    deduplicatedStateLog,
    done,
  }
}
