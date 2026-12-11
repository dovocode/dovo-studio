import type { Task } from '@dovo/protocol'

/** Anthropic prompt cache TTL (5 minutes). Continuing runs spaced further apart lose the warm cache. */
export const CLAUDE_PROMPT_CACHE_TTL_MS = 5 * 60 * 1000
/** Minimum message count before warm-cache compaction is worthwhile. */
const MIN_MESSAGES_FOR_WARM_COMPACT = 6

export interface WarmCacheCompactionInput {
  enabled: boolean
  provider?: string
  task: Pick<Task, 'id' | 'sessionId' | 'status' | 'archived' | 'archivedAt' | 'queue'> & {
    messageCount: number
  }
  nextDueMs: number | undefined
  nowMs?: number
  cacheTtlMs?: number
}

/** Pure decision: should a continuing scheduled Claude thread run a quiet `/compact` now
 * while its prompt cache is still warm, instead of paying a full uncached read on the next run? */
export function shouldCompactWhileCacheWarm(input: WarmCacheCompactionInput): {
  shouldCompact: boolean
  reason: string
} {
  if (!input.enabled) return { shouldCompact: false, reason: 'disabled' }
  if (input.provider !== 'claude') return { shouldCompact: false, reason: 'provider-not-claude' }
  if (!input.task.sessionId) return { shouldCompact: false, reason: 'no-session' }
  if (input.task.archived || input.task.archivedAt)
    return { shouldCompact: false, reason: 'archived' }
  if (input.task.status === 'running') return { shouldCompact: false, reason: 'busy' }
  if (input.task.queue?.length) return { shouldCompact: false, reason: 'queue-non-empty' }
  if (input.task.messageCount < MIN_MESSAGES_FOR_WARM_COMPACT) {
    return { shouldCompact: false, reason: 'thread-too-short' }
  }
  if (input.nextDueMs === undefined) return { shouldCompact: false, reason: 'no-next-run' }

  const nowMs = input.nowMs ?? Date.now()
  const ttlMs = input.cacheTtlMs ?? CLAUDE_PROMPT_CACHE_TTL_MS
  const delta = input.nextDueMs - nowMs
  if (delta <= ttlMs) {
    return { shouldCompact: false, reason: 'next-run-within-cache-ttl' }
  }
  return { shouldCompact: true, reason: 'next-run-misses-prompt-cache' }
}

/** Deduplication tracker so a thread compacts at most once per completed turn. */
export class WarmCacheCompactionCoordinator {
  private readonly lastCompactedTurn = new Map<string, string>()

  claim(taskId: string, turnId: string): boolean {
    if (this.lastCompactedTurn.get(taskId) === turnId) return false
    this.lastCompactedTurn.set(taskId, turnId)
    return true
  }

  clear(taskId: string): void {
    this.lastCompactedTurn.delete(taskId)
  }
}
