import { Schema } from 'effect'
import {
  browserOverviewSectionsSchema,
  cloneBrowserOverviewSections,
  defaultBrowserOverviewSections,
  normalizeBrowserOverviewSections,
  sameBrowserOverviewSections,
  type BrowserOverviewSectionsConfig,
} from '../../browser/browser-overview-sections.js'
import {
  clonePullOverviewSections,
  defaultPullOverviewSections,
  normalizePullOverviewSections,
  pullOverviewSectionsSchema,
  samePullOverviewSections,
  type PullOverviewSectionsConfig,
} from '../../scm/pulls/pull-overview-sections.js'
import { maxValue, minValue, mutableArray, mutableStruct } from '../../shared/schema.js'
import {
  SECTION_FILTER_MAX_RULES,
  SECTION_FILTER_MAX_VALUE_LENGTH,
  sectionFilterModes,
  sectionFilterOperators,
} from '../../shared/section-filters.js'
import {
  cloneThreadOverviewSections,
  defaultThreadOverviewSections,
  normalizeThreadOverviewSections,
  sameThreadOverviewSections,
  threadOverviewSectionsSchema,
  type ThreadOverviewSectionsConfig,
} from '../../tasks/thread-overview-sections.js'
import {
  cloneUnifiedWorkspaceSections,
  defaultUnifiedWorkspaceSections,
  normalizeUnifiedWorkspaceSections,
  sameUnifiedWorkspaceSections,
  unifiedWorkspaceSectionsSchema,
  type UnifiedWorkspaceSectionsConfig,
} from '../../tasks/unified-sections.js'

export const overviewSectionSurfaces = ['threads', 'unified', 'browser', 'pulls'] as const
export type OverviewSectionSurface = (typeof overviewSectionSurfaces)[number]
export const overviewSectionSurfaceSchema = Schema.Literals(overviewSectionSurfaces)

const revision = {
  updatedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  changeId: maxValue(minValue(Schema.String, 1), 100),
}

export const sharedThreadOverviewSectionsEntrySchema = mutableStruct({
  sections: threadOverviewSectionsSchema,
  ...revision,
})
export type SharedThreadOverviewSectionsEntry = typeof sharedThreadOverviewSectionsEntrySchema.Type

export const sharedUnifiedOverviewSectionsEntrySchema = mutableStruct({
  sections: unifiedWorkspaceSectionsSchema,
  ...revision,
})
export type SharedUnifiedOverviewSectionsEntry =
  typeof sharedUnifiedOverviewSectionsEntrySchema.Type

export const sharedBrowserOverviewSectionsEntrySchema = mutableStruct({
  sections: browserOverviewSectionsSchema,
  ...revision,
})
export type SharedBrowserOverviewSectionsEntry =
  typeof sharedBrowserOverviewSectionsEntrySchema.Type

export const sharedPullOverviewSectionsEntrySchema = mutableStruct({
  sections: pullOverviewSectionsSchema,
  ...revision,
})
export type SharedPullOverviewSectionsEntry = typeof sharedPullOverviewSectionsEntrySchema.Type

export const sharedOverviewSectionsSchema = mutableStruct({
  threads: Schema.optional(sharedThreadOverviewSectionsEntrySchema),
  unified: Schema.optional(sharedUnifiedOverviewSectionsEntrySchema),
  browser: Schema.optional(sharedBrowserOverviewSectionsEntrySchema),
  pulls: Schema.optional(sharedPullOverviewSectionsEntrySchema),
})
export type SharedOverviewSections = typeof sharedOverviewSectionsSchema.Type

export const emptySharedOverviewSections = (): SharedOverviewSections => ({})

type RevisionStamp = { updatedAt: number; changeId: string }

function compareRevision(left: RevisionStamp, right: RevisionStamp) {
  return left.updatedAt - right.updatedAt || left.changeId.localeCompare(right.changeId, 'en')
}

function mergeEntry<T extends RevisionStamp>(
  left: T | undefined,
  right: T | undefined,
  normalize: (entry: T) => T,
): T | undefined {
  if (!left && !right) return undefined
  if (!left) return normalize(right!)
  if (!right) return normalize(left)
  return compareRevision(right, left) > 0 ? normalize(right) : normalize(left)
}

