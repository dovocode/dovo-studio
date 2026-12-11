export type AriaLivePoliteness = 'polite' | 'assertive'

export interface LiveAnnouncement {
  id: number
  text: string
  politeness: AriaLivePoliteness
  atMs: number
}

/** Debounced screen-reader `aria-live` announcement queue for agent turn progress & completion. */
export function createLiveAnnouncementQueue(options?: { minIntervalMs?: number }) {
  const minIntervalMs = options?.minIntervalMs ?? 1200
  let seq = 0
  let lastProgressAt = 0
  let lastText = ''
  const listeners = new Set<(announcement: LiveAnnouncement) => void>()

  function emit(text: string, politeness: AriaLivePoliteness, nowMs = Date.now()) {
    const cleaned = text.replace(/\s+/g, ' ').trim()
    if (!cleaned) return null
    if (
      politeness === 'polite' &&
      cleaned === lastText &&
      nowMs - lastProgressAt < minIntervalMs * 2
    ) {
      return null
    }
    if (politeness === 'polite' && nowMs - lastProgressAt < minIntervalMs) {
      return null
    }
    lastProgressAt = nowMs
    lastText = cleaned
    const item: LiveAnnouncement = { id: ++seq, text: cleaned, politeness, atMs: nowMs }
    for (const listener of listeners) listener(item)
    return item
  }

  return {
    subscribe(listener: (announcement: LiveAnnouncement) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    announceProgress(threadTitle: string, activity: string, nowMs = Date.now()) {
      return emit(`${threadTitle}: ${activity}`, 'polite', nowMs)
    },
    announceCompletion(
      threadTitle: string,
      outcome: 'done' | 'failed' | 'needs-approval' | 'needs-answer',
      nowMs = Date.now(),
    ) {
      const phrase =
        outcome === 'done'
          ? 'finished responding'
          : outcome === 'failed'
            ? 'stopped with an error'
            : outcome === 'needs-approval'
              ? 'is waiting for approval'
              : 'asked a question'
      return emit(`${threadTitle} ${phrase}.`, 'assertive', nowMs)
    },
  }
}
