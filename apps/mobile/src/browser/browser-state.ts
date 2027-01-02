import {
  applyBrowserTabGroup,
  browserSearchUrl,
  collectBrowserTabDescendantIds,
  detachBrowserTabFromHierarchy,
  isGroupableBrowserTabItem,
  isNestableBrowserTab,
  nestBrowserTab,
  parseBrowserSearchBang,
  reparentBrowserTabsOnClose,
  unnestBrowserTab,
  type BrowserSearchEngine,
  type BrowserTabGroupColor,
  type CustomBrowserSearchBang,
} from '@dovo/protocol'
import { Schema } from 'effect'
import type { RemoteBrowserTargetRequest } from './browser-remote-target'
import {
  decode,
  mutableStruct,
  mutableArray,
  previewUrl,
  isPrivateBrowserProfile,
  browserTabLifecycleFields,
  wakeBrowserTab,
  settleBrowserTab,
  snoozeBrowserTab,
  browserTabCategory,
  taskDisplayProject,
  type RuntimeOverview,
} from '@dovo/protocol'

const short = Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))
const url = Schema.String.pipe(
  Schema.check(Schema.isMaxLength(4096)),
  Schema.check(Schema.isPattern(/^(?:https?:\/\/[^\s]+)?$/)),
)
const common = {
  ...browserTabLifecycleFields,
  id: short,
  url,
  title: Schema.String.pipe(Schema.check(Schema.isMaxLength(500))),
  folder: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(256)))),
  visitedAt: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  pinned: Schema.optional(Schema.Boolean),
  homeUrl: Schema.optional(url),
  desktopSite: Schema.optional(Schema.Boolean),
  previewOf: Schema.optional(short),
  thread: Schema.optional(mutableStruct({ id: short, runtimeId: short })),
}
const tabSchema = Schema.Union([
  mutableStruct({
    ...common,
    kind: Schema.Literal('local'),
    profileId: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/))),
  }),
  mutableStruct({
    ...common,
    kind: Schema.Literal('remote'),
    profileId: short,
    runtimeId: short,
    remoteTargetId: Schema.optional(short),
  }),
])
export type BrowserTab = Schema.Schema.Type<typeof tabSchema>
export function browserTabSite(tab: BrowserTab) {
  return tab.url ? new URL(tab.url).host.replace(/^www\./, '') : ''
}
export function browserTabProjectName(tab: BrowserTab, overviews: readonly RuntimeOverview[]) {
  return browserTabThreadContext(tab, overviews).project
}
export function browserTabThreadContext(tab: BrowserTab, overviews: readonly RuntimeOverview[]) {
  const link = tab.thread
  if (!link) return { project: '', thread: undefined }
  const workspace = overviews.find((owner) => owner.profile.id === link.runtimeId)?.snapshot
    ?.workspace
  const task = workspace?.tasks.find((entry) => entry.id === link.id)
  const project = task && taskDisplayProject(task, workspace?.repositories ?? [])
  return { project: project && project.kind !== 'scratch' ? project.name : '', thread: task?.title }
}
const bounded = (limit: number) =>
  mutableArray(tabSchema).pipe(Schema.check(Schema.isMaxLength(limit)))
