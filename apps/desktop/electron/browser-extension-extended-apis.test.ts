import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'

const f = vi.hoisted(() => ({
  root: '',
  locale: 'nl-NL',
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => f.root,
    getLocale: () => f.locale,
  },
  dialog: {},
  BrowserWindow: class {},
  shell: {},
  powerMonitor: {
    getSystemIdleState: vi.fn<() => string>(() => 'active'),
    on: vi.fn<(...args: unknown[]) => void>(),
    removeListener: vi.fn<(...args: unknown[]) => void>(),
  },
  powerSaveBlocker: {
    start: vi.fn<() => number>(() => 1),
    stop: vi.fn<(...args: unknown[]) => void>(),
    isStarted: vi.fn<() => boolean>(() => false),
  },
  screen: {
    getAllDisplays: vi.fn<() => unknown[]>(() => []),
    getPrimaryDisplay: vi.fn<() => { id: number }>(() => ({ id: 1 })),
  },
}))

import { attachExtensionBrowserAPIs } from './browser-extension-browser-apis'
import {
  buildExtensionApisPostPreload,
  buildExtensionApisPrePreload,
  detectTextLanguage,
  matchWildcard,
  normalizeExtensionPanelPath,
  type ExtensionExtendedHostHooks,
} from './browser-extension-extended-apis'

type MockExtension = {
  id: string
  name: string
  manifest?: Record<string, unknown>
}
type Handler = (event: { extension: MockExtension }, ...args: unknown[]) => unknown

