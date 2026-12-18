import {
  activeSharedPinnedTabs,
  browserWebLink,
  canonicalPinnedTabKey,
  emptySharedPinnedTabs,
  isPrivateBrowserProfile,
  mergeSharedPinnedTabs,
  wakeBrowserTab,
  type BrowserPinnedHomes,
  type BrowserTabLifecycle,
  type SharedPinnedTabEntry,
  type SharedPinnedTabs,
} from '@dovo/protocol'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

export type PinTab = BrowserTabLifecycle & {
  kind: 'local' | 'web' | 'remote'
  runtimeId?: string
  profileId: string
  homeUrl?: string
  pendingWindow?: boolean
  detached?: string
}

export function pinProfile(tab: PinTab) {
  if (
    tab.previewOf ||
    tab.pendingWindow ||
    isPrivateBrowserProfile(tab.profileId) ||
    (tab.kind === 'remote' && !tab.runtimeId)
  )
    return
  return JSON.stringify([tab.kind, tab.kind === 'remote' ? tab.runtimeId : '', tab.profileId])
}

function home(tab: PinTab) {
  if (!tab.pinned) return
  return browserWebLink({ url: tab.homeUrl || tab.url, title: '' })?.url
}

function pinKey(url: string | undefined) {
  return url ? canonicalPinnedTabKey(url) : undefined
}

function tabCandidateKeys(tab: PinTab): string[] {
  const keys: string[] = []
  const homeKey = pinKey(tab.homeUrl)
  if (homeKey) keys.push(homeKey)
  const urlKey = pinKey(tab.url)
  if (urlKey && !keys.includes(urlKey)) keys.push(urlKey)
  return keys
}

const fingerprint = (url: string) => bytesToHex(sha256(utf8ToBytes(url)))

export function observePins(tabs: PinTab[], profiles: string[]) {
  const sources = new Map<string, Map<string, string>>()
  for (const profile of profiles) {
    const pages = new Map<string, string>()
    for (const tab of tabs) {
      if (pinProfile(tab) !== profile) continue
      const url = home(tab)
      if (url) pages.set(tab.id, url)
    }
    sources.set(profile, pages)
  }
  return sources
}

export function reconcilePins<T extends PinTab>(
  tabs: T[],
  profiles: string[],
  previous: ReturnType<typeof observePins>,
  remote: BrowserPinnedHomes,
  create: (source: T, url: string) => T,
  now: number,
) {
  const urls = new Set(remote.urls)
  if (remote.urls.some((url) => browserWebLink({ url, title: '' })?.url !== url))
    throw new Error('The shared pins contain an invalid web address.')
  const removed = new Set(remote.removed)
  const observed = observePins(tabs, profiles)
  const unpin = new Set<string>()
  for (const [profile, pages] of observed) {
    const before = previous.get(profile)
    const existing = new Set(before?.values())
    const current = new Set(pages.values())
    for (const url of current) {
      if (existing.has(url)) continue
      const hash = fingerprint(url)
      // A stale device joining again must not restore a previously removed pin.
      if (!before && removed.has(hash)) continue
      removed.delete(hash)
      urls.add(url)
    }
    for (const [id, url] of before ?? []) {
      if (current.has(url)) continue
      // Only a surviving tab that was unpinned or given a new home can remove a pin.
      if (
        tabs.some(
          (tab) =>
            tab.id === id &&
            pinProfile(tab) === profile &&
            !tab.detached &&
            (!tab.pinned || pages.has(id)),
        )
      )
        unpin.add(url)
    }
  }
  for (const url of unpin) {
    urls.delete(url)
    removed.add(fingerprint(url))
  }
  const next = [...tabs]
  const removeIndices = new Set<number>()
  for (const profile of profiles) {
    const pages = tabs.filter((tab) => pinProfile(tab) === profile)
    const source = pages.find((tab) => !tab.detached)
    if (!source) continue
    const wantedByKey = new Map<string, string>()
    for (const url of urls) {
      const key = pinKey(url)
      if (key && !wantedByKey.has(key)) wantedByKey.set(key, url)
    }
    const missingKeys = new Set(wantedByKey.keys())
    const seenPinnedKeys = new Set<string>()
    for (const tab of pages) {
      const url = home(tab)
      const key = pinKey(url)
      if (!url || !key) continue
      const idx = tabs.indexOf(tab)
      if (!wantedByKey.has(key)) {
        if (!tab.detached) next[idx] = { ...tab, pinned: false, homeUrl: undefined }
        continue
      }
      missingKeys.delete(key)
      if (seenPinnedKeys.has(key)) {
        // Collapse duplicate pinned tabs targeting the same canonical URL.
        if (!tab.detached) removeIndices.add(idx)
      } else {
        seenPinnedKeys.add(key)
      }
    }
    for (const key of missingKeys) {
      const url = wantedByKey.get(key)!
      const match = pages.find(
        (tab) => !tab.pinned && !tab.detached && tabCandidateKeys(tab).includes(key),
      )
      if (match)
        next[tabs.indexOf(match)] = { ...wakeBrowserTab(match, now), pinned: true, homeUrl: url }
      else {
        if (next.length - removeIndices.size >= 100)
          throw new Error('Close some tabs or share fewer profiles to fit the 100-tab limit.')
        next.push(create(source, url))
      }
    }
  }
  const deduplicated = removeIndices.size
    ? next.filter((_tab, index) => !removeIndices.has(index))
    : next
  return {
    tabs: deduplicated,
    homes: { urls: [...urls], removed: [...removed].slice(-200) },
    changed: deduplicated.length !== tabs.length || deduplicated.some((tab, i) => tab !== tabs[i]),
  }
}

