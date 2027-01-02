import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'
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
} from '../shared/section-filters.js'
import { defaultThreadSectionOrder, type ThreadSection } from './thread-sections.js'

export const threadSectionItemKinds = ['captain', 'thread'] as const
export type ThreadSectionItemKind = (typeof threadSectionItemKinds)[number]

export const threadSectionItemKindLabels: Record<ThreadSectionItemKind, string> = {
  captain: 'Directors',
  thread: 'Threads',
}

export const threadSectionStatusFilters = [
  'all',
  'needs-input',
  'active',
  'working',
  'waiting',
  'snoozed',
  'settled',
] as const
export type ThreadSectionStatusFilter = (typeof threadSectionStatusFilters)[number]

export const threadSectionStatusFilterLabels: Record<ThreadSectionStatusFilter, string> = {
  all: 'Any active',
  'needs-input': 'Needs input',
  active: 'Open',
  working: 'Working',
  waiting: 'Waiting',
  snoozed: 'Snoozed',
  settled: 'Settled',
}

export type ThreadOverviewItemStatus =
  | 'needs-input'
  | 'active'
  | 'working'
  | 'waiting'
  | 'snoozed'
  | 'settled'

export const threadSectionRoleValues = ['standalone', 'director', 'managed', 'crew'] as const
export type ThreadSectionRoleValue = (typeof threadSectionRoleValues)[number]

export const threadSectionFilterFields = [
  'project',
  'computer',
  'branch',
  'provider',
  'model',
  'title',
  'role',
  'has-pr',
  'unread',
  'failed',
  'offline',
] as const
export type ThreadSectionFilterField = (typeof threadSectionFilterFields)[number]

export const threadSectionFilterFieldDefs: readonly SectionFilterFieldDef<ThreadSectionFilterField>[] =
  [
    {
      field: 'project',
      label: 'Project',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. dovo-studio',
    },
    {
      field: 'computer',
      label: 'Computer',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. MacBook',
    },
    {
      field: 'branch',
      label: 'Branch',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. feat/*',
    },
    {
      field: 'provider',
      label: 'Provider',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. claude, codex',
    },
    {
      field: 'model',
      label: 'Model',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. opus, gpt-*',
    },
    {
      field: 'title',
      label: 'Title',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. release',
    },
    {
      field: 'role',
      label: 'Role',
      kind: 'enum',
      operators: sectionFilterEnumOperators,
      options: [
        { value: 'standalone', label: 'Standalone' },
        { value: 'director', label: 'Director' },
        { value: 'managed', label: 'Managed' },
        { value: 'crew', label: 'Crew' },
      ],
    },
    {
      field: 'has-pr',
      label: 'Has pull request',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
    {
      field: 'unread',
      label: 'Unread',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
    {
      field: 'failed',
      label: 'Failed',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
    {
      field: 'offline',
      label: 'Offline',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
  ]

export const threadSectionFilterSchema = makeSectionFilterSchema(threadSectionFilterFields)
export type ThreadSectionFilter = SectionFilter<ThreadSectionFilterField>

export function threadOverviewItemRole(task: {
  captain?: { enabled?: boolean } | null
  bot?: unknown
  directorClaim?: unknown
  delegation?: { parentTaskId?: string | null } | null
  sideThread?: { parentTaskId?: string | null } | null
  spawnParent?: { threadId?: string | null } | null
}): ThreadSectionRoleValue {
  if (task.captain?.enabled && !task.bot) return 'director'
  if (task.directorClaim) return 'managed'
  if (task.delegation?.parentTaskId || task.sideThread?.parentTaskId || task.spawnParent?.threadId)
    return 'crew'
  return 'standalone'
}

export const threadOverviewSectionSchema = mutableStruct({
  id: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  kinds: mutableArray(Schema.Literals(threadSectionItemKinds)).pipe(
    Schema.check(
      Schema.makeFilter((kinds) => kinds.length > 0 && new Set(kinds).size === kinds.length, {
        message: 'Each section must include at least one unique item type',
      }),
    ),
  ),
  status: Schema.Literals(threadSectionStatusFilters),
  enabled: Schema.Boolean,
  filter: Schema.optional(threadSectionFilterSchema),
})
export type ThreadOverviewSection = Schema.Schema.Type<typeof threadOverviewSectionSchema>

export const threadOverviewSectionsSchema = mutableStruct({
  pinAllOnTop: Schema.Boolean,
  sections: mutableArray(threadOverviewSectionSchema).pipe(
    Schema.check(
      Schema.makeFilter(
        (sections) =>
          sections.length > 0 &&
          new Set(sections.map((section) => section.id)).size === sections.length,
        { message: 'Thread overview sections must have unique IDs and at least one entry' },
      ),
    ),
  ),
})
export type ThreadOverviewSectionsConfig = Schema.Schema.Type<typeof threadOverviewSectionsSchema>

/** Show attention first, then Directors, Open threads and lifecycle sections. */
export const defaultThreadOverviewSections: ThreadOverviewSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'needs-input',
      name: 'Needs input',
      kinds: ['captain', 'thread'],
      status: 'needs-input',
      enabled: true,
    },
    {
      id: 'captains',
      name: 'Directors',
      kinds: ['captain'],
      status: 'all',
      enabled: true,
    },
    {
      id: 'active',
      name: 'Open',
      kinds: ['thread'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'working',
      name: 'Working',
      kinds: ['captain', 'thread'],
      status: 'working',
      enabled: true,
    },
    {
      id: 'waiting',
      name: 'Waiting',
      kinds: ['captain', 'thread'],
      status: 'waiting',
      enabled: true,
    },
    {
      id: 'snoozed',
      name: 'Snoozed',
      kinds: ['captain', 'thread'],
      status: 'snoozed',
      enabled: true,
    },
    {
      id: 'settled',
      name: 'Settled',
      kinds: ['captain', 'thread'],
      status: 'settled',
      enabled: true,
    },
  ],
}

