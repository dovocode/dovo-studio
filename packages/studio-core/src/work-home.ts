import {
  approvalRequestText,
  countLineChanges,
  countRunningSubagents,
  hasUnviewedTaskCompletion,
  isSnoozed,
  latestCompletedTaskTurn,
  modelDisplayName,
  notificationQuestion,
  planAwaitingApproval,
  preferredThreadCopies,
  providerDisplayName,
  resolveTaskAgent,
  taskInputOwner,
  taskIsWorking,
  taskSubagents,
  type Agent,
  type Approval,
  type NotificationQuestion,
  type PendingQuestion,
  type Repository,
  type Task,
  type ThreadWaitBarrier,
} from '@dovo/protocol'

export type WorkHomeAttentionKind =
  | 'approval'
  | 'question'
  | 'secure-input'
  | 'ci-failure'
  | 'plan'
  | 'run-failed'
  | 'waiting-feedback'

export type WorkHomeFocusFilter = 'all' | 'needs-you' | 'working' | 'ready'

export type WorkHomeMode = 'calm' | 'focused' | 'multi-agent'

export interface WorkHomeSource {
  runtimeId: string
  runtimeName: string
  runtimeIdentity?: string
  online: boolean
  tasks: readonly Task[]
  repositories: readonly Repository[]
  agents: readonly Agent[]
  approvals?: readonly Approval[]
  questions?: readonly PendingQuestion[]
  secureInputs?: readonly { id: string; taskId: string; title?: string; createdAt?: string }[]
  activeBarriers?: readonly ThreadWaitBarrier[]
}

export interface WorkHomeAttentionItem {
  key: string
  kind: WorkHomeAttentionKind
  priority: number
  runtimeId: string
  runtimeName: string
  /** Root or target thread to open when inspecting this request. */
  taskId: string
  /** Specific task or child subagent that emitted the request. */
  subjectTaskId: string
  childLabel?: string
  title: string
  actionTitle: string
  detail: string
  projectName: string
  isCodeProject: boolean
  branch?: string
  changedFiles: number
  updatedAt: string
  offline: boolean
  approvalId?: string
  requestId?: string
  question?: NotificationQuestion
  pull?: Task['pullStatus']
}

export interface WorkHomeActiveItem {
  key: string
  runtimeId: string
  runtimeName: string
  taskId: string
  title: string
  projectName: string
  isCodeProject: boolean
  branch?: string
  activity: string
  agentLabel: string
  activeSubagentCount: number
  isMultiAgent: boolean
  isBot: boolean
  startedAt: string
  offline: boolean
}

export interface WorkHomeReadyItem {
  key: string
  runtimeId: string
  runtimeName: string
  taskId: string
  title: string
  projectName: string
  isCodeProject: boolean
  branch?: string
  summary: string
  changedFiles: number
  additions: number
  deletions: number
  hasDiff: boolean
  pull?: Task['pullStatus']
  isBot: boolean
  updatedAt: string
  offline: boolean
  canSettle: boolean
}

export interface WorkHomeBarrierItem {
  key: string
  runtimeId: string
  runtimeName: string
  barrierId: string
  title: string
  mode: ThreadWaitBarrier['mode']
  doneCount: number
  totalCount: number
  offline: boolean
}

export interface WorkHomePulse {
  needsYouCount: number
  workingThreadsCount: number
  workingAgentCount: number
  activeBarriersCount: number
  readyCount: number
  onlineComputers: number
  totalComputers: number
  mode: WorkHomeMode
  hasActivity: boolean
}

export interface WorkHomeSnapshot {
  pulse: WorkHomePulse
  needsYou: WorkHomeAttentionItem[]
  inFlight: WorkHomeActiveItem[]
  readyToReview: WorkHomeReadyItem[]
  barriers: WorkHomeBarrierItem[]
}

export interface WorkHomeStarter {
  id: string
  title: string
  subtitle: string
  text: string
  icon: 'compass' | 'diff' | 'zap' | 'search' | 'pen' | 'list'
}

