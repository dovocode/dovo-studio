import {
  browserWebLink,
  isPrivateBrowserProfile,
  wakeBrowserTab,
  type BrowserPinnedHomes,
  type BrowserTabLifecycle,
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
