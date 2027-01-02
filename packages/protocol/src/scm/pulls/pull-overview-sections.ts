import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../../shared/schema.js'
import {
  cloneSectionFilter,
  makeSectionFilterSchema,
  matchesSectionFilter,
  normalizeSectionFilter,
  sameSectionFilter,
  sectionFilterBooleanOperators,
  sectionFilterEnumOperators,
  sectionFilterTextOperators,
  type SectionFilter,
  type SectionFilterFieldDef,
} from '../../shared/section-filters.js'
import { pullChecks, pullChecksPending, pullNeedsAttention } from './pull-presentation.js'
import type { PullSummary } from './pulls.js'

export const pullSectionRoles = [
  'review-requested',
  'authored',
  'assigned',
  'involved',
  'other',
] as const
export type PullSectionRole = (typeof pullSectionRoles)[number]

export const pullSectionRoleLabels: Record<PullSectionRole, string> = {
  'review-requested': 'Review requests',
  authored: 'Authored by me',
  assigned: 'Assigned to me',
  involved: 'Involves me',
  other: 'Other PRs',
}

export const pullSectionStatusFilters = [
  'all',
  'needs-attention',
  'blocked',
  'ready-to-merge',
  'open',
  'draft',
  'merged',
  'closed',
  'any',
] as const
export type PullSectionStatusFilter = (typeof pullSectionStatusFilters)[number]

export const pullSectionStatusFilterLabels: Record<PullSectionStatusFilter, string> = {
  all: 'Any open',
  'needs-attention': 'Needs attention',
  blocked: 'Blocked or failing',
  'ready-to-merge': 'Ready to merge',
  open: 'Open (ready)',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
  any: 'Any state',
}

export const pullSectionFilterFields = [
  'repository',
  'label',
  'author',
  'title',
  'head',
  'base',
  'checks',
  'review',
  'size',
  'draft',
  'stacked',
  'has-comments',
] as const
export type PullSectionFilterField = (typeof pullSectionFilterFields)[number]

export const pullSectionFilterFieldDefs: readonly SectionFilterFieldDef<PullSectionFilterField>[] =
  [
    {
      field: 'repository',
      label: 'Repository',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. dovo-studio',
    },
    {
      field: 'label',
      label: 'Label',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. bug, urgent',
    },
    {
      field: 'author',
      label: 'Author',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. dependabot',
    },
    {
      field: 'title',
      label: 'Title',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. feat:*',
    },
    {
      field: 'head',
      label: 'Source branch',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. release/*',
    },
    {
      field: 'base',
      label: 'Target branch',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. main',
    },
    {
      field: 'checks',
      label: 'Checks',
      kind: 'enum',
      operators: sectionFilterEnumOperators,
      options: [
        { value: 'passing', label: 'Passing' },
        { value: 'failing', label: 'Failing' },
        { value: 'pending', label: 'Pending' },
        { value: 'none', label: 'None' },
      ],
    },
    {
      field: 'review',
      label: 'Review',
      kind: 'enum',
      operators: sectionFilterEnumOperators,
      options: [
        { value: 'approved', label: 'Approved' },
        { value: 'changes-requested', label: 'Changes requested' },
        { value: 'review-required', label: 'Review required' },
        { value: 'none', label: 'None' },
      ],
    },
    {
      field: 'size',
      label: 'Size',
      kind: 'enum',
      operators: sectionFilterEnumOperators,
      options: [
        { value: 'small', label: 'Small' },
        { value: 'medium', label: 'Medium' },
        { value: 'large', label: 'Large' },
      ],
    },
    {
      field: 'draft',
      label: 'Draft',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
    {
      field: 'stacked',
      label: 'Stacked',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
    {
      field: 'has-comments',
      label: 'Has comments',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
  ]

export const pullSectionFilterSchema = makeSectionFilterSchema(pullSectionFilterFields)
export type PullSectionFilter = SectionFilter<PullSectionFilterField>

export const pullOverviewSectionSchema = mutableStruct({
  id: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  roles: mutableArray(Schema.Literals(pullSectionRoles)).pipe(
    Schema.check(
      Schema.makeFilter((roles) => roles.length > 0 && new Set(roles).size === roles.length, {
        message: 'Each PR section must include at least one unique role',
      }),
    ),
  ),
  status: Schema.Literals(pullSectionStatusFilters),
  enabled: Schema.Boolean,
  filter: Schema.optional(pullSectionFilterSchema),
})
export type PullOverviewSection = Schema.Schema.Type<typeof pullOverviewSectionSchema>

export const pullOverviewSectionsSchema = mutableStruct({
  pinAllOnTop: Schema.Boolean,
  sections: mutableArray(pullOverviewSectionSchema).pipe(
    Schema.check(
      Schema.makeFilter(
        (sections) =>
          sections.length > 0 &&
          new Set(sections.map((section) => section.id)).size === sections.length,
        { message: 'PR overview sections must have unique IDs and at least one entry' },
      ),
    ),
  ),
})
export type PullOverviewSectionsConfig = Schema.Schema.Type<typeof pullOverviewSectionsSchema>

const allPullRoles = (): PullSectionRole[] => [...pullSectionRoles]

/** Default PR Overview layout: review requests first, then blocked, ready to merge, open, drafts, merged, and closed. */
export const defaultPullOverviewSections: PullOverviewSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'review-requests',
      name: 'Review requests',
      roles: ['review-requested'],
      status: 'open',
      enabled: true,
    },
    {
      id: 'blocked',
      name: 'Blocked',
      roles: allPullRoles(),
      status: 'blocked',
      enabled: true,
    },
    {
      id: 'ready-to-merge',
      name: 'Ready to merge',
      roles: allPullRoles(),
      status: 'ready-to-merge',
      enabled: true,
    },
    {
      id: 'open',
      name: 'Open',
      roles: allPullRoles(),
      status: 'open',
      enabled: true,
    },
    {
      id: 'drafts',
      name: 'Drafts',
      roles: allPullRoles(),
      status: 'draft',
      enabled: true,
    },
    {
      id: 'merged',
      name: 'Merged',
      roles: allPullRoles(),
      status: 'merged',
      enabled: true,
    },
    {
      id: 'closed',
      name: 'Closed',
      roles: allPullRoles(),
      status: 'closed',
      enabled: true,
    },
  ],
}

