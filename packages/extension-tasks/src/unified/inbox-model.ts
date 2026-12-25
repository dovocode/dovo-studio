import {
  attentionDetail,
  needsInboxDecision,
  buildBotStandup,
  isSnoozed,
  latestTaskTurn,
  notificationQuestion,
  projectAttentionInbox,
  indexTaskInputOwners,
  taskIsWorking,
  type AttentionEntry,
  type AttentionKind,
  type AttentionRuntimeSource,
  type BotStandupEntry,
  type JobRun,
  type NotificationQuestion,
  type RuntimeOverview,
  type Task,
  type TaskSummary,
} from '@dovo/protocol'

export type InboxItemKind = AttentionKind

const inboxFilters = [
  'all',
  'needs-you',
  'ci-pr',
  'approvals',
  'bots',
  'failed',
  'finished',
] as const
export type InboxFilter = (typeof inboxFilters)[number]
export const isInboxFilter = (value: string | undefined): value is InboxFilter =>
  inboxFilters.some((filter) => filter === value)

export interface InboxRuntimeInput {
  source: AttentionRuntimeSource
  repositories: readonly { id: string; name: string }[]
  rawQuestions?: readonly {
    id: string
    taskId: string
    routing?: string
    createdAt: string
    prompt?: Parameters<typeof notificationQuestion>[0]
  }[]
  overview?: RuntimeOverview
}

export interface InboxItem {
  key: string
  runtimeId: string
  runtimeName: string
  kind: InboxItemKind
  entityId: string
  revision: string
  title: string
  subtitle: string
  detail?: string
  taskId?: string
  botFamilyId?: string
  itemId?: string
  runId?: string
  automationId?: string
  actionId?: string
  accessRequestId?: string
  requestId?: string
  repositoryName?: string
  branch?: string
  changedFiles?: number
  pull?: Task['pullStatus']
  proofLabel?: string
  proofStatus?: string
  allowOnce?: boolean
  question?: NotificationQuestion
  isBot: boolean
  offline: boolean
  priority: number
  updatedAt: string
  read: boolean
  dismissed: boolean
  canSettle: boolean
  canSnooze: boolean
  /** Present when this item comes directly from `projectAttentionInbox` for bulk action planning. */
  attentionEntry?: AttentionEntry
}

export interface RunningWorkItem {
  id: string
  runtimeId: string
  runtimeName: string
  kind: 'thread' | 'bot' | 'routine'
  title: string
  activity: string
  repositoryName?: string
  branch?: string
  startedAt: string
  taskId?: string
  automationId?: string
  runId?: string
}

export interface OpenPullWatchItem {
  id: string
  runtimeId: string
  runtimeName: string
  taskId: string
  title: string
  repositoryName?: string
  branch?: string
  pull: NonNullable<Task['pullStatus']>
  working: boolean
  updatedAt: string
  offline: boolean
}

export interface SnoozedThreadItem {
  id: string
  runtimeId: string
  runtimeName: string
  taskId: string
  title: string
  repositoryName?: string
  snoozedUntil: string
  offline: boolean
}

export interface RecentCompletedItem {
  id: string
  runtimeId: string
  runtimeName: string
  taskId: string
  title: string
  summary: string
  repositoryName?: string
  branch?: string
  changedFiles?: number
  proofLabel?: string
  proofStatus?: string
  updatedAt: string
  isBot: boolean
}

export interface WorkspaceInboxModel {
  items: InboxItem[]
  runningWork: RunningWorkItem[]
  openPulls: OpenPullWatchItem[]
  snoozedTasks: SnoozedThreadItem[]
  standup: BotStandupEntry[]
  recentCompleted: RecentCompletedItem[]
}

export const isInboxUrgentKind = needsInboxDecision

