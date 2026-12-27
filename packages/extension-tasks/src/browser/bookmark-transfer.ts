import {
  browserWebLink as bookmarkLink,
  isPrivateBrowserProfile,
  randomUUID,
  type BrowserLink,
  type BrowserTabGroupColor,
} from '@dovo/protocol'
import { bookmarkLimit, browserPageKey, visitLimit, type BrowserTab } from './shared-browser-tabs'

export type BookmarkLink = BrowserLink
export type BrowserHistoryEntry = {
  url: string
  title: string
  visitedAt?: number
}
export type RestorableBrowserLink = BookmarkLink & {
  pinned?: boolean
  homeUrl?: string
  groupName?: string
  groupColor?: BrowserTabGroupColor
}
export const tabLimit = 100

export function normalizeBrowserTabGroupColor(color?: string): BrowserTabGroupColor {
  switch (color?.trim().toLowerCase()) {
    case 'green':
      return 'green'
    case 'purple':
    case 'pink':
      return 'purple'
    case 'orange':
    case 'red':
    case 'yellow':
      return 'orange'
    case 'blue':
    case 'cyan':
    default:
      return 'blue'
  }
}

export function profileLinks(tabs: readonly BrowserTab[], target: BrowserTab): BookmarkLink[] {
  return tabs.flatMap((tab) => {
    if (
      tab.previewOf ||
      isPrivateBrowserProfile(tab.profileId) ||
      tab.profileId !== target.profileId ||
      tab.kind !== target.kind ||
      (target.kind === 'remote' && tab.runtimeId !== target.runtimeId)
    )
      return []
    return bookmarkLink(tab) ?? []
  })
}

export function readBookmarkHtml(html: string) {
  // A template never fetches icons or loads frames from an imported file.
  const template = document.createElement('template')
  template.innerHTML = html
  const anchors = template.content.querySelectorAll('a[href]')
  if (anchors.length > bookmarkLimit)
    throw new Error('Choose a file with up to ' + bookmarkLimit + ' links.')
  const links: BookmarkLink[] = []
  for (const anchor of anchors) {
    const folders: string[] = []
    let parent = anchor.closest('dl')
    while (parent && folders.length < 20) {
      const heading = parent.previousElementSibling
      if (heading?.matches('h3') && heading.textContent)
        folders.unshift(heading.textContent.trim().replaceAll('/', '∕'))
      parent = parent.parentElement?.closest('dl') ?? null
    }
    const link = bookmarkLink({
      url: anchor.getAttribute('href') ?? '',
      title: anchor.textContent ?? '',
      folder: folders.join('/'),
    })
    if (link) links.push(link)
  }
  return { links, skipped: anchors.length - links.length }
}

function escapeHtml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export function bookmarkHtml(links: readonly BookmarkLink[]) {
  const output = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ]
  let folders: string[] = []
  for (const link of [...links].sort((a, b) => (a.folder ?? '').localeCompare(b.folder ?? ''))) {
    const path = link.folder?.split('/').filter(Boolean) ?? []
    let common = 0
    while (common < folders.length && folders[common] === path[common]) common++
    for (let i = common; i < folders.length; i++) output.push('</DL><p>')
    for (const name of path.slice(common))
      output.push('<DT><H3>' + escapeHtml(name) + '</H3>', '<DL><p>')
    folders = path
    output.push('<DT><A HREF="' + escapeHtml(link.url) + '">' + escapeHtml(link.title) + '</A>')
  }
  return [...output, ...folders.map(() => '</DL><p>'), '</DL><p>'].join('\n')
}

function newProfileLinks(
  existing: readonly BrowserTab[],
  links: readonly BookmarkLink[],
  target: BrowserTab,
) {
  if (isPrivateBrowserProfile(target.profileId))
    throw new Error('Choose a regular browser profile.')
  const seen = new Set(existing.map(browserPageKey))
  const added: BrowserTab[] = []
  for (const entry of links) {
    const link = bookmarkLink(entry)
    if (!link) continue
    const tab: BrowserTab = {
      ...link,
      id: randomUUID(),
      profileId: target.profileId,
      kind: target.kind,
      runtimeId: target.runtimeId,
    }
    const key = browserPageKey(tab)
    if (seen.has(key)) continue
    added.push(tab)
    seen.add(key)
  }
  return added
}