/** Role-based PR Overview preset separating review requests, your authored PRs, assigned PRs, drafts, and other open PRs. */
export const rolePullOverviewSections: PullOverviewSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'review-requests',
      name: 'Review requests',
      roles: ['review-requested'],
      status: 'open',
      enabled: true,
    },
    {
      id: 'authored',
      name: 'My PRs',
      roles: ['authored'],
      status: 'open',
      enabled: true,
    },
    {
      id: 'assigned',
      name: 'Assigned to me',
      roles: ['assigned'],
      status: 'open',
      enabled: true,
    },
    {
      id: 'drafts',
      name: 'Drafts',
      roles: allPullRoles(),
      status: 'draft',
      enabled: true,
    },
    {
      id: 'other-open',
      name: 'Other open',
      roles: ['involved', 'other'],
      status: 'open',
      enabled: true,
    },
    {
      id: 'merged',
      name: 'Merged',
      roles: allPullRoles(),
      status: 'merged',
      enabled: true,
    },
    {
      id: 'closed',
      name: 'Closed',
      roles: allPullRoles(),
      status: 'closed',
      enabled: true,
    },
  ],
}

export function pullMatchesSectionRole(pull: PullSummary, role: PullSectionRole): boolean {
  switch (role) {
    case 'review-requested':
      return pull.viewerReviewRequested === true
    case 'authored':
      return pull.viewerIsAuthor === true
    case 'assigned':
      return pull.viewerIsAssigned === true
    case 'involved':
      return pull.viewerIsInvolved === true
    case 'other':
      return (
        !pull.viewerReviewRequested &&
        !pull.viewerIsAuthor &&
        !pull.viewerIsAssigned &&
        !pull.viewerIsInvolved
      )
  }
}

export function pullIsReadyToMerge(pull: PullSummary): boolean {
  if (pull.state !== 'open' || pull.draft) return false
  const checks = pullChecks(pull)
  const review = (pull.reviewDecision ?? '').toUpperCase()
  const hasConflict = (pull.statusError ?? '').toLowerCase().includes('conflict')
  return (
    checks.tone === 'positive' &&
    !hasConflict &&
    review !== 'CHANGES_REQUESTED' &&
    review !== 'REVIEW_REQUIRED'
  )
}

