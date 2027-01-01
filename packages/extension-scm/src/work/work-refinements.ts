import type { LinearIssue } from '@dovo/protocol'
import { issueLabel } from '@dovo/studio-core'

export type LinearSortMode = 'updated' | 'priority' | 'identifier'
export type ProjectSortMode = 'name' | 'active'

export function slugifyBranchSegment(input: string, maxLength = 42): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!cleaned) return ''
  if (cleaned.length <= maxLength) return cleaned
  return cleaned.slice(0, maxLength).replace(/-+$/g, '')
}

export function formatIssueBranchName(id: string, title: string, prefix = 'fix'): string {
  const rawId = id.trim().replace(/^#+/, '')
  const idSegment = slugifyBranchSegment(rawId, 24) || 'issue'
  const titleSegment = slugifyBranchSegment(title, 40)
  const stem = titleSegment ? `${idSegment}-${titleSegment}` : idSegment
  const cleanPrefix = slugifyBranchSegment(prefix, 16)
  return cleanPrefix ? `${cleanPrefix}/${stem}` : stem
}

export function formatIssueMarkdownLink(id: string, title: string, url: string): string {
  const safeTitle = title
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\[\]])/g, '\\$1')
    .trim()
  return `[${issueLabel(id)} ${safeTitle}](${url})`
}

const KNOWN_BOT_EXACT = new Set([
  'dependabot',
  'renovate',
  'github-actions',
  'codecov',
  'sonarcloud',
  'vercel',
  'netlify',
  'linear',
  'jira',
  'mergify',
  'kodiak',
])

export function isLikelyBotAuthor(author: string): boolean {
  const trimmed = author.trim().toLowerCase()
  if (!trimmed) return false
  if (trimmed.endsWith('[bot]') || trimmed.endsWith('-bot') || trimmed.endsWith('_bot')) {
    return true
  }
  if (/\bbot\b/.test(trimmed)) return true
  const base = trimmed.replace(/\[bot\]$/, '')
  return KNOWN_BOT_EXACT.has(base)
}

export function filterAndSortIssueComments<
  T extends { author: string; body: string; createdAt?: string },
