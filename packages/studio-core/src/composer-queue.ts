import type { Task } from '@dovo/protocol'

export type QueuedTaskMessage = NonNullable<Task['queue']>[number]

/** True when a thread's message queue is paused either globally or at its head item. */
export function isTaskQueuePaused(task: Pick<Task, 'queue' | 'queuePaused'>): boolean {
  return !!task.queuePaused || !!task.queue?.[0]?.paused
}

/** True when any queued item is marked to steer an active turn. */
export function hasSteeringQueueItem(queue: readonly QueuedTaskMessage[] | undefined): boolean {
  return !!queue?.some((message) => message.steering)
}

/**
 * Reorder a queue presentationally according to an optimistic in-flight move overlay.
 * Items absent from `overlayIds` stay at the tail in their authoritative order so no item disappears.
 */
export function applyQueueOrderOverlay<T extends { id: string }>(
  items: readonly T[],
  overlayIds: readonly string[] | null | undefined,
): T[] {
  if (!overlayIds?.length) return [...items]
  const indexById = new Map(overlayIds.map((id, index) => [id, index]))
  return [...items].sort((first, second) => {
    const firstIndex = indexById.get(first.id) ?? overlayIds.length
    const secondIndex = indexById.get(second.id) ?? overlayIds.length
    return firstIndex - secondIndex
  })
}

/** Purely compute the next ordered ID list when moving `fromId` to `targetIndex`. */
export function reorderQueueIds(
  ids: readonly string[],
  fromId: string,
  targetIndex: number,
): string[] {
  const fromIndex = ids.indexOf(fromId)
  if (fromIndex < 0) return [...ids]
  const clamped = Math.max(0, Math.min(ids.length - 1, targetIndex))
  if (fromIndex === clamped) return [...ids]
  const next = [...ids]
  next.splice(fromIndex, 1)
  next.splice(clamped, 0, fromId)
  return next
}
