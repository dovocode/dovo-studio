import type { TaskTurn } from '@dovo/protocol'

export const userCancellationMessage = 'Cancelled by user'

/** The provider reported a stop that Dovo did not request. */
export class ProviderEndedTurn extends Error {}
/** The process or connection went away, so what the provider received is unknown. */
export class ProviderConnectionLost extends Error {}

/** Uses recorded facts only. A stop with any other origin has no attribution. */
export function turnEndCause(error: unknown, signal: AbortSignal): TaskTurn['endCause'] {
  if (signal.aborted)
    return signal.reason instanceof Error && signal.reason.message === userCancellationMessage
      ? 'user'
      : undefined
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause instanceof ProviderEndedTurn) return 'provider'
    if (cause instanceof ProviderConnectionLost) return 'connection'
  }
  return undefined
}
