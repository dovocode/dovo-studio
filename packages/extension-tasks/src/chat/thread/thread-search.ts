import type { Task } from '@dovo/studio-core'
import { taskSearchHit, taskSearchNeedle } from '@dovo/protocol'

export type ThreadSearchRoleFilter = 'all' | 'user' | 'assistant'

export type ThreadSearchOptions = {
  role?: ThreadSearchRoleFilter
  matchCase?: boolean
}

function caseSensitiveSnippet(text: string, query: string): string | null {
  const index = text.indexOf(query)
  if (index < 0) return null
  const start = Math.max(0, index - 36)
  const end = Math.min(text.length, index + query.length + 72)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`
}

export function searchThread(
  messages: Task['messages'],
  query: string,
  options?: ThreadSearchOptions,
) {
  const roleFilter = options?.role ?? 'all'
  const matchCase = options?.matchCase === true
  const trimmed = query.trim()
  if (!trimmed) return []
  const needle = taskSearchNeedle(query)
  if (!needle) return []
  return messages.flatMap((message) => {
    if (roleFilter !== 'all' && message.role !== roleFilter) return []
    if (matchCase) {
      const snippet = caseSensitiveSnippet(message.text, trimmed)
      if (!snippet) return []
      return [{ id: message.id, role: message.role, preview: snippet }]
    }
    const hit = taskSearchHit('', message, needle)
    if (!hit) return []
    return [
      {
        id: message.id,
        role: message.role,
        preview: hit.snippet,
      },
    ]
  })
}
