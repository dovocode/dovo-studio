import {
  activeSharedPinnedTabs,
  browserWebLink,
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
  for (const profile of profiles) {
    const pages = tabs.filter((tab) => pinProfile(tab) === profile)
    const source = pages.find((tab) => !tab.detached)
    if (!source) continue
    const missing = new Set(urls)
    for (const tab of pages) {
      const url = home(tab)
      if (!url) continue
      missing.delete(url)
      if (!urls.has(url) && !tab.detached)
        next[tabs.indexOf(tab)] = { ...tab, pinned: false, homeUrl: undefined }
    }
    for (const url of missing) {
      const match = pages.find(
        (tab) =>
          !tab.pinned && !tab.detached && browserWebLink({ url: tab.url, title: '' })?.url === url,
      )
      if (match)
        next[tabs.indexOf(match)] = { ...wakeBrowserTab(match, now), pinned: true, homeUrl: url }
      else {
        if (next.length >= 100)
          throw new Error('Close some tabs or share fewer profiles to fit the 100-tab limit.')
        next.push(create(source, url))
      }
    }
  }
  return {
    tabs: next,
    homes: { urls: [...urls], removed: [...removed].slice(-200) },
    changed: next.length !== tabs.length || next.some((tab, i) => tab !== tabs[i]),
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
    if (!url || observedProfileName.has(url)) continue
    const name = profileNameOf?.(tab.profileId)?.trim()
    if (name) observedProfileName.set(url, name)
  }
  const sharedByUrl = new Map(shared.entries.map((entry) => [entry.url, entry]))
  const previousUrls = previous ? new Set(previous.values()) : new Set<string>()
  const currentUrls = new Set(observed.values())
  const updates: SharedPinnedTabEntry[] = []

  for (const url of currentUrls) {
    if (previous && previousUrls.has(url)) continue
    const existing = sharedByUrl.get(url)
    if (!previous) {
      if (existing) continue
      const profileName = observedProfileName.get(url)
      updates.push({
        url,
        pinned: true,
        ...(profileName ? { profileName } : {}),
        updatedAt: now,
        changeId: createChangeId(),
      })
    } else if (!existing || !existing.pinned) {
      const profileName = observedProfileName.get(url) ?? existing?.profileName
      updates.push({
        url,
        pinned: true,
        ...(profileName ? { profileName } : {}),
        updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
        changeId: createChangeId(),
      })
    }
  }

  if (previous) {
    for (const [tabId, url] of previous) {
      if (currentUrls.has(url)) continue
      const survivedUnpinned = tabs.some(
        (tab) =>
          tab.id === tabId &&
          tab.kind === localKind &&
          !tab.detached &&
          !!pinProfile(tab) &&
          (!tab.pinned || observed.has(tabId)),
      )
      if (!survivedUnpinned) continue
      const existing = sharedByUrl.get(url)
      if (!existing || existing.pinned) {
        updates.push({
          url,
          pinned: false,
          ...(existing?.profileName ? { profileName: existing.profileName } : {}),
          updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
          changeId: createChangeId(),
        })
      }
    }
  }

  const nextShared = updates.length ? mergeSharedPinnedTabs(shared, { entries: updates }) : shared
  const activeEntries = activeSharedPinnedTabs(nextShared)
  const activeUrlSet = new Set(activeEntries.map((entry) => entry.url))
  const next = [...tabs]
  const pinnedLocally = new Set<string>()

  for (let index = 0; index < next.length; index++) {
    const tab = next[index]!
    if (tab.kind !== localKind || tab.detached || !pinProfile(tab)) continue
    const url = home(tab)
    if (!url) continue
    if (!activeUrlSet.has(url)) {
      next[index] = { ...tab, pinned: false, homeUrl: undefined }
    } else {
      pinnedLocally.add(url)
    }
  }

  for (const entry of activeEntries) {
    if (pinnedLocally.has(entry.url)) continue
    let matchIndex = -1
    for (let index = 0; index < next.length; index++) {
      const tab = next[index]!
      if (tab.kind !== localKind || tab.detached || tab.pinned || !pinProfile(tab)) continue
      if (browserWebLink({ url: tab.url, title: '' })?.url !== entry.url) continue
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
      pinnedLocally.add(entry.url)
    } else if (next.length < 100) {
      next.push(create(entry.url, entry.profileName))
      pinnedLocally.add(entry.url)
    }
  }

  return {
    tabs: next,
    tabsChanged: next.length !== tabs.length || next.some((tab, index) => tab !== tabs[index]),
    shared: nextShared,
    sharedChanged: JSON.stringify(nextShared) !== JSON.stringify(shared),
    observed: observeLocalPins(next, localKind),
  }
}
