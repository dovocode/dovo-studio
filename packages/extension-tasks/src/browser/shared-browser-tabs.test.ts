import { restoredLinkTabs } from './bookmark-transfer'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  applyExtensionChanges,
  readSharedBrowserLibrary,
  saveSharedBrowserLibrary,
  updateSharedBrowserLibrary,
  SHARED_BROWSER_LIBRARY_KEY,
  browserQuote,
  browserAddress,
  browserAddressIntent,
  browserPageKey,
  extractDroppedBrowserFileUrls,
  rememberBrowserVisit,
  readSharedBrowserTabs,
  recentBrowserTabs,
  reorderBrowserTabs,
  saveSharedBrowserTabs,
  type BrowserTab,
} from './shared-browser-tabs'
afterEach(() => vi.unstubAllGlobals())
const local: BrowserTab = {
  id: 'local',
  kind: 'web',
  url: 'http://localhost:3000/',
  title: 'Local',
  profileId: 'work',
  visitedAt: 10,
}
const remote: BrowserTab = {
  id: 'remote',
  kind: 'remote',
  url: 'http://vpn.local/',
  title: 'Remote',
  profileId: 'personal',
  runtimeId: 'mac',
  visitedAt: 20,
}
it('orders by visits without changing session IDs, computer/profile ownership or the source list', () => {
  const tabs = [local, remote]
  const sorted = recentBrowserTabs(tabs)
  expect(sorted.map((tab) => tab.id)).toEqual(['remote', 'local'])
  expect(sorted[0]).toBe(remote)
  expect(sorted[1]).toBe(local)
  expect(tabs).toEqual([local, remote])
})
it('keeps temporary previews out of the tab list and visits until promotion', () => {
  const preview = { ...remote, id: 'preview', previewOf: local.id }
  expect(recentBrowserTabs([local, preview])).toEqual([local])
  expect(rememberBrowserVisit([local], preview)).toEqual([local])
  const promoted = { ...preview, previewOf: undefined }
  expect(recentBrowserTabs([local, promoted])[0]).toEqual(promoted)
  expect(rememberBrowserVisit([local], promoted)[0]).toEqual(promoted)
})
it('restores local and remote tabs with their profiles without storing runtime credentials', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  })
  saveSharedBrowserTabs({ tabs: [local, remote], active: 'remote' })
  expect(readSharedBrowserTabs()).toEqual({ state: { tabs: [local, remote], active: 'remote' } })
  expect([...values.values()][0]).not.toContain('token')
})

it('preserves panel visibility separately from thread links on open and recently closed tabs', () => {
  storage()
  const thread = { id: 'notes', runtimeId: 'mac' }
  const state = {
    tabs: [{ ...local, thread, threadPanelOpen: true }],
    active: local.id,
    closed: [{ ...remote, thread, threadPanelOpen: false }],
  }
  saveSharedBrowserTabs(state)
  expect(readSharedBrowserTabs().state).toEqual(state)
})

