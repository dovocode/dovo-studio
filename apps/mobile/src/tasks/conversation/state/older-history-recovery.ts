export const DEFAULT_OLDER_HISTORY_DEADLINE_MS = 15_000

export class OlderHistoryTimeoutError extends Error {
  readonly timedOut = true
  constructor(deadlineMs: number) {
    super(
      `Loading older messages timed out after ${Math.round(deadlineMs / 1000)}s. Tap Retry after reconnecting.`,
    )
    this.name = 'OlderHistoryTimeoutError'
  }
}

/** Wraps an older-history fetch with an independent deadline that aborts hung dropped connections (#55). */
export async function runWithHistoryDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  deadlineMs = DEFAULT_OLDER_HISTORY_DEADLINE_MS,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  if (parentSignal?.aborted) throw parentSignal.reason
  const onParentAbort = () => controller.abort(parentSignal?.reason)
  parentSignal?.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(
    () => controller.abort(new OlderHistoryTimeoutError(deadlineMs)),
    deadlineMs,
  )
  // A transport can stay pending after abort, especially across a network switch.
  const interrupted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {
      once: true,
    })
  })
  try {
    return await Promise.race([interrupted, work(controller.signal)])
  } finally {
    clearTimeout(timer)
    parentSignal?.removeEventListener('abort', onParentAbort)
  }
}
