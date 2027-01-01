import type { StudioCommand } from '@dovo/studio-core'

export type PaletteScope = NonNullable<StudioCommand['kind']>

const PALETTE_FRECENCY_KEY = 'dovo:palette-frecency:v1'

export type FrecencyRecord = { count: number; lastUsedAt: number }

let memoryFrecency: Record<string, FrecencyRecord> = {}

export function readPaletteFrecency(): Record<string, FrecencyRecord> {
  try {
    if (typeof localStorage === 'undefined') return { ...memoryFrecency }
    const raw = localStorage.getItem(PALETTE_FRECENCY_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, FrecencyRecord> = {}
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { count?: unknown }).count === 'number' &&
        typeof (entry as { lastUsedAt?: unknown }).lastUsedAt === 'number'
      ) {
        out[id] = {
          count: (entry as FrecencyRecord).count,
          lastUsedAt: (entry as FrecencyRecord).lastUsedAt,
        }
      }
    }
    return out
  } catch {
    return { ...memoryFrecency }
  }
}

export function recordPaletteFrecency(
  id: string,
  now = Date.now(),
): Record<string, FrecencyRecord> {
  const current = readPaletteFrecency()
  const prev = current[id]
  const next: Record<string, FrecencyRecord> = {
    ...current,
    [id]: { count: (prev?.count ?? 0) + 1, lastUsedAt: now },
  }
  const entries = Object.entries(next)
    .sort((a, b) => b[1].lastUsedAt - a[1].lastUsedAt)
    .slice(0, 120)
  const bounded = Object.fromEntries(entries)
  memoryFrecency = bounded
  try {
    localStorage.setItem(PALETTE_FRECENCY_KEY, JSON.stringify(bounded))
  } catch {
    // Storage quota errors must never block command execution.
  }
  return bounded
}

export function paletteFrecencyBoost(record: FrecencyRecord | undefined, now = Date.now()): number {
  if (!record || record.count <= 0) return 0
  const ageHours = Math.max(0, (now - record.lastUsedAt) / 3_600_000)
  return Math.min(8, Math.log2(record.count + 1) * 2.5 * Math.exp(-ageHours / 72))
}

const SCOPE_PREFIX_MAP: ReadonlyArray<readonly [RegExp, PaletteScope]> = [
  [/^pr:\s*/i, 'pr'],
  [/^issue:\s*/i, 'issue'],
  [/^artifact:\s*/i, 'artifact'],
  [/^auto:\s*/i, 'automation'],
  [/^automation:\s*/i, 'automation'],
  [/^setting:\s*/i, 'setting'],
  [/^settings:\s*/i, 'setting'],
]

export const SCOPE_CHIPS: ReadonlyArray<{ scope: PaletteScope; label: string; prefix: string }> = [
  { scope: 'thread', label: 'Threads', prefix: '#' },
  { scope: 'project', label: 'Projects', prefix: '@' },
  { scope: 'pr', label: 'PRs', prefix: 'pr:' },
  { scope: 'issue', label: 'Issues', prefix: 'issue:' },
  { scope: 'artifact', label: 'Artifacts', prefix: 'artifact:' },
  { scope: 'automation', label: 'Automations', prefix: 'auto:' },
  { scope: 'setting', label: 'Settings', prefix: 'setting:' },
  { scope: 'terminal', label: 'Terminals', prefix: '$' },
]