export function matchesInboxItemFilter(item: InboxItem, filter: InboxFilter): boolean {
  switch (filter) {
    case 'needs-you':
      return isInboxUrgentKind(item.kind)
    case 'ci-pr':
      return item.kind === 'ci-failure' || item.kind === 'pr-ready' || Boolean(item.pull)
    case 'approvals':
      return (
        item.kind === 'approval' ||
        item.kind === 'question' ||
        item.kind === 'plan' ||
        item.kind === 'reviewed-action-card'
      )
    case 'bots':
      return item.isBot || Boolean(item.botFamilyId) || item.kind === 'bot-wakeup'
    case 'failed':
      return (
        item.kind === 'routine-failure' ||
        item.kind === 'thread-failure' ||
        item.kind === 'ci-failure' ||
        item.kind === 'bot-wakeup'
      )
    case 'finished':
      return item.kind === 'finished-turn' || item.kind === 'pr-ready'
    default:
      return true
  }
}

function taskBranch(task: AttentionRuntimeSource['tasks'][number]): string | undefined {
  return task.checkoutBranch || task.preparation?.branch || undefined
}

function taskTimestamp(task: Task | TaskSummary | AttentionRuntimeSource['tasks'][number]): string {
  const latest = latestTaskTurn(task as Task | TaskSummary)
  return latest?.finishedAt ?? latest?.startedAt ?? task.updatedAt ?? task.createdAt
}

function summarizeTaskContext(
  task: AttentionRuntimeSource['tasks'][number] | undefined,
  fallback: string,
): string {
  if (!task) return fallback
  const summaryTask = task as Partial<TaskSummary>
  if (task.proofSummary?.label) return task.proofSummary.label
  if (task.activity && task.activity.trim()) return task.activity.trim()
  if (summaryTask.history?.latestUserText?.trim()) {
    const snippet = summaryTask.history.latestUserText.trim().replace(/\s+/g, ' ')
    return snippet.length > 140 ? `${snippet.slice(0, 137)}…` : snippet
  }
  return fallback
}

function compareInboxItems(a: InboxItem, b: InboxItem): number {
  return (
    a.priority - b.priority ||
    Number(a.read) - Number(b.read) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.key.localeCompare(b.key)
  )
}

function pullUrgencyRank(pull: NonNullable<Task['pullStatus']>): number {
  if (pull.checks === 'failed') return 0
  if (pull.checks === 'passed' && !pull.draft) return 1
  if (pull.checks === 'running') return 2
  if (pull.draft) return 3
  return 4
}

