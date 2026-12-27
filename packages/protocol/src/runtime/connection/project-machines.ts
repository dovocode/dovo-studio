import { mergeSharedSettings, organizationKey, sharedProjectKey } from './scoped-settings.js'
import type { RuntimeDefaults } from './runtime-setup.js'
import type { Repository } from '../../workspace.js'

/** Canonical remote identity only: never expose embedded credentials to paired clients. */
export function gitRemoteIdentity(remote: string): string | undefined {
  const value = remote.trim()
  // Reject local Windows drive paths like C:/repos/App or C:\repos\App before SCP matching.
  if (/^[A-Za-z]:/.test(value)) return undefined
  const scp = !value.includes('://') && value.match(/^(?:[^/@:]+@)?([^/:]+):(.+)$/)
  let url: URL
  try {
    url = new URL(scp ? `ssh://${scp[1]}/${scp[2]}` : value)
  } catch {
    return undefined
  }
  if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return undefined
  let host = url.hostname.toLowerCase()
  let path: string
  try {
    // Decode each component without treating an encoded slash as a path separator.
    path = url.pathname
      .split('/')
      .map((part) => encodeURIComponent(decodeURIComponent(part)).replace(/%20/g, ' '))
      .join('/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/i, '')
  } catch {
    return undefined
  }
  const ssh = url.protocol === 'ssh:'
  let altSshHost = false
  if (ssh && host === 'ssh.github.com' && (!url.port || url.port === '443')) {
    host = 'github.com'
    altSshHost = true
  }
  if (ssh && host === 'altssh.gitlab.com' && (!url.port || url.port === '443')) {
    host = 'gitlab.com'
    altSshHost = true
  }
  if (ssh && host === 'altssh.bitbucket.org' && (!url.port || url.port === '443')) {
    host = 'bitbucket.org'
    altSshHost = true
  }
  if (host.endsWith('.visualstudio.com')) {
    const org = host.slice(0, -'.visualstudio.com'.length)
    path = `${org}/${path.replace(/^DefaultCollection\//i, '')}`
    host = 'dev.azure.com'
  }
  if (!path || !host) return undefined
  if (host === 'ssh.dev.azure.com' && path.startsWith('v3/')) {
    const [org, project, ...repo] = path.slice(3).split('/')
    if (org && project && repo.length)
      return `dev.azure.com/${org}/${project}/_git/${repo.join('/')}`.toLowerCase()
  }
  if (['github.com', 'gitlab.com', 'bitbucket.org', 'dev.azure.com'].includes(host))
    path = path.toLowerCase()
  const standardSshPort = ssh && (url.port === '22' || (url.port === '443' && altSshHost))
  const port = url.port && !standardSshPort ? `:${url.port}` : ''
  return `${host}${port}/${path}`
}
type ProjectEntry = {
  repository: Repository
  runtimeId: string | null
  /** Lets cached copies from offline computers lose to newer shared revisions. */
  defaults?: RuntimeDefaults
}
export type ProjectOrganization = { pinned: boolean; archived: boolean }

/**
 * Shared revisions win across every known copy, so no computer must be online. Without a shared
 * value a group stays visible: pinned when any copy is pinned, archived only when all are.
 */
export function projectOrganization(entries: readonly ProjectEntry[]): ProjectOrganization {
  const key = entries.map((entry) => sharedProjectKey(entry.repository)).find(Boolean)
  const shared = key
    ? mergeSharedSettings(
        ...entries.map((entry) => entry.defaults?.scopedSettings?.shared ?? []),
      ).find((entry) => entry.key === key)?.value
    : undefined
  return {
    pinned: shared?.projectPinned ?? entries.some((entry) => !!entry.repository.pinned),
    archived:
      shared?.projectArchived ??
      (entries.length > 0 && entries.every((entry) => !!entry.repository.archived)),
  }
}
/** Favorites lead while each caller keeps its own order within pinned and other projects. */
export function pinnedFirst(a: { pinned: boolean }, b: { pinned: boolean }) {
  return Number(b.pinned) - Number(a.pinned)
}

export function projectMachineGroups<T extends ProjectEntry>(
  entries: readonly T[],
  groupMatching = true,
) {
  const groups = new Map<string, { key: string; name: string; entries: T[] }>()
  for (const entry of entries) {
    const key =
      (groupMatching && entry.repository.kind === 'scratch' ? 'scratch' : undefined) ??
      (groupMatching && sharedProjectKey(entry.repository)
        ? entry.repository.gitIdentity
        : undefined) ??
      JSON.stringify([entry.runtimeId, entry.repository.id])
    const group = groups.get(key) ?? { key, name: entry.repository.name, entries: [] }
    group.entries.push(entry)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      // Choose a stable label regardless of which runtime is currently selected.
      name:
        group.entries[0].repository.kind === 'scratch'
          ? 'No Project'
          : (group.entries
              .map(({ repository }) => repository.sharedName)
              .filter((name) => name !== undefined)
              .sort((a, b) => a.localeCompare(b))[0] ??
            [...new Set(group.entries.map((entry) => entry.repository.name))].sort((a, b) =>
              a.localeCompare(b),
            )[0]),
      identity: sharedProjectKey(group.entries[0].repository)
        ? group.entries[0].repository.gitIdentity
        : undefined,
      organization: group.entries.every(
        ({ repository }) =>
          organizationKey(repository.organization) ===
          organizationKey(group.entries[0].repository.organization),
      )
        ? group.entries[0].repository.organization
        : undefined,
      ...(group.entries[0].repository.kind === 'scratch'
        ? { pinned: false, archived: false }
        : projectOrganization(group.entries)),
    }))
    .sort((a, b) => pinnedFirst(a, b) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
}

