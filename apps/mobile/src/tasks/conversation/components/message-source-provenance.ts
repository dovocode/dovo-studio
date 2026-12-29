import { messageSourceLabel, resolveThreadRuntime, type MessageSource } from '@dovo/protocol'

export type SourceNavigationResult =
  | {
      readonly allowed: true
      readonly ownerRuntimeId: string
      readonly threadId: string
      readonly messageId?: string
      readonly runtimeIdentity?: string
    }
  | {
      readonly allowed: false
      readonly reason: 'not-a-thread' | 'computer-unavailable' | 'access-denied'
      readonly message: string
    }

/**
 * Formats a compact, unambiguous sender line for forwarded queue items and history entries (#44).
 * Keeps two Bots and a typed user distinct even when they carry identical message text.
 */
export function compactMessageSenderLine(source?: MessageSource): string {
  if (!source || source.kind === 'user') return 'You'
  if (source.kind === 'thread') {
    const title = source.title.trim() || 'Thread'
    const prefix = source.senderKind === 'bot' ? 'Forwarded from Bot' : 'Forwarded from'
    return `${prefix} · ${title}${source.computerName ? ` (${source.computerName})` : ''}`
  }
  return messageSourceLabel(source)
}

export function resolveForwardedSourceNavigation(
  source: MessageSource,
  context: {
    readonly activeId: string | null
    readonly profiles: Parameters<typeof resolveThreadRuntime>[1]
    readonly overviews: Parameters<typeof resolveThreadRuntime>[2]
    readonly canAccessThread?: (ownerRuntimeId: string, threadId: string) => boolean
  },
): SourceNavigationResult {
  if (source.kind !== 'thread') {
    return {
      allowed: false,
      reason: 'not-a-thread',
      message: 'This source is not a thread.',
    }
  }

  const owner =
    resolveThreadRuntime(
      {
        runtimeId: source.runtimeId === 'local' ? context.activeId : source.runtimeId,
        runtimeIdentity: source.runtimeIdentity,
      },
      context.profiles,
      context.overviews,
    )?.id ??
    (source.runtimeId === 'local' && !source.runtimeIdentity ? context.activeId : undefined)
  if (!owner) {
    return {
      allowed: false,
      reason: 'computer-unavailable',
      message: 'Connect the owning computer to open this thread.',
    }
  }

  if (context.canAccessThread && !context.canAccessThread(owner, source.threadId)) {
    return {
      allowed: false,
      reason: 'access-denied',
      message: 'You do not have access to the source thread.',
    }
  }

  return {
    allowed: true,
    ownerRuntimeId: owner,
    threadId: source.threadId,
    ...(source.messageId ? { messageId: source.messageId } : {}),
    ...(source.runtimeIdentity ? { runtimeIdentity: source.runtimeIdentity } : {}),
  }
}