>(
  comments: readonly T[],
  options: { query: string; order: 'oldest' | 'newest'; hideBots: boolean },
): T[] {
  const needle = options.query.trim().toLowerCase()
  const filtered = comments.filter((comment) => {
    if (options.hideBots && isLikelyBotAuthor(comment.author)) return false
    if (needle) {
      const hay = `${comment.author}\n${comment.body}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  })
  if (options.order === 'newest') {
    return [...filtered].reverse()
  }
  return filtered
}

export function collectIssueParticipants(
  issue: { author?: string; assignees: readonly string[] },
  comments: readonly { author: string }[],
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const push = (value?: string) => {
    const trimmed = value?.trim()
    if (!trimmed || isLikelyBotAuthor(trimmed)) return
    const key = trimmed.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    result.push(trimmed)
  }
  push(issue.author)
  for (const assignee of issue.assignees) push(assignee)
  for (const comment of comments) push(comment.author)
  return result
}

export function toggleAssigneeInDraft(draft: string, handle: string): string {
  const target = handle.trim()
  if (!target) return draft
  const parts = draft
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const idx = parts.findIndex((item) => item.toLowerCase() === target.toLowerCase())
  if (idx >= 0) {
    parts.splice(idx, 1)
  } else {
    parts.push(target)
  }
  return parts.join(', ')
}

function parseIdentifierKey(identifier: string): [string, number] {
  const match = /^([A-Za-z0-9_]+?)-(\d+)$/.exec(identifier.trim())
  if (!match) return [identifier.trim().toLowerCase(), Number.MAX_SAFE_INTEGER]
  return [match[1]!.toLowerCase(), Number.parseInt(match[2]!, 10)]
}

export function sortLinearIssues(
  items: readonly LinearIssue[],
  mode: LinearSortMode,
): LinearIssue[] {
  if (mode === 'updated') return [...items]
  const indexed = items.map((item, index) => ({ item, index }))
  if (mode === 'priority') {
    const rank = (priority: number | undefined) =>
      priority && priority >= 1 && priority <= 4 ? priority : 99
    indexed.sort((a, b) => rank(a.item.priority) - rank(b.item.priority) || a.index - b.index)
    return indexed.map((entry) => entry.item)
  }
  indexed.sort((a, b) => {
    const [prefixA, numA] = parseIdentifierKey(a.item.identifier)
    const [prefixB, numB] = parseIdentifierKey(b.item.identifier)
    const prefixCmp = prefixA.localeCompare(prefixB)
    if (prefixCmp !== 0) return prefixCmp
    if (numA !== numB) return numA - numB
    return a.item.identifier.localeCompare(b.item.identifier)
  })
  return indexed.map((entry) => entry.item)
}

export function computeJobDurationMs(timing: {
  startedAt?: string
  completedAt?: string
}): number | null {
  if (!timing.startedAt || !timing.completedAt) return null
  const start = Date.parse(timing.startedAt)
  const end = Date.parse(timing.completedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
  return end - start
}

export function formatDurationCompact(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  if (minutes > 0) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
  return `${seconds}s`
}

export function formatDurationDelta(deltaMs: number): string {
  const roundedSeconds = Math.round(deltaMs / 1000)
  if (roundedSeconds === 0) return '0s'
  const sign = roundedSeconds > 0 ? '+' : '-'
  return `${sign}${formatDurationCompact(Math.abs(roundedSeconds) * 1000)}`
}

export function isPipelineComparisonRegression(row: {
  failed: boolean
  deltaMs: number | null
}): boolean {
  if (row.failed) return true
  return row.deltaMs !== null && Math.round(row.deltaMs / 1000) > 0
}

export type PersistedWorkPreferences = {
  project: string
  state: string
  jiraLayout: 'list' | 'board'
  sort: string
  linked: string
}

const WORK_PREFS_PREFIX = 'dovo.work.prefs.v1:'

export function readPersistedWorkPreferences(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  preferenceKey: string,
  defaults: PersistedWorkPreferences,
): PersistedWorkPreferences {
  if (!storage) return defaults
  try {
    const raw = storage.getItem(`${WORK_PREFS_PREFIX}${preferenceKey}`)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<PersistedWorkPreferences>
    return {
      project: typeof parsed.project === 'string' ? parsed.project : defaults.project,
      state: typeof parsed.state === 'string' && parsed.state ? parsed.state : defaults.state,
      jiraLayout:
        parsed.jiraLayout === 'board' || parsed.jiraLayout === 'list'
          ? parsed.jiraLayout
          : defaults.jiraLayout,
      sort: typeof parsed.sort === 'string' && parsed.sort ? parsed.sort : defaults.sort,
      linked: typeof parsed.linked === 'string' && parsed.linked ? parsed.linked : defaults.linked,
    }
  } catch {
    return defaults
  }
}

export function writePersistedWorkPreferences(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  preferenceKey: string,
  prefs: PersistedWorkPreferences,
): void {
  if (!storage) return
  try {
    storage.setItem(`${WORK_PREFS_PREFIX}${preferenceKey}`, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota or private mode errors.
  }
}

export function formatWorktreeCheckoutLabel(task: {
  title: string
  checkoutBranch?: string
  preparation?: { branch?: string }
  files?: readonly unknown[]
}): string {
  const branch = task.checkoutBranch?.trim() || task.preparation?.branch?.trim()
  const changedCount = task.files?.length ?? 0
  const parts = [task.title]
  parts.push(branch || 'worktree')
  if (changedCount > 0) {
    parts.push(`${changedCount} changed`)
  }
  return parts.join(' · ')
}

export function sortProjectsByMode<T extends { id: string; name: string }>(
  projects: readonly T[],
  usageById: ReadonlyMap<string, { working: number; active: number; threads: number }>,
  mode: ProjectSortMode,
): T[] {
  const copy = [...projects]
  if (mode === 'name') {
    return copy.sort((a, b) => a.name.localeCompare(b.name))
  }
  return copy.sort((a, b) => {
    const ua = usageById.get(a.id) ?? { working: 0, active: 0, threads: 0 }
    const ub = usageById.get(b.id) ?? { working: 0, active: 0, threads: 0 }
    return (
      ub.working - ua.working ||
      ub.active - ua.active ||
      ub.threads - ua.threads ||
      a.name.localeCompare(b.name)
    )
  })
}
