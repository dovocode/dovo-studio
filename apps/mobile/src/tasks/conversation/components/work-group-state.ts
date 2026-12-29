export type WorkLogTimelineItem = {
  readonly id: string
  readonly kind: 'parent-action' | 'child-launch'
  readonly timestampMs: number
  readonly sequence: number
  readonly label: string
  readonly childThreadId?: string
}

/**
 * Produces a stable disclosure key anchored to the first tool event ID rather than mutable endIndex (#45).
 * Keeps expanded command output open even when a child worker row is appended or splits the timeline.
 */
export function stableWorkGroupKey(
  messageId: string,
  events: readonly { readonly id: string }[],
  fallbackStartIndex: number,
): string {
  const firstId = events[0]?.id
  return firstId ? `${messageId}:event:${firstId}` : `${messageId}:start:${fallbackStartIndex}`
}

/**
 * Keeps parent actions and child launches in strict chronological order (#45).
 * Never hides or reorders parent work when a child row appears.
 */
export function orderWorkLogChronologically(
  items: readonly WorkLogTimelineItem[],
): WorkLogTimelineItem[] {
  return [...items].sort((left, right) => {
    if (left.timestampMs !== right.timestampMs) return left.timestampMs - right.timestampMs
    return left.sequence - right.sequence
  })
}

/**
 * Persists expanded work-group states and parent scroll offsets across worker row insertions
 * and child-thread round-trip navigation (#45).
 */
export class ParentWorkLogStateStore {
  private readonly expanded = new Map<string, boolean>()
  private readonly scrollOffsets = new Map<string, number>()
  private readonly maxEntries: number

  constructor(maxEntries = 400) {
    this.maxEntries = maxEntries
  }

  getExpanded(key: string): boolean | undefined {
    return this.expanded.get(key)
  }

  setExpanded(key: string, open: boolean): void {
    this.expanded.delete(key)
    this.expanded.set(key, open)
    if (this.expanded.size > this.maxEntries) {
      const oldest = this.expanded.keys().next().value
      if (oldest !== undefined) this.expanded.delete(oldest)
    }
  }

  saveScrollOffset(threadKey: string, offsetY: number): void {
    if (!Number.isFinite(offsetY) || offsetY < 0) return
    this.scrollOffsets.delete(threadKey)
    this.scrollOffsets.set(threadKey, offsetY)
    if (this.scrollOffsets.size > this.maxEntries) {
      const oldest = this.scrollOffsets.keys().next().value
      if (oldest !== undefined) this.scrollOffsets.delete(oldest)
    }
  }

  getScrollOffset(threadKey: string): number | undefined {
    return this.scrollOffsets.get(threadKey)
  }
}

export const sharedParentWorkLogState = new ParentWorkLogStateStore()