it('restores Keep awake without changing the tab computer or profile', () => {
  storage()
  const tabs = [{ ...local, keepAwake: true }, remote]
  saveSharedBrowserTabs({ tabs, active: 'remote' })
  expect(readSharedBrowserTabs().state?.tabs).toEqual(tabs)
})
it('keeps pinned tabs ahead of recent visits and restores them in their original profile', () => {
  storage()
  const tabs = [{ ...local, pinned: true, homeUrl: 'http://localhost:3000/home' }, remote]
  expect(recentBrowserTabs(tabs)[0].id).toBe('local')
  saveSharedBrowserTabs({ tabs, active: 'remote' })
  expect(readSharedBrowserTabs().state?.tabs).toEqual(tabs)
})
it('gives older pinned tabs a home while preserving an edited home across navigation', () => {
  storage()
  saveSharedBrowserTabs({ tabs: [{ ...local, pinned: true }], active: local.id })
  expect(readSharedBrowserTabs().state?.tabs[0]?.homeUrl).toBe(local.url)
  const navigated = {
    ...local,
    pinned: true,
    url: 'http://localhost:3000/other',
    homeUrl: 'http://vpn.local/home',
  }
  saveSharedBrowserTabs({ tabs: [navigated], active: local.id })
  expect(readSharedBrowserTabs().state?.tabs[0]).toEqual(navigated)
})
it('rejects malformed, duplicate or stale active-tab storage instead of reassigning ownership', () => {
  for (const value of [
    'bad json',
    JSON.stringify({ tabs: [local, local], active: local.id }),
    JSON.stringify({ tabs: [remote], active: 'missing' }),
  ]) {
    vi.stubGlobal('localStorage', { getItem: () => value })
    expect(readSharedBrowserTabs().error).toBeTruthy()
    expect(readSharedBrowserTabs().state).toBeUndefined()
  }
})
it('preserves literal multiline selections and source context in the draft quote', () => {
  expect(
    browserQuote({
      text: 'Keep  spaces\r\n\r\n<script>literal</script>',
      title: 'A page',
      url: 'http://vpn.local/',
    }),
  ).toBe('A page\nhttp://vpn.local/\n\n> Keep  spaces\n> \n> <script>literal</script>')
})

it('resolves searches and web addresses while preserving HTTP development connections', () => {
  expect(browserAddress('  react hooks  ')).toBe('https://www.google.com/search?q=react%20hooks')
  expect(browserAddress('example.com/docs')).toBe('https://example.com/docs')
  for (const value of ['http://tailscale-host:8080/', 'http://100.64.0.1/', 'http://[::1]:3000/'])
    expect(browserAddress(value)).toBe(value)
  expect(browserAddress('localhost:3000')).toBe('http://localhost:3000/')
  expect(browserAddress('192.168.1.2:8080')).toBe('http://192.168.1.2:8080/')
  expect(browserAddress('[::1]:3000')).toBe('http://[::1]:3000/')
  expect(browserAddress('')).toBe('')
  for (const value of [
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'ftp://example.com',
    'JaVaScRiPt:123',
  ])
    expect(() => browserAddress(value)).toThrow('Only HTTP and HTTPS addresses are supported.')
})

