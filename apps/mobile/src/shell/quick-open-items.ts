import {
  aggregateRuntimeTasks,
  launcherWorkLinks,
  isSnoozed,
  projectDisplayName,
  resolveTaskAgent,
  taskDisplayProject,
  taskIsWorking,
  type RuntimeOverview,
} from '@dovo/protocol'
import { taskRowPresentation } from '../tasks/list/task-row-status'
import { companionCopy } from './companion-copy'
import { QUICK_AI_COMMANDS } from './quick-ai-session'

export type QuickOpenItemKind = 'action' | 'ai' | 'navigation' | 'thread' | 'terminal' | 'project'
export type CompanionStatusTone = 'warning' | 'accent' | 'success' | 'error' | 'muted'
export type CompanionStatusFilter = 'all' | 'needs-input' | 'working' | 'waiting' | 'recent'

export type QuickOpenItem = {
  id: string
  kind: QuickOpenItemKind
  title: string
  subtitle?: string
  keywords?: string
  runtimeId?: string
  runtimeIdentity?: string
  taskId?: string
  terminalId?: string
  repositoryId?: string
  appId?: string
  destination?: string
  statusLabel?: string
  statusTone?: CompanionStatusTone
  statusBucket?: Exclude<CompanionStatusFilter, 'all' | 'recent'>
  agentLabel?: string
  aiInstruction?: string
  draftText?: string
  knowledgeSnippet?: string
}

export type QuickOpenThreadSource = {
  runtimeId: string
  runtimeName: string
  runtimeIdentity?: string
  connected?: boolean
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

export type CompanionFleetSummary = {
  readonly needsInput: number
  readonly working: number
  readonly waiting: number
  readonly onlineComputers: number
  readonly totalComputers: number
  readonly quickAiSupportedComputers: number
}

function updatedAtKey(value: string | number | null | undefined): string {
  if (typeof value === 'number') return String(value).padStart(20, '0')
  return value ?? ''
}

function statusToneForState(state: string): CompanionStatusTone {
  if (state === 'Needs input' || state === 'Waiting') return 'warning'
  if (state === 'Working' || state === 'Saving changes') return 'accent'
  if (state === 'Done' || state === 'Settled') return 'success'
  if (state === 'Failed') return 'error'
  return 'muted'
}

function statusBucketForState(
  state: string,
): Exclude<CompanionStatusFilter, 'all' | 'recent'> | undefined {
  if (state === 'Needs input') return 'needs-input'
  if (state === 'Working' || state === 'Saving changes' || state === 'Was working') return 'working'
  if (state === 'Waiting') return 'waiting'
  return undefined
}

function statusPriorityForState(state: string): number {
  if (state === 'Needs input') return 0
  if (state === 'Working' || state === 'Saving changes') return 1
  if (state === 'Failed') return 2
  if (state === 'Waiting') return 3
  return 4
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
        ...(source.runtimeIdentity ? { runtimeIdentity: source.runtimeIdentity } : {}),
        taskId: task.id,
        updatedAt: updatedAtKey(task.updatedAt),
      })
    }
  }
  threads.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return threads.slice(0, limit).map(({ updatedAt: _updatedAt, ...item }) => item)
}

/**
 * Builds thread items directly from RuntimeOverviews with live agent status,
 * agent name, project name, computer identity, and attention-first sorting.
 */
export function buildCompanionThreadsFromOverviews(
  overviews: readonly RuntimeOverview[],
  now = Date.now(),
  limit = 40,
): QuickOpenItem[] {
  const overviewById = new Map(overviews.map((entry) => [entry.profile.id, entry]))
  const threads: Array<QuickOpenItem & { priority: number; updatedAt: string }> = []
  for (const entry of aggregateRuntimeTasks(overviews, now, true)) {
    const { task } = entry
    if (task.archived || task.archivedAt) continue
    if (task.delegation?.parentTaskId || task.botJob || task.bot) continue
    const title = task.title.trim()
    if (!title) continue
    const overview = overviewById.get(entry.runtimeId)
    const presentation = taskRowPresentation(task, entry.needsInput, entry.online, now)
    const agents = overview?.snapshot?.workspace.agents ?? []
    const repositories = overview?.snapshot?.workspace.repositories ?? []
    const agent = resolveTaskAgent(task, agents)
    const agentLabel = agent?.name ?? task.harness?.provider ?? undefined
    const displayProject = taskDisplayProject(task, repositories)
    const projectName =
      task.replica?.projectName ??
      (displayProject && displayProject.kind !== 'scratch'
        ? projectDisplayName(displayProject)
        : undefined)
    const links = launcherWorkLinks(task)
    const subtitleParts = [
      projectName,
      agentLabel,
      entry.runtimeName,
      task.raceLabel,
      links[0]?.title,
    ].filter(Boolean)
    const runtimeIdentity = overview?.snapshot?.runtimeId ?? overview?.profile.connection.runtimeId
    threads.push({
      id: `thread:${entry.runtimeId}:${task.id}`,
      kind: 'thread',
      title,
      subtitle: subtitleParts.join(' · '),
      keywords: [
        task.raceId && 'compare fixes race preview',
        task.checkoutBranch,
        ...links.map((link) => link.category + ' ' + link.title),
        presentation.state,
        presentation.label,
        agentLabel,
        projectName,
        entry.runtimeName,
        entry.online ? 'online' : 'offline',
      ]
        .filter(Boolean)
        .join(' '),
      runtimeId: entry.runtimeId,
      ...(runtimeIdentity ? { runtimeIdentity } : {}),
      taskId: task.id,
      ...(presentation.label ? { statusLabel: presentation.label } : {}),
      statusTone: statusToneForState(presentation.state),
      ...(statusBucketForState(presentation.state)
        ? { statusBucket: statusBucketForState(presentation.state) }
        : {}),
      ...(agentLabel ? { agentLabel } : {}),
      priority: statusPriorityForState(presentation.state),
      updatedAt: updatedAtKey(task.updatedAt),
    })
  }
  threads.sort(
    (left, right) =>
      left.priority - right.priority || right.updatedAt.localeCompare(left.updatedAt),
  )
  return threads
    .slice(0, limit)
    .map(({ priority: _priority, updatedAt: _updatedAt, ...item }) => item)
}