export const browserStateSchema = mutableStruct({
  version: Schema.Literal(1),
  active: short,
  tabs: bounded(100),
  bookmarks: bounded(100),
  history: bounded(200),
  closed: bounded(20),
})
export type BrowserState = Schema.Schema.Type<typeof browserStateSchema>
export const BROWSER_STORAGE_KEY = 'dovo.mobile-browser.v1'
function restorePinHome(tab: BrowserTab): BrowserTab {
  return tab.pinned && !tab.homeUrl && tab.url ? { ...tab, homeUrl: tab.url } : tab
}
export function parseBrowserState(raw: string): BrowserState {
  const value = decode(browserStateSchema, JSON.parse(raw))
  if (
    !value.tabs.length ||
    !value.tabs.some((tab) => tab.id === value.active) ||
    new Set(value.tabs.map((tab) => tab.id)).size !== value.tabs.length
  )
    throw new Error('Saved browser tabs are invalid.')
  for (const tab of [...value.tabs, ...value.bookmarks, ...value.history, ...value.closed]) {
    if (
      !tab.id ||
      (tab.kind === 'remote' && (!tab.runtimeId || !/^[\w-]{1,100}$/.test(tab.profileId)))
    )
      throw new Error('Saved browser source is invalid.')
    if (tab.url) previewUrl(tab.url)
    if (tab.homeUrl) previewUrl(tab.homeUrl)
  }
  return { ...value, tabs: value.tabs.map(restorePinHome) }
}
export function initialBrowserState(id: string): BrowserState {
  return {
    version: 1,
    active: id,
    tabs: [{ id, kind: 'local', profileId: 'device', url: '', title: '', visitedAt: Date.now() }],
    bookmarks: [],
    history: [],
    closed: [],
  }
}
export function persistableBrowserState(state: BrowserState, replacementId: string): BrowserState {
  const keep = (tab: BrowserTab) => !tab.previewOf && !isPrivateBrowserProfile(tab.profileId)
  const tabs = state.tabs.filter(keep).map(restorePinHome)
  const fallback = initialBrowserState(replacementId)
  let selected = state.tabs.find((tab) => tab.id === state.active)
  const seen = new Set<string>()
  while (selected?.previewOf && !seen.has(selected.id)) {
    seen.add(selected.id)
    selected = state.tabs.find((tab) => tab.id === selected?.previewOf)
  }
  return {
    ...state,
    tabs: tabs.length ? tabs : fallback.tabs,
    active: tabs.some((tab) => tab.id === state.active)
      ? state.active
      : (tabs.find((tab) => tab.id === selected?.id)?.id ?? tabs[0]?.id ?? fallback.active),
    bookmarks: state.bookmarks.filter(keep),
    history: state.history.filter(keep),
    closed: state.closed.filter(keep),
  }
}
export const pageKey = (tab: BrowserTab) =>
  JSON.stringify([
    tab.url,
    tab.kind,
    tab.kind === 'remote' ? tab.runtimeId : '',
    tab.profileId,
    tab.kind === 'remote' ? (tab.remoteTargetId ?? '') : '',
  ])
export const recentTabs = (tabs: BrowserTab[]) =>
  tabs
    .filter((tab) => !tab.previewOf)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.visitedAt - a.visitedAt)

