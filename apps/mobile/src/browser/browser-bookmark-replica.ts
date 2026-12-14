import { browserWebLink, isPrivateBrowserProfile, type BrowserLink } from '@dovo/protocol'
import { index, sameBookmarks } from '@dovo/studio-core/browser-bookmarks'
import type { BrowserTab } from './browser-state'

export function mobileLinks(tabs: BrowserTab[], profileId: string) {
  return tabs.flatMap((tab) =>
    tab.kind === 'local' &&
    !tab.previewOf &&
    tab.profileId === profileId &&
    !isPrivateBrowserProfile(profileId)
      ? (browserWebLink(tab) ?? [])
      : [],
  )
}
export function mobileReplica(
  tabs: BrowserTab[],
  profileId: string,
  expected: BrowserLink[],
  links: BrowserLink[],
  create: () => string,
) {
  if (isPrivateBrowserProfile(profileId)) throw new Error('Private bookmarks cannot sync.')
  if (!sameBookmarks(mobileLinks(tabs, profileId), expected))
    throw new Error('Bookmarks changed while syncing. Check again.')
  const updates = index(links)
  const next = tabs.flatMap((tab) => {
    const [page] = mobileLinks([tab], profileId)
    if (!page) return [tab]
    const update = updates.get(page.url)
    if (!update) return []
    updates.delete(page.url)
    return [{ ...tab, title: update.title, folder: update.folder }]
  })
  if (next.length + updates.size > 100)
    throw new Error('This sync exceeds the 100 bookmark limit. Local bookmarks were kept.')
  for (const link of updates.values())
    next.push({ ...link, id: create(), profileId, kind: 'local', visitedAt: 0 })
  return next
}