function createFixture(profileId = 'work', host?: ExtensionExtendedHostHooks) {
  const handlers = new Map<string, Handler>()
  const extAllowed = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const extHostScoped = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const extDenied = 'cccccccccccccccccccccccccccccccc'
  const extOmnibox = 'dddddddddddddddddddddddddddddddd'

  const extensions: MockExtension[] = [
    {
      id: extAllowed,
      name: 'Allowed Ext',
      manifest: {
        side_panel: { default_path: 'panel/default.html' },
      },
    },
    { id: extHostScoped, name: 'Host Scoped Ext', manifest: {} },
    { id: extDenied, name: 'Denied Ext', manifest: {} },
    {
      id: extOmnibox,
      name: 'Omnibox Ext',
      manifest: { omnibox: { keyword: 'docs' } },
    },
  ]

  const grants = new Map<string, string[]>([
    [
      extAllowed,
      [
        'browsingData',
        'cookies',
        'downloads',
        'management',
        'pageCapture',
        'power',
        'search',
        'sessions',
        'sidePanel',
        'tabGroups',
        'tabs',
      ],
    ],
    [extHostScoped, ['cookies', 'tabs']],
    [extDenied, []],
    [extOmnibox, ['tabs']],
  ])

  const origins = new Map<string, string[]>([
    [extAllowed, ['<all_urls>']],
    [extHostScoped, ['https://github.com/*']],
    [extDenied, ['<all_urls>']],
    [extOmnibox, []],
  ])

  const cookieStore: Array<{
    name: string
    value: string
    domain: string
    path: string
    secure: boolean
    httpOnly: boolean
    session: boolean
    hostOnly: boolean
  }> = [
    {
      name: 'gh_sess',
      value: '123',
      domain: 'github.com',
      path: '/',
      secure: true,
      httpOnly: true,
      session: true,
      hostOnly: true,
    },
    {
      name: 'bank_auth',
      value: 'secret',
      domain: 'bank.example',
      path: '/',
      secure: true,
      httpOnly: true,
      session: true,
      hostOnly: true,
    },
  ]

  const cookiesEmitter = Object.assign(new EventEmitter(), {
    get: vi.fn<(filter: Record<string, unknown>) => Promise<typeof cookieStore>>(
      async (filter: Record<string, unknown>) =>
        cookieStore.filter((cookie) => {
          if (typeof filter.name === 'string' && cookie.name !== filter.name) return false
          if (typeof filter.domain === 'string' && cookie.domain !== filter.domain) return false
          if (typeof filter.url === 'string') {
            const host = new URL(filter.url).hostname
            if (cookie.domain !== host && !host.endsWith(`.${cookie.domain}`)) return false
          }
          return true
        }),
    ),
    set: vi.fn<(details: Record<string, unknown>) => Promise<void>>(
      async (details: Record<string, unknown>) => {
        const host =
          typeof details.domain === 'string'
            ? details.domain
            : new URL(String(details.url)).hostname
        cookieStore.push({
          name: typeof details.name === 'string' ? details.name : '',
          value: typeof details.value === 'string' ? details.value : '',
          domain: host,
          path: typeof details.path === 'string' ? details.path : '/',
          secure: Boolean(details.secure),
          httpOnly: Boolean(details.httpOnly),
          session: details.expirationDate === undefined,
          hostOnly: details.domain === undefined,
        })
      },
    ),
    remove: vi.fn<(url: string, name: string) => Promise<void>>(
      async (url: string, name: string) => {
        const host = new URL(url).hostname
        const idx = cookieStore.findIndex((c) => c.domain === host && c.name === name)
        if (idx >= 0) cookieStore.splice(idx, 1)
      },
    ),
  })

  const upstreamCookieChanged = vi.fn<(...args: unknown[]) => void>()
  cookiesEmitter.on('changed', upstreamCookieChanged)

  const clearCache = vi.fn<() => Promise<void>>(async () => undefined)
  const clearStorageData = vi.fn<(opts?: unknown) => Promise<void>>(
    async (_opts?: unknown) => undefined,
  )
  const session = Object.assign(new EventEmitter(), {
    extensions: { getAllExtensions: () => extensions },
    cookies: cookiesEmitter,
    clearCache,
    clearStorageData,
  })

  const otherSession = Object.assign(new EventEmitter(), {
    extensions: { getAllExtensions: () => [] },
  })

  const sendEvent = vi.fn<(...args: unknown[]) => void>()
  const tabsById = new Map<number, ReturnType<typeof makeTab>>()
  const tabSet = new Set<ReturnType<typeof makeTab>>()
  const tabToWindow = new WeakMap<
    ReturnType<typeof makeTab>,
    { id: number; isDestroyed: () => boolean }
  >()
  const tabDetailsCache = new Map<number, Record<string, unknown>>()
  const mainWin = { id: 1, isDestroyed: () => false }
  const secondWin = { id: 2, isDestroyed: () => false }
  const windows = new Map<
    number,
    { id: number; isDestroyed: () => boolean; tab?: ReturnType<typeof makeTab> }
  >([
    [1, mainWin],
    [2, secondWin],
  ])

  let nextTabId = 10
  const makeTab = (
    url: string,
    opts?: {
      id?: number
      win?: { id: number; isDestroyed: () => boolean }
      sessionOverride?: unknown
      savePageImpl?: (target: string, format: string) => Promise<void>
      zoom?: number
    },
  ) => {
    const id = opts?.id ?? ++nextTabId
    let currentUrl = url
    let zoom = opts?.zoom ?? 1
    const emitter = new EventEmitter()
    const tab = Object.assign(emitter, {
      id,
      session: opts?.sessionOverride ?? session,
      isDestroyed: () => false,
      getURL: () => currentUrl,
      setURL: (next: string) => {
        currentUrl = next
      },
      getTitle: () => `Title(${currentUrl})`,
      getZoomFactor: () => zoom,
      setZoomFactor: vi.fn<(next: number) => void>((next: number) => {
        zoom = next
      }),
      loadURL: vi.fn<(next: string) => Promise<void>>(async (_next: string) => undefined),
      savePage: vi.fn<(target: string, format: string) => Promise<void>>(
        opts?.savePageImpl ??
          (async (target: string, _format: string) => {
            await writeFile(
              target,
              `From: <Saved>\r\nContent-Type: multipart/related\r\n\r\nURL=${currentUrl}`,
            )
          }),
      ),
    })
    tabsById.set(id, tab)
    tabSet.add(tab)
    tabToWindow.set(tab, opts?.win ?? mainWin)
    return tab
  }

  const tab1 = makeTab('https://github.com/dovo/studio', { id: 1, win: mainWin })
  const tab2 = makeTab('https://docs.dovo.dev/browser', { id: 2, win: mainWin })
  const tab3 = makeTab('https://example.com/other-win', { id: 3, win: secondWin })
  let activeTab: ReturnType<typeof makeTab> | undefined = tab1
  const createdTabs: Array<{ url?: string; active?: boolean }> = []

  const library = {
    ctx: {
      router: {
        apiHandler: () => (name: string, fn: Handler) => handlers.set(name, fn),
        sendEvent,
      },
      store: {
        getActiveTabOfCurrentWindow: () => activeTab,
        getWindowById: (id: number) => windows.get(id),
        getActiveTabFromWindow: (win: { id: number; tab?: ReturnType<typeof makeTab> }) =>
          win.tab ?? (win.id === 1 ? activeTab : tab3),
        getTabById: (id: number) => tabsById.get(id),
        createTab: vi.fn<
          (details: { url?: string; active?: boolean }) => Promise<ReturnType<typeof makeTab>>
        >(async (details: { url?: string; active?: boolean }) => {
          createdTabs.push(details)
          return makeTab(details.url ?? 'about:blank')
        }),
        tabs: tabSet,
        tabToWindow,
        tabDetailsCache,
      },
    },
    api: {
      permissions: {
        getAll: ({ extension }: { extension: MockExtension }) => ({
          permissions: grants.get(extension.id),
          origins: origins.get(extension.id),
        }),
      },
      tabs: {
        getTabDetails: (tab: ReturnType<typeof makeTab>) => {
          const details: Record<string, unknown> = {
            id: tab.id,
            url: tab.getURL(),
            title: tab.getTitle(),
            groupId: -1,
            discarded: false,
            index: -1,
          }
          adapter.assignTabDetails(details, tab as never)
          return details
        },
      },
      cookies: {
        onChanged: upstreamCookieChanged,
      },
    },
  }

  const adapter = attachExtensionBrowserAPIs(library, {
    session: session as never,
    profileId,
    window: () => undefined,
    host,
  })

  const call = (name: string, args: unknown[] = [], extensionId = extAllowed) => {
    const ext = extensions.find((item) => item.id === extensionId) ?? {
      id: extensionId,
      name: extensionId,
    }
    const handler = handlers.get(name)
    if (!handler) throw new Error(`Missing handler: ${name}`)
    return handler({ extension: ext }, ...args)
  }

  return {
    adapter,
    call,
    sendEvent,
    grants,
    origins,
    cookiesEmitter,
    upstreamCookieChanged,
    clearCache,
    clearStorageData,
    createdTabs,
    otherSession,
    makeTab,
    tab1,
    tab2,
    tab3,
    setActiveTab: (next: ReturnType<typeof makeTab> | undefined) => {
      activeTab = next
    },
    ids: { extAllowed, extHostScoped, extDenied, extOmnibox },
  }
}

