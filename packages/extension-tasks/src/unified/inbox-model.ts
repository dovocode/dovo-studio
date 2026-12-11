import {
  attentionKey,
  buildBotStandup,
  isSnoozed,
  latestTaskTurn,
  notificationQuestion,
  planAwaitingApproval,
  projectAttentionInbox,
  taskInputOwner,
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

export type InboxItemKind =
  | AttentionKind
  | 'plan'
  | 'ci-failure'
  | 'pr-ready'
  | 'bot-wakeup'
  | 'thread-failure'
  | 'waiting-feedback'

export type InboxFilter =
  | 'all'
  | 'needs-you'
  | 'ci-pr'
  | 'approvals'
  | 'bots'
  | 'failed'
  | 'finished'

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

const PRIORITY_RANK: Record<InboxItemKind, number> = {
  approval: 0,
  question: 0,
  'access-request': 1,
  'bot-item-decision': 1,
  plan: 2,
  'spend-limit-hold': 2,
  'routine-review': 2,
  'ci-failure': 3,
  'bot-wakeup': 3,
  'reviewed-action-card': 3,
  'thread-failure': 4,
  'routine-failure': 4,
  'waiting-feedback': 4,
  'pr-ready': 5,
  'finished-turn': 6,
}

export function isInboxUrgentKind(kind: InboxItemKind): boolean {
  return (
    kind === 'approval' ||
    kind === 'question' ||
    kind === 'plan' ||
    kind === 'ci-failure' ||
    kind === 'bot-wakeup' ||
    kind === 'access-request' ||
    kind === 'bot-item-decision' ||
    kind === 'spend-limit-hold' ||
    kind === 'routine-review' ||
    kind === 'reviewed-action-card' ||
    kind === 'waiting-feedback'
  )
}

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

function buildItemKey(runtimeId: string, kind: InboxItemKind, entityId: string, revision: string) {
  return `${runtimeId}:${kind}:${entityId}:${revision}`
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
  })

  const runtimeLookup = new Map<
    string,
    {
      source: AttentionRuntimeSource
      reposById: Map<string, string>
      tasksById: Map<string, AttentionRuntimeSource['tasks'][number]>
      quickQuestionById: Map<string, NotificationQuestion>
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
      source: rt.source,
      reposById,
      tasksById,
      quickQuestionById,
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

  // 1. Add supplemental high-value task signals (plans, failing CI, ready PRs, Bot wake-ups, failed threads, waiting feedback)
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
      if (task.archivedAt || task.replica) continue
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

      const pushExtra = (
        kind: InboxItemKind,
        title: string,
        subtitle: string,
        revision: string,
        extra: Partial<InboxItem> = {},
      ) => {
        const key = buildItemKey(source.runtimeId, kind, task.id, revision)
        if (seenKeys.has(key)) return
        seenKeys.add(key)
        higherSignalTasks.add(`${source.runtimeId}:${task.id}`)
        items.push({
          key,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          kind,
          entityId: task.id,
          revision,
          title,
          subtitle,
          taskId: task.id,
          ...(isBot ? { botFamilyId: task.id } : {}),
          repositoryName: repoName,
          branch: taskBranch(task),
          changedFiles: task.files?.length || undefined,
          pull: task.pullStatus,
          proofLabel: task.proofSummary?.label,
          proofStatus: task.proofSummary?.status,
          isBot,
          offline: source.offline,
          priority: PRIORITY_RANK[kind],
          updatedAt: revision,
          read: readSet.has(key),
          dismissed: dismissedSet.has(key),
          canSettle: !isBot && (kind === 'pr-ready' || kind === 'waiting-feedback'),
          canSnooze: !isBot,
          ...extra,
        })
      }

      // Plan awaiting approval
      if (!working && planAwaitingApproval(task as Task)) {
        pushExtra('plan', task.title, 'Implementation plan ready for your approval', taskAt)
      }

      // Open PR with failing checks OR ready to merge
      const pull = task.pullStatus
      if (pull?.state === 'open' && pull.checks === 'failed' && !working) {
        const failedNames = pull.failedChecks?.filter(Boolean).slice(0, 3).join(', ')
        const subtitle = failedNames
          ? pull.number
            ? `PR #${pull.number} checks failed: ${failedNames}`
            : `CI checks failed: ${failedNames}`
          : pull.number
            ? `PR #${pull.number} has failing CI checks`
            : 'CI checks failed'
        pushExtra('ci-failure', task.title, subtitle, taskAt, { pull })
      } else if (pull?.state === 'open' && pull.checks === 'passed' && !pull.draft && !working) {
        const subtitle = pull.number
          ? `PR #${pull.number} checks passed — ready to review or merge`
          : 'Pull request checks passed — ready to merge'
        pushExtra('pr-ready', task.title, subtitle, taskAt, { pull })
      }

      // Bot wake-up failures or wake-ups waiting for feedback
      const failedWakeup = task.bot?.wakeups?.find((wakeup) => Boolean(wakeup.lastError))
      const wakeupFired = Boolean(task.bot?.wakeups?.some((wakeup) => wakeup.lastFiredAt))
      if (
        task.bot &&
        (failedWakeup || (wakeupFired && (task.status === 'failed' || task.waitingForFeedback)))
      ) {
        const subtitle = failedWakeup
          ? `Wake-up “${failedWakeup.label}” failed: ${failedWakeup.lastError}`
          : task.status === 'failed'
            ? 'Scheduled Bot wake-up failed'
            : 'Bot wake-up is waiting for your feedback'
        pushExtra('bot-wakeup', task.title, subtitle, failedWakeup?.updatedAt ?? taskAt)
        continue
      }

      // Thread failures & explicit waiting-for-feedback
      if (!working && !task.settledAt && task.status === 'failed') {
        pushExtra(
          'thread-failure',
          task.title,
          summarizeTaskContext(task, 'Agent turn failed — open thread to inspect or retry'),
          taskAt,
        )
      } else if (
        !working &&
        !task.settledAt &&
        task.waitingForFeedback &&
        !planAwaitingApproval(task as Task)
      ) {
        pushExtra(
          'waiting-feedback',
          task.title,
          summarizeTaskContext(task, 'Agent paused and is waiting for your feedback'),
          taskAt,
        )
      }
    }
  }

  // Record tasks that already have a non-finished attention entry (approval, question, etc.)
  for (const entry of baseEntries) {
    if (entry.kind === 'finished-turn' || !entry.taskId) continue
    const ctx = runtimeLookup.get(entry.runtimeId)
    const ownerTaskId = ctx ? taskInputOwner(ctx.source.tasks, entry.taskId) : entry.taskId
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
    const ownerTaskId =
      entry.taskId && ctx ? taskInputOwner(ctx.source.tasks, entry.taskId) : entry.taskId
    const enriched = enrichFromTask(entry.runtimeId, ownerTaskId)
    const quickQuestion =
      entry.kind === 'question' ? ctx?.quickQuestionById.get(entry.entityId) : undefined

    const key =
      entry.key || attentionKey(entry.runtimeId, entry.kind, entry.entityId, entry.revision)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)

    const enrichedSubtitle =
      entry.kind === 'finished-turn'
        ? summarizeTaskContext(enriched.task, entry.subtitle)
        : entry.subtitle

    items.push({
      key,
      runtimeId: entry.runtimeId,
      runtimeName: entry.runtimeName,
      kind: entry.kind,
      entityId: entry.entityId,
      revision: entry.revision,
      title: entry.title,
      subtitle: enrichedSubtitle,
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
      question: quickQuestion,
      isBot: entry.isBot,
      offline: entry.offline,
      priority: PRIORITY_RANK[entry.kind],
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