/** New-thread choices: one scratch choice across all servers, favorites, then open projects. */
export function taskProjectGroups<T extends ProjectEntry>(entries: readonly T[]) {
  const scratch = entries.filter((entry) => entry.repository.kind === 'scratch')
  return [
    ...(scratch.length
      ? [
          {
            key: 'scratch',
            name: 'No Project',
            organization: undefined,
            entries: scratch,
            identity: undefined,
            pinned: false,
            archived: false,
          },
        ]
      : []),
    ...projectMachineGroups(entries.filter((entry) => entry.repository.kind !== 'scratch')).filter(
      (group) => !group.archived,
    ),
  ]
}

export function projectOrganizationSections<T extends { organization?: string }>(
  projects: readonly T[],
) {
  const sections = new Map<string | undefined, { name?: string; projects: T[] }>()
  for (const project of projects) {
    const key = organizationKey(project.organization)
    let section = sections.get(key)
    if (!section) {
      section = { name: project.organization, projects: [] }
      sections.set(key, section)
    }
    section.projects.push(project)
  }
  return [...sections.values()]
}

export function projectDefaultServer(
  entries: readonly { repository: Repository; defaults?: RuntimeDefaults }[],
) {
  const key = sharedProjectKey(entries[0]?.repository)
  if (!key) return undefined
  return mergeSharedSettings(
    ...entries.map((entry) => entry.defaults?.scopedSettings?.shared ?? []),
  ).find((entry) => entry.key === key)?.value.taskDefaults?.defaultServerId
}

/** Prefer the saved server, then the current server, then a stable online copy. */
export function preferredProjectEntry<
  T extends {
    repository: Repository
    runtimeId: string | null
    online: boolean
    defaults?: RuntimeDefaults
  },
>(entries: readonly T[], currentRuntimeId: string | null): T | undefined {
  const available = entries.filter((entry) => entry.online && !entry.repository.gitIdentityError)
  const preferred = projectDefaultServer(entries)
  return (
    available.find((entry) => preferred !== undefined && entry.runtimeId === preferred) ??
    available.find((entry) => entry.runtimeId === currentRuntimeId) ??
    [...available].sort(
      (a, b) =>
        (a.runtimeId ?? '').localeCompare(b.runtimeId ?? '') ||
        a.repository.id.localeCompare(b.repository.id),
    )[0]
  )
}