export function inactivePreviews(state: BrowserState): BrowserTab[] {
  const retained = new Set<string>()
  let tab = state.tabs.find((tab) => tab.id === state.active)
  while (tab && !retained.has(tab.id)) {
    retained.add(tab.id)
    tab = state.tabs.find((item) => item.id === tab?.previewOf)
  }
  return state.tabs.filter((tab) => tab.previewOf && !retained.has(tab.id))
}
export function promoteTab(
  state: BrowserState,
  id: string,
  options?: { nestUnderOpener?: boolean },
): BrowserState {
  const tab = state.tabs.find((tab) => tab.id === id)
  if (!tab?.previewOf) return state
  const opener = options?.nestUnderOpener
    ? state.tabs.find((item) => item.id === tab.previewOf)
    : undefined
  const canNest =
    !!opener &&
    isNestableBrowserTab(opener) &&
    isPrivateBrowserProfile(opener.profileId) === isPrivateBrowserProfile(tab.profileId)
  const inheritGroup =
    canNest &&
    isGroupableBrowserTabItem(opener) &&
    isGroupableBrowserTabItem({ ...tab, previewOf: undefined }) &&
    opener.groupName?.trim()
  const next: BrowserTab = {
    ...tab,
    previewOf: undefined,
    ...(canNest ? { parentTabId: opener.id } : {}),
    ...(inheritGroup
      ? { groupName: opener.groupName!.trim(), groupColor: opener.groupColor ?? 'blue' }
      : {}),
  }
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? next : tab)),
    history:
      next.url && !isPrivateBrowserProfile(next.profileId)
        ? [next, ...state.history.filter((item) => pageKey(item) !== pageKey(next))].slice(0, 200)
        : state.history,
  }
}
export function togglePinnedTab(state: BrowserState, id: string): BrowserState {
  const target = state.tabs.find((tab) => tab.id === id)
  if (!target) return state
  const baseTabs = target.pinned ? state.tabs : detachBrowserTabFromHierarchy(state.tabs, id)
  return {
    ...state,
    tabs: baseTabs.map((tab) =>
      tab.id === id
        ? {
            ...(tab.pinned ? tab : wakeBrowserTab(tab)),
            pinned: !tab.pinned,
            homeUrl: tab.pinned ? undefined : tab.url,
            previewOf: undefined,
          }
        : tab,
    ),
  }
}
export function toggleDesktopSite(state: BrowserState, id: string): BrowserState {
  const target = state.tabs.find((tab) => tab.id === id)
  if (!target || target.kind !== 'local') return state
  return {
    ...state,
    tabs: state.tabs.map((tab) =>
      tab.id === id ? { ...tab, desktopSite: tab.desktopSite ? undefined : true } : tab,
    ),
  }
}
export function recordPage(
  state: BrowserState,
  id: string,
  page: { url: string; title: string },
): BrowserState {
  const tab = state.tabs.find((tab) => tab.id === id)
  if (!tab || !page.url || !/^https?:\/\//i.test(page.url)) return state
  const url = previewUrl(page.url)
  const next = {
    ...tab,
    url,
    title: page.title.slice(0, 500),
    ...(tab.pinned && !tab.homeUrl ? { homeUrl: tab.url || url } : {}),
    ...(tab.url !== url
      ? { visitedAt: Math.max(Date.now(), ...state.tabs.map((item) => item.visitedAt + 1)) }
      : {}),
  }
  if (next.url.length > 4096) throw new Error('Page address is too long.')
  if (tab.url === next.url && tab.title === next.title) return state
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? next : tab)),
    history:
      tab.previewOf || isPrivateBrowserProfile(tab.profileId)
        ? state.history
        : [next, ...state.history.filter((item) => pageKey(item) !== pageKey(next))].slice(0, 200),
  }
}
export function visitTab(state: BrowserState, id: string, now = Date.now()): BrowserState {
  if (!state.tabs.some((tab) => tab.id === id)) return state
  return {
    ...state,
    active: id,
    tabs: state.tabs.map((tab) =>
      tab.id === id
        ? wakeBrowserTab(tab, now)
        : tab.id === state.active
          ? { ...tab, lastActiveAt: now }
          : tab,
    ),
  }
}
export function addTab(state: BrowserState, tab: BrowserTab): BrowserState {
  if (state.tabs.length >= 100) throw new Error('Close a tab before opening more than 100 tabs.')
  return visitTab({ ...state, tabs: [...state.tabs, tab] }, tab.id)
}
/** Opens a tab of a computer by its Studio ID, or selects and wakes the tab that shows it. */
export function openRemoteTarget(
  state: BrowserState,
  target: RemoteBrowserTargetRequest,
  id: string,
  now = Date.now(),
): BrowserState {
  const bareId = target.browserId.replace(/^(?:desktop|workspace):/i, '')
  const existing = state.tabs.find(
    (tab) =>
      tab.kind === 'remote' &&
      tab.runtimeId === target.runtimeId &&
      (tab.remoteTargetId === target.browserId || tab.id === bareId),
  )
  if (existing) {
    const visited = visitTab(state, existing.id, now)
    return {
      ...visited,
      tabs: visited.tabs.map((tab) => (tab.id === existing.id ? { ...tab, visitedAt: now } : tab)),
    }
  }
  return addTab(state, {
    id,
    kind: 'remote',
    runtimeId: target.runtimeId,
    profileId: 'default',
    remoteTargetId: target.browserId,
    url: '',
    title: target.title ?? '',
    visitedAt: now,
  })
}
/** A saved page opens as a regular tab, even when it was saved while its tab was pinned. */
export function tabFromSavedPage(saved: BrowserTab, id: string, now = Date.now()): BrowserTab {
  return {
    ...saved,
    id,
    folder: undefined,
    parentTabId: undefined,
    pinned: undefined,
    homeUrl: undefined,
    settledAt: undefined,
    snoozedUntil: undefined,
    visitedAt: now,
  }
}
/** A window that a computer page opened. It has its own page, so it never keeps the opener's target. */
export function remotePreviewTab(
  opener: Extract<BrowserTab, { kind: 'remote' }>,
  child: { id: string; url: string },
  now = Date.now(),
): BrowserTab {
  return {
    ...opener,
    id: child.id,
    url: child.url,
    title: '',
    pinned: false,
    homeUrl: undefined,
    // The computer finds a targeted child by its ID, because the opener's profile is unknown here.
    remoteTargetId: opener.remoteTargetId ? `workspace:${child.id}` : undefined,
    visitedAt: now,
    previewOf: opener.id,
  }
}
export function moveBrowserTab(
  state: BrowserState,
  id: string,
  replacementId: string,
  until?: number,
  now = Date.now(),
): BrowserState {
  const source = state.tabs.find((tab) => tab.id === id)
  if (!source) return state
  const tabs = state.tabs.map((tab) =>
    tab.id === id ? (until ? snoozeBrowserTab(tab, until, now) : settleBrowserTab(tab, now)) : tab,
  )
  const moved = { ...state, tabs }
  if (state.active !== id) return moved
  const other = recentTabs(tabs).filter((tab) => tab.id !== id)
  const next = other.find((tab) => browserTabCategory(tab, now) === 'active') ?? other[0]
  if (next) return visitTab(moved, next.id, now)
  const fallback: BrowserTab = {
    ...wakeBrowserTab(source, now),
    id: replacementId,
    url: '',
    title: '',
    folder: undefined,
    parentTabId: undefined,
    groupName: undefined,
    groupColor: undefined,
    pinned: false,
    homeUrl: undefined,
    desktopSite: undefined,
    previewOf: undefined,
    visitedAt: now,
    profileId: isPrivateBrowserProfile(source.profileId)
      ? source.kind === 'local'
        ? 'device'
        : 'default'
      : source.profileId,
  }
  return addTab(moved, fallback)
}
export function closeTab(state: BrowserState, id: string, replacementId: string): BrowserState {
  const closed = state.tabs.find((tab) => tab.id === id)
  if (!closed || closed.pinned) return state
  const tabs = reparentBrowserTabsOnClose(state.tabs, id).filter((tab) => tab.id !== id)
  const fallback = initialBrowserState(replacementId).tabs[0]
  const next = {
    ...state,
    tabs: tabs.length ? tabs : [fallback],
    active:
      state.active === id
        ? (tabs.find((tab) => tab.id === closed.previewOf)?.id ??
          tabs.find((tab) => tab.id === closed.parentTabId)?.id ??
          recentTabs(tabs)[0]?.id ??
          fallback.id)
        : state.active,
    closed:
      closed.previewOf || isPrivateBrowserProfile(closed.profileId)
        ? state.closed
        : [closed, ...state.closed].slice(0, 20),
  }
  return next.active === state.active ? next : visitTab(next, next.active)
}