it('opens local HTML, PDF, and image paths/URLs and routes external app handoffs', () => {
  expect(browserAddressIntent('/Users/dominic/My Report.pdf')).toEqual({
    kind: 'navigate',
    url: 'file:///Users/dominic/My%20Report.pdf',
  })
  expect(browserAddressIntent('C:\\Users\\dominic\\demo.html')).toEqual({
    kind: 'navigate',
    url: 'file:///C:/Users/dominic/demo.html',
  })
  expect(browserAddressIntent('file:///tmp/screenshot.png')).toEqual({
    kind: 'navigate',
    url: 'file:///tmp/screenshot.png',
  })

  expect(browserAddressIntent('mailto:dominic@example.com')).toEqual({
    kind: 'handoff',
    url: 'mailto:dominic@example.com',
    scheme: 'mailto',
  })
  expect(browserAddressIntent('slack://open?team=T1')).toEqual({
    kind: 'handoff',
    url: 'slack://open?team=T1',
    scheme: 'slack',
  })
  expect(browserAddressIntent('vscode://file/tmp/index.ts')).toEqual({
    kind: 'handoff',
    url: 'vscode://file/tmp/index.ts',
    scheme: 'vscode',
  })
  expect(browserAddressIntent('tel:+31612345678')).toEqual({
    kind: 'handoff',
    url: 'tel:+31612345678',
    scheme: 'tel',
  })

  const dropped = extractDroppedBrowserFileUrls(
    [{ name: 'doc.pdf' } as File, { name: 'photo.png' } as File, { name: 'notes.txt' } as File],
    (file) => `/tmp/${file.name}`,
  )
  expect(dropped).toEqual({
    urls: ['file:///tmp/doc.pdf', 'file:///tmp/photo.png'],
    unsupportedNames: ['notes.txt'],
  })
})
it('deduplicates visits by page and source, keeps latest metadata, and bounds immutable MRU history', () => {
  const previous = [local, remote]
  const update = { ...local, id: 'new-session', title: 'Updated', visitedAt: 30 }
  const result = rememberBrowserVisit(previous, update)
  expect(result).toEqual([update, remote])
  expect(previous).toEqual([local, remote])
  expect(rememberBrowserVisit([remote, remote, local], update)).toEqual([update, remote])
  expect(browserPageKey({ ...local, runtimeId: 'ignored' })).toBe(browserPageKey(local))
  expect(browserPageKey({ ...remote, runtimeId: 'other' })).not.toBe(browserPageKey(remote))
  expect(browserPageKey({ ...remote, profileId: 'other' })).not.toBe(browserPageKey(remote))
  expect(
    rememberBrowserVisit(
      Array.from({ length: 2020 }, (_, i) => ({ ...local, url: `http://localhost/${i}` })),
      remote,
    ),
  ).toHaveLength(2000)
  expect(rememberBrowserVisit(previous, { ...local, url: '' })).toEqual(previous)
})
function storage(name = 'localStorage') {
  const values = new Map<string, string>()
  vi.stubGlobal(name, {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  return values
}
it('validates bounds and shapes for shared libraries and per-window recently closed tabs', () => {
  const values = storage()
  for (const [field, limit] of [
    ['bookmarks', 2000],
    ['visits', 2000],
  ] as const) {
    const valid = { bookmarks: [], visits: [], [field]: Array.from({ length: limit }, () => local) }
    saveSharedBrowserLibrary(valid)
    expect(readSharedBrowserLibrary()).toEqual(valid)
    for (const invalid of [
      Array.from({ length: limit + 1 }, () => local),
      [{ ...local, kind: 'unknown' }],
    ]) {
      const state = { ...valid, [field]: invalid }
      values.set(SHARED_BROWSER_LIBRARY_KEY, JSON.stringify(state))
      expect(readSharedBrowserLibrary().error).toBeTruthy()
      expect(() =>
        saveSharedBrowserLibrary({
          ...valid,
          [field]: Array.from({ length: limit + 1 }, () => local),
        }),
      ).toThrow('Saved browser library could not be restored.')
    }
  }
  saveSharedBrowserTabs({
    tabs: [local],
    active: local.id,
    closed: Array.from({ length: 20 }, () => remote),
  })
  expect(readSharedBrowserTabs().state?.closed).toHaveLength(20)
  expect(() =>
    saveSharedBrowserTabs({
      tabs: [local],
      active: local.id,
      closed: Array.from({ length: 21 }, () => remote),
    }),
  ).toThrow('Saved browser tabs could not be restored.')
})
it('uses current storage when a pending visit follows a clear in another window', async () => {
  storage()
  const initial = { bookmarks: [local], visits: [local] }
  saveSharedBrowserLibrary(initial)
  const request = vi.fn<(_name: string, save: () => unknown) => Promise<unknown>>((_name, save) =>
    Promise.resolve().then(save),
  )
  vi.stubGlobal('navigator', { locks: { request } })
  const pending = updateSharedBrowserLibrary((state) => ({
    ...state,
    visits: rememberBrowserVisit(state.visits, remote),
  }))
  saveSharedBrowserLibrary({ bookmarks: [remote], visits: [] })
  await pending
  expect(request).toHaveBeenCalledOnce()
  expect(readSharedBrowserLibrary()).toEqual({ bookmarks: [remote], visits: [remote] })
})
it('keeps the library when a lock or a storage write fails', async () => {
  const values = storage()
  const initial = { bookmarks: [local], visits: [remote] }
  saveSharedBrowserLibrary(initial)
  vi.stubGlobal('navigator', { locks: { request: () => Promise.reject(new Error('Lock denied')) } })
  const clear = () => updateSharedBrowserLibrary((state) => ({ ...state, visits: [] }))
  await expect(clear()).rejects.toThrow('Lock denied')
  expect(readSharedBrowserLibrary()).toEqual(initial)
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key),
    setItem: () => {
      throw new Error('Storage full')
    },
  })
  await expect(clear()).rejects.toThrow('Storage full')
  expect(readSharedBrowserLibrary()).toEqual(initial)
})
it('isolates windows and never lets unrelated tab saves overwrite the shared library', () => {
  const persistent = storage()
  const session = storage('sessionStorage')
  const windowId = '12345678-abcd-4321-abcd-123456789abc'
  const main = { tabs: [local], active: local.id, closed: [remote] }
  const second = { tabs: [remote], active: remote.id, closed: [local] }
  saveSharedBrowserTabs(main)
  saveSharedBrowserTabs(second, windowId)
  expect(readSharedBrowserTabs()).toEqual({ state: main })
  expect(readSharedBrowserTabs(windowId.toUpperCase())).toEqual({ state: second })
  const library = { bookmarks: [remote], visits: [local] }
  saveSharedBrowserLibrary(library)
  saveSharedBrowserTabs({ ...main, bookmarks: [], visits: [] })
  saveSharedBrowserTabs({ ...second, bookmarks: [], visits: [] }, windowId)
  expect(readSharedBrowserLibrary()).toEqual(library)
  expect([...persistent.keys()].sort()).toEqual(
    ['dovo.shared-browser-tabs.v1', SHARED_BROWSER_LIBRARY_KEY].sort(),
  )
  expect(session.size).toBe(1)
  // A fresh window session drops extra tabs while persistent main/library state remains.
  storage('sessionStorage')
  expect(readSharedBrowserTabs(windowId)).toEqual({})
  expect(readSharedBrowserTabs()).toEqual({ state: main })
  expect(readSharedBrowserLibrary()).toEqual(library)
  for (const invalid of ['', '../main', SHARED_BROWSER_LIBRARY_KEY, 'arbitrary', 'main.window']) {
    expect(() => saveSharedBrowserTabs(main, invalid)).toThrow('Invalid browser window ID')
    expect(readSharedBrowserTabs(invalid).error).toBeTruthy()
  }
})
it('previews saved tabs without migrating the legacy library', () => {
  const values = storage()
  const original = JSON.stringify({ tabs: [local], active: local.id, bookmarks: [remote] })
  values.set('dovo.shared-browser-tabs.v1', original)
  expect(readSharedBrowserTabs('main', { migrateLibrary: false }).state?.tabs).toEqual([local])
  expect([...values]).toEqual([['dovo.shared-browser-tabs.v1', original]])
})

