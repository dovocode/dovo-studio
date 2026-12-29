export type ThreadComposerAction = 'send' | 'sendNow' | 'queue' | 'steer'

export type ThreadComposerMode = 'queue' | 'stage' | 'direct' | 'steer'

export type ThreadComposerBucket =
  | 'running'
  | 'running_stopping'
  | 'bot_paused'
  | 'idle_paused_queue'
  | 'idle_draining_queue'
  | 'idle_empty'

export type ThreadActionCapabilities = {
  readonly directMessageSupported?: boolean
  readonly promptQueueStagingSupported?: boolean
  readonly queuePausePreservationSupported?: boolean
}

export type ThreadActionInput = {
  readonly threadKind: 'normal' | 'bot'
  readonly botPaused?: boolean
  readonly running: boolean
  readonly stopping?: boolean
  readonly queueCount: number
  readonly queuePaused: boolean
  readonly headPaused: boolean
  readonly hasMessages?: boolean
  readonly isDraftStatus?: boolean
  readonly stagingGapActive?: boolean
  readonly hasTurnSettings?: boolean
  readonly planMode?: boolean
  readonly pendingSteer?: boolean
  readonly preferredRunningAction?: 'queue' | 'steer'
  readonly retryMode?: ThreadComposerMode
  readonly retryPreserveQueuePause?: boolean
  readonly stoppedChildResume?: boolean
  readonly capabilities: ThreadActionCapabilities
}

export type ThreadActionPolicy = {
  readonly bucket: ThreadComposerBucket
  readonly allowedActions: readonly ThreadComposerAction[]
  readonly defaultAction: ThreadComposerAction
  readonly alternateRunningAction?: 'queue' | 'steer'
  readonly hasPausedQueue: boolean
  readonly canSteer: boolean
}

export type EncodedThreadActionRequest =
  | { readonly endpoint: '/api/tasks/steer' }
  | {
      readonly endpoint: '/api/tasks/message'
      readonly sendNow?: true
      readonly queueOnly?: true
      readonly preserveQueuePause?: true
    }

export type ThreadSendRaceErrorKind =
  | 'steer_turn_finished'
  | 'steer_turn_stopping'
  | 'steer_plan_only'
  | 'steer_busy'
  | 'steer_not_ready'
  | 'steer_goal_must_queue'
  | 'direct_agent_running'
  | 'non_recoverable'

export function threadActionToComposerMode(
  action: ThreadComposerAction,
  bucket: ThreadComposerBucket,
  options?: { readonly retryStage?: boolean; readonly retryPreserveQueuePause?: boolean },
): ThreadComposerMode {
  if (action === 'steer') return 'steer'
  if (action === 'sendNow') return 'direct'
  if (options?.retryPreserveQueuePause) return 'queue'
  if (
    action === 'queue' &&
    (bucket === 'idle_paused_queue' || bucket === 'bot_paused' || options?.retryStage)
  )
    return 'stage'
  return 'queue'
}

export function composerModeToThreadAction(
  mode: ThreadComposerMode,
  bucket: ThreadComposerBucket,
): ThreadComposerAction {
  if (mode === 'steer') return 'steer'
  if (mode === 'direct') return 'sendNow'
  if (mode === 'stage') return 'queue'
  if (bucket === 'idle_empty') return 'send'
  return 'queue'
}

