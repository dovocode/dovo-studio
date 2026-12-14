import { isPrivateBrowserProfile, type BrowserLink } from '@dovo/protocol'
import { index, same, sameBookmarks } from '@dovo/studio-core/browser-bookmarks'
export { mergeReplica, sameBookmarks } from '@dovo/studio-core/browser-bookmarks'
import { mergeBookmarks, profileLinks } from './bookmark-transfer'
import type { BrowserTab } from './shared-browser-tabs'

export function applyReplica(
  existing: BrowserTab[],
  target: BrowserTab,
  expected: BrowserLink[],
  next: BrowserLink[],
) {
  if (isPrivateBrowserProfile(target.profileId)) throw new Error('Private bookmarks cannot sync.')
  const actual = profileLinks(existing, target)
  if (!sameBookmarks(actual, expected))
    throw new Error('Bookmarks changed while syncing. Retrying with the latest edits.')
  const updates = index(next)
  const kept = existing.flatMap((tab) => {
    const [page] = profileLinks([tab], target)
    if (!page) return [tab]
    const update = updates.get(page.url)
    if (!update) return []
    updates.delete(page.url)
    return same(page, update) ? [tab] : [{ ...tab, title: update.title, folder: update.folder }]
  })
  return mergeBookmarks(kept, [...updates.values()], target)
}