/** Pure functional core for the Unified Inbox and live Workspace Pulse. */
export function buildWorkspaceInboxModel(input: {
  runtimes: readonly InboxRuntimeInput[]
  readKeys: ReadonlySet<string> | readonly string[]
  dismissedKeys: ReadonlySet<string> | readonly string[]
  now?: number
}): WorkspaceInboxModel {
  const now = input.now ?? Date.now()
  const readSet = input.readKeys instanceof Set ? input.readKeys : new Set(input.readKeys)
  const dismissedSet =
    input.dismissedKeys instanceof Set ? input.dismissedKeys : new Set(input.dismissedKeys)

  const attentionSources = input.runtimes.map((r) => r.source)
  const baseEntries = projectAttentionInbox({
    sources: attentionSources,
    readKeys: readSet,
    dismissedKeys: dismissedSet,
    includeDismissed: true,
    now,
  })

  const runtimeLookup = new Map<
    string,
    {
      reposById: Map<string, string>
      tasksById: Map<string, AttentionRuntimeSource['tasks'][number]>
      ownerOf: (id: string) => string
      quickQuestionById: Map<string, NotificationQuestion>
      noSingleUse: Set<string>
    }
  >()

  for (const rt of input.runtimes) {
    const reposById = new Map(rt.repositories.map((repo) => [repo.id, repo.name]))
    const tasksById = new Map(rt.source.tasks.map((task) => [task.id, task]))
    const quickQuestionById = new Map<string, NotificationQuestion>()
    for (const q of rt.rawQuestions ?? []) {
      if (q.prompt) {
        const quick = notificationQuestion(q.prompt)
        if (quick) quickQuestionById.set(q.id, quick)
      }
    }
    runtimeLookup.set(rt.source.runtimeId, {
      reposById,
      tasksById,
      ownerOf: indexTaskInputOwners(rt.source.tasks),
      quickQuestionById,
      noSingleUse: new Set(
        rt.overview?.snapshot?.approvals?.filter((a) => a.scopes?.once === false).map((a) => a.id),
      ),
    })
  }

  const items: InboxItem[] = []
  const higherSignalTasks = new Set<string>()
  const seenKeys = new Set<string>()

  const enrichFromTask = (runtimeId: string, taskId?: string) => {
    const ctx = runtimeLookup.get(runtimeId)
    const task = taskId ? ctx?.tasksById.get(taskId) : undefined
    if (!ctx || !task) return {}
    const repositoryName = task.repositoryId ? ctx.reposById.get(task.repositoryId) : undefined
    return {
      repositoryName,
      branch: taskBranch(task),
      changedFiles: task.files?.length || undefined,
      pull: task.pullStatus,
      proofLabel: task.proofSummary?.label,
      proofStatus: task.proofSummary?.status,
      task,
    }
  }

  // Keep the side panels independent of inbox filters.
  const runningWork: RunningWorkItem[] = []
  const openPulls: OpenPullWatchItem[] = []
  const snoozedTasks: SnoozedThreadItem[] = []
  const recentCompleted: RecentCompletedItem[] = []

  for (const rt of input.runtimes) {
    const { source } = rt
    const ctx = runtimeLookup.get(source.runtimeId)!
    const automationsById = new Map(source.automations.map((a) => [a.id, a]))

    // Running automation jobs
    for (const run of source.runs as readonly JobRun[]) {
      if (run.status !== 'running') continue
      const flow = automationsById.get(run.automationId)
      runningWork.push({
        id: `run:${source.runtimeId}:${run.id}`,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        kind: 'routine',
        title: flow?.name ?? 'Automation run',
        activity: 'Routine running…',
        startedAt: run.createdAt,
        automationId: run.automationId,
        runId: run.id,
      })
    }

    for (const task of source.tasks) {
      if (task.archived || task.archivedAt || task.replica) continue
      const repoName = task.repositoryId ? ctx.reposById.get(task.repositoryId) : undefined
      const taskAt = taskTimestamp(task)
      const snoozed = isSnoozed(task as Task, now)

      if (snoozed && task.snoozedUntil) {
        snoozedTasks.push({
          id: `snoozed:${source.runtimeId}:${task.id}`,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          taskId: task.id,
          title: task.title,
          repositoryName: repoName,
          snoozedUntil: task.snoozedUntil,
          offline: source.offline,
        })
        continue
      }

      if (task.delegation || task.spawnParent || task.botJob) continue

      const working = taskIsWorking(task as Task)
      const isBot = Boolean(task.bot)

      // Open PR watchlist (includes working & idle PRs so user sees full PR picture)
      if (task.pullStatus?.state === 'open') {
        openPulls.push({
          id: `pr:${source.runtimeId}:${task.id}`,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          taskId: task.id,
          title: task.title,
          repositoryName: repoName,
          branch: taskBranch(task),
          pull: task.pullStatus,
          working,
          updatedAt: taskAt,
          offline: source.offline,
        })
      }

      // Live running work
      if (working && !task.settledAt) {
        runningWork.push({
          id: `task:${source.runtimeId}:${task.id}`,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind: isBot ? 'bot' : 'thread',
          title: task.title,
          activity: task.activity?.trim() || (isBot ? 'Bot working…' : 'Agent working…'),
          repositoryName: repoName,
          branch: taskBranch(task),
          startedAt: task.updatedAt ?? task.createdAt,
          taskId: task.id,
        })
      }

      // Recent completed threads (for Inbox Zero / briefing context)
      if (!working && !task.settledAt && (task.status === 'done' || task.status === 'review')) {
        recentCompleted.push({
          id: `recent:${source.runtimeId}:${task.id}`,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          taskId: task.id,
          title: task.title,
          summary: summarizeTaskContext(
            task,
            task.status === 'review' ? 'Ready for review' : 'Completed',
          ),
          repositoryName: repoName,
          branch: taskBranch(task),
          changedFiles: task.files?.length || undefined,
          proofLabel: task.proofSummary?.label,
          proofStatus: task.proofSummary?.status,
          updatedAt: taskAt,
          isBot,
        })
      }
    }
  }

  // Record tasks that already have a non-finished attention entry (approval, question, etc.)
  for (const entry of baseEntries) {
    if (entry.kind === 'finished-turn' || !entry.taskId) continue
    const ctx = runtimeLookup.get(entry.runtimeId)
    const ownerTaskId = ctx ? ctx.ownerOf(entry.taskId) : entry.taskId
    higherSignalTasks.add(`${entry.runtimeId}:${ownerTaskId}`)
  }

  // 2. Merge projected attention entries (enriched with repo/branch/PR/proof/question options)
  for (const entry of baseEntries) {
    // Avoid duplicating a plain `finished-turn` when the same task already surfaced a richer signal
    if (
      entry.kind === 'finished-turn' &&
      entry.taskId &&
      higherSignalTasks.has(`${entry.runtimeId}:${entry.taskId}`)
    ) {
      continue
    }

    const ctx = runtimeLookup.get(entry.runtimeId)
    const ownerTaskId = entry.taskId && ctx ? ctx.ownerOf(entry.taskId) : entry.taskId
    const enriched = enrichFromTask(entry.runtimeId, ownerTaskId)
    const quickQuestion =
      entry.kind === 'question' ? ctx?.quickQuestionById.get(entry.entityId) : undefined

    const key = entry.key
    if (seenKeys.has(key)) continue
    seenKeys.add(key)

    const enrichedSubtitle =
      entry.kind === 'finished-turn'
        ? summarizeTaskContext(enriched.task, attentionDetail(entry))
        : attentionDetail(entry)

    items.push({
      key,
      runtimeId: entry.runtimeId,
      runtimeName: entry.runtimeName,
      kind: entry.kind,
      entityId: entry.entityId,
      revision: entry.revision,
      title: entry.title,
      subtitle:
        entry.kind === 'approval'
          ? [ctx?.tasksById.get(entry.taskId ?? '')?.title, enrichedSubtitle]
              .filter(Boolean)
              .join('\n')
          : enrichedSubtitle,
      detail: entry.kind === 'approval' ? entry.subtitle : undefined,
      taskId: ownerTaskId,
      botFamilyId: entry.botFamilyId,
      itemId: entry.itemId,
      runId: entry.runId,
      automationId: entry.automationId,
      actionId: entry.actionId,
      accessRequestId: entry.accessRequestId,
      requestId:
        entry.kind === 'approval' || entry.kind === 'question' ? entry.entityId : undefined,
      repositoryName: enriched.repositoryName,
      branch: enriched.branch,
      changedFiles: enriched.changedFiles,
      pull: enriched.pull,
      proofLabel: enriched.proofLabel,
      proofStatus: enriched.proofStatus,
      allowOnce: entry.kind === 'approval' ? !ctx?.noSingleUse.has(entry.entityId) : undefined,
      question: quickQuestion,
      isBot: entry.isBot,
      offline: entry.offline,
      priority: entry.kind === 'finished-turn' ? 6 : entry.priority,
      updatedAt: entry.updatedAt,
      read: entry.read,
      dismissed: entry.dismissed,
      canSettle: entry.canSettle,
      canSnooze: entry.canSnooze,
      attentionEntry: entry,
    })
  }

  const overviews = input.runtimes
    .map((r) => r.overview)
    .filter((o): o is RuntimeOverview => Boolean(o))
  const standup = buildBotStandup(overviews)

  runningWork.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  openPulls.sort(
    (a, b) =>
      pullUrgencyRank(a.pull) - pullUrgencyRank(b.pull) || b.updatedAt.localeCompare(a.updatedAt),
  )
  snoozedTasks.sort((a, b) => a.snoozedUntil.localeCompare(b.snoozedUntil))
  recentCompleted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return {
    items: items.sort(compareInboxItems),
    runningWork,
    openPulls,
    snoozedTasks,
    standup,
    recentCompleted: recentCompleted.slice(0, 8),
  }
}
