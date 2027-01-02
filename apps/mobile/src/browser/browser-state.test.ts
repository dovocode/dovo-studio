import { expect, it } from 'vite-plus/test'
import {
  initialBrowserState,
  parseBrowserState,
  browserAddress,
  addTab,
  adoptNativeTab,
  closeTab,
  closeTabWithDescendants,
  nestBrowserTabInState,
  unnestBrowserTabInState,
  openNestedTabInState,
  recordPage,
  toggleBookmark,
  toggleDesktopSite,
  togglePinnedTab,
  persistableBrowserState,
  promoteTab,
  appendBrowserDraft,
  pageKey,
  recentTabs,
  visitTab,
  moveBrowserTab,
  applyTabGroup,
  ungroupBrowserTabs,
  removeTabGroup,
  restoreRemovedTabGroup,
  duplicateTabIds,
  partitionGroupedTabs,
  moveBookmarkFolder,
  saveProfileTabsAsBookmarks,
  clearBrowserHistory,
  openRemoteTarget,
  remotePreviewTab,
  tabFromSavedPage,
  type BrowserState,
  type BrowserTab,
} from './browser-state'
const remote: BrowserTab = {
  id: 'remote',
  kind: 'remote',
  runtimeId: 'mac',
  profileId: 'work',
  url: 'http://localhost:3000/',
  title: 'Dev',
  visitedAt: 20,
}
it('round trips owners and native or remote profiles', () => {
  const state = addTab(initialBrowserState('device'), remote)
  expect(parseBrowserState(JSON.stringify(state))).toEqual(state)
  expect(() =>
    parseBrowserState(
      JSON.stringify({ ...state, tabs: [{ ...state.tabs[0], profileId: '../unsafe' }, remote] }),
    ),
  ).toThrow(/.+/)
  expect(() =>
    parseBrowserState(JSON.stringify({ ...state, tabs: [{ ...remote, runtimeId: '' }] })),
  ).toThrow(/.+/)
  expect(pageKey(remote)).not.toBe(pageKey({ ...remote, runtimeId: 'other' }))
  expect(pageKey(remote)).not.toBe(pageKey({ ...remote, profileId: 'personal' }))
})