export function mergeSharedOverviewSections(
  left: SharedOverviewSections,
  right: SharedOverviewSections,
): SharedOverviewSections {
  const threads = mergeEntry(left.threads, right.threads, (entry) => ({
    sections: normalizeThreadOverviewSections(entry.sections),
    updatedAt: entry.updatedAt,
    changeId: entry.changeId,
  }))
  const unified = mergeEntry(left.unified, right.unified, (entry) => ({
    sections: normalizeUnifiedWorkspaceSections(entry.sections),
    updatedAt: entry.updatedAt,
    changeId: entry.changeId,
  }))
  const browser = mergeEntry(left.browser, right.browser, (entry) => ({
    sections: normalizeBrowserOverviewSections(entry.sections),
    updatedAt: entry.updatedAt,
    changeId: entry.changeId,
  }))
  const pulls = mergeEntry(left.pulls, right.pulls, (entry) => ({
    sections: normalizePullOverviewSections(entry.sections),
    updatedAt: entry.updatedAt,
    changeId: entry.changeId,
  }))
  return {
    ...(threads ? { threads } : {}),
    ...(unified ? { unified } : {}),
    ...(browser ? { browser } : {}),
    ...(pulls ? { pulls } : {}),
  }
}

/** Surface configs which the other device or runtime does not have yet. */
export function pendingSharedOverviewSections(
  local: SharedOverviewSections,
  remote: SharedOverviewSections,
): SharedOverviewSections | undefined {
  const pending: SharedOverviewSections = {}
  let hasAny = false
  if (local.threads && (!remote.threads || compareRevision(local.threads, remote.threads) > 0)) {
    pending.threads = local.threads
    hasAny = true
  }
  if (local.unified && (!remote.unified || compareRevision(local.unified, remote.unified) > 0)) {
    pending.unified = local.unified
    hasAny = true
  }
  if (local.browser && (!remote.browser || compareRevision(local.browser, remote.browser) > 0)) {
    pending.browser = local.browser
    hasAny = true
  }
  if (local.pulls && (!remote.pulls || compareRevision(local.pulls, remote.pulls) > 0)) {
    pending.pulls = local.pulls
    hasAny = true
  }
  return hasAny ? pending : undefined
}

export type LocalOverviewSectionsState = {
  threads: ThreadOverviewSectionsConfig
  unified: UnifiedWorkspaceSectionsConfig
  browser: BrowserOverviewSectionsConfig
  pulls: PullOverviewSectionsConfig
}

/**
 * Computes updated `sharedOverviewSections` entries from local overview section changes.
 * On first observation (`before === null`), existing shared entries are preserved so restarted
 * devices never overwrite newer remote or agent-created sections, and unmodified defaults are
 * not published as spurious overrides.
 */
