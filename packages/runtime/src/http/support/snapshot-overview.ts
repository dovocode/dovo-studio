import {
  checkpointFileCount,
  undoBackupTurn,
  taskMetadata,
  scopedTaskSummary,
} from '@dovo/protocol'
import { deferTaskCheckpointPreviews } from './checkpoint-previews.js'
import type Database from 'better-sqlite3'
import { conversationPage, taskBudgetUsage } from '@dovo/protocol'
import type {
  Workspace,
  Task,
  TaskSummary,
  WorkspaceSummary,
  ConversationPage,
} from '@dovo/protocol'
const pagedTasks = new WeakMap<Task, Task>()
function pagedTask(task: Task): Task {
  const cached = pagedTasks.get(task)
  if (cached) return cached
  const page = conversationPage(task)
  const visible = new Set(page.turns.map((turn) => turn.id))
  const older = task.turns?.filter((turn) => !visible.has(turn.id)) ?? []
  const budget = taskBudgetUsage({ turns: older })
  const backup = undoBackupTurn(older)
  const result = {
    ...task,
    messages: page.messages,
    turns: page.turns,
    historyBefore: page.before,
    historyTotals: older.length
      ? {
          tokens: budget.tokens,
          milliseconds: budget.minutes * 60000,
          hasChanges: older.some(
            (turn) => !!turn.checkpoint && checkpointFileCount(turn.checkpoint) > 0,
          ),
          undoBackupTurnId: backup?.id,
          pendingUndoTurnId: backup?.checkpoint?.restorePending ? backup.id : undefined,
        }
      : undefined,
  }
  pagedTasks.set(task, result)
  return result
}
const scopedWorkspaces = new WeakMap<Workspace, Map<string, Workspace>>()
/** Keep editable drafts and task metadata, but send history only for subscribed threads. */
export function scopedWorkspace(
  workspace: Workspace,
  taskIds: readonly string[],
  paged = false,
): Workspace {
  const key = JSON.stringify([paged, [...new Set(taskIds)].sort()])
  let variants = scopedWorkspaces.get(workspace)
  const cached = variants?.get(key)
  if (cached) return cached
  if (!variants) {
    variants = new Map()
    scopedWorkspaces.set(workspace, variants)
  }
  const details = new Set(taskIds)
  for (const task of workspace.tasks) {
    if (details.has(task.id) && task.agentThreadId) details.add(task.agentThreadId)
  }
  const result = {
    ...workspace,
    tasks: workspace.tasks.map((task) =>
      details.has(task.id) ? (paged ? pagedTask(task) : task) : scopedTaskSummary(task),
    ),
  }
  // Device metadata remains filtered separately; only identical workspace projections share a hash.
  variants.set(key, result)
  if (variants.size > 16) {
    const oldest = variants.keys().next().value
    if (oldest !== undefined) variants.delete(oldest)
  }
  return result
}

interface SnapshotHistories {
  publicTask(id: string): Task
  publicPagedTask?(summary: TaskSummary, checkpointMetadata?: boolean): Task
  publicCompleteTasks(reuse?: (summary: TaskSummary) => Task | undefined): Iterable<{
    summary: TaskSummary
    task: Task
  }>
}
const wireSummaries = new WeakMap<TaskSummary, { overview?: Task; scoped?: Task }>()
const fullTasks = new WeakMap<TaskSummary, WeakRef<Task>>()
const pagedSummaryCache = new WeakMap<
  TaskSummary,
  { raw?: WeakRef<Task>; deferred?: WeakRef<Task> }
>()
const snapshotWorkspaces = new WeakMap<WorkspaceSummary, Map<string, WeakRef<Workspace>>>()