it('persists pinned local and remote tabs, keeps them first and protects them from close', () => {
  let state = addTab(initialBrowserState('device'), remote)
  state = togglePinnedTab(state, 'remote')
  state = recordPage(state, 'device', { url: 'https://recent.example/', title: 'Recent' })
  expect(recentTabs(state.tabs)[0]).toMatchObject({ ...remote, pinned: true })
  expect(parseBrowserState(JSON.stringify(state))).toEqual(state)
  expect(closeTab(state, 'remote', 'unused')).toBe(state)
  state = togglePinnedTab(state, 'remote')
  expect(closeTab(state, 'remote', 'unused').tabs.map((tab) => tab.id)).toEqual(['device'])
})
it('never persists private tabs or adds their pages to history, bookmarks or recently closed', () => {
  const privateTab = { ...remote, profileId: 'private-11111111-1111-4111-8111-111111111111' }
  let state = addTab(initialBrowserState('public'), privateTab)
  state = recordPage(state, 'remote', { url: 'https://private.example/secret', title: 'Private' })
  expect(state.history).toEqual([])
  expect(toggleBookmark(state, state.tabs[1]!)).toBe(state)
  const saved = persistableBrowserState(state, 'fallback')
  expect(JSON.stringify(saved)).not.toContain('private.example')
  expect(saved.active).toBe('public')
  expect(closeTab(state, 'remote', 'fallback').closed).toEqual([])
  const onlyPrivate = { ...state, tabs: [state.tabs[1]!], active: 'remote' }
  expect(
    parseBrowserState(JSON.stringify(persistableBrowserState(onlyPrivate, 'fallback'))).active,
  ).toBe('fallback')
})
it('keeps link previews temporary, returns to their opener and promotes the same page', () => {
  const original = initialBrowserState('device')
  let state = adoptNativeTab(original, {
    tabId: 'preview',
    openerTabId: 'device',
    profileId: 'device',
    url: 'http://localhost:3000/new',
    title: 'Preview',
  })
  expect(state.active).toBe('preview')
  expect(recentTabs(state.tabs).map((tab) => tab.id)).toEqual(['device'])
  state = recordPage(state, 'preview', {
    url: 'http://localhost:3000/navigated',
    title: 'Navigated',
  })
  expect(state.history).toEqual([])
  expect(persistableBrowserState(state, 'unused')).toMatchObject({
    active: 'device',
    tabs: original.tabs,
  })
  expect(closeTab(state, 'preview', 'unused')).toMatchObject({ active: 'device', closed: [] })
  const nested = adoptNativeTab(state, {
    tabId: 'nested',
    openerTabId: 'preview',
    profileId: 'device',
    url: null,
    title: '',
  })
  expect(closeTab(nested, 'nested', 'unused').active).toBe('preview')
  const promoted = promoteTab(state, 'preview')
  expect(promoted.active).toBe('preview')
  expect(promoted.tabs[1]).toMatchObject({
    id: 'preview',
    url: 'http://localhost:3000/navigated',
    profileId: 'device',
    previewOf: undefined,
  })
  expect(promoted.history[0]?.id).toBe('preview')
  expect(persistableBrowserState(promoted, 'unused').tabs).toHaveLength(2)
})
it('rejects invalid saved state and bounded collections before restoring', () => {
  const state = initialBrowserState('one')
  for (const corrupt of [
    { ...state, active: 'absent' },
    { ...state, tabs: [] },
    { ...state, tabs: [...state.tabs, ...state.tabs] },
    { ...state, tabs: [{ ...state.tabs[0], url: 'javascript:alert(1)' }] },
    { ...state, bookmarks: Array(101).fill(remote) },
    { ...state, history: Array(201).fill(remote) },
    { ...state, closed: Array(21).fill(remote) },
    { ...state, tabs: [{ ...state.tabs[0], visitedAt: Infinity }] },
  ])
    expect(() => parseBrowserState(JSON.stringify(corrupt))).toThrow(/.+/)
})
it('preserves HTTP and selected-computer localhost meaning while resolving search', () => {
  expect(browserAddress('http://dev.netbird.local:3000/path')).toBe(
    'http://dev.netbird.local:3000/path',
  )
  expect(browserAddress('localhost:3000')).toBe('http://localhost:3000/')
  expect(browserAddress('192.168.1.2:8080')).toBe('http://192.168.1.2:8080/')
  expect(browserAddress('[::1]:3000')).toBe('http://[::1]:3000/')
  expect(browserAddress('example.com/docs')).toBe('https://example.com/docs')
  expect(browserAddress(' react hooks ')).toBe('https://www.google.com/search?q=react%20hooks')
  for (const address of [
    'javascript:alert(1)',
    'file:///private',
    'https://user:secret@example.com',
    'data:text/html,foo',
    'intent:foo',
    '',
    '字'.repeat(2000),
  ])
    expect(() => browserAddress(address)).toThrow(/.+/)
})
it('caps tabs and retains the exact source when a closed tab is reopened', () => {
  let state = addTab(initialBrowserState('device'), remote)
  state = closeTab(state, remote.id, 'fallback')
  expect(state.active).toBe('device')
  const reopened = { ...state.closed[0], id: 'reopened' }
  state = addTab(state, reopened)
  expect(state.tabs[1]).toMatchObject({ ...remote, id: 'reopened', visitedAt: expect.any(Number) })
  while (state.tabs.length < 100)
    state = addTab(state, { ...remote, id: String(state.tabs.length) })
  expect(() => addTab(state, { ...remote, id: 'over-cap' })).toThrow(/100/)
  expect(recentTabs([{ ...remote, id: 'older', visitedAt: 1 }, remote])[0].id).toBe('remote')
  const last = closeTab(initialBrowserState('only'), 'only', 'replacement')
  expect(last.active).toBe('replacement')
  expect(last.tabs).toHaveLength(1)
})
it('deduplicates bounded history by source and toggles exact bookmarks', () => {
  let state = addTab(initialBrowserState('device'), remote)
  for (let index = 0; index < 205; index++)
    state = recordPage(state, remote.id, { url: `http://localhost:3000/${index}`, title: 'Dev' })
  expect(state.history).toHaveLength(200)
  state = recordPage(state, remote.id, { url: 'http://localhost:3000/204', title: 'Updated' })
  expect(state.history).toHaveLength(200)
  expect(state.history[0].title).toBe('Updated')
  state = toggleBookmark(state, remote)
  expect(state.bookmarks[0]).toEqual(remote)
  state = toggleBookmark(state, remote)
  expect(state.bookmarks).toHaveLength(0)
  expect(() =>
    toggleBookmark(
      {
        ...state,
        bookmarks: Array.from({ length: 100 }, (_, index) => ({
          ...remote,
          url: `http://localhost/${index}`,
        })),
      },
      remote,
    ),
  ).toThrow(/100/)
})
it('appends literal selections and page sources without replacing draft text', () => {
  expect(
    appendBrowserDraft('Existing', {
      title: 'Page',
      url: remote.url,
      text: ' Keep  spaces\n<tag>',
    }),
  ).toBe('Existing\n\nPage\nhttp://localhost:3000/\n\n>  Keep  spaces\n> <tag>')
  expect(appendBrowserDraft('Existing', { title: 'Page', url: remote.url, text: '' })).toBe(
    'Existing\n\nPage\nhttp://localhost:3000/',
  )
})