export function diffOverviewSectionsToShared(options: {
  before: LocalOverviewSectionsState | null
  after: LocalOverviewSectionsState
  shared: SharedOverviewSections
  now: number
  createChangeId: () => string
}): { shared: SharedOverviewSections; changed: boolean } {
  const { before, after, shared, now, createChangeId } = options
  const updates: SharedOverviewSections = {}
  let hasUpdates = false

  const checkSurface = <T>(
    key: OverviewSectionSurface,
    beforeVal: T | undefined,
    afterVal: T,
    defaultVal: T,
    existing: ({ sections: T } & RevisionStamp) | undefined,
    same: (a: T, b: T) => boolean,
    clone: (v: T) => T,
  ) => {
    if (before === null) {
      if (existing) return
      if (same(afterVal, defaultVal)) return
      ;(updates as Record<string, unknown>)[key] = {
        sections: clone(afterVal),
        updatedAt: now,
        changeId: createChangeId(),
      }
      hasUpdates = true
      return
    }
    if (beforeVal && same(beforeVal, afterVal)) return
    if (existing && same(existing.sections, afterVal)) return
    ;(updates as Record<string, unknown>)[key] = {
      sections: clone(afterVal),
      updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
      changeId: createChangeId(),
    }
    hasUpdates = true
  }

  checkSurface(
    'threads',
    before?.threads,
    after.threads,
    defaultThreadOverviewSections,
    shared.threads,
    sameThreadOverviewSections,
    cloneThreadOverviewSections,
  )
  checkSurface(
    'unified',
    before?.unified,
    after.unified,
    defaultUnifiedWorkspaceSections,
    shared.unified,
    sameUnifiedWorkspaceSections,
    cloneUnifiedWorkspaceSections,
  )
  checkSurface(
    'browser',
    before?.browser,
    after.browser,
    defaultBrowserOverviewSections,
    shared.browser,
    sameBrowserOverviewSections,
    cloneBrowserOverviewSections,
  )
  checkSurface(
    'pulls',
    before?.pulls,
    after.pulls,
    defaultPullOverviewSections,
    shared.pulls,
    samePullOverviewSections,
    clonePullOverviewSections,
  )

  if (!hasUpdates) return { shared, changed: false }
  const next = mergeSharedOverviewSections(shared, updates)
  return {
    shared: next,
    changed: JSON.stringify(next) !== JSON.stringify(shared),
  }
}

/** Projects replicated `sharedOverviewSections` onto a client's local overview section configs. */
export function projectSharedOverviewSections(
  local: LocalOverviewSectionsState,
  shared: SharedOverviewSections,
): LocalOverviewSectionsState {
  return {
    threads: shared.threads
      ? cloneThreadOverviewSections(normalizeThreadOverviewSections(shared.threads.sections))
      : local.threads,
    unified: shared.unified
      ? cloneUnifiedWorkspaceSections(normalizeUnifiedWorkspaceSections(shared.unified.sections))
      : local.unified,
    browser: shared.browser
      ? cloneBrowserOverviewSections(normalizeBrowserOverviewSections(shared.browser.sections))
      : local.browser,
    pulls: shared.pulls
      ? clonePullOverviewSections(normalizePullOverviewSections(shared.pulls.sections))
      : local.pulls,
  }
}

export const overviewSectionToolFilterRuleSchema = mutableStruct({
  field: maxValue(minValue(Schema.String, 1), 40),
  operator: Schema.Literals(sectionFilterOperators),
  value: Schema.optional(maxValue(Schema.String, SECTION_FILTER_MAX_VALUE_LENGTH)),
})

export const overviewSectionToolFilterSchema = mutableStruct({
  mode: Schema.Literals(sectionFilterModes),
  rules: maxValue(mutableArray(overviewSectionToolFilterRuleSchema), SECTION_FILTER_MAX_RULES),
})
export type OverviewSectionToolFilter = typeof overviewSectionToolFilterSchema.Type

/** Input schema for the `overview_sections` MCP tool exposed on `dovo_task`. */
export const overviewSectionsToolInputSchema = mutableStruct({
  action: Schema.Literals([
    'list',
    'create_section',
    'update_section',
    'remove_section',
    'move_section',
    'apply_preset',
    'set_pin_on_top',
    'reset',
  ]),
  surface: Schema.optional(overviewSectionSurfaceSchema),
  sectionId: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  name: Schema.optional(maxValue(minValue(Schema.String, 1), 60)),
  kinds: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 40)), 10)),
  roles: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 40)), 10)),
  status: Schema.optional(maxValue(minValue(Schema.String, 1), 40)),
  enabled: Schema.optional(Schema.Boolean),
  collapsedByDefault: Schema.optional(Schema.Boolean),
  filter: Schema.optional(Schema.NullOr(overviewSectionToolFilterSchema)),
  placement: Schema.optional(Schema.Literals(['top', 'bottom', 'default'])),
  index: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  direction: Schema.optional(Schema.Literals(['up', 'down', 'top', 'bottom'])),
  preset: Schema.optional(Schema.Literals(['by-type', 'by-status', 'by-role'])),
  pinAllOnTop: Schema.optional(Schema.Boolean),
})
export type OverviewSectionsToolInput = typeof overviewSectionsToolInputSchema.Type