export function pullIsBlocked(pull: PullSummary): boolean {
  if (pull.state !== 'open' || pull.draft) return false
  const review = (pull.reviewDecision ?? '').toUpperCase()
  return (
    pullChecks(pull).tone === 'danger' ||
    review === 'CHANGES_REQUESTED' ||
    review === 'WAITING_FOR_AUTHOR'
  )
}

export function pullMatchesSectionStatus(
  pull: PullSummary,
  status: PullSectionStatusFilter,
): boolean {
  switch (status) {
    case 'any':
      return true
    case 'all':
      return pull.state === 'open'
    case 'needs-attention':
      return pullNeedsAttention(pull)
    case 'blocked':
      return pullIsBlocked(pull)
    case 'ready-to-merge':
      return pullIsReadyToMerge(pull)
    case 'open':
      return pull.state === 'open' && !pull.draft
    case 'draft':
      return pull.state === 'open' && pull.draft
    case 'merged':
      return pull.state === 'merged'
    case 'closed':
      return pull.state === 'closed'
  }
}

export function pullCheckCategory(pull: PullSummary): 'passing' | 'failing' | 'pending' | 'none' {
  const tone = pullChecks(pull).tone
  if (tone === 'positive') return 'passing'
  if (tone === 'danger') return 'failing'
  if (pullChecksPending(pull)) return 'pending'
  return 'none'
}

export function pullReviewCategory(
  pull: PullSummary,
): 'approved' | 'changes-requested' | 'review-required' | 'none' {
  switch ((pull.reviewDecision ?? '').toUpperCase()) {
    case 'APPROVED':
    case 'APPROVED_WITH_SUGGESTIONS':
      return 'approved'
    case 'CHANGES_REQUESTED':
    case 'WAITING_FOR_AUTHOR':
      return 'changes-requested'
    case 'REVIEW_REQUIRED':
      return 'review-required'
    default:
      return 'none'
  }
}

export function pullDiffSizeCategory(pull: PullSummary): 'small' | 'medium' | 'large' | undefined {
  if (pull.additions == null && pull.deletions == null) return undefined
  const total = (pull.additions ?? 0) + (pull.deletions ?? 0)
  if (total <= 100) return 'small'
  if (total <= 500) return 'medium'
  return 'large'
}

export function clonePullOverviewSections(
  config: PullOverviewSectionsConfig = defaultPullOverviewSections,
): PullOverviewSectionsConfig {
  return {
    pinAllOnTop: config.pinAllOnTop,
    sections: config.sections.map((section) => {
      const filter = cloneSectionFilter(section.filter)
      return {
        id: section.id,
        name: section.name,
        roles: [...section.roles],
        status: section.status,
        enabled: section.enabled,
        ...(filter ? { filter } : {}),
      }
    }),
  }
}

export function normalizePullOverviewSections(
  config?: PullOverviewSectionsConfig,
): PullOverviewSectionsConfig {
  if (!config || !Array.isArray(config.sections) || config.sections.length === 0) {
    return clonePullOverviewSections(defaultPullOverviewSections)
  }
  const seen = new Set<string>()
  const sections: PullOverviewSection[] = []
  for (const section of config.sections) {
    const id = section.id.trim()
    const name = section.name.trim()
    const roles = [...new Set(section.roles)].filter((role): role is PullSectionRole =>
      pullSectionRoles.includes(role),
    )
    if (!id || !name || seen.has(id) || roles.length === 0) continue
    seen.add(id)
    const filter = normalizeSectionFilter(section.filter, pullSectionFilterFieldDefs)
    sections.push({
      id,
      name,
      roles,
      status: pullSectionStatusFilters.includes(section.status) ? section.status : 'all',
      enabled: Boolean(section.enabled),
      ...(filter ? { filter } : {}),
    })
  }
  if (sections.length === 0) {
    return clonePullOverviewSections(defaultPullOverviewSections)
  }
  return {
    pinAllOnTop: Boolean(config.pinAllOnTop),
    sections,
  }
}

export function samePullOverviewSections(
  left: PullOverviewSectionsConfig,
  right: PullOverviewSectionsConfig,
): boolean {
  if (left.pinAllOnTop !== right.pinAllOnTop) return false
  if (left.sections.length !== right.sections.length) return false
  return left.sections.every((section, index) => {
    const other = right.sections[index]
    return (
      !!other &&
      section.id === other.id &&
      section.name === other.name &&
      section.status === other.status &&
      section.enabled === other.enabled &&
      sameSectionFilter(section.filter, other.filter) &&
      section.roles.length === other.roles.length &&
      section.roles.every((role, roleIndex) => role === other.roles[roleIndex])
    )
  })
}