beforeEach(async () => {
  f.root = await mkdtemp(join(tmpdir(), 'extension-extended-apis-'))
  f.locale = 'nl-NL'
})

afterEach(async () => {
  await rm(f.root, { recursive: true, force: true })
})

it('rejects private profiles and isolates tabs across Electron sessions', async () => {
  expect(() => createFixture('private-00000000-0000-4000-8000-000000000001')).toThrow(
    'Private profiles do not run browser extensions.',
  )
  const fx = createFixture('work')
  try {
    const foreignTab = fx.makeTab('https://secret.example/private', {
      id: 99,
      sessionOverride: fx.otherSession,
    })
    expect(() => fx.call('tabs.group', [{ tabIds: [foreignTab.id] }])).toThrow('No tab with id: 99')
    expect(() => fx.call('tabs.move', [foreignTab.id, { index: 0 }])).toThrow('No tab with id: 99')
    await expect(fx.call('tabs.discard', [foreignTab.id])).rejects.toThrow('No tab with id: 99')
    await expect(fx.call('pageCapture.saveAsMHTML', [{ tabId: foreignTab.id }])).rejects.toThrow(
      'No tab with id: 99',
    )
    expect(() =>
      fx.call('sidePanel.setOptions', [{ tabId: foreignTab.id, path: 'panel.html' }]),
    ).toThrow('No tab with id: 99')
  } finally {
    fx.adapter.dispose()
  }
})

it('implements tabGroups + tabs.group/ungroup with permissions, details enrichment, and cleanup', () => {
  const onTabGroupsChanged = vi.fn<(...args: unknown[]) => void>()
  const moveTab = vi.fn<(...args: unknown[]) => void>()
  const fx = createFixture('work', { onTabGroupsChanged, moveTab })
  try {
    const groupId = fx.call('tabs.group', [{ tabIds: [1, 2] }]) as number
    expect(groupId).toBe(1)
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extAllowed,
      'tabGroups.onCreated',
      expect.objectContaining({ id: 1, color: 'grey', title: '', collapsed: false, windowId: 1 }),
    )
    expect(fx.sendEvent).not.toHaveBeenCalledWith(
      fx.ids.extDenied,
      'tabGroups.onCreated',
      expect.anything(),
    )

    // assignTabDetails reflects live groupId
    const details: Record<string, unknown> = { id: 1, groupId: -1 }
    fx.adapter.assignTabDetails(details, fx.tab1 as never)
    expect(details.groupId).toBe(1)

    // Update & wildcard query
    const updated = fx.call('tabGroups.update', [
      groupId,
      { title: 'Work Research', color: 'blue', collapsed: true },
    ])
    expect(updated).toMatchObject({
      id: groupId,
      title: 'Work Research',
      color: 'blue',
      collapsed: true,
    })
    expect(
      fx.call('tabGroups.query', [{ title: 'Work*', color: 'blue', windowId: -2 }]),
    ).toHaveLength(1)
    expect(fx.call('tabGroups.query', [{ title: 'Personal*' }])).toEqual([])

    // Move group triggers host hook & event
    fx.call('tabGroups.move', [groupId, { windowId: 2, index: 0 }])
    expect(moveTab).toHaveBeenCalledTimes(2)
    expect(moveTab).toHaveBeenNthCalledWith(1, 'work', fx.tab1, { windowId: 2, index: 0 })
    expect(moveTab).toHaveBeenNthCalledWith(2, 'work', fx.tab2, { windowId: 2, index: 1 })
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extAllowed,
      'tabGroups.onMoved',
      expect.objectContaining({ id: groupId, windowId: 2 }),
    )

    // Validation & permission gates
    expect(() => fx.call('tabGroups.update', [groupId, { color: 'magenta' }])).toThrow(Error)
    expect(() =>
      fx.call('tabs.group', [{ groupId, tabIds: [1], createProperties: { windowId: 1 } }]),
    ).toThrow('Cannot specify both groupId and createProperties')
    expect(() => fx.call('tabs.group', [{ tabIds: [1, 3] }])).toThrow('same browser window')
    expect(() => fx.call('tabGroups.get', [groupId], fx.ids.extDenied)).toThrow('permission')

    // Ungrouping + closing last tab deletes group and emits onRemoved
    fx.call('tabs.ungroup', [1])
    expect(fx.adapter.tabGroups()[0]?.tabIds).toEqual([2])
    fx.adapter.removeTab(fx.tab2 as never)
    expect(fx.adapter.tabGroups()).toEqual([])
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extAllowed,
      'tabGroups.onRemoved',
      expect.objectContaining({ id: groupId }),
    )
    expect(onTabGroupsChanged).toHaveBeenCalled()
  } finally {
    fx.adapter.dispose()
  }
})