export function closeTabWithDescendants(
  state: BrowserState,
  id: string,
  replacementId: string,
): BrowserState {
  const root = state.tabs.find((tab) => tab.id === id)
  if (!root || root.pinned) return state
  const descendants = collectBrowserTabDescendantIds(state.tabs, id)
  let next = state
  for (let index = descendants.length - 1; index >= 0; index -= 1) {
    next = closeTab(next, descendants[index]!, replacementId)
  }
  return closeTab(next, id, replacementId)
}

export function nestBrowserTabInState(
  state: BrowserState,
  tabId: string,
  parentTabId: string,
): BrowserState {
  const tabs = nestBrowserTab(state.tabs, tabId, parentTabId)
  if (tabs.every((tab, index) => tab === state.tabs[index])) return state
  return { ...state, tabs }
}

export function unnestBrowserTabInState(
  state: BrowserState,
  tabId: string,
  mode: 'root' | 'parent' = 'root',
): BrowserState {
  const tabs = unnestBrowserTab(state.tabs, tabId, mode)
  if (tabs.every((tab, index) => tab === state.tabs[index])) return state
  return { ...state, tabs }
}

export function openNestedTabInState(
  state: BrowserState,
  parentTabId: string,
  id: string,
  now = Date.now(),
): BrowserState {
  const parent = state.tabs.find((tab) => tab.id === parentTabId)
  if (!parent || !isNestableBrowserTab(parent)) return state
  const inheritGroup = isGroupableBrowserTabItem(parent) && parent.groupName?.trim()
  const child: BrowserTab =
    parent.kind === 'remote'
      ? {
          id,
          kind: 'remote',
          runtimeId: parent.runtimeId,
          profileId: parent.profileId,
          url: '',
          title: '',
          visitedAt: now,
          parentTabId: parent.id,
          ...(inheritGroup
            ? { groupName: parent.groupName!.trim(), groupColor: parent.groupColor ?? 'blue' }
            : {}),
        }
      : {
          id,
          kind: 'local',
          profileId: parent.profileId,
          url: '',
          title: '',
          visitedAt: now,
          parentTabId: parent.id,
          ...(inheritGroup
            ? { groupName: parent.groupName!.trim(), groupColor: parent.groupColor ?? 'blue' }
            : {}),
        }
  return addTab(state, child)
}
export function toggleBookmark(state: BrowserState, tab: BrowserTab): BrowserState {
  if (tab.previewOf || isPrivateBrowserProfile(tab.profileId)) return state
  const exists = state.bookmarks.some((item) => pageKey(item) === pageKey(tab))
  if (!exists && state.bookmarks.length >= 100)
    throw new Error('Remove a bookmark before saving more than 100 pages.')
  const {
    groupName: _groupName,
    groupColor: _groupColor,
    parentTabId: _parentTabId,
    ...bookmark
  } = tab
  const existingIds = new Set(state.bookmarks.map((item) => item.id))
  let bookmarkId = bookmark.id
  if (!exists && existingIds.has(bookmarkId)) {
    let suffix = 1
    while (existingIds.has(`${bookmark.id}-bm-${suffix}`)) suffix++
    bookmarkId = `${bookmark.id}-bm-${suffix}`
  }
  return {
    ...state,
    bookmarks: exists
      ? state.bookmarks.filter((item) => pageKey(item) !== pageKey(tab))
      : [...state.bookmarks, { ...bookmark, id: bookmarkId }],
  }
}