/** Wire summaries retain only the latest turn and aggregate facts about earlier turns. */
function wireSummary(summary: TaskSummary, overview: boolean): Task {
  let variants = wireSummaries.get(summary)
  const cached = overview ? variants?.overview : variants?.scoped
  if (cached) return cached
  const task: Task = {
    ...taskMetadata(summary),
    messages: [],
    turns:
      summary.history.turns === undefined
        ? undefined
        : summary.history.latestTurn
          ? [summary.history.latestTurn]
          : [],
    historyTotals: summary.history.earlier,
    sideChats: summary.sideChats?.map((chat) => ({ ...chat, messages: [] })),
    files: summary.files.map(({ path, viewed }) => ({ path, viewed, before: '', after: '' })),
    ...(overview ? { draftAttachments: undefined } : {}),
    forkedFrom: summary.forkedFrom ? { ...summary.forkedFrom, snapshot: undefined } : undefined,
  }
  if (!variants) wireSummaries.set(summary, (variants = {}))
  if (overview) variants.overview = task
  else variants.scoped = task
  return task
}

function isFinishedDelegatedSubagent(summary: TaskSummary): boolean {
  return (
    summary.delegation !== undefined &&
    (summary.status === 'done' || summary.status === 'failed' || summary.status === 'cancelled') &&
    !summary.queue?.length
  )
}

/** Project summaries without hydrating unrelated histories. Legacy full snapshots materialize
 * complete tasks without retaining them in this cache after their readers release them. */
export function snapshotWorkspace(
  workspace: WorkspaceSummary,
  histories: SnapshotHistories,
  options: {
    overview?: boolean
    taskIds?: readonly string[]
    pagedHistory?: boolean
    checkpointMetadata?: boolean
  },
): Workspace {
  const { overview = false, taskIds, pagedHistory = false, checkpointMetadata = false } = options
  const key = JSON.stringify([
    overview,
    pagedHistory,
    taskIds && [...new Set(taskIds)].sort(),
    checkpointMetadata,
  ])
  let variants = snapshotWorkspaces.get(workspace)
  const cached = variants?.get(key)?.deref()
  if (cached) return cached
  if (!variants) {
    variants = new Map()
    snapshotWorkspaces.set(workspace, variants)
  }
  let tasks: Task[]
  if (taskIds) {
    const details = new Set(taskIds)
    for (const summary of workspace.tasks) {
      if (details.has(summary.id) && summary.agentThreadId) details.add(summary.agentThreadId)
    }
    tasks = workspace.tasks.map((summary) => {
      if (!details.has(summary.id)) return wireSummary(summary, false)
      if (pagedHistory && histories.publicPagedTask) {
        let entry = pagedSummaryCache.get(summary)
        const cachedTask = checkpointMetadata ? entry?.deferred?.deref() : entry?.raw?.deref()
        if (cachedTask) return cachedTask
        const loaded = histories.publicPagedTask(summary, checkpointMetadata)
        const finalTask = checkpointMetadata ? deferTaskCheckpointPreviews(loaded) : loaded
        if (!entry) pagedSummaryCache.set(summary, (entry = {}))
        if (checkpointMetadata) entry.deferred = new WeakRef(finalTask)
        else entry.raw = new WeakRef(finalTask)
        return finalTask
      }
      const task = histories.publicTask(summary.id)
      const detail = pagedHistory ? pagedTask(task) : task
      return checkpointMetadata ? deferTaskCheckpointPreviews(detail) : detail
    })
  } else if (overview) {
    tasks = []
    for (const summary of workspace.tasks) {
      if (isFinishedDelegatedSubagent(summary)) continue
      tasks.push(wireSummary(summary, true))
    }
  } else {
    tasks = []
    for (const { summary, task } of histories.publicCompleteTasks((summary) =>
      fullTasks.get(summary)?.deref(),
    )) {
      fullTasks.set(summary, new WeakRef(task))
      tasks.push(task)
    }
  }
  const result: Workspace = { ...workspace, tasks }
  variants.set(key, new WeakRef(result))
  if (variants.size > 16) {
    const oldest = variants.keys().next().value
    if (oldest !== undefined) variants.delete(oldest)
  }
  return result
}

