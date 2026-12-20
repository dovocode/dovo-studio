import { Effect, Fiber } from 'effect'

export type ReconnectingOptions = {
  /** Sustained connected duration required before clearing backoff history (default 20s). */
  healthyAfterMs?: number
  now?: () => number
  /** Return true when an error is permanent (e.g. removed resource or revoked auth) and retries should park until restart(). */
  isPermanentError?: (error: Error) => boolean
  /** Invoked once when reconnection parks on a permanent failure. */
  onParked?: (error: Error) => void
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
  const healthyAfterMs = options?.healthyAfterMs ?? 20_000
  const now = options?.now ?? Date.now
  const work = Effect.gen(function* () {
    while (!stopped && !parked) {
      let healthySince: number | undefined
      let attemptError: Error | undefined
      yield* Effect.tryPromise({
        try: (signal) =>
          connect(signal, () => {
            healthySince ??= now()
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
        yield* Effect.sync(() => options.onParked?.(attemptError!)).pipe(
          Effect.catchCause(Effect.logError),
        )
        return
      }
      if (stopped) return
      if (healthySince !== undefined && now() - healthySince >= healthyAfterMs) delay = 1000
      // Jitter keeps clients of a restarted host from reconnecting in lockstep.
      const wait = Math.round(delay * (1 + Math.random() * 0.2))
      delay = Math.min(delay * 2, 30000)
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
    restart() {
      if (stopped) return
      parked = false
      delay = 1000
      const waitPrevious = interruptCurrent()
      fiber = Effect.runFork(
        Effect.promise(() => waitPrevious).pipe(
          Effect.andThen(Effect.suspend(() => (stopped ? Effect.void : work))),
        ),
      )
    },
    stop() {
      stopped = true
      return interruptCurrent()
    },
  }
}