it('implements sidePanel options, strict path confinement, host integration, and action click behavior', async () => {
  const openSidePanel = vi.fn<(...args: unknown[]) => void>()
  const fx = createFixture('work', { openSidePanel })
  try {
    // Manifest default_path is surfaced
    expect(fx.call('sidePanel.getOptions', [{}])).toEqual({
      path: 'panel/default.html',
      enabled: true,
    })

    // Per-tab override and panel behavior
    fx.call('sidePanel.setOptions', [{ tabId: 1, path: '/panel/tab.html?v=2#main', enabled: true }])
    expect(fx.call('sidePanel.getOptions', [{ tabId: 1 }])).toEqual({
      tabId: 1,
      path: 'panel/tab.html?v=2#main',
      enabled: true,
    })
    fx.call('sidePanel.setPanelBehavior', [{ openPanelOnActionClick: true }])
    expect(fx.call('sidePanel.getPanelBehavior')).toEqual({ openPanelOnActionClick: true })

    // Opens via host hook with normalized extension URL
    await fx.call('sidePanel.open', [{ tabId: 1 }])
    expect(openSidePanel).toHaveBeenCalledWith({
      profileId: 'work',
      extensionId: fx.ids.extAllowed,
      tabId: 1,
      windowId: 1,
      path: 'panel/tab.html?v=2#main',
      url: `chrome-extension://${fx.ids.extAllowed}/panel/tab.html?v=2#main`,
    })

    // Toolbar action click honors openPanelOnActionClick
    openSidePanel.mockClear()
    expect(await fx.adapter.openSidePanelOnActionClick(fx.ids.extAllowed, 1)).toBe(true)
    expect(openSidePanel).toHaveBeenCalledOnce()

    // Rejects path traversal, external origins, and other extension origins
    for (const badPath of [
      '../secret.html',
      'panel/../../outside.html',
      'https://evil.example/panel.html',
      'file:///etc/passwd',
      'javascript:alert(1)',
      `chrome-extension://${fx.ids.extDenied}/panel.html`,
    ]) {
      expect(() => fx.call('sidePanel.setOptions', [{ path: badPath }])).toThrow(Error)
    }

    // Disabling sidePanel prevents open and action click
    fx.call('sidePanel.setOptions', [{ tabId: 1, enabled: false }])
    await expect(fx.call('sidePanel.open', [{ tabId: 1 }])).rejects.toThrow(
      'No active side panel is available',
    )
    expect(await fx.adapter.openSidePanelOnActionClick(fx.ids.extAllowed, 1)).toBe(false)

    // Permission gate and cleanup
    expect(() => fx.call('sidePanel.getOptions', [{}], fx.ids.extDenied)).toThrow('permission')
    fx.adapter.close(fx.ids.extAllowed)
    expect(fx.call('sidePanel.getPanelBehavior')).toEqual({ openPanelOnActionClick: false })
  } finally {
    fx.adapter.dispose()
  }

  // Fallback when host.openSidePanel is not wired opens a tab with the extension panel URL
  const fallback = createFixture('work')
  try {
    await fallback.call('sidePanel.open', [{ tabId: 1 }])
    expect(fallback.createdTabs.at(-1)).toEqual({
      url: `chrome-extension://${fallback.ids.extAllowed}/panel/default.html`,
      active: true,
    })
  } finally {
    fallback.adapter.dispose()
  }
})

it('captures web pages as MHTML via pageCapture and enforces scheme and mid-flight permission checks', async () => {
  const fx = createFixture('work')
  try {
    const result = (await fx.call('pageCapture.saveAsMHTML', [{ tabId: 1 }])) as {
      base64: string
      mimeType: string
    }
    expect(result.mimeType).toBe('multipart/related')
    expect(Buffer.from(result.base64, 'base64').toString('utf8')).toContain(
      'URL=https://github.com/dovo/studio',
    )

    // Permission gate
    expect(() => fx.call('pageCapture.saveAsMHTML', [{ tabId: 1 }], fx.ids.extDenied)).toThrow(
      'permission',
    )

    // Restricted URLs blocked
    for (const restricted of [
      'file:///etc/passwd',
      'chrome://settings',
      `chrome-extension://${fx.ids.extAllowed}/panel.html`,
      'about:blank',
    ]) {
      const restrictedTab = fx.makeTab(restricted)
      await expect(
        fx.call('pageCapture.saveAsMHTML', [{ tabId: restrictedTab.id }]),
      ).rejects.toThrow('Only web pages can be captured as MHTML.')
    }

    // Revoking permission while savePage is running rejects before returning bytes
    const raceTab = fx.makeTab('https://example.com/race', {
      savePageImpl: async (target) => {
        await writeFile(target, 'MHTML-DATA')
        fx.grants.set(fx.ids.extAllowed, [])
      },
    })
    await expect(fx.call('pageCapture.saveAsMHTML', [{ tabId: raceTab.id }])).rejects.toThrow(
      'pageCapture permission was removed.',
    )
  } finally {
    fx.adapter.dispose()
  }
})

