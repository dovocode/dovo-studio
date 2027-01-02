import { isPrivateBrowserProfile } from '../runtime/previews/browser-profiles.js'
import type { BrowserTabGroupColor } from '../runtime/previews/browser-tab-lifecycle.js'

export const BROWSER_TAB_MAX_NEST_DEPTH = 6

export type BrowserTabHierarchyItem = {
  id: string
  parentTabId?: string
  groupName?: string
  groupColor?: BrowserTabGroupColor
  pinned?: boolean
  previewOf?: string
  detached?: string
  profileId?: string
}

export type BrowserTabTreeRow<T extends BrowserTabHierarchyItem> = {
  tab: T
  depth: number
  parentTabId?: string
  hasChildren: boolean
  childCount: number
  collapsed: boolean
}

export type BrowserTabGroupBucket<T extends BrowserTabHierarchyItem> = {
  name: string
  color: BrowserTabGroupColor
  tabs: T[]
  rows: BrowserTabTreeRow<T>[]
}

export type BrowserTabGroupPartition<T extends BrowserTabHierarchyItem> = {
  namedGroups: BrowserTabGroupBucket<T>[]
  ungrouped: T[]
  ungroupedRows: BrowserTabTreeRow<T>[]
}

export type BrowserTabGroupSummary = {
  name: string
  color: BrowserTabGroupColor
  count: number
}

function isPrivateItem(tab: BrowserTabHierarchyItem): boolean {
  return Boolean(tab.profileId && isPrivateBrowserProfile(tab.profileId))
}

export function normalizeBrowserTabGroupName(name: string): string {
  return name.trim().slice(0, 60)
}

export function isNestableBrowserTab(tab: BrowserTabHierarchyItem): boolean {
  return !tab.pinned && !tab.previewOf && !tab.detached
}

export function isGroupableBrowserTabItem(tab: BrowserTabHierarchyItem): boolean {
  return !tab.pinned && !tab.previewOf && !tab.detached && !isPrivateItem(tab)
}

function hasValidParentLink<T extends BrowserTabHierarchyItem>(
  child: T,
  parent: T | undefined,
): parent is T {
  if (!parent || parent.id === child.id) return false
  if (!isNestableBrowserTab(child) || !isNestableBrowserTab(parent)) return false
  return isPrivateItem(child) === isPrivateItem(parent)
}

function resolveSafeParentMap<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
): Map<string, string> {
  const byId = new Map<string, T>()
  for (const tab of tabs) byId.set(tab.id, tab)

  const parentById = new Map<string, string>()
  for (const tab of tabs) {
    if (!tab.parentTabId) continue
    const directParent = byId.get(tab.parentTabId)
    if (!hasValidParentLink(tab, directParent)) continue

    // Walk upward to reject cycles before linking.
    const visited = new Set<string>([tab.id])
    let cursor: T | undefined = directParent
    let createsCycle = false
    while (cursor) {
      if (visited.has(cursor.id)) {
        createsCycle = true
        break
      }
      visited.add(cursor.id)
      const nextParent: T | undefined = cursor.parentTabId
        ? byId.get(cursor.parentTabId)
        : undefined
      if (!hasValidParentLink(cursor, nextParent)) break
      cursor = nextParent
    }
    if (!createsCycle) parentById.set(tab.id, directParent.id)
  }
  return parentById
}

export function browserTabAncestorIds<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
): string[] {
  const parentById = resolveSafeParentMap(tabs)
  const ancestors: string[] = []
  const visited = new Set<string>([tabId])
  let current = parentById.get(tabId)
  while (current && !visited.has(current)) {
    ancestors.push(current)
    visited.add(current)
    current = parentById.get(current)
  }
  return ancestors
}

export function collectBrowserTabDescendantIds<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
): string[] {
  const parentById = resolveSafeParentMap(tabs)
  const childrenByParent = new Map<string, string[]>()
  for (const tab of tabs) {
    const parentId = parentById.get(tab.id)
    if (!parentId) continue
    const list = childrenByParent.get(parentId)
    if (list) list.push(tab.id)
    else childrenByParent.set(parentId, [tab.id])
  }

  const descendants: string[] = []
  const visited = new Set<string>([tabId])
  const visit = (id: string) => {
    const children = childrenByParent.get(id)
    if (!children) return
    for (const childId of children) {
      if (visited.has(childId)) continue
      visited.add(childId)
      descendants.push(childId)
      visit(childId)
    }
  }
  visit(tabId)
  return descendants
}

