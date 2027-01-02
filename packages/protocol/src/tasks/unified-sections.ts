import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'
import {
  defaultThreadSectionOrder,
  orderThreadSections,
  type ThreadSection,
} from './thread-sections.js'

export const unifiedSectionItemKinds = ['captain', 'thread', 'browser', 'terminal'] as const
export type UnifiedSectionItemKind = (typeof unifiedSectionItemKinds)[number]

export const unifiedSectionItemKindLabels: Record<UnifiedSectionItemKind, string> = {
  captain: 'Captains',
  thread: 'Threads',
  browser: 'Browser',
  terminal: 'Terminals',
}

export const unifiedSectionStatusFilters = ['all', 'needs-input', 'working', 'active'] as const
export type UnifiedSectionStatusFilter = (typeof unifiedSectionStatusFilters)[number]

export const unifiedSectionStatusFilterLabels: Record<UnifiedSectionStatusFilter, string> = {
  all: 'Any active',
  'needs-input': 'Needs you',
  working: 'Working',
  active: 'Open',
}

export type UnifiedWorkspaceItemStatus =
  | 'needs-input'
  | 'active'
  | 'working'
  | 'snoozed'
  | 'settled'

export const unifiedWorkspaceSectionSchema = mutableStruct({
  id: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  kinds: mutableArray(Schema.Literals(unifiedSectionItemKinds)).pipe(
    Schema.check(
      Schema.makeFilter((kinds) => kinds.length > 0 && new Set(kinds).size === kinds.length, {
        message: 'Each section must include at least one unique item type',
      }),
    ),
  ),
  status: Schema.Literals(unifiedSectionStatusFilters),
  enabled: Schema.Boolean,
  collapsedByDefault: Schema.optional(Schema.Boolean),
})
export type UnifiedWorkspaceSection = Schema.Schema.Type<typeof unifiedWorkspaceSectionSchema>

export const unifiedWorkspaceSectionsSchema = mutableStruct({
  pinAllOnTop: Schema.Boolean,
  sections: mutableArray(unifiedWorkspaceSectionSchema).pipe(
    Schema.check(
      Schema.makeFilter(
        (sections) =>
          sections.length > 0 &&
          new Set(sections.map((section) => section.id)).size === sections.length,
        { message: 'Unified sections must have unique IDs and at least one entry' },
      ),
    ),
  ),
})
export type UnifiedWorkspaceSectionsConfig = Schema.Schema.Type<
  typeof unifiedWorkspaceSectionsSchema
>

/** Default Unified sidebar layout: keep attention items first, then separate each item type. */
export const defaultUnifiedWorkspaceSections: UnifiedWorkspaceSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'needs-input',
      name: 'Needs you',
      kinds: ['captain', 'thread', 'browser', 'terminal'],
      status: 'needs-input',
      enabled: true,
    },
    {
      id: 'captains',
      name: 'Captains',
      kinds: ['captain'],
      status: 'all',
      enabled: true,
    },
    {
      id: 'threads',
      name: 'Threads',
      kinds: ['thread'],
      status: 'all',
      enabled: true,
    },
    {
      id: 'browser',
      name: 'Browser',
      kinds: ['browser'],
      status: 'all',
      enabled: true,
    },
    {
      id: 'terminals',
      name: 'Terminals',
      kinds: ['terminal'],
      status: 'all',
      enabled: true,
    },
  ],
}

/** Classic status-based Unified preset for users who prefer grouping all active kinds by status. */
export const statusUnifiedWorkspaceSections: UnifiedWorkspaceSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'needs-input',
      name: 'Needs you',
      kinds: ['captain', 'thread', 'browser', 'terminal'],
      status: 'needs-input',
      enabled: true,
    },
    {
      id: 'active',
      name: 'Open',
      kinds: ['captain', 'thread', 'browser', 'terminal'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'working',
      name: 'Working',
      kinds: ['captain', 'thread', 'browser', 'terminal'],
      status: 'working',
      enabled: true,
      collapsedByDefault: true,
    },
  ],
}

export function cloneUnifiedWorkspaceSections(
  config: UnifiedWorkspaceSectionsConfig = defaultUnifiedWorkspaceSections,
): UnifiedWorkspaceSectionsConfig {
  return {
    pinAllOnTop: config.pinAllOnTop,
    sections: config.sections.map((section) => ({
      ...section,
      kinds: [...section.kinds],
    })),
  }
}