it('migrates embedded main library once and preserves the original main key', () => {
  const values = storage()
  const legacyKey = 'dovo.shared-browser-tabs.v1'
  const legacy = {
    tabs: [local],
    active: local.id,
    bookmarks: [remote],
    visits: [local],
    closed: [remote],
  }
  values.set(legacyKey, JSON.stringify(legacy))
  expect(readSharedBrowserTabs()).toEqual({
    state: { tabs: [local], active: local.id, closed: [remote] },
  })
  expect(readSharedBrowserLibrary()).toEqual({ bookmarks: [remote], visits: [local] })
  saveSharedBrowserLibrary({ bookmarks: [], visits: [] })
  readSharedBrowserTabs()
  expect(readSharedBrowserLibrary()).toEqual({ bookmarks: [], visits: [] })
  saveSharedBrowserTabs(legacy)
  expect(JSON.parse(values.get(legacyKey)!)).toEqual({
    tabs: [local],
    active: local.id,
    closed: [remote],
  })
  expect(readSharedBrowserLibrary()).toEqual({ bookmarks: [], visits: [] })
})
it('can migrate before reading tabs and surfaces inaccessible or malformed library storage', () => {
  const values = storage()
  values.set(
    'dovo.shared-browser-tabs.v1',
    JSON.stringify({ tabs: [local], active: local.id, bookmarks: [remote] }),
  )
  expect(readSharedBrowserLibrary()).toEqual({ bookmarks: [remote], visits: [] })
  values.set(SHARED_BROWSER_LIBRARY_KEY, 'bad json')
  expect(readSharedBrowserLibrary().error).toBeTruthy()
  expect(readSharedBrowserTabs().state?.tabs).toEqual([local])
  expect(values.get(SHARED_BROWSER_LIBRARY_KEY)).toBe('bad json')
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('Storage blocked')
    },
  })
  expect(readSharedBrowserLibrary().error).toBeTruthy()
})