export const BROWSER_TAB_GROUP_COLORS = ['blue', 'green', 'purple', 'orange'] as const
export const BROWSER_TAB_GROUP_COLOR_HEX: Record<BrowserTabGroupColor, string> = {
  blue: '#3b82f6',
  green: '#22c55e',
  purple: '#a855f7',
  orange: '#f97316',
}
export const BROWSER_HISTORY_RANGE_HOURS = [0, 1, 24, 168, 672] as const
export type BrowserHistoryRangeHours = (typeof BROWSER_HISTORY_RANGE_HOURS)[number]

export function isGroupableBrowserTab(tab: BrowserTab): boolean {
  return !tab.pinned && !tab.previewOf && !isPrivateBrowserProfile(tab.profileId)
}

export function normalizeTabGroupName(name: string): string {
  return name.trim().slice(0, 60)
}

export function normalizeBookmarkFolder(folder: string): string {
  return folder.trim().slice(0, 256)
}

function withoutBookmarkFolder(tab: BrowserTab): BrowserTab {
  if (tab.folder === undefined) return tab
  const { folder: _folder, ...rest } = tab
  return rest
}

/** Group or ungroup regular tabs while preserving pinned, preview, profile, and private boundaries. */
export function applyTabGroup(
  state: BrowserState,
  ids: ReadonlySet<string>,
  name: string,
  color: BrowserTabGroupColor,
  options?: { includeDescendants?: boolean },
): BrowserState {
  const tabs = applyBrowserTabGroup(state.tabs, ids, name, color, options)
  if (tabs.every((tab, index) => tab === state.tabs[index])) return state
  return { ...state, tabs }
}