type OlderTurnRow = {
  id: string
  ordinal?: number
  started: string
  finished: string | null
  tokens: number | null
  changed: number
  backup: number
  pending: number
}
type TurnStatsStatements = {
  hasStats: boolean
  countStmt?: Database.Statement<[string], { count: number }>
  readStatsStmt?: Database.Statement<[string, string], OlderTurnRow>
  readRawTurnsStmt?: Database.Statement<[string], OlderTurnRow>
  writeStatStmt?: Database.Statement
  deleteStatsStmt?: Database.Statement<[string]>
}
const turnStatsCache = new WeakMap<Database.Database, TurnStatsStatements>()
function getTurnStatsStatements(db: Database.Database): TurnStatsStatements {
  let entry = turnStatsCache.get(db)
  if (!entry) {
    const hasStats = !!db
      .prepare(
        "SELECT name FROM sqlite_master WHERE name = 'conversation_turn_stats' AND type = 'table'",
      )
      .get()
    entry = { hasStats }
    if (hasStats) {
      entry.countStmt = db.prepare<[string], { count: number }>(
        'SELECT COUNT(*) AS count FROM conversation_turn_stats WHERE task_id = ?',
      )
      entry.readStatsStmt = db.prepare<[string, string], OlderTurnRow>(
        `SELECT item_id AS id, started_at AS started, finished_at AS finished, tokens,
          changed, pending, backup
        FROM conversation_turn_stats
        WHERE task_id = ? AND item_id NOT IN (SELECT value FROM json_each(?))
        ORDER BY ordinal`,
      )
    }
    turnStatsCache.set(db, entry)
  }
  return entry
}
function readRawTurnsStmt(db: Database.Database, stmts: TurnStatsStatements) {
  return (stmts.readRawTurnsStmt ??= db.prepare<[string], OlderTurnRow>(
    `SELECT item_id AS id, ordinal,
      json_extract(item.value, '$.startedAt') AS started,
      json_extract(item.value, '$.finishedAt') AS finished,
      json_extract(item.value, '$.tokens') AS tokens,
      (COALESCE(json_array_length(item.value, '$.checkpoint.files'), 0)
        + COALESCE(json_array_length(item.value, '$.checkpoint.omitted'), 0)
        + COALESCE((SELECT SUM(COALESCE(json_array_length(link.value, '$.files'), 0)
            + COALESCE(json_array_length(link.value, '$.omitted'), 0))
          FROM json_each(item.value, '$.checkpoint.linked') AS link), 0) > 0) AS changed,
      COALESCE(json_extract(item.value, '$.checkpoint.restorePending'), 0) AS pending,
      (COALESCE(json_extract(item.value, '$.checkpoint.undoBackupReviewed'), 0) = 0 AND
        (json_extract(item.value, '$.checkpoint.undone.backup') IS NOT NULL OR
         EXISTS (SELECT 1 FROM json_each(item.value, '$.checkpoint.linked') AS link
           WHERE json_extract(link.value, '$.undone.backup') IS NOT NULL))) AS backup
      FROM conversation_items AS item WHERE task_id = ? AND kind = 'turn' ORDER BY ordinal`,
  ))
}
const storedPages = new WeakMap<TaskSummary, { raw?: Task; deferred?: Task }>()
const olderBudgets = new WeakMap<object, Map<string, Task['historyTotals']>>()

/** Read only small turn facts for aggregate totals; file bodies and older messages stay in SQLite.
 * Cache while the earlier-turn summary and page ownership are unchanged during streaming. */
