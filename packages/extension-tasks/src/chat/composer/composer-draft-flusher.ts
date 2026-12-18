const activeDraftFlushers = new Map<string, Set<() => string>>()

export function registerTaskComposerDraftFlusher(taskId: string, flusher: () => string) {
  let set = activeDraftFlushers.get(taskId)
  if (!set) {
    set = new Set()
    activeDraftFlushers.set(taskId, set)
  }
  set.add(flusher)
  return () => {
    set?.delete(flusher)
    if (set?.size === 0) activeDraftFlushers.delete(taskId)
  }
}

/** Synchronously flush any debounced composer text for a task into workspace state. */
export function flushTaskComposerDraft(taskId: string): string | undefined {
  const flushers = activeDraftFlushers.get(taskId)
  if (!flushers) return undefined
  let latestText: string | undefined
  for (const flush of [...flushers]) latestText = flush()
  return latestText
}