export type RemovedTabGroupSnapshot = {
  entries: ReadonlyArray<{
    tabId: string
    groupName: string
    groupColor: BrowserTabGroupColor
  }>
  label: string
}

/** Ungroup matching tabs without closing them and return a snapshot to restore their groups. */
export function ungroupBrowserTabs(
  state: BrowserState,
  ids: ReadonlySet<string>,
  label?: string,
): { state: BrowserState; undo: RemovedTabGroupSnapshot | null } {
  const entries: Array<{ tabId: string; groupName: string; groupColor: BrowserTabGroupColor }> = []
  for (const tab of state.tabs) {
    if (ids.has(tab.id) && isGroupableBrowserTab(tab) && tab.groupName?.trim()) {
      entries.push({
        tabId: tab.id,
        groupName: tab.groupName.trim(),
        groupColor: tab.groupColor ?? 'blue',
      })
    }
  }
  if (!entries.length) return { state, undo: null }
  const next = applyTabGroup(state, new Set(entries.map((entry) => entry.tabId)), '', 'blue')
  const uniqueNames = [...new Set(entries.map((entry) => entry.groupName))]
  return {
    state: next,
    undo: {
      entries,
      label: label ?? (uniqueNames.length === 1 ? uniqueNames[0]! : `${entries.length} tabs`),
    },
  }
}

/** Remove one named group reversibly; all member tabs stay open with their computer and profile. */
export function removeTabGroup(
  state: BrowserState,
  name: string,
): { state: BrowserState; undo: RemovedTabGroupSnapshot | null } {
  const target = normalizeTabGroupName(name)
  if (!target) return { state, undo: null }
  const ids = new Set(
    state.tabs
      .filter((tab) => isGroupableBrowserTab(tab) && tab.groupName?.trim() === target)
      .map((tab) => tab.id),
  )
  return ungroupBrowserTabs(state, ids, target)
}

/** Re-apply a previously removed group snapshot to still-open, groupable tabs. */
export function restoreRemovedTabGroup(
  state: BrowserState,
  undo: RemovedTabGroupSnapshot,
): BrowserState {
  const byId = new Map(undo.entries.map((entry) => [entry.tabId, entry]))
  let changed = false
  const tabs = state.tabs.map((tab) => {
    const saved = byId.get(tab.id)
    if (!saved || !isGroupableBrowserTab(tab)) return tab
    if (tab.groupName === saved.groupName && tab.groupColor === saved.groupColor) return tab
    changed = true
    return { ...tab, groupName: saved.groupName, groupColor: saved.groupColor }
  })
  return changed ? { ...state, tabs } : state
}

/** Return duplicate regular tab IDs that share an exact URL, computer, and profile. */
export function duplicateTabIds(tabs: readonly BrowserTab[]): Set<string> {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const tab of tabs) {
    if (!isGroupableBrowserTab(tab) || !tab.url) continue
    const key = pageKey(tab)
    if (seen.has(key)) duplicates.add(tab.id)
    else seen.add(key)
  }
  return duplicates
}

/** Partition regular tabs into ordered named groups and ungrouped tabs, keeping private tabs ungrouped. */
export function partitionGroupedTabs(tabs: readonly BrowserTab[]): {
  namedGroups: Array<{ name: string; color: BrowserTabGroupColor; items: BrowserTab[] }>
  ungrouped: BrowserTab[]
} {
  const groups = new Map<
    string,
    { name: string; color: BrowserTabGroupColor; items: BrowserTab[] }
  >()
  const ungrouped: BrowserTab[] = []
  for (const tab of tabs) {
    const name = isGroupableBrowserTab(tab) ? tab.groupName?.trim() : ''
    if (name) {
      const existing = groups.get(name)
      if (existing) existing.items.push(tab)
      else groups.set(name, { name, color: tab.groupColor ?? 'blue', items: [tab] })
    } else {
      ungrouped.push(tab)
    }
  }
  return { namedGroups: [...groups.values()], ungrouped }
}