it('implements omnibox keyword dispatch, suggestion ownership, and cleanup', async () => {
  const fx = createFixture('work')
  try {
    expect(fx.adapter.omnibox.keywords()).toEqual([
      { extensionId: fx.ids.extOmnibox, keyword: 'docs', name: 'Omnibox Ext' },
    ])

    // Only keyword-owning extensions can call setDefaultSuggestion
    expect(() =>
      fx.call('omnibox.setDefaultSuggestion', [{ description: 'Nope' }], fx.ids.extAllowed),
    ).toThrow('omnibox.keyword')
    fx.call(
      'omnibox.setDefaultSuggestion',
      [{ description: 'Search Dovo docs for %s' }],
      fx.ids.extOmnibox,
    )
    expect(fx.adapter.omnibox.getDefaultSuggestion('docs')).toBe('Search Dovo docs for %s')

    // Dispatch input change and respond from owning extension
    expect(fx.adapter.omnibox.startInput('docs')).toBe(true)
    const pending = fx.adapter.omnibox.changeInput('docs', 'tabs')
    const changeCall = fx.sendEvent.mock.calls.find((c) => c[1] === 'omnibox.onInputChanged')
    expect(changeCall?.[0]).toBe(fx.ids.extOmnibox)
    const requestId = changeCall?.[2] as string
    expect(changeCall?.[3]).toBe('tabs')

    // Spoofed response from another extension is ignored
    expect(
      fx.call(
        'omnibox._respond',
        [requestId, [{ content: 'evil', description: 'Spoofed' }]],
        fx.ids.extAllowed,
      ),
    ).toBe(false)

    // Real owner resolves query
    expect(
      fx.call(
        'omnibox._respond',
        [requestId, [{ content: 'tabs-api', description: 'Chrome Tabs API', deletable: true }]],
        fx.ids.extOmnibox,
      ),
    ).toBe(true)
    await expect(pending).resolves.toEqual([
      { content: 'tabs-api', description: 'Chrome Tabs API', deletable: true },
    ])

    fx.adapter.omnibox.enterInput('docs', 'tabs-api', 'newForegroundTab')
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extOmnibox,
      'omnibox.onInputEntered',
      'tabs-api',
      'newForegroundTab',
    )

    // Unloading extension resolves pending queries with []
    const dangling = fx.adapter.omnibox.changeInput('docs', 'pending')
    fx.adapter.close(fx.ids.extOmnibox)
    await expect(dangling).resolves.toEqual([])
  } finally {
    fx.adapter.dispose()
  }
})