/** Group Directors and regular threads together by status. */
export const statusThreadOverviewSections: ThreadOverviewSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'needs-input',
      name: 'Needs input',
      kinds: ['captain', 'thread'],
      status: 'needs-input',
      enabled: true,
    },
    {
      id: 'active',
      name: 'Open',
      kinds: ['captain', 'thread'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'working',
      name: 'Working',
      kinds: ['captain', 'thread'],
      status: 'working',
      enabled: true,
    },
    {
      id: 'waiting',
      name: 'Waiting',
      kinds: ['captain', 'thread'],
      status: 'waiting',
      enabled: true,
    },
    {
      id: 'snoozed',
      name: 'Snoozed',
      kinds: ['captain', 'thread'],
      status: 'snoozed',
      enabled: true,
    },
    {
      id: 'settled',
      name: 'Settled',
      kinds: ['captain', 'thread'],
      status: 'settled',
      enabled: true,
    },
  ],
}

const legacyMovableSectionIds = ['active', 'working', 'waiting', 'snoozed', 'settled'] as const
type LegacyMovableSectionId = (typeof legacyMovableSectionIds)[number]

const isLegacyMovableSectionId = (id: string): id is LegacyMovableSectionId =>
  (legacyMovableSectionIds as readonly string[]).includes(id)

export function cloneThreadOverviewSections(
  config: ThreadOverviewSectionsConfig = defaultThreadOverviewSections,
): ThreadOverviewSectionsConfig {
  return {
    pinAllOnTop: config.pinAllOnTop,
    sections: config.sections.map((section) => {
      const filter = cloneSectionFilter(section.filter)
      return {
        id: section.id,
        name: section.name,
        kinds: [...section.kinds],
        status: section.status,
        enabled: section.enabled,
        ...(filter ? { filter } : {}),
      }
    }),
  }
}

