export type FirstReplyPhase =
  | 'saved-locally'
  | 'accepted-by-computer'
  | 'waiting-for-history'
  | 'waiting-for-agent'

export type FirstReplyStatus = {
  readonly phase: FirstReplyPhase
  readonly label: string
  readonly canRefreshConversation: boolean
  readonly resendsPrompt: false
}

/**
 * Derives one quiet in-chat status line for a delayed first reply (#8).
 * Offers "Refresh conversation" only when the thread is accepted/summarized but history detail is missing.
 * That action strictly refreshes detail and never resends the prompt.
 */
export function resolveFirstReplyStatus(input: {
  readonly computerName: string
  readonly hasPendingLocalPrompt: boolean
  readonly postInFlight: boolean
  readonly acceptedByComputer: boolean
  readonly hasHostedSummary: boolean
  readonly detailLoaded: boolean
  readonly messageCount: number
  readonly hasAssistantReply: boolean
}): FirstReplyStatus | null {
  if (input.hasAssistantReply) return null
  if (
    !input.hasPendingLocalPrompt &&
    !input.postInFlight &&
    !input.acceptedByComputer &&
    !input.hasHostedSummary
  ) {
    return null
  }

  const host = input.computerName.trim() || 'your computer'

  if (!input.acceptedByComputer && !input.hasHostedSummary) {
    return {
      phase: 'saved-locally',
      label: 'Saved locally',
      canRefreshConversation: false,
      resendsPrompt: false,
    }
  }

  if (!input.detailLoaded && input.messageCount === 0) {
    if (input.hasHostedSummary) {
      return {
        phase: 'waiting-for-history',
        label: `Waiting for history from ${host}`,
        canRefreshConversation: true,
        resendsPrompt: false,
      }
    }
    return {
      phase: 'accepted-by-computer',
      label: `Accepted by ${host}`,
      canRefreshConversation: true,
      resendsPrompt: false,
    }
  }

  return {
    phase: 'waiting-for-agent',
    label: `Waiting for agent on ${host}`,
    canRefreshConversation: false,
    resendsPrompt: false,
  }
}

/** Deduplicates messages when delayed history arrives after an optimistic/local first prompt (#8). */
export function mergeFirstReplyMessages<T extends { readonly id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set<string>()
  const merged: T[] = []
  for (const item of [...existing, ...incoming]) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(item)
  }
  return merged
}