it('selection preserves order; navigation moves a tab up without title updates reordering it', () => {
  let state = addTab(initialBrowserState('device'), remote)
  state = visitTab(state, 'device', 1000)
  const before = state.tabs
  state = visitTab(state, 'remote', 1234)
  expect(state.tabs.map((tab) => tab.id)).toEqual(before.map((tab) => tab.id))
  expect(state.tabs.map((tab) => tab.visitedAt)).toEqual(before.map((tab) => tab.visitedAt))
  expect(state.tabs.every((tab) => tab.lastActiveAt === 1234)).toBe(true)
  state = recordPage(state, 'remote', { url: 'http://localhost/new', title: 'New' })
  expect(recentTabs(state.tabs)[0].id).toBe('remote')
  const timestamp = state.tabs.find((tab) => tab.id === 'remote')?.visitedAt
  state = recordPage(state, 'remote', { url: 'http://localhost/new', title: 'Renamed' })
  expect(state.tabs.find((tab) => tab.id === 'remote')?.visitedAt).toBe(timestamp)
})

it('accepts legacy device and safe native profiles while retaining distinct bookmark keys', () => {
  const state = initialBrowserState('device')
  const native = { ...state.tabs[0], profileId: 'Work_1' }
  expect(parseBrowserState(JSON.stringify({ ...state, tabs: [native] })).tabs[0]).toEqual(native)
  expect(pageKey(native)).not.toBe(pageKey(state.tabs[0]))
  for (const profileId of ['', 'a'.repeat(65), 'work space', '../work'])
    expect(() =>
      parseBrowserState(JSON.stringify({ ...state, tabs: [{ ...native, profileId }] })),
    ).toThrow(/.+/)
})
it('adopts page-created native tabs in the background, bounds tabs and preserves profiles', () => {
  const state = initialBrowserState('device')
  const native = {
    tabId: 'popup',
    profileId: 'work',
    url: 'http://localhost:3000/',
    title: 'Popup',
  }
  const next = adoptNativeTab(state, native, 1)
  expect(next.active).toBe('device')
  expect(next.tabs[1]).toMatchObject({ id: 'popup', profileId: 'work', kind: 'local' })
  expect(adoptNativeTab(next, native)).toBe(next)
  expect(() => adoptNativeTab(next, { ...native, tabId: '../invalid' })).toThrow(/.+/)
  expect(() =>
    adoptNativeTab(
      {
        ...state,
        tabs: Array.from({ length: 100 }, (_, i) => ({ ...state.tabs[0], id: String(i) })),
      },
      native,
    ),
  ).toThrow(/100/)
})

it('settles and snoozes without changing page identity or profile, then restores on selection', () => {
  let state = addTab(initialBrowserState('device'), remote)
  state = moveBrowserTab(state, 'remote', 'unused', undefined, 1000)
  expect(state.active).toBe('device')
  expect(state.tabs[1]).toMatchObject({ ...remote, settledAt: 1000 })
  expect(state.closed).toEqual([])
  expect(parseBrowserState(JSON.stringify(state))).toEqual(state)
  state = visitTab(state, 'remote', 2000)
  expect(state.tabs[1]).toMatchObject({ ...remote, settledAt: undefined, lastActiveAt: 2000 })
  state = moveBrowserTab(state, 'remote', 'unused', 10000, 3000)
  expect(state.active).toBe('device')
  expect(state.tabs[1]).toMatchObject({ ...remote, snoozedUntil: 10000, settledAt: undefined })
  state = visitTab(state, 'remote', 4000)
  expect(state.tabs[1]).toMatchObject({ ...remote, snoozedUntil: undefined, lastActiveAt: 4000 })
})
it('creates a blank fallback on the same computer when the sole tab is settled', () => {
  const original = { ...initialBrowserState('remote'), tabs: [remote] }
  const state = moveBrowserTab(original, 'remote', 'replacement', undefined, 1000)
  expect(state.active).toBe('replacement')
  expect(state.tabs[0]).toMatchObject({ ...remote, settledAt: 1000 })
  expect(state.tabs[1]).toMatchObject({
    id: 'replacement',
    kind: 'remote',
    runtimeId: 'mac',
    profileId: 'work',
    url: '',
    settledAt: undefined,
  })
  expect(state.closed).toEqual([])
})

