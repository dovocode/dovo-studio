import { Schema } from 'effect'
import { decodeResult, mutableArray, mutableStruct, type TerminalGroup } from '@dovo/protocol'

const schema = mutableStruct({
  selected: Schema.String,
  groups: mutableArray(
    mutableStruct({
      id: Schema.String,
      sessions: mutableArray(Schema.String),
      layout: Schema.Literals(['columns', 'rows']),
    }),
  ),
  splitWeights: Schema.optional(Schema.Record(Schema.String, mutableArray(Schema.Number))),
})

export type PersistedTerminalLayout = {
  selected: string
  groups: TerminalGroup[]
  splitWeights: Record<string, number[]>
}

export function sanitizeTerminalSplitWeights(
  weights: Record<string, number[]> | undefined,
): Record<string, number[]> {
  if (!weights) return {}
  const clean: Record<string, number[]> = {}
  for (const [key, list] of Object.entries(weights)) {
    if (!Array.isArray(list) || !list.length || list.length > 8) continue
    if (list.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)) {
      clean[key] = list
    }
  }
  return clean
}

export function readTerminalLayout(scope: string): PersistedTerminalLayout {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(`dovo.terminal-layout:${scope}`) ?? 'null',
    )
    const decoded = decodeResult(schema, value)
    if (decoded.success && decoded.data.groups.length <= 20) {
      return {
        selected: decoded.data.selected,
        groups: decoded.data.groups,
        splitWeights: sanitizeTerminalSplitWeights(decoded.data.splitWeights),
      }
    }
  } catch {
    /* Private storage is optional; live shells still work. */
  }
  return { selected: '', groups: [], splitWeights: {} }
}

export function saveTerminalLayout(
  scope: string,
  selected: string,
  groups: TerminalGroup[],
  splitWeights?: Record<string, number[]>,
) {
  try {
    localStorage.setItem(
      `dovo.terminal-layout:${scope}`,
      JSON.stringify({
        selected,
        groups,
        ...(splitWeights ? { splitWeights: sanitizeTerminalSplitWeights(splitWeights) } : {}),
      }),
    )
  } catch {
    /* Keep the current layout in memory when storage is unavailable. */
  }
}

export { MAX_TERMINAL_PANES } from '@dovo/protocol'

export function nextTerminalPane(ids: readonly string[], selected: string, direction: 1 | -1) {
  if (!ids.length) return undefined
  const index = Math.max(0, ids.indexOf(selected))
  return ids[(index + direction + ids.length) % ids.length]
}

export function swapTerminalGroupPanes(
  groups: readonly TerminalGroup[],
  groupId: string,
  paneId: string,
): TerminalGroup[] {
  return groups.map((group) => {
    if (group.id !== groupId || group.sessions.length < 2) return group
    const index = group.sessions.indexOf(paneId)
    if (index < 0) return group
    const partnerIndex = (index + 1) % group.sessions.length
    const nextSessions = [...group.sessions]
    const current = nextSessions[index]!
    nextSessions[index] = nextSessions[partnerIndex]!
    nextSessions[partnerIndex] = current
    return { ...group, sessions: nextSessions }
  })
}