const CODE_STARTERS: readonly WorkHomeStarter[] = [
  {
    id: 'map-codebase',
    title: 'Map codebase',
    subtitle: 'Architecture and key entry points',
    text: 'Map this codebase and its key entry points',
    icon: 'compass',
  },
  {
    id: 'review-changes',
    title: 'Review changes',
    subtitle: 'Check uncommitted diff for bugs',
    text: 'Review uncommitted changes for bugs or regressions',
    icon: 'diff',
  },
  {
    id: 'performance-wins',
    title: 'Performance wins',
    subtitle: 'Highest-impact speed wins',
    text: 'Find the highest-impact performance wins here',
    icon: 'zap',
  },
]

const GENERAL_STARTERS: readonly WorkHomeStarter[] = [
  {
    id: 'research-topic',
    title: 'Research a topic',
    subtitle: 'Gather facts and write a clear brief',
    text: 'Research this topic, compare the key options, and write a concise brief with next steps: ',
    icon: 'search',
  },
  {
    id: 'draft-or-edit',
    title: 'Draft or edit',
    subtitle: 'Write, structure, or refine a document',
    text: 'Help me draft and refine a clear, concise document for: ',
    icon: 'pen',
  },
  {
    id: 'plan-project',
    title: 'Plan a project',
    subtitle: 'Break a goal into clear next steps',
    text: 'Break this goal into concrete milestones, risks, and the smallest first step: ',
    icon: 'list',
  },
]

export function buildWorkHomeStarters(options: {
  hasGitRepositories: boolean
  selectedRepositoryKind?: Repository['kind']
}): readonly WorkHomeStarter[] {
  if (!options.hasGitRepositories || options.selectedRepositoryKind === 'folder') {
    return GENERAL_STARTERS
  }
  return CODE_STARTERS
}

function projectMeta(repo: Repository | undefined): { name: string; isCode: boolean } {
  if (!repo || repo.kind === 'scratch') return { name: 'General', isCode: false }
  if (repo.kind === 'folder') return { name: repo.name || 'Folder', isCode: false }
  return { name: repo.name || 'Project', isCode: true }
}

function taskBranch(task: Task): string | undefined {
  return task.checkoutBranch || task.preparation?.branch || undefined
}

function formatAgentLabel(task: Task, agents: readonly Agent[]): string {
  const resolved = resolveTaskAgent(task, agents)
  if (!resolved) return 'Agent'
  const provider = providerDisplayName(resolved.provider)
  const model = resolved.model ? modelDisplayName(resolved.model) : ''
  if (!model) return provider
  if (model.toLowerCase().includes(provider.toLowerCase())) return model
  return `${provider} · ${model}`
}

function taskUpdatedTimestamp(task: Task): string {
  const latest = latestCompletedTaskTurn(task)
  return latest?.finishedAt ?? latest?.startedAt ?? task.updatedAt ?? task.createdAt
}

function countTaskActiveSubagents(task: Task, allTasks: readonly Task[]): number {
  const delegatedRunning = countRunningSubagents(task.id, allTasks)
  const nativeRunning = taskSubagents(task, allTasks).filter(
    (sub) => sub.source !== 'dovo' && sub.status === 'working',
  ).length
  return delegatedRunning + nativeRunning
}

function taskFileCount(task: Task): number {
  return task.files?.length ?? 0
}

function computeFileDiffTotals(task: Task): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const file of task.files ?? []) {
    const before = file.before ?? ''
    const after = file.after ?? ''
    if (!before && !after) continue
    if (before.length + after.length > 200_000) continue
    const counts = countLineChanges(before, after)
    additions += counts.additions
    deletions += counts.deletions
  }
  return { additions, deletions }
}

function readySummaryText(task: Task): string {
  if (task.proofSummary?.label?.trim()) return task.proofSummary.label.trim()
  if (task.pullStatus?.state === 'open' && task.pullStatus.checks === 'passed') {
    return `PR #${task.pullStatus.number} checks passed`
  }
  const fileCount = taskFileCount(task)
  if (fileCount > 0) {
    return fileCount === 1
      ? '1 changed file ready to review'
      : `${fileCount} changed files ready to review`
  }
  return 'Finished turn ready to review'
}

