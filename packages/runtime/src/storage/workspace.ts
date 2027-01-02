import { UsageHubs } from './usage-hubs.js'
import { randomUUID } from 'node:crypto'
import { propagateDelegatedPermissions } from '../agents/tasks/delegation-permissions.js'
import { projectDelegatedAgents } from '../agents/tasks/delegation-state.js'
import { versionReviewedFiles } from './file-review-versions.js'
import { Conversations } from './conversations.js'
import {
  deferConversationPageCheckpoints,
  deferTurns,
} from '../http/support/checkpoint-previews.js'
import { TaskHistories, type HistoryBudget } from './task-histories.js'
import {
  compactTaskFiles,
  hasInlineTaskFileBodies,
  isInactiveTask,
  WorkspaceDocuments,
  type StoredWorkspace,
} from './workspace-documents.js'
import { ProviderActions, type ProviderAction } from './provider-actions.js'
import {
  externalGitReceiptsSchema,
  type ExternalGitReceipt,
} from '../scm/tasks/external-git-updates.js'
import { UsageTranscripts } from './usage-transcripts.js'
import { UsagePricing } from './usage-pricing.js'
import { UsageHistory } from './usage-history.js'
import { resolveScopedAgents, resolveScopedSettings, resolveTaskDefaults } from '@dovo/protocol'
import { RuntimeDefaults, validateDefaultHarness } from './runtime-defaults.js'
import { McpSecrets } from './mcp-secrets.js'
import { newSecret } from '../auth/devices.js'
import { mutableStruct, mutableArray } from '@dovo/protocol'
import {
  decode,
  decodeResult,
  SCRATCH_PROJECT_ID,
  type Bot,
  type CaptainConfig,
  type ConversationPage,
} from '@dovo/protocol'
import { migrateJiraSources } from './jira-migration.js'
import type Database from 'better-sqlite3'
import { Schema, Struct } from 'effect'
import {
  messageSchema,
  turnSchema,
  agentSchema,
  automationSchema,
  canChangeTaskCheckout,
  jiraIssueLinkSchema,
  jiraSourceSchema,
  repositorySchema,
  taskSchema,
  taskHarnessSchema,
  latestCompletedTaskTurn,
  formatProofSummary,
  lockedTaskProvider,
  resolveTaskAgent,
  invokedBotId,
  taskResources,
  permissionPolicyWithinCeiling,
  planModeRequested,
  taskFamilyIds,
  taskFamilyWorking,
  nativeAgentWorking,
  taskSearchHitLimit,
  taskSearchNeedle,
  taskSearchOrder,
  type TaskSearchScope,
  workspaceSchema,
  patchSchema,
  summarizeTask,
  summarizeTaskHistory,
  taskHistorySummarySchema,
  taskMetadataSchema,
  taskHistorySummaryVersion,
  taskMetadata,
  compactConversationPages,
  conversationPage,
  type Attachment,
  type TaskHarness,
  type Workspace,
  type WorkspacePatch,
  type Task,
  type TaskMetadata,
  type TaskSummary,
  type WorkspaceSummary,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import {
  reconcileWorkspaceEdit,
  workspaceDraftConsumed,
  workspaceRecoverySchema,
  type WorkspaceRecovery,
} from '@dovo/protocol'
const rowSchema = mutableStruct({
  value: Schema.String,
})
const nullableRowSchema = mutableStruct({ value: Schema.NullOr(Schema.String) })
/** Durable proof of an accepted answer. `prompt` identifies the exact question it answered. */
export type QuestionResponseReceipt = {
  id: string
  fingerprint: string
  attachments?: Attachment[]
  prompt?: string
}
const collectionSchemas = {
  agents: agentSchema,
  repositories: repositorySchema,
  tasks: taskSchema,
  automations: automationSchema,
  jiraSources: jiraSourceSchema,
  jiraIssueLinks: jiraIssueLinkSchema,
} as const
function validatedItems<S extends Schema.Codec<unknown, unknown>>(
  schema: S,
  items: unknown,
  old: S['Type'][],
): S['Type'][] {
  if (items === old) return old
  const known = new Map<unknown, S['Type']>(old.map((item) => [item, item]))
  return decode(Schema.Array(Schema.Unknown), items).map(
    (item) => known.get(item) ?? decode(schema, item),
  )
}
const metadataKeys = Object.keys(taskMetadataSchema.fields).filter(
  (key): key is keyof TaskMetadata => Object.hasOwn(taskMetadataSchema.fields, key),
)
const pickedMetadataSchemas = new Map<string, Schema.Codec<Partial<TaskMetadata>, unknown>>()
function pickedMetadataSchema(keys: readonly (keyof TaskMetadata)[]) {
  const cacheKey = keys.join('\0')
  let schema = pickedMetadataSchemas.get(cacheKey)
  if (!schema) {
    schema = taskMetadataSchema.mapFields(Struct.pick(keys)) as unknown as Schema.Codec<
      Partial<TaskMetadata>,
      unknown
    >
    if (pickedMetadataSchemas.size < 256) pickedMetadataSchemas.set(cacheKey, schema)
  }
  return schema
}
type History = Pick<Task, 'messages' | 'turns'>
/** One workspace update. A summary keeps its stored history; a complete task replaces it. */
export type WorkspaceDraft = Omit<Workspace, 'tasks'> & { tasks: (TaskSummary | Task)[] }
/** What one update committed. `histories` holds complete tasks, before and after, only where the
 * update wrote history; every other task changed metadata at most. */
export interface WorkspaceChange {
  before: WorkspaceSummary
  after: WorkspaceSummary
  histories: ReadonlyMap<string, { before?: Task; after: Task }>
}
const incomplete = (id: string) =>
  new Error(
    `History for ${id} is incomplete. Restore the runtime database from a backup before continuing.`,
  )
function withHistory(summary: TaskSummary, history: History): Task {
  return {
    ...taskMetadata(summary),
    messages: history.messages,
    ...(history.turns !== undefined ? { turns: history.turns } : {}),
  }
}
function withoutHistory(task: TaskSummary | TaskMetadata): TaskMetadata {
  return 'history' in task ? taskMetadata(task) : task
}
function storedMetadata({ messages: _messages, turns: _turns, ...metadata }: Task): TaskMetadata {
  return metadata
}
/** Loads the stored workspace. A document written by another version, or one that a tightened
 * limit now rejects, must not stop the runtime: keep a full copy, then load every entry that
 * still validates. Entries left out stay recoverable from that copy. Version 2 and 3 tasks carry
 * empty histories here; version 1 tasks still embed theirs. */
function loadStoredWorkspace(db: Database.Database, stored: StoredWorkspace): Workspace {
  const parsed = stored.workspace
  const strict = decodeResult(workspaceSchema, parsed)
  if (strict.success) return strict.data
  const backupId = `workspace-backup:${new Date().toISOString()}`
  db.prepare('INSERT OR REPLACE INTO documents VALUES (?, ?)').run(backupId, stored.raw)
  const source = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  const repaired: Record<string, unknown> = { ...source }
  const omitted: string[] = []
  const omittedTasks: Record<string, string> = {}
  for (const [key, schema] of Object.entries(collectionSchemas)) {
    const items = source[key]
    if (!Array.isArray(items)) continue
    repaired[key] = items.flatMap((item, index) => {
      const result = decodeResult(schema, item)
      if (result.success) return [result.data]
      omitted.push(`${key}[${index}]`)
      if (key === 'tasks') {
        const [id, row] = [...stored.taskRows][index] ?? []
        if (id !== undefined && row !== undefined) omittedTasks[id] = row
      }
      return []
    })
  }
  // Version 3 task metadata lives outside the document; keep omitted rows beside its copy.
  if (Object.keys(omittedTasks).length)
    db.prepare('INSERT OR REPLACE INTO documents VALUES (?, ?)').run(
      `${backupId}:tasks`,
      JSON.stringify(omittedTasks),
    )
  const recovered = decodeResult(workspaceSchema, repaired)
  if (!recovered.success)
    throw new Error(
      `The stored workspace could not be loaded. A copy was kept as ${backupId}. ${recovered.error.message}`,
    )
  console.error(
    `Loaded the workspace without ${omitted.length} unreadable ${omitted.length === 1 ? 'entry' : 'entries'} (${omitted.join(', ')}). The original is kept as ${backupId}.`,
  )
  return recovered.data
}
/** A stored history summary that agrees with its row's counts, or undefined to derive it again. */
function storedHistorySummary(
  raw: string | undefined,
  task: Task,
  counts: { messages: number; turns: number },
) {
  if (!raw) return undefined
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  const result = decodeResult(
    mutableStruct({
      version: Schema.Literal(taskHistorySummaryVersion),
      history: taskHistorySummarySchema,
    }),
    value,
  )
  if (!result.success) return undefined
  const history = result.data.history
  return history.messages === counts.messages &&
    (history.turns ?? 0) === counts.turns &&
    (history.turns === undefined) === (task.turns === undefined)
    ? history
    : undefined
}
export interface WorkspaceStoreOptions {
  /** Complete histories kept in memory, least recently used first out. */
  historyBudget?: Partial<HistoryBudget>
  runtimeId?: string
}
/** The runtime workspace. Memory holds task summaries: metadata and bounded facts about each
 * history. `task(id)` and `updateTaskHistory` read and write a complete conversation through a
 * bounded cache over `conversation_items`; nothing else loads history. */
export class WorkspaceStore {
  private readonly runtimeId?: string
  private readonly secrets: McpSecrets
  private readonly runtimeDefaults: RuntimeDefaults
  private workspace: WorkspaceSummary
  private readonly conversations: Conversations
  private readonly histories: TaskHistories
  private readonly documents: WorkspaceDocuments
  /** Version 1 documents still embed histories; the first write moves them to SQLite rows. */
  private seedHistory = true
  /** Complete version 1 tasks, held only until that first write. */
  private seed?: ReadonlyMap<string, Task>
  /** Version 1 and 2 documents are rewritten as normalized version 3 task rows. */
  private rewriteDocuments = true
  readonly providerActions: ProviderActions
  readonly usageHubs: UsageHubs
  readonly usage: UsageHistory
  readonly usagePricing: UsagePricing
  readonly usageTranscripts = new UsageTranscripts()
  private revision = 0
  private transactionDepth = 0
  private deletingRepositories = new Map<string, symbol>()
  private readonly commitListeners = new Set<
    (before: WorkspaceSummary, after: WorkspaceSummary) => void
  >()
  /** Execution side effects run only after the outermost transaction commits. */
  onCommitted(listener: (before: WorkspaceSummary, after: WorkspaceSummary) => void) {
    this.commitListeners.add(listener)
    return () => this.commitListeners.delete(listener)
  }
  private committed(before: WorkspaceSummary) {
    if (this.transactionDepth || before === this.workspace) return
    this.documents.committed()
    for (const listener of this.commitListeners) {
      try {
        listener(before, this.workspace)
      } catch (error) {
        console.error('Workspace commit listener failed', error)
      }
    }
  }
  /** Bump the snapshot revision after an auxiliary SQLite store changes outside `workspace`. */
  bumpRevision() {
    this.revision++
    for (const listener of this.commitListeners) {
      try {
        listener(this.workspace, this.workspace)
      } catch (error) {
        console.error('Workspace revision listener failed', error)
      }
    }
  }
  private projected?: { revision: number; workspace: WorkspaceSummary }
  private readonly publicTasks = new WeakMap<TaskSummary, WeakRef<Task>>()
  private readonly validatedSummaries = new WeakMap<object, TaskSummary>()
  /** Paths and Git evidence stay on the runtime that observed the operation. */
  externalGitReceipts(taskId: string): ExternalGitReceipt[] {
    const row = decode(
      Schema.UndefinedOr(rowSchema),
      this.db.prepare('SELECT value FROM documents WHERE id = ?').get(`external-push:${taskId}`),
    )
    return row ? decode(externalGitReceiptsSchema, JSON.parse(row.value)) : []
  }
  saveExternalGitReceipts(taskId: string, receipts: readonly ExternalGitReceipt[]) {
    if (!receipts.length || !this.workspace.tasks.some((task) => task.id === taskId)) return
    const keys = new Set<string>()
    const distinct = [...receipts, ...this.externalGitReceipts(taskId)].filter((receipt) => {
      const key = JSON.stringify([receipt.repositoryIdentity, receipt.branch, receipt.sha])
      if (keys.has(key)) return false
      keys.add(key)
      return true
    })
    this.db
      .prepare('INSERT OR REPLACE INTO documents (id, value) VALUES (?, ?)')
      .run(`external-push:${taskId}`, JSON.stringify(distinct.slice(0, 40)))
  }
  /** Host-local inventory survives thread deletion and changes to the worktree folder. */
  managedWorktrees(common: string): string[] {
    const row = decode(
      Schema.UndefinedOr(rowSchema),
      this.db.prepare('SELECT value FROM documents WHERE id = ?').get(`worktrees:${common}`),
    )
    return row ? decode(mutableArray(Schema.String), JSON.parse(row.value)) : []
  }
  rememberWorktree(common: string, path: string) {
    const paths = this.managedWorktrees(common)
    if (paths.includes(path)) return
    this.db
      .prepare('INSERT OR REPLACE INTO documents (id, value) VALUES (?, ?)')
      .run(`worktrees:${common}`, JSON.stringify([...paths, path]))
  }
  saveWorktreeHead(taskId: string, common: string, branch: string | undefined, sha: string) {
    this.db
      .prepare('INSERT OR REPLACE INTO documents(id,value) VALUES(?,?)')
      .run('worktree-head:' + taskId, JSON.stringify({ common, branch, sha }))
  }
  worktreeHead(taskId: string, common: string) {
    const row = this.db
      .prepare('SELECT value FROM documents WHERE id=?')
      .pluck()
      .get('worktree-head:' + taskId)
    if (typeof row !== 'string') return
    const head = decode(
      Schema.Struct({
        common: Schema.String,
        branch: Schema.optional(Schema.String),
        sha: Schema.String,
      }),
      JSON.parse(row),
    )
    if (head.common === common && /^[a-f0-9]{40,64}$/.test(head.sha)) return head
  }
  forgetWorktreeHead(taskId: string) {
    this.db.prepare('DELETE FROM documents WHERE id=?').run('worktree-head:' + taskId)
  }
  pendingCleanup(common: string, path: string) {
    const value = this.db
      .prepare('SELECT value FROM documents WHERE id=?')
      .pluck()
      .get('worktree-cleanup:' + JSON.stringify([common, path]))
    return typeof value === 'string' ? value : undefined
  }
  saveCleanup(common: string, path: string, value: string) {
    this.db
      .prepare('INSERT OR REPLACE INTO documents (id,value) VALUES (?,?)')
      .run('worktree-cleanup:' + JSON.stringify([common, path]), value)
  }
  forgetWorktree(common: string, path: string) {
    this.db
      .prepare('DELETE FROM documents WHERE id=?')
      .run('worktree-cleanup:' + JSON.stringify([common, path]))
    this.db
      .prepare('INSERT OR REPLACE INTO documents (id, value) VALUES (?, ?)')
      .run(
        `worktrees:${common}`,
        JSON.stringify(this.managedWorktrees(common).filter((item) => item !== path)),
      )
  }
  constructor(
    private readonly db: Database.Database,
    private onUpdate?: (change: WorkspaceChange) => void,
    options: WorkspaceStoreOptions = {},
  ) {
    this.runtimeId = options.runtimeId
    this.conversations = new Conversations(db)
    this.histories = new TaskHistories(
      db,
      () =>
        new Set(
          this.workspace.tasks.filter((task) => task.status === 'running').map((task) => task.id),
        ),
      options.historyBudget,
    )
    this.documents = new WorkspaceDocuments(db)
    this.providerActions = new ProviderActions(db)
    this.providerActions.recover()
    this.usageHubs = new UsageHubs(db)
    this.usage = new UsageHistory(db)
    this.usagePricing = new UsagePricing(db)
    this.runtimeDefaults = new RuntimeDefaults(db)
    const keyRow = db.prepare('SELECT value FROM documents WHERE id = ?').get('mcp-projection-key')
    const key = keyRow ? decode(rowSchema, keyRow).value : newSecret()
    if (!keyRow) db.prepare('INSERT INTO documents VALUES (?, ?)').run('mcp-projection-key', key)
    this.secrets = new McpSecrets(key)
    const stored = this.documents.read()
    const loaded: Workspace = stored
      ? loadStoredWorkspace(db, stored)
      : {
          version: 1,
          agents: [],
          repositories: [],
          tasks: [],
          automations: [],
          runtimeAddress: '',
        }
    this.documents.preserveUnreadableTasks(stored, loaded.tasks)
    this.seedHistory = !stored || stored.version === 1
    this.rewriteDocuments = stored?.version !== 3
    this.workspace = { ...loaded, tasks: this.loadSummaries(stored, loaded.tasks) }
    if (stored && stored.version !== 1) this.verifyHistoryCounts()
    this.backfillUsage(!stored)
    this.update((w) => ({
      ...w,
      tasks: w.tasks
        .filter((task) => !task.example)
        .map((task) => this.recoverNativeWorkers(task, w.agents))
        // Older branch switching wrote checkoutBranch to untouched local drafts.
        // That metadata is not a prepared checkout and must not lock the picker.
        .map((task) =>
          task.execution !== 'worktree' &&
          task.checkoutBranch &&
          canChangeTaskCheckout({ ...task, checkoutBranch: undefined })
            ? { ...task, checkoutBranch: undefined }
            : task,
        )
        .map((task) => this.recoverInterrupted(task)),
    }))
  }
  private recoverNativeWorkers(task: TaskSummary, agents: Workspace['agents']): TaskSummary {
    const harness = resolveTaskAgent(task, agents)
    const externalOpenCode = harness?.provider === 'opencode' && !!harness.endpoint.trim()
    const now = new Date().toISOString()
    const subagents = task.subagents?.map((agent) => {
      if (agent.source === 'dovo') return agent
      if (!nativeAgentWorking(agent)) return { ...agent, sessionLive: false }
      if (agent.provider === 'opencode' && (agent.externalSession || externalOpenCode))
        return { ...agent, status: 'unknown' as const, externalSession: true as const }
      return {
        ...agent,
        sessionLive: false,
        status: 'stopped' as const,
        finishedAt: now,
        result: 'The runtime restarted before this native child finished.',
        completion: agent.completion === 'disposed' ? ('disposed' as const) : ('pending' as const),
        completionId: `native-result:${agent.provider}:${agent.sessionId}:${agent.id}:${agent.startedAt}`,
      }
    })
    const session = task.sessionId
    if (
      !externalOpenCode ||
      !session ||
      (!task.activeRunId && task.status !== 'running') ||
      subagents?.some(
        (worker) =>
          worker.externalSession && worker.sessionId === session && nativeAgentWorking(worker),
      )
    )
      return { ...task, subagents }
    return {
      ...task,
      subagents: [
        ...(subagents ?? []).filter(
          (worker) => worker.id !== session || worker.sessionId !== session,
        ),
        {
          id: session,
          sessionId: session,
          externalSession: true,
          sessionLive: true,
          provider: 'opencode',
          name: 'OpenCode session',
          status: 'unknown',
          startedAt: task.history.latestTurn?.startedAt ?? now,
          updatedAt: now,
        },
      ],
    }
  }
  /** Restart recovery. Only interrupted turns need their task's history. */
  private recoverInterrupted(task: TaskSummary): TaskSummary | Task {
    const latest = task.history.latestTurn
    if (task.runPhase === 'finalizing' && latest?.finishedAt && latest.status !== 'running') {
      const complete = this.complete(task)
      return {
        ...complete,
        status:
          latest.status === 'completed'
            ? 'review'
            : latest.status === 'cancelled'
              ? 'cancelled'
              : 'failed',
        runPhase: 'finalizing',
        runAttempt: task.runAttempt && { ...task.runAttempt, providerStartup: undefined },
        activeRunId: undefined,
        activity: undefined,
        queuePaused: true,
        restartRecovery: { kind: 'turn', automatic: !task.queuePaused },
        error:
          'The agent finished before the runtime stopped. Change capture was interrupted; review the working tree before continuing.',
        turns: complete.turns?.map((turn) =>
          turn.id === latest.id && turn.checkpoint && !turn.checkpoint.after
            ? {
                ...turn,
                checkpoint: {
                  ...turn.checkpoint,
                  error: 'Runtime stopped before change capture finished.',
                },
              }
            : turn,
        ),
      }
    }
    if (task.status === 'running') {
      const complete = this.complete(task)
      const queued = task.runPhase === 'preparing' && !task.runAttempt && !!task.queue?.length
      const uncertain = this.providerActions.uncertain(task.id, task.activeRunId)
      return {
        ...complete,
        status: 'failed',
        activeRunId: undefined,
        runPhase: undefined,
        runAttempt: task.runAttempt && { ...task.runAttempt, providerStartup: undefined },
        preparation: undefined,
        activity: undefined,
        restartRecovery: {
          kind: queued ? 'queue' : 'turn',
          automatic: !queued && !task.queuePaused && !uncertain,
          ...(task.runPhase === 'preparing' &&
          task.activeRunId &&
          !task.runAttempt &&
          !queued &&
          !task.queuePaused &&
          !uncertain &&
          this.providerActions.state('start:' + task.activeRunId) === 'pending' &&
          complete.messages[0]?.source?.kind === 'automation' &&
          !complete.turns?.length
            ? { pendingSetupId: task.activeRunId }
            : {}),
        },
        queuePaused: true,
        turns: complete.turns?.map((turn) =>
          turn.status === 'running'
            ? {
                ...turn,
                status: 'failed',
                finishedAt: new Date().toISOString(),
                error: 'Runtime stopped during this turn',
                checkpoint: turn.checkpoint
                  ? {
                      ...turn.checkpoint,
                      error: 'Runtime stopped before the after snapshot was captured.',
                    }
                  : undefined,
              }
            : turn,
        ),
        error: uncertain
          ? 'A provider action was not confirmed before the runtime stopped. Review the provider session before resuming.'
          : 'Runtime stopped while this task was running. Resume to continue.',
      }
    }
    if (task.activeRunId && (task.status === 'failed' || task.status === 'cancelled'))
      // This marker belonged to the previous runtime's execution, not a resumable
      // live owner. Keep the failure, history and uncertain provider receipts, and
      // require manual continuation rather than replaying its queued input.
      return {
        ...task,
        activeRunId: undefined,
        runPhase: undefined,
        preparation: undefined,
        activity: undefined,
        queuePaused: true,
        restartRecovery:
          task.status === 'failed' && task.restartRecovery
            ? { ...task.restartRecovery, automatic: false }
            : undefined,
      }
    const settled = task.activeRunId ? { ...task, activeRunId: undefined } : task
    return settled.queue?.length
      ? {
          ...settled,
          restartRecovery:
            settled.restartRecovery ??
            (!settled.queuePaused ? { kind: 'queue', automatic: false } : undefined),
          queuePaused: true,
        }
      : settled
  }
  /** Version 3 rows carry each history summary. Earlier documents, and rows written before
   * summaries were stored, derive it once from that task's complete history. */
  private loadSummaries(stored: StoredWorkspace | undefined, loaded: Task[]): TaskSummary[] {
    if (!stored) return []
    // Legacy examples may share an ID with a real task; they are removed on the first write.
    const real = new Set(loaded.filter((task) => !task.example).map((task) => task.id))
    const tasks = loaded.filter((task) => !task.example || !real.has(task.id))
    if (stored.version === 1) {
      this.seed = new Map(tasks.map((task) => [task.id, task]))
      return tasks.map(summarizeTask)
    }
    return tasks.map((task) => {
      const counts = stored.historyCounts?.[task.id]
      if (!counts) throw incomplete(task.id)
      const metadata = storedMetadata(task)
      const history = storedHistorySummary(stored.historySummaries.get(task.id), task, counts)
      if (history) return { ...metadata, history }
      this.rewriteDocuments = true
      return summarizeTask(
        this.histories.load({
          ...metadata,
          history: {
            messages: counts.messages,
            ...(task.turns !== undefined ? { turns: counts.turns } : {}),
          },
        }),
      )
    })
  }
  /** One aggregate query keeps startup fail-closed without reading any history. */
  private verifyHistoryCounts() {
    const counts = this.histories.counts()
    for (const task of this.workspace.tasks) {
      const stored = counts.get(task.id) ?? { messages: 0, turns: 0 }
      if (stored.messages !== task.history.messages || stored.turns !== (task.history.turns ?? 0))
        throw incomplete(task.id)
    }
  }
  /** Usage records began after histories existed; record those once, one task at a time. */
  private backfillUsage(empty: boolean) {
    if (this.db.prepare('SELECT 1 FROM documents WHERE id = ?').get('usage-history-backfill'))
      return
    this.db.transaction(() => {
      if (!empty)
        for (const task of this.workspace.tasks)
          if (!task.example && task.history.turns)
            this.usage.record([this.loadComplete(task)], new Map())
      this.db.prepare('INSERT INTO documents VALUES (?, ?)').run('usage-history-backfill', 'done')
    })()
  }
  acceptQuestionResponse(
    taskId: string,
    response: QuestionResponseReceipt,
    action: ProviderAction,
  ) {
    this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO question_responses (id,task_id,fingerprint,attachments,prompt) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
        )
        .run(
          response.id,
          taskId,
          response.fingerprint,
          JSON.stringify(response.attachments ?? []),
          response.prompt ?? null,
        )
      this.providerActions.record(action)
    })()
  }
  /** Task summaries and the rest of the workspace. No conversation history. */
  get(): WorkspaceSummary {
    return this.workspace
  }
  /** Tasks whose durable records this runtime preserved but could not load: version 2 and 3 rows,
   * and version 1 tasks kept in the migration backup. Cleanup keeps their files and sandboxes
   * until the task loads again or is deleted. A deletion stays authoritative. */
  unreadableTaskIds(): readonly string[] {
    const version1 = this.documents.unreadableVersion1()
    if (!version1.length) return this.documents.unreadable()
    const loaded = new Set(this.workspace.tasks.map((task) => task.id))
    return [
      ...this.documents.unreadable(),
      ...version1.filter((id) => !loaded.has(id) && !this.wasTaskDeleted(id)),
    ]
  }
  wasTaskDeleted(id: string) {
    return !!this.db
      .prepare('SELECT 1 FROM documents WHERE id=?')
      .get(`workspace-deleted:tasks:${id}`)
  }
  /** Enclosing writes must share this boundary so a rollback restores the live snapshot too.
   * Updates remain synchronously visible to other operations inside the transaction. Cached
   * histories are keyed by the summaries they were written for, so rolled-back histories are
   * never served again. */
  transaction<T>(fn: () => T): T {
    const workspace = this.workspace
    const revision = this.revision
    const seedHistory = this.seedHistory
    const seed = this.seed
    const rewriteDocuments = this.rewriteDocuments
    const projected = this.projected
    this.transactionDepth++
    let succeeded = false
    try {
      const result = this.db.transaction(fn)()
      succeeded = true
      return result
    } catch (error) {
      this.workspace = workspace
      this.revision = revision
      this.seedHistory = seedHistory
      this.seed = seed
      this.rewriteDocuments = rewriteDocuments
      this.projected = projected
      this.conversations.clearCaches()
      throw error
    } finally {
      this.transactionDepth--
      if (succeeded) this.committed(workspace)
    }
  }
  removeAgent(id: string) {
    const agent = this.workspace.agents.find((entry) => entry.id === id)
    if (!agent) return
    if (
      this.workspace.automations.some((flow) => flow.nodes.some((node) => node.data.agentId === id))
    )
      throw new HttpError(
        409,
        'Choose another configuration in automations before deleting this one',
      )
    if (
      this.workspace.tasks.some(
        (task) =>
          task.agentId === id &&
          (task.status === 'running' || task.subagents?.some(nativeAgentWorking)),
      )
    )
      throw new HttpError(409, 'Stop running threads before deleting their configuration')
    const harness = decode(taskHarnessSchema, agent)
    this.update((workspace) => ({
      ...workspace,
      agents: workspace.agents.filter((entry) => entry.id !== id),
      tasks: workspace.tasks.map((task) =>
        task.agentId === id ? { ...task, agentId: '', harness: task.harness ?? harness } : task,
      ),
      repositories: workspace.repositories.map((repository) => ({
        ...repository,
        templates: repository.templates?.map((template) =>
          template.agentId === id
            ? { ...template, agentId: undefined, harness: template.harness ?? harness }
            : template,
        ),
      })),
    }))
  }
  /** The client projection of task summaries, with MCP secrets replaced by references. */
  publicWorkspace(): WorkspaceSummary {
    if (this.projected?.revision !== this.revision) {
      this.projected = {
        revision: this.revision,
        workspace: this.secrets.public(this.workspace) as WorkspaceSummary,
      }
    }
    return this.projected.workspace
  }
  /** One complete task for a client. Its identity is stable while the task is unchanged. */
  publicTask(id: string): Task {
    const summary = this.publicWorkspace().tasks.find((task) => task.id === id)
    if (!summary) throw new HttpError(404, 'Task not found')
    const complete = this.task(id)
    const cached = this.publicTasks.get(summary)?.deref()
    if (cached?.messages === complete.messages && cached.turns === complete.turns) return cached
    const task = withHistory(summary, complete)
    this.publicTasks.set(summary, new WeakRef(task))
    return task
  }
  /** Complete public tasks, read one at a time and not retained by the store. For clients that
   * predate paged history; `reuse` returns a task built earlier for the same summary. */
  *publicCompleteTasks(reuse?: (summary: TaskSummary) => Task | undefined) {
    const committedTasks = new Map(this.workspace.tasks.map((task) => [task.id, task]))
    for (const summary of this.publicWorkspace().tasks) {
      const reused = reuse?.(summary)
      if (reused) {
        yield { summary, task: reused }
        continue
      }
      const committed = committedTasks.get(summary.id)
      if (!committed) continue
      yield { summary, task: withHistory(summary, this.loadComplete(committed)) }
    }
  }
  publicValue(value: unknown) {
    return this.secrets.public(value)
  }
  restoreSecrets(value: unknown) {
    return this.secrets.restoreFrom(value, [this.workspace, this.runtimeDefaults.peek()])
  }
  projectSettings(repositoryId?: string) {
    return resolveScopedSettings(
      this.runtimeDefaults.peek(),
      this.workspace.repositories.find((repo) => repo.id === repositoryId),
    )
  }
  taskResources(
    task: Parameters<typeof taskResources>[0],
    agent?: Parameters<typeof taskResources>[3],
  ) {
    return taskResources(
      task,
      { ...this.workspace, runtimeId: this.runtimeId },
      this.runtimeDefaults.peek(),
      agent,
    )
  }
  /** An ordinary mention copies the source thread. Only an explicit call runs as the target Bot. */
  botDesktopOwner(task: TaskMetadata) {
    const botId = task.bot ? task.id : (task.botJob?.botId ?? invokedBotId(task, this.runtimeId))
    if (!botId) return undefined
    const owner = task.bot ? task : this.workspace.tasks.find((candidate) => candidate.id === botId)
    if (!owner?.bot || owner.replica || owner.archivedAt) return 'unavailable'
    if (!owner.bot.desktop) return undefined
    if (!this.runtimeId) return 'unavailable'
    return { runtimeId: this.runtimeId, botId }
  }
  taskAgent(task: TaskMetadata) {
    // ID-only legacy tasks still follow their saved agent after scoped presets replace the picker.
    return (
      resolveTaskAgent(task, this.workspace.agents) ??
      resolveTaskAgent(task, this.agentsFor(task.repositoryId))
    )
  }
  agentsFor(repositoryId?: string) {
    return resolveScopedAgents(
      this.runtimeDefaults.peek(),
      this.workspace.repositories.find((repo) => repo.id === repositoryId),
      this.workspace.agents,
    )
  }
  version() {
    return this.revision
  }
  /** Validates changed task metadata only. Summaries keep their history facts; tasks given as
   * complete tasks arrive here without their history, which is validated separately. */
  private validateTasks(
    items: unknown,
    old: readonly TaskSummary[],
  ): (TaskSummary | TaskMetadata)[] {
    if (items === old) return [...old]
    const list = Array.isArray(items) ? items : decode(Schema.Array(Schema.Unknown), items)
    let known: Map<string, TaskSummary> | undefined
    let committed: Map<string, TaskSummary['history']> | undefined
    const sameBase = old === this.workspace.tasks
    return list.map((value, index): TaskSummary | TaskMetadata => {
      const samePos = old[index]
      if (samePos !== undefined && value === samePos) return samePos
      if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string')
        return decode(taskMetadataSchema, value)
      const previous =
        samePos?.id === value.id
          ? samePos
          : (known ??= new Map(old.map((task) => [task.id, task]))).get(value.id)
      if (previous && value === previous) return previous
      const candidate = decode(Schema.Record(Schema.String, Schema.Unknown), value)
      const stored =
        sameBase && samePos?.id === value.id
          ? samePos.history
          : (committed ??= new Map(
              this.workspace.tasks.map((task) => [task.id, task.history]),
            )).get(value.id)
      const history = stored && candidate.history === stored ? stored : undefined
      // Projections of an unchanged summary keep their identity across revisions.
      const memo = history && this.validatedSummaries.get(value)
      if (memo && memo.history === history) return memo
      let metadata: TaskMetadata
      if (!previous) metadata = decode(taskMetadataSchema, value)
      else {
        const keys = metadataKeys.filter((key) => candidate[key] !== previous[key])
        if (keys.length === 0) metadata = taskMetadata(previous)
        else {
          const patch: Record<string, unknown> = {}
          for (const key of keys) patch[key] = candidate[key]
          const changed = decode(pickedMetadataSchema(keys), patch)
          metadata = { ...taskMetadata(previous), ...changed }
        }
      }
      if (!history) return metadata
      const summary = { ...metadata, history }
      this.validatedSummaries.set(value, summary)
      return summary
    })
  }
  /** Validate changed entities only; immutable, already validated values remain shared. */
  private validateWorkspace(value: unknown, previous: WorkspaceSummary | undefined) {
    const candidate = decode(Schema.Record(Schema.String, Schema.Unknown), value)
    const collection = <S extends Schema.Codec<unknown, unknown>>(
      schema: S,
      items: unknown,
      old: S['Type'][],
    ): S['Type'][] => {
      return validatedItems(schema, items, old)
    }
    const shell =
      previous && candidate.version === 1 && typeof candidate.runtimeAddress === 'string'
        ? { version: 1 as const, runtimeAddress: candidate.runtimeAddress }
        : decode(workspaceSchema, {
            ...candidate,
            agents: [],
            repositories: [],
            tasks: [],
            automations: [],
            jiraSources: undefined,
            jiraIssueLinks: undefined,
            planLimits: undefined,
          })
    return {
      ...shell,
      agents: collection(agentSchema, candidate.agents, previous?.agents ?? []),
      repositories: collection(
        repositorySchema,
        candidate.repositories,
        previous?.repositories ?? [],
      ),
      tasks: this.validateTasks(candidate.tasks, previous?.tasks ?? []),
      automations: collection(automationSchema, candidate.automations, previous?.automations ?? []),
      jiraSources:
        candidate.jiraSources === previous?.jiraSources
          ? previous?.jiraSources
          : candidate.jiraSources === undefined
            ? undefined
            : decode(
                Schema.required(workspaceSchema.fields.jiraSources.schema),
                candidate.jiraSources,
              ),
      jiraIssueLinks:
        candidate.jiraIssueLinks === previous?.jiraIssueLinks
          ? previous?.jiraIssueLinks
          : candidate.jiraIssueLinks === undefined
            ? undefined
            : decode(
                Schema.required(workspaceSchema.fields.jiraIssueLinks.schema),
                candidate.jiraIssueLinks,
              ),
      planLimits:
        candidate.planLimits === previous?.planLimits
          ? previous?.planLimits
          : candidate.planLimits === undefined
            ? undefined
            : decode(
                Schema.required(workspaceSchema.fields.planLimits.schema),
                candidate.planLimits,
              ),
    }
  }
  private taskWatchLifecycle?: (
    tasks: TaskSummary[],
    agents: WorkspaceSummary['agents'],
  ) => TaskSummary[]
  private taskSettlingGuard?: (ids: ReadonlySet<string>) => void
  setTaskSettlingGuard(guard: (ids: ReadonlySet<string>) => void) {
    this.taskSettlingGuard = guard
  }
  /** Reconcile watch cancellation and the Waiting projection inside the workspace transaction. */
  setTaskWatchLifecycle(
    reconcile: (tasks: TaskSummary[], agents: WorkspaceSummary['agents']) => TaskSummary[],
  ) {
    this.taskWatchLifecycle = reconcile
  }
  private readonly hydratedFiles = new WeakMap<
    TaskSummary,
    { stored: TaskSummary['files']; task: TaskSummary }
  >()
  /** Hydrate full file bodies for an inactive task from out-of-line storage when needed. */
  hydrateTaskFiles(summary: TaskSummary): TaskSummary {
    if (!isInactiveTask(summary) || !summary.files.length || hasInlineTaskFileBodies(summary.files))
      return summary
    const stored = this.documents.taskFiles(summary.id)
    if (!stored?.length) return summary
    const cached = this.hydratedFiles.get(summary)
    if (cached && cached.stored === stored) return cached.task
    const byPath = new Map(stored.map((file) => [file.path, file]))
    const files = summary.files.map((stub) => {
      const full = byPath.get(stub.path)
      return full
        ? {
            ...full,
            viewed: stub.viewed,
            ...(stub.changedSinceViewed !== undefined
              ? { changedSinceViewed: stub.changedSinceViewed }
              : {}),
          }
        : stub
    })
    const hydrated = { ...summary, files }
    this.hydratedFiles.set(summary, { stored, task: hydrated })
    return hydrated
  }
  /** The complete task for a committed summary, without retaining it. */
  private loadComplete(summary: TaskSummary): Task {
    const hydrated = this.hydrateTaskFiles(summary)
    const seeded = this.seed?.get(hydrated.id)
    return seeded ? withHistory(hydrated, seeded) : this.histories.load(hydrated)
  }
  /** The complete task for a summary, retained in the bounded history cache. */
  private complete(summary: TaskSummary): Task {
    const hydrated = this.hydrateTaskFiles(summary)
    const seeded = this.seed?.get(hydrated.id)
    return seeded ? withHistory(hydrated, seeded) : this.histories.get(hydrated)
  }
  /** Commits a workspace change. Tasks given as summaries keep their stored history; complete
   * tasks replace it, and are the only histories this update reads or writes. */
  update(
    fn: (workspace: WorkspaceSummary) => WorkspaceDraft,
    submission?: {
      taskId: string
      id: string
      fingerprint: string
      response?: QuestionResponseReceipt
    },
    action?: ProviderAction,
    options?: { preserveSettledAt?: boolean; initialModelSelectionTaskId?: string },
  ): WorkspaceSummary {
    const draft = fn(this.workspace)
    for (const [repositoryId] of this.deletingRepositories) {
      const previousTasks = new Map(this.workspace.tasks.map((task) => [task.id, task]))
      if (
        draft.tasks.some(
          (task) =>
            task.repositoryId === repositoryId &&
            previousTasks.get(task.id)?.repositoryId !== repositoryId,
        )
      )
        throw new HttpError(409, 'This project is being deleted.')
    }
    const priorList = this.workspace.tasks
    let previousTasksMap: Map<string, TaskSummary> | undefined
    const previousTaskById = (id: string, indexHint?: number): TaskSummary | undefined => {
      if (indexHint !== undefined) {
        const at = priorList[indexHint]
        if (at && at.id === id) return at
      }
      previousTasksMap ??= new Map(priorList.map((task) => [task.id, task]))
      return previousTasksMap.get(id)
    }
    const written = new Map<string, History>()
    const candidates = draft.tasks.map((task, index): TaskSummary | TaskMetadata => {
      if ('history' in task) {
        // Facts are derived from the stored history; they cannot be edited directly.
        if ('messages' in task || 'turns' in task)
          throw new Error(`Task ${task.id} mixes a summary with conversation history.`)
        if (previousTaskById(task.id, index)?.history !== task.history)
          throw new Error(`Write the complete history of task ${task.id} to change it.`)
        return task
      }
      const { messages, turns, ...metadata } = task
      written.set(task.id, { messages, ...(turns !== undefined ? { turns } : {}) })
      return metadata
    })
    const parsed = migrateJiraSources(
      this.validateWorkspace(this.restoreSecrets({ ...draft, tasks: candidates }), this.workspace),
    )
    const histories = new Map<string, History>()
    const summaries = parsed.tasks.map((task, index): TaskSummary => {
      const history = written.get(task.id)
      if (!history) {
        if (!('history' in task)) throw new Error(`Task ${task.id} has no history.`)
        return task
      }
      const previous = previousTaskById(task.id, index)
      const prior = previous && this.histories.peek(previous)
      const messages = validatedItems(messageSchema, history.messages, prior?.messages ?? [])
      const turns =
        history.turns === undefined
          ? undefined
          : validatedItems(turnSchema, history.turns, prior?.turns ?? [])
      const validated = { messages, ...(turns !== undefined ? { turns } : {}) }
      histories.set(task.id, validated)
      const historySummary = summarizeTaskHistory(validated)
      this.planModeCache.set(historySummary, planModeRequested(validated.messages))
      const latest = turns?.at(-1)
      const proof = task.proofSummary
      const summary = { ...withoutHistory(task), history: historySummary }
      if (!proof || !latest || latest.status === 'running' || proof.status === 'stale')
        return summary
      const checkpoint = latest.checkpoint
      if (
        checkpoint?.after &&
        !checkpoint.undone &&
        !checkpoint.restorePending &&
        checkpoint.after === proof.revision
      )
        return summary
      return {
        ...summary,
        proofSummary: {
          ...proof,
          status: 'stale',
          label: formatProofSummary({ ...proof, verificationState: 'stale' }),
        },
      }
    })
    // A business rule for edits only: a stored harness that a newer or older build no longer
    // supports must not keep the workspace from loading at startup.
    if (parsed.repositories !== this.workspace.repositories) {
      const previousRepos = new Map(this.workspace.repositories.map((item) => [item.id, item]))
      for (const repository of parsed.repositories) {
        const harness = repository.taskDefaults?.harness
        const previous = previousRepos.get(repository.id)
        if (harness && !isDeepStrictEqual(previous?.taskDefaults?.harness, harness))
          validateDefaultHarness(harness)
      }
    }
    let defaults: ReturnType<RuntimeDefaults['peek']> | undefined
    const getDefaults = () => (defaults ??= this.runtimeDefaults.peek())
    const agentsUnchanged = parsed.agents === this.workspace.agents
    let reposByIdMap: Map<string, (typeof parsed.repositories)[number]> | undefined
    const repoById = (id: string) =>
      (reposByIdMap ??= new Map(parsed.repositories.map((repo) => [repo.id, repo]))).get(id)
    const nextTasksList: TaskSummary[] = []
    for (let index = 0; index < summaries.length; index++) {
      let task = summaries[index]!
      if (task.example) continue
      const previous = previousTaskById(task.id, index)
      if (
        previous &&
        task === previous &&
        agentsUnchanged &&
        options?.initialModelSelectionTaskId !== task.id
      ) {
        nextTasksList.push(task)
        continue
      }
      if (
        previous &&
        task.draft !== previous.draft &&
        isDeepStrictEqual(task.draftConsumption, previous.draftConsumption)
      )
        task = { ...task, draftConsumption: undefined }
      if (task.status === 'failed') {
        if (!task.failureVersion || (previous && previous.status !== 'failed'))
          task = { ...task, failureVersion: randomUUID() }
      } else if (task.failureVersion !== undefined) task = { ...task, failureVersion: undefined }
      if (task.archived) {
        const settledAt =
          options?.preserveSettledAt && task.settledAt
            ? task.settledAt
            : previous?.archived
              ? (previous.settledAt ?? new Date().toISOString())
              : new Date().toISOString()
        if (task.settledAt !== settledAt) task = { ...task, settledAt }
      } else if (task.settledAt !== undefined) task = { ...task, settledAt: undefined }
      task = versionReviewedFiles(task, previous)
      if (
        task.sideThread &&
        [...(task.linkedCheckouts ?? []), ...(task.pendingLinkedCheckouts ?? [])].some(
          (link) => link.access !== 'read-only',
        )
      )
        throw new HttpError(403, 'Side-thread linked checkouts must be read-only.')
      if (
        task.sideThread &&
        (!previous ||
          previous.agentId !== task.agentId ||
          !isDeepStrictEqual(previous.harness, task.harness) ||
          !isDeepStrictEqual(previous.agentOverrides, task.agentOverrides) ||
          !isDeepStrictEqual(previous.draftTurnSettings, task.draftTurnSettings) ||
          previous.modelSelection !== task.modelSelection ||
          previous.modelSelectionDifficulty !== task.modelSelectionDifficulty ||
          previous.harnessCustomized !== task.harnessCustomized)
      ) {
        const childAgent = resolveTaskAgent(task, parsed.agents)
        const parent = summaries.find((entry) => entry.id === task.sideThread?.parentTaskId)
        const parentAgent = parent && resolveTaskAgent(parent, parsed.agents)
        if (
          !childAgent ||
          !permissionPolicyWithinCeiling(task.sideThread.permissionCeiling, childAgent) ||
          !parentAgent ||
          !permissionPolicyWithinCeiling(parentAgent, childAgent)
        )
          throw new HttpError(403, 'Side-thread permissions cannot exceed their parent.')
      }
      const childPermissionChanged =
        task.delegation &&
        (!previous ||
          previous.agentId !== task.agentId ||
          !isDeepStrictEqual(
            resolveTaskAgent(previous, this.workspace.agents),
            resolveTaskAgent(task, parsed.agents),
          ) ||
          !isDeepStrictEqual(previous.harness, task.harness) ||
          !isDeepStrictEqual(previous.agentOverrides, task.agentOverrides) ||
          previous.delegation?.parentTaskId !== task.delegation.parentTaskId ||
          previous.delegation?.checkoutId !== task.delegation.checkoutId)
      if (previous && task.history.messages < previous.history.messages)
        task = { ...task, historyRevision: (previous.historyRevision ?? 0) + 1 }
      if (
        !task.harness &&
        task.agentId &&
        (!previous ||
          previous.harness ||
          previous.agentId !== task.agentId ||
          previous.repositoryId !== task.repositoryId ||
          !agentsUnchanged)
      ) {
        const repository = repoById(task.repositoryId)
        const agents = resolveScopedAgents(getDefaults(), repository, parsed.agents)
        const selected = agents.find((agent) => agent.id === task.agentId)
        const scoped = resolveScopedSettings(getDefaults(), repository).agents?.some(
          (agent) => agent.id === task.agentId,
        )
        if (selected && (scoped || !parsed.agents.some((agent) => agent.id === task.agentId)))
          task = {
            ...task,
            agentName: selected.name,
            agentIcon: selected.icon,
            harness: decode(taskHarnessSchema, selected),
          }
      } else if (task.agentId && task.harness && previous?.agentId !== task.agentId) {
        const selected = resolveScopedAgents(
          getDefaults(),
          repoById(task.repositoryId),
          parsed.agents,
        ).find((agent) => agent.id === task.agentId)
        if (selected) task = { ...task, agentName: selected.name, agentIcon: selected.icon }
      }
      if (task.delegation && childPermissionChanged) {
        const parent = summaries.find((entry) => entry.id === task.delegation?.parentTaskId)
        const parentAgent = parent && resolveTaskAgent(parent, parsed.agents)
        const childAgent = resolveTaskAgent(task, parsed.agents)
        const checkout = parent?.linkedCheckouts?.find(
          (link) => link.id === task.delegation?.checkoutId,
        )
        if (
          parentAgent &&
          childAgent &&
          ((task.delegation.checkoutId && !checkout) ||
            !permissionPolicyWithinCeiling(
              parentAgent,
              childAgent,
              checkout?.access === 'read-only',
            ))
        )
          throw new HttpError(
            403,
            'Child permissions cannot exceed their parent or checkout access',
          )
      }
      const segmentChanged = previous?.harnessHandoff?.id !== task.harnessHandoff?.id
      const selectingInitialModel = options?.initialModelSelectionTaskId === task.id
      const locked =
        segmentChanged || selectingInitialModel
          ? lockedTaskProvider(task, parsed.agents)
          : previous
            ? lockedTaskProvider(previous, this.workspace.agents)
            : undefined
      const provider = resolveTaskAgent(task, parsed.agents)?.provider
      const previousInstallation = previous
        ? (resolveTaskAgent(previous, this.workspace.agents)?.acpInstallationId ?? '')
        : ''
      const nextInstallation = resolveTaskAgent(task, parsed.agents)?.acpInstallationId ?? ''
      const configChanged =
        previous &&
        (previous.agentId !== task.agentId ||
          !isDeepStrictEqual(previous.harness, task.harness) ||
          resolveTaskAgent(previous, this.workspace.agents)?.provider !== provider)
      if (locked && configChanged && provider !== locked)
        throw new HttpError(
          409,
          `This task uses ${locked}. After the first message, choose models and settings within the same provider. Create a new task to use another provider.`,
        )
      if (
        !segmentChanged &&
        !selectingInitialModel &&
        locked === 'acp' &&
        previousInstallation !== nextInstallation
      )
        throw new HttpError(
          409,
          'This thread uses a different ACP installation. Start a new task to use another agent.',
        )
      const providerLock = locked ?? lockedTaskProvider(task, parsed.agents)
      const updated =
        previous?.status === 'running' && task.status !== 'running'
          ? {
              ...task,
              subagents: task.subagents?.map((agent) =>
                agent.status === 'working' && !agent.sessionLive
                  ? {
                      ...agent,
                      status: 'unknown' as const,
                    }
                  : agent,
              ),
            }
          : task
      nextTasksList.push(
        providerLock && updated.providerLock !== providerLock
          ? {
              ...updated,
              providerLock,
            }
          : updated,
      )
    }
    let next: WorkspaceSummary = {
      ...parsed,
      tasks: nextTasksList,
    }
    const sameTaskOrder =
      next.tasks.length === this.workspace.tasks.length &&
      next.tasks.every((task, index) => task.id === this.workspace.tasks[index]?.id)
    // Collections are addressed by identity throughout the runtime. In particular,
    // duplicate tasks would merge histories while retaining incompatible manifest counts.
    for (const collection of [
      'agents',
      'repositories',
      'tasks',
      'automations',
      'jiraSources',
    ] as const) {
      if (next[collection] === this.workspace[collection]) continue
      if (collection === 'tasks' && sameTaskOrder) continue
      const ids = new Set<string>()
      for (const item of next[collection] ?? []) {
        if (ids.has(item.id)) throw new HttpError(400, `Duplicate ${collection} ID: ${item.id}`)
        ids.add(item.id)
      }
    }
    if (next.jiraIssueLinks !== this.workspace.jiraIssueLinks) {
      const issueLinks = new Set<string>()
      for (const link of next.jiraIssueLinks ?? []) {
        const key = JSON.stringify([link.sourceId, link.issueId])
        if (issueLinks.has(key))
          throw new HttpError(400, `Duplicate Jira issue link: ${link.sourceId} / ${link.issueId}`)
        issueLinks.add(key)
      }
    }
    if (next.tasks.some((task) => task.replica || task.id.startsWith('replica:')))
      throw new HttpError(400, 'Replicated threads cannot enter the execution workspace')
    next.tasks = propagateDelegatedPermissions(this.workspace, next)
    next.tasks = projectDelegatedAgents(next.tasks, next.agents)
    const nextTaskIds = sameTaskOrder ? undefined : new Set(next.tasks.map((task) => task.id))
    const removed = sameTaskOrder ? [] : priorList.filter((task) => !nextTaskIds!.has(task.id))
    const changes = new Map<string, { before?: Task; after: Task }>()
    this.db.transaction(() => {
      if (this.rewriteDocuments) {
        // Migration keeps the original document in the same transaction as its replacement.
        const old = this.db.prepare('SELECT value FROM documents WHERE id = ?').get('workspace')
        if (old)
          this.db
            .prepare('INSERT OR IGNORE INTO documents VALUES (?, ?)')
            .run(
              this.seedHistory ? 'workspace-before-history-v2' : 'workspace-before-tasks-v3',
              decode(rowSchema, old).value,
            )
      }
      if (this.taskWatchLifecycle) next.tasks = this.taskWatchLifecycle(next.tasks, next.agents)
      // Only written histories are recorded. Version 1 migration seeds every history at once.
      const recorded: Task[] = []
      const recordedBefore = new Map<string, Task>()
      for (let index = 0; index < next.tasks.length; index++) {
        const task = next.tasks[index]!
        const history = histories.get(task.id)
        const previous = previousTaskById(task.id, index)
        const before = previous && (history || this.seed) ? this.loadComplete(previous) : undefined
        const after = history
          ? withHistory(task, history)
          : this.seed?.has(task.id)
            ? this.loadComplete(task)
            : undefined
        if (!after) continue
        recorded.push(after)
        if (before) recordedBefore.set(task.id, before)
        changes.set(task.id, { before, after })
      }
      for (const task of removed) recordedBefore.set(task.id, this.loadComplete(task))
      this.conversations.record(recorded, recordedBefore, this.seedHistory)
      if (action) this.providerActions.record(action)
      // Usage records carry the title and session of each turn's task.
      const usage = [...recorded]
      const usageBefore = new Map(recordedBefore)
      for (let index = 0; index < next.tasks.length; index++) {
        const task = next.tasks[index]!
        const previous = previousTaskById(task.id, index)
        if (
          !changes.has(task.id) &&
          previous &&
          task.history.turns &&
          (previous.title !== task.title || previous.sessionId !== task.sessionId)
        ) {
          const before = this.loadComplete(previous)
          usage.push(withHistory(task, before))
          usageBefore.set(task.id, before)
        }
      }
      this.usage.record(usage, usageBefore)
      if (submission)
        this.db
          .prepare('INSERT INTO task_submissions VALUES (?, ?, ?)')
          .run(submission.taskId, submission.id, submission.fingerprint)
      if (submission?.response)
        this.db
          .prepare(
            'INSERT INTO question_responses (id,task_id,fingerprint,attachments,prompt) VALUES (?, ?, ?, ?, ?)',
          )
          .run(
            submission.response.id,
            submission.taskId,
            submission.response.fingerprint,
            JSON.stringify(submission.response.attachments ?? []),
            submission.response.prompt ?? null,
          )
      for (const { id } of removed) {
        this.providerActions.remove(id)
        this.db.prepare('DELETE FROM documents WHERE id = ?').run(`external-push:${id}`)
        this.db.prepare('DELETE FROM task_submissions WHERE task_id = ?').run(id)
        this.db.prepare('DELETE FROM question_responses WHERE task_id = ?').run(id)
        this.db.prepare('DELETE FROM queue_restore_receipts WHERE task_id = ?').run(id)
      }
      for (const collection of ['tasks', 'agents', 'repositories', 'automations'] as const) {
        if (next[collection] === this.workspace[collection]) continue
        if (collection === 'tasks' && sameTaskOrder) continue
        const retained =
          collection === 'tasks' ? nextTaskIds! : new Set(next[collection].map((item) => item.id))
        for (const item of this.workspace[collection])
          if (!retained.has(item.id))
            this.db
              .prepare('INSERT OR IGNORE INTO documents (id,value) VALUES (?,?)')
              .run(
                `workspace-deleted:${collection}:${item.id}`,
                JSON.stringify({ deletedAt: new Date().toISOString() }),
              )
      }
      let preparedTasks: TaskSummary[] | undefined
      for (let index = 0; index < next.tasks.length; index++) {
        const task = next.tasks[index]!
        const prior = sameTaskOrder ? this.workspace.tasks[index] : previousTaskById(task.id, index)
        if (
          prior &&
          isInactiveTask(prior) &&
          !isInactiveTask(task) &&
          task.files.length > 0 &&
          !hasInlineTaskFileBodies(task.files)
        ) {
          const hydrated = this.hydrateTaskFiles({ ...task, archived: true })
          if (hydrated.files !== task.files) {
            preparedTasks ??= [...next.tasks]
            preparedTasks[index] = { ...task, files: hydrated.files }
          }
        }
      }
      if (preparedTasks) next = { ...next, tasks: preparedTasks }
      this.documents.write(next, this.workspace, this.rewriteDocuments)
      let residentTasks: TaskSummary[] | undefined
      for (let index = 0; index < next.tasks.length; index++) {
        const task = next.tasks[index]!
        if (isInactiveTask(task) && hasInlineTaskFileBodies(task.files)) {
          residentTasks ??= [...next.tasks]
          residentTasks[index] = { ...task, files: compactTaskFiles(task.files) }
        }
      }
      if (residentTasks) next = { ...next, tasks: residentTasks }
      this.onUpdate?.({ before: this.workspace, after: next, histories: changes })
    })()
    this.seedHistory = false
    this.seed = undefined
    this.rewriteDocuments = false
    const committedBefore = this.workspace
    this.workspace = next
    this.revision++
    for (const { id } of removed) this.histories.forget(id)
    if (histories.size > 0) {
      let remaining = histories.size
      for (const task of next.tasks) {
        const written = histories.has(task.id) && changes.get(task.id)
        if (written) {
          this.histories.remember(task, written.after)
          if (--remaining === 0) break
        }
      }
    } else this.histories.trim()
    this.committed(committedBefore)
    return next
  }
  reserveRepositoryDeletion(repositoryId: string) {
    if (this.deletingRepositories.has(repositoryId))
      throw new HttpError(409, 'This project is already being deleted.')
    const reservation = Symbol('project deletion')
    this.deletingRepositories.set(repositoryId, reservation)
    return reservation
  }
  releaseRepositoryDeletion(repositoryId: string, reservation: symbol) {
    if (this.deletingRepositories.get(repositoryId) === reservation)
      this.deletingRepositories.delete(repositoryId)
  }
  taskDefaults(repositoryId?: string) {
    return resolveTaskDefaults(
      this.runtimeDefaults.peek(),
      this.workspace.repositories.find((repo) => repo.id === repositoryId),
    )
  }
  /** Task metadata and history facts, without reading any history. */
  taskSummary(id: string): TaskSummary {
    const task = this.workspace.tasks.find((t) => t.id === id)
    if (!task) throw new HttpError(404, 'Task not found')
    return task
  }
  private planModeCache = new WeakMap<TaskSummary['history'], boolean>()
  /** True when the latest user prompt asked for plan mode without loading full history on unchanged metadata. */
  taskPlanModeRequested(id: string): boolean {
    const summary = this.taskSummary(id)
    const cached = this.planModeCache.get(summary.history)
    if (cached !== undefined) return cached
    const retained = this.seed?.get(id) ?? this.histories.peek(summary)
    const value = planModeRequested((retained ?? this.complete(summary)).messages)
    this.planModeCache.set(summary.history, value)
    return value
  }
  /** Task summary with hydrated diff files, without reading conversation history from SQLite. */
  taskWithFiles(id: string): TaskSummary {
    return this.hydrateTaskFiles(this.taskSummary(id))
  }
  /** The complete task, including every message and turn. Reads SQLite unless the bounded
   * history cache holds it. */
  task(id: string): Task {
    return this.complete(this.taskSummary(id))
  }
  /** Read one message without materializing the conversation. */
  taskMessage(id: string, messageId: string) {
    const summary = this.taskSummary(id)
    const retained = this.seed?.get(id) ?? this.histories.peek(summary)
    return retained
      ? retained.messages.find((message) => message.id === messageId)
      : this.conversations.message(id, messageId)
  }
  /** Read one checkpoint without loading the complete conversation. */
  taskTurn(id: string, turnId: string) {
    const summary = this.taskSummary(id)
    const retained = this.seed?.get(id) ?? this.histories.peek(summary)
    return retained
      ? retained.turns?.find((turn) => turn.id === turnId)
      : this.conversations.turn(id, turnId)
  }
  /** Read completed turn records without loading the conversation. */
  completedTurns(id: string, limit: number, messageId?: string) {
    const turnId = messageId === undefined ? undefined : this.taskMessage(id, messageId)?.turnId
    return this.conversations.completedTurns(id, limit, messageId, turnId)
  }
  /** One message, with Bot context-reset exclusions, without loading the transcript. */
  contextMessage(id: string, messageId: string) {
    const summary = this.taskSummary(id)
    const resets = summary.bot?.contextResets ?? []
    const seed = this.seed?.get(id)
    if (seed && resets.length) {
      const position = seed.messages.findIndex((message) => message.id === messageId)
      if (
        resets.some((reset) => {
          const start = seed.messages.findIndex((message) => message.id === reset.afterMessageId)
          const end = seed.messages.findIndex((message) => message.id === reset.throughMessageId)
          return start >= 0 && end >= 0 && position > start && position <= end
        })
      )
        return undefined
    } else if (this.conversations.contextExcluded(id, messageId, resets)) return undefined
    return this.taskMessage(id, messageId)
  }
  /** Notification previews need the latest assistant message, including replies outside a turn. */
  latestAssistantText(id: string) {
    const seed = this.seed?.get(id)
    if (!seed) return this.conversations.latestAssistantText(id)
    for (let index = seed.messages.length - 1; index >= 0; index--) {
      const message = seed.messages[index]!
      if (message.role === 'assistant') return message.text
    }
    return undefined
  }
  /** Latest sent user messages for composer recall, independent of the visible history window. */
  composerHistory(id: string, before?: string) {
    const summary = this.taskSummary(id)
    const seed = this.seed?.get(id)
    let page: ReturnType<Conversations['recentUserMessages']>
    if (seed) {
      const end =
        before === undefined
          ? seed.messages.length
          : seed.messages.findIndex((m) => m.id === before)
      if (end < 0) return undefined
      const recent = seed.messages
        .slice(0, end)
        .filter((m) => m.role === 'user' && m.text.trim())
        .slice(-51)
      const messages = recent.slice(-50)
      page = { messages, ...(recent.length > 50 ? { before: messages[0]!.id } : {}) }
    } else page = this.conversations.recentUserMessages(id, before)
    if (!page) return undefined
    return {
      ...page,
      turns: [],
      historyRevision: summary.historyRevision,
    }
  }
  /** Attachments referenced by any committed message, without loading histories. */
  messageAttachmentIds() {
    return this.histories.attachmentIds()
  }
  /** Retained complete histories, for diagnostics and tests. */
  retainedHistories() {
    return this.histories.retained()
  }
  /** Reuse a retained committed history without loading or retaining any additional histories.
   * Otherwise read one bounded SQLite page. Undefined when the cursor no longer exists. */
  historyPage(id: string, before?: string, includeTurns = true, checkpointMetadata = false) {
    const summary = this.taskSummary(id)
    const retained = this.seed?.get(id) ?? this.histories.peek(summary)
    if (retained) {
      if (before !== undefined && !retained.messages.some((message) => message.id === before))
        return undefined
      return conversationPage(
        {
          messages: retained.messages,
          turns: includeTurns
            ? checkpointMetadata
              ? deferTurns(retained.turns)
              : retained.turns
            : undefined,
          historyRevision: summary.historyRevision,
        },
        before,
      )
    }
    return this.conversations.page(
      id,
      before,
      summary.historyRevision,
      includeTurns,
      checkpointMetadata,
    )
  }
  /** Group contiguous storage pages for the recent-history refill. */
  recentHistory(
    id: string,
    before: string | undefined,
    targetMessages: number,
    project?: (page: ConversationPage) => ConversationPage,
    checkpointMetadata = project === deferConversationPageCheckpoints,
  ) {
    const maxBytes = 1024 * 1024
    const maxPages = 25
    const read = (cursor?: string) => {
      const page = this.historyPage(id, cursor, true, checkpointMetadata)
      return page && project ? project(page) : page
    }
    const first = read(before)
    if (!first) return undefined
    const pages = [first]
    let count = first.messages.length
    let bytes = Buffer.byteLength(JSON.stringify(first))
    let cursor = first.before
    while (cursor && count < targetMessages && pages.length < maxPages && bytes < maxBytes) {
      const page = read(cursor)
      if (!page) break
      bytes += Buffer.byteLength(JSON.stringify(page))
      if (bytes > maxBytes) break
      pages.push(page)
      count += page.messages.length
      cursor = page.before
    }
    return pages.length === 1 ? first : compactConversationPages(pages.reverse())[0]
  }
  /** Defer derived search text during a run, while retaining every authoritative save.
   * Call the returned completion function after the final flush, including failure/cancellation. */
  deferHistorySearch(id: string) {
    this.taskSummary(id)
    return this.conversations.deferSearch(id)
  }
  /** Search committed histories in SQLite, ordered and bounded like `searchTaskMessages`.
   * A global search applies `scope` before its hit limit, so a filtered client keeps its hits. */
  searchHistory(query: string, id?: string, before?: string, scope?: TaskSearchScope) {
    const tasks = id ? [this.taskSummary(id)] : this.workspace.tasks
    const repositories = scope?.repositoryIds && new Set(scope.repositoryIds)
    const hitTaskIds =
      !id && (repositories || scope?.archived !== undefined)
        ? new Set(
            tasks
              .filter(
                (task) =>
                  (!repositories || repositories.has(task.repositoryId)) &&
                  (scope?.archived === undefined || !!task.archivedAt === scope.archived),
              )
              .map((task) => task.id),
          )
        : undefined
    const ordered = taskSearchOrder(tasks)
    // Keep subagents and Bot routine workers behind primary threads so they never flood global search hits.
    const ranked = id
      ? ordered
      : [
          ...ordered.filter((task) => !task.delegation?.parentTaskId && !task.botJob),
          ...ordered.filter((task) => !!task.delegation?.parentTaskId || !!task.botJob),
        ]
    const result = this.conversations.search(
      ranked.map((task) => task.id),
      taskSearchNeedle(query),
      id ? taskSearchHitLimit + 1 : taskSearchHitLimit,
      before,
      hitTaskIds,
    )
    if (!id || result.hits.length <= taskSearchHitLimit) return result
    const hits = result.hits.slice(0, taskSearchHitLimit)
    return { ...result, hits, nextBefore: hits.at(-1)!.messageId }
  }
  // Questions consumes this through its injected receipt-store contract.
  questionResponse(id: string) {
    const row = this.db
      .prepare('SELECT fingerprint AS value FROM question_responses WHERE id = ?')
      .get(id)
    return row ? decode(rowSchema, row).value : undefined
  }
  /** Prompt identity of a durable answer: undefined without a receipt, null for older receipts. */
  questionPrompt(id: string) {
    const row = this.db
      .prepare('SELECT prompt AS value FROM question_responses WHERE id = ?')
      .get(id)
    return row ? decode(nullableRowSchema, row).value : undefined
  }
  questionAttachmentIds(taskId?: string) {
    return this.db
      .prepare(`SELECT json_extract(file.value, '$.id') AS value
      FROM question_responses, json_each(question_responses.attachments) AS file
      WHERE (? IS NULL OR task_id = ?)`)
      .all(taskId ?? null, taskId ?? null)
      .map((row) => decode(rowSchema, row).value)
  }
  taskSubmission(id: string, messageId: string) {
    const row = this.db
      .prepare(
        'SELECT fingerprint AS value FROM task_submissions WHERE task_id = ? AND message_id = ?',
      )
      .get(id, messageId)
    return row ? decode(rowSchema, row).value : undefined
  }
  /** The queue change and its receipt commit together, including live-snapshot rollback. */
  applyQueueRequest(id: string, requestId: string, fingerprint: string, apply: () => void) {
    return this.transaction(() => {
      const row = this.db
        .prepare(
          'SELECT fingerprint AS value FROM queue_restore_receipts WHERE task_id = ? AND id = ?',
        )
        .get(id, requestId)
      if (row) {
        if (decode(rowSchema, row).value !== fingerprint)
          throw new HttpError(409, 'This restore ID already belongs to another request')
        return false
      }
      apply()
      this.db
        .prepare('INSERT INTO queue_restore_receipts VALUES (?, ?, ?)')
        .run(id, requestId, fingerprint)
      return true
    })
  }
  /** Updates one task's metadata. Its history is neither read nor written. */
  updateTask(
    id: string,
    fn: (task: TaskSummary) => TaskSummary,
    submission?: {
      id: string
      fingerprint: string
      response?: QuestionResponseReceipt
    },
    action?: ProviderAction,
  ) {
    this.update(
      (w) => {
        const previous = this.taskSummary(id)
        return this.replaceTask(w, previous, fn(previous))
      },
      submission ? { ...submission, taskId: id } : undefined,
      action,
    )
  }
  /** Only runtime model selection may replace the provisional lock on the first queued input. */
  commitInitialModelSelection(id: string, harness: TaskHarness) {
    this.update(
      (workspace) => {
        const task = this.taskSummary(id)
        if (
          !task.modelSelection ||
          task.history.turns ||
          task.sessionId ||
          task.runAttempt ||
          task.consumedMessageIds?.length ||
          task.delegation ||
          task.harnessHandoff
        )
          throw new HttpError(409, 'Choose Inherit, Tune or Maestro before the first turn.')
        return this.replaceTask(workspace, task, {
          ...task,
          harness,
          agentId: '',
          agentOverrides: undefined,
          harnessCustomized: true,
          modelSelection: undefined,
          modelSelectionDifficulty: undefined,
          providerLock: undefined,
        })
      },
      undefined,
      undefined,
      { initialModelSelectionTaskId: id },
    )
  }
  /** Updates one existing message in place without hydrating historical turns when evicted from cache. */
  updateTaskMessage(
    id: string,
    messageId: string,
    fn: (message: Task['messages'][number]) => Task['messages'][number],
  ) {
    const summary = this.taskSummary(id)
    if (
      this.seed?.get(id) ||
      this.histories.peek(summary) ||
      (summary.autoSettled && !summary.archivedAt)
    ) {
      this.updateTaskHistory(id, (task) => {
        let changed = false
        const messages = task.messages.map((message) => {
          if (message.id !== messageId) return message
          const next = fn(message)
          if (next !== message) changed = true
          return next
        })
        return changed ? { ...task, messages } : task
      })
      return
    }
    const existing = this.conversations.messageWithOrdinal(id, messageId)
    if (!existing) return
    const next = decode(messageSchema, fn(existing.message))
    if (next === existing.message || isDeepStrictEqual(next, existing.message)) return
    this.transaction(() => {
      this.conversations.updateMessageInPlace(id, next, existing.ordinal)
      this.updateTask(id, (task) => ({ ...task, updatedAt: new Date().toISOString() }))
    })
  }
  /** Updates one complete task, writing the difference in its messages and turns. */
  updateTaskHistory(
    id: string,
    fn: (task: Task) => Task,
    submission?: {
      id: string
      fingerprint: string
      response?: QuestionResponseReceipt
    },
    action?: ProviderAction,
  ) {
    this.update(
      (w) => {
        const previous = this.task(id)
        return this.replaceTask(w, previous, fn(previous))
      },
      submission ? { ...submission, taskId: id } : undefined,
      action,
    )
  }
  private replaceTask<T extends TaskSummary | Task>(
    w: WorkspaceSummary,
    previous: T,
    next: T,
  ): WorkspaceDraft {
    const id = previous.id
    const newActivity =
      previous.autoSettled &&
      !previous.archivedAt &&
      (('messages' in next &&
        'messages' in previous &&
        next.messages !== previous.messages &&
        !isDeepStrictEqual(next.messages, previous.messages)) ||
        (next.files !== previous.files && !isDeepStrictEqual(next.files, previous.files)) ||
        (next.queue !== previous.queue && !isDeepStrictEqual(next.queue, previous.queue)))
    const reopened = previous.archived && next.archived === false && !previous.archivedAt
    const family = newActivity || reopened ? taskFamilyIds(w.tasks, id) : undefined
    return {
      ...w,
      tasks: w.tasks.map((task): TaskSummary | Task =>
        task.id === id
          ? {
              ...next,
              ...(newActivity ? { archived: false, autoSettled: undefined } : {}),
              updatedAt: new Date().toISOString(),
            }
          : family?.has(task.id) && (reopened || task.autoSettled) && !task.archivedAt
            ? {
                ...task,
                archived: false,
                autoSettled: undefined,
                snoozedUntil: reopened ? null : task.snoozedUntil,
              }
            : task,
      ),
    }
  }
  markTaskViewed(id: string, turnId: string, expectedRevision: number, viewed = true) {
    const task = this.taskSummary(id)
    if (
      (task.viewedRevision ?? 0) !== expectedRevision ||
      latestCompletedTaskTurn(task)?.id !== turnId
    )
      return
    if ((task.lastViewedTurnId === turnId) === viewed) return
    // Viewing is metadata only: do not update updatedAt or reorder activity-based task lists.
    this.update((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.map((item) =>
        item.id === id
          ? {
              ...item,
              lastViewedTurnId: viewed ? turnId : undefined,
              viewedRevision: expectedRevision + 1,
            }
          : item,
      ),
    }))
  }
  private validateProjectTask(task: TaskMetadata) {
    const repository = this.workspace.repositories.find((repo) => repo.id === task.repositoryId)
    if (
      repository?.kind &&
      (task.execution === 'worktree' ||
        task.existingWorktreePath ||
        task.worktreeBaseBranch ||
        task.worktreeFromOrigin ||
        task.worktreeIncludeChanges ||
        task.setupCommand)
    )
      throw new HttpError(
        400,
        'Plain folders and projectless threads do not support Git worktree settings',
      )
  }
  /** `bot` and `captain` are runtime-owned identities for a created task. Clients can never send
   * them directly; dedicated creation paths pass them so the identity is stamped from the first write. */
  patch(patch: WorkspacePatch, created?: { bot?: Bot; captain?: CaptainConfig }) {
    const outcome = { reconciled: false }
    this.transaction(() => this.applyPatch(patch, outcome, created))
    return outcome
  }
  recoveredEdits(): WorkspaceRecovery[] {
    return this.recoveredEditsPage().edits
  }
  recoveredEditsPage(cursor?: string) {
    const rows = this.db
      .prepare(
        "SELECT rowid AS cursor,value FROM documents WHERE id >= 'workspace-recovery:' AND id < 'workspace-recovery;' AND rowid < ? ORDER BY rowid DESC LIMIT 101",
      )
      .all(cursor === undefined ? Number.MAX_SAFE_INTEGER : Number(cursor))
    const edits = rows.slice(0, 100).map((row) => {
      const stored = decode(rowSchema, row)
      return decode(workspaceRecoverySchema, this.publicValue(JSON.parse(stored.value)))
    })
    const last = rows[99]
    const nextCursor =
      rows.length > 100 && last
        ? String(decode(mutableStruct({ cursor: Schema.Number }), last).cursor)
        : undefined
    return { edits, nextCursor }
  }
  preserveEdit(patch: WorkspacePatch, host: unknown, reason?: string) {
    const id = createHash('sha256').update(JSON.stringify({ patch, host })).digest('hex')
    const edit: WorkspaceRecovery = { id, createdAt: new Date().toISOString(), patch, host, reason }
    this.db
      .prepare('INSERT OR IGNORE INTO documents (id, value) VALUES (?, ?)')
      .run(`workspace-recovery:${id}`, JSON.stringify(edit))
    return id
  }
  previewPatch(patch: WorkspacePatch): WorkspacePatch {
    const entity = this.workspace[patch.collection].find((item) => item.id === patch.id)
    if (!entity) return patch
    if (patch.create !== undefined)
      return { collection: patch.collection, id: patch.id, changes: {} }
    const current = decode(
      Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)),
      this.publicValue(entity),
    )
    return {
      ...patch,
      changes: Object.fromEntries(
        Object.entries(patch.changes).map(([key, change]) => [
          key,
          {
            before: current[key] ?? null,
            after: reconcileWorkspaceEdit(
              change.before ?? null,
              change.after ?? null,
              current[key] ?? null,
            ).value,
          },
        ]),
      ),
    }
  }
  private applyPatch(
    patch: WorkspacePatch,
    outcome: { reconciled: boolean },
    created?: { bot?: Bot; captain?: CaptainConfig },
  ) {
    patch = decode(patchSchema, {
      ...patch,
      create: this.secrets.restore(patch.create, this.workspace, true),
      changes: Object.fromEntries(
        Object.entries(patch.changes).map(([key, change]) => [
          key,
          {
            // A lost-response retry may refer to a secret that was already replaced.
            // Keep missing before references for conflict checking; never persist them.
            before: this.secrets.restore(change.before, this.workspace, true),
            after: this.secrets.restore(change.after, this.workspace, true),
          },
        ]),
      ),
    })
    const list = this.workspace[patch.collection]
    const entity = list.find((item) => item.id === patch.id)
    if (patch.create !== undefined) {
      const record = decode(
        Schema.StructWithRest(
          Schema.Struct(
            mutableStruct({
              id: Schema.String,
            }).fields,
          ),
          [Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))],
        ),
        patch.create,
      )
      if (record.id !== patch.id) throw new HttpError(400, 'Item id does not match')
      if (
        patch.collection === 'tasks' &&
        (record.pullRequest !== undefined ||
          record.workItem !== undefined ||
          record.status !== 'draft' ||
          record.example === true ||
          record.sessionId !== undefined ||
          record.importedCodexSession !== undefined ||
          record.importedPiSession !== undefined ||
          record.checkoutLocked !== undefined ||
          record.providerLock !== undefined ||
          record.harnessHandoff !== undefined ||
          record.pendingHarness !== undefined ||
          record.machineHandoff !== undefined ||
          record.worktreeSetupComplete !== undefined ||
          record.worktreeInitialSnapshot !== undefined ||
          record.worktreeBase !== undefined ||
          record.worktreeSubmodulesComplete !== undefined ||
          record.quotaContinuation !== undefined ||
          record.spendPause !== undefined ||
          record.autoSettled !== undefined ||
          record.waitingForFeedback !== undefined ||
          record.threadWatches !== undefined ||
          record.sideConversationsElsewhere !== undefined ||
          record.spawnParent !== undefined ||
          record.groupedParent !== undefined ||
          record.failureVersion !== undefined ||
          record.acknowledgedSubagentFailures !== undefined ||
          record.watchCounts !== undefined ||
          record.lastViewedTurnId !== undefined ||
          record.viewedRevision !== undefined ||
          record.draftConsumption !== undefined ||
          record.fileReviewVersion !== undefined ||
          record.fileReviewVersions !== undefined ||
          record.turns !== undefined ||
          record.subagents !== undefined ||
          record.linkedCheckoutSetup !== undefined ||
          record.delegation !== undefined ||
          record.archivedAt !== undefined ||
          record.queue !== undefined ||
          record.runPhase !== undefined ||
          record.activeRunId !== undefined ||
          record.historyBefore !== undefined ||
          record.historyRevision !== undefined ||
          record.historyTotals !== undefined ||
          record.runAttempt !== undefined ||
          record.preparation !== undefined ||
          record.pullStatus !== undefined ||
          record.pullStatuses !== undefined ||
          record.nativeTodos !== undefined ||
          record.autoProjectFallback !== undefined ||
          record.contextUsage !== undefined ||
          record.sideChats !== undefined ||
          record.sideThread !== undefined ||
          record.botMention !== undefined ||
          record.botJob !== undefined ||
          record.botConversation !== undefined ||
          record.forkedFrom !== undefined ||
          record.consumedMessageIds !== undefined ||
          record.bot !== undefined ||
          record.captain !== undefined ||
          record.directorClaim !== undefined ||
          record.threadActions !== undefined ||
          record.workflows !== undefined)
      )
        throw new HttpError(400, 'New tasks must be drafts')
      const parsed = decode(
        workspaceSchema.fields[patch.collection].schema.value,
        entity ? record : this.restoreSecrets(record),
      )
      if (patch.collection === 'tasks') {
        const task = decode(taskSchema, parsed)
        if (!entity && task.messages.some((message) => message.source !== undefined))
          throw new HttpError(400, 'Message sources are managed by the runtime')
        this.validateProjectTask(task)
      }
      if (patch.collection === 'repositories' && 'kind' in record && record.kind === 'scratch')
        throw new HttpError(400, 'The scratch workspace is managed by Dovo')
      if (entity) {
        if (patch.collection === 'tasks') {
          const existing = this.task(patch.id)
          const retry = versionReviewedFiles(decode(taskSchema, parsed), existing)
          if (isDeepStrictEqual(existing, retry)) return
        } else if (isDeepStrictEqual(entity, parsed)) return
        this.preserveEdit(patch, entity)
        outcome.reconciled = true
        return
      }
      if (
        this.db
          .prepare('SELECT 1 FROM documents WHERE id=?')
          .get(`workspace-deleted:${patch.collection}:${patch.id}`)
      ) {
        this.preserveEdit(patch, null, 'This item was deleted on the runtime.')
        outcome.reconciled = true
        return
      }
      this.update((w) => ({
        ...w,
        [patch.collection]: [
          ...list,
          patch.collection === 'tasks' && (created?.bot || created?.captain)
            ? {
                ...parsed,
                ...(created.bot ? { bot: created.bot } : {}),
                ...(created.captain ? { captain: created.captain } : {}),
              }
            : parsed,
        ],
      }))
      return
    }
    if (!entity) {
      this.preserveEdit(patch, null)
      outcome.reconciled = true
      return
    }
    if (
      patch.collection === 'tasks' &&
      'pullRequest' in entity &&
      entity.pullRequest &&
      patch.changes.repositoryId
    )
      throw new HttpError(400, 'PR tasks stay attached to their source repository')
    if (
      patch.collection === 'tasks' &&
      'workItem' in entity &&
      entity.workItem &&
      patch.changes.repositoryId
    )
      throw new HttpError(400, 'Linked tasks stay attached to their source repository')
    // Appending messages edits the history; every other task change edits metadata only.
    const summary =
      patch.collection === 'tasks' ? this.workspace.tasks.find((t) => t.id === patch.id) : undefined
    const complete = summary && patch.changes.messages ? this.task(patch.id) : undefined
    if (
      summary?.machineHandoff &&
      Object.keys(patch.changes).some((key) => !['title', 'pinned'].includes(key))
    )
      throw new HttpError(
        409,
        'This thread is continuing on another computer. Finish or cancel the transfer before editing its source.',
      )
    const current = decode(
      Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)),
      complete ?? entity,
    )
    if (
      patch.collection === 'repositories' &&
      (patch.changes.gitIdentity || patch.changes.gitIdentityError)
    )
      throw new HttpError(400, 'Cannot edit derived project metadata')
    if (
      patch.collection === 'repositories' &&
      (patch.changes.organization || patch.changes.organizationId)
    )
      throw new HttpError(400, 'Change the project organization in resource settings.')
    if (patch.collection === 'repositories' && (patch.changes.kind || current.kind === 'scratch'))
      throw new HttpError(400, 'Cannot edit the managed project kind')
    if (
      patch.collection === 'tasks' &&
      (current.delegation || current.sideThread) &&
      [
        'repositoryId',
        'execution',
        'existingWorktreePath',
        'worktreeBaseBranch',
        'worktreeFromOrigin',
        'worktreeIncludeChanges',
        'submodules',
        'setupCommand',
      ].some((key) => patch.changes[key])
    )
      throw new HttpError(400, 'Child threads cannot change their checkout')
    // Bots are standalone. One that predates this rule may leave its project, never join one.
    if (patch.collection === 'tasks' && current.bot) {
      const after = (key: string) => patch.changes[key]?.after
      if (
        [
          'archived',
          'archivedAt',
          'snoozedUntil',
          'settleBehavior',
          'archiveAfterSettledDays',
        ].some((key) => !!after(key))
      )
        throw new HttpError(
          400,
          'Bots cannot be settled, snoozed or archived. Pause the Bot in its settings.',
        )
      if (
        (patch.changes.repositoryId && after('repositoryId') !== SCRATCH_PROJECT_ID) ||
        (patch.changes.execution && after('execution') === 'worktree') ||
        [
          'autoProject',
          'autoProjectExecution',
          'existingWorktreePath',
          'worktreeBaseBranch',
          'worktreeIncludeChanges',
          'submodules',
          'setupCommand',
        ].some((key) => patch.changes[key] && !!after(key))
      )
        throw new HttpError(400, 'Bots are standalone and do not join a project')
    }
    const allowed =
      patch.collection === 'tasks'
        ? new Set([
            'title',
            'agentId',
            'repositoryId',
            'autoProject',
            'autoProjectExecution',
            'draft',
            'draftTurnSettings',
            'draftPlan',
            'messages',
            'files',
            'pinned',
            'archived',
            'settleBehavior',
            'archiveAfterSettledDays',
            'snoozedUntil',
            'linkedPullRequests',
            'ignoredPullRequestUrls',
            'agentOverrides',
            'harness',
            'harnessCustomized',
            'modelSelection',
            'modelSelectionDifficulty',
            'execution',
            'existingWorktreePath',
            'worktreeBaseBranch',
            'worktreeFromOrigin',
            'worktreeIncludeChanges',
            'submodules',
            'setupCommand',
            'containerSandbox',
          ])
        : null
    let changed = false
    const recovered: WorkspacePatch['changes'] = {}
    const applied: WorkspacePatch['changes'] = {}
    const recoveryHost: Record<string, unknown> = {}
    for (const [key, change] of Object.entries(patch.changes)) {
      if (key === 'id' || (allowed && !allowed.has(key)))
        throw new HttpError(400, `Cannot edit ${key}`)
      // A response can be lost after committing. Retrying that value is a no-op.
      if (isDeepStrictEqual(current[key] ?? null, change.after ?? null)) {
        if (key === 'draft' && current.draftConsumption !== undefined) {
          current.draftConsumption = undefined
          changed = true
        }
        continue
      }
      // Sending consumes the old draft outside workspace PATCH. Typing the next
      // message before its clear arrives remains an ordinary edit.
      const consumedDraft =
        key === 'draft' && !!summary && workspaceDraftConsumed(summary, change.before)
      const merged = consumedDraft
        ? { value: change.after, conflicted: false }
        : reconcileWorkspaceEdit(change.before ?? null, change.after ?? null, current[key] ?? null)
      if (!consumedDraft && !isDeepStrictEqual(current[key] ?? null, change.before ?? null))
        outcome.reconciled = true
      if (merged.conflicted) {
        recovered[key] = change
        recoveryHost[key] = current[key] ?? null
      }
      if (isDeepStrictEqual(current[key] ?? null, merged.value ?? null)) continue
      if (
        patch.collection === 'tasks' &&
        (key === 'execution' ||
          key === 'existingWorktreePath' ||
          key === 'repositoryId' ||
          key === 'autoProject' ||
          key === 'autoProjectExecution' ||
          (key === 'modelSelection' && merged.value != null) ||
          (key === 'modelSelectionDifficulty' && merged.value != null) ||
          key === 'worktreeBaseBranch' ||
          key === 'worktreeFromOrigin' ||
          key === 'worktreeIncludeChanges' ||
          key === 'submodules' ||
          key === 'setupCommand' ||
          key === 'containerSandbox') &&
        summary &&
        !canChangeTaskCheckout(summary)
      )
        throw new HttpError(409, 'Choose the working directory before sending the first message')
      if (
        patch.collection === 'tasks' &&
        (current.status === 'running' ||
          (key !== 'archived' &&
            this.workspace.tasks.some(
              (child) =>
                child.delegation?.parentTaskId === patch.id &&
                taskFamilyWorking(this.workspace.tasks, child.id),
            )) ||
          this.workspace.tasks
            .find((task) => task.id === patch.id)
            ?.subagents?.some(nativeAgentWorking)) &&
        [
          'agentId',
          'agentOverrides',
          'harness',
          'harnessCustomized',
          'modelSelection',
          'modelSelectionDifficulty',
          'repositoryId',
          'archived',
        ].includes(key)
      )
        throw new HttpError(409, 'Stop the active turn before changing task settings')
      if (patch.collection === 'tasks' && key === 'messages') {
        const old = decode(mutableArray(Schema.Unknown), current.messages),
          next = decode(
            mutableArray(
              Schema.StructWithRest(
                Schema.Struct(
                  mutableStruct({
                    role: Schema.String,
                  }).fields,
                ),
                [Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))],
              ),
            ),
            merged.value,
          )
        if (
          next.length < old.length ||
          !isDeepStrictEqual(next.slice(0, old.length), old) ||
          next.slice(old.length).some((message) => message.role !== 'user')
        )
          throw new HttpError(400, 'Only new user messages may be appended')
        if (next.slice(old.length).some((message) => message.source !== undefined))
          throw new HttpError(400, 'Message sources are managed by the runtime')
      }
      merged.value = this.restoreSecrets(merged.value)
      applied[key] = { before: current[key] ?? null, after: merged.value ?? null }
      current[key] = merged.value ?? undefined
      changed = true
    }
    if (Object.keys(recovered).length)
      this.preserveEdit({ ...patch, changes: recovered }, recoveryHost)
    patch = { ...patch, changes: applied }
    if (patch.collection === 'tasks' && (patch.changes.repositoryId || patch.changes.autoProject))
      current.autoProjectFallback = undefined
    if (
      patch.collection === 'tasks' &&
      changed &&
      ['execution', 'existingWorktreePath', 'repositoryId'].some((key) => patch.changes[key])
    ) {
      // Reusing an existing checkout does not run new-worktree setup. Switching
      // away resets the runtime-owned setup marker for the next created checkout.
      current.worktreeSubmodulesComplete = undefined
      current.worktreeInitialSnapshot = undefined
      current.worktreeSetupComplete =
        current.execution === 'worktree' && current.existingWorktreePath ? true : undefined
    }
    if (
      patch.collection === 'tasks' &&
      changed &&
      [
        'execution',
        'existingWorktreePath',
        'repositoryId',
        'worktreeBaseBranch',
        'worktreeFromOrigin',
        'worktreeIncludeChanges',
      ].some((key) => patch.changes[key])
    )
      // A base recorded by an earlier creation attempt belongs to that configuration only.
      current.worktreeBase = undefined
    if (
      patch.collection === 'tasks' &&
      (patch.changes.archived?.after === true || patch.changes.snoozedUntil)
    )
      current.quotaContinuation = undefined
    const autoUnsettle =
      patch.collection === 'tasks' &&
      current.autoSettled &&
      !current.archivedAt &&
      !!(patch.changes.messages || patch.changes.files)
    if (autoUnsettle) {
      current.archived = false
      current.autoSettled = undefined
    }
    if (patch.collection === 'tasks' && patch.changes.archived) current.autoSettled = undefined
    if (patch.collection === 'tasks' && current.archived === false) current.archivedAt = undefined
    if (!changed) return
    const updatedTask: TaskSummary | Task | undefined = complete
      ? decode(taskSchema, current)
      : summary && { ...decode(taskMetadataSchema, current), history: summary.history }
    if (updatedTask) this.validateProjectTask(updatedTask)
    const family =
      patch.collection === 'tasks' &&
      (patch.changes.archived || patch.changes.snoozedUntil || autoUnsettle)
        ? taskFamilyIds(this.workspace.tasks, patch.id)
        : undefined
    if (
      family &&
      patch.changes.archived &&
      this.workspace.tasks.some(
        (task) =>
          family.has(task.id) &&
          (task.status === 'running' ||
            !!task.activeRunId ||
            task.subagents?.some(nativeAgentWorking)),
      )
    )
      throw new HttpError(409, 'Stop active child agents before settling or reopening this thread')
    if (family && patch.changes.archived?.after === true) this.taskSettlingGuard?.(family)
    this.update((w) => ({
      ...w,
      ...(updatedTask
        ? {}
        : { [patch.collection]: list.map((item) => (item.id === patch.id ? current : item)) }),
      ...(updatedTask
        ? {
            tasks: w.tasks.map((task): TaskSummary | Task => {
              if (task.id === patch.id) return updatedTask
              if (!family?.has(task.id)) return task
              if (autoUnsettle && task.autoSettled && !task.archivedAt)
                return { ...task, archived: false, autoSettled: undefined }
              return {
                ...task,
                ...(patch.changes.archived
                  ? {
                      archived: updatedTask.archived,
                      ...(updatedTask.archived === false ? { archivedAt: undefined } : {}),
                    }
                  : {}),
                ...(patch.changes.snoozedUntil
                  ? {
                      snoozedUntil: updatedTask.snoozedUntil,
                    }
                  : {}),
              }
            }),
          }
        : {}),
    }))
  }
}