export function resolveThreadComposerActions(input: ThreadActionInput): ThreadActionPolicy {
  const hasPausedQueue =
    input.queuePaused ||
    (input.queueCount > 0 && input.headPaused) ||
    Boolean(input.stagingGapActive)
  const canSteer =
    input.running &&
    !input.stopping &&
    !input.hasTurnSettings &&
    !input.planMode &&
    !input.pendingSteer

  if (input.running) {
    if (input.stopping) {
      return {
        bucket: 'running_stopping',
        allowedActions: ['queue'],
        defaultAction: 'queue',
        hasPausedQueue,
        canSteer: false,
      }
    }
    const allowedActions: readonly ThreadComposerAction[] = canSteer
      ? ['queue', 'steer']
      : ['queue']
    const defaultAction: ThreadComposerAction =
      input.retryPreserveQueuePause || !canSteer
        ? 'queue'
        : // An ordinary send keeps the order of messages that already wait.
          input.preferredRunningAction === 'steer' && input.queueCount === 0
          ? 'steer'
          : 'queue'
    return {
      bucket: 'running',
      allowedActions,
      defaultAction,
      alternateRunningAction: canSteer
        ? defaultAction === 'steer'
          ? 'queue'
          : 'steer'
        : undefined,
      hasPausedQueue,
      canSteer,
    }
  }

  if (input.threadKind === 'bot' && input.botPaused) {
    return {
      bucket: 'bot_paused',
      allowedActions: ['queue'],
      defaultAction: 'queue',
      hasPausedQueue,
      canSteer: false,
    }
  }

  if (input.stoppedChildResume) {
    return {
      bucket: hasPausedQueue
        ? 'idle_paused_queue'
        : input.queueCount > 0
          ? 'idle_draining_queue'
          : 'idle_empty',
      allowedActions: ['send'],
      defaultAction: 'send',
      hasPausedQueue,
      canSteer: false,
    }
  }

  if (hasPausedQueue) {
    const canDirect = input.capabilities.directMessageSupported === true
    const canStage = input.capabilities.promptQueueStagingSupported === true
    const allowedActions: readonly ThreadComposerAction[] =
      canDirect && canStage
        ? ['sendNow', 'queue']
        : canDirect
          ? ['sendNow']
          : canStage
            ? ['queue']
            : ['send']

    let defaultAction: ThreadComposerAction
    if (input.retryMode === 'stage' && canStage) {
      defaultAction = 'queue'
    } else if (input.retryMode === 'direct' && canDirect) {
      defaultAction = 'sendNow'
    } else if (input.retryPreserveQueuePause) {
      defaultAction = canStage ? 'queue' : allowedActions[0]!
    } else if (canDirect) {
      const stagingBeforeFirstTurn =
        Boolean(input.stagingGapActive) ||
        (input.queueCount > 0 && (Boolean(input.isDraftStatus) || !input.hasMessages))
      defaultAction = stagingBeforeFirstTurn && canStage ? 'queue' : 'sendNow'
    } else {
      defaultAction = allowedActions[0]!
    }

    return {
      bucket: 'idle_paused_queue',
      allowedActions,
      defaultAction,
      hasPausedQueue: true,
      canSteer: false,
    }
  }

  if (input.queueCount > 0) {
    return {
      bucket: 'idle_draining_queue',
      allowedActions: ['queue'],
      defaultAction: 'queue',
      hasPausedQueue: false,
      canSteer: false,
    }
  }

  return {
    bucket: 'idle_empty',
    allowedActions: ['send'],
    defaultAction: 'send',
    hasPausedQueue: false,
    canSteer: false,
  }
}

/** Says where the message goes, so that a jump past waiting messages is never a surprise. */
export function deliveryOrderLabel(
  action: ThreadComposerAction,
  input: Pick<ThreadActionInput, 'running' | 'queueCount' | 'planMode' | 'hasTurnSettings'>,
) {
  const queued = `${input.queueCount} queued ${input.queueCount === 1 ? 'message' : 'messages'}`
  if (action === 'steer' || action === 'sendNow') {
    const verb = action === 'steer' ? 'Steer now' : 'Send now'
    return input.queueCount ? `${verb}, ahead of ${queued}` : verb
  }
  if (input.queueCount === 0 && !input.running) return 'Runs now'
  const order = input.queueCount ? `Runs after ${queued}` : 'Runs after this turn'
  if (!input.running) return order
  if (input.planMode) return `${order}. A plan needs its own read-only turn.`
  if (input.hasTurnSettings) return `${order}. Its settings need their own turn.`
  return order
}