function subtreeMaxHeight<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
): number {
  const parentById = resolveSafeParentMap(tabs)
  const childrenByParent = new Map<string, string[]>()
  for (const tab of tabs) {
    const parentId = parentById.get(tab.id)
    if (!parentId) continue
    const list = childrenByParent.get(parentId)
    if (list) list.push(tab.id)
    else childrenByParent.set(parentId, [tab.id])
  }

  const visited = new Set<string>()
  const height = (id: string): number => {
    if (visited.has(id)) return 0
    visited.add(id)
    const children = childrenByParent.get(id)
    if (!children?.length) return 0
    let maxChild = 0
    for (const childId of children) {
      maxChild = Math.max(maxChild, 1 + height(childId))
    }
    return maxChild
  }
  return height(tabId)
}

export function canNestBrowserTabUnder<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
  parentTabId: string,
  maxDepth = BROWSER_TAB_MAX_NEST_DEPTH,
): boolean {
  const child = tabs.find((tab) => tab.id === tabId)
  const parent = tabs.find((tab) => tab.id === parentTabId)
  if (!child || !hasValidParentLink(child, parent)) return false
  const descendants = new Set(collectBrowserTabDescendantIds(tabs, tabId))
  if (descendants.has(parentTabId)) return false
  const parentDepth = browserTabAncestorIds(tabs, parentTabId).length
  const childHeight = subtreeMaxHeight(tabs, tabId)
  return parentDepth + 1 + childHeight <= maxDepth
}

function clearGroupFields<T extends BrowserTabHierarchyItem>(tab: T): T {
  if (tab.groupName === undefined && tab.groupColor === undefined) return tab
  const next = { ...tab }
  delete next.groupName
  delete next.groupColor
  return next
}

function clearParentField<T extends BrowserTabHierarchyItem>(tab: T): T {
  if (tab.parentTabId === undefined) return tab
  const next = { ...tab }
  delete next.parentTabId
  return next
}

export function nestBrowserTab<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
  parentTabId: string,
  maxDepth = BROWSER_TAB_MAX_NEST_DEPTH,
): T[] {
  if (!canNestBrowserTabUnder(tabs, tabId, parentTabId, maxDepth)) return [...tabs]
  const parent = tabs.find((tab) => tab.id === parentTabId)
  if (!parent) return [...tabs]

  const subtreeIds = new Set<string>([tabId, ...collectBrowserTabDescendantIds(tabs, tabId)])
  const parentGroupName = isGroupableBrowserTabItem(parent)
    ? normalizeBrowserTabGroupName(parent.groupName ?? '')
    : ''
  const parentGroupColor: BrowserTabGroupColor | undefined = parentGroupName
    ? (parent.groupColor ?? 'blue')
    : undefined

  let changed = false
  const next = tabs.map((tab) => {
    if (!subtreeIds.has(tab.id)) return tab
    let updated = tab
    if (tab.id === tabId && tab.parentTabId !== parentTabId) {
      updated = { ...updated, parentTabId }
      changed = true
    }
    if (isGroupableBrowserTabItem(updated)) {
      if (parentGroupName) {
        if (updated.groupName !== parentGroupName || updated.groupColor !== parentGroupColor) {
          updated = { ...updated, groupName: parentGroupName, groupColor: parentGroupColor }
          changed = true
        }
      } else if (updated.groupName !== undefined || updated.groupColor !== undefined) {
        updated = clearGroupFields(updated)
        changed = true
      }
    }
    return updated
  })
  return changed ? next : [...tabs]
}

export function unnestBrowserTab<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
  mode: 'root' | 'parent' = 'root',
): T[] {
  const target = tabs.find((tab) => tab.id === tabId)
  if (!target?.parentTabId) return [...tabs]
  const nextParentId =
    mode === 'parent' ? tabs.find((tab) => tab.id === target.parentTabId)?.parentTabId : undefined
  return tabs.map((tab) => {
    if (tab.id !== tabId) return tab
    return nextParentId ? { ...tab, parentTabId: nextParentId } : clearParentField(tab)
  })
}

