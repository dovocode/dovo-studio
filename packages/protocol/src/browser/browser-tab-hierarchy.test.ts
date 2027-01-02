import { describe, expect, test } from 'vite-plus/test'
import {
  BROWSER_TAB_MAX_NEST_DEPTH,
  applyBrowserTabGroup,
  browserTabAncestorIds,
  buildBrowserTabTree,
  canNestBrowserTabUnder,
  collectBrowserTabDescendantIds,
  detachBrowserTabFromHierarchy,
  isGroupableBrowserTabItem,
  isNestableBrowserTab,
  listBrowserTabGroups,
  nestBrowserTab,
  partitionBrowserTabGroups,
  reparentBrowserTabsOnClose,
  unnestBrowserTab,
  type BrowserTabHierarchyItem,
} from './browser-tab-hierarchy.js'

type TestTab = BrowserTabHierarchyItem & { title: string }

const PRIVATE_PROFILE_ID = 'private-11111111-1111-4111-8111-111111111111'

const tab = (id: string, overrides: Partial<TestTab> = {}): TestTab => ({
  id,
  title: id,
  profileId: 'default',
  ...overrides,
})

describe('browser-tab-hierarchy', () => {
  test('builds a flat list when nestedTabsEnabled is false without losing hierarchy metadata', () => {
    const tabs = [
      tab('root'),
      tab('child', { parentTabId: 'root' }),
      tab('grandchild', { parentTabId: 'child' }),
    ]
    const rows = buildBrowserTabTree(tabs, {
      nestedTabsEnabled: false,
      collapsedTabIds: new Set(['root']),
    })
    expect(rows.map((row) => [row.tab.id, row.depth, row.hasChildren, row.collapsed])).toEqual([
      ['root', 0, false, false],
      ['child', 0, false, false],
      ['grandchild', 0, false, false],
    ])
  })

  test('orders children directly beneath their parent and collapses hidden subtrees', () => {
    const tabs = [
      tab('child-new', { parentTabId: 'parent' }),
      tab('other'),
      tab('parent'),
      tab('grandchild', { parentTabId: 'child-new' }),
    ]
    const expanded = buildBrowserTabTree(tabs, { nestedTabsEnabled: true })
    expect(
      expanded.map((row) => ({
        id: row.tab.id,
        depth: row.depth,
        hasChildren: row.hasChildren,
        childCount: row.childCount,
      })),
    ).toEqual([
      { id: 'other', depth: 0, hasChildren: false, childCount: 0 },
      { id: 'parent', depth: 0, hasChildren: true, childCount: 2 },
      { id: 'child-new', depth: 1, hasChildren: true, childCount: 1 },
      { id: 'grandchild', depth: 2, hasChildren: false, childCount: 0 },
    ])

    const collapsed = buildBrowserTabTree(tabs, {
      nestedTabsEnabled: true,
      collapsedTabIds: new Set(['parent']),
    })
    expect(
      collapsed.map((row) => ({
        id: row.tab.id,
        collapsed: row.collapsed,
        childCount: row.childCount,
      })),
    ).toEqual([
      { id: 'other', collapsed: false, childCount: 0 },
      { id: 'parent', collapsed: true, childCount: 2 },
    ])

    const revealed = buildBrowserTabTree(tabs, {
      nestedTabsEnabled: true,
      collapsedTabIds: new Set(['parent']),
      revealTabId: 'grandchild',
    })
    expect(revealed.map((row) => row.tab.id)).toEqual([
      'other',
      'parent',
      'child-new',
      'grandchild',
    ])
  })

  test('guards against cycles, self-parenting, missing parents, and private/pinned boundaries', () => {
    const cyclic = [
      tab('a', { parentTabId: 'b' }),
      tab('b', { parentTabId: 'a' }),
      tab('self', { parentTabId: 'self' }),
      tab('orphan', { parentTabId: 'missing' }),
      tab('pinned', { pinned: true }),
      tab('under-pinned', { parentTabId: 'pinned' }),
      tab('private-parent', { profileId: PRIVATE_PROFILE_ID }),
      tab('regular-child', { parentTabId: 'private-parent', profileId: 'default' }),
    ]
    const rows = buildBrowserTabTree(cyclic, { nestedTabsEnabled: true })
    expect(rows.every((row) => row.depth === 0)).toBe(true)
    expect(rows.map((row) => row.tab.id)).toEqual(cyclic.map((item) => item.id))

    expect(isNestableBrowserTab(tab('pinned', { pinned: true }))).toBe(false)
    expect(isGroupableBrowserTabItem(tab('priv', { profileId: PRIVATE_PROFILE_ID }))).toBe(false)
    expect(canNestBrowserTabUnder(cyclic, 'a', 'a')).toBe(false)
    expect(canNestBrowserTabUnder(cyclic, 'regular-child', 'private-parent')).toBe(false)
    expect(canNestBrowserTabUnder(cyclic, 'under-pinned', 'pinned')).toBe(false)
  })

  test('enforces max nest depth and prevents ancestor-to-descendant cycles', () => {
    const chain: TestTab[] = [tab('t0')]
    for (let index = 1; index <= BROWSER_TAB_MAX_NEST_DEPTH; index += 1) {
      chain.push(tab(`t${index}`, { parentTabId: `t${index - 1}` }))
    }
    chain.push(tab('extra'))
    expect(canNestBrowserTabUnder(chain, 'extra', `t${BROWSER_TAB_MAX_NEST_DEPTH}`)).toBe(false)
    expect(canNestBrowserTabUnder(chain, 't0', 't2')).toBe(false)
    expect(browserTabAncestorIds(chain, 't3')).toEqual(['t2', 't1', 't0'])
    expect(collectBrowserTabDescendantIds(chain, 't4')).toEqual(['t5', 't6'])
  })

  test('nests, unnests, reparents on close, and detaches hierarchy cleanly', () => {
    const tabs = [
      tab('parent', { groupName: 'Research', groupColor: 'green' }),
      tab('child', { groupName: 'Old', groupColor: 'orange' }),
      tab('grandchild', { parentTabId: 'child', groupName: 'Old', groupColor: 'orange' }),
    ]

    const nested = nestBrowserTab(tabs, 'child', 'parent')
    expect(nested.find((item) => item.id === 'child')).toMatchObject({
      parentTabId: 'parent',
      groupName: 'Research',
      groupColor: 'green',
    })
    expect(nested.find((item) => item.id === 'grandchild')).toMatchObject({
      parentTabId: 'child',
      groupName: 'Research',
      groupColor: 'green',
    })

    const unnestedOne = unnestBrowserTab(nested, 'grandchild', 'parent')
    expect(unnestedOne.find((item) => item.id === 'grandchild')?.parentTabId).toBe('parent')

    const unnestedRoot = unnestBrowserTab(nested, 'grandchild', 'root')
    expect(unnestedRoot.find((item) => item.id === 'grandchild')?.parentTabId).toBeUndefined()

    const reparented = reparentBrowserTabsOnClose(nested, 'child')
    expect(reparented.find((item) => item.id === 'grandchild')?.parentTabId).toBe('parent')

    const detached = detachBrowserTabFromHierarchy(nested, 'parent')
    expect(detached.find((item) => item.id === 'parent')?.groupName).toBeUndefined()
    expect(detached.find((item) => item.id === 'child')?.parentTabId).toBeUndefined()
  })

  test('applies groups to descendants and clears parent links across group boundaries', () => {
    const tabs = [
      tab('root'),
      tab('child', { parentTabId: 'root' }),
      tab('grandchild', { parentTabId: 'child' }),
    ]

    const groupedWithDescendants = applyBrowserTabGroup(tabs, new Set(['root']), 'Docs', 'purple', {
      includeDescendants: true,
    })
    expect(groupedWithDescendants.every((item) => item.groupName === 'Docs')).toBe(true)
    expect(groupedWithDescendants.find((item) => item.id === 'child')?.parentTabId).toBe('root')
    expect(listBrowserTabGroups(groupedWithDescendants)).toEqual([
      { name: 'Docs', color: 'purple', count: 3 },
    ])

    const splitChild = applyBrowserTabGroup(
      groupedWithDescendants,
      new Set(['child']),
      'Other',
      'orange',
    )
    expect(splitChild.find((item) => item.id === 'child')).toMatchObject({
      groupName: 'Other',
      groupColor: 'orange',
    })
    expect(splitChild.find((item) => item.id === 'child')?.parentTabId).toBeUndefined()
  })

  test('composes tab groups and nested tabs reversibly when toggled on or off', () => {
    const tabs = [
      tab('work-root', { groupName: 'Work', groupColor: 'blue' }),
      tab('work-child', { parentTabId: 'work-root' }),
      tab('loose-root'),
      tab('loose-child', { parentTabId: 'loose-root' }),
      tab('priv', { profileId: PRIVATE_PROFILE_ID, groupName: 'Work', groupColor: 'blue' }),
    ]

    const bothOn = partitionBrowserTabGroups(tabs, {
      tabGroupsEnabled: true,
      nestedTabsEnabled: true,
    })
    expect(bothOn.namedGroups).toHaveLength(1)
    expect(bothOn.namedGroups[0]).toMatchObject({ name: 'Work', color: 'blue' })
    expect(bothOn.namedGroups[0]?.rows.map((row) => [row.tab.id, row.depth])).toEqual([
      ['work-root', 0],
      ['work-child', 1],
    ])
    expect(bothOn.ungroupedRows.map((row) => [row.tab.id, row.depth])).toEqual([
      ['loose-root', 0],
      ['loose-child', 1],
      ['priv', 0],
    ])

    const groupsOff = partitionBrowserTabGroups(tabs, {
      tabGroupsEnabled: false,
      nestedTabsEnabled: true,
    })
    expect(groupsOff.namedGroups).toEqual([])
    expect(groupsOff.ungroupedRows.map((row) => [row.tab.id, row.depth])).toEqual([
      ['work-root', 0],
      ['work-child', 1],
      ['loose-root', 0],
      ['loose-child', 1],
      ['priv', 0],
    ])

    const bothOff = partitionBrowserTabGroups(tabs, {
      tabGroupsEnabled: false,
      nestedTabsEnabled: false,
    })
    expect(bothOff.namedGroups).toEqual([])
    expect(bothOff.ungroupedRows.every((row) => row.depth === 0)).toBe(true)
  })
})
