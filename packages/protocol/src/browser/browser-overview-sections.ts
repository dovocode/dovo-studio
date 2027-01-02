import { Schema } from 'effect'
import { isPrivateBrowserProfile } from '../runtime/previews/browser-profiles.js'
import type { BrowserTabCategory } from '../runtime/previews/browser-tab-lifecycle.js'
import { mutableArray, mutableStruct } from '../shared/schema.js'
import {
  cloneSectionFilter,
  extractUrlHostname,
  makeSectionFilterSchema,
  matchesSectionFilter,
  normalizeSectionFilter,
  sameSectionFilter,
  sectionFilterBooleanOperators,
  sectionFilterTextOperators,
  type SectionFilter,
  type SectionFilterFieldDef,
} from '../shared/section-filters.js'

export const browserSectionItemKinds = ['local', 'remote', 'thread', 'private'] as const
export type BrowserSectionItemKind = (typeof browserSectionItemKinds)[number]

export const browserSectionItemKindLabels: Record<BrowserSectionItemKind, string> = {
  local: 'Local',
  remote: 'Remote',
  thread: 'Thread tabs',
  private: 'Private',
}

export const browserSectionStatusFilters = ['active', 'snoozed', 'settled', 'all'] as const
export type BrowserSectionStatusFilter = (typeof browserSectionStatusFilters)[number]

export const browserSectionStatusFilterLabels: Record<BrowserSectionStatusFilter, string> = {
  active: 'Active',
  snoozed: 'Snoozed',
  settled: 'Settled',
  all: 'All statuses',
}

export const browserSectionFilterFields = [
  'domain',
  'url',
  'title',
  'profile',
  'group',
  'computer',
  'project',
  'has-thread',
  'has-group',
] as const
export type BrowserSectionFilterField = (typeof browserSectionFilterFields)[number]