export function observeLocalPins(
  tabs: readonly PinTab[],
  localKind: 'web' | 'local',
): Map<string, string> {
  const observed = new Map<string, string>()
  for (const tab of tabs) {
    if (tab.kind !== localKind || tab.detached || !pinProfile(tab)) continue
    const url = home(tab)
    if (url) observed.set(tab.id, url)
  }
  return observed
}

/**
 * Reconciles this device's non-private local pinned tabs against replicated cross-machine
 * `sharedPinnedTabs`. First observation preserves existing tombstones so offline restarts never
 * resurrect tabs unpinned on another machine, while explicit local pins/unpins always advance
 * monotonically past the observed revision.
 */
export function reconcileAutoPinnedTabs<T extends PinTab>(options: {
  tabs: T[]
  localKind: 'web' | 'local'
  previous: ReadonlyMap<string, string> | null
  shared: SharedPinnedTabs
  profileNameOf?: (profileId: string) => string | undefined
  create: (url: string, profileName?: string) => T
  now: number
  createChangeId: () => string
}) {
  const { tabs, localKind, previous, shared, profileNameOf, create, now, createChangeId } = options
  const observed = observeLocalPins(tabs, localKind)
  const observedProfileName = new Map<string, string>()
  for (const tab of tabs) {
    if (tab.kind !== localKind || tab.detached || !pinProfile(tab)) continue
    const url = home(tab)
    const key = pinKey(url)
    if (!url || !key || observedProfileName.has(key)) continue
    const name = profileNameOf?.(tab.profileId)?.trim()
    if (name) observedProfileName.set(key, name)
  }
  const normalizedShared = mergeSharedPinnedTabs(emptySharedPinnedTabs(), shared)
  const sharedByKey = new Map<string, SharedPinnedTabEntry>()
  for (const entry of normalizedShared.entries) {
    const key = pinKey(entry.url)
    if (key) sharedByKey.set(key, entry)
  }
  const previousKeys = new Set<string>()
  if (previous) {
    for (const url of previous.values()) {
      const key = pinKey(url)
      if (key) previousKeys.add(key)
    }
  }
  const currentByKey = new Map<string, string>()
  for (const url of observed.values()) {
    const key = pinKey(url)
    if (key && !currentByKey.has(key)) currentByKey.set(key, url)
  }
  const updates: SharedPinnedTabEntry[] = []

  for (const [key, url] of currentByKey) {
    if (previous && previousKeys.has(key)) continue
    const existing = sharedByKey.get(key)
    if (!previous) {
      if (existing) continue
      const profileName = observedProfileName.get(key)
      updates.push({
        url,
        pinned: true,
        ...(profileName ? { profileName } : {}),
        updatedAt: now,
        changeId: createChangeId(),
      })
    } else if (!existing || !existing.pinned) {
      const profileName = observedProfileName.get(key) ?? existing?.profileName
      updates.push({
        url: existing?.url ?? url,
        pinned: true,
        ...(profileName ? { profileName } : {}),
        updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
        changeId: createChangeId(),
      })
    }
  }

  if (previous) {
    for (const [tabId, url] of previous) {
      const key = pinKey(url)
      if (!key || currentByKey.has(key)) continue
      const survivedUnpinned = tabs.some(
        (tab) =>
          tab.id === tabId &&
          tab.kind === localKind &&
          !tab.detached &&
          !!pinProfile(tab) &&
          (!tab.pinned || observed.has(tabId)),
      )
      if (!survivedUnpinned) continue
      const existing = sharedByKey.get(key)
      if (!existing || existing.pinned) {
        updates.push({
          url: existing?.url ?? url,
          pinned: false,
          ...(existing?.profileName ? { profileName: existing.profileName } : {}),
          updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
          changeId: createChangeId(),
        })
      }
    }
  }

  const nextShared = updates.length
    ? mergeSharedPinnedTabs(normalizedShared, { entries: updates })
    : normalizedShared
  const activeEntries = activeSharedPinnedTabs(nextShared)
  const activeByKey = new Map<string, SharedPinnedTabEntry>()
  for (const entry of activeEntries) {
    const key = pinKey(entry.url)
    if (key && !activeByKey.has(key)) activeByKey.set(key, entry)
  }
  const next = [...tabs]
  const pinnedIndicesByKey = new Map<string, number[]>()

  for (let index = 0; index < next.length; index++) {
    const tab = next[index]!
    if (tab.kind !== localKind || tab.detached || !pinProfile(tab)) continue
    const url = home(tab)
    const key = pinKey(url)
    if (!url || !key) continue
    if (!activeByKey.has(key)) {
      next[index] = { ...tab, pinned: false, homeUrl: undefined }
    } else {
      const list = pinnedIndicesByKey.get(key) ?? []
      list.push(index)
      pinnedIndicesByKey.set(key, list)
    }
  }

  // Collapse duplicate local pinned tabs targeting the same canonical URL, keeping the best match.
  const removeIndices = new Set<number>()
  for (const [key, indices] of pinnedIndicesByKey) {
    if (indices.length <= 1) continue
    const entry = activeByKey.get(key)
    let keeper = indices[0]!
    let keeperScore = -1
    for (const idx of indices) {
      const tab = next[idx]!
      const profileMatch =
        entry?.profileName &&
        profileNameOf?.(tab.profileId)?.trim().toLowerCase() ===
          entry.profileName.trim().toLowerCase()
          ? 2
          : 0
      const hasDistinctNavigation = tab.homeUrl && pinKey(tab.url) !== key ? 1 : 0
      const score = profileMatch * 10 + hasDistinctNavigation * 5
      if (
        score > keeperScore ||
        (score === keeperScore && (tab.visitedAt ?? 0) > (next[keeper]?.visitedAt ?? 0))
      ) {
        keeper = idx
        keeperScore = score
      }
    }
    for (const idx of indices) {
      if (idx !== keeper) removeIndices.add(idx)
    }
  }

  const pinnedKeysLocally = new Set(pinnedIndicesByKey.keys())
  for (const [key, entry] of activeByKey) {
    if (pinnedKeysLocally.has(key)) continue
    let matchIndex = -1
    for (let index = 0; index < next.length; index++) {
      if (removeIndices.has(index)) continue
      const tab = next[index]!
      if (tab.kind !== localKind || tab.detached || tab.pinned || !pinProfile(tab)) continue
      if (!tabCandidateKeys(tab).includes(key)) continue
      if (
        entry.profileName &&
        profileNameOf?.(tab.profileId)?.trim().toLowerCase() === entry.profileName.toLowerCase()
      ) {
        matchIndex = index
        break
      }
      if (matchIndex === -1) matchIndex = index
    }
    if (matchIndex !== -1) {
      const match = next[matchIndex]!
      next[matchIndex] = { ...wakeBrowserTab(match, now), pinned: true, homeUrl: entry.url }
      pinnedKeysLocally.add(key)
    } else if (next.length - removeIndices.size < 100) {
      next.push(create(entry.url, entry.profileName))
      pinnedKeysLocally.add(key)
    }
  }

  const deduplicated = removeIndices.size
    ? next.filter((_tab, index) => !removeIndices.has(index))
    : next

  return {
    tabs: deduplicated,
    tabsChanged:
      deduplicated.length !== tabs.length || deduplicated.some((tab, index) => tab !== tabs[index]),
    shared: nextShared,
    sharedChanged: JSON.stringify(nextShared) !== JSON.stringify(shared),
    observed: observeLocalPins(deduplicated, localKind),
  }
}