it('formats a page without an empty quote and preserves whitespace-only selections', () => {
  expect(browserQuote({ text: '', title: 'A page', url: 'http://localhost/' })).toBe(
    'A page\nhttp://localhost/',
  )
  expect(browserQuote({ text: '  \n\n ', title: 'A page', url: 'http://localhost/' })).toBe(
    'A page\nhttp://localhost/\n\n>   \n> \n>  ',
  )
})

it('rejects embedded credentials, unsupported schemes and oversized final addresses', () => {
  for (const input of [
    'http://user:password@localhost:3000',
    'https://user@example.com',
    'user@example.com',
  ])
    expect(() => browserAddress(input)).toThrow('Use an HTTP or HTTPS address without credentials.')
  for (const input of ['user:password@example.com', 'custom-app://open/page', 'intent:123'])
    expect(() => browserAddress(input)).toThrow('Only HTTP and HTTPS addresses are supported.')
  for (const input of [`https://example.com/${'x'.repeat(4096)}`, '字'.repeat(1000)])
    expect(() => browserAddress(input)).toThrow(
      'Browser addresses must be at most 4096 characters.',
    )
  const maximum = `https://example.com/${'x'.repeat(4096 - 'https://example.com/'.length)}`
  expect(browserAddress(maximum)).toBe(maximum)
})

