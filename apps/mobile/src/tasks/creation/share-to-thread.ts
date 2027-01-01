import {
  classifyThreadSendRaceError,
  encodeThreadActionRequest,
  resolveThreadComposerActions,
  resolveThreadSendRaceFallback,
  runtimeComputerName,
  type EncodedThreadActionRequest,
  type RuntimeOverview,
  type RuntimeProfile,
  type RuntimeSnapshot,
  type Task,
  type ThreadActionCapabilities,
  type ThreadComposerAction,
} from '@dovo/protocol'

export type OpenThreadRef = {
  readonly runtimeId: string
  readonly taskId: string
}

export type ShareThreadCandidate = {
  readonly key: string
  readonly runtimeId: string
  readonly taskId: string
  readonly profile: RuntimeProfile
  readonly snapshot: RuntimeSnapshot
  readonly task: Task
  readonly title: string
  readonly projectName: string
  readonly computerName: string
  readonly running: boolean
  readonly queueCount: number
  readonly queuePaused: boolean
  readonly isPreferred: boolean
  readonly sortTime: number
}

export type ShareSubmitIntent = 'send' | 'queue'

export type ShareThreadSubmitPlan = {
  readonly canSend: boolean
  readonly canQueue: boolean
  readonly primaryIntent: ShareSubmitIntent
  readonly sendAction: ThreadComposerAction
  readonly queueAction: ThreadComposerAction
  readonly sendLabel: 'Send' | 'Send now' | 'Steer'
  readonly queueLabel: 'Queue'
  readonly buildRequest: (intent: ShareSubmitIntent) => {
    readonly action: ThreadComposerAction
    readonly request: EncodedThreadActionRequest
    readonly runId?: string
  }
  readonly resolveFallback: (
    action: ThreadComposerAction,
    error: unknown,
  ) => EncodedThreadActionRequest | undefined
}

