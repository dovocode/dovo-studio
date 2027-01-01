import type {
  BotItem,
  BotWakeupOutcomeKind,
  MemoryEntry,
  RuntimeSnapshot,
  Task,
} from '@dovo/protocol'
import { domainLimit, domainRule } from './bot-egress-model'

export type BotHomeTabId = 'items' | 'rooms' | 'trust' | 'usage'
export type BotItemStatusFilter =
  | 'all'
  | 'needs-you'
  | 'in-progress'
  | 'waiting'
  | 'planned'
  | 'closed'

const BOT_HOME_TAB_PREFIX = 'dovo.botHome.tab.v1:'
const BOT_MEMORY_DRAFT_PREFIX = 'dovo.botMemory.draft.v1:'

export function readBotHomeTab(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  botId: string,
): BotHomeTabId {
  if (!storage || !botId) return 'items'
  try {
    const raw = storage.getItem(`${BOT_HOME_TAB_PREFIX}${botId}`)
    if (raw === 'items' || raw === 'rooms' || raw === 'trust' || raw === 'usage') return raw
  } catch {
    // Ignore storage read errors.
  }
  return 'items'
}

export function writeBotHomeTab(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  botId: string,
  tab: BotHomeTabId,
): void {
  if (!storage || !botId) return
  try {
    storage.setItem(`${BOT_HOME_TAB_PREFIX}${botId}`, tab)
  } catch {
    // Ignore quota errors.
  }
}

