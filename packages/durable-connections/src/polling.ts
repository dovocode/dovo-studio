import { Cause, Effect, Result, Fiber, Queue } from 'effect'

type PollingOptions<E> = {
  interval: number | (() => number)
  onError: (error: E) => void
  immediate?: boolean
  /** Park without a timer while false; call refresh when availability changes. */
  enabled?: () => boolean
  /** Stretch the wait after consecutive failures, up to this many milliseconds. */
  backoff?: number
}

/** One owned worker; timer and foreground wakeups coalesce instead of overlapping. */
export function startPolling<E>(work: Effect.Effect<void, E>, options: PollingOptions<E>) {
  const wakeups = Effect.runSync(Queue.dropping<void>(1))
  let stopped = false
  let failures = 0
  let nextAllowedAt = 0
  let forced = false
  let parked = false
  const hasBackoff = () => !!options.backoff && options.backoff > interval()
  const refresh = () => {
    if (stopped) return
    nextAllowedAt = 0
    forced = true
    Effect.runSync(Queue.offer(wakeups, undefined))
  }
  /** Re-evaluate polling availability without cutting short an active failure backoff. */
  const wake = () => {
    if (stopped) return
    if (parked || !hasBackoff() || failures === 0 || Date.now() >= nextAllowedAt)
      Effect.runSync(Queue.offer(wakeups, undefined))
  }
  // The interval runs from completion, so a slow read is never followed by an immediate one.
  const interval = () =>
    typeof options.interval === 'function' ? options.interval() : options.interval
  const delay = () => {
    const wait = interval()
    if (!failures || !options.backoff || options.backoff <= wait) return wait
    const grown = Math.min(wait * 2 ** Math.min(failures, 16), options.backoff)
    // Jitter keeps several clients of one recovering host from retrying in lockstep.
    return Math.round(grown * (0.8 + Math.random() * 0.2))
  }
  const enabled = () => options.enabled?.() !== false
  const waitNext = Effect.gen(function* () {
    let waited = false
    while (!stopped) {
      if (!enabled()) {
        parked = true
        yield* Queue.take(wakeups).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              parked = false
            }),
          ),
        )
        if (!enabled()) continue
        if (forced || !hasBackoff() || failures === 0 || Date.now() >= nextAllowedAt) return
        continue
      }
      if (forced) {
        yield* Queue.poll(wakeups)
        return
      }
      const remaining =
        hasBackoff() && failures > 0 && nextAllowedAt > 0
          ? Math.max(0, nextAllowedAt - Date.now())
          : waited
            ? 0
            : delay()
      if (remaining <= 0) return
      waited = true
      yield* Effect.raceFirst(Queue.take(wakeups), Effect.sleep(remaining)).pipe(Effect.asVoid)
      if (forced) {
        yield* Queue.poll(wakeups)
        return
      }
      if (!enabled()) continue
      if (!hasBackoff() || failures === 0 || Date.now() >= nextAllowedAt) return
    }
  })
  const cycle = Effect.suspend(() => {
    forced = false
    return enabled() ? work : Effect.void
  }).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        if (enabled()) {
          failures = 0
          nextAllowedAt = 0
        }
      }),
    ),
    // A defect (a rejected Effect.promise, a synchronous throw) in one cycle must not end the
    // worker for good: record it like a failure and poll again. Interruption still stops it.
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause)
        : Effect.sync(() => {
            failures++
            nextAllowedAt = hasBackoff() ? Date.now() + delay() : 0
          }).pipe(
            Effect.andThen(
              Result.match(Cause.findError(cause), {
                onSuccess: (error) => Effect.sync(() => options.onError(error)),
                onFailure: (defect) => Effect.logError('Polling cycle failed', defect),
              }),
            ),
            // A faulty reporting callback must not take down the owned polling worker.
            Effect.catchCause(Effect.logError),
          ),
    ),
    Effect.andThen(waitNext),
  )
  const fiber = Effect.runFork(
    Effect.gen(function* () {
      if (options.immediate === false) yield* waitNext
      yield* Effect.forever(cycle)
    }).pipe(
      Effect.tapCause((cause) =>
        Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          stopped = true
        }).pipe(Effect.andThen(Queue.shutdown(wakeups))),
      ),
    ),
  )
  return {
    wake,
    refresh,
    retryNow: refresh,
    stop: () => {
      stopped = true
      return Effect.runPromise(Fiber.interrupt(fiber)).then(() => undefined)
    },
  }
}
