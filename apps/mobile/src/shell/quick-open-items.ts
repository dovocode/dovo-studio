export type QuickOpenItemKind = 'action' | 'navigation' | 'thread' | 'terminal' | 'project'

export type QuickOpenItem = {
  id: string
  kind: QuickOpenItemKind
  title: string
  subtitle?: string
  keywords?: string
  runtimeId?: string
  taskId?: string
  terminalId?: string
  repositoryId?: string
  destination?: string
}

export type QuickOpenThreadSource = {
  runtimeId: string
  runtimeName: string
  tasks: readonly {
    id: string
    title: string
    archived?: boolean
    archivedAt?: string | number | null
    updatedAt?: string | number | null
    delegation?: { parentTaskId?: string } | null
    botJob?: unknown
  }[]
}

export type QuickOpenTerminalSource = {
  runtimeId: string
  runtimeName: string
  terminals: readonly {
    id: string
    title?: string | null
    cwd?: string | null
  }[]
}

export type QuickOpenProjectSource = {
  runtimeId: string
  runtimeName: string
  repositories: readonly {
    id: string
    name: string
    kind?: string | null
  }[]
}

function updatedAtKey(value: string | number | null | undefined): string {
  if (typeof value === 'number') return String(value).padStart(20, '0')
  return value ?? ''
}

export function buildQuickOpenThreads(
  sources: readonly QuickOpenThreadSource[],
  limit = 40,
): QuickOpenItem[] {
  const threads: Array<QuickOpenItem & { updatedAt: string }> = []
  for (const source of sources) {
    for (const task of source.tasks) {
      if (task.archived || task.archivedAt) continue
      if (task.delegation?.parentTaskId || task.botJob) continue
      const title = task.title.trim()
      if (!title) continue
      threads.push({
        id: `thread:${source.runtimeId}:${task.id}`,
        kind: 'thread',
        title,
        subtitle: source.runtimeName,
        runtimeId: source.runtimeId,
        taskId: task.id,
        updatedAt: updatedAtKey(task.updatedAt),
      })
    }
  }
  threads.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return threads.slice(0, limit).map(({ updatedAt: _updatedAt, ...item }) => item)
}

export function buildQuickOpenTerminals(
  sources: readonly QuickOpenTerminalSource[],
  limit = 20,
): QuickOpenItem[] {
  const items: QuickOpenItem[] = []
  for (const source of sources) {
    for (const terminal of source.terminals) {
      const title = terminal.title?.trim() || terminal.cwd?.trim()
      if (!title) continue
      items.push({
        id: `terminal:${source.runtimeId}:${terminal.id}`,
        kind: 'terminal',
        title,
        subtitle: source.runtimeName,
        keywords: `terminal ${terminal.cwd ?? ''}`,
        runtimeId: source.runtimeId,
        terminalId: terminal.id,
      })
      if (items.length >= limit) return items
    }
  }
  return items
}

export function buildQuickOpenProjects(
  sources: readonly QuickOpenProjectSource[],
  limit = 25,
): QuickOpenItem[] {
  const items: QuickOpenItem[] = []
  for (const source of sources) {
    for (const repo of source.repositories) {
      if (repo.kind === 'scratch') continue
      const title = repo.name.trim()
      if (!title) continue
      items.push({
        id: `project:${source.runtimeId}:${repo.id}`,
        kind: 'project',
        title,
        subtitle: source.runtimeName,
        keywords: 'project repository',
        runtimeId: source.runtimeId,
        repositoryId: repo.id,
      })
      if (items.length >= limit) return items
    }
  }
  return items
}

function matchScore(item: QuickOpenItem, query: string): number {
  const title = item.title.toLowerCase()
  if (title === query) return 4
  if (title.startsWith(query)) return 3
  if (title.includes(query)) return 2
  const extra = `${item.subtitle ?? ''} ${item.keywords ?? ''}`.toLowerCase()
  if (extra.includes(query)) return 1
  return 0
}

function parseQuickOpenQuery(rawQuery: string): {
  kinds?: readonly QuickOpenItemKind[]
  query: string
} {
  const trimmed = rawQuery.trim().toLowerCase()
  const prefix = trimmed[0]
  if (prefix === '#') return { kinds: ['thread'], query: trimmed.slice(1).trim() }
  if (prefix === '@') return { kinds: ['project'], query: trimmed.slice(1).trim() }
  if (prefix === '$') return { kinds: ['terminal'], query: trimmed.slice(1).trim() }
  if (prefix === '>') return { kinds: ['action', 'navigation'], query: trimmed.slice(1).trim() }
  return { query: trimmed }
}

export function filterQuickOpenItems(
  items: readonly QuickOpenItem[],
  rawQuery: string,
): QuickOpenItem[] {
  const { kinds, query } = parseQuickOpenQuery(rawQuery)
  const scoped = kinds ? items.filter((item) => kinds.includes(item.kind)) : items
  if (!query) return [...scoped]
  const scored: Array<{ item: QuickOpenItem; score: number; index: number }> = []
  for (let index = 0; index < scoped.length; index++) {
    const item = scoped[index]
    const score = matchScore(item, query)
    if (score > 0) scored.push({ item, score, index })
  }
  scored.sort((left, right) => right.score - left.score || left.index - right.index)
  return scored.map((entry) => entry.item)
}