it('implements tabs.move, tabs.discard, tabs.onZoomChange, browsingData helpers, i18n, sessions, management, and power', async () => {
  const moveTab = vi.fn<(...args: unknown[]) => void>()
  const discardTab = vi.fn<(...args: unknown[]) => void>()
  const fx = createFixture('work', { moveTab, discardTab })
  try {
    // tabs.move
    const moved = fx.call('tabs.move', [2, { index: 0 }]) as { id: number; index: number }
    expect(moved).toMatchObject({ id: 2, index: 0 })
    expect(moveTab).toHaveBeenCalledWith('work', fx.tab2, { windowId: 1, index: 0 })
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extAllowed,
      'tabs.onMoved',
      2,
      expect.objectContaining({ windowId: 1, toIndex: 0 }),
    )

    // tabs.discard refuses active tab, discards inactive tab, and clears on selectTab
    await expect(fx.call('tabs.discard', [1])).rejects.toThrow('Cannot discard the active tab')
    const discarded = (await fx.call('tabs.discard', [2])) as { id: number; discarded: boolean }
    expect(discarded).toMatchObject({ id: 2, discarded: true })
    expect(discardTab).toHaveBeenCalledWith('work', fx.tab2)
    const tab2Details: Record<string, unknown> = { id: 2, discarded: false }
    fx.adapter.assignTabDetails(tab2Details, fx.tab2 as never)
    expect(tab2Details.discarded).toBe(true)
    fx.adapter.selectTab(fx.tab2 as never)
    fx.adapter.assignTabDetails(tab2Details, fx.tab2 as never)
    expect(tab2Details.discarded).toBe(false)

    // tabs.setZoom emits tabs.onZoomChange
    fx.call('tabs.setZoom', [1, 1.25])
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extAllowed,
      'tabs.onZoomChange',
      expect.objectContaining({ tabId: 1, oldZoomFactor: 1, newZoomFactor: 1.25 }),
    )

    // browsingData extended removal methods
    await fx.call('browsingData.removeIndexedDB', [{ origins: ['https://example.com'] }])
    expect(fx.clearStorageData).toHaveBeenCalledWith({
      origin: 'https://example.com',
      storages: ['indexdb'],
    })
    await fx.call('browsingData.removeServiceWorkers', [{}])
    expect(fx.clearStorageData).toHaveBeenCalledWith({ storages: ['serviceworkers'] })
    await fx.call('browsingData.removeCacheStorage', [{}])
    expect(fx.clearStorageData).toHaveBeenCalledWith({ storages: ['cachestorage'] })
    await fx.call('browsingData.removeDownloads', [{}])
    expect(fx.call('browsingData.settings')).toMatchObject({
      dataRemovalPermitted: {
        downloads: true,
        indexedDB: true,
        serviceWorkers: true,
        cacheStorage: true,
      },
    })

    // i18n, sessions.getDevices, management.getPermissionWarningsByManifest, power.reportActivity, extension.isAllowed*
    expect(fx.call('i18n.getAcceptLanguages')).toEqual(['nl-NL', 'nl'])
    expect(
      fx.call('i18n.detectLanguage', ['The quick brown fox jumps over the lazy dog']),
    ).toMatchObject({
      isReliable: true,
      languages: [{ language: 'en', percentage: 100 }],
    })
    expect(detectTextLanguage('こんにちは世界、これは日本語のテストです')).toMatchObject({
      isReliable: true,
      languages: [{ language: 'ja', percentage: 100 }],
    })
    expect(detectTextLanguage('Привет мир, это тест на русском языке')).toMatchObject({
      isReliable: true,
      languages: [{ language: 'ru', percentage: 100 }],
    })
    expect(detectTextLanguage('')).toEqual({ isReliable: false, languages: [] })

    expect(fx.call('sessions.getDevices', [{}])).toEqual([])
    expect(() => fx.call('sessions.getDevices', [{}], fx.ids.extDenied)).toThrow('permission')

    expect(
      fx.call(
        'management.getPermissionWarningsByManifest',
        [
          JSON.stringify({
            permissions: ['tabs', 'cookies'],
            host_permissions: ['https://github.com/*'],
          }),
        ],
        fx.ids.extDenied,
      ),
    ).toEqual(['tabs', 'cookies', 'https://github.com/*'])
    expect(() => fx.call('management.getPermissionWarningsByManifest', ['not-json'])).toThrow(
      'Invalid manifest JSON',
    )

    expect(fx.call('power.reportActivity')).toBeUndefined()
    expect(() => fx.call('power.reportActivity', [], fx.ids.extDenied)).toThrow('permission')
    expect(fx.call('extension.isAllowedIncognitoAccess')).toBe(false)
    expect(fx.call('extension.isAllowedFileSchemeAccess')).toBe(false)
  } finally {
    fx.adapter.dispose()
  }
})

it('enforces cookies permission and host-origin boundaries on API calls and onChanged events', async () => {
  const fx = createFixture('work')
  try {
    // Host-scoped extension can read github.com cookies but NEVER bank.example cookies
    const gh = await fx.call(
      'cookies.get',
      [{ url: 'https://github.com/', name: 'gh_sess' }],
      fx.ids.extHostScoped,
    )
    expect(gh).toMatchObject({ name: 'gh_sess', domain: 'github.com', storeId: '0' })

    const allScoped = (await fx.call('cookies.getAll', [{}], fx.ids.extHostScoped)) as Array<{
      domain: string
    }>
    expect(allScoped.map((c) => c.domain)).toEqual(['github.com'])

    await expect(
      fx.call(
        'cookies.get',
        [{ url: 'https://bank.example/', name: 'bank_auth' }],
        fx.ids.extHostScoped,
      ),
    ).rejects.toThrow('No host permissions')

    await expect(
      fx.call(
        'cookies.set',
        [{ url: 'https://bank.example/', name: 'x', value: 'y' }],
        fx.ids.extHostScoped,
      ),
    ).rejects.toThrow('No host permissions')

    await expect(
      fx.call(
        'cookies.remove',
        [{ url: 'https://bank.example/', name: 'bank_auth' }],
        fx.ids.extHostScoped,
      ),
    ).rejects.toThrow('No host permissions')

    // Extension with <all_urls> but NO cookies permission is blocked
    expect(() => fx.call('cookies.getAll', [{}], fx.ids.extDenied)).toThrow('permission')
    expect(() => fx.call('cookies.getAllCookieStores', [], fx.ids.extDenied)).toThrow('permission')

    // Non-web URLs rejected even for <all_urls>
    await expect(
      fx.call('cookies.get', [{ url: 'file:///etc/passwd', name: 'x' }], fx.ids.extAllowed),
    ).rejects.toThrow('http and https')

    // cookies.onChanged replaces unfiltered upstream listener and scopes delivery by permission + host origin
    fx.sendEvent.mockClear()
    fx.cookiesEmitter.emit(
      'changed',
      {},
      {
        name: 'bank_auth',
        value: 'rotated',
        domain: 'bank.example',
        path: '/',
        secure: true,
        httpOnly: true,
        session: true,
        hostOnly: true,
      },
      'inserted',
      false,
    )
    expect(fx.upstreamCookieChanged).not.toHaveBeenCalled()
    expect(fx.sendEvent).toHaveBeenCalledWith(
      fx.ids.extAllowed,
      'cookies.onChanged',
      expect.objectContaining({
        cause: 'explicit',
        removed: false,
        cookie: expect.objectContaining({ name: 'bank_auth', domain: 'bank.example' }),
      }),
    )
    expect(fx.sendEvent).not.toHaveBeenCalledWith(
      fx.ids.extHostScoped,
      'cookies.onChanged',
      expect.anything(),
    )
    expect(fx.sendEvent).not.toHaveBeenCalledWith(
      fx.ids.extDenied,
      'cookies.onChanged',
      expect.anything(),
    )
  } finally {
    fx.adapter.dispose()
  }
})