export function filterBotItems(
  items: readonly BotItem[],
  query: string,
  statusFilter: BotItemStatusFilter,
): BotItem[] {
  const needle = query.trim().toLowerCase()
  return items.filter((item) => {
    const isClosed = item.status === 'done' || item.status === 'canceled'
    if (statusFilter !== 'all') {
      if (statusFilter === 'closed' && !isClosed) return false
      if (statusFilter !== 'closed' && item.status !== statusFilter) return false
    }
    if (!needle) return true
    const haystack = [
      `#${item.number}`,
      item.title,
      item.doneMeans ?? '',
      item.waitState?.label ?? '',
      ...item.links.map((l) => l.label),
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(needle)
  })
}

export function formatBotStatusBriefMarkdown(params: {
  task: Pick<Task, 'title' | 'bot'>
  items: readonly BotItem[]
  attentionCount: number
  runtimeName?: string
}): string {
  const { task, items, attentionCount, runtimeName } = params
  const lines: string[] = [
    `## Bot status brief: ${task.title}`,
    '',
    `- **State**: ${task.bot?.state === 'paused' ? 'Paused' : 'Active'}`,
  ]
  if (task.bot?.role) lines.push(`- **Role**: ${task.bot.role}`)
  if (runtimeName) lines.push(`- **Computer**: ${runtimeName}`)
  if (attentionCount > 0) lines.push(`- **Needs you**: ${attentionCount}`)
  const active = items.filter((item) => item.status !== 'done' && item.status !== 'canceled')
  const closed = items.filter((item) => item.status === 'done' || item.status === 'canceled')
  lines.push(`- **Open items**: ${active.length} (${closed.length} closed)`)
  if (active.length > 0) {
    lines.push('', '### Open work items', '')
    for (const item of active) {
      const suffix = item.waitState ? ` (waiting: ${item.waitState.label})` : ''
      lines.push(`- **#${item.number}** [${item.status}] ${item.title}${suffix}`)
    }
  }
  return lines.join('\n') + '\n'
}

export type WakeupOutcomeFilter = 'all' | 'fired' | 'skipped' | 'deferred' | 'failed'

export function wakeupOutcomeCategory(
  outcome: BotWakeupOutcomeKind,
): Exclude<WakeupOutcomeFilter, 'all'> {
  if (outcome === 'fired') return 'fired'
  if (outcome === 'skipped-no-change') return 'skipped'
  if (outcome === 'failed') return 'failed'
  return 'deferred'
}

export function filterWakeupRecentRuns<T extends { outcome: BotWakeupOutcomeKind }>(
  runs: readonly T[],
  filter: WakeupOutcomeFilter,
): T[] {
  if (filter === 'all') return [...runs]
  return runs.filter((run) => wakeupOutcomeCategory(run.outcome) === filter)
}

export type PersistedBotMemoryDraft = {
  key: string
  content: string
  revision?: string
  expiresAt?: string
}

export function readBotMemoryDraft(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  scope: string,
): PersistedBotMemoryDraft | null {
  if (!storage || !scope) return null
  try {
    const raw = storage.getItem(`${BOT_MEMORY_DRAFT_PREFIX}${scope}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedBotMemoryDraft>
    if (typeof parsed.key !== 'string' || typeof parsed.content !== 'string') return null
    if (!parsed.key && !parsed.content) return null
    return {
      key: parsed.key,
      content: parsed.content,
      ...(typeof parsed.revision === 'string' ? { revision: parsed.revision } : {}),
      ...(typeof parsed.expiresAt === 'string' ? { expiresAt: parsed.expiresAt } : {}),
    }
  } catch {
    return null
  }
}

export function writeBotMemoryDraft(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null | undefined,
  scope: string,
  draft: PersistedBotMemoryDraft | null,
): void {
  if (!storage || !scope) return
  const key = `${BOT_MEMORY_DRAFT_PREFIX}${scope}`
  try {
    if (!draft || (!draft.key && !draft.content)) {
      storage.removeItem(key)
    } else {
      storage.setItem(key, JSON.stringify(draft))
    }
  } catch {
    // Ignore storage write errors.
  }
}

export type MemoryPrefixGroup = {
  prefix: string
  entries: MemoryEntry[]
}

export function groupMemoryEntriesByPrefix(entries: readonly MemoryEntry[]): MemoryPrefixGroup[] {
  const map = new Map<string, MemoryEntry[]>()
  for (const entry of entries) {
    const slash = entry.key.indexOf('/')
    const prefix = slash > 0 ? entry.key.slice(0, slash) : 'General'
    const list = map.get(prefix)
    if (list) list.push(entry)
    else map.set(prefix, [entry])
  }
  return [...map.entries()]
    .sort(([a], [b]) => {
      if (a === 'General') return 1
      if (b === 'General') return -1
      return a.localeCompare(b)
    })
    .map(([prefix, list]) => ({ prefix, entries: list }))
}

export function formatBotMemoryMarkdown(botTitle: string, entries: readonly MemoryEntry[]): string {
  const lines: string[] = [`# Bot memory: ${botTitle}`, '']
  for (const entry of entries) {
    lines.push(`## ${entry.key}`, '', entry.content.trim(), '', `_Updated: ${entry.updatedAt}_`, '')
  }
  return lines.join('\n')
}

export type UnifiedDiffLineKind = 'add' | 'remove' | 'hunk' | 'meta' | 'context'

export function classifyUnifiedDiffLine(line: string): UnifiedDiffLineKind {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) return 'meta'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'remove'
  return 'context'
}

export function formatCallDuration(elapsedSeconds: number): string {
  const total = Math.max(0, Math.floor(elapsedSeconds))
  const hours = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}

export function buildCallTranscriptMemoryKey(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`
  return `calls/transcript-${stamp}`
}

export type EgressDomainPreset = {
  id: string
  label: string
  domains: readonly string[]
}

export const EGRESS_DOMAIN_PRESETS: readonly EgressDomainPreset[] = [
  {
    id: 'github-registries',
    label: 'GitHub & Packages',
    domains: [
      'github.com',
      'api.github.com',
      'raw.githubusercontent.com',
      'registry.npmjs.org',
      'pypi.org',
      'files.pythonhosted.org',
    ],
  },
  {
    id: 'ai-apis',
    label: 'AI APIs',
    domains: ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com'],
  },
  {
    id: 'docs',
    label: 'Docs & Standards',
    domains: ['developer.mozilla.org', 'nodejs.org', 'react.dev', 'typescriptlang.org'],
  },
]

export function parseBulkDomainRules(raw: string): { valid: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
  const validSet = new Set<string>()
  const invalid: string[] = []
  for (const token of tokens) {
    const parsed = domainRule(token)
    if (parsed && (parsed.includes('.') || parsed === 'localhost')) validSet.add(parsed)
    else invalid.push(token)
  }
  return { valid: [...validSet], invalid }
}

export function mergeDomainListWithLimit(
  current: readonly string[],
  additions: readonly string[],
  limit = domainLimit,
): string[] {
  return [...new Set([...current, ...additions])].slice(0, limit)
}

export function wildcardParentDomain(host: string): string | null {
  const normalized = domainRule(host)
  if (!normalized || normalized.startsWith('*.')) return null
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalized)) return null
  const labels = normalized.split('.')
  if (labels.length < 3) return null
  const parent = labels.slice(1).join('.')
  return `*.${parent}`
}

export type EffectivePermissionsSummary = {
  fileScope: string
  activeWakeups: number
  totalWakeups: number
  enabledMcpServers: number
  enabledSkills: number
  desktopMode: string
  networkBoundary: string
}

export function summarizeBotEffectivePermissions(
  task: Pick<Task, 'bot' | 'harness' | 'repositoryId'>,
  snapshot:
    | Pick<RuntimeSnapshot, 'botDesktopSupported' | 'egressProxySupported'>
    | null
    | undefined,
  repoName?: string,
): EffectivePermissionsSummary {
  const bot = task.bot
  const wakeups = bot?.wakeups ?? []
  const activeWakeups = wakeups.filter((w) => w.enabled).length
  const enabledMcpServers = (bot?.resources?.mcpServers ?? []).filter((s) => s.enabled).length
  const enabledSkills = (bot?.resources?.skills ?? []).filter((s) => s.enabled).length
  const fileScope = repoName
    ? `Project: ${repoName}`
    : task.repositoryId
      ? 'Assigned project'
      : 'No project bound'
  const desktopMode = !snapshot?.botDesktopSupported
    ? 'Host runtime'
    : bot?.desktop
      ? 'Isolated Bot computer'
      : 'Shared computer'
  const networkBoundary =
    bot?.desktop && snapshot?.egressProxySupported
      ? 'Egress rules configurable'
      : 'Inherits computer network'
  return {
    fileScope,
    activeWakeups,
    totalWakeups: wakeups.length,
    enabledMcpServers,
    enabledSkills,
    desktopMode,
    networkBoundary,
  }
}