/** Move a bookmark to a folder or back to the root when blank, preserving its exact source profile. */
export function moveBookmarkFolder(
  state: BrowserState,
  tab: BrowserTab,
  folder: string,
): BrowserState {
  if (isPrivateBrowserProfile(tab.profileId)) return state
  const normalized = normalizeBookmarkFolder(folder)
  const key = pageKey(tab)
  let changed = false
  const bookmarks = state.bookmarks.map((item) => {
    if (pageKey(item) !== key) return item
    const next = normalized ? { ...item, folder: normalized } : withoutBookmarkFolder(item)
    if (next.folder !== item.folder) {
      changed = true
      return next
    }
    return item
  })
  return changed ? { ...state, bookmarks } : state
}

export function sameBrowserProfileSource(a: BrowserTab, b: BrowserTab): boolean {
  if (a.profileId !== b.profileId) return false
  if (a.kind === 'remote' && b.kind === 'remote') return a.runtimeId === b.runtimeId
  return a.kind === b.kind
}

/** Save open regular tabs matching the target tab's computer and profile into bookmarks. */
export function saveProfileTabsAsBookmarks(
  state: BrowserState,
  target: BrowserTab,
  folder = '',
): { state: BrowserState; added: number } {
  if (target.previewOf || isPrivateBrowserProfile(target.profileId))
    throw new Error('Choose a regular browser profile.')
  const normalizedFolder = normalizeBookmarkFolder(folder)
  const seen = new Set(state.bookmarks.map(pageKey))
  const added: BrowserTab[] = []
  for (const tab of state.tabs) {
    if (
      tab.previewOf ||
      isPrivateBrowserProfile(tab.profileId) ||
      !tab.url ||
      !sameBrowserProfileSource(tab, target)
    )
      continue
    const key = pageKey(tab)
    if (seen.has(key)) continue
    seen.add(key)
    const {
      groupName: _groupName,
      groupColor: _groupColor,
      parentTabId: _parentTabId,
      settledAt: _settledAt,
      snoozedUntil: _snoozedUntil,
      pinned: _pinned,
      homeUrl: _homeUrl,
      previewOf: _previewOf,
      folder: _folder,
      ...base
    } = tab
    added.push(normalizedFolder ? { ...base, folder: normalizedFolder } : base)
  }
  if (!added.length) return { state, added: 0 }
  if (state.bookmarks.length + added.length > 100)
    throw new Error('Remove a bookmark before saving more than 100 pages.')
  return {
    state: { ...state, bookmarks: [...state.bookmarks, ...added] },
    added: added.length,
  }
}