it('injects pre/post preloads across Object.freeze(chrome), returns Blob for pageCapture, and preserves callback lastError', async () => {
  const ipcListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const sentMessages: Array<unknown[]> = []
  const invokeSpy = vi.fn<
    (channel: string, id: string, name: string, ...args: unknown[]) => Promise<unknown>
  >(async (_channel: string, _extId: string, fnName: string, ...args: unknown[]) => {
    if (fnName === 'pageCapture.saveAsMHTML') {
      return {
        base64: Buffer.from('MHTML-CONTENT', 'utf8').toString('base64'),
        mimeType: 'multipart/related',
      }
    }
    if (fnName === 'tabGroups.get' && args[0] === 999) {
      throw new Error('No group with id: 999.')
    }
    if (fnName === 'i18n.detectLanguage') {
      return { isReliable: true, languages: [{ language: 'en', percentage: 100 }] }
    }
    return { ok: true, fnName, args }
  })

  const chromeObj: Record<string, unknown> = {
    runtime: { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
  }
  const exposeSpy = vi.fn<(key: string, value: unknown) => void>()
  const sandbox: Record<string, unknown> = {
    globalThis: undefined as unknown,
    chrome: chromeObj,
    // Simulate Chromium 136+ exposing a separate native `browser` object lacking `windows`.
    browser: { runtime: chromeObj.runtime },
    Blob,
    Uint8Array,
    atob,
    console,
    location: { href: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup.html' },
    process: { type: 'renderer', contextIsolated: true },
    require: (mod: string) => {
      if (mod !== 'electron') throw new Error(`Unexpected require: ${mod}`)
      return {
        contextBridge: {
          exposeInMainWorld: exposeSpy,
          executeInMainWorld: ({
            func,
            args = [],
          }: {
            func: (...callArgs: unknown[]) => void
            args?: unknown[]
          }) => {
            const compiled = vm.runInContext(`(${func.toString()})`, context) as (
              ...callArgs: unknown[]
            ) => void
            compiled(...args)
          },
        },
        ipcRenderer: {
          invoke: invokeSpy,
          send: (...args: unknown[]) => sentMessages.push(args),
          addListener: (channel: string, listener: (...args: unknown[]) => void) => {
            if (!ipcListeners.has(channel)) ipcListeners.set(channel, new Set())
            ipcListeners.get(channel)!.add(listener)
          },
          removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
            ipcListeners.get(channel)?.delete(listener)
          },
        },
      }
    },
  }
  sandbox.globalThis = sandbox
  const context = vm.createContext(sandbox)

  // 1. Run pre-preload (before electron-chrome-extensions defines & freezes chrome)
  vm.runInContext(buildExtensionApisPrePreload(), context)

  // 2. Simulate electron-chrome-extensions defining existing namespaces and calling Object.freeze(chrome)
  chromeObj.tabs = { query: vi.fn<(...args: unknown[]) => void>() }
  chromeObj.browsingData = { remove: vi.fn<(...args: unknown[]) => void>() }
  chromeObj.sessions = { restore: vi.fn<(...args: unknown[]) => void>() }
  chromeObj.management = { getSelf: vi.fn<(...args: unknown[]) => void>() }
  chromeObj.power = { requestKeepAwake: vi.fn<(...args: unknown[]) => void>() }
  chromeObj.i18n = { getMessage: vi.fn<(...args: unknown[]) => void>() }
  chromeObj.windows = { WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2 }
  Object.freeze(chromeObj)

  // 3. The second preload must also work without exposing an IPC bridge on the window.
  vm.runInContext(buildExtensionApisPostPreload(), context)
  expect(exposeSpy).not.toHaveBeenCalled()
  expect(sandbox.browser).toBe(chromeObj)
  expect((sandbox.browser as { windows: { WINDOW_ID_NONE: number } }).windows.WINDOW_ID_NONE).toBe(
    -1,
  )

  // 4. Verify pageCapture.saveAsMHTML returns a real Blob
  const pageCapture = chromeObj.pageCapture as {
    saveAsMHTML: (d: { tabId: number }) => Promise<Blob>
  }
  const blob = await pageCapture.saveAsMHTML({ tabId: 1 })
  expect(blob).toBeInstanceOf(Blob)
  expect(blob.type).toBe('multipart/related')
  expect(await blob.text()).toBe('MHTML-CONTENT')

  // 5. Verify callback runtime.lastError is set only during callback and cleaned up after
  const tabGroups = chromeObj.tabGroups as {
    TAB_GROUP_ID_NONE: number
    get: (id: number, cb: (result: unknown) => void) => void
  }
  expect(tabGroups.TAB_GROUP_ID_NONE).toBe(-1)
  const observedError = await new Promise<string | undefined>((resolve) => {
    tabGroups.get(999, () => {
      resolve((chromeObj.runtime as { lastError?: { message: string } }).lastError?.message)
    })
  })
  expect(observedError).toBe('No group with id: 999.')
  expect((chromeObj.runtime as { lastError?: unknown }).lastError).toBeUndefined()

  // 6. Verify omnibox.onInputChanged wraps (requestId, text) -> (text, suggest) and sends _respond once
  const omnibox = chromeObj.omnibox as {
    onInputChanged: {
      addListener: (cb: (text: string, suggest: (items: unknown[]) => void) => void) => void
      removeListener: (cb: (text: string, suggest: (items: unknown[]) => void) => void) => void
    }
  }
  const onChangedListener = vi.fn<(value: string, suggest: (items: unknown[]) => void) => void>(
    (text: string, suggest: (items: unknown[]) => void) => {
      suggest([{ content: `${text}-1`, description: 'First' }])
      suggest([{ content: `${text}-2`, description: 'Ignored second call' }])
    },
  )
  omnibox.onInputChanged.addListener(onChangedListener)
  for (const listener of ipcListeners.get('crx-omnibox.onInputChanged') ?? []) {
    listener({}, 'req-1', 'query')
  }
  expect(onChangedListener).toHaveBeenCalledOnce()
  const respondCalls = invokeSpy.mock.calls.filter((c) => c[2] === 'omnibox._respond')
  expect(respondCalls).toHaveLength(1)
  expect(respondCalls[0]).toEqual([
    'crx-msg',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'omnibox._respond',
    'req-1',
    [{ content: 'query-1', description: 'First' }],
  ])
  omnibox.onInputChanged.removeListener(onChangedListener)
  expect(sentMessages).toContainEqual([
    'crx-remove-listener',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'omnibox.onInputChanged',
  ])

  // 7. Verify augmented existing namespaces work after Object.freeze(chrome)
  const i18n = chromeObj.i18n as { detectLanguage: (text: string) => Promise<unknown> }
  await expect(i18n.detectLanguage('Hello world')).resolves.toEqual({
    isReliable: true,
    languages: [{ language: 'en', percentage: 100 }],
  })
  expect(typeof (chromeObj.tabs as Record<string, unknown>).group).toBe('function')
  expect(typeof (chromeObj.tabs as Record<string, unknown>).discard).toBe('function')
  expect(typeof (chromeObj.browsingData as Record<string, unknown>).removeDownloads).toBe(
    'function',
  )

  // 8. Verify non-extension pages (https://) are never touched by either preload
  const webChrome: Record<string, unknown> = {}
  const webSandbox: Record<string, unknown> = {
    globalThis: undefined as unknown,
    chrome: webChrome,
    location: { href: 'https://example.com/' },
    process: { type: 'renderer', contextIsolated: true },
    require: () => ({
      contextBridge: {
        exposeInMainWorld: vi.fn<(...args: unknown[]) => void>(),
        executeInMainWorld: vi.fn<(...args: unknown[]) => void>(),
      },
      ipcRenderer: {
        invoke: vi.fn<(...args: unknown[]) => void>(),
        send: vi.fn<(...args: unknown[]) => void>(),
        addListener: vi.fn<(...args: unknown[]) => void>(),
        removeListener: vi.fn<(...args: unknown[]) => void>(),
      },
    }),
  }
  webSandbox.globalThis = webSandbox
  const webCtx = vm.createContext(webSandbox)
  vm.runInContext(buildExtensionApisPrePreload(), webCtx)
  vm.runInContext(buildExtensionApisPostPreload(), webCtx)
  expect(Object.keys(webChrome)).toEqual([])
  expect(webSandbox.browser).toBeUndefined()
})

it('validates helper edge cases for wildcard matching and extension panel paths', () => {
  expect(matchWildcard('Work*', 'Work Research')).toBe(true)
  expect(matchWildcard('a?c', 'abc')).toBe(true)
  expect(matchWildcard('a?c', 'abbc')).toBe(false)
  expect(
    normalizeExtensionPanelPath(
      'a'.repeat(32),
      `chrome-extension://${'a'.repeat(32)}/ui/panel.html`,
    ),
  ).toEqual({
    path: 'ui/panel.html',
    url: `chrome-extension://${'a'.repeat(32)}/ui/panel.html`,
  })
})