export function normalizeThreadOverviewSections(
  config?: ThreadOverviewSectionsConfig,
): ThreadOverviewSectionsConfig {
  if (!config || !Array.isArray(config.sections) || config.sections.length === 0) {
    return cloneThreadOverviewSections(defaultThreadOverviewSections)
  }
  const seen = new Set<string>()
  const sections: ThreadOverviewSection[] = []
  for (const section of config.sections) {
    const id = section.id.trim()
    const rawName = section.name.trim()
    const name = id === 'captains' && rawName === 'Captains' ? 'Directors' : rawName
    const kinds = [...new Set(section.kinds)].filter((kind): kind is ThreadSectionItemKind =>
      threadSectionItemKinds.includes(kind),
    )
    if (!id || !name || seen.has(id) || kinds.length === 0) continue
    seen.add(id)
    const filter = normalizeSectionFilter(section.filter, threadSectionFilterFieldDefs)
    sections.push({
      id,
      name,
      kinds,
      status: threadSectionStatusFilters.includes(section.status) ? section.status : 'all',
      enabled: Boolean(section.enabled),
      ...(filter ? { filter } : {}),
    })
  }
  if (sections.length === 0) {
    return cloneThreadOverviewSections(defaultThreadOverviewSections)
  }
  return {
    pinAllOnTop: Boolean(config.pinAllOnTop),
    sections,
  }
}

/** Reorder the legacy movable built-in slots inside a Thread Overview config to match `threadSectionOrder`. */
export function applyLegacyThreadSectionOrder(
  config: ThreadOverviewSectionsConfig,
  legacyOrder?: readonly ThreadSection[],
): ThreadOverviewSectionsConfig {
  const normalized = normalizeThreadOverviewSections(config)
  if (!legacyOrder || legacyOrder.length === 0) return normalized
  const rank = (id: string) => {
    const index = legacyOrder.indexOf(id as ThreadSection)
    return index < 0 ? Number.MAX_SAFE_INTEGER : index
  }
  const movableIndices: number[] = []
  const movableSections: ThreadOverviewSection[] = []
  normalized.sections.forEach((section, index) => {
    if (isLegacyMovableSectionId(section.id)) {
      movableIndices.push(index)
      movableSections.push(section)
    }
  })
  if (movableSections.length < 2) return normalized
  const sortedMovable = [...movableSections].sort((a, b) => rank(a.id) - rank(b.id))
  const sections = [...normalized.sections]
  movableIndices.forEach((slotIndex, orderIndex) => {
    sections[slotIndex] = sortedMovable[orderIndex]!
  })
  return { ...normalized, sections }
}

/** Derive a valid legacy `threadSectionOrder` array from a Thread Overview section config. */
export function deriveLegacyThreadSectionOrder(
  config?: ThreadOverviewSectionsConfig,
): ThreadSection[] {
  const normalized = normalizeThreadOverviewSections(config)
  const seen = new Set<ThreadSection>(['pinned'])
  const order: ThreadSection[] = ['pinned']
  for (const section of normalized.sections) {
    if (isLegacyMovableSectionId(section.id) && !seen.has(section.id)) {
      seen.add(section.id)
      order.push(section.id)
    }
  }
  for (const id of defaultThreadSectionOrder) {
    if (!seen.has(id)) {
      seen.add(id)
      order.push(id)
    }
  }
  return order
}

/** Resolve the active Thread Overview section config, honoring legacy `threadSectionOrder` when no config is stored. */
export function resolveThreadOverviewSections(
  config?: ThreadOverviewSectionsConfig,
  legacyOrder?: readonly ThreadSection[],
): ThreadOverviewSectionsConfig {
  if (config && Array.isArray(config.sections) && config.sections.length > 0) {
    return normalizeThreadOverviewSections(config)
  }
  return applyLegacyThreadSectionOrder(defaultThreadOverviewSections, legacyOrder)
}

export function sameThreadOverviewSections(
  left: ThreadOverviewSectionsConfig,
  right: ThreadOverviewSectionsConfig,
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
      section.kinds.length === other.kinds.length &&
      section.kinds.every((kind, kindIndex) => kind === other.kinds[kindIndex])
    )
  })
}