/** Extracts the active thread target from an Expo Router pathname such as `/thread/<runtimeId>/<taskId>`. */
export function parseOpenThreadRoute(pathname: string): OpenThreadRef | null {
  const match = /\/thread\/([^/?#]+)\/([^/?#]+)/.exec(pathname)
  if (!match) return null
  try {
    const runtimeId = decodeURIComponent(match[1]!)
    const taskId = decodeURIComponent(match[2]!)
    return runtimeId && taskId ? { runtimeId, taskId } : null
  } catch {
    return null
  }
}

function taskActivityTime(task: Task): number {
  const lastMessageAt = task.messages.at(-1)?.createdAt
  const raw = task.updatedAt || lastMessageAt || task.createdAt
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

function isShareEligibleTask(task: Task): boolean {
  if (task.archived || task.archivedAt) return false
  if (task.example) return false
  if (task.sideThread) return false
  return true
}

/** Collects active non-archived threads across all online computers, boosting the previously viewed thread first. */
export function selectShareThreads(
  overviews: readonly RuntimeOverview[],
  preferred: OpenThreadRef | null,
  query: string,
): ShareThreadCandidate[] {
  const normalizedQuery = query.trim().toLowerCase()
  const candidates: ShareThreadCandidate[] = []

  for (const overview of overviews) {
    if (!overview.connected || !overview.snapshot) continue
    const snapshot = overview.snapshot
    const computerName = runtimeComputerName(overview)
    const repoNames = new Map(
      snapshot.workspace.repositories.map((repo) => [repo.id, repo.name || repo.id]),
    )
    for (const task of snapshot.workspace.tasks) {
      if (!isShareEligibleTask(task)) continue
      const title = task.title?.trim() || 'Untitled thread'
      const projectName = task.bot
        ? 'Bot'
        : task.repositoryId
          ? (repoNames.get(task.repositoryId) ?? '')
          : 'No project'
      const isPreferred =
        preferred !== null &&
        preferred.runtimeId === overview.profile.id &&
        preferred.taskId === task.id
      if (normalizedQuery) {
        const haystack = `${title} ${projectName} ${computerName}`.toLowerCase()
        if (!haystack.includes(normalizedQuery)) continue
      }
      candidates.push({
        key: `${overview.profile.id}:${task.id}`,
        runtimeId: overview.profile.id,
        taskId: task.id,
        profile: overview.profile,
        snapshot,
        task,
        title,
        projectName,
        computerName,
        running: task.status === 'running' || Boolean(task.activeRunId),
        queueCount: task.queue?.length ?? 0,
        queuePaused: task.queuePaused === true || task.queue?.[0]?.paused === true,
        isPreferred,
        sortTime: taskActivityTime(task),
      })
    }
  }

  candidates.sort((a, b) => {
    if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1
    if (a.running !== b.running) return a.running ? -1 : 1
    if (b.sortTime !== a.sortTime) return b.sortTime - a.sortTime
    return a.title.localeCompare(b.title)
  })
  return candidates
}

/** The thread a share starts on. A chosen share target never falls back to a different thread. */
export function defaultShareThread(
  candidates: readonly ShareThreadCandidate[],
  target: { readonly threadId?: string; readonly runtimeId?: string },
): ShareThreadCandidate | undefined {
  if (!target.threadId) return candidates[0]
  return candidates.find(
    (candidate) =>
      candidate.taskId === target.threadId &&
      (!target.runtimeId || candidate.runtimeId === target.runtimeId),
  )
}

function capabilitiesFor(snapshot: RuntimeSnapshot): ThreadActionCapabilities {
  return {
    directMessageSupported: snapshot.directMessageSupported === true,
    promptQueueStagingSupported: snapshot.promptQueueStagingSupported === true,
    queuePausePreservationSupported: snapshot.queuePausePreservationSupported === true,
  }
}

/** Resolves Send vs Queue actions and older-runtime capability fallbacks for sharing into an existing thread. */
export function resolveShareThreadSubmit(
  task: Task,
  snapshot: RuntimeSnapshot,
): ShareThreadSubmitPlan {
  const capabilities = capabilitiesFor(snapshot)
  const running = task.status === 'running'
  const queueCount = task.queue?.length ?? 0
  const policy = resolveThreadComposerActions({
    threadKind: task.bot ? 'bot' : 'normal',
    botPaused: task.bot?.state === 'paused',
    running,
    queueCount,
    queuePaused: task.queuePaused === true,
    headPaused: task.queue?.[0]?.paused === true,
    hasMessages: task.messages.length > 0,
    isDraftStatus: task.status === 'draft' || (task.status as string) === 'idle',
    pendingSteer: Boolean(task.queue?.some((item) => item.steering)),
    capabilities,
  })

  const canSteer = policy.bucket === 'running' && policy.canSteer && Boolean(task.activeRunId)
  const canSend =
    policy.allowedActions.includes('send') || policy.allowedActions.includes('sendNow') || canSteer
  const canQueue =
    policy.allowedActions.includes('queue') || capabilities.promptQueueStagingSupported === true

  const sendAction: ThreadComposerAction = canSteer
    ? 'steer'
    : policy.allowedActions.includes('sendNow')
      ? 'sendNow'
      : 'send'
  const queueAction: ThreadComposerAction = 'queue'

  const primaryIntent: ShareSubmitIntent =
    policy.bucket === 'running' ||
    policy.bucket === 'running_stopping' ||
    policy.bucket === 'bot_paused' ||
    policy.bucket === 'idle_draining_queue'
      ? 'queue'
      : canSend
        ? 'send'
        : 'queue'

  const sendLabel: 'Send' | 'Send now' | 'Steer' = canSteer
    ? 'Steer'
    : sendAction === 'sendNow'
      ? 'Send now'
      : 'Send'

  return {
    canSend,
    canQueue,
    primaryIntent,
    sendAction,
    queueAction,
    sendLabel,
    queueLabel: 'Queue',
    buildRequest: (intent) => {
      const action = intent === 'queue' ? queueAction : sendAction
      const explicitStage =
        intent === 'queue' &&
        (policy.bucket === 'idle_empty' ||
          policy.bucket === 'idle_paused_queue' ||
          policy.bucket === 'bot_paused')
      const request = encodeThreadActionRequest(action, policy.bucket, capabilities, {
        explicitStage,
      })
      return {
        action,
        request,
        runId: request.endpoint === '/api/tasks/steer' ? task.activeRunId : undefined,
      }
    },
    resolveFallback: (action, error) => {
      const kind = classifyThreadSendRaceError(error)
      return resolveThreadSendRaceFallback(action, kind, capabilities)
    },
  }
}