export function summarizeCompanionFleetStatus(
  overviews: readonly RuntimeOverview[],
  now = Date.now(),
): CompanionFleetSummary {
  let needsInput = 0
  let working = 0
  let waiting = 0
  for (const entry of aggregateRuntimeTasks(overviews, now, true)) {
    const { task } = entry
    if (task.archived || task.archivedAt) continue
    if (task.delegation?.parentTaskId || task.botJob || task.bot) continue
    if (entry.needsInput) {
      needsInput++
    } else if (!isSnoozed(task, now) && taskIsWorking(task)) {
      working++
    } else if (!isSnoozed(task, now) && task.waitingForFeedback) {
      waiting++
    }
  }
  return {
    needsInput,
    working,
    waiting,
    onlineComputers: overviews.filter((entry) => entry.connected).length,
    totalComputers: overviews.length,
    quickAiSupportedComputers: overviews.filter(
      (entry) => entry.connected && entry.snapshot?.quickAiSupported === true,
    ).length,
  }
}

export function buildQuickOpenAiCommands(): QuickOpenItem[] {
  return [
    {
      id: 'ai:open',
      kind: 'ai',
      title: companionCopy.quickAi,
      subtitle: companionCopy.quickAiSubtitle,
      keywords: 'quick ai ask question model chat assistant',
    },
    ...QUICK_AI_COMMANDS.map(([name, instruction]) => ({
      id: `ai:preset:${name}`,
      kind: 'ai' as const,
      title: name,
      subtitle: companionCopy.aiCommandHint,
      keywords: `quick ai ${instruction}`,
      aiInstruction: instruction,
    })),
  ]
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

export function buildQuickOpenSovereignApps(
  overviews: readonly RuntimeOverview[],
  limit = 20,
): QuickOpenItem[] {
  const items: QuickOpenItem[] = []
  for (const entry of overviews) {
    if (entry.unauthorized) continue
    for (const app of entry.snapshot?.pinnedSovereignApps ?? []) {
      if (!app.pinnedMobile) continue
      items.push({
        id: `sovereign-app:${entry.profile.id}:${app.id}`,
        kind: 'navigation',
        title: app.name,
        subtitle: `${entry.profile.name} · v${app.activeVersion}`,
        keywords: `sovereign app local sqlite ${app.slug} ${app.status}`,
        runtimeId: entry.profile.id,
        appId: app.id,
        destination: '/sovereign-app',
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
  const extra =
    `${item.subtitle ?? ''} ${item.statusLabel ?? ''} ${item.keywords ?? ''}`.toLowerCase()
  if (extra.includes(query)) return 1
  return 0
}

function parseQuickOpenQuery(rawQuery: string): {
  kinds?: readonly QuickOpenItemKind[]
  query: string
  scopedPrefix: boolean
} {
  const trimmed = rawQuery.trim().toLowerCase()
  const prefix = trimmed[0]
  if (prefix === '#')
    return { kinds: ['thread'], query: trimmed.slice(1).trim(), scopedPrefix: true }
  if (prefix === '@')
    return { kinds: ['project'], query: trimmed.slice(1).trim(), scopedPrefix: true }
  if (prefix === '$')
    return { kinds: ['terminal'], query: trimmed.slice(1).trim(), scopedPrefix: true }
  if (prefix === '>')
    return { kinds: ['action', 'navigation'], query: trimmed.slice(1).trim(), scopedPrefix: true }
  if (prefix === '?') return { kinds: ['ai'], query: trimmed.slice(1).trim(), scopedPrefix: true }
  return { query: trimmed, scopedPrefix: false }
}

export function filterQuickOpenItems(
  items: readonly QuickOpenItem[],
  rawQuery: string,
  statusFilter: CompanionStatusFilter = 'all',
): QuickOpenItem[] {
  const { kinds, query } = parseQuickOpenQuery(rawQuery)
  let scoped = kinds ? items.filter((item) => kinds.includes(item.kind)) : items
  if (statusFilter === 'recent') {
    scoped = scoped.filter((item) => item.kind === 'thread')
  } else if (statusFilter !== 'all') {
    scoped = scoped.filter((item) => item.kind === 'thread' && item.statusBucket === statusFilter)
  }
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

/**
 * Appends explicit Quick AI and New Thread handoff items for freeform typed text.
 * Never auto-submits: selecting either item opens an editable review step.
 */
export function appendTypedCompanionActions(
  items: readonly QuickOpenItem[],
  rawQuery: string,
  options: { readonly canStartThread: boolean },
): QuickOpenItem[] {
  const trimmed = rawQuery.trim()
  if (!trimmed) return [...items]
  if (parseQuickOpenQuery(rawQuery).scopedPrefix) return [...items]
  const extras: QuickOpenItem[] = [
    {
      id: 'typed:quick-ai',
      kind: 'ai',
      title: companionCopy.askQuickAi,
      subtitle: trimmed,
      aiInstruction: trimmed,
    },
  ]
  if (options.canStartThread) {
    extras.push({
      id: 'typed:new-thread',
      kind: 'action',
      title: companionCopy.startThreadWithText,
      subtitle: trimmed,
      destination: '/new',
      draftText: trimmed,
    })
  }
  return [...items, ...extras]
}
