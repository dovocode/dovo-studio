export const RECENT_SEARCHES_LIMIT = 10

export function addRecentSearch(
  current: readonly string[],
  query: string,
  limit = RECENT_SEARCHES_LIMIT,
): string[] {
  const trimmed = query.trim()
  if (trimmed.length < 2) return [...current]
  const lower = trimmed.toLowerCase()
  return [trimmed, ...current.filter((item) => item.trim().toLowerCase() !== lower)].slice(0, limit)
}

export function removeRecentSearch(current: readonly string[], query: string): string[] {
  const lower = query.trim().toLowerCase()
  return current.filter((item) => item.trim().toLowerCase() !== lower)
}
