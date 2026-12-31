import type Database from 'better-sqlite3'
import { Schema } from 'effect'
import {
  decode,
  decodeResult,
  mutableArray,
  mutableStruct,
  taskHistorySummaryVersion,
  taskMetadata,
  taskSchema,
} from '@dovo/protocol'
import type { TaskSummary, WorkspaceSummary } from '@dovo/protocol'
import { compressText, decompressText, storedTextSchema } from './compression.js'
const filesSchema = taskSchema.fields.files

export function isInactiveTask(task: Pick<TaskSummary, 'archived' | 'archivedAt'>) {
  return !!(task.archived || task.archivedAt)
}

export function hasInlineTaskFileBodies(files: readonly TaskSummary['files'][number][]) {
  return files.some(
    (file) => file.before !== '' || file.after !== '' || file.diskContents !== undefined,
  )
}

export function compactTaskFiles(
  files: readonly TaskSummary['files'][number][],
): TaskSummary['files'] {
  if (!hasInlineTaskFileBodies(files)) return [...files]
  return files.map(({ path, viewed, gitStatus, changedSinceViewed, preview }) => ({
    path,
    viewed,
    before: '',
    after: '',
    ...(gitStatus !== undefined ? { gitStatus } : {}),
    ...(changedSinceViewed !== undefined ? { changedSinceViewed } : {}),
    ...(preview !== undefined ? { preview } : {}),
  }))
}
const valueSchema = Schema.UndefinedOr(mutableStruct({ value: Schema.String }))
const storedTaskFilesSchema = Schema.UndefinedOr(mutableStruct({ value: storedTextSchema }))
const countSchema = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)
const historyCountsSchema = Schema.Record(
  Schema.String,
  mutableStruct({ messages: countSchema, turns: countSchema }),
)
const taskRowsSchema = mutableArray(
  mutableStruct({
    task_id: Schema.String,
    value: Schema.String,
    messages: countSchema,
    turns: countSchema,
  }),
)
const historyRowsSchema = mutableArray(
  mutableStruct({ task_id: Schema.String, value: Schema.String }),
)
export type HistoryCounts = Record<string, { messages: number; turns: number }>
/** A stored document before entity validation. `tasks` in `workspace` holds parsed task metadata,
 * or the verbatim row text when that metadata is not valid JSON. */
export interface StoredWorkspace {
  version: 1 | 2 | 3
  /** Verbatim workspace document, kept as the backup when entries must be omitted. */
  raw: string
  workspace: unknown
  /** Absent for version 1 documents, whose histories are still embedded. */
  historyCounts?: HistoryCounts
  /** Verbatim version 3 task rows, kept with a backup when a task cannot be loaded. */
  taskRows: ReadonlyMap<string, string>
  /** Serialized history summaries of version 3 tasks, where present. */
  historySummaries: ReadonlyMap<string, string>
}
/** IDs of version 1 tasks that the runtime could not load. Version 1 migration keeps those tasks
 * only inside `workspace-before-history-v2`, so this list keeps their files owned. */
const legacyUnreadableId = 'workspace-v1-unreadable-tasks'
/** IDs of tasks in a version 1 document that fail validation. Tasks without an ID own nothing. */
function unreadableVersion1Tasks(workspace: unknown) {
  const parsed = decodeResult(mutableStruct({ tasks: mutableArray(Schema.Unknown) }), workspace)
  if (!parsed.success) return []
  return parsed.data.tasks.flatMap((task) => {
    if (decodeResult(taskSchema, task).success) return []
    const identity = decodeResult(mutableStruct({ id: Schema.String }), task)
    return identity.success && identity.data.id ? [identity.data.id] : []
  })
}
const corrupt = () =>
  new Error(
    'The workspace history manifest is invalid. Restore the runtime database from a backup.',
  )

const MAX_TASK_FILES_CACHE_BYTES = 16 * 1024 * 1024
const MAX_TASK_FILES_CACHE_ENTRIES = 32

/** Version 3 storage keeps one metadata row per task and a small workspace shell that lists task
 * order. A task update rewrites only that task's row; histories remain in `conversation_items`.
 * Rows hold history counts, and `workspace_task_histories` holds each task's bounded history
 * summary in the same transactions, so loading the workspace reads no conversation. A missing or
 * stale summary is derived again from that task's history. */