it('keeps pinned order independent of activity and restores manual order after activity sorting', () => {
  const pinned = [
    { ...local, id: 'pin-a', pinned: true },
    { ...remote, id: 'pin-b', pinned: true },
  ]
  const tabs = [...pinned, local, remote]
  expect(recentBrowserTabs(tabs).map((tab) => tab.id)).toEqual([
    'pin-a',
    'pin-b',
    'remote',
    'local',
  ])
  expect(recentBrowserTabs(tabs, false).map((tab) => tab.id)).toEqual([
    'pin-a',
    'pin-b',
    'local',
    'remote',
  ])
  expect(tabs.map((tab) => tab.id)).toEqual(['pin-a', 'pin-b', 'local', 'remote'])
})
it('persists manual drags without altering identity, lifecycle or the active tab', () => {
  storage()
  const preview = { ...remote, id: 'preview', previewOf: local.id }
  const tabs = [local, preview, remote]
  const reordered = reorderBrowserTabs(tabs, 'remote', 'local', 'before', false)
  expect(reordered).toEqual([remote, local, preview])
  expect(reordered[0]).toBe(remote)
  saveSharedBrowserTabs({ tabs: reordered.filter((tab) => !tab.previewOf), active: local.id })
  expect(readSharedBrowserTabs().state?.tabs.map((tab) => tab.id)).toEqual(['remote', 'local'])
  expect(readSharedBrowserTabs().state?.active).toBe(local.id)
  expect(tabs).toEqual([local, preview, remote])
})
it('keeps detached pinned shortcuts in their manual slots across reload and reorder', () => {
  storage()
  const first = { ...local, id: 'first', pinned: true }
  const detached = {
    ...remote,
    id: 'detached',
    pinned: true,
    detached: 'original-native-key',
    nativeKey: 'original-native-key',
  }
  const last = { ...local, id: 'last', pinned: true }
  saveSharedBrowserTabs({ tabs: [first, detached, last, local], active: local.id })
  const restored = readSharedBrowserTabs().state!
  expect(restored.tabs[1]).toMatchObject(detached)
  expect(recentBrowserTabs(restored.tabs).map((tab) => tab.id)).toEqual([
    'first',
    'detached',
    'last',
    'local',
  ])
  const reordered = reorderBrowserTabs(restored.tabs, 'detached', 'first', 'before', true)
  saveSharedBrowserTabs({ tabs: reordered, active: local.id })
  expect(readSharedBrowserTabs().state?.tabs[0]).toMatchObject(detached)
})
it('reorders pinned tabs even in activity mode and rejects cross-group, hidden and automatic moves', () => {
  const first = { ...local, id: 'pin-a', pinned: true },
    second = { ...remote, id: 'pin-b', pinned: true }
  const snoozed = { ...remote, id: 'sleep', snoozedUntil: 1000 }
  const preview = { ...remote, id: 'preview', previewOf: local.id }
  const tabs = [first, local, second, remote, snoozed, preview]
  expect(
    recentBrowserTabs(reorderBrowserTabs(tabs, second.id, first.id, 'before', true, 0)).slice(0, 2),
  ).toEqual([second, first])
  for (const [source, target, activity] of [
    [local.id, remote.id, true],
    [first.id, local.id, false],
    [remote.id, snoozed.id, false],
    [preview.id, local.id, false],
    ['missing', local.id, false],
  ] as const) {
    expect(reorderBrowserTabs(tabs, source, target, 'after', activity, 0)).toBe(tabs)
  }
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

it.each([
  ['example.com/my notes?q=hello world', 'https://example.com/my%20notes?q=hello%20world'],
  ['//example.com/docs', 'https://example.com/docs'],
  ['LOCALHOST:3000/path', 'http://localhost:3000/path'],
  ['localhost:443/path', 'http://localhost:443/path'],
  ['api.dev.local:8080/test', 'http://api.dev.local:8080/test'],
  ['api.dev.lan/path', 'http://api.dev.lan/path'],
  ['service.internal', 'http://service.internal/'],
  ['app.localhost', 'http://app.localhost/'],
  ['[2001:db8::1]:8080/docs', 'http://[2001:db8::1]:8080/docs'],
  ['https://example.com/a b', 'https://example.com/a%20b'],
  ['http://vpn-host/path', 'http://vpn-host/path'],
  ['例え.jp', 'https://xn--r8jz45g.jp/'],
])('recognizes the website intent for %s', (input, url) => {
  expect(browserAddressIntent(input)).toEqual({ kind: 'navigate', url })
})

it.each([
  'what is node.js',
  'example.com vs example.org',
  'site:example.com hooks',
  'filetype:pdf',
  'error: connection refused',
  'node:fs',
  'react hooks',
  'my local server',
  '3.14',
  'v1.2.3',
])('keeps %s as a search', (input) => {
  expect(browserAddressIntent(input, { engine: 'duckduckgo' })).toEqual({
    kind: 'search',
    url: `https://duckduckgo.com/?q=${encodeURIComponent(input)}`,
  })
})

it('resolves DuckDuckGo-style search bangs while preserving explicit URLs and unknown bang fallbacks', () => {
  expect(browserAddressIntent('!gh react hooks')).toMatchObject({
    kind: 'search',
    url: 'https://github.com/search?q=react%20hooks',
    bang: { trigger: 'gh', query: 'react hooks', custom: false },
  })
  expect(browserAddressIntent('Array.prototype.map !mdn')).toMatchObject({
    kind: 'search',
    url: 'https://developer.mozilla.org/en-US/search?q=Array.prototype.map',
    bang: { trigger: 'mdn', query: 'Array.prototype.map', custom: false },
  })
  expect(browserAddressIntent('site:react.dev hooks !g')).toMatchObject({
    kind: 'search',
    url: 'https://www.google.com/search?q=site%3Areact.dev%20hooks',
    bang: { trigger: 'g', query: 'site:react.dev hooks' },
  })
  expect(browserAddressIntent('!gh')).toMatchObject({
    kind: 'search',
    url: 'https://github.com/',
    bang: { trigger: 'gh', query: '' },
  })
  expect(browserAddressIntent('!important css', { engine: 'duckduckgo' })).toEqual({
    kind: 'search',
    url: 'https://duckduckgo.com/?q=!important%20css',
  })
  expect(browserAddressIntent('https://example.com/?q=!g')).toEqual({
    kind: 'navigate',
    url: 'https://example.com/?q=!g',
  })
  expect(browserAddressIntent('localhost:3000/!gh')).toEqual({
    kind: 'navigate',
    url: 'http://localhost:3000/!gh',
  })
  const custom = [{ trigger: 'docs', name: 'LAN Docs', url: 'http://docs.lan/?q=%s' }]
  expect(browserAddress('!docs auth', undefined, custom)).toBe('http://docs.lan/?q=auth')
})

it('restores a reviewed set of links once into the chosen profile without carrying page identities', () => {
  const links = [
    local,
    remote,
    { ...remote, url: 'file:///tmp/no' },
    { ...remote, url: 'https://user:token@private.test' },
  ]
  const target = { ...local, thread: { id: 'sensitive', runtimeId: 'r' }, nativeKey: 'page' }
  const added = restoredLinkTabs([target, remote], links, target, 1000)
  expect(added).toEqual([
    {
      id: expect.any(String),
      title: remote.title,
      url: remote.url,
      profileId: 'work',
      kind: 'web',
      lastActiveAt: 1000,
    },
  ])
  expect(added[0]!.id).not.toBe(remote.id)
  expect(restoredLinkTabs([target, remote, ...added], links, target, 2000)).toEqual([])
  expect(restoredLinkTabs([local, remote], links, remote, 500)[0]).toMatchObject({
    kind: 'remote',
    runtimeId: 'mac',
    profileId: 'personal',
    url: local.url,
  })
  expect(() => restoredLinkTabs(Array(100).fill(local), links, local, 500)).toThrow('100')
  expect(() =>
    restoredLinkTabs(
      [],
      links,
      { ...local, profileId: 'private-00000000-0000-4000-8000-000000000001' },
      500,
    ),
  ).toThrow('regular')
})
it('limits extension moves and groups to regular tabs in the same local profile', () => {
  const other = { ...local, id: 'other', profileId: 'other' }
  const second = { ...local, id: 'two' }
  const privateTab = {
    ...local,
    id: 'secret',
    profileId: 'private-00000000-0000-4000-8000-000000000000',
  }
  const key = (id: string) => 'window:' + id
  const next = applyExtensionChanges(
    [local, remote, other, second, privateTab],
    [
      { action: 'move', profileId: 'work', key: key(second.id), index: 0 },
      ...[second, remote, privateTab, other].map((tab) => ({
        action: 'group' as const,
        profileId: tab === other ? 'work' : tab.profileId,
        key: key(tab.id),
        name: 'Docs',
        color: 'purple' as const,
      })),
    ],
    key,
  )
  expect(next).toEqual([
    { ...second, groupName: 'Docs', groupColor: 'purple' },
    remote,
    other,
    local,
    privateTab,
  ])
  expect(
    applyExtensionChanges(
      next,
      [{ action: 'ungroup', profileId: 'work', name: 'Docs', key: key(second.id) }],
      key,
    )[0].groupName,
  ).toBeUndefined()
})
