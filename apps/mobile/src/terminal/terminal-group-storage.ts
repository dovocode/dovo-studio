import type { TerminalGroup } from '@dovo/protocol'

export const MOBILE_TERMINAL_GROUPS_KEY_PREFIX = 'dovo.mobile-terminal-groups.v1:'
export const MOBILE_TERMINAL_MIN_FONT_SIZE = 12
export const MOBILE_TERMINAL_MAX_FONT_SIZE = 32

/** Storage key scoped to runtimeId and taskId only (never stores auth tokens or addresses). */
export function terminalGroupsStorageKey(runtimeId: string | undefined, taskId: string): string {
  return `${MOBILE_TERMINAL_GROUPS_KEY_PREFIX}${encodeURIComponent(runtimeId ?? 'local')}:${encodeURIComponent(taskId)}`
}

export function serializeTerminalGroups(groups: readonly TerminalGroup[]): string {
  const sanitized: TerminalGroup[] = []
  for (const group of groups) {
    if (group.layout !== 'columns' && group.layout !== 'rows') continue
    const sessions = group.sessions.filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0,
    )
    const id = typeof group.id === 'string' && group.id.trim().length > 0 ? group.id : sessions[0]
    if (id && sessions.length > 0) sanitized.push({ id, layout: group.layout, sessions })
  }
  return JSON.stringify(sanitized)
}

export function parseTerminalGroups(raw: string | null): TerminalGroup[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const restored: TerminalGroup[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue
      const record = entry as Record<string, unknown>
      if (record.layout !== 'columns' && record.layout !== 'rows') continue
      if (!Array.isArray(record.sessions)) continue
      const sessions = record.sessions.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      )
      const id =
        typeof record.id === 'string' && record.id.trim().length > 0 ? record.id : sessions[0]
      if (id && sessions.length > 0) restored.push({ id, layout: record.layout, sessions })
    }
    return restored
  } catch {
    return []
  }
}

export function stepMobileTerminalFontSize(currentSize: number, delta: -1 | 1): number {
  const normalized = Number.isInteger(currentSize) ? currentSize : MOBILE_TERMINAL_MIN_FONT_SIZE
  return Math.min(
    MOBILE_TERMINAL_MAX_FONT_SIZE,
    Math.max(MOBILE_TERMINAL_MIN_FONT_SIZE, normalized + delta),
  )
}
