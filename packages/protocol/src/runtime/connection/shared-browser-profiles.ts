import { Schema } from 'effect'
import {
  browserProfileIdSchema,
  browserProfileSchema,
  isPrivateBrowserProfile,
  type BrowserProfile,
} from '../previews/browser-profiles.js'
import { maxValue, minValue, mutableArray, mutableStruct } from '../../shared/schema.js'

const MAX_ACTIVE_PROFILES = 100
const MAX_REMOVED_PROFILES = 100

const revision = {
  updatedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  changeId: maxValue(minValue(Schema.String, 1), 100),
}

export const sharedBrowserProfileEntrySchema = mutableStruct({
  id: browserProfileIdSchema,
  /** Profile definition only (name, icon, routing, search, site tweaks); never cookies or sessions. */
  profile: Schema.NullOr(browserProfileSchema),
  ...revision,
})
export type SharedBrowserProfileEntry = typeof sharedBrowserProfileEntrySchema.Type

export const sharedBrowserProfilesSchema = mutableStruct({
  entries: maxValue(
    mutableArray(sharedBrowserProfileEntrySchema),
    MAX_ACTIVE_PROFILES + MAX_REMOVED_PROFILES,
  ),
})
export type SharedBrowserProfiles = typeof sharedBrowserProfilesSchema.Type

export const emptySharedBrowserProfiles = (): SharedBrowserProfiles => ({ entries: [] })

export function sharedBrowserProfilesIssue(value: SharedBrowserProfiles): string | undefined {
  for (const entry of value.entries) {
    if (isPrivateBrowserProfile(entry.id)) {
      return 'Private browser profiles cannot be shared across computers.'
    }
    if (entry.profile === null && entry.id === 'default') {
      return 'The Default browser profile cannot be removed.'
    }
    if (entry.profile && entry.profile.id !== entry.id) {
      return 'Shared browser profile entries must match their profile ID.'
    }
  }
  return undefined
}

function compareRevision(
  left: Pick<SharedBrowserProfileEntry, 'updatedAt' | 'changeId'>,
  right: Pick<SharedBrowserProfileEntry, 'updatedAt' | 'changeId'>,
) {
  return left.updatedAt - right.updatedAt || left.changeId.localeCompare(right.changeId, 'en')
}

const linkDomainCount = (entry: SharedBrowserProfileEntry | undefined) =>
  entry?.profile?.linkDomains?.length ?? 0

function isBareBuiltInProfile(profile: BrowserProfile) {
  const keys = Object.keys(profile).filter((key) => Reflect.get(profile, key) !== undefined)
  return (
    keys.length === 2 &&
    ((profile.id === 'default' && profile.name === 'Default') ||
      (profile.id === 'device' && profile.name === 'Device'))
  )
}

function stripDuplicateLinkDomains(entries: SharedBrowserProfileEntry[]) {
  // Newest revision keeps a conflicting linkDomain rule so concurrent offline edits converge cleanly.
  const ordered = [...entries].sort((a, b) => compareRevision(b, a))
  const claimed = new Set<string>()
  return ordered.map((entry) => {
    if (!entry.profile?.linkDomains?.length) return entry
    const filtered = entry.profile.linkDomains.filter((domain) => {
      if (claimed.has(domain)) return false
      claimed.add(domain)
      return true
    })
    if (filtered.length === entry.profile.linkDomains.length) return entry
    return {
      ...entry,
      profile: {
        ...entry.profile,
        linkDomains: filtered.length ? filtered : undefined,
      },
    }
  })
}

export function mergeSharedBrowserProfiles(
  left: SharedBrowserProfiles,
  right: SharedBrowserProfiles,
): SharedBrowserProfiles {
  const byId = new Map<string, SharedBrowserProfileEntry>()
  for (const raw of [...left.entries, ...right.entries]) {
    if (isPrivateBrowserProfile(raw.id)) continue
    if (raw.profile === null && raw.id === 'default') continue
    if (raw.profile && raw.profile.id !== raw.id) continue
    const current = byId.get(raw.id)
    const order = current ? compareRevision(raw, current) : 1
    // A merge can strip a conflicting domain without a new revision. Both computers must keep
    // the complete copy, or each one keeps its own and they exchange profiles forever.
    if (order > 0 || (order === 0 && linkDomainCount(raw) > linkDomainCount(current)))
      byId.set(raw.id, raw)
  }
  const active: SharedBrowserProfileEntry[] = []
  const removed: SharedBrowserProfileEntry[] = []
  for (const entry of byId.values()) {
    if (entry.profile !== null) active.push(entry)
    else removed.push(entry)
  }
  if (active.length > MAX_ACTIVE_PROFILES) {
    active.sort((a, b) => {
      if (a.id === 'default') return -1
      if (b.id === 'default') return 1
      return compareRevision(b, a)
    })
    active.length = MAX_ACTIVE_PROFILES
  }
  if (removed.length > MAX_REMOVED_PROFILES) {
    removed.sort((a, b) => compareRevision(b, a))
    removed.length = MAX_REMOVED_PROFILES
  }
  const dedupedActive = stripDuplicateLinkDomains(active)
  const entries = [...dedupedActive, ...removed].sort((a, b) => a.id.localeCompare(b.id, 'en'))
  return { entries }
}