export function moveThreadOverviewSection(
  config: ThreadOverviewSectionsConfig,
  id: string,
  direction: -1 | 1,
): ThreadOverviewSectionsConfig {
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

export function updateThreadOverviewSection(
  config: ThreadOverviewSectionsConfig,
  id: string,
  patch: Partial<Omit<ThreadOverviewSection, 'id'>>,
): ThreadOverviewSectionsConfig {
  const sections = config.sections.map((section) => {
    if (section.id !== id) return section
    const nextName = patch.name !== undefined ? patch.name.trim() : section.name
    const nextKinds =
      patch.kinds !== undefined
        ? [...new Set(patch.kinds)].filter((kind) => threadSectionItemKinds.includes(kind))
        : section.kinds
    if (!nextName || nextKinds.length === 0) return section
    const nextFilter =
      'filter' in patch
        ? normalizeSectionFilter(patch.filter, threadSectionFilterFieldDefs)
        : cloneSectionFilter(section.filter)
    return {
      id: section.id,
      name: nextName,
      kinds: nextKinds,
      status: patch.status ?? section.status,
      enabled: patch.enabled ?? section.enabled,
      ...(nextFilter ? { filter: nextFilter } : {}),
    }
  })
  return { ...config, sections }
}

function createUniqueThreadSectionId(
  name: string,
  existing: readonly ThreadOverviewSection[],
): string {
  const reserved = new Set(['pinned', 'other', ...existing.map((section) => section.id)])
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom'
  const base = `custom-${slug}`
  if (!reserved.has(base)) return base
  let suffix = 2
  while (reserved.has(`${base}-${suffix}`)) suffix++
  return `${base}-${suffix}`
}

export function addThreadOverviewSection(
  config: ThreadOverviewSectionsConfig,
  draft: {
    id?: string
    name: string
    kinds: readonly ThreadSectionItemKind[]
    status?: ThreadSectionStatusFilter
    enabled?: boolean
    filter?: ThreadSectionFilter
  },
): ThreadOverviewSectionsConfig {
  const name = draft.name.trim()
  const kinds = [...new Set(draft.kinds)].filter((kind) => threadSectionItemKinds.includes(kind))
  if (!name || kinds.length === 0) return config
  const existingIds = new Set(config.sections.map((section) => section.id))
  const requestedId = draft.id?.trim()
  const id =
    requestedId && !existingIds.has(requestedId) && !['pinned', 'other'].includes(requestedId)
      ? requestedId
      : createUniqueThreadSectionId(name, config.sections)
  const filter = normalizeSectionFilter(draft.filter, threadSectionFilterFieldDefs)
  const created: ThreadOverviewSection = {
    id,
    name,
    kinds,
    status: draft.status ?? 'all',
    enabled: draft.enabled ?? true,
    ...(filter ? { filter } : {}),
  }
  return {
    ...config,
    sections: [...config.sections, created],
  }
}

export function removeThreadOverviewSection(
  config: ThreadOverviewSectionsConfig,
  id: string,
): ThreadOverviewSectionsConfig {
  if (config.sections.length <= 1) return config
  const sections = config.sections.filter((section) => section.id !== id)
  return sections.length === config.sections.length ? config : { ...config, sections }
}

export function applyThreadOverviewPreset(
  config: ThreadOverviewSectionsConfig,
  preset: 'by-type' | 'by-status',
): ThreadOverviewSectionsConfig {
  const source =
    preset === 'by-status' ? statusThreadOverviewSections : defaultThreadOverviewSections
  return {
    pinAllOnTop: config.pinAllOnTop,
    sections: cloneThreadOverviewSections(source).sections,
  }
}

export type ThreadOverviewGroupItem = {
  kind: ThreadSectionItemKind
  pinned: boolean
  status: ThreadOverviewItemStatus
  title?: string
  project?: string
  computer?: string
  branch?: string
  provider?: string
  model?: string
  role?: ThreadSectionRoleValue
  hasPr?: boolean
  unread?: boolean
  failed?: boolean
  offline?: boolean
}

function matchesThreadOverviewSectionFilter(
  filter: ThreadSectionFilter | undefined,
  item: ThreadOverviewGroupItem,
): boolean {
  if (!filter || filter.rules.length === 0) return true
  return matchesSectionFilter(filter, {
    project: item.project,
    computer: item.computer,
    branch: item.branch,
    provider: item.provider,
    model: item.model,
    title: item.title,
    role: item.role ?? (item.kind === 'captain' ? 'director' : 'standalone'),
    'has-pr': item.hasPr,
    unread: item.unread,
    failed: item.failed,
    offline: item.offline,
  })
}

export type ThreadOverviewGroupedSection<T> = {
  id: string
  name: string
  status: ThreadSectionStatusFilter
  items: T[]
}

function matchesThreadOverviewSectionStatus(
  item: ThreadOverviewGroupItem,
  sectionStatus: ThreadSectionStatusFilter,
  groupWorking: boolean,
): boolean {
  const effectiveStatus: ThreadOverviewItemStatus =
    item.status === 'working' && !groupWorking ? 'active' : item.status
  if (effectiveStatus === 'snoozed' || effectiveStatus === 'settled') {
    // Pinned items never hide inside Snoozed or Settled; when pinAllOnTop is off they stay visible in their active kind section.
    if (item.pinned) return sectionStatus === 'all' || sectionStatus === 'active'
    return sectionStatus === effectiveStatus
  }
  if (effectiveStatus === 'waiting') {
    return sectionStatus === 'waiting'
  }
  if (sectionStatus === 'all') return true
  return effectiveStatus === sectionStatus
}

/**
 * Group Thread Overview items into ordered custom sections.
 * - Empty sections stay hidden unless explicitly retained via `keepEmptyIds`.
 * - First matching enabled section claims each item.
 * - When `pinAllOnTop` is true, all pinned items collect in a top `Pinned` section.
 * - When `pinAllOnTop` is false, pinned items stay in their matching section and sort first within it.
 * - Unmatched active, waiting, or pinned items fall into `Other` so live work never disappears.
 */
export function groupThreadOverviewItems<T extends ThreadOverviewGroupItem>(
  items: readonly T[],
  rawConfig?: ThreadOverviewSectionsConfig,
  options: {
    groupWorking?: boolean
    keepEmptyIds?: ReadonlySet<string>
  } = {},
): {
  sections: ThreadOverviewGroupedSection<T>[]
  pinAllOnTop: boolean
} {
  const config = normalizeThreadOverviewSections(rawConfig)
  const groupWorking = options.groupWorking ?? true
  const keepEmptyIds = options.keepEmptyIds
  const enabledSections = config.sections.filter((section) => section.enabled)

  const pinnedItems: T[] = []
  const buckets = new Map<string, T[]>(enabledSections.map((section) => [section.id, []]))
  const otherItems: T[] = []

  for (const item of items) {
    if (config.pinAllOnTop && item.pinned) {
      pinnedItems.push(item)
      continue
    }
    const target = enabledSections.find(
      (section) =>
        section.kinds.includes(item.kind) &&
        matchesThreadOverviewSectionStatus(item, section.status, groupWorking) &&
        matchesThreadOverviewSectionFilter(section.filter, item),
    )
    if (target) {
      buckets.get(target.id)!.push(item)
    } else if (item.pinned || (item.status !== 'snoozed' && item.status !== 'settled')) {
      otherItems.push(item)
    }
  }

  const orderPinnedFirst = (list: T[]) => {
    if (config.pinAllOnTop || !list.some((item) => item.pinned)) return list
    return [...list.filter((item) => item.pinned), ...list.filter((item) => !item.pinned)]
  }

  const sections: ThreadOverviewGroupedSection<T>[] = []
  if (config.pinAllOnTop && pinnedItems.length > 0) {
    sections.push({
      id: 'pinned',
      name: 'Pinned',
      status: 'all',
      items: pinnedItems,
    })
  }
  for (const section of enabledSections) {
    const members = buckets.get(section.id) ?? []
    if (members.length === 0 && !keepEmptyIds?.has(section.id)) continue
    sections.push({
      id: section.id,
      name: section.name,
      status: section.status,
      items: orderPinnedFirst(members),
    })
  }
  if (otherItems.length > 0) {
    sections.push({
      id: 'other',
      name: 'Other',
      status: 'all',
      items: orderPinnedFirst(otherItems),
    })
  }

  return { sections, pinAllOnTop: config.pinAllOnTop }
}
