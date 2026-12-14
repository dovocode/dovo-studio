import { Effect, Fiber } from 'effect'

export type ReconnectingOptions = {
  /** Sustained connected duration required before clearing backoff history (default 20s). */
  healthyAfterMs?: number
  now?: () => number
}

/** Owns one connection attempt/session, including its abort cleanup and bounded backoff. */
export function startReconnecting(
  connect: (signal: AbortSignal, connected: () => void) => Promise<void>,
  onError: (error: Error) => void,
  options?: ReconnectingOptions,
) {
  let stopped = false
  let delay = 1000
  const healthyAfterMs = options?.healthyAfterMs ?? 20_000
  const now = options?.now ?? Date.now
  const work = Effect.forever(
    Effect.suspend(() => {
      let healthySince: number | undefined
      return Effect.tryPromise({
        try: (signal) =>
          connect(signal, () => {
            healthySince ??= now()
          }),
        catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
      }).pipe(
        Effect.catch((error) =>
          // A faulty reporting callback must not end reconnection for the session's lifetime.
          Effect.sync(() => onError(error)).pipe(Effect.catchCause(Effect.logError)),
        ),
        Effect.andThen(
          Effect.suspend(() => {
            if (healthySince !== undefined && now() - healthySince >= healthyAfterMs) delay = 1000
            // Jitter keeps clients of a restarted host from reconnecting in lockstep.
            const wait = Math.round(delay * (1 + Math.random() * 0.2))
            delay = Math.min(delay * 2, 30000)
            return Effect.sleep(wait)
          }),
        ),
      )
    }),
  )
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
    restart() {
      if (stopped) return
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