export function encodeThreadActionRequest(
  action: ThreadComposerAction,
  bucket: ThreadComposerBucket,
  capabilities: ThreadActionCapabilities,
  options?: {
    readonly stoppedChildResume?: boolean
    readonly explicitStage?: boolean
    readonly retryPreserveQueuePause?: boolean
  },
): EncodedThreadActionRequest {
  if (action === 'steer') {
    return { endpoint: '/api/tasks/steer' }
  }
  if (action === 'sendNow') {
    return { endpoint: '/api/tasks/message', sendNow: true }
  }
  if (action === 'queue') {
    if (options?.retryPreserveQueuePause && !options.explicitStage) {
      return capabilities.queuePausePreservationSupported === true
        ? { endpoint: '/api/tasks/message', preserveQueuePause: true }
        : { endpoint: '/api/tasks/message' }
    }
    if (options?.explicitStage || bucket === 'bot_paused' || bucket === 'idle_paused_queue') {
      if (capabilities.promptQueueStagingSupported === true) {
        return { endpoint: '/api/tasks/message', queueOnly: true }
      }
      if (capabilities.queuePausePreservationSupported === true) {
        return { endpoint: '/api/tasks/message', preserveQueuePause: true }
      }
      return { endpoint: '/api/tasks/message' }
    }
    if (capabilities.queuePausePreservationSupported === true) {
      return { endpoint: '/api/tasks/message', preserveQueuePause: true }
    }
    return { endpoint: '/api/tasks/message' }
  }
  if (options?.stoppedChildResume) {
    return { endpoint: '/api/tasks/message' }
  }
  if (capabilities.queuePausePreservationSupported === true) {
    return { endpoint: '/api/tasks/message', preserveQueuePause: true }
  }
  return { endpoint: '/api/tasks/message' }
}

export function resolveThreadSendRaceFallback(
  action: ThreadComposerAction,
  errorKind: ThreadSendRaceErrorKind,
  capabilities: ThreadActionCapabilities,
): EncodedThreadActionRequest | undefined {
  if (
    action === 'steer' &&
    (errorKind === 'steer_turn_finished' ||
      errorKind === 'steer_turn_stopping' ||
      errorKind === 'steer_plan_only' ||
      errorKind === 'steer_busy' ||
      errorKind === 'steer_not_ready' ||
      errorKind === 'steer_goal_must_queue')
  ) {
    return capabilities.queuePausePreservationSupported === true
      ? { endpoint: '/api/tasks/message', preserveQueuePause: true }
      : { endpoint: '/api/tasks/message' }
  }
  if (action === 'sendNow' && errorKind === 'direct_agent_running') {
    if (capabilities.promptQueueStagingSupported === true) {
      return { endpoint: '/api/tasks/message', queueOnly: true }
    }
    if (capabilities.queuePausePreservationSupported === true) {
      return { endpoint: '/api/tasks/message', preserveQueuePause: true }
    }
    return { endpoint: '/api/tasks/message' }
  }
  return undefined
}

const finishedTurnPatterns = [/the turn finished/i, /this run ended/i, /the claude turn finished/i]
const stoppingTurnPatterns = [/the turn is stopping/i]
const planOnlyPatterns = [
  /the agent is planning read-only/i,
  /queue this message to plan before the agent changes anything/i,
]
const steerBusyPatterns = [/a steering request is already being applied/i]
const steerNotReadyPatterns = [
  /not ready for steering/i,
  /update dovo or refresh this thread before steering/i,
]
const goalMustQueuePatterns = [/queue \/goal as a separate turn/i]
const directAgentRunningPatterns = [/the agent is running/i]

function conflictErrorMessage(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const status = 'status' in error ? error.status : undefined
  if (status !== undefined && status !== 409) return undefined
  return error instanceof Error
    ? error.message
    : 'message' in error && typeof error.message === 'string'
      ? error.message
      : ''
}

export function classifyThreadSendRaceError(error: unknown): ThreadSendRaceErrorKind {
  const message = conflictErrorMessage(error)
  if (!message) return 'non_recoverable'
  if (finishedTurnPatterns.some((pattern) => pattern.test(message))) return 'steer_turn_finished'
  if (stoppingTurnPatterns.some((pattern) => pattern.test(message))) return 'steer_turn_stopping'
  if (planOnlyPatterns.some((pattern) => pattern.test(message))) return 'steer_plan_only'
  if (steerBusyPatterns.some((pattern) => pattern.test(message))) return 'steer_busy'
  if (steerNotReadyPatterns.some((pattern) => pattern.test(message))) return 'steer_not_ready'
  if (goalMustQueuePatterns.some((pattern) => pattern.test(message))) return 'steer_goal_must_queue'
  if (directAgentRunningPatterns.some((pattern) => pattern.test(message)))
    return 'direct_agent_running'
  return 'non_recoverable'
}

export function resolveComposerSendRaceFallback(
  action: ThreadComposerAction,
  error: unknown,
  capabilities: ThreadActionCapabilities,
): EncodedThreadActionRequest | undefined {
  return resolveThreadSendRaceFallback(action, classifyThreadSendRaceError(error), capabilities)
}
