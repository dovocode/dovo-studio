import { beforeEach, afterEach, expect, it, vi } from 'vite-plus/test'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, mkdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const f = vi.hoisted(() => ({
  root: '',
  idleState: 'active' as 'active' | 'idle' | 'locked' | 'unknown',
  powerListeners: new Map<string, Set<() => void>>(),
  activeBlockers: new Set<number>(),
  nextBlockerId: 1,
}))
vi.mock('electron', () => ({
  app: { getPath: () => f.root },
  dialog: {},
  BrowserWindow: class {},
  shell: {},
  powerMonitor: {
    getSystemIdleState: vi.fn((_seconds: number) => f.idleState),
    on: vi.fn((event: string, listener: () => void) => {
      if (!f.powerListeners.has(event)) f.powerListeners.set(event, new Set())
      f.powerListeners.get(event)!.add(listener)
    }),
    removeListener: vi.fn((event: string, listener: () => void) => {
      f.powerListeners.get(event)?.delete(listener)
    }),
  },
  powerSaveBlocker: {
    start: vi.fn((_type: string) => {
      const id = f.nextBlockerId++
      f.activeBlockers.add(id)
      return id
    }),
    stop: vi.fn((id: number) => {
      f.activeBlockers.delete(id)
    }),
    isStarted: vi.fn((id: number) => f.activeBlockers.has(id)),
  },
  screen: {
    getAllDisplays: vi.fn(() => [
      {
        id: 1,
        label: 'Built-in Retina Display',
        internal: true,
        scaleFactor: 2,
        rotation: 0,
        bounds: { x: 0, y: 0, width: 1512, height: 982 },
        workArea: { x: 0, y: 25, width: 1512, height: 957 },
      },
    ]),
    getPrimaryDisplay: vi.fn(() => ({ id: 1 })),
  },
}))
import {
  attachExtensionBrowserAPIs,
  clearLocalBrowserHistory,
} from './browser-extension-browser-apis'
import { downloadFilename } from './browser-downloads'
import { extensionRedirectURL, isExtensionAuthRedirect } from './browser-identity'
type Extension = { id: string; name: string }
type Handler = (event: { extension: Extension }, ...args: unknown[]) => unknown
function fixture(profileId: string) {
  const handlers = new Map<string, Handler>()
  const grants = new Map([
    [
      'allowed',
      [
        'alarms',
        'bookmarks',
        'browsingData',
        'contextMenus',
        'downloads',
        'fontSettings',
        'history',
        'idle',
        'management',
        'power',
        'readingList',
        'search',
        'sessions',
        'storage',
        'system.cpu',
        'system.display',
        'system.memory',
        'system.storage',
        'tabs',
        'topSites',
      ],
    ],
    ['active-tab', ['activeTab']],
    ['host-scoped', [] as string[]],
    ['denied', [] as string[]],
  ])
  const origins = new Map<string, string[]>([
    ['allowed', ['<all_urls>']],
    ['active-tab', []],
    ['host-scoped', ['https://github.com/*']],
    ['denied', []],
  ])
  const extensions = [...grants.keys()].map((id) => ({ id, name: id }))
  const sendEvent = vi.fn<(...args: unknown[]) => void>()
  const clearCache = vi.fn(async () => undefined)
  const clearStorageData = vi.fn(async (_opts?: unknown) => undefined)
  const session = Object.assign(new EventEmitter(), {
    extensions: { getAllExtensions: () => extensions },
    clearCache,
    clearStorageData,
  })
  let nextTabId = 100
  const tabsById = new Map<number, ReturnType<typeof makeTab>>()
  const makeTab = (
    url: string,
    options?: {
      id?: number
      title?: string
      empty?: boolean
      destroyed?: boolean
      zoom?: number
      lang?: string
    },
  ) => {
    const id = options?.id ?? ++nextTabId
    let zoom = options?.zoom ?? 1
    const tab = {
      id,
      isDestroyed: () => options?.destroyed === true,
      getURL: () => url,
      getTitle: () => options?.title ?? `Title(${url})`,
      getZoomFactor: () => zoom,
      setZoomFactor: vi.fn((factor: number) => {
        zoom = factor
      }),
      loadURL: vi.fn(async (_nextUrl: string) => undefined),
      executeJavaScript: vi.fn(async () => options?.lang ?? ''),
      capturePage: vi.fn(async () => ({
        isEmpty: () => options?.empty === true,
        toDataURL: () => `data:image/png;base64,PNG(${url})`,
        toJPEG: (quality: number) => Buffer.from(`JPEG(${url},q=${quality})`),
      })),
    }
    tabsById.set(id, tab)
    return tab
  }
  let activeTab: ReturnType<typeof makeTab> | undefined = makeTab(
    'https://github.com/settings/two_factor_authentication',
    { id: 1, lang: 'en-US' },
  )
  const windows = new Map<number, { id: number; tab: ReturnType<typeof makeTab> }>()
  const tabSet = new Set<ReturnType<typeof makeTab>>()
  const tabToWindow = new WeakMap<ReturnType<typeof makeTab>, { id: number }>()
  const mainWin = { id: 1 }
  if (activeTab) {
    tabSet.add(activeTab)
    tabToWindow.set(activeTab, mainWin)
  }
  const setActiveTabSpy = vi.fn((tab: ReturnType<typeof makeTab>) => {
    activeTab = tab
  })
  const selectTabSpy = vi.fn()
  const createdTabs: Array<{ url?: string; active?: boolean }> = []
  const menus = new Map<string, Map<string | number, Record<string, unknown>>>([
    ['allowed', new Map([['save-otp', { id: 'save-otp', title: 'Save OTP', enabled: true }]])],
  ])
  const library = {
    ctx: {
      router: {
        apiHandler: () => (name: string, fn: Handler) => handlers.set(name, fn),
        sendEvent,
      },
      store: {
        getActiveTabOfCurrentWindow: () => activeTab,
        getWindowById: (id: number) => windows.get(id) ?? (id === 1 ? mainWin : undefined),
        getActiveTabFromWindow: (win: { tab: ReturnType<typeof makeTab> }) => win.tab,
        getTabById: (id: number) => tabsById.get(id),
        createTab: vi.fn(async (details: { url?: string; active?: boolean }) => {
          createdTabs.push(details)
          return makeTab(details.url ?? 'about:blank')
        }),
        tabs: tabSet,
        tabToWindow,
        setActiveTab: setActiveTabSpy,
        impl: { selectTab: selectTabSpy },
      },
    },
    api: {
      permissions: {
        getAll: ({ extension }: { extension: Extension }) => ({
          permissions: grants.get(extension.id),
          origins: origins.get(extension.id),
        }),
      },
      tabs: {
        getTabDetails: (tab: ReturnType<typeof makeTab>) => ({
          id: tab.id,
          url: tab.getURL(),
          title: tab.getTitle(),
        }),
      },
      contextMenus: { menus },
    },
  }
  const adapter = attachExtensionBrowserAPIs(library, {
    session: session as never,
    profileId,
    window: () => undefined,
  })
  const call = (name: string, raw?: unknown, id = 'allowed') =>
    handlers.get(name)!({ extension: { id, name: id } }, raw)
  const callArgs = (name: string, args: unknown[], id = 'allowed') =>
    handlers.get(name)!({ extension: { id, name: id } }, ...args)
  return {
    call,
    callArgs,
    sendEvent,
    grants,
    origins,
    adapter,
    makeTab,
    setActiveTab: (tab: ReturnType<typeof makeTab> | undefined) => {
      activeTab = tab
    },
    windows,
    clearCache,
    clearStorageData,
    createdTabs,
    menus,
    activeTab: () => activeTab,
    tabSet,
    tabToWindow,
    mainWin,
    setActiveTabSpy,
    selectTabSpy,
  }
}
beforeEach(async () => {
  f.root = await mkdtemp(join(tmpdir(), 'extension-browser-apis-'))
  f.idleState = 'active'
  f.powerListeners.clear()
  f.activeBlockers.clear()
  f.nextBlockerId = 1
})
afterEach(async () => {
  await rm(f.root, { recursive: true, force: true })
})
it('isolates profiles and targets events only to currently authorized extensions', () => {
  const work = fixture('work'),
    personal = fixture('personal')
  work.call('history.addUrl', { url: 'https://example.com/work' })
  expect(work.sendEvent).toHaveBeenCalledExactlyOnceWith(
    'allowed',
    'history.onVisited',
    expect.objectContaining({ url: 'https://example.com/work' }),
  )
  expect(personal.call('history.search', { text: '', startTime: 0 })).toEqual([])
  expect(() => work.call('history.search', { text: '' }, 'denied')).toThrow('permission')
  work.grants.set('allowed', [])
  expect(() => work.call('history.search', { text: '' })).toThrow('permission')
  expect(() => work.call('downloads.search', {})).toThrow('permission')
  work.adapter.dispose()
  personal.adapter.dispose()
})
it('validates API input and rejects unsupported download options instead of changing their meaning', () => {
  const { call, adapter } = fixture('work')
  expect(() => call('history.search', { text: '', maxResults: -1 })).toThrow(Error)
  expect(() => call('history.addUrl', { url: 'file:///etc/passwd' })).toThrow('web URLs')
  expect(() =>
    call('downloads.download', { url: 'https://example.com', method: 'POST', body: 'test' }),
  ).toThrow(Error)
  expect(() =>
    call('downloads.download', {
      url: 'https://example.com',
      headers: [{ name: 'x-test', value: 'ok\r\nCookie: injected' }],
    }),
  ).toThrow('header')
  expect(() => call('downloads.pause', 99)).toThrow('Invalid download ID')
  adapter.dispose()
})
it('clears extension-visible visits in open and inactive local profiles from the library', () => {
  const work = fixture('work')
  const inactive = fixture('personal')
  const page = { url: 'https://example.com/private-work' }
  work.call('history.addUrl', page)
  inactive.call('history.addUrl', page)
  inactive.adapter.dispose()
  clearLocalBrowserHistory()
  expect(work.call('history.getVisits', page)).toEqual([])
  expect(work.sendEvent).toHaveBeenCalledWith('allowed', 'history.onVisitRemoved', {
    allHistory: true,
    urls: [],
  })
  const reopened = fixture('personal')
  expect(reopened.call('history.search', { text: '', startTime: 0 })).toEqual([])
  work.call('history.addUrl', { url: 'https://example.com/after-clear' })
  expect(work.call('history.search', { text: '', startTime: 0 })).toHaveLength(1)
  work.adapter.dispose()
  reopened.adapter.dispose()
})
it('confines download names to Downloads, including existing symlinks', async () => {
  const root = join(f.root, 'Downloads'),
    outside = join(f.root, 'outside')
  await mkdir(root)
  await mkdir(outside)
  await symlink(outside, join(root, 'escape'), 'junction')
  expect(downloadFilename(root, 'nested/file.txt')).toBe(join(root, 'nested/file.txt'))
  for (const name of [
    '../escape.txt',
    '/absolute',
    'C:/windows',
    'nested\\escape',
    'a/../escape',
    'escape/file.txt',
  ])
    expect(() => downloadFilename(root, name)).toThrow(Error)
})
it('matches only the calling extension OAuth origin and treats redirect input as a path', () => {
  const id = 'a'.repeat(32)
  expect(extensionRedirectURL(id, '//other.example/path')).toBe(
    `https://${id}.chromiumapp.org/other.example/path`,
  )
  expect(isExtensionAuthRedirect(id, `https://${id}.chromiumapp.org/callback#token=test`)).toBe(
    true,
  )
  expect(isExtensionAuthRedirect(id, `https://${id}.chromiumapp.org.attacker.test/callback`)).toBe(
    false,
  )
  expect(isExtensionAuthRedirect(id, `http://${id}.chromiumapp.org/callback`)).toBe(false)
  expect(isExtensionAuthRedirect(id, `https://${'b'.repeat(32)}.chromiumapp.org/callback`)).toBe(
    false,
  )
})
it('captures the active web tab for extensions with host access or activeTab (1Password QR/OTP)', async () => {
  const { callArgs, makeTab, setActiveTab, windows, adapter } = fixture('work')
  try {
    // Default JPEG capture with no args (using <all_urls> host access)
    const defaultJpeg = await callArgs('tabs.captureVisibleTab', [])
    expect(defaultJpeg).toBe(
      `data:image/jpeg;base64,${Buffer.from('JPEG(https://github.com/settings/two_factor_authentication,q=92)').toString('base64')}`,
    )

    // PNG capture with (options) overload (1Password QR scanner style)
    const png = await callArgs('tabs.captureVisibleTab', [{ format: 'png' }], 'active-tab')
    expect(png).toBe(
      'data:image/png;base64,PNG(https://github.com/settings/two_factor_authentication)',
    )

    // PNG capture with (null, options) and (WINDOW_ID_CURRENT, options)
    expect(await callArgs('tabs.captureVisibleTab', [null, { format: 'png' }], 'host-scoped')).toBe(
      'data:image/png;base64,PNG(https://github.com/settings/two_factor_authentication)',
    )
    expect(await callArgs('tabs.captureVisibleTab', [-2, { format: 'jpeg', quality: 80 }])).toBe(
      `data:image/jpeg;base64,${Buffer.from('JPEG(https://github.com/settings/two_factor_authentication,q=80)').toString('base64')}`,
    )

    // Explicit windowId lookup
    const otherTab = makeTab('https://example.com/2fa')
    windows.set(42, { id: 42, tab: otherTab })
    expect(await callArgs('tabs.captureVisibleTab', [42, { format: 'png' }])).toBe(
      'data:image/png;base64,PNG(https://example.com/2fa)',
    )
    expect(otherTab.capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true })

    // Host-scoped extension is blocked on uncovered origins
    await expect(
      callArgs('tabs.captureVisibleTab', [42, { format: 'png' }], 'host-scoped'),
    ).rejects.toThrow('activeTab permission or host access')

    // Denied extension is blocked
    await expect(callArgs('tabs.captureVisibleTab', [], 'denied')).rejects.toThrow(
      'activeTab permission or host access',
    )

    // Restricted non-web URLs are always blocked
    for (const restricted of [
      'file:///etc/passwd',
      'chrome://settings',
      'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup.html',
      'about:blank',
    ]) {
      setActiveTab(makeTab(restricted))
      await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow(
        'Only web pages can be captured.',
      )
    }

    // Empty / destroyed / missing tabs and invalid options are rejected
    setActiveTab(makeTab('https://example.com/2fa', { empty: true }))
    await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow('no image to capture')
    setActiveTab(makeTab('https://example.com/2fa', { destroyed: true }))
    await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow('No active browser tab')
    setActiveTab(undefined)
    await expect(callArgs('tabs.captureVisibleTab', [])).rejects.toThrow('No active browser tab')
    await expect(callArgs('tabs.captureVisibleTab', [-1])).rejects.toThrow('No active browser tab')
    await expect(callArgs('tabs.captureVisibleTab', [1.5])).rejects.toThrow('Invalid window ID')
    await expect(callArgs('tabs.captureVisibleTab', [{ format: 'webp' }])).rejects.toThrow(Error)
    await expect(callArgs('tabs.captureVisibleTab', [{ quality: 101 }])).rejects.toThrow(Error)
  } finally {
    adapter.dispose()
  }
})
it('polls idle state before the first API call and stops on disposal', () => {
  vi.useFakeTimers()
  const { adapter, sendEvent } = fixture('work')
  try {
    f.idleState = 'idle'
    vi.advanceTimersByTime(5000)
    expect(sendEvent).toHaveBeenCalledWith('allowed', 'idle.onStateChanged', 'idle')
    adapter.dispose()
    sendEvent.mockClear()
    f.idleState = 'active'
    vi.advanceTimersByTime(5000)
    expect(sendEvent).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('bridges idle, topSites, browsingData, sessions, and extra tabs APIs with permission checks', async () => {
  const { call, callArgs, sendEvent, adapter, makeTab, clearCache, clearStorageData, createdTabs } =
    fixture('work')
  try {
    // Listener-only extensions must receive the first lock before querying state.
    for (const listener of f.powerListeners.get('lock-screen') ?? []) listener()
    expect(sendEvent).toHaveBeenCalledWith('allowed', 'idle.onStateChanged', 'locked')
    sendEvent.mockClear()
    expect(call('idle.queryState', 60)).toBe('active')
    f.idleState = 'idle'
    expect(call('idle.queryState', 60)).toBe('idle')
    expect(() => call('idle.queryState', 10)).toThrow(Error)
    expect(() => call('idle.queryState', 60, 'denied')).toThrow('permission')
    f.idleState = 'active'
    call('idle.setDetectionInterval', 30)
    for (const listener of f.powerListeners.get('lock-screen') ?? []) listener()
    expect(sendEvent).toHaveBeenCalledWith('allowed', 'idle.onStateChanged', 'locked')
    expect(sendEvent).not.toHaveBeenCalledWith('denied', 'idle.onStateChanged', 'locked')

    // topSites
    call('history.addUrl', { url: 'https://docs.dovo.dev/guide' })
    call('history.addUrl', { url: 'https://github.com/dovo/studio' })
    call('history.addUrl', { url: 'https://github.com/dovo/studio' })
    const top = call('topSites.get') as Array<{ url: string; title: string }>
    expect(top[0]?.url).toBe('https://github.com/dovo/studio')
    expect(top[1]?.url).toBe('https://docs.dovo.dev/guide')
    expect(() => call('topSites.get', undefined, 'denied')).toThrow('permission')

    // browsingData
    expect(call('browsingData.settings')).toMatchObject({
      dataRemovalPermitted: { cache: true, cookies: true, history: true, localStorage: true },
    })
    await callArgs('browsingData.remove', [
      { origins: ['https://example.com/path'] },
      { cookies: true, localStorage: true },
    ])
    await expect(
      callArgs('browsingData.remove', [
        { origins: ['https://example.com'] },
        { history: true, downloads: true, cache: true },
      ]),
    ).rejects.toThrow('Origin filtering')
    await expect(
      callArgs('browsingData.remove', [{ since: 500 }, { cookies: true, localStorage: true }]),
    ).rejects.toThrow('Time filtering')
    expect(clearStorageData).toHaveBeenCalledOnce()
    expect(clearCache).not.toHaveBeenCalled()
    expect(call('topSites.get')).not.toEqual([])
    await callArgs('browsingData.remove', [{}, { cache: true, history: true }])
    expect(clearCache).toHaveBeenCalledOnce()
    expect(clearStorageData).toHaveBeenCalledWith({
      origin: 'https://example.com',
      storages: ['cookies', 'localstorage'],
    })
    expect(call('topSites.get')).toEqual([])
    await expect(
      callArgs('browsingData.removeCookies', [{ origins: ['file:///etc/passwd'] }]),
    ).rejects.toThrow('http and https origins')
    expect(() => call('browsingData.settings', undefined, 'denied')).toThrow('permission')

    // sessions
    const closedWeb = makeTab('https://dovo.dev/docs', { id: 77, title: 'Dovo Docs' })
    const closedLocal = makeTab('file:///tmp/secret.txt', { id: 78, title: 'Secret' })
    adapter.removeTab(closedLocal as never)
    adapter.removeTab(closedWeb as never)
    const closed = call('sessions.getRecentlyClosed', { maxResults: 5 }) as Array<{
      tab: { sessionId: string; url: string; title: string }
    }>
    expect(closed).toHaveLength(1)
    expect(closed[0]?.tab).toMatchObject({ url: 'https://dovo.dev/docs', title: 'Dovo Docs' })
    const restored = (await call('sessions.restore', closed[0]!.tab.sessionId)) as {
      tab: { url: string }
    }
    expect(restored.tab.url).toBe('https://dovo.dev/docs')
    expect(call('sessions.getRecentlyClosed')).toEqual([])
    expect(() => call('sessions.getRecentlyClosed', {}, 'denied')).toThrow('permission')

    // tabs zoom, duplicate, detectLanguage
    expect(callArgs('tabs.getZoom', [1])).toBe(1)
    callArgs('tabs.setZoom', [1, 1.5])
    expect(callArgs('tabs.getZoom', [1])).toBe(1.5)
    callArgs('tabs.setZoom', [0])
    expect(callArgs('tabs.getZoom', [])).toBe(1)
    expect(() => callArgs('tabs.setZoom', [1, 9])).toThrow('between 0.25 and 5')
    expect(await callArgs('tabs.detectLanguage', [1])).toBe('en')
    const dup = (await call('tabs.duplicate', 1)) as { url: string }
    expect(dup.url).toBe('https://github.com/settings/two_factor_authentication')
    expect(createdTabs.at(-1)).toEqual({
      url: 'https://github.com/settings/two_factor_authentication',
      active: true,
    })
    expect(() => call('tabs.duplicate', 1, 'denied')).toThrow('permission')
  } finally {
    adapter.dispose()
  }
})
it('bridges alarms, contextMenus.update, action enable/disable, zoomSettings, search, and system info', async () => {
  const { call, callArgs, sendEvent, adapter, createdTabs, menus, activeTab } = fixture('work')
  try {
    // alarms
    callArgs('alarms.create', ['vault-lock', { delayInMinutes: 5, periodInMinutes: 10 }])
    const one = call('alarms.get', 'vault-lock') as { name: string; periodInMinutes?: number }
    expect(one).toMatchObject({ name: 'vault-lock', periodInMinutes: 10 })
    expect(call('alarms.getAll')).toHaveLength(1)
    expect(call('alarms.clear', 'vault-lock')).toBe(true)
    expect(call('alarms.get', 'vault-lock')).toBeUndefined()
    callArgs('alarms.create', ['instant', { when: Date.now() }])
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(sendEvent).toHaveBeenCalledWith(
      'allowed',
      'alarms.onAlarm',
      expect.objectContaining({ name: 'instant' }),
    )
    expect(() => callArgs('alarms.create', ['bad', {}])).toThrow('requires when')
    expect(() => call('alarms.getAll', undefined, 'denied')).toThrow('permission')

    // contextMenus.update
    callArgs('contextMenus.update', ['save-otp', { title: 'Scan QR Code', enabled: false }])
    expect(menus.get('allowed')!.get('save-otp')).toMatchObject({
      id: 'save-otp',
      title: 'Scan QR Code',
      enabled: false,
    })
    expect(() => callArgs('contextMenus.update', ['missing', { title: 'X' }])).toThrow(
      'Cannot find menu item',
    )
    expect(() => callArgs('contextMenus.update', ['save-otp', { title: 'X' }], 'denied')).toThrow(
      'permission',
    )

    // browserAction enable / disable / isEnabled
    expect(callArgs('browserAction.isEnabled', [])).toBe(true)
    callArgs('browserAction.disable', [1])
    expect(callArgs('browserAction.isEnabled', [1])).toBe(false)
    expect(adapter.isActionEnabled('allowed', 1)).toBe(false)
    expect(adapter.isActionEnabled('allowed', 2)).toBe(true)
    expect(callArgs('browserAction.isEnabled', [2])).toBe(true)
    callArgs('browserAction.disable', [])
    expect(callArgs('browserAction.isEnabled', [2])).toBe(false)
    callArgs('browserAction.enable', [1])
    expect(callArgs('browserAction.isEnabled', [1])).toBe(true)

    // tabs zoomSettings
    expect(callArgs('tabs.getZoomSettings', [1])).toEqual({
      mode: 'automatic',
      scope: 'per-origin',
      defaultZoomFactor: 1,
    })
    callArgs('tabs.setZoomSettings', [1, { mode: 'manual', scope: 'per-tab' }])
    expect(callArgs('tabs.getZoomSettings', [1])).toEqual({
      mode: 'manual',
      scope: 'per-tab',
      defaultZoomFactor: 1,
    })

    // search.query
    await call('search.query', { text: 'dovo studio', disposition: 'CURRENT_TAB' })
    expect(activeTab()!.loadURL).toHaveBeenCalledWith(
      'https://www.google.com/search?q=dovo%20studio',
    )
    await call('search.query', { text: '1password otp', disposition: 'NEW_TAB' })
    expect(createdTabs.at(-1)).toEqual({
      url: 'https://www.google.com/search?q=1password%20otp',
      active: true,
    })
    await expect(call('search.query', { text: '   ' })).rejects.toThrow('must not be empty')
    expect(() => call('search.query', { text: 'test' }, 'denied')).toThrow('permission')

    // system.memory, system.cpu, system.display
    const mem = call('system.memory.getInfo') as { capacity: number; availableCapacity: number }
    expect(mem.capacity).toBeGreaterThan(0)
    expect(mem.availableCapacity).toBeGreaterThanOrEqual(0)
    const cpu = call('system.cpu.getInfo') as { numOfProcessors: number; archName: string }
    expect(cpu.numOfProcessors).toBeGreaterThan(0)
    expect(cpu.archName).toBe(process.arch)
    const displays = call('system.display.getInfo') as Array<{
      id: string
      isPrimary: boolean
      dpiX: number
    }>
    expect(displays).toHaveLength(1)
    expect(displays[0]).toMatchObject({ id: '1', isPrimary: true, dpiX: 192 })
    expect(() => call('system.memory.getInfo', undefined, 'denied')).toThrow('permission')
    expect(() => call('system.cpu.getInfo', undefined, 'denied')).toThrow('permission')
    expect(() => call('system.display.getInfo', undefined, 'denied')).toThrow('permission')
  } finally {
    adapter.dispose()
  }
})
it('bridges runtime.getPlatformInfo, management, power, readingList, and storage.session', () => {
  const { call, callArgs, sendEvent, adapter } = fixture('work')
  try {
    // runtime.getPlatformInfo
    const platform = call('runtime.getPlatformInfo') as {
      os: string
      arch: string
      nacl_arch: string
    }
    expect(['mac', 'win', 'linux', 'openbsd']).toContain(platform.os)
    expect(platform.arch).toBe(platform.nacl_arch)

    // management: getSelf works without management permission; getAll/get require it
    expect(call('management.getSelf', undefined, 'denied')).toMatchObject({
      id: 'denied',
      name: 'denied',
      enabled: true,
      type: 'extension',
    })
    expect((call('management.getAll') as Array<{ id: string }>).length).toBeGreaterThanOrEqual(4)
    expect(call('management.get', 'allowed')).toMatchObject({ id: 'allowed' })
    expect(() => call('management.getAll', undefined, 'denied')).toThrow('permission')

    // power: keeps awake and releases cleanly on releaseKeepAwake and close()
    call('power.requestKeepAwake', 'display')
    expect(f.activeBlockers.size).toBe(1)
    call('power.requestKeepAwake', 'system')
    expect(f.activeBlockers.size).toBe(1)
    call('power.releaseKeepAwake')
    expect(f.activeBlockers.size).toBe(0)
    call('power.requestKeepAwake', 'display')
    expect(f.activeBlockers.size).toBe(1)
    adapter.close('allowed')
    expect(f.activeBlockers.size).toBe(0)
    expect(() => call('power.requestKeepAwake', 'system', 'denied')).toThrow('permission')

    // readingList
    call('readingList.addEntry', {
      url: 'https://dovo.dev/docs',
      title: 'Dovo Docs',
      hasBeenRead: false,
    })
    expect(sendEvent).toHaveBeenCalledWith(
      'allowed',
      'readingList.onEntryAdded',
      expect.objectContaining({ url: 'https://dovo.dev/docs', hasBeenRead: false }),
    )
    expect(call('readingList.query', { hasBeenRead: false })).toHaveLength(1)
    call('readingList.updateEntry', { url: 'https://dovo.dev/docs', hasBeenRead: true })
    expect(call('readingList.query', { hasBeenRead: true })).toHaveLength(1)
    call('readingList.removeEntry', { url: 'https://dovo.dev/docs' })
    expect(call('readingList.query', {})).toEqual([])
    expect(() =>
      call('readingList.addEntry', { url: 'file:///etc/passwd', title: 'No', hasBeenRead: false }),
    ).toThrow('http and https')
    expect(() => call('readingList.query', {}, 'denied')).toThrow('permission')

    // storage.session
    call('storage.session.set', { token: 'abc', count: 3 })
    expect(call('storage.session.get', 'token')).toEqual({ token: 'abc' })
    expect(call('storage.session.get', { token: 'x', missing: 42 })).toEqual({
      token: 'abc',
      missing: 42,
    })
    expect(call('storage.session.getBytesInUse', 'token') as number).toBeGreaterThan(0)
    call('storage.session.setAccessLevel', { accessLevel: 'TRUSTED_CONTEXTS' })
    call('storage.session.remove', 'token')
    expect(call('storage.session.get', null)).toEqual({ count: 3 })
    call('storage.session.clear')
    expect(call('storage.session.get', null)).toEqual({})
    expect(() => callArgs('storage.session.get', [null], 'denied')).toThrow('permission')
  } finally {
    adapter.dispose()
  }
})
it('bridges bookmarks, fontSettings, badgeTextColor, tabs.highlight, and system.storage', () => {
  const {
    call,
    callArgs,
    sendEvent,
    adapter,
    makeTab,
    tabSet,
    tabToWindow,
    mainWin,
    setActiveTabSpy,
    selectTabSpy,
  } = fixture('work')
  try {
    // bookmarks CRUD, search, move, remove, and persistence
    const folder = call('bookmarks.create', { parentId: '1', title: 'Work' }) as { id: string }
    const item = call('bookmarks.create', {
      parentId: folder.id,
      title: 'Dovo',
      url: 'https://dovo.dev/',
    }) as { id: string; url: string }
    expect(item.url).toBe('https://dovo.dev/')
    expect(sendEvent).toHaveBeenCalledWith(
      'allowed',
      'bookmarks.onCreated',
      item.id,
      expect.objectContaining({ title: 'Dovo' }),
    )
    expect(call('bookmarks.get', item.id)).toHaveLength(1)
    expect(call('bookmarks.getChildren', folder.id)).toHaveLength(1)
    expect(call('bookmarks.getRecent', 5)).toHaveLength(1)
    expect(call('bookmarks.search', 'dovo')).toHaveLength(1)
    callArgs('bookmarks.update', [item.id, { title: 'Dovo Studio' }])
    expect((call('bookmarks.get', item.id) as Array<{ title: string }>)[0]?.title).toBe(
      'Dovo Studio',
    )
    callArgs('bookmarks.move', [item.id, { parentId: '2', index: 0 }])
    expect(call('bookmarks.getChildren', '2')).toHaveLength(1)
    expect(() => call('bookmarks.remove', '1')).toThrow('root bookmark')
    expect(() =>
      call('bookmarks.create', { parentId: '1', title: 'Bad', url: 'file:///etc/passwd' }),
    ).toThrow('http and https')
    call('bookmarks.remove', item.id)
    call('bookmarks.removeTree', folder.id)
    expect(call('bookmarks.getChildren', '1')).toEqual([])
    expect(() => call('bookmarks.getTree', undefined, 'denied')).toThrow('permission')

    // fontSettings
    expect((call('fontSettings.getFontList') as unknown[]).length).toBeGreaterThan(0)
    call('fontSettings.setFont', { genericFamily: 'fixed', fontId: 'JetBrains Mono' })
    expect(call('fontSettings.getFont', { genericFamily: 'fixed' })).toMatchObject({
      fontId: 'JetBrains Mono',
    })
    call('fontSettings.clearFont', { genericFamily: 'fixed' })
    expect(call('fontSettings.getFont', { genericFamily: 'fixed' })).toMatchObject({
      fontId: 'monospace',
    })
    call('fontSettings.setDefaultFontSize', { pixelSize: 18 })
    expect(call('fontSettings.getDefaultFontSize')).toMatchObject({ pixelSize: 18 })
    call('fontSettings.clearDefaultFontSize')
    expect(call('fontSettings.getDefaultFontSize')).toMatchObject({ pixelSize: 16 })
    expect(() => call('fontSettings.getFontList', undefined, 'denied')).toThrow('permission')

    // browserAction badgeTextColor
    expect(call('browserAction.getBadgeTextColor', {})).toEqual([0, 0, 0, 0])
    call('browserAction.setBadgeTextColor', { color: '#fff' })
    expect(call('browserAction.getBadgeTextColor', {})).toEqual([255, 255, 255, 255])
    call('browserAction.setBadgeTextColor', { color: [10, 20, 30, 255], tabId: 1 })
    expect(call('browserAction.getBadgeTextColor', { tabId: 1 })).toEqual([10, 20, 30, 255])
    expect(() => call('browserAction.setBadgeTextColor', { color: 'not-a-color' })).toThrow(
      'Invalid badge text color',
    )

    // tabs.highlight
    const secondTab = makeTab('https://example.com/second', { id: 2 })
    tabSet.add(secondTab)
    tabToWindow.set(secondTab, mainWin)
    const win = call('tabs.highlight', { windowId: 1, tabs: 1 }) as { id: number }
    expect(win.id).toBe(1)
    expect(setActiveTabSpy).toHaveBeenCalledWith(secondTab)
    expect(selectTabSpy).toHaveBeenCalledWith(secondTab, mainWin)

    // system.storage
    const storage = call('system.storage.getInfo') as Array<{ capacity: number; type: string }>
    expect(storage.length).toBeGreaterThanOrEqual(1)
    expect(storage[0]?.capacity).toBeGreaterThan(0)
    expect(() => call('system.storage.getInfo', undefined, 'denied')).toThrow('permission')
  } finally {
    adapter.dispose()
  }
})