export function reparentBrowserTabsOnClose<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  closedTabId: string,
): T[] {
  const closed = tabs.find((tab) => tab.id === closedTabId)
  const promotedParentId =
    closed?.parentTabId && closed.parentTabId !== closedTabId ? closed.parentTabId : undefined
  let changed = false
  const next = tabs.map((tab) => {
    if (tab.parentTabId !== closedTabId) return tab
    changed = true
    return promotedParentId ? { ...tab, parentTabId: promotedParentId } : clearParentField(tab)
  })
  return changed ? next : [...tabs]
}

export function detachBrowserTabFromHierarchy<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  tabId: string,
): T[] {
  const reparented = reparentBrowserTabsOnClose(tabs, tabId)
  return reparented.map((tab) => {
    if (tab.id !== tabId) return tab
    return clearGroupFields(clearParentField(tab))
  })
}

export function applyBrowserTabGroup<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  ids: ReadonlySet<string>,
  name: string,
  color: BrowserTabGroupColor,
  options?: { includeDescendants?: boolean },
): T[] {
  const groupName = normalizeBrowserTabGroupName(name)
  const targetIds = new Set<string>(ids)
  if (options?.includeDescendants) {
    for (const id of ids) {
      for (const descendantId of collectBrowserTabDescendantIds(tabs, id)) {
        targetIds.add(descendantId)
      }
    }
  }

  const nextGroupById = new Map<string, string>()
  for (const tab of tabs) {
    if (!isGroupableBrowserTabItem(tab)) continue
    if (targetIds.has(tab.id)) {
      nextGroupById.set(tab.id, groupName)
    } else {
      nextGroupById.set(tab.id, normalizeBrowserTabGroupName(tab.groupName ?? ''))
    }
  }

  let changed = false
  const next = tabs.map((tab) => {
    if (targetIds.has(tab.id) && isGroupableBrowserTabItem(tab)) {
      let updated = groupName ? { ...tab, groupName, groupColor: color } : clearGroupFields(tab)
      if (updated.parentTabId) {
        const parentGroup = nextGroupById.get(updated.parentTabId) ?? ''
        if (parentGroup !== groupName) {
          updated = clearParentField(updated)
        }
      }
      if (
        updated.groupName !== tab.groupName ||
        updated.groupColor !== tab.groupColor ||
        updated.parentTabId !== tab.parentTabId
      ) {
        changed = true
        return updated
      }
      return tab
    }
    if (groupName && isGroupableBrowserTabItem(tab) && tab.groupName === groupName) {
      if (tab.groupColor !== color) {
        changed = true
        return { ...tab, groupColor: color }
      }
    }
    return tab
  })
  return changed ? next : [...tabs]
}

export function listBrowserTabGroups<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
): BrowserTabGroupSummary[] {
  const groups = new Map<string, BrowserTabGroupSummary>()
  for (const tab of tabs) {
    if (!isGroupableBrowserTabItem(tab)) continue
    const name = normalizeBrowserTabGroupName(tab.groupName ?? '')
    if (!name) continue
    const existing = groups.get(name)
    if (existing) existing.count += 1
    else groups.set(name, { name, color: tab.groupColor ?? 'blue', count: 1 })
  }
  return [...groups.values()]
}