/** Clear visit history across all time or since a timestamp while keeping bookmarks and closed tabs. */
export function clearBrowserHistory(state: BrowserState, since?: number): BrowserState {
  if (since === undefined) return state.history.length ? { ...state, history: [] } : state
  if (!Number.isFinite(since)) return state
  const history = state.history.filter((tab) => tab.visitedAt < since)
  return history.length === state.history.length ? state : { ...state, history }
}
/** Explicit HTTP and localhost retain their meaning on the selected computer. */
export function browserAddress(
  input: string,
  search?: BrowserSearchEngine,
  customBangs?: readonly CustomBrowserSearchBang[],
): string {
  const value = input.trim()
  if (!value) throw new Error('Enter an address or search terms.')
  if (value.length > 4096) throw new Error('Address or search is too long.')
  const hostPort =
    /^[^\s/:]+:\d+(?:[/?#]|$)/.test(value) &&
    !/^(?:javascript|data|file|vbscript|about|blob|intent|ftp):/i.test(value)
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !hostPort) return previewUrl(value)
  const host = value.split(/[/?#]/, 1)[0] ?? ''
  if (
    !/\s/.test(value) &&
    (host.includes('.') ||
      host === 'localhost' ||
      host.startsWith('localhost:') ||
      host.startsWith('[') ||
      hostPort)
  ) {
    const local =
      /^(?:localhost|[^.]+\.local|[^.]+\.lan)(?::|$)/i.test(host) ||
      /^\d{1,3}(?:\.\d{1,3}){3}(?::|$)/.test(host) ||
      host.startsWith('[') ||
      hostPort
    return previewUrl(`${local ? 'http' : 'https'}://${value}`)
  }
  const bang = parseBrowserSearchBang(value, customBangs)
  if (bang) return bang.url
  return browserSearchUrl(value, search)
}
export type BrowserSelection = { text: string; url: string; title: string }
export function appendBrowserDraft(draft: string, selection: BrowserSelection) {
  const source = `${selection.title || 'Browser page'}\n${selection.url}`
  const quote = selection.text
    ? `\n\n${selection.text
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join('\n')}`
    : ''
  return [draft, source + quote].filter(Boolean).join('\n\n')
}

/** Page-created tabs retain the native page and open as a temporary preview of their opener. */
export function adoptNativeTab(
  state: BrowserState,
  page: {
    tabId: string
    profileId: string
    url: string | null
    title: string
    openerTabId?: string | null
  },
  now = Date.now(),
): BrowserState {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(page.tabId) || !/^[A-Za-z0-9_-]{1,64}$/.test(page.profileId))
    throw new Error('Invalid native tab identity.')
  const existing = state.tabs.find((tab) => tab.id === page.tabId)
  if (existing) return state
  if (state.tabs.length >= 100) throw new Error('Close a tab before opening more than 100 tabs.')
  const tab: BrowserTab = {
    id: page.tabId,
    kind: 'local',
    profileId: page.profileId,
    url: page.url && /^https?:\/\//i.test(page.url) ? previewUrl(page.url) : '',
    title: page.title.slice(0, 500),
    visitedAt: now,
    previewOf:
      page.openerTabId && state.tabs.some((tab) => tab.id === page.openerTabId)
        ? page.openerTabId
        : undefined,
  }
  if (tab.url.length > 4096) throw new Error('Page address is too long.')
  return { ...state, tabs: [...state.tabs, tab], active: tab.previewOf ? tab.id : state.active }
}

/** Return the adjacent active (non-preview, non-snoozed, non-settled) tab for horizontal bar swipes. */
export function adjacentActiveBrowserTab(
  tabs: readonly BrowserTab[],
  activeId: string,
  direction: 'prev' | 'next',
  now = Date.now(),
): BrowserTab | undefined {
  const activeTabs = tabs.filter(
    (tab) => !tab.previewOf && browserTabCategory(tab, now) === 'active',
  )
  const index = activeTabs.findIndex((tab) => tab.id === activeId)
  if (index === -1) return undefined
  const targetIndex = direction === 'next' ? index + 1 : index - 1
  return activeTabs[targetIndex]
}

export type BrowserTargetThread = {
  readonly runtimeId: string
  readonly runtimeName: string
  readonly taskId: string
  readonly title: string
  readonly updatedAt: string
}

function browserThreadUpdatedAtKey(value: string | number | null | undefined): string {
  if (typeof value === 'number') return String(value).padStart(20, '0')
  return value ?? ''
}

/** Return the most recently updated non-archived connected threads for one-tap browser sharing. */
export function recentBrowserTargetThreads(
  overviews: readonly RuntimeOverview[],
  limit = 3,
): BrowserTargetThread[] {
  const candidates: BrowserTargetThread[] = []
  for (const entry of overviews) {
    if (!entry.connected || entry.unauthorized) continue
    for (const task of entry.snapshot?.workspace.tasks ?? []) {
      if (task.archived || task.archivedAt || task.example || task.bot || task.botJob) continue
      if (task.delegation?.parentTaskId) continue
      candidates.push({
        runtimeId: entry.profile.id,
        runtimeName: entry.profile.name,
        taskId: task.id,
        title: task.title.trim() || 'Untitled thread',
        updatedAt: browserThreadUpdatedAtKey(task.updatedAt),
      })
    }
  }
  candidates.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return candidates.slice(0, limit)
}