export function isTaskReadyToReview(
  task: Task,
  options: { now: number; hasAttention?: boolean },
): boolean {
  if (
    task.example ||
    task.archived ||
    task.archivedAt ||
    task.replica ||
    task.delegation ||
    task.sideThread ||
    taskIsWorking(task) ||
    isSnoozed(task, options.now) ||
    options.hasAttention
  ) {
    return false
  }
  if (hasUnviewedTaskCompletion(task)) return true
  if (
    task.pullStatus?.state === 'open' &&
    task.pullStatus.checks === 'passed' &&
    !task.pullStatus.draft
  ) {
    return true
  }
  if (
    task.status === 'review' &&
    (taskFileCount(task) > 0 || Boolean(latestCompletedTaskTurn(task)))
  ) {
    return true
  }
  return false
}

export function matchesSidebarFocusFilter(
  task: Task,
  filter: WorkHomeFocusFilter,
  facts: { needsInput: boolean; now: number },
): boolean {
  if (filter === 'all') return true
  if (task.archivedAt || task.example) return false
  if (filter === 'needs-you') {
    if (task.archived) return false
    const hasFailedCi = task.pullStatus?.state === 'open' && task.pullStatus.checks === 'failed'
    const hasPlan = !taskIsWorking(task) && planAwaitingApproval(task)
    const hasError = task.status === 'failed'
    const waiting = Boolean(task.waitingForFeedback) && !taskIsWorking(task)
    return facts.needsInput || hasFailedCi || hasPlan || hasError || waiting
  }
  if (filter === 'working') {
    return !task.archived && taskIsWorking(task)
  }
  if (filter === 'ready') {
    return isTaskReadyToReview(task, { now: facts.now, hasAttention: facts.needsInput })
  }
  return true
}

function compareAttention(a: WorkHomeAttentionItem, b: WorkHomeAttentionItem): number {
  return (
    a.priority - b.priority ||
    Number(a.offline) - Number(b.offline) ||
    b.updatedAt.localeCompare(a.updatedAt) ||
    a.key.localeCompare(b.key)
  )
}