it('uses the selected search engine while preserving explicit web and LAN addresses', () => {
  expect(browserAddress('react hooks', { engine: 'duckduckgo' })).toBe(
    'https://duckduckgo.com/?q=react%20hooks',
  )
  expect(browserAddress('react hooks', { engine: 'kagi' })).toBe(
    'https://kagi.com/search?q=react%20hooks',
  )
  const search = { engine: 'custom' as const, url: 'http://search.lan/?q=%s' }
  expect(browserAddress('a&b café', search)).toBe('http://search.lan/?q=a%26b%20caf%C3%A9')
  expect(browserAddress('http://dev.netbird.local:3000/path', search)).toBe(
    'http://dev.netbird.local:3000/path',
  )
  expect(browserAddress('example.com/docs', search)).toBe('https://example.com/docs')
})

it('resolves built-in and custom search bangs on mobile while keeping explicit addresses intact', () => {
  expect(browserAddress('!gh react native')).toBe('https://github.com/search?q=react%20native')
  expect(browserAddress('fetch api !mdn')).toBe(
    'https://developer.mozilla.org/en-US/search?q=fetch%20api',
  )
  expect(browserAddress('!gh')).toBe('https://github.com/')
  expect(browserAddress('!important css', { engine: 'duckduckgo' })).toBe(
    'https://duckduckgo.com/?q=!important%20css',
  )
  expect(browserAddress('https://example.com/?q=!g')).toBe('https://example.com/?q=!g')
  expect(browserAddress('localhost:3000/!gh')).toBe('http://localhost:3000/!gh')
  const custom = [{ trigger: 'docs', name: 'LAN Docs', url: 'http://docs.lan/?q=%s' }]
  expect(browserAddress('!docs sync', undefined, custom)).toBe('http://docs.lan/?q=sync')
})

it('toggles desktop site reversibly on local tabs, preserves it across navigation and persistence, and ignores remote or private persistence', () => {
  let state = addTab(initialBrowserState('device'), remote)
  expect(toggleDesktopSite(state, 'remote')).toBe(state)
  state = toggleDesktopSite(state, 'device')
  expect(state.tabs.find((tab) => tab.id === 'device')?.desktopSite).toBe(true)
  state = recordPage(state, 'device', { url: 'http://192.168.1.10:3000/app', title: 'LAN App' })
  expect(state.tabs.find((tab) => tab.id === 'device')?.desktopSite).toBe(true)
  expect(parseBrowserState(JSON.stringify(state))).toEqual(state)
  const settledFallback = moveBrowserTab(
    { ...initialBrowserState('device'), tabs: [state.tabs[0]!] },
    'device',
    'fresh',
    undefined,
    2000,
  )
  expect(settledFallback.tabs.find((tab) => tab.id === 'fresh')?.desktopSite).toBeUndefined()
  state = toggleDesktopSite(state, 'device')
  expect(state.tabs.find((tab) => tab.id === 'device')?.desktopSite).toBeUndefined()
  expect(parseBrowserState(JSON.stringify(state))).toEqual(state)

  const privateLocal: BrowserTab = {
    id: 'priv',
    kind: 'local',
    profileId: 'private-11111111-1111-4111-8111-111111111111',
    url: 'https://private.example/',
    title: 'Private',
    visitedAt: 30,
  }
  const withPrivate = toggleDesktopSite(addTab(state, privateLocal), 'priv')
  expect(withPrivate.tabs.find((tab) => tab.id === 'priv')?.desktopSite).toBe(true)
  const persisted = persistableBrowserState(withPrivate, 'fallback')
  expect(persisted.tabs.some((tab) => tab.id === 'priv')).toBe(false)
})