export function mergeBookmarks(
  existing: readonly BrowserTab[],
  links: readonly BookmarkLink[],
  target: BrowserTab,
) {
  const added = newProfileLinks(existing, links, target)
  if (existing.length + added.length > bookmarkLimit)
    throw new Error(
      'This import would exceed the ' + bookmarkLimit + ' bookmark limit. No bookmarks were added.',
    )
  return [...existing, ...added]
}

function resolveSyncedProfileId(profileId: string | undefined, fallbackProfileId: string): string {
  if (profileId && !isPrivateBrowserProfile(profileId)) return profileId
  if (!isPrivateBrowserProfile(fallbackProfileId)) return fallbackProfileId
  return 'default'
}

/**
 * Applies folder-synced bookmarks while preserving each bookmark's stable ID, profile,
 * and remote edits instead of reminting IDs or reassigning profiles.
 */
export function applySyncedBookmarks(
  existing: readonly BrowserTab[],
  incoming: readonly BrowserTab[],
  removedIds: readonly string[],
  fallbackTarget: Pick<BrowserTab, 'profileId' | 'kind' | 'runtimeId'>,
): BrowserTab[] {
  const removedSet = new Set(removedIds)
  const next = existing.filter((item) => !removedSet.has(item.id))
  for (const item of incoming) {
    if (!item.id || removedSet.has(item.id)) continue
    const link = bookmarkLink(item)
    if (!link) continue
    const kind = item.kind === 'remote' ? 'remote' : 'web'
    const profileId = resolveSyncedProfileId(item.profileId, fallbackTarget.profileId)
    const runtimeId = item.runtimeId ?? (kind === 'remote' ? fallbackTarget.runtimeId : undefined)
    const synced: BrowserTab = {
      ...item,
      ...link,
      id: item.id,
      kind,
      profileId,
      ...(runtimeId !== undefined ? { runtimeId } : {}),
    }
    const byIdIndex = next.findIndex((entry) => entry.id === synced.id)
    if (byIdIndex >= 0) {
      next[byIdIndex] = { ...next[byIdIndex], ...synced }
      continue
    }
    const syncedKey = browserPageKey(synced)
    const byKeyIndex = next.findIndex((entry) => browserPageKey(entry) === syncedKey)
    if (byKeyIndex >= 0) {
      next[byKeyIndex] = { ...next[byKeyIndex], ...synced }
      continue
    }
    if (next.length < bookmarkLimit) {
      next.push(synced)
    }
  }
  return next
}

/**
 * Applies folder-synced pinned tabs while updating existing pins in place (matching by ID
 * or page key) so remote edits to homeUrl, title, url, or profile are never dropped.
 */
export function applySyncedPins(
  existingTabs: readonly BrowserTab[],
  incomingPins: readonly BrowserTab[],
  removedPinIds: readonly string[],
  fallbackTarget: Pick<BrowserTab, 'profileId' | 'kind' | 'runtimeId'>,
): BrowserTab[] {
  const removedSet = new Set(removedPinIds)
  const next = existingTabs.map((tab) =>
    removedSet.has(tab.id) && tab.pinned ? { ...tab, pinned: false } : tab,
  )
  for (const pin of incomingPins) {
    if (!pin.id || removedSet.has(pin.id)) continue
    const link = bookmarkLink(pin)
    if (!link) continue
    const homeLink = pin.homeUrl ? bookmarkLink({ url: pin.homeUrl, title: pin.title }) : null
    const kind = pin.kind === 'remote' ? 'remote' : 'web'
    const profileId = resolveSyncedProfileId(pin.profileId, fallbackTarget.profileId)
    const runtimeId = pin.runtimeId ?? (kind === 'remote' ? fallbackTarget.runtimeId : undefined)
    const homeUrl = homeLink?.url ?? link.url
    const syncedPin: BrowserTab = {
      ...pin,
      url: link.url,
      title: link.title,
      id: pin.id,
      kind,
      profileId,
      pinned: true,
      homeUrl,
      ...(runtimeId !== undefined ? { runtimeId } : {}),
    }
    const byIdIndex = next.findIndex((tab) => tab.id === pin.id)
    if (byIdIndex >= 0) {
      next[byIdIndex] = { ...next[byIdIndex]!, ...syncedPin }
      continue
    }
    const pinKey = browserPageKey(syncedPin)
    const byKeyIndex = next.findIndex((tab) => tab.pinned && browserPageKey(tab) === pinKey)
    if (byKeyIndex >= 0) {
      next[byKeyIndex] = { ...next[byKeyIndex]!, ...syncedPin }
      continue
    }
    next.push(syncedPin)
  }
  return next
}