export function buildWorkHomeSnapshot(
  sources: readonly WorkHomeSource[],
  options: {
    now?: number
  } = {},
): WorkHomeSnapshot {
  const now = options.now ?? Date.now()

  const preferred = preferredThreadCopies(
    sources.map((source) => ({
      runtimeId: source.runtimeIdentity ?? source.runtimeId,
      connected: source.online,
      tasks: source.tasks ?? [],
    })),
  )

  const needsYou: WorkHomeAttentionItem[] = []
  const inFlight: WorkHomeActiveItem[] = []
  const readyToReview: WorkHomeReadyItem[] = []
  const barriers: WorkHomeBarrierItem[] = []

  const seenAttentionKeys = new Set<string>()
  const attentionTaskKeys = new Set<string>()
  const seenBarrierKeys = new Set<string>()

  let workingAgentCount = 0
  let onlineComputers = 0

  for (const source of sources) {
    if (source.online) onlineComputers++
    const sourceTasks = source.tasks ?? []
    const sourceRepositories = source.repositories ?? []
    const sourceAgents = source.agents ?? []
    const tasks = sourceTasks.filter((task) => preferred.has(task) && !task.example)
    const tasksById = new Map(tasks.map((task) => [task.id, task]))
    const allTasksById = new Map(sourceTasks.map((task) => [task.id, task]))
    const reposById = new Map(sourceRepositories.map((repo) => [repo.id, repo]))

    const resolveOwner = (subjectTaskId: string) => {
      const ownerTaskId = taskInputOwner(sourceTasks, subjectTaskId)
      const ownerTask = tasksById.get(ownerTaskId) ?? allTasksById.get(ownerTaskId)
      const subjectTask = allTasksById.get(subjectTaskId)
      const childLabel =
        subjectTask && ownerTask && subjectTask.id !== ownerTask.id ? subjectTask.title : undefined
      return { ownerTaskId, ownerTask, subjectTask, childLabel }
    }

    // 1. Pending approvals (priority 10)
    for (const approval of source.approvals ?? []) {
      const { ownerTaskId, ownerTask, childLabel } = resolveOwner(approval.taskId)
      if (!ownerTask || ownerTask.archivedAt || ownerTask.replica) continue
      const key = `approval:${source.runtimeId}:${approval.id}`
      if (seenAttentionKeys.has(key)) continue
      seenAttentionKeys.add(key)
      attentionTaskKeys.add(`${source.runtimeId}:${ownerTaskId}`)
      const project = projectMeta(reposById.get(ownerTask.repositoryId))
      needsYou.push({
        key,
        kind: 'approval',
        priority: 10,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        taskId: ownerTaskId,
        subjectTaskId: approval.taskId,
        childLabel,
        title: ownerTask.title,
        actionTitle: 'Approval needed',
        detail: approvalRequestText(approval),
        projectName: project.name,
        isCodeProject: project.isCode,
        branch: taskBranch(ownerTask),
        changedFiles: taskFileCount(ownerTask),
        updatedAt: approval.createdAt,
        offline: !source.online,
        approvalId: approval.id,
        requestId: approval.id,
      })
    }

    // 2. Pending questions (priority 15)
    for (const question of source.questions ?? []) {
      if (question.routing === 'parent') continue
      const { ownerTaskId, ownerTask, childLabel } = resolveOwner(question.taskId)
      if (!ownerTask || ownerTask.archivedAt || ownerTask.replica) continue
      const key = `question:${source.runtimeId}:${question.id}`
      if (seenAttentionKeys.has(key)) continue
      seenAttentionKeys.add(key)
      attentionTaskKeys.add(`${source.runtimeId}:${ownerTaskId}`)
      const project = projectMeta(reposById.get(ownerTask.repositoryId))
      const promptQuestions = question.prompt?.questions ?? []
      const firstQ = promptQuestions[0]?.question
      const detail =
        firstQ ||
        question.prompt?.title ||
        (promptQuestions.length > 1
          ? `${promptQuestions.length} questions waiting for your reply`
          : 'Question waiting for your reply')
      needsYou.push({
        key,
        kind: 'question',
        priority: 15,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        taskId: ownerTaskId,
        subjectTaskId: question.taskId,
        childLabel,
        title: ownerTask.title,
        actionTitle: 'Question',
        detail,
        projectName: project.name,
        isCodeProject: project.isCode,
        branch: taskBranch(ownerTask),
        changedFiles: taskFileCount(ownerTask),
        updatedAt: question.createdAt,
        offline: !source.online,
        requestId: question.id,
        question: question.prompt ? notificationQuestion(question.prompt) : undefined,
      })
    }

    // 3. Pending secure inputs (priority 18)
    for (const secure of source.secureInputs ?? []) {
      const { ownerTaskId, ownerTask, childLabel } = resolveOwner(secure.taskId)
      if (!ownerTask || ownerTask.archivedAt || ownerTask.replica) continue
      const key = `secure:${source.runtimeId}:${secure.id}`
      if (seenAttentionKeys.has(key)) continue
      seenAttentionKeys.add(key)
      attentionTaskKeys.add(`${source.runtimeId}:${ownerTaskId}`)
      const project = projectMeta(reposById.get(ownerTask.repositoryId))
      needsYou.push({
        key,
        kind: 'secure-input',
        priority: 18,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        taskId: ownerTaskId,
        subjectTaskId: secure.taskId,
        childLabel,
        title: ownerTask.title,
        actionTitle: 'Secure input needed',
        detail: secure.title || 'Open thread to provide requested secret input',
        projectName: project.name,
        isCodeProject: project.isCode,
        branch: taskBranch(ownerTask),
        changedFiles: taskFileCount(ownerTask),
        updatedAt: secure.createdAt ?? taskUpdatedTimestamp(ownerTask),
        offline: !source.online,
        requestId: secure.id,
      })
    }

    // 4. Task-level blockers (CI failure, pending plan, run error, waiting for feedback)
    for (const task of tasks) {
      if (task.archived || task.archivedAt || task.replica) continue
      if (task.delegation || task.sideThread) continue
      const taskKey = `${source.runtimeId}:${task.id}`
      const project = projectMeta(reposById.get(task.repositoryId))

      if (task.pullStatus?.state === 'open' && task.pullStatus.checks === 'failed') {
        const key = `ci:${source.runtimeId}:${task.id}:${task.pullStatus.number}`
        if (!seenAttentionKeys.has(key)) {
          seenAttentionKeys.add(key)
          attentionTaskKeys.add(taskKey)
          const failedChecks = task.pullStatus.failedChecks?.filter(Boolean).slice(0, 2).join(', ')
          needsYou.push({
            key,
            kind: 'ci-failure',
            priority: 25,
            runtimeId: source.runtimeId,
            runtimeName: source.runtimeName,
            taskId: task.id,
            subjectTaskId: task.id,
            title: task.title,
            actionTitle: `PR #${task.pullStatus.number} checks failed`,
            detail: failedChecks || task.pullStatus.title || 'Checks failed on pull request',
            projectName: project.name,
            isCodeProject: project.isCode,
            branch: taskBranch(task),
            changedFiles: taskFileCount(task),
            updatedAt: taskUpdatedTimestamp(task),
            offline: !source.online,
            pull: task.pullStatus,
          })
        }
      } else if (
        !taskIsWorking(task) &&
        planAwaitingApproval(task) &&
        !attentionTaskKeys.has(taskKey)
      ) {
        const key = `plan:${source.runtimeId}:${task.id}`
        seenAttentionKeys.add(key)
        attentionTaskKeys.add(taskKey)
        needsYou.push({
          key,
          kind: 'plan',
          priority: 28,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          taskId: task.id,
          subjectTaskId: task.id,
          title: task.title,
          actionTitle: 'Plan ready for review',
          detail: 'Review and approve the proposed plan before the agent edits files',
          projectName: project.name,
          isCodeProject: project.isCode,
          branch: taskBranch(task),
          changedFiles: taskFileCount(task),
          updatedAt: taskUpdatedTimestamp(task),
          offline: !source.online,
        })
      } else if (task.status === 'failed' && !attentionTaskKeys.has(taskKey)) {
        const key = `error:${source.runtimeId}:${task.id}`
        seenAttentionKeys.add(key)
        attentionTaskKeys.add(taskKey)
        needsYou.push({
          key,
          kind: 'run-failed',
          priority: 30,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          taskId: task.id,
          subjectTaskId: task.id,
          title: task.title,
          actionTitle: 'Run failed',
          detail: task.activity?.trim() || 'Inspect the error and retry or adjust instructions',
          projectName: project.name,
          isCodeProject: project.isCode,
          branch: taskBranch(task),
          changedFiles: taskFileCount(task),
          updatedAt: taskUpdatedTimestamp(task),
          offline: !source.online,
        })
      } else if (
        task.waitingForFeedback &&
        !taskIsWorking(task) &&
        !isSnoozed(task, now) &&
        !attentionTaskKeys.has(taskKey)
      ) {
        const key = `feedback:${source.runtimeId}:${task.id}`
        seenAttentionKeys.add(key)
        attentionTaskKeys.add(taskKey)
        needsYou.push({
          key,
          kind: 'waiting-feedback',
          priority: 35,
          runtimeId: source.runtimeId,
          runtimeName: source.runtimeName,
          taskId: task.id,
          subjectTaskId: task.id,
          title: task.title,
          actionTitle: 'Waiting for feedback',
          detail: task.activity?.trim() || 'Agent paused and is waiting for your guidance',
          projectName: project.name,
          isCodeProject: project.isCode,
          branch: taskBranch(task),
          changedFiles: taskFileCount(task),
          updatedAt: taskUpdatedTimestamp(task),
          offline: !source.online,
        })
      }
    }

    // 5. Working now (In-flight threads & multi-agent swarms)
    for (const task of tasks) {
      if (task.archived || task.archivedAt || task.replica) continue
      if (task.delegation) continue
      const activeSubagentCount = countTaskActiveSubagents(task, sourceTasks)
      const isWorking = taskIsWorking(task) || activeSubagentCount > 0
      if (!isWorking) continue
      const project = projectMeta(reposById.get(task.repositoryId))
      const selfWorking = taskIsWorking(task) ? 1 : 0
      workingAgentCount += selfWorking + activeSubagentCount
      inFlight.push({
        key: `active:${source.runtimeId}:${task.id}`,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        taskId: task.id,
        title: task.title,
        projectName: project.name,
        isCodeProject: project.isCode,
        branch: taskBranch(task),
        activity:
          task.activity?.trim() ||
          (activeSubagentCount > 0
            ? `${activeSubagentCount} ${activeSubagentCount === 1 ? 'worker' : 'workers'} running`
            : 'Working…'),
        agentLabel: formatAgentLabel(task, sourceAgents),
        activeSubagentCount,
        isMultiAgent: activeSubagentCount > 0,
        isBot: Boolean(task.bot),
        startedAt: task.updatedAt ?? task.createdAt,
        offline: !source.online,
      })
    }

    // 6. Ready to review / continue
    for (const task of tasks) {
      const taskKey = `${source.runtimeId}:${task.id}`
      if (
        !isTaskReadyToReview(task, {
          now,
          hasAttention: attentionTaskKeys.has(taskKey),
        })
      ) {
        continue
      }
      const project = projectMeta(reposById.get(task.repositoryId))
      const totals = computeFileDiffTotals(task)
      const fileCount = taskFileCount(task)
      const hasDiff = project.isCode && (fileCount > 0 || Boolean(task.historyTotals?.hasChanges))
      readyToReview.push({
        key: `ready:${source.runtimeId}:${task.id}`,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        taskId: task.id,
        title: task.title,
        projectName: project.name,
        isCodeProject: project.isCode,
        branch: taskBranch(task),
        summary: readySummaryText(task),
        changedFiles: fileCount,
        additions: totals.additions,
        deletions: totals.deletions,
        hasDiff,
        pull: task.pullStatus,
        isBot: Boolean(task.bot),
        updatedAt: taskUpdatedTimestamp(task),
        offline: !source.online,
        canSettle: source.online && !task.bot && !task.archived && !task.archivedAt,
      })
    }

    // 7. Waiting thread barriers (parallel multi-agent orchestration)
    for (const barrier of source.activeBarriers ?? []) {
      if (barrier.status !== 'waiting') continue
      const key = `barrier:${source.runtimeId}:${barrier.id}`
      if (seenBarrierKeys.has(key)) continue
      seenBarrierKeys.add(key)
      const title =
        barrier.action.kind === 'new-thread'
          ? barrier.action.title?.trim() || barrier.action.prompt
          : barrier.action.prompt
      const targets = barrier.targets ?? []
      barriers.push({
        key,
        runtimeId: source.runtimeId,
        runtimeName: source.runtimeName,
        barrierId: barrier.id,
        title,
        mode: barrier.mode,
        doneCount: targets.filter((target) => target.satisfied).length,
        totalCount: targets.length,
        offline: !source.online,
      })
    }
  }

  needsYou.sort(compareAttention)
  inFlight.sort(
    (a, b) =>
      Number(b.isMultiAgent) - Number(a.isMultiAgent) ||
      b.activeSubagentCount - a.activeSubagentCount ||
      b.startedAt.localeCompare(a.startedAt) ||
      a.key.localeCompare(b.key),
  )
  readyToReview.sort(
    (a, b) =>
      Number(b.pull?.checks === 'passed') - Number(a.pull?.checks === 'passed') ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.key.localeCompare(b.key),
  )

  const mode: WorkHomeMode =
    workingAgentCount >= 2 || inFlight.length >= 2 || barriers.length > 0
      ? 'multi-agent'
      : inFlight.length === 1 || needsYou.length > 0 || readyToReview.length > 0
        ? 'focused'
        : 'calm'

  return {
    pulse: {
      needsYouCount: needsYou.length,
      workingThreadsCount: inFlight.length,
      workingAgentCount,
      activeBarriersCount: barriers.length,
      readyCount: readyToReview.length,
      onlineComputers,
      totalComputers: sources.length,
      mode,
      hasActivity:
        needsYou.length > 0 ||
        inFlight.length > 0 ||
        readyToReview.length > 0 ||
        barriers.length > 0,
    },
    needsYou,
    inFlight,
    readyToReview,
    barriers,
  }
}
