export type StreamProbeOutcome =
  | { state: 'healthy' }
  | { state: 'settled'; status: string; reason?: string }
  | { state: 'unreachable'; reason: string }

export interface WedgedStreamProbeOptions {
  /** Milliseconds of silence before probing the server for live run state (default 8000ms). */
  silenceMs?: number
  /** Probe the runtime for the true state of the active run. */
  probe: (signal: AbortSignal) => Promise<StreamProbeOutcome>
  /** Called only when the server confirms the stream was wedged/ended or unreachable. */
  onWedged: (outcome: Exclude<StreamProbeOutcome, { state: 'healthy' }>) => void
  /** Timeout for each probe HTTP request (default 4000ms). */
  probeTimeoutMs?: number
}

/** Detects open run streams that stop passing bytes within seconds, checks the runtime for
 * the true run state, and leaves genuinely slow healthy runs untouched. */
export function startWedgedStreamProbe(options: WedgedStreamProbeOptions) {
  const silenceMs = Math.max(1_000, options.silenceMs ?? 8_000)
  const probeTimeoutMs = Math.max(500, options.probeTimeoutMs ?? 4_000)
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let inflight: AbortController | undefined

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const arm = () => {
    clearTimer()
    if (disposed) return
    timer = setTimeout(() => {
      void runProbe()
    }, silenceMs)
  }

  const runProbe = async () => {
    if (disposed) return
    inflight?.abort()
    const controller = new AbortController()
    inflight = controller
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, probeTimeoutMs)
    try {
      const outcome = await options.probe(controller.signal)
      clearTimeout(timeout)
      if (disposed || (!timedOut && controller.signal.aborted)) return
      if (timedOut) {
        disposed = true
        options.onWedged({
          state: 'unreachable',
          reason: 'Run stream probe timed out.',
        })
        return
      }
      if (outcome.state === 'healthy') {
        // Server confirmed the turn is still genuinely working — re-arm silently.
        arm()
        return
      }
      disposed = true
      options.onWedged(outcome)
    } catch (error) {
      clearTimeout(timeout)
      if (disposed || (!timedOut && controller.signal.aborted)) return
      disposed = true
      options.onWedged({
        state: 'unreachable',
        reason: timedOut
          ? 'Run stream probe timed out.'
          : error instanceof Error
            ? error.message
            : 'Run stream probe timed out.',
      })
    } finally {
      if (inflight === controller) inflight = undefined
    }
  }

  arm()

  return {
    /** Call whenever bytes or events arrive on the live stream. */
    activity() {
      if (disposed) return
      inflight?.abort()
      inflight = undefined
      arm()
    },
    /** Clean up timers and in-flight probes when the turn finishes or unmounts. */
    stop() {
      disposed = true
      clearTimer()
      inflight?.abort()
      inflight = undefined
    },
  }
}