export function mergeBrowserHistory(
  existing: readonly BrowserTab[],
  entries: readonly BrowserHistoryEntry[],
  target: BrowserTab,
  now = Date.now(),
): {
  visits: BrowserTab[]
  added: number
  skippedDuplicates: number
  truncated: number
} {
  if (isPrivateBrowserProfile(target.profileId))
    throw new Error('Choose a regular browser profile.')
  const seen = new Set(existing.map(browserPageKey))
  const candidates: BrowserTab[] = []
  let skippedDuplicates = 0
  for (const entry of entries) {
    const link = bookmarkLink({ url: entry.url, title: entry.title })
    if (!link) continue
    const visitedAt =
      typeof entry.visitedAt === 'number' && Number.isFinite(entry.visitedAt) && entry.visitedAt > 0
        ? Math.floor(entry.visitedAt)
        : now
    const tab: BrowserTab = {
      id: randomUUID(),
      url: link.url,
      title: link.title,
      profileId: target.profileId,
      kind: target.kind,
      ...(target.runtimeId !== undefined ? { runtimeId: target.runtimeId } : {}),
      visitedAt,
    }
    const key = browserPageKey(tab)
    if (seen.has(key)) {
      skippedDuplicates++
      continue
    }
    seen.add(key)
    candidates.push(tab)
  }
  candidates.sort((a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0))
  const keptExisting = existing.slice(0, visitLimit)
  const capacity = Math.max(0, visitLimit - keptExisting.length)
  const accepted = candidates.slice(0, capacity)
  const truncated = candidates.length - accepted.length
  const visits = [...keptExisting, ...accepted].sort(
    (a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0),
  )
  return {
    visits,
    added: accepted.length,
    skippedDuplicates,
    truncated,
  }
}

export function restoredLinkTabs(
  existing: readonly BrowserTab[],
  links: readonly RestorableBrowserLink[],
  target: BrowserTab,
  now: number,
) {
  if (isPrivateBrowserProfile(target.profileId))
    throw new Error('Choose a regular browser profile.')
  const seen = new Set(existing.map(browserPageKey))
  const added: BrowserTab[] = []
  for (const entry of links) {
    const link = bookmarkLink(entry)
    if (!link) continue
    const pinned = entry.pinned === true
    const homeUrl = pinned
      ? (bookmarkLink({ url: entry.homeUrl ?? link.url, title: '' })?.url ?? link.url)
      : undefined
    const groupName = !pinned ? entry.groupName?.trim().slice(0, 60) || undefined : undefined
    const groupColor = groupName ? normalizeBrowserTabGroupColor(entry.groupColor) : undefined
    const tab: BrowserTab = {
      url: link.url,
      title: link.title,
      id: randomUUID(),
      profileId: target.profileId,
      kind: target.kind,
      runtimeId: target.runtimeId,
      lastActiveAt: now,
      ...(pinned ? { pinned: true, homeUrl } : {}),
      ...(groupName ? { groupName, groupColor } : {}),
    }
    const key = browserPageKey(tab)
    if (seen.has(key)) continue
    added.push(tab)
    seen.add(key)
  }
  if (existing.length + added.length > tabLimit)
    throw new Error('This would exceed the ' + tabLimit + ' tab limit. No tabs were opened.')
  return added
}
