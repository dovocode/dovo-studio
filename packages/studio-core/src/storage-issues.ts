export type StorageErrorMap<K extends string> = Partial<Record<K, string>>

export function updateStorageIssue<K extends string>(
  current: StorageErrorMap<K>,
  source: K,
  message: string | null | undefined,
): StorageErrorMap<K> {
  const normalized = message?.trim() ? message : undefined
  if (current[source] === normalized) return current
  if (!normalized) {
    if (!(source in current)) return current
    const next = { ...current }
    delete next[source]
    return next
  }
  return { ...current, [source]: normalized }
}

export function activeStorageIssue<K extends string>(
  current: StorageErrorMap<K>,
  priority: readonly K[],
): string | null {
  for (const key of priority) {
    const message = current[key]
    if (message) return message
  }
  return null
}