export type ProjectUsageTask = {
  repositoryId: string
  createdAt?: string
  updatedAt?: string
  status?: string
  draft?: string
  archived?: boolean
  archivedAt?: string | null
  example?: boolean
}

export type ProjectUsageSummary = {
  /** Time-decayed task count across non-example threads. */
  score: number
  /** Latest thread activity timestamp (epoch ms), or 0 when unused. */
  lastUsedMs: number
  /** Qualifying thread count. */
  count: number
}

const DAY_MS = 86_400_000

function projectUsageKey(runtimeId: string | null, repositoryId: string): string {
  return `${runtimeId ?? ''}\0${repositoryId}`
}

/**
 * Aggregate per-(runtimeId, repositoryId) popularity and recency metrics from workspace threads.
 * Ignores example threads and empty untouched drafts; weights recent activity higher while keeping
 * frequently used projects near the top.
 */
export function computeProjectUsageMap(
  sources: ReadonlyArray<{
    runtimeId: string | null
    tasks?: readonly ProjectUsageTask[]
  }>,
  nowMs = Date.now(),
): Map<string, ProjectUsageSummary> {
  const usage = new Map<string, ProjectUsageSummary>()
  for (const source of sources) {
    if (!source.tasks?.length) continue
    for (const task of source.tasks) {
      if (!task.repositoryId || task.example) continue
      if (task.status === 'draft' && !task.draft?.trim()) continue
      const key = projectUsageKey(source.runtimeId, task.repositoryId)
      const parsed = Date.parse(task.updatedAt || task.createdAt || '')
      const validTs = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
      const ageDays = validTs > 0 ? Math.max(0, (nowMs - validTs) / DAY_MS) : 30
      const archivedFactor = task.archived || task.archivedAt ? 0.35 : 1
      const weight = Math.exp(-ageDays / 14) * archivedFactor
      const existing = usage.get(key)
      if (existing) {
        existing.score += weight
        existing.count += 1
        if (validTs > existing.lastUsedMs) existing.lastUsedMs = validTs
      } else {
        usage.set(key, {
          score: weight,
          lastUsedMs: validTs,
          count: 1,
        })
      }
    }
  }
  return usage
}

/**
 * Sort project groups by availability, pinned status, combined popularity + recency score,
 * latest activity timestamp, thread count, and finally name.
 */
export function sortProjectGroupsByUsage<
  T extends {
    name: string
    pinned: boolean
    entries: readonly { runtimeId: string | null; repository: Pick<Repository, 'id'> }[]
  },
>(
  groups: readonly T[],
  usageByRepo: ReadonlyMap<string, ProjectUsageSummary>,
  isReady: (group: T) => boolean,
  nowMs = Date.now(),
): T[] {
  const scored = groups.map((group) => {
    let popularity = 0
    let lastUsedMs = 0
    let count = 0
    for (const entry of group.entries) {
      const stats = usageByRepo.get(projectUsageKey(entry.runtimeId, entry.repository.id))
      if (!stats) continue
      popularity += stats.score
      count += stats.count
      if (stats.lastUsedMs > lastUsedMs) lastUsedMs = stats.lastUsedMs
    }
    const recencyBoost =
      lastUsedMs > 0 ? 1.5 * Math.exp(-Math.max(0, (nowMs - lastUsedMs) / DAY_MS) / 3) : 0
    return {
      group,
      ready: isReady(group) ? 0 : 1,
      score: popularity + recencyBoost,
      lastUsedMs,
      count,
    }
  })

  scored.sort((a, b) => {
    if (a.ready !== b.ready) return a.ready - b.ready
    const pinnedDiff = pinnedFirst(a.group, b.group)
    if (pinnedDiff !== 0) return pinnedDiff
    if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score
    if (b.lastUsedMs !== a.lastUsedMs) return b.lastUsedMs - a.lastUsedMs
    if (b.count !== a.count) return b.count - a.count
    return a.group.name.localeCompare(b.group.name)
  })
  return scored.map((item) => item.group)
}
