import { Effect, Fiber } from 'effect'

export type ReconnectStatus = 'connecting' | 'connected' | 'waiting' | 'parked' | 'stopped'

export type ReconnectState = {
  status: ReconnectStatus
  attempt: number
  nextRetryAt: number | null
  parked: boolean
  lastError?: string
}

export type ReconnectingOptions = {
  /** Sustained connected duration required before clearing backoff history (default 20s). */
  healthyAfterMs?: number
  now?: () => number
  /** Return true when an error is permanent (e.g. removed resource or revoked auth) and retries should park until restart(). */
  isPermanentError?: (error: Error) => boolean
  /** Invoked once when reconnection parks on a permanent failure. */
  onParked?: (error: Error) => void
  /** Invoked whenever connection attempt, connected status, retry schedule, or parked state changes. */
  onStateChange?: (state: ReconnectState) => void
}

/** Identifies terminal/session errors that waiting and retrying cannot recover from. */
export function isPermanentTerminalError(error: Error): boolean {
  const maybeStatus = (error as Error & { status?: unknown }).status
  const status = typeof maybeStatus === 'number' ? maybeStatus : undefined
  if (status === 401 || status === 403 || status === 404 || status === 410) return true
  const msg = error.message.toLowerCase()
  return (
    msg.includes('terminal not found') ||
    msg.includes('unknown terminal') ||
    msg.includes('terminal was closed') ||
    msg.includes('terminal has closed') ||
    msg.includes('terminal removed') ||
    msg.includes('session closed') ||
    msg.includes('session not found') ||
    msg.includes('pairing revoked') ||
    msg.includes('unauthorized') ||
    msg.includes('forbidden') ||
    /\b(401|403|404|410|4401|4403|4404|4410)\b/.test(msg)
  )
}

/** Owns one connection attempt/session, including its abort cleanup and bounded backoff. */
export function startReconnecting(
  connect: (signal: AbortSignal, connected: () => void) => Promise<void>,
  onError: (error: Error) => void,
  options?: ReconnectingOptions,
) {
  let stopped = false
  let parked = false
  let delay = 1000
  let attempt = 0
  const healthyAfterMs = options?.healthyAfterMs ?? 20_000
  const now = options?.now ?? Date.now
  let currentState: ReconnectState = {
    status: 'connecting',
    attempt: 0,
    nextRetryAt: null,
    parked: false,
  }
  const emitState = (next: ReconnectState) => {
    currentState = next
    try {
      options?.onStateChange?.(next)
    } catch {
      /* Listener errors must not halt reconnection. */
    }
  }
  const work = Effect.gen(function* () {
    while (!stopped && !parked) {
      let healthySince: number | undefined
      let attemptError: Error | undefined
      attempt++
      emitState({
        status: 'connecting',
        attempt,
        nextRetryAt: null,
        parked: false,
        lastError: currentState.lastError,
      })
      yield* Effect.tryPromise({
        try: (signal) =>
          connect(signal, () => {
            healthySince ??= now()
            emitState({
              status: 'connected',
              attempt,
              nextRetryAt: null,
              parked: false,
            })
          }),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }).pipe(
        Effect.catch((error) => {
          attemptError = error
          // A faulty reporting callback must not end reconnection for the session's lifetime.
          return Effect.sync(() => onError(error)).pipe(Effect.catchCause(Effect.logError))
        }),
      )
      if (attemptError && options?.isPermanentError?.(attemptError)) {
        parked = true
        emitState({
          status: 'parked',
          attempt,
          nextRetryAt: null,
          parked: true,
          lastError: attemptError.message,
        })
        yield* Effect.sync(() => options.onParked?.(attemptError!)).pipe(
          Effect.catchCause(Effect.logError),
        )
        return
      }
      if (stopped) return
      if (healthySince !== undefined && now() - healthySince >= healthyAfterMs) {
        delay = 1000
        attempt = 0
      }
      // Jitter keeps clients of a restarted host from reconnecting in lockstep.
      const wait = Math.round(delay * (1 + Math.random() * 0.2))
      delay = Math.min(delay * 2, 30000)
      emitState({
        status: 'waiting',
        attempt,
        nextRetryAt: now() + wait,
        parked: false,
        lastError: attemptError?.message,
      })
      yield* Effect.sleep(wait)
    }
  })
  let fiber: Fiber.Fiber<unknown, never> = Effect.runFork(work)
  // Serialize interruptions so rapid restart()/stop() calls never orphan an earlier fiber or
  // let a replacement connect() overlap while the previous attempt is still tearing down.
  let previousStop: Promise<void> = Promise.resolve()
  const interruptCurrent = () => {
    const old = fiber
    const stopping = Effect.runPromise(Fiber.interrupt(old)).then(
      () => undefined,
      () => undefined,
    )
    previousStop = previousStop.then(() => stopping)
    return previousStop
  }
  return {
    isParked: () => parked,
    state: (): ReconnectState => currentState,
    restart() {
      if (stopped) return
      parked = false
      delay = 1000
      attempt = 0
      const waitPrevious = interruptCurrent()
      fiber = Effect.runFork(
        Effect.promise(() => waitPrevious).pipe(
          Effect.andThen(Effect.suspend(() => (stopped ? Effect.void : work))),
        ),
      )
    },
    stop() {
      stopped = true
      emitState({
        status: 'stopped',
        attempt,
        nextRetryAt: null,
        parked,
        lastError: currentState.lastError,
      })
      return interruptCurrent()
    },
  }
}
