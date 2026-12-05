const finishedTurnPatterns = [/the turn finished/i, /this run ended/i, /the claude turn finished/i]

/**
 * True when a `/api/tasks/steer` request was rejected because the active turn ended
 * while the client was sending, so retrying as a normal follow-up message is safe.
 */
export function isFinishedTurnSteerError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const status = 'status' in error ? error.status : undefined
  if (status !== undefined && status !== 409) return false
  const message =
    error instanceof Error
      ? error.message
      : 'message' in error && typeof error.message === 'string'
        ? error.message
        : ''
  return finishedTurnPatterns.some((pattern) => pattern.test(message))
}
