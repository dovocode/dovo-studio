import { Schema } from 'effect'
import { browserWebLink } from '../../browser-web-link.js'
import { maxValue, minValue, mutableArray, mutableStruct } from '../../shared/schema.js'

const MAX_ACTIVE_PINS = 100
const MAX_REMOVED_PINS = 200

const revision = {
  updatedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  changeId: maxValue(minValue(Schema.String, 1), 100),
}

export const sharedPinnedTabEntrySchema = mutableStruct({
  url: maxValue(minValue(Schema.String, 1), 4096),
  pinned: Schema.Boolean,
  /** Optional profile name hint (e.g. "Work"); falls back to the device's default local profile. */
  profileName: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  ...revision,
})
export type SharedPinnedTabEntry = typeof sharedPinnedTabEntrySchema.Type

export const sharedPinnedTabsSchema = mutableStruct({
  entries: maxValue(mutableArray(sharedPinnedTabEntrySchema), MAX_ACTIVE_PINS + MAX_REMOVED_PINS),
})
export type SharedPinnedTabs = typeof sharedPinnedTabsSchema.Type

export const emptySharedPinnedTabs = (): SharedPinnedTabs => ({ entries: [] })

export function normalizeSharedPinnedTabUrl(url: string): string | undefined {
  return browserWebLink({ url, title: '' })?.url
}

export function sharedPinnedTabsIssue(value: SharedPinnedTabs): string | undefined {
  for (const entry of value.entries) {
    if (normalizeSharedPinnedTabUrl(entry.url) !== entry.url) {
      return 'Shared pinned tabs must use valid http or https addresses without embedded credentials.'
    }
  }
  return undefined
}

function compareRevision(
  left: Pick<SharedPinnedTabEntry, 'updatedAt' | 'changeId'>,
  right: Pick<SharedPinnedTabEntry, 'updatedAt' | 'changeId'>,
) {
  return left.updatedAt - right.updatedAt || left.changeId.localeCompare(right.changeId)
}

export function mergeSharedPinnedTabs(
  left: SharedPinnedTabs,
  right: SharedPinnedTabs,
): SharedPinnedTabs {
  const byUrl = new Map<string, SharedPinnedTabEntry>()
  for (const raw of [...left.entries, ...right.entries]) {
    const url = normalizeSharedPinnedTabUrl(raw.url)
    if (!url) continue
    const profileName = raw.profileName?.trim().slice(0, 120) || undefined
    const entry: SharedPinnedTabEntry = {
      url,
      pinned: raw.pinned,
      ...(profileName ? { profileName } : {}),
      updatedAt: raw.updatedAt,
      changeId: raw.changeId,
    }
    const current = byUrl.get(url)
    if (!current || compareRevision(entry, current) > 0) byUrl.set(url, entry)
  }
  const active: SharedPinnedTabEntry[] = []
  const removed: SharedPinnedTabEntry[] = []
  for (const entry of byUrl.values()) {
    if (entry.pinned) active.push(entry)
    else removed.push(entry)
  }
  if (active.length > MAX_ACTIVE_PINS) {
    active.sort((a, b) => compareRevision(b, a))
    active.length = MAX_ACTIVE_PINS
  }
  if (removed.length > MAX_REMOVED_PINS) {
    removed.sort((a, b) => compareRevision(b, a))
    removed.length = MAX_REMOVED_PINS
  }
  const entries = [...active, ...removed].sort((a, b) => a.url.localeCompare(b.url))
  return { entries }
}

/** Active shared pinned tabs ordered stably by when each was pinned. */
export function activeSharedPinnedTabs(shared: SharedPinnedTabs): SharedPinnedTabEntry[] {
  return shared.entries
    .filter((entry) => entry.pinned)
    .sort((a, b) => a.updatedAt - b.updatedAt || a.url.localeCompare(b.url))
}