export function movePullOverviewSection(
  config: PullOverviewSectionsConfig,
  id: string,
  direction: -1 | 1,
): PullOverviewSectionsConfig {
  const index = config.sections.findIndex((section) => section.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= config.sections.length) return config
  const sections = [...config.sections]
  const current = sections[index]
  const other = sections[target]
  if (!current || !other) return config
  sections[index] = other
  sections[target] = current
  return { ...config, sections }
}

export function updatePullOverviewSection(
  config: PullOverviewSectionsConfig,
  id: string,
  patch: Partial<Omit<PullOverviewSection, 'id'>>,
): PullOverviewSectionsConfig {
  const sections = config.sections.map((section) => {
    if (section.id !== id) return section
    const nextName = patch.name !== undefined ? patch.name.trim() : section.name
    const nextRoles =
      patch.roles !== undefined
        ? [...new Set(patch.roles)].filter((role) => pullSectionRoles.includes(role))
        : section.roles
    if (!nextName || nextRoles.length === 0) return section
    const nextFilter =
      'filter' in patch
        ? normalizeSectionFilter(patch.filter, pullSectionFilterFieldDefs)
        : cloneSectionFilter(section.filter)
    return {
      id: section.id,
      name: nextName,
      roles: nextRoles,
      status: patch.status ?? section.status,
      enabled: patch.enabled ?? section.enabled,
      ...(nextFilter ? { filter: nextFilter } : {}),
    }
  })
  return { ...config, sections }
}

function createUniquePullSectionId(sections: readonly PullOverviewSection[], name: string): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom'
  const used = new Set(sections.map((section) => section.id))
  used.add('pinned')
  used.add('other')
  const prefix = `custom-${base}`
  if (!used.has(prefix)) return prefix
  let suffix = 2
  while (used.has(`${prefix}-${suffix}`)) suffix += 1
  return `${prefix}-${suffix}`
}

export function addPullOverviewSection(
  config: PullOverviewSectionsConfig,
  input: {
    name: string
    roles: readonly PullSectionRole[]
    status: PullSectionStatusFilter
    filter?: PullSectionFilter
  },
): PullOverviewSectionsConfig {
  const name = input.name.trim()
  const roles = [...new Set(input.roles)].filter((role) => pullSectionRoles.includes(role))
  if (!name || roles.length === 0) return config
  const filter = normalizeSectionFilter(input.filter, pullSectionFilterFieldDefs)
  const section: PullOverviewSection = {
    id: createUniquePullSectionId(config.sections, name),
    name,
    roles,
    status: pullSectionStatusFilters.includes(input.status) ? input.status : 'all',
    enabled: true,
    ...(filter ? { filter } : {}),
  }
  const sections = [...config.sections]
  const closedIndex = sections.findIndex(
    (entry) => entry.status === 'merged' || entry.status === 'closed',
  )
  if (closedIndex >= 0 && section.status !== 'merged' && section.status !== 'closed') {
    sections.splice(closedIndex, 0, section)
  } else {
    sections.push(section)
  }
  return { ...config, sections }
}

export function removePullOverviewSection(
  config: PullOverviewSectionsConfig,
  id: string,
): PullOverviewSectionsConfig {
  if (config.sections.length <= 1) return config
  const sections = config.sections.filter((section) => section.id !== id)
  if (sections.length === config.sections.length || sections.length === 0) return config
  return { ...config, sections }
}

export function applyPullOverviewPreset(
  current: PullOverviewSectionsConfig,
  preset: 'by-status' | 'by-role',
): PullOverviewSectionsConfig {
  const template = preset === 'by-role' ? rolePullOverviewSections : defaultPullOverviewSections
  return {
    ...clonePullOverviewSections(template),
    pinAllOnTop: current.pinAllOnTop,
  }
}

export type PullOverviewItemMeta = {
  pull: PullSummary
  pinned: boolean
  repository?: string
}

export type PullOverviewSectionGroup<T> = {
  id: string
  name: string
  status: PullSectionStatusFilter
  isPinnedSection: boolean
  isFallback: boolean
  items: T[]
}