export function parsePaletteQuery(raw: string): {
  scope?: PaletteScope
  statusFilter?: string
  terms: string
} {
  const trimmed = raw.trim().toLowerCase()
  const first = trimmed[0]
  let scope: PaletteScope | undefined
  let rest = trimmed
  if (first === '>') {
    scope = 'command'
    rest = trimmed.slice(1).trim()
  } else if (first === '#') {
    scope = 'thread'
    rest = trimmed.slice(1).trim()
  } else if (first === '@') {
    scope = 'project'
    rest = trimmed.slice(1).trim()
  } else if (first === '$') {
    scope = 'terminal'
    rest = trimmed.slice(1).trim()
  } else {
    for (const [pattern, matchedScope] of SCOPE_PREFIX_MAP) {
      const match = rest.match(pattern)
      if (match) {
        scope = matchedScope
        rest = rest.slice(match[0].length).trim()
        break
      }
    }
  }
  const statusMatch = rest.match(
    /\bstatus:(running|review|done|failed|needs-me|waiting|archived)\b/,
  )
  const statusFilter = statusMatch?.[1]
  const terms = statusMatch ? rest.replace(statusMatch[0], ' ').replace(/\s+/g, ' ').trim() : rest
  return { scope, statusFilter, terms }
}

export const MAX_PINNED_COMMANDS = 5

export function togglePinnedCommand(pinnedIds: readonly string[], id: string): string[] {
  if (!id) return [...pinnedIds].slice(0, MAX_PINNED_COMMANDS)
  if (pinnedIds.includes(id)) return pinnedIds.filter((entry) => entry !== id)
  return [id, ...pinnedIds].slice(0, MAX_PINNED_COMMANDS)
}

export function cyclePaletteScope(
  current: PaletteScope | undefined,
  direction: 1 | -1 = 1,
): PaletteScope | undefined {
  const ring: Array<PaletteScope | undefined> = [
    undefined,
    ...SCOPE_CHIPS.map((chip) => chip.scope),
  ]
  const currentIndex = Math.max(0, ring.indexOf(current))
  const nextIndex = (currentIndex + direction + ring.length) % ring.length
  return ring[nextIndex]
}

export function orderEmptyPaletteCommands(
  commands: readonly StudioCommand[],
  pinnedIds: readonly string[],
  frecency: Record<string, FrecencyRecord>,
  now = Date.now(),
  maxRecent = 6,
): {
  pinned: StudioCommand[]
  recent: StudioCommand[]
  rest: StudioCommand[]
  ordered: StudioCommand[]
} {
  const byId = new Map(commands.map((command) => [command.id, command]))
  const pinned: StudioCommand[] = []
  const seen = new Set<string>()
  for (const id of pinnedIds) {
    const command = byId.get(id)
    if (command && !seen.has(id)) {
      pinned.push(command)
      seen.add(id)
    }
  }
  const recent = commands
    .filter((command) => !seen.has(command.id) && (frecency[command.id]?.count ?? 0) > 0)
    .map((command) => ({
      command,
      score: paletteFrecencyBoost(frecency[command.id], now),
      lastUsedAt: frecency[command.id]?.lastUsedAt ?? 0,
    }))
    .sort((a, b) => b.score - a.score || b.lastUsedAt - a.lastUsedAt)
    .slice(0, maxRecent)
    .map((entry) => {
      seen.add(entry.command.id)
      return entry.command
    })
  const rest = commands.filter((command) => !seen.has(command.id))
  return {
    pinned,
    recent,
    rest,
    ordered: [...pinned, ...recent, ...rest],
  }
}

export function matchesStructuredStatus(
  command: Pick<StudioCommand, 'status'>,
  hay: string,
  effectiveStatus: string,
): boolean {
  if (command.status) {
    if (effectiveStatus === 'needs-me' || effectiveStatus === 'waiting') {
      return command.status === 'needs-me' || command.status === 'waiting'
    }
    return command.status === effectiveStatus
  }
  if (effectiveStatus === 'needs-me' || effectiveStatus === 'waiting') {
    return /needs you|approval|question|input|inbox|waiting/.test(hay)
  }
  if (effectiveStatus === 'failed') return /fail|error|broken/.test(hay)
  if (effectiveStatus === 'running') return /\brunning\b|\bworking\b|\bactive\b/.test(hay)
  if (effectiveStatus === 'review') return /\breview\b|\bready\b/.test(hay)
  if (effectiveStatus === 'done') return /\bdone\b|\bcompleted\b|\bfinished\b/.test(hay)
  if (effectiveStatus === 'archived') return /\barchived\b/.test(hay)
  return true
}