export class WorkspaceDocuments {
  private readonly serializedTasks = new WeakMap<TaskSummary, { metadata: string; files: string }>()
  private readonly serializedFiles = new WeakMap<TaskSummary['files'], string>()
  private readonly serializedHistories = new WeakMap<TaskSummary['history'], string>()
  private readonly tasksWithExternalFiles = new Set<string>()
  private readonly taskFilesCache = new Map<
    string,
    { files: TaskSummary['files']; bytes: number }
  >()
  private taskFilesCacheBytes = 0
  private upsertTaskStmt?: Database.Statement
  private upsertHistoryStmt?: Database.Statement
  private upsertTaskFilesStmt?: Database.Statement
  private deleteTaskFilesStmt?: Database.Statement
  private deleteTaskStmt?: Database.Statement
  private deleteHistoryStmt?: Database.Statement
  private upsertDocStmt?: Database.Statement
  private readTaskFilesStmt?: Database.Statement
  private unreadableTaskIds: string[] = []
  private readonly recoveredTasks = new Map<
    string,
    { value: string; messages: number; turns: number }
  >()
  private checkedLegacyRecovery = false
  private version1Unreadable: string[] = []
  /** Set until the version 1 list is saved in a committed write. */
  private version1Pending = false
  committed() {
    this.recoveredTasks.clear()
    this.checkedLegacyRecovery = false
    this.version1Pending = false
  }
  /** IDs of stored task rows that the runtime kept but could not load. */
  unreadable(): readonly string[] {
    return this.unreadableTaskIds
  }
  /** IDs of version 1 tasks that the runtime could not load, also after migration. The list never
   * shrinks; callers ignore an ID that is loaded again or deleted. */
  unreadableVersion1(): readonly string[] {
    return this.version1Unreadable
  }
  /** Version 1 migration kept unreadable tasks only in its backup. Find them in the current
   * document, the saved list, or once in the backup of a runtime that migrated without a list. */
  private findVersion1Unreadable(stored: StoredWorkspace) {
    if (stored.version === 1) {
      this.version1Unreadable = unreadableVersion1Tasks(stored.workspace)
      this.version1Pending = true
      return
    }
    const saved = decode(
      valueSchema,
      this.db.prepare('SELECT value FROM documents WHERE id = ?').get(legacyUnreadableId),
    )
    if (saved) {
      let value: unknown
      try {
        value = JSON.parse(saved.value)
      } catch {
        value = undefined
      }
      const ids = decodeResult(mutableArray(Schema.String), value)
      if (ids.success) {
        this.version1Unreadable = ids.data
        return
      }
      // The backup holds the same facts; build the list again from it.
    }
    const backup = decode(
      valueSchema,
      this.db.prepare("SELECT value FROM documents WHERE id = 'workspace-before-history-v2'").get(),
    )
    if (!backup) return
    let parsed: unknown
    try {
      parsed = JSON.parse(backup.value)
    } catch {
      throw new Error(
        'The version 1 workspace backup is not valid JSON. Restore it from a runtime backup.',
      )
    }
    this.version1Unreadable = unreadableVersion1Tasks(parsed)
    this.version1Pending = true
  }
  constructor(private readonly db: Database.Database) {
    if (!db.readonly) {
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_tasks (
        task_id TEXT PRIMARY KEY, value TEXT NOT NULL,
        messages INTEGER NOT NULL, turns INTEGER NOT NULL,
        status TEXT, archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT, repository_id TEXT, updated_at TEXT);
        CREATE TABLE IF NOT EXISTS workspace_task_histories (
        task_id TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS workspace_task_files (
        task_id TEXT PRIMARY KEY, value TEXT NOT NULL)`)
      const cols = new Set(
        (db.prepare('PRAGMA table_info(workspace_tasks)').all() as Array<{ name: string }>).map(
          (col) => col.name,
        ),
      )
      if (!cols.has('status')) db.exec('ALTER TABLE workspace_tasks ADD COLUMN status TEXT')
      if (!cols.has('archived'))
        db.exec('ALTER TABLE workspace_tasks ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
      if (!cols.has('archived_at'))
        db.exec('ALTER TABLE workspace_tasks ADD COLUMN archived_at TEXT')
      if (!cols.has('repository_id'))
        db.exec('ALTER TABLE workspace_tasks ADD COLUMN repository_id TEXT')
      if (!cols.has('updated_at')) db.exec('ALTER TABLE workspace_tasks ADD COLUMN updated_at TEXT')
      this.backfillTaskColumns()
      db.exec(`
        CREATE INDEX IF NOT EXISTS workspace_tasks_status ON workspace_tasks(status);
        CREATE INDEX IF NOT EXISTS workspace_tasks_archived_at
          ON workspace_tasks(archived_at) WHERE archived_at IS NOT NULL;
        CREATE INDEX IF NOT EXISTS workspace_tasks_repo ON workspace_tasks(repository_id);
      `)
    }
    for (const row of db.prepare('SELECT task_id FROM workspace_task_files').all() as Array<{
      task_id?: unknown
    }>) {
      if (typeof row.task_id === 'string') this.tasksWithExternalFiles.add(row.task_id)
    }
  }
  private backfillTaskColumns() {
    if (!this.db.prepare('SELECT 1 FROM workspace_tasks WHERE status IS NULL LIMIT 1').get()) return
    const rows = this.db
      .prepare('SELECT task_id, value FROM workspace_tasks WHERE status IS NULL')
      .all() as Array<{ task_id: string; value: string }>
    if (!rows.length) return
    const update = this.db.prepare(
      'UPDATE workspace_tasks SET status=?, archived=?, archived_at=?, repository_id=?, updated_at=? WHERE task_id=?',
    )
    this.db.transaction(() => {
      for (const row of rows) {
        let parsed: Record<string, unknown> | undefined
        try {
          const val = JSON.parse(row.value)
          if (val && typeof val === 'object') parsed = val as Record<string, unknown>
        } catch {
          parsed = undefined
        }
        update.run(
          typeof parsed?.status === 'string' ? parsed.status : '',
          parsed?.archived === true || typeof parsed?.archivedAt === 'string' ? 1 : 0,
          typeof parsed?.archivedAt === 'string' ? parsed.archivedAt : null,
          typeof parsed?.repositoryId === 'string' ? parsed.repositoryId : null,
          typeof parsed?.updatedAt === 'string'
            ? parsed.updatedAt
            : typeof parsed?.createdAt === 'string'
              ? parsed.createdAt
              : null,
          row.task_id,
        )
      }
    })()
  }
  private deleteTaskFilesCache(taskId: string) {
    const existing = this.taskFilesCache.get(taskId)
    if (!existing) return
    this.taskFilesCache.delete(taskId)
    this.taskFilesCacheBytes = Math.max(0, this.taskFilesCacheBytes - existing.bytes)
  }
  private rememberTaskFiles(taskId: string, files: TaskSummary['files'], bytes: number) {
    this.deleteTaskFilesCache(taskId)
    if (bytes > MAX_TASK_FILES_CACHE_BYTES) return
    this.taskFilesCache.set(taskId, { files, bytes })
    this.taskFilesCacheBytes += bytes
    while (
      this.taskFilesCache.size > MAX_TASK_FILES_CACHE_ENTRIES ||
      this.taskFilesCacheBytes > MAX_TASK_FILES_CACHE_BYTES
    ) {
      const oldest = this.taskFilesCache.keys().next().value
      if (oldest === undefined || oldest === taskId) break
      this.deleteTaskFilesCache(oldest)
    }
  }
  taskFiles(taskId: string): TaskSummary['files'] | undefined {
    const cached = this.taskFilesCache.get(taskId)
    if (cached) {
      this.taskFilesCache.delete(taskId)
      this.taskFilesCache.set(taskId, cached)
      return cached.files
    }
    const stmt = (this.readTaskFilesStmt ??= this.db.prepare(
      'SELECT value FROM workspace_task_files WHERE task_id = ?',
    ))
    const row = decode(storedTaskFilesSchema, stmt.get(taskId))
    if (!row) return undefined
    const json = decompressText(row.value)
    const parsed = decodeResult(filesSchema, JSON.parse(json))
    if (!parsed.success) return undefined
    this.rememberTaskFiles(taskId, parsed.data, Buffer.byteLength(json))
    return parsed.data
  }
  preserveUnreadableTasks(stored: StoredWorkspace | undefined, tasks: readonly { id: string }[]) {
    if (!stored) return
    this.findVersion1Unreadable(stored)
    const loaded = new Set(tasks.map((task) => task.id))
    if (stored.version === 3)
      this.unreadableTaskIds = [...stored.taskRows.keys()].filter((id) => !loaded.has(id))
    const recover = (workspace: unknown, counts: HistoryCounts, legacy: boolean) => {
      const parsed = decodeResult(mutableStruct({ tasks: mutableArray(Schema.Unknown) }), workspace)
      if (!parsed.success) throw corrupt()
      const seen = new Map<string, boolean>()
      for (const task of parsed.data.tasks) {
        const identity = decodeResult(mutableStruct({ id: Schema.String }), task)
        if (!identity.success || !identity.data.id) {
          if (!legacy) throw corrupt()
          throw new Error(
            'A legacy workspace backup has an ambiguous task identity. Restore it from a runtime backup.',
          )
        }
        const id = identity.data.id
        const valid = decodeResult(taskSchema, task).success
        if (seen.has(id) && (!valid || !seen.get(id))) throw corrupt()
        seen.set(id, valid)
        if (valid) continue
        if (legacy && loaded.has(id)) {
          console.error(
            `Legacy backup contains an unreadable task ${id} whose ID is already in use. Check the backup and history for possible overwritten data.`,
          )
          continue
        }
        if (legacy && stored.taskRows.has(id)) continue
        if (!legacy && loaded.has(id)) throw corrupt()
        if (
          legacy &&
          this.db
            .prepare('SELECT 1 FROM documents WHERE id = ?')
            .get(`workspace-deleted:tasks:${id}`) &&
          !this.db.prepare('SELECT 1 FROM conversation_items WHERE task_id = ? LIMIT 1').get(id)
        )
          continue
        if (!Object.hasOwn(counts, id)) throw corrupt()
        const row = { value: JSON.stringify(task), ...counts[id] }
        const existing = decode(
          Schema.UndefinedOr(
            mutableStruct({ value: Schema.String, messages: countSchema, turns: countSchema }),
          ),
          this.db
            .prepare('SELECT value, messages, turns FROM workspace_tasks WHERE task_id = ?')
            .get(id),
        )
        if (
          existing &&
          (existing.value !== row.value ||
            existing.messages !== row.messages ||
            existing.turns !== row.turns)
        )
          throw new Error(
            `Task ${id} has conflicting recovery records. Restore it from a runtime backup.`,
          )
        this.recoveredTasks.set(id, row)
        this.unreadableTaskIds.push(id)
      }
    }
    if (stored.version === 2) recover(stored.workspace, stored.historyCounts!, false)
    if (
      stored.version === 3 &&
      !this.db.prepare("SELECT 1 FROM documents WHERE id = 'workspace-v2-recovery-checked'").get()
    ) {
      const backup = decode(
        valueSchema,
        this.db.prepare("SELECT value FROM documents WHERE id = 'workspace-before-tasks-v3'").get(),
      )
      if (backup) {
        let parsed: unknown
        try {
          parsed = JSON.parse(backup.value)
        } catch {
          throw new Error(
            'The legacy workspace backup is not valid JSON. Restore it from a runtime backup.',
          )
        }
        const envelope = decodeResult(
          mutableStruct({
            storageVersion: Schema.Literal(2),
            workspace: Schema.Unknown,
            historyCounts: historyCountsSchema,
          }),
          parsed,
        )
        if (envelope.success) recover(envelope.data.workspace, envelope.data.historyCounts, true)
      }
      this.checkedLegacyRecovery = true
    }
  }
  read(): StoredWorkspace | undefined {
    const row = decode(
      valueSchema,
      this.db.prepare("SELECT value FROM documents WHERE id = 'workspace'").get(),
    )
    if (!row) return undefined
    const raw = row.value
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('The stored workspace is not valid JSON. Restore it from a runtime backup.')
    }
    const marker = decodeResult(mutableStruct({ storageVersion: Schema.Number }), parsed)
    if (!marker.success)
      return {
        version: 1,
        raw,
        workspace: parsed,
        taskRows: new Map(),
        historySummaries: new Map(),
      }
    if (marker.data.storageVersion === 2) {
      const envelope = decodeResult(
        mutableStruct({
          storageVersion: Schema.Literal(2),
          workspace: Schema.Unknown,
          historyCounts: historyCountsSchema,
        }),
        parsed,
      )
      if (!envelope.success) throw corrupt()
      return {
        version: 2,
        raw,
        workspace: envelope.data.workspace,
        historyCounts: envelope.data.historyCounts,
        taskRows: new Map(),
        historySummaries: new Map(),
      }
    }
    if (marker.data.storageVersion !== 3)
      throw new Error('This workspace uses a newer storage format. Update Dovo before opening it.')
    const envelope = decodeResult(
      mutableStruct({
        storageVersion: Schema.Literal(3),
        taskIds: mutableArray(Schema.String),
        workspace: Schema.Record(Schema.String, Schema.Unknown),
      }),
      parsed,
    )
    if (!envelope.success || new Set(envelope.data.taskIds).size !== envelope.data.taskIds.length)
      throw corrupt()
    const rows = new Map(
      decode(
        taskRowsSchema,
        this.db.prepare('SELECT task_id, value, messages, turns FROM workspace_tasks').all(),
      ).map((row) => [row.task_id, row]),
    )
    const historyCounts: HistoryCounts = {}
    const taskRows = new Map<string, string>()
    const historySummaries = new Map(
      decode(
        historyRowsSchema,
        this.db.prepare('SELECT task_id, value FROM workspace_task_histories').all(),
      ).map((row) => [row.task_id, row.value]),
    )
    const migratedFiles: Array<{ id: string; fullFiles: string; compactRow: string }> = []
    const tasks = envelope.data.taskIds.map((id) => {
      const row = rows.get(id)
      if (!row)
        throw new Error(
          `Task ${id} is missing from the workspace. Restore the runtime database from a backup before continuing.`,
        )
      historyCounts[id] = { messages: row.messages, turns: row.turns }
      taskRows.set(id, row.value)
      let task: unknown
      try {
        task = JSON.parse(row.value)
      } catch {
        // Entity validation omits this task and keeps its row for recovery.
        return row.value
      }
      if (task && typeof task === 'object' && 'id' in task && task.id !== id) throw corrupt()
      if (
        task &&
        typeof task === 'object' &&
        'files' in task &&
        Array.isArray(task.files) &&
        (('archived' in task && task.archived === true) ||
          ('archivedAt' in task &&
            typeof task.archivedAt === 'string' &&
            task.archivedAt.length > 0))
      ) {
        const parsedFiles = decodeResult(filesSchema, task.files)
        if (parsedFiles.success && hasInlineTaskFileBodies(parsedFiles.data)) {
          const compact = compactTaskFiles(parsedFiles.data)
          const updated = { ...task, files: compact }
          migratedFiles.push({
            id,
            fullFiles: JSON.stringify(parsedFiles.data),
            compactRow: JSON.stringify(updated),
          })
          taskRows.set(id, JSON.stringify(updated))
          return updated
        }
      }
      return task
    })
    if (migratedFiles.length && !this.db.readonly) {
      const saveFiles = this.db.prepare(
        'INSERT INTO workspace_task_files VALUES (?, ?) ON CONFLICT(task_id) DO UPDATE SET value = excluded.value',
      )
      const compactTask = this.db.prepare('UPDATE workspace_tasks SET value = ? WHERE task_id = ?')
      this.db.transaction(() => {
        for (const item of migratedFiles) {
          saveFiles.run(item.id, compressText(item.fullFiles, 512))
          compactTask.run(item.compactRow, item.id)
        }
      })()
    }
    return {
      version: 3,
      raw,
      workspace: { ...envelope.data.workspace, tasks },
      historyCounts,
      taskRows,
      historySummaries,
    }
  }
  /** Writes the difference from the committed workspace, or every row when `full` is set. Callers
   * hold the enclosing transaction. Rows of tasks the runtime could not load are left in place. */
  write(next: WorkspaceSummary, previous: WorkspaceSummary, full: boolean) {
    if (this.unreadableTaskIds.length) {
      const ids = new Set(next.tasks.map((task) => task.id))
      for (const id of this.unreadableTaskIds)
        if (ids.has(id))
          throw new Error(
            `Task ${id} is unreadable and cannot be replaced. Restore it from a backup.`,
          )
    }
    const sameTaskOrder =
      !full &&
      next.tasks.length === previous.tasks.length &&
      next.tasks.every((task, index) => task.id === previous.tasks[index]?.id)
    const before = sameTaskOrder
      ? undefined
      : new Map(previous.tasks.map((task) => [task.id, task]))
    if (full) {
      const preserved = JSON.stringify(this.unreadableTaskIds)
      this.db
        .prepare(
          'DELETE FROM workspace_tasks WHERE task_id NOT IN (SELECT value FROM json_each(?))',
        )
        .run(preserved)
      this.db
        .prepare(
          'DELETE FROM workspace_task_histories WHERE task_id NOT IN (SELECT value FROM json_each(?))',
        )
        .run(preserved)
      const keepExternalFiles = new Set(this.unreadableTaskIds)
      for (const task of next.tasks) {
        if (isInactiveTask(task) && task.files.length > 0 && !hasInlineTaskFileBodies(task.files)) {
          keepExternalFiles.add(task.id)
        }
      }
      this.db
        .prepare(
          'DELETE FROM workspace_task_files WHERE task_id NOT IN (SELECT value FROM json_each(?))',
        )
        .run(JSON.stringify([...keepExternalFiles]))
      for (const id of this.tasksWithExternalFiles)
        if (!keepExternalFiles.has(id)) this.tasksWithExternalFiles.delete(id)
      for (const id of [...this.taskFilesCache.keys()])
        if (!keepExternalFiles.has(id)) this.deleteTaskFilesCache(id)
    }
    for (const [id, row] of this.recoveredTasks)
      this.db
        .prepare(
          'INSERT INTO workspace_tasks (task_id, value, messages, turns) VALUES (?, ?, ?, ?) ON CONFLICT(task_id) DO NOTHING',
        )
        .run(id, row.value, row.messages, row.turns)
    // Saved with the migration that moves the version 1 document into its backup.
    if (this.version1Pending)
      this.db
        .prepare('INSERT OR REPLACE INTO documents VALUES (?, ?)')
        .run(legacyUnreadableId, JSON.stringify(this.version1Unreadable))
    if (this.checkedLegacyRecovery)
      this.db
        .prepare("INSERT OR IGNORE INTO documents VALUES ('workspace-v2-recovery-checked', 'done')")
        .run()
    const upsert = (this.upsertTaskStmt ??= this.db
      .prepare(`INSERT INTO workspace_tasks (task_id, value, messages, turns, status, archived, archived_at, repository_id, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET
        value = excluded.value,
        messages = excluded.messages,
        turns = excluded.turns,
        status = excluded.status,
        archived = excluded.archived,
        archived_at = excluded.archived_at,
        repository_id = excluded.repository_id,
        updated_at = excluded.updated_at`))
    const upsertHistory = (this.upsertHistoryStmt ??= this.db
      .prepare(`INSERT INTO workspace_task_histories VALUES (?, ?)
      ON CONFLICT(task_id) DO UPDATE SET value = excluded.value`))
    const upsertTaskFiles = (this.upsertTaskFilesStmt ??= this.db
      .prepare(`INSERT INTO workspace_task_files VALUES (?, ?)
      ON CONFLICT(task_id) DO UPDATE SET value = excluded.value`))
    const deleteTaskFiles = (this.deleteTaskFilesStmt ??= this.db.prepare(
      'DELETE FROM workspace_task_files WHERE task_id = ?',
    ))
    for (let index = 0; index < next.tasks.length; index++) {
      const task = next.tasks[index]!
      const old = sameTaskOrder ? previous.tasks[index] : before!.get(task.id)
      if (!full && task === old) continue
      const inactive = isInactiveTask(task)
      const hasBodies = hasInlineTaskFileBodies(task.files)
      const storedTask =
        inactive && hasBodies ? { ...task, files: compactTaskFiles(task.files) } : task
      const value = this.serializeTask(storedTask)
      const historyChanged = full || old?.history !== task.history
      if (historyChanged) upsertHistory.run(task.id, this.serializeHistory(task.history))
      if (inactive) {
        if (hasBodies) {
          const serialized = JSON.stringify(task.files)
          upsertTaskFiles.run(task.id, compressText(serialized, 512))
          this.tasksWithExternalFiles.add(task.id)
          this.rememberTaskFiles(task.id, task.files, Buffer.byteLength(serialized))
        } else if (task.files.length === 0 && this.tasksWithExternalFiles.delete(task.id)) {
          deleteTaskFiles.run(task.id)
          this.deleteTaskFilesCache(task.id)
        }
      } else if (this.tasksWithExternalFiles.delete(task.id)) {
        deleteTaskFiles.run(task.id)
        this.deleteTaskFilesCache(task.id)
      }
      if (!full && old && !historyChanged) {
        const prior = this.serializeTask(
          isInactiveTask(old) && hasInlineTaskFileBodies(old.files)
            ? { ...old, files: compactTaskFiles(old.files) }
            : old,
        )
        if (prior.metadata === value.metadata && prior.files === value.files) continue
      }
      upsert.run(
        task.id,
        `${value.metadata.slice(0, -1)},"files":${value.files}}`,
        task.history.messages,
        task.history.turns ?? 0,
        task.status,
        inactive ? 1 : 0,
        task.archivedAt ?? null,
        task.repositoryId ?? null,
        task.updatedAt ?? task.createdAt ?? null,
      )
    }
    if (!full && !sameTaskOrder) {
      const retained = new Set(next.tasks.map((task) => task.id))
      const deleteTask = (this.deleteTaskStmt ??= this.db.prepare(
        'DELETE FROM workspace_tasks WHERE task_id = ?',
      ))
      const deleteHistory = (this.deleteHistoryStmt ??= this.db.prepare(
        'DELETE FROM workspace_task_histories WHERE task_id = ?',
      ))
      for (const id of before!.keys())
        if (!retained.has(id)) {
          deleteTask.run(id)
          deleteHistory.run(id)
          if (this.tasksWithExternalFiles.delete(id)) {
            deleteTaskFiles.run(id)
            this.deleteTaskFilesCache(id)
          }
        }
    }
    let shellChanged = full || this.recoveredTasks.size > 0 || !sameTaskOrder
    if (!shellChanged) {
      let nextKeyCount = 0
      for (const key in next) {
        if (!Object.hasOwn(next, key)) continue
        nextKeyCount++
        if (key === 'tasks') continue
        if (
          !Object.hasOwn(previous, key) ||
          next[key as keyof WorkspaceSummary] !== previous[key as keyof WorkspaceSummary]
        ) {
          shellChanged = true
          break
        }
      }
      if (!shellChanged) {
        let prevKeyCount = 0
        for (const key in previous) {
          if (Object.hasOwn(previous, key)) prevKeyCount++
        }
        if (prevKeyCount !== nextKeyCount) shellChanged = true
      }
    }
    if (!shellChanged) return
    // An empty v2 history manifest makes older runtimes report a newer format instead of
    // misreading this document; they never rewrite it.
    const shell = JSON.stringify({ ...next, tasks: undefined })
    ;(this.upsertDocStmt ??= this.db.prepare(
      'INSERT INTO documents VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value',
    )).run(
      'workspace',
      `{"storageVersion":3,"historyCounts":{},"taskIds":${JSON.stringify([...next.tasks.map((task) => task.id), ...this.unreadableTaskIds])},"workspace":${shell}}`,
    )
  }
  /** Task rows keep the shape of a task with empty history, as earlier version 3 rows did. */
  private serializeTask(task: TaskSummary) {
    let value = this.serializedTasks.get(task)
    if (value === undefined) {
      let files = this.serializedFiles.get(task.files)
      if (files === undefined) {
        files = JSON.stringify(task.files)
        this.serializedFiles.set(task.files, files)
      }
      // Keep the version 3 row shape. Streaming changes the small metadata, but must not
      // encode unchanged review bodies again or retain another complete serialized copy.
      value = {
        metadata: JSON.stringify({
          ...taskMetadata(task),
          files: undefined,
          messages: [],
          ...(task.history.turns !== undefined ? { turns: [] } : {}),
        }),
        files,
      }
      this.serializedTasks.set(task, value)
    }
    return value
  }
  private serializeHistory(history: TaskSummary['history']) {
    let value = this.serializedHistories.get(history)
    if (value === undefined) {
      value = JSON.stringify({ version: taskHistorySummaryVersion, history })
      this.serializedHistories.set(history, value)
    }
    return value
  }
}