export function normalizeUnifiedWorkspaceSections(
  config?: UnifiedWorkspaceSectionsConfig,
): UnifiedWorkspaceSectionsConfig {
  if (!config || !Array.isArray(config.sections) || config.sections.length === 0) {
    return cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
  }
  const seen = new Set<string>()
  const sections: UnifiedWorkspaceSection[] = []
  for (const section of config.sections) {
    const id = section.id.trim()
    const name = section.name.trim()
    const kinds = [...new Set(section.kinds)].filter((kind): kind is UnifiedSectionItemKind =>
      unifiedSectionItemKinds.includes(kind),
    )
    if (!id || !name || seen.has(id) || kinds.length === 0) continue
    seen.add(id)
    sections.push({
      id,
      name,
      kinds,
      status: unifiedSectionStatusFilters.includes(section.status) ? section.status : 'all',
      enabled: Boolean(section.enabled),
      ...(section.collapsedByDefault ? { collapsedByDefault: true } : {}),
    })
  }
  if (sections.length === 0) {
    return cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections)
  }
  return {
    pinAllOnTop: Boolean(config.pinAllOnTop),
    sections,
  }
}

export function sameUnifiedWorkspaceSections(
  left: UnifiedWorkspaceSectionsConfig,
  right: UnifiedWorkspaceSectionsConfig,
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
      Boolean(section.collapsedByDefault) === Boolean(other.collapsedByDefault) &&
      section.kinds.length === other.kinds.length &&
      section.kinds.every((kind, kindIndex) => kind === other.kinds[kindIndex])
    )
  })
}