it('groups regular tabs with desktop-compatible fields, removes groups reversibly, and enforces pinned/preview/private/profile boundaries', () => {
  const localA: BrowserTab = {
    id: 'local-a',
    kind: 'local',
    profileId: 'device',
    url: 'https://docs.example/guide',
    title: 'Guide',
    visitedAt: 100,
  }
  const localADup: BrowserTab = { ...localA, id: 'local-a-dup', visitedAt: 110 }
  const localOtherProfile: BrowserTab = {
    ...localA,
    id: 'local-work',
    profileId: 'work',
    visitedAt: 120,
  }
  const pinnedTab: BrowserTab = {
    ...localA,
    id: 'pinned',
    url: 'https://pinned.example/',
    pinned: true,
    visitedAt: 130,
  }
  const previewTab: BrowserTab = {
    ...localA,
    id: 'preview',
    url: 'https://preview.example/',
    previewOf: 'local-a',
    visitedAt: 140,
  }
  const privateTab: BrowserTab = {
    ...localA,
    id: 'private',
    profileId: 'private-11111111-1111-4111-8111-111111111111',
    url: 'https://private.example/',
    visitedAt: 150,
  }
  let state = {
    ...initialBrowserState('local-a'),
    tabs: [localA, localADup, localOtherProfile, remote, pinnedTab, previewTab, privateTab],
  }

  // Duplicates only match identical URL + computer + profile.
  expect([...duplicateTabIds(state.tabs)]).toEqual(['local-a-dup'])

  // Attempt to group regular, pinned, preview, and private tabs together.
  state = applyTabGroup(
    state,
    new Set(['local-a', 'remote', 'pinned', 'preview', 'private']),
    '  Research  ',
    'purple',
  )
  expect(state.tabs.find((t) => t.id === 'local-a')).toMatchObject({
    kind: 'local',
    profileId: 'device',
    groupName: 'Research',
    groupColor: 'purple',
  })
  expect(state.tabs.find((t) => t.id === 'remote')).toMatchObject({
    kind: 'remote',
    runtimeId: 'mac',
    profileId: 'work',
    groupName: 'Research',
    groupColor: 'purple',
  })
  for (const excludedId of ['pinned', 'preview', 'private']) {
    const tab = state.tabs.find((t) => t.id === excludedId)
    expect(tab?.groupName).toBeUndefined()
    expect(tab?.groupColor).toBeUndefined()
  }

  // Re-applying the same group name with a new color updates existing group members consistently.
  state = applyTabGroup(state, new Set(['local-work']), 'Research', 'green')
  expect(
    state.tabs.filter((t) => t.groupName === 'Research').map((t) => [t.id, t.groupColor]),
  ).toEqual([
    ['local-a', 'green'],
    ['local-work', 'green'],
    ['remote', 'green'],
  ])

  // Partitioning keeps private tabs ungrouped even if tainted, and preserves group order.
  const taintedPrivate: BrowserTab = { ...privateTab, groupName: 'Research', groupColor: 'green' }
  const partitioned = partitionGroupedTabs([
    state.tabs.find((t) => t.id === 'local-a')!,
    state.tabs.find((t) => t.id === 'remote')!,
    localADup,
    taintedPrivate,
  ])
  expect(partitioned.namedGroups).toEqual([
    {
      name: 'Research',
      color: 'green',
      items: [
        state.tabs.find((t) => t.id === 'local-a')!,
        state.tabs.find((t) => t.id === 'remote')!,
      ],
    },
  ])
  expect(partitioned.ungrouped.map((t) => t.id)).toEqual(['local-a-dup', 'private'])

  // Persistence round-trips groupName/groupColor and drops private tabs.
  const persisted = persistableBrowserState(state, 'fallback')
  expect(parseBrowserState(JSON.stringify(persisted))).toEqual(persisted)
  expect(() =>
    parseBrowserState(
      JSON.stringify({
        ...persisted,
        tabs: [{ ...persisted.tabs[0], groupName: 'x'.repeat(61) }],
      }),
    ),
  ).toThrow(/.+/)
  expect(() =>
    parseBrowserState(
      JSON.stringify({
        ...persisted,
        tabs: [{ ...persisted.tabs[0], groupColor: 'red' }],
      }),
    ),
  ).toThrow(/.+/)

  // Reversible group removal keeps all tabs open with original profiles and supports undo.
  const removed = removeTabGroup(state, 'Research')
  expect(removed.undo).toEqual({
    label: 'Research',
    entries: [
      { tabId: 'local-a', groupName: 'Research', groupColor: 'green' },
      { tabId: 'local-work', groupName: 'Research', groupColor: 'green' },
      { tabId: 'remote', groupName: 'Research', groupColor: 'green' },
    ],
  })
  expect(removed.state.tabs).toHaveLength(state.tabs.length)
  expect(removed.state.tabs.some((t) => t.groupName === 'Research')).toBe(false)
  expect(removed.state.tabs.find((t) => t.id === 'remote')).toMatchObject({
    kind: 'remote',
    runtimeId: 'mac',
    profileId: 'work',
  })

  // If one tab is pinned before undo, restore skips the pinned tab and restores the remaining ones.
  const withPinnedBeforeUndo = togglePinnedTab(removed.state, 'local-work')
  const restored = restoreRemovedTabGroup(withPinnedBeforeUndo, removed.undo!)
  expect(restored.tabs.find((t) => t.id === 'local-a')?.groupName).toBe('Research')
  expect(restored.tabs.find((t) => t.id === 'remote')?.groupName).toBe('Research')
  expect(restored.tabs.find((t) => t.id === 'local-work')?.groupName).toBeUndefined()

  // Multi-group ungroup undo puts each tab back into its own original group.
  const multi = applyTabGroup(restored, new Set(['local-a-dup']), 'Docs', 'orange')
  const ungroupedBoth = ungroupBrowserTabs(multi, new Set(['local-a', 'local-a-dup']))
  expect(ungroupedBoth.state.tabs.find((t) => t.id === 'local-a')?.groupName).toBeUndefined()
  expect(ungroupedBoth.state.tabs.find((t) => t.id === 'local-a-dup')?.groupName).toBeUndefined()
  const restoredBoth = restoreRemovedTabGroup(ungroupedBoth.state, ungroupedBoth.undo!)
  expect(restoredBoth.tabs.find((t) => t.id === 'local-a')).toMatchObject({
    groupName: 'Research',
    groupColor: 'green',
  })
  expect(restoredBoth.tabs.find((t) => t.id === 'local-a-dup')).toMatchObject({
    groupName: 'Docs',
    groupColor: 'orange',
  })

  // Settling the sole grouped tab creates a blank fallback without inheriting the group.
  const soleGrouped = {
    ...initialBrowserState('local-a'),
    tabs: [{ ...localA, groupName: 'Research', groupColor: 'green' as const }],
  }
  const settled = moveBrowserTab(soleGrouped, 'local-a', 'fresh', undefined, 5000)
  expect(settled.tabs.find((t) => t.id === 'fresh')?.groupName).toBeUndefined()
  expect(settled.tabs.find((t) => t.id === 'fresh')?.groupColor).toBeUndefined()
})