function olderHistoryTotals(db: Database.Database, summary: TaskSummary, page: ConversationPage) {
  const totalTurns = summary.history.turns ?? 0
  if (totalTurns === page.turns.length) return undefined
  const visible = page.turns.map((turn) => turn.id)
  const visibleSet = new Set(visible)
  const key = JSON.stringify([summary.id, visible])
  const earlier = summary.history.earlier
  const latestVisible =
    !summary.history.latestTurn || visible.includes(summary.history.latestTurn.id)
  let cached = earlier && latestVisible ? olderBudgets.get(earlier) : undefined
  if (cached?.has(key)) return cached.get(key)
  const stmts = getTurnStatsStatements(db)
  const statsCount = stmts.countStmt ? (stmts.countStmt.get(summary.id)?.count ?? -1) : -1
  let turnRows: OlderTurnRow[]
  if (stmts.hasStats && stmts.readStatsStmt && statsCount === totalTurns) {
    turnRows = stmts.readStatsStmt.all(summary.id, JSON.stringify(visible))
  } else {
    const allTurns = readRawTurnsStmt(db, stmts).all(summary.id)
    if (stmts.hasStats && !db.readonly) {
      const write = (stmts.writeStatStmt ??= db.prepare(`INSERT INTO conversation_turn_stats
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id, item_id) DO UPDATE SET
          ordinal = excluded.ordinal, started_at = excluded.started_at, finished_at = excluded.finished_at,
          tokens = excluded.tokens, changed = excluded.changed, pending = excluded.pending, backup = excluded.backup`))
      const del = (stmts.deleteStatsStmt ??= db.prepare<[string]>(
        'DELETE FROM conversation_turn_stats WHERE task_id = ?',
      ))
      db.transaction(() => {
        del.run(summary.id)
        for (const turn of allTurns)
          write.run(
            summary.id,
            turn.id,
            turn.ordinal ?? 0,
            turn.started,
            turn.finished,
            turn.tokens,
            turn.changed,
            turn.pending,
            turn.backup,
          )
      })()
    }
    turnRows = allTurns.filter((turn) => !visibleSet.has(turn.id))
  }
  let tokens: number | undefined
  let milliseconds = 0
  let hasChanges = false
  let undoBackupTurnId: string | undefined
  let pendingUndoTurnId: string | undefined
  const now = Date.now()
  for (const turn of turnRows) {
    if (turn.tokens !== null) tokens = (tokens ?? 0) + turn.tokens
    const start = Date.parse(turn.started)
    const end = turn.finished ? Date.parse(turn.finished) : now
    if (Number.isFinite(start) && Number.isFinite(end)) milliseconds += Math.max(0, end - start)
    hasChanges ||= !!turn.changed
    if (turn.pending) pendingUndoTurnId ??= turn.id
    if (turn.backup) undoBackupTurnId ??= turn.id
  }
  const totals = {
    tokens,
    milliseconds,
    hasChanges,
    undoBackupTurnId: pendingUndoTurnId ?? undoBackupTurnId,
    pendingUndoTurnId,
  }
  if (earlier && latestVisible) {
    if (!cached) olderBudgets.set(earlier, (cached = new Map()))
    cached.set(key, totals)
    if (cached.size > 16) {
      const oldest = cached.keys().next().value
      if (oldest !== undefined) cached.delete(oldest)
    }
  }
  return totals
}

/** A negotiated page never requests the task's complete history from the store. */
export function pagedSummaryTask(
  db: Database.Database,
  summary: TaskSummary,
  readPage: () => ConversationPage,
  checkpointMetadata = false,
): Task {
  let entry = storedPages.get(summary)
  const cached = checkpointMetadata ? entry?.deferred : entry?.raw
  if (cached) return cached
  const page = readPage()
  const task = {
    ...taskMetadata(summary),
    messages: page.messages,
    turns: page.turns,
    historyBefore: page.before,
    historyTotals: olderHistoryTotals(db, summary, page),
  }
  if (!entry) storedPages.set(summary, (entry = {}))
  if (checkpointMetadata) entry.deferred = task
  else entry.raw = task
  return task
}
