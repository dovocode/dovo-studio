import {
  ScrollFreezeListOrder,
  selectNotificationsToAutoClear,
  type PendingThreadNotification,
} from '@dovo/client-runtime'

/** Mobile thread-list scroll controller: freezes visible row order during touch scrolling
 * and releases queued reorders when momentum scrolling ends. */
export function createMobileScrollFreezeController<T extends { id: string }>() {
  return new ScrollFreezeListOrder<T>()
}

/** Compute notification identifiers to dismiss on mobile when the user reads a thread
 * on desktop, web, or another paired device. */
export function computeAutoClearedMobileNotifications(
  delivered: readonly PendingThreadNotification[],
  tasks: readonly { id: string; lastViewedTurnId?: string; viewedRevision?: number }[],
): string[] {
  const readMap = new Map(
    tasks.map((task) => [
      task.id,
      { lastViewedTurnId: task.lastViewedTurnId, viewedRevision: task.viewedRevision },
    ]),
  )
  return selectNotificationsToAutoClear(delivered, readMap)
}