function matchesPullOverviewSectionFilter(
  filter: PullSectionFilter | undefined,
  meta: PullOverviewItemMeta,
): boolean {
  if (!filter || filter.rules.length === 0) return true
  const { pull } = meta
  return matchesSectionFilter(filter, {
    repository: meta.repository,
    label: pull.labels,
    author: pull.author,
    title: pull.title,
    head: pull.head,
    base: pull.base,
    checks: pullCheckCategory(pull),
    review: pullReviewCategory(pull),
    size: pullDiffSizeCategory(pull),
    draft: pull.draft,
    stacked: Boolean(pull.stack),
    'has-comments': (pull.commentCount ?? 0) > 0,
  })
}

function matchesPullOverviewSection(
  section: PullOverviewSection,
  meta: PullOverviewItemMeta,
): boolean {
  if (!section.enabled) return false
  if (!section.roles.some((role) => pullMatchesSectionRole(meta.pull, role))) return false
  if (!pullMatchesSectionStatus(meta.pull, section.status)) return false
  return matchesPullOverviewSectionFilter(section.filter, meta)
}

function sortPinnedFirst<T>(
  entries: readonly { item: T; meta: PullOverviewItemMeta }[],
  pinFirst: boolean,
): T[] {
  if (!pinFirst) return entries.map((entry) => entry.item)
  const pinned: T[] = []
  const regular: T[] = []
  for (const entry of entries) {
    if (entry.meta.pinned) pinned.push(entry.item)
    else regular.push(entry.item)
  }
  return [...pinned, ...regular]
}

/**
 * Partition pull requests into user-configured sections.
 * - When `pinAllOnTop` is enabled, pinned PRs appear first in a dedicated Pinned section.
 * - When `pinAllOnTop` is disabled, pinned PRs stay in their matching section sorted ahead of unpinned PRs.
 * - Each remaining PR joins the first matching enabled section.
 * - Unmatched PRs fall into an automatic Other section so PRs never disappear.
 */
export function groupPullOverviewItems<T>(
  items: readonly T[],
  config: PullOverviewSectionsConfig | undefined,
  describe: (item: T) => PullOverviewItemMeta,
): PullOverviewSectionGroup<T>[] {
  const normalized = normalizePullOverviewSections(config)
  const annotated = items.map((item) => ({ item, meta: describe(item) }))
  const groups: PullOverviewSectionGroup<T>[] = []
  let pool = annotated

  if (normalized.pinAllOnTop) {
    const pinned = pool.filter((entry) => entry.meta.pinned)
    if (pinned.length > 0) {
      groups.push({
        id: 'pinned',
        name: 'Pinned',
        status: 'any',
        isPinnedSection: true,
        isFallback: false,
        items: pinned.map((entry) => entry.item),
      })
      pool = pool.filter((entry) => !entry.meta.pinned)
    }
  }

  const buckets = new Map<string, { item: T; meta: PullOverviewItemMeta }[]>()
  for (const section of normalized.sections) {
    if (section.enabled) buckets.set(section.id, [])
  }
  const fallback: { item: T; meta: PullOverviewItemMeta }[] = []

  for (const entry of pool) {
    const match = normalized.sections.find((section) =>
      matchesPullOverviewSection(section, entry.meta),
    )
    if (match) {
      buckets.get(match.id)?.push(entry)
    } else {
      fallback.push(entry)
    }
  }

  for (const section of normalized.sections) {
    if (!section.enabled) continue
    const entries = buckets.get(section.id) ?? []
    if (entries.length === 0) continue
    groups.push({
      id: section.id,
      name: section.name,
      status: section.status,
      isPinnedSection: false,
      isFallback: false,
      items: sortPinnedFirst(entries, !normalized.pinAllOnTop),
    })
  }

  if (fallback.length > 0) {
    const insertIndex = groups.findIndex(
      (group) => group.status === 'merged' || group.status === 'closed',
    )
    const fallbackGroup: PullOverviewSectionGroup<T> = {
      id: 'other',
      name: 'Other',
      status: 'any',
      isPinnedSection: false,
      isFallback: true,
      items: sortPinnedFirst(fallback, !normalized.pinAllOnTop),
    }
    if (insertIndex >= 0) groups.splice(insertIndex, 0, fallbackGroup)
    else groups.push(fallbackGroup)
  }

  return groups
}