export function moveUnifiedWorkspaceSection(
  config: UnifiedWorkspaceSectionsConfig,
  id: string,
  direction: -1 | 1,
): UnifiedWorkspaceSectionsConfig {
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

export function updateUnifiedWorkspaceSection(
  config: UnifiedWorkspaceSectionsConfig,
  id: string,
  patch: Partial<Omit<UnifiedWorkspaceSection, 'id'>>,
): UnifiedWorkspaceSectionsConfig {
  const sections = config.sections.map((section) => {
    if (section.id !== id) return section
    const nextName = patch.name !== undefined ? patch.name.trim() : section.name
    const nextKinds =
      patch.kinds !== undefined
        ? [...new Set(patch.kinds)].filter((kind) => unifiedSectionItemKinds.includes(kind))
        : section.kinds
    if (!nextName || nextKinds.length === 0) return section
    const nextCollapsed =
      patch.collapsedByDefault !== undefined ? patch.collapsedByDefault : section.collapsedByDefault
    return {
      id: section.id,
      name: nextName,
      kinds: nextKinds,
      status: patch.status ?? section.status,
      enabled: patch.enabled ?? section.enabled,
      ...(nextCollapsed ? { collapsedByDefault: true } : {}),
    }
  })
  return { ...config, sections }
}

function createUniqueSectionId(name: string, existing: readonly UnifiedWorkspaceSection[]): string {
  const reserved = new Set([
    'pinned',
    'later',
    'snoozed',
    'settled',
    'other',
    ...existing.map((section) => section.id),
  ])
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

export function addUnifiedWorkspaceSection(
  config: UnifiedWorkspaceSectionsConfig,
  draft: {
    id?: string
    name: string
    kinds: readonly UnifiedSectionItemKind[]
    status?: UnifiedSectionStatusFilter
    enabled?: boolean
    collapsedByDefault?: boolean
  },
): UnifiedWorkspaceSectionsConfig {
  const name = draft.name.trim()
  const kinds = [...new Set(draft.kinds)].filter((kind) => unifiedSectionItemKinds.includes(kind))
  if (!name || kinds.length === 0) return config
  const existingIds = new Set(config.sections.map((section) => section.id))
  const requestedId = draft.id?.trim()
  const id =
    requestedId &&
    !existingIds.has(requestedId) &&
    !['pinned', 'later', 'snoozed', 'settled', 'other'].includes(requestedId)
      ? requestedId
      : createUniqueSectionId(name, config.sections)
  const created: UnifiedWorkspaceSection = {
    id,
    name,
    kinds,
    status: draft.status ?? 'all',
    enabled: draft.enabled ?? true,
    ...(draft.collapsedByDefault ? { collapsedByDefault: true } : {}),
  }
  return {
    ...config,
    sections: [...config.sections, created],
  }
}

export function removeUnifiedWorkspaceSection(
  config: UnifiedWorkspaceSectionsConfig,
  id: string,
): UnifiedWorkspaceSectionsConfig {
  if (config.sections.length <= 1) return config
  const sections = config.sections.filter((section) => section.id !== id)
  return sections.length === config.sections.length ? config : { ...config, sections }
}

export function applyUnifiedWorkspacePreset(
  config: UnifiedWorkspaceSectionsConfig,
  preset: 'by-type' | 'by-status',
): UnifiedWorkspaceSectionsConfig {
  const source =
    preset === 'by-status' ? statusUnifiedWorkspaceSections : defaultUnifiedWorkspaceSections
  return {
    pinAllOnTop: config.pinAllOnTop,
    sections: cloneUnifiedWorkspaceSections(source).sections,
  }
}

export type UnifiedSectionGroupItem = {
  kind: UnifiedSectionItemKind
  pinned: boolean
  status: UnifiedWorkspaceItemStatus
}

export type UnifiedGroupedMainSection<T> = {
  id: string
  name: string
  status: UnifiedSectionStatusFilter
  collapsedByDefault: boolean
  items: T[]
}

export type UnifiedGroupedLaterSection<T> = {
  id: 'snoozed' | 'settled'
  name: string
  items: T[]
}

const laterSectionMeta = [
  { id: 'snoozed', name: 'Snoozed' },
  { id: 'settled', name: 'Settled' },
] as const

function matchesSectionStatus(
  item: UnifiedSectionGroupItem,
  sectionStatus: UnifiedSectionStatusFilter,
  groupWorking: boolean,
): boolean {
  const effectiveStatus: UnifiedWorkspaceItemStatus =
    item.status === 'working' && !groupWorking ? 'active' : item.status
  if (effectiveStatus === 'snoozed' || effectiveStatus === 'settled') {
    // Pinned items never move into Later; when pinAllOnTop is off they belong in their kind section.
    return item.pinned && (sectionStatus === 'all' || sectionStatus === 'active')
  }
  if (sectionStatus === 'all') return true
  return effectiveStatus === sectionStatus
}

/**
 * Group Unified workspace items into ordered main sections and Later (Snoozed & Settled).
 * - Empty sections stay hidden.
 * - First matching enabled section claims each active item.
 * - When `pinAllOnTop` is true, all pinned items collect in a top `Pinned` section.
 * - When `pinAllOnTop` is false, pinned items stay in their matching section and sort first within it.
 * - Any active or pinned item matching no enabled section falls into `Other` so items never disappear.
 */
export function groupUnifiedWorkspaceItems<T extends UnifiedSectionGroupItem>(
  items: readonly T[],
  rawConfig?: UnifiedWorkspaceSectionsConfig,
  options: {
    groupWorking?: boolean
    laterOrder?: readonly ThreadSection[]
  } = {},
): {
  main: UnifiedGroupedMainSection<T>[]
  later: UnifiedGroupedLaterSection<T>[]
} {
  const config = normalizeUnifiedWorkspaceSections(rawConfig)
  const groupWorking = options.groupWorking ?? true
  const laterOrder = options.laterOrder ?? defaultThreadSectionOrder
  const enabledSections = config.sections.filter((section) => section.enabled)

  const pinnedItems: T[] = []
  const buckets = new Map<string, T[]>(enabledSections.map((section) => [section.id, []]))
  const otherItems: T[] = []
  const snoozedItems: T[] = []
  const settledItems: T[] = []

  for (const item of items) {
    if (!item.pinned && item.status === 'snoozed') {
      snoozedItems.push(item)
      continue
    }
    if (!item.pinned && item.status === 'settled') {
      settledItems.push(item)
      continue
    }
    if (config.pinAllOnTop && item.pinned) {
      pinnedItems.push(item)
      continue
    }
    const target = enabledSections.find(
      (section) =>
        section.kinds.includes(item.kind) &&
        matchesSectionStatus(item, section.status, groupWorking),
    )
    if (target) {
      buckets.get(target.id)!.push(item)
    } else {
      otherItems.push(item)
    }
  }

  // Keep pinned items stably sorted at the top of each section when pinAllOnTop is off.
  const orderPinnedFirst = (list: T[]) => {
    if (config.pinAllOnTop || !list.some((item) => item.pinned)) return list
    return [...list.filter((item) => item.pinned), ...list.filter((item) => !item.pinned)]
  }

  const main: UnifiedGroupedMainSection<T>[] = []
  if (config.pinAllOnTop && pinnedItems.length > 0) {
    main.push({
      id: 'pinned',
      name: 'Pinned',
      status: 'all',
      collapsedByDefault: false,
      items: pinnedItems,
    })
  }
  for (const section of enabledSections) {
    const members = buckets.get(section.id) ?? []
    if (members.length === 0) continue
    main.push({
      id: section.id,
      name: section.name,
      status: section.status,
      collapsedByDefault: Boolean(section.collapsedByDefault),
      items: orderPinnedFirst(members),
    })
  }
  if (otherItems.length > 0) {
    main.push({
      id: 'other',
      name: 'Other',
      status: 'all',
      collapsedByDefault: false,
      items: orderPinnedFirst(otherItems),
    })
  }

  const laterById: Record<'snoozed' | 'settled', T[]> = {
    snoozed: snoozedItems,
    settled: settledItems,
  }
  const later = orderThreadSections(laterSectionMeta, (section) => section.id, laterOrder)
    .map((section) => ({
      id: section.id,
      name: section.name,
      items: laterById[section.id],
    }))
    .filter((section) => section.items.length > 0)

  return { main, later }
}