it('organizes bookmarks into folders and saves open tabs strictly within the active regular profile', () => {
  const deviceOne: BrowserTab = {
    id: 'd1',
    kind: 'local',
    profileId: 'device',
    url: 'https://example.com/one',
    title: 'One',
    visitedAt: 10,
    groupName: 'Work',
    groupColor: 'blue',
  }
  const deviceTwo: BrowserTab = {
    id: 'd2',
    kind: 'local',
    profileId: 'device',
    url: 'https://example.com/two',
    title: 'Two',
    visitedAt: 20,
  }
  const otherLocalProfile: BrowserTab = {
    id: 'w1',
    kind: 'local',
    profileId: 'work',
    url: 'https://example.com/one',
    title: 'One (Work)',
    visitedAt: 30,
  }
  const privateTab: BrowserTab = {
    id: 'p1',
    kind: 'local',
    profileId: 'private-11111111-1111-4111-8111-111111111111',
    url: 'https://secret.example/',
    title: 'Secret',
    visitedAt: 40,
  }
  let state = {
    ...initialBrowserState('d1'),
    tabs: [deviceOne, deviceTwo, otherLocalProfile, remote, privateTab],
  }

  // Bookmarking a grouped tab omits tab-only group metadata.
  state = toggleBookmark(state, deviceOne)
  state = toggleBookmark(state, otherLocalProfile)
  expect(state.bookmarks[0]?.groupName).toBeUndefined()
  expect(state.bookmarks[0]?.groupColor).toBeUndefined()

  // Moving a bookmark updates only the exact computer + profile key and is reversible to root.
  state = moveBookmarkFolder(state, deviceOne, '  Projects/Dovo  ')
  expect(state.bookmarks.find((b) => b.profileId === 'device')?.folder).toBe('Projects/Dovo')
  expect(state.bookmarks.find((b) => b.profileId === 'work')?.folder).toBeUndefined()
  expect(parseBrowserState(JSON.stringify(persistableBrowserState(state, 'fallback')))).toEqual(
    persistableBrowserState(state, 'fallback'),
  )
  expect(() =>
    parseBrowserState(
      JSON.stringify({
        ...persistableBrowserState(state, 'fallback'),
        bookmarks: [{ ...deviceOne, folder: 'f'.repeat(257) }],
      }),
    ),
  ).toThrow(/.+/)

  state = moveBookmarkFolder(state, deviceOne, '   ')
  expect(state.bookmarks.find((b) => b.profileId === 'device')?.folder).toBeUndefined()

  // Save open tabs stays strictly inside deviceOne's profile and skips duplicates.
  const saved = saveProfileTabsAsBookmarks(state, deviceOne, 'Reading/Queue')
  expect(saved.added).toBe(1)
  expect(saved.state.bookmarks.map((b) => [b.url, b.profileId, b.folder])).toEqual([
    ['https://example.com/one', 'device', undefined],
    ['https://example.com/one', 'work', undefined],
    ['https://example.com/two', 'device', 'Reading/Queue'],
  ])
  expect(() => saveProfileTabsAsBookmarks(state, privateTab, 'Nope')).toThrow(/regular/)
})

