import {
  decideBackgroundCompactionStart,
  decideTurnBoundaryCompactionSwap,
  type BackgroundCompactionProvider,
  type BackgroundCompactionState,
  type CompactionStartInput,
  type TurnBoundarySwapDecision,
} from '@dovo/protocol'

export interface PreparedForkResult {
  forkSessionId: string
}

export interface BackgroundCompactionTrigger {
  taskId: string
  provider: BackgroundCompactionProvider
  sessionId: string
  attemptId: string
  messageCount: number
  usageRatio: number
  enabled: boolean
  thresholdRatio?: number
}

/**
 * Coordinates non-blocking background compaction across active coding turns.
 * - For Claude, runs compaction on a fork while the live turn finishes and swaps at the turn
 *   boundary only when both `sessionId` and `attemptId` still match.
 * - For Codex / OpenCode, kicks off native background compaction once per turn window.
 */
export class BackgroundCompactionCoordinator {
  private readonly states = new Map<string, BackgroundCompactionState>()
  private readonly inFlight = new Map<string, Promise<void>>()
  /** Track the last native compaction attempt per `(taskId, sessionId)` so Codex/OpenCode cannot loop inside one turn. */
  private readonly nativeAttemptCooldown = new Map<string, string>()

  getState(taskId: string): BackgroundCompactionState {
    return this.states.get(taskId) ?? { phase: 'idle' }
  }

  /** Cancel or invalidate any prepared fork (e.g. when a session resets or switches provider). */
  reset(taskId: string): void {
    this.states.delete(taskId)
    this.inFlight.delete(taskId)
    for (const key of this.nativeAttemptCooldown.keys()) {
      if (key.startsWith(`${taskId}\0`)) this.nativeAttemptCooldown.delete(key)
    }
  }

  /**
   * Evaluate whether to start background compaction for `trigger` and launch `runner` asynchronously.
   * Returns `'start-fork' | 'start-native' | 'skip'`.
   */
  maybeStart(
    trigger: BackgroundCompactionTrigger,
    runner: (
      mode: 'start-fork' | 'start-native',
      trigger: BackgroundCompactionTrigger,
    ) => Promise<PreparedForkResult | void>,
  ): 'start-fork' | 'start-native' | 'skip' {
    const current = this.getState(trigger.taskId)
    const input: CompactionStartInput = {
      enabled: trigger.enabled,
      provider: trigger.provider,
      phase: current.phase,
      usageRatio: trigger.usageRatio,
      thresholdRatio: trigger.thresholdRatio,
      hasSessionId: trigger.sessionId.length > 0,
      activeAttempt: trigger.attemptId.length > 0,
    }
    const decision = decideBackgroundCompactionStart(input)
    if (decision === 'skip') return 'skip'
    const nativeCooldownKey = `${trigger.taskId}\0${trigger.sessionId}`
    if (
      decision === 'start-native' &&
      this.nativeAttemptCooldown.get(nativeCooldownKey) === trigger.attemptId
    ) {
      return 'skip'
    }
    if (decision === 'start-native') {
      this.nativeAttemptCooldown.set(nativeCooldownKey, trigger.attemptId)
    }

    const startedAt = new Date().toISOString()
    const startingState: BackgroundCompactionState = {
      phase: 'preparing',
      provider: trigger.provider,
      baseSessionId: trigger.sessionId,
      baseAttemptId: trigger.attemptId,
      forkedAtMessageCount: trigger.messageCount,
      startedAt,
    }
    this.states.set(trigger.taskId, startingState)

    const work = Promise.resolve()
      .then(() => runner(decision, trigger))
      .then((result) => {
        const latest = this.states.get(trigger.taskId)
        if (
          !latest ||
          latest.baseSessionId !== trigger.sessionId ||
          latest.baseAttemptId !== trigger.attemptId
        ) {
          return
        }
        if (decision === 'start-fork') {
          if (!result?.forkSessionId) {
            this.states.set(trigger.taskId, {
              ...latest,
              phase: 'failed',
              error: 'Compaction fork did not return a session ID.',
            })
            return
          }
          this.states.set(trigger.taskId, {
            ...latest,
            phase: 'ready',
            forkSessionId: result.forkSessionId,
            readyAt: new Date().toISOString(),
          })
          return
        }
        // Native Codex/OpenCode background compaction finishes in-place.
        this.states.set(trigger.taskId, { phase: 'idle' })
      })
      .catch((error: unknown) => {
        const latest = this.states.get(trigger.taskId)
        if (
          !latest ||
          latest.baseSessionId !== trigger.sessionId ||
          latest.baseAttemptId !== trigger.attemptId
        ) {
          return
        }
        this.states.set(trigger.taskId, {
          ...latest,
          phase: 'failed',
          error: error instanceof Error ? error.message.slice(0, 380) : String(error).slice(0, 380),
        })
      })
      .finally(() => {
        if (this.inFlight.get(trigger.taskId) === work) {
          this.inFlight.delete(trigger.taskId)
        }
      })

    this.inFlight.set(trigger.taskId, work)
    return decision
  }

  /** Wait for an active background compaction task to settle (used by tests & graceful shutdown). */
  async waitFor(taskId: string): Promise<BackgroundCompactionState> {
    await this.inFlight.get(taskId)
    return this.getState(taskId)
  }

  /**
   * Decide at a turn boundary whether to swap the thread onto the prepared compaction fork,
   * discard it as stale, or keep the current session.
   */
  resolveTurnBoundary(input: {
    taskId: string
    provider: string | undefined
    currentSessionId: string | undefined
    currentAttemptId: string | undefined
    currentMessageCount: number
    manualCompactRequested: boolean
    nextTurnWouldExceedLimit: boolean
  }): {
    decision: TurnBoundarySwapDecision
    forkSessionId?: string
    deltaFromMessageCount?: number
  } {
    const state = this.getState(input.taskId)
    const remainingDeltaMessages = Math.max(
      0,
      input.currentMessageCount - (state.forkedAtMessageCount ?? input.currentMessageCount),
    )
    const decision = decideTurnBoundaryCompactionSwap({
      phase: state.phase,
      provider: input.provider,
      sessionMatches:
        !!state.baseSessionId && state.baseSessionId === (input.currentSessionId ?? ''),
      attemptMatches:
        !!state.baseAttemptId && state.baseAttemptId === (input.currentAttemptId ?? ''),
      hasForkSession: !!state.forkSessionId,
      manualCompactRequested: input.manualCompactRequested,
      nextTurnWouldExceedLimit: input.nextTurnWouldExceedLimit,
      remainingDeltaMessages,
    })

    if (decision === 'discard-stale') {
      this.states.set(input.taskId, { phase: 'idle' })
      return { decision }
    }
    if (decision === 'swap-with-delta' || decision === 'swap-direct') {
      const forkSessionId = state.forkSessionId
      const deltaFromMessageCount = state.forkedAtMessageCount
      this.states.set(input.taskId, { phase: 'idle' })
      return {
        decision,
        forkSessionId,
        ...(decision === 'swap-with-delta' ? { deltaFromMessageCount } : {}),
      }
    }
    return { decision }
  }
}
