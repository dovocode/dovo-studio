type Range = { start: number; end: number; excerpt: string; side: 'additions' | 'deletions' }

export function commentPosition<T extends Range>(
  comment: T,
  previous: string,
  next: string,
): T | undefined {
  const { start, end, excerpt } = comment
  const lines = previous.split('\n')
  if (end > lines.length || lines.slice(start - 1, end).join('\n') !== excerpt) return
  if (previous === next) return comment
  if (comment.side !== 'additions' || !excerpt.trim()) return
  const changed = next.split('\n')
  const occursOnce = (text: string) => {
    const padded = '\n' + text + '\n'
    const pattern = '\n' + excerpt + '\n'
    const index = padded.indexOf(pattern)
    return index !== -1 && padded.indexOf(pattern, index + 1) === -1
  }
  if (!occursOnce(previous) || !occursOnce(next)) return
  if (changed.slice(0, end).join('\n') === lines.slice(0, end).join('\n')) return comment
  const delta = changed.length - lines.length
  if (
    start + delta < 1 ||
    changed.slice(start + delta - 1).join('\n') !== lines.slice(start - 1).join('\n')
  )
    return
  return { ...comment, start: start + delta, end: end + delta }
}