it('clears browser history by time range while preserving older visits, bookmarks, and closed tabs', () => {
  const now = 1_700_000_000_000
  const recent: BrowserTab = {
    ...remote,
    id: 'h-recent',
    url: 'http://localhost:3000/recent',
    visitedAt: now - 30 * 60_000,
  }
  const today: BrowserTab = {
    ...remote,
    id: 'h-today',
    url: 'http://localhost:3000/today',
    visitedAt: now - 12 * 3600_000,
  }
  const older: BrowserTab = {
    ...remote,
    id: 'h-older',
    url: 'http://localhost:3000/older',
    visitedAt: now - 10 * 86_400_000,
  }
  const untimestamped: BrowserTab = {
    ...remote,
    id: 'h-zero',
    url: 'http://localhost:3000/zero',
    visitedAt: 0,
  }
  const state = {
    ...initialBrowserState('device'),
    bookmarks: [remote],
    closed: [recent],
    history: [recent, today, older, untimestamped],
  }

  const afterHour = clearBrowserHistory(state, now - 3600_000)
  expect(afterHour.history.map((h) => h.id)).toEqual(['h-today', 'h-older', 'h-zero'])
  expect(afterHour.bookmarks).toEqual([remote])
  expect(afterHour.closed).toEqual([recent])

  const afterDay = clearBrowserHistory(afterHour, now - 24 * 3600_000)
  expect(afterDay.history.map((h) => h.id)).toEqual(['h-older', 'h-zero'])

  const afterAll = clearBrowserHistory(afterDay)
  expect(afterAll.history).toEqual([])
  expect(afterAll.bookmarks).toEqual([remote])
  expect(afterAll.closed).toEqual([recent])
  expect(clearBrowserHistory(afterAll)).toBe(afterAll)
})

it('retains the first address of a blank pin and migrates older mobile pins before navigation', () => {
  const first = { url: 'https://first.test/', title: 'Home' }
  const second = { url: 'https://first.test/private', title: 'Private document' }
  const pinned = togglePinnedTab(initialBrowserState('blank'), 'blank')
  const visited = recordPage(pinned, 'blank', first)
  expect(visited.tabs[0].homeUrl).toBe(first.url)
  for (const state of [
    visited,
    parseBrowserState(
      JSON.stringify(visited, (key, value) => (key === 'homeUrl' ? undefined : value)),
    ),
  ]) {
    const later = recordPage(state, 'blank', second)
    expect(later.tabs[0]).toMatchObject({ pinned: true, homeUrl: first.url, url: second.url })
    expect(togglePinnedTab(later, 'blank').tabs[0].homeUrl).toBeUndefined()
  }
})

it('opens a page saved from a pinned tab as a regular tab', () => {
  const pinned = togglePinnedTab(
    addTab(initialBrowserState('device'), { ...remote, folder: 'Work', settledAt: 5 }),
    'remote',
  )
  const saved = toggleBookmark(
    pinned,
    pinned.tabs.find((tab) => tab.id === 'remote')!,
  ).bookmarks[0]
  expect(saved.pinned).toBe(true)
  expect(tabFromSavedPage(saved, 'opened', 900)).toMatchObject({
    ...remote,
    id: 'opened',
    visitedAt: 900,
    pinned: undefined,
    homeUrl: undefined,
    folder: undefined,
    settledAt: undefined,
  })
})

it('wakes and selects the open tab of a computer link instead of adding another', () => {
  const target = { runtimeId: 'mac', browserId: 'desktop:remote' }
  const snoozed = addTab(initialBrowserState('device'), {
    ...remote,
    settledAt: 30,
    snoozedUntil: 40,
  })
  const state = openRemoteTarget({ ...snoozed, active: 'device' }, target, 'unused', 900)
  expect(state.active).toBe('remote')
  expect(state.tabs).toHaveLength(2)
  const tab = state.tabs.find((item) => item.id === 'remote')!
  expect(tab.visitedAt).toBe(900)
  expect(tab.settledAt).toBeUndefined()
  expect(tab.snoozedUntil).toBeUndefined()
})

it('reports the tab limit for a computer link instead of saving a list that cannot be read', () => {
  const initial = initialBrowserState('device')
  const full = {
    ...initial,
    tabs: Array.from({ length: 100 }, (_, index) => ({ ...initial.tabs[0], id: `tab-${index}` })),
  }
  const target = { runtimeId: 'mac', browserId: 'workspace:other' }
  expect(() => openRemoteTarget(full, target, 'new')).toThrow(
    'Close a tab before opening more than 100 tabs.',
  )
  const opened = openRemoteTarget(initial, target, 'new', 900)
  expect(opened.tabs.at(-1)).toMatchObject({ id: 'new', remoteTargetId: target.browserId })
  expect(parseBrowserState(JSON.stringify(opened)).tabs).toHaveLength(2)
})

