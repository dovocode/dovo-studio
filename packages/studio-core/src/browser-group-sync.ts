import {
  browserWebLink,
  isPrivateBrowserProfile,
  type BrowserLink,
  type BrowserTabGroupColor,
} from '@dovo/protocol'
import { index, sameBookmarks, useBrowserBookmarks, type BookmarkSource } from './browser-bookmarks'
import type { PinTab } from './browser-pins'

function eligible(tab: PinTab, target: PinTab) {
  return (
    !tab.previewOf &&
    !tab.pendingWindow &&
    !tab.detached &&
    !tab.pinned &&
    tab.kind === target.kind &&
    tab.profileId === target.profileId &&
    !isPrivateBrowserProfile(tab.profileId) &&
    (tab.kind !== 'remote' || (tab.runtimeId && tab.runtimeId === target.runtimeId))
  )
}
export function groupLinks(tabs: PinTab[], target: PinTab) {
  return tabs.flatMap((tab) => {
    if (!eligible(tab, target) || !tab.groupName) return []
    return (
      browserWebLink({ url: tab.url, folder: tab.groupName, title: tab.groupColor ?? 'blue' }) ?? []
    )
  })
}
function color(value: string): BrowserTabGroupColor {
  if (value === 'blue' || value === 'green' || value === 'purple' || value === 'orange')
    return value
  throw new Error('Unsupported shared tab group color.')
}
export function applyGroupLinks<T extends PinTab>(
  tabs: T[],
  target: T,
  expected: BrowserLink[],
  links: BrowserLink[],
  create: (url: string) => T,
) {
  if (isPrivateBrowserProfile(target.profileId) || target.previewOf || target.pendingWindow)
    throw new Error('Choose a regular profile.')
  if (!sameBookmarks(groupLinks(tabs, target), expected))
    throw new Error('Groups changed while syncing. Check again.')
  const updates = index(links)
  const next = [...tabs]
  for (const [i, tab] of tabs.entries()) {
    if (!eligible(tab, target) || !tab.groupName) continue
    const url = browserWebLink({ url: tab.url, title: '' })?.url
    if (url && !updates.has(url)) next[i] = { ...tab, groupName: undefined, groupColor: undefined }
  }
  for (const [url, link] of updates) {
    if (!link.folder || link.folder.length > 60) throw new Error('Invalid shared tab group name.')
    const group = { groupName: link.folder, groupColor: color(link.title) }
    const matches = (tab: T) =>
      eligible(tab, target) && browserWebLink({ url: tab.url, title: '' })?.url === url
    const grouped = next.findIndex((tab) => tab.groupName && matches(tab))
    const i = grouped >= 0 ? grouped : next.findIndex(matches)
    if (i >= 0) next[i] = { ...next[i], ...group }
    else {
      if (next.length >= 100) throw new Error('Close tabs to fit the 100-tab limit.')
      next.push({ ...create(url), ...group })
    }
  }
  return next
}
export function useBrowserGroups<T extends PinTab>(
  options: Pick<
    BookmarkSource,
    | 'scope'
    | 'runtimeId'
    | 'ready'
    | 'connected'
    | 'active'
    | 'intervalMs'
    | 'store'
    | 'check'
    | 'exchange'
  > & {
    target: T
    current: () => T[]
    update: (apply: (tabs: T[]) => T[]) => void
    create: (url: string) => T
  },
) {
  const { target, current, update, create } = options
  return useBrowserBookmarks({
    ...options,
    groups: true,
    scope: 'groups:' + options.scope,
    read: () => groupLinks(current(), target),
    validate: (local, links) => applyGroupLinks(current(), target, local, links, create),
    apply: async (local, links, valid) => {
      if (!valid()) throw new Error('Sync stopped.')
      const tabs = current()
      const next = applyGroupLinks(tabs, target, local, links, create)
      update((previous) => (previous === tabs ? next : previous))
    },
  })
}