export function buildBrowserTabTree<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  options: {
    nestedTabsEnabled: boolean
    collapsedTabIds?: ReadonlySet<string>
    expandAll?: boolean
    revealTabId?: string
    maxDepth?: number
  },
): BrowserTabTreeRow<T>[] {
  if (!options.nestedTabsEnabled) {
    return tabs.map((tab) => ({
      tab,
      depth: 0,
      parentTabId: undefined,
      hasChildren: false,
      childCount: 0,
      collapsed: false,
    }))
  }

  const maxDepth = options.maxDepth ?? BROWSER_TAB_MAX_NEST_DEPTH
  const parentById = resolveSafeParentMap(tabs)
  const roots: T[] = []
  const childrenByParent = new Map<string, T[]>()

  for (const tab of tabs) {
    const parentId = parentById.get(tab.id)
    if (!parentId) {
      roots.push(tab)
      continue
    }
    const list = childrenByParent.get(parentId)
    if (list) list.push(tab)
    else childrenByParent.set(parentId, [tab])
  }

  const forcedExpanded = new Set<string>()
  if (options.revealTabId) {
    let cursor = parentById.get(options.revealTabId)
    while (cursor && !forcedExpanded.has(cursor)) {
      forcedExpanded.add(cursor)
      cursor = parentById.get(cursor)
    }
  }

  const descendantCountCache = new Map<string, number>()
  const countDescendants = (id: string): number => {
    const cached = descendantCountCache.get(id)
    if (cached !== undefined) return cached
    const children = childrenByParent.get(id)
    if (!children?.length) {
      descendantCountCache.set(id, 0)
      return 0
    }
    let total = 0
    for (const child of children) {
      total += 1 + countDescendants(child.id)
    }
    descendantCountCache.set(id, total)
    return total
  }

  const rows: BrowserTabTreeRow<T>[] = []
  const visit = (tab: T, rawDepth: number) => {
    const children = childrenByParent.get(tab.id) ?? []
    const hasChildren = children.length > 0
    const childCount = countDescendants(tab.id)
    const collapsed =
      hasChildren &&
      !options.expandAll &&
      !forcedExpanded.has(tab.id) &&
      Boolean(options.collapsedTabIds?.has(tab.id))
    rows.push({
      tab,
      depth: Math.min(rawDepth, maxDepth),
      parentTabId: parentById.get(tab.id),
      hasChildren,
      childCount,
      collapsed,
    })
    if (collapsed) return
    for (const child of children) visit(child, rawDepth + 1)
  }

  for (const root of roots) visit(root, 0)
  return rows
}

export function partitionBrowserTabGroups<T extends BrowserTabHierarchyItem>(
  tabs: readonly T[],
  options: {
    tabGroupsEnabled: boolean
    nestedTabsEnabled: boolean
    collapsedTabIds?: ReadonlySet<string>
    expandAll?: boolean
    revealTabId?: string
    maxDepth?: number
  },
): BrowserTabGroupPartition<T> {
  if (!options.tabGroupsEnabled) {
    return {
      namedGroups: [],
      ungrouped: [...tabs],
      ungroupedRows: buildBrowserTabTree(tabs, options),
    }
  }

  const byId = new Map<string, T>()
  for (const tab of tabs) byId.set(tab.id, tab)
  const parentById = options.nestedTabsEnabled
    ? resolveSafeParentMap(tabs)
    : new Map<string, string>()

  const effectiveGroup = (tab: T): { name: string; color: BrowserTabGroupColor } | null => {
    if (!isGroupableBrowserTabItem(tab)) return null
    const own = normalizeBrowserTabGroupName(tab.groupName ?? '')
    if (own) return { name: own, color: tab.groupColor ?? 'blue' }
    if (!options.nestedTabsEnabled) return null
    const seen = new Set<string>([tab.id])
    let cursorId = parentById.get(tab.id)
    while (cursorId && !seen.has(cursorId)) {
      seen.add(cursorId)
      const ancestor = byId.get(cursorId)
      if (ancestor && isGroupableBrowserTabItem(ancestor)) {
        const inherited = normalizeBrowserTabGroupName(ancestor.groupName ?? '')
        if (inherited) return { name: inherited, color: ancestor.groupColor ?? 'blue' }
      }
      cursorId = parentById.get(cursorId)
    }
    return null
  }

  const groups = new Map<string, { name: string; color: BrowserTabGroupColor; tabs: T[] }>()
  const ungrouped: T[] = []

  for (const tab of tabs) {
    const group = effectiveGroup(tab)
    if (group) {
      const existing = groups.get(group.name)
      if (existing) existing.tabs.push(tab)
      else groups.set(group.name, { name: group.name, color: group.color, tabs: [tab] })
    } else {
      ungrouped.push(tab)
    }
  }

  const namedGroups: BrowserTabGroupBucket<T>[] = [...groups.values()].map((group) => ({
    name: group.name,
    color: group.color,
    tabs: group.tabs,
    rows: buildBrowserTabTree(group.tabs, options),
  }))

  return {
    namedGroups,
    ungrouped,
    ungroupedRows: buildBrowserTabTree(ungrouped, options),
  }
}
