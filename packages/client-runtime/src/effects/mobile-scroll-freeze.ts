/** Freeze thread-list reordering while touch-scrolling so rows never jump under the user's finger.
 * Queued list updates apply immediately once scrolling settles. */
export class ScrollFreezeListOrder<T extends { id: string }> {
  private frozen = false
  private displayedIds: string[] = []
  private latestItems: T[] = []

  setItems(items: readonly T[]): T[] {
    this.latestItems = [...items]
    if (!this.frozen || this.displayedIds.length === 0) {
      this.displayedIds = items.map((item) => item.id)
      return this.latestItems
    }
    const byId = new Map(items.map((item) => [item.id, item]))
    const ordered: T[] = []
    const seen = new Set<string>()
    for (const id of this.displayedIds) {
      const match = byId.get(id)
      if (match) {
        ordered.push(match)
        seen.add(id)
      }
    }
    // Append genuinely new threads at the bottom while frozen so visible rows do not shift.
    for (const item of items) {
      if (!seen.has(item.id)) ordered.push(item)
    }
    return ordered
  }

  onScrollStart() {
    this.frozen = true
  }

  onScrollEnd(): T[] {
    this.frozen = false
    this.displayedIds = this.latestItems.map((item) => item.id)
    return this.latestItems
  }

  isFrozen(): boolean {
    return this.frozen
  }
}

export interface PendingThreadNotification {
  id: string
  taskId: string
  turnId?: string
  viewedRevision?: number
}

/** Determine which local/push notifications should be auto-cleared because their thread was read
 * on desktop, web, or another paired device. */
export function selectNotificationsToAutoClear(
  notifications: readonly PendingThreadNotification[],
  readStates: ReadonlyMap<string, { lastViewedTurnId?: string; viewedRevision?: number }>,
): string[] {
  const clearIds: string[] = []
  for (const notif of notifications) {
    const read = readStates.get(notif.taskId)
    if (!read) continue
    if (notif.turnId && read.lastViewedTurnId === notif.turnId) {
      clearIds.push(notif.id)
      continue
    }
    if (
      notif.viewedRevision !== undefined &&
      read.viewedRevision !== undefined &&
      read.viewedRevision >= notif.viewedRevision
    ) {
      clearIds.push(notif.id)
    }
  }
  return clearIds
}