export const browserSectionFilterFieldDefs: readonly SectionFilterFieldDef<BrowserSectionFilterField>[] =
  [
    {
      field: 'domain',
      label: 'Domain',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. *.github.com',
    },
    {
      field: 'url',
      label: 'URL',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. */pull/*',
    },
    {
      field: 'title',
      label: 'Title',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. Dashboard',
    },
    {
      field: 'profile',
      label: 'Profile',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. Work',
    },
    {
      field: 'group',
      label: 'Tab group',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. Docs',
    },
    {
      field: 'computer',
      label: 'Computer',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. MacBook',
    },
    {
      field: 'project',
      label: 'Project',
      kind: 'text',
      operators: sectionFilterTextOperators,
      placeholder: 'e.g. dovo-studio',
    },
    {
      field: 'has-thread',
      label: 'Linked to thread',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
    {
      field: 'has-group',
      label: 'In tab group',
      kind: 'boolean',
      operators: sectionFilterBooleanOperators,
    },
  ]

export const browserSectionFilterSchema = makeSectionFilterSchema(browserSectionFilterFields)
export type BrowserSectionFilter = SectionFilter<BrowserSectionFilterField>

export const browserOverviewSectionSchema = mutableStruct({
  id: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  name: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  kinds: mutableArray(Schema.Literals(browserSectionItemKinds)).pipe(
    Schema.check(
      Schema.makeFilter((kinds) => kinds.length > 0 && new Set(kinds).size === kinds.length, {
        message: 'Each browser section must include at least one unique tab type',
      }),
    ),
  ),
  status: Schema.Literals(browserSectionStatusFilters),
  enabled: Schema.Boolean,
  filter: Schema.optional(browserSectionFilterSchema),
})
export type BrowserOverviewSection = Schema.Schema.Type<typeof browserOverviewSectionSchema>

export const browserOverviewSectionsSchema = mutableStruct({
  pinAllOnTop: Schema.Boolean,
  sections: mutableArray(browserOverviewSectionSchema).pipe(
    Schema.check(
      Schema.makeFilter(
        (sections) =>
          sections.length > 0 &&
          new Set(sections.map((section) => section.id)).size === sections.length,
        { message: 'Browser overview sections must have unique IDs and at least one entry' },
      ),
    ),
  ),
})
export type BrowserOverviewSectionsConfig = Schema.Schema.Type<typeof browserOverviewSectionsSchema>

/** Default Browser Overview layout: separate Local, Remote, Thread-linked, and Private tabs, plus Snoozed and Settled. */
export const defaultBrowserOverviewSections: BrowserOverviewSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'local',
      name: 'Local',
      kinds: ['local'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'remote',
      name: 'Remote',
      kinds: ['remote'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'thread',
      name: 'Thread tabs',
      kinds: ['thread'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'private',
      name: 'Private',
      kinds: ['private'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'snoozed',
      name: 'Snoozed',
      kinds: ['local', 'remote', 'thread', 'private'],
      status: 'snoozed',
      enabled: true,
    },
    {
      id: 'settled',
      name: 'Settled',
      kinds: ['local', 'remote', 'thread', 'private'],
      status: 'settled',
      enabled: true,
    },
  ],
}

/** Classic status-based Browser Overview preset grouping all active tabs together above Snoozed and Settled. */
export const statusBrowserOverviewSections: BrowserOverviewSectionsConfig = {
  pinAllOnTop: true,
  sections: [
    {
      id: 'active',
      name: 'Tabs',
      kinds: ['local', 'remote', 'thread', 'private'],
      status: 'active',
      enabled: true,
    },
    {
      id: 'snoozed',
      name: 'Snoozed',
      kinds: ['local', 'remote', 'thread', 'private'],
      status: 'snoozed',
      enabled: true,
    },
    {
      id: 'settled',
      name: 'Settled',
      kinds: ['local', 'remote', 'thread', 'private'],
      status: 'settled',
      enabled: true,
    },
  ],
}

export function browserOverviewItemKind(tab: {
  kind: 'web' | 'local' | 'remote'
  profileId: string
  thread?: unknown
}): BrowserSectionItemKind {
  if (isPrivateBrowserProfile(tab.profileId)) return 'private'
  if (tab.thread) return 'thread'
  if (tab.kind === 'remote') return 'remote'
  return 'local'
}

export function cloneBrowserOverviewSections(
  config: BrowserOverviewSectionsConfig = defaultBrowserOverviewSections,
): BrowserOverviewSectionsConfig {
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

export function normalizeBrowserOverviewSections(
  config?: BrowserOverviewSectionsConfig,
): BrowserOverviewSectionsConfig {
  if (!config || !Array.isArray(config.sections) || config.sections.length === 0) {
    return cloneBrowserOverviewSections(defaultBrowserOverviewSections)
  }
  const seen = new Set<string>()
  const sections: BrowserOverviewSection[] = []
  for (const section of config.sections) {
    const id = section.id.trim()
    const name = section.name.trim()
    const kinds = [...new Set(section.kinds)].filter((kind): kind is BrowserSectionItemKind =>
      browserSectionItemKinds.includes(kind),
    )
    if (!id || !name || seen.has(id) || kinds.length === 0) continue
    seen.add(id)
    const filter = normalizeSectionFilter(section.filter, browserSectionFilterFieldDefs)
    sections.push({
      id,
      name,
      kinds,
      status: browserSectionStatusFilters.includes(section.status) ? section.status : 'active',
      enabled: Boolean(section.enabled),
      ...(filter ? { filter } : {}),
    })
  }
  if (sections.length === 0) {
    return cloneBrowserOverviewSections(defaultBrowserOverviewSections)
  }
  return {
    pinAllOnTop: Boolean(config.pinAllOnTop),
    sections,
  }
}

export function sameBrowserOverviewSections(
  left: BrowserOverviewSectionsConfig,
  right: BrowserOverviewSectionsConfig,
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

export function moveBrowserOverviewSection(
  config: BrowserOverviewSectionsConfig,
  id: string,
  direction: -1 | 1,
): BrowserOverviewSectionsConfig {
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

export function updateBrowserOverviewSection(
  config: BrowserOverviewSectionsConfig,
  id: string,
  patch: Partial<Omit<BrowserOverviewSection, 'id'>>,
): BrowserOverviewSectionsConfig {
  const sections = config.sections.map((section) => {
    if (section.id !== id) return section
    const nextName = patch.name !== undefined ? patch.name.trim() : section.name
    const nextKinds =
      patch.kinds !== undefined
        ? [...new Set(patch.kinds)].filter((kind) => browserSectionItemKinds.includes(kind))
        : section.kinds
    if (!nextName || nextKinds.length === 0) return section
    const nextFilter =
      'filter' in patch
        ? normalizeSectionFilter(patch.filter, browserSectionFilterFieldDefs)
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

function createUniqueBrowserSectionId(
  sections: readonly BrowserOverviewSection[],
  name: string,
): string {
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

export function addBrowserOverviewSection(
  config: BrowserOverviewSectionsConfig,
  input: {
    name: string
    kinds: readonly BrowserSectionItemKind[]
    status: BrowserSectionStatusFilter
    filter?: BrowserSectionFilter
  },
): BrowserOverviewSectionsConfig {
  const name = input.name.trim()
  const kinds = [...new Set(input.kinds)].filter((kind) => browserSectionItemKinds.includes(kind))
  if (!name || kinds.length === 0) return config
  const filter = normalizeSectionFilter(input.filter, browserSectionFilterFieldDefs)
  const section: BrowserOverviewSection = {
    id: createUniqueBrowserSectionId(config.sections, name),
    name,
    kinds,
    status: browserSectionStatusFilters.includes(input.status) ? input.status : 'active',
    enabled: true,
    ...(filter ? { filter } : {}),
  }
  const sections = [...config.sections]
  const snoozedIndex = sections.findIndex(
    (entry) => entry.status === 'snoozed' || entry.status === 'settled',
  )
  if (snoozedIndex >= 0 && section.status !== 'snoozed' && section.status !== 'settled') {
    sections.splice(snoozedIndex, 0, section)
  } else {
    sections.push(section)
  }
  return { ...config, sections }
}

export function removeBrowserOverviewSection(
  config: BrowserOverviewSectionsConfig,
  id: string,
): BrowserOverviewSectionsConfig {
  if (config.sections.length <= 1) return config
  const sections = config.sections.filter((section) => section.id !== id)
  if (sections.length === config.sections.length || sections.length === 0) return config
  return { ...config, sections }
}

export function applyBrowserOverviewPreset(
  current: BrowserOverviewSectionsConfig,
  preset: 'by-type' | 'by-status',
): BrowserOverviewSectionsConfig {
  const template =
    preset === 'by-status' ? statusBrowserOverviewSections : defaultBrowserOverviewSections
  return {
    ...cloneBrowserOverviewSections(template),
    pinAllOnTop: current.pinAllOnTop,
  }
}

export type BrowserOverviewItemMeta = {
  kind: BrowserSectionItemKind
  status: BrowserTabCategory
  pinned: boolean
  domain?: string
  url?: string
  title?: string
  profile?: string
  group?: string
  computer?: string
  project?: string
  hasThread?: boolean
  hasGroup?: boolean
}

export type BrowserOverviewSectionGroup<T> = {
  id: string
  name: string
  status: BrowserSectionStatusFilter
  isPinnedSection: boolean
  isFallback: boolean
  items: T[]
}

function matchesBrowserOverviewSectionFilter(
  filter: BrowserSectionFilter | undefined,
  meta: BrowserOverviewItemMeta,
): boolean {
  if (!filter || filter.rules.length === 0) return true
  const domain = meta.domain ?? extractUrlHostname(meta.url)
  return matchesSectionFilter(filter, {
    domain,
    url: meta.url,
    title: meta.title,
    profile: meta.profile,
    group: meta.group,
    computer: meta.computer,
    project: meta.project,
    'has-thread': meta.hasThread ?? meta.kind === 'thread',
    'has-group': meta.hasGroup ?? Boolean(meta.group?.trim()),
  })
}

function matchesBrowserOverviewSection(
  section: BrowserOverviewSection,
  meta: BrowserOverviewItemMeta,
): boolean {
  if (!section.enabled) return false
  if (!section.kinds.includes(meta.kind)) return false
  if (section.status !== 'all' && section.status !== meta.status) return false
  return matchesBrowserOverviewSectionFilter(section.filter, meta)
}

function sortPinnedFirst<T>(
  entries: readonly { item: T; meta: BrowserOverviewItemMeta }[],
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
 * Partition browser overview tabs into user-configured sections.
 * - When `pinAllOnTop` is enabled, pinned tabs appear first in a dedicated Pinned section.
 * - When `pinAllOnTop` is disabled, pinned tabs stay in their matching section sorted ahead of unpinned tabs.
 * - Each remaining tab joins the first matching enabled section.
 * - Unmatched tabs fall into an automatic Other section so tabs never disappear.
 */
export function groupBrowserOverviewItems<T>(
  items: readonly T[],
  config: BrowserOverviewSectionsConfig | undefined,
  describe: (item: T) => BrowserOverviewItemMeta,
): BrowserOverviewSectionGroup<T>[] {
  const normalized = normalizeBrowserOverviewSections(config)
  const annotated = items.map((item) => ({ item, meta: describe(item) }))
  const groups: BrowserOverviewSectionGroup<T>[] = []
  let pool = annotated

  if (normalized.pinAllOnTop) {
    const pinned = pool.filter((entry) => entry.meta.pinned)
    if (pinned.length > 0) {
      groups.push({
        id: 'pinned',
        name: 'Pinned',
        status: 'active',
        isPinnedSection: true,
        isFallback: false,
        items: pinned.map((entry) => entry.item),
      })
      pool = pool.filter((entry) => !entry.meta.pinned)
    }
  }

  const buckets = new Map<string, { item: T; meta: BrowserOverviewItemMeta }[]>()
  for (const section of normalized.sections) {
    if (section.enabled) buckets.set(section.id, [])
  }
  const fallback: { item: T; meta: BrowserOverviewItemMeta }[] = []

  for (const entry of pool) {
    const match = normalized.sections.find((section) =>
      matchesBrowserOverviewSection(section, entry.meta),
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
      (group) => group.status === 'snoozed' || group.status === 'settled',
    )
    const fallbackGroup: BrowserOverviewSectionGroup<T> = {
      id: 'other',
      name: 'Other',
      status: 'all',
      isPinnedSection: false,
      isFallback: true,
      items: sortPinnedFirst(fallback, !normalized.pinAllOnTop),
    }
    if (insertIndex >= 0) groups.splice(insertIndex, 0, fallbackGroup)
    else groups.push(fallbackGroup)
  }

  return groups
}