it('gives a page opened by a targeted computer tab its own target', () => {
  const child = { id: 'child', url: 'http://localhost:3000/popup' }
  const opener = { ...remote, kind: 'remote' as const, runtimeId: 'mac', pinned: true }
  expect(remotePreviewTab({ ...opener, remoteTargetId: 'desktop:opener' }, child)).toMatchObject({
    ...child,
    remoteTargetId: 'workspace:child',
    previewOf: 'remote',
    pinned: false,
  })
  expect(remotePreviewTab(opener, child)).toMatchObject({ remoteTargetId: undefined })
})

it('opens, nests, unnests, reparents, and closes nested tabs while keeping group inheritance and boundaries intact', () => {
  const root: BrowserTab = {
    id: 'root',
    kind: 'local',
    profileId: 'device',
    url: 'https://docs.example/root',
    title: 'Root',
    visitedAt: 100,
    groupName: 'Research',
    groupColor: 'purple',
  }
  const sibling: BrowserTab = {
    id: 'sibling',
    kind: 'local',
    profileId: 'device',
    url: 'https://docs.example/sibling',
    title: 'Sibling',
    visitedAt: 110,
  }
  let state: BrowserState = {
    ...initialBrowserState('root'),
    tabs: [root, sibling],
  }

  // Opening a nested tab inherits the parent profile and tab group.
  state = openNestedTabInState(state, 'root', 'child-1', 120)
  expect(state.active).toBe('child-1')
  expect(state.tabs.find((tab) => tab.id === 'child-1')).toMatchObject({
    kind: 'local',
    profileId: 'device',
    parentTabId: 'root',
    groupName: 'Research',
    groupColor: 'purple',
  })

  // Nesting a sibling moves it under child-1 and persists through parseBrowserState.
  state = nestBrowserTabInState(state, 'sibling', 'child-1')
  expect(state.tabs.find((tab) => tab.id === 'sibling')?.parentTabId).toBe('child-1')
  expect(parseBrowserState(JSON.stringify(state))).toEqual(state)

  // Updating the root tab's group propagates to nested descendants when includeDescendants is on.
  state = applyTabGroup(state, new Set(['root']), 'Docs', 'green', { includeDescendants: true })
  expect(state.tabs.map((tab) => [tab.id, tab.groupName, tab.groupColor])).toEqual([
    ['root', 'Docs', 'green'],
    ['sibling', 'Docs', 'green'],
    ['child-1', 'Docs', 'green'],
  ])

  // Closing an intermediate parent reparents its children to the grandparent and activates parent.
  const afterCloseMiddle = closeTab(state, 'child-1', 'unused')
  expect(afterCloseMiddle.active).toBe('root')
  expect(afterCloseMiddle.tabs.find((tab) => tab.id === 'sibling')?.parentTabId).toBe('root')

  // Pinning a tab detaches it and reparents its children so pinned tabs stay flat.
  const afterPinMiddle = togglePinnedTab(state, 'child-1')
  const pinnedMiddle = afterPinMiddle.tabs.find((tab) => tab.id === 'child-1')
  expect(pinnedMiddle?.pinned).toBe(true)
  expect(pinnedMiddle?.parentTabId).toBeUndefined()
  expect(afterPinMiddle.tabs.find((tab) => tab.id === 'sibling')?.parentTabId).toBe('root')

  // Unnesting moves a child back to the top level cleanly.
  const afterUnnest = unnestBrowserTabInState(state, 'sibling', 'root')
  expect(afterUnnest.tabs.find((tab) => tab.id === 'sibling')?.parentTabId).toBeUndefined()

  // Closing with descendants removes the entire subtree at once.
  const withOther = addTab(state, { ...remote, id: 'keep-me' })
  const afterCloseTree = closeTabWithDescendants(withOther, 'root', 'fallback')
  expect(afterCloseTree.tabs.map((tab) => tab.id)).toEqual(['keep-me'])

  // Promoting a preview tab with nestUnderOpener attaches it under its opener and inherits group.
  const withPreview = adoptNativeTab(state, {
    tabId: 'preview-child',
    openerTabId: 'root',
    profileId: 'device',
    url: 'https://docs.example/preview',
    title: 'Preview',
  })
  const promoted = promoteTab(withPreview, 'preview-child', { nestUnderOpener: true })
  expect(promoted.tabs.find((tab) => tab.id === 'preview-child')).toMatchObject({
    previewOf: undefined,
    parentTabId: 'root',
    groupName: 'Docs',
    groupColor: 'green',
  })
})