/** Profiles and removals which the other computer does not have yet. */
export function pendingSharedBrowserProfiles(
  local: SharedBrowserProfiles,
  remote: SharedBrowserProfiles,
): SharedBrowserProfiles | undefined {
  const known = new Map(remote.entries.map((entry) => [entry.id, entry]))
  const entries = local.entries.filter((entry) => {
    const current = known.get(entry.id)
    return !current || compareRevision(entry, current) > 0
  })
  return entries.length ? { entries } : undefined
}

/**
 * Computes updated `sharedBrowserProfiles` entries from local browser profile changes.
 * On first observation (`before === null`), existing shared entries (including deletion tombstones)
 * are preserved so stale/restarted machines never resurrect deleted profiles, and unmodified
 * built-in `default`/`device` profiles are not published as spurious overrides.
 */
export function diffBrowserProfilesToShared(options: {
  before: readonly BrowserProfile[] | null
  after: readonly BrowserProfile[]
  shared: SharedBrowserProfiles
  now: number
  createChangeId: () => string
}): { shared: SharedBrowserProfiles; changed: boolean } {
  const { before, after, shared, now, createChangeId } = options
  const sharedById = new Map(shared.entries.map((entry) => [entry.id, entry]))
  const updates: SharedBrowserProfileEntry[] = []

  if (before === null) {
    for (const profile of after) {
      if (isPrivateBrowserProfile(profile.id)) continue
      if (sharedById.has(profile.id)) continue
      if (isBareBuiltInProfile(profile)) continue
      updates.push({
        id: profile.id,
        profile,
        updatedAt: now,
        changeId: createChangeId(),
      })
    }
  } else {
    const beforeById = new Map(before.map((profile) => [profile.id, profile]))
    const afterById = new Map(after.map((profile) => [profile.id, profile]))
    for (const profile of after) {
      if (isPrivateBrowserProfile(profile.id)) continue
      const prior = beforeById.get(profile.id)
      if (prior && JSON.stringify(prior) === JSON.stringify(profile)) continue
      const existing = sharedById.get(profile.id)
      if (existing?.profile && JSON.stringify(existing.profile) === JSON.stringify(profile))
        continue
      updates.push({
        id: profile.id,
        profile,
        updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
        changeId: createChangeId(),
      })
    }
    for (const prior of before) {
      if (isPrivateBrowserProfile(prior.id) || prior.id === 'default' || afterById.has(prior.id))
        continue
      const existing = sharedById.get(prior.id)
      if (existing && existing.profile === null) continue
      updates.push({
        id: prior.id,
        profile: null,
        updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
        changeId: createChangeId(),
      })
    }
  }

  if (!updates.length) return { shared, changed: false }
  const next = mergeSharedBrowserProfiles(shared, { entries: updates })
  return {
    shared: next,
    changed: JSON.stringify(next) !== JSON.stringify(shared),
  }
}

/**
 * Projects replicated `sharedBrowserProfiles` onto a device/runtime's local `browserProfiles`
 * catalog, keeping `'default'` present, preserving stable local ordering, removing tombstoned
 * profiles, and resolving any conflicting `linkDomains` cleanly in favor of shared definitions.
 */
export function projectSharedBrowserProfiles(
  local: readonly BrowserProfile[],
  shared: SharedBrowserProfiles,
): BrowserProfile[] {
  if (!shared.entries.length) return [...local]
  const sharedById = new Map(shared.entries.map((entry) => [entry.id, entry]))
  const activeShared = shared.entries
    .filter(
      (entry): entry is SharedBrowserProfileEntry & { profile: BrowserProfile } =>
        entry.profile !== null && !isPrivateBrowserProfile(entry.id),
    )
    .sort((a, b) => a.updatedAt - b.updatedAt || a.id.localeCompare(b.id, 'en'))

  const result: BrowserProfile[] = []
  const seen = new Set<string>()

  for (const profile of local) {
    const entry = sharedById.get(profile.id)
    if (entry) {
      if (entry.profile === null && profile.id !== 'default') continue
      const projected = entry.profile ?? profile
      result.push(projected)
      seen.add(projected.id)
    } else {
      result.push(profile)
      seen.add(profile.id)
    }
  }

  for (const entry of activeShared) {
    if (seen.has(entry.id)) continue
    result.push(entry.profile)
    seen.add(entry.id)
  }

  if (!seen.has('default')) {
    result.unshift({ id: 'default', name: 'Default' })
  }

  // Ensure cross-profile `linkDomains` uniqueness (shared profiles take priority over unshared local).
  const claimed = new Set<string>()
  for (const entry of activeShared) {
    for (const domain of entry.profile.linkDomains ?? []) claimed.add(domain)
  }
  return result.map((profile) => {
    if (sharedById.get(profile.id)?.profile || !profile.linkDomains?.length) return profile
    const filtered = profile.linkDomains.filter((domain) => {
      if (claimed.has(domain)) return false
      claimed.add(domain)
      return true
    })
    if (filtered.length === profile.linkDomains.length) return profile
    return {
      ...profile,
      linkDomains: filtered.length ? filtered : undefined,
    }
  })
}
