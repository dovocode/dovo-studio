import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const userDataDirectory = mkdtempSync(join(tmpdir(), 'dovo-browser-chrome-ipc-'))
afterAll(() => rmSync(userDataDirectory, { recursive: true, force: true }))

const registrations: Array<ReturnType<typeof registerBrowser>> = []

type MockContents = {
  id: number
  currentUrl: string
  destroyed: boolean
  listeners: Map<string, Array<(...args: unknown[]) => void>>
  mainFrame: {
    framesInSubtree: unknown[]
    processId: number
    routingId: number
    url: string
    executeJavaScript: (script: string) => Promise<void>
  }
  getURL: () => string
  getTitle: () => string
  isDestroyed: () => boolean
  isFocused: () => boolean
  focus: () => void
  send: (...args: unknown[]) => void
  close: () => void
  loadURL: (url: string) => Promise<void>
  getUserAgent: () => string
  setUserAgent: (value: string) => void
  getZoomFactor: () => number
  setZoomFactor: (factor: number) => void
  setBackgroundThrottling: (value: boolean) => void
  isCurrentlyAudible: () => boolean
  isAudioMuted: () => boolean
  setAudioMuted: (muted: boolean) => void
  setWindowOpenHandler: (...args: unknown[]) => void
  setIgnoreMenuShortcuts: (ignore: boolean) => void
  on: (event: string, listener: (...args: unknown[]) => void) => void
  once: (event: string, listener: (...args: unknown[]) => void) => void
  removeListener: (event: string, listener: (...args: unknown[]) => void) => void
  ipc: { on: (...args: unknown[]) => void; handle: (...args: unknown[]) => void }
  navigationHistory: {
    canGoBack: () => boolean
    canGoForward: () => boolean
    getAllEntries: () => unknown[]
    getActiveIndex: () => number
  }
  insertCSS: (...args: unknown[]) => Promise<string>
  executeJavaScriptInIsolatedWorld: (...args: unknown[]) => Promise<unknown>
  executeJavaScript: (script: string) => Promise<unknown>
  enableDeviceEmulation: (...args: unknown[]) => void
  disableDeviceEmulation: (...args: unknown[]) => void
  debugger: {
    isAttached: () => boolean
    attach: () => void
    detach: () => void
    sendCommand: (method: string, params?: unknown) => Promise<unknown>
  }
  session: {
    on: (...args: unknown[]) => void
    off: (...args: unknown[]) => void
    registerPreloadScript: (...args: unknown[]) => string
    unregisterPreloadScript: (...args: unknown[]) => void
    webRequest: {
      onBeforeRequest: (...args: unknown[]) => void
      onBeforeSendHeaders: (...args: unknown[]) => void
      onCompleted: (...args: unknown[]) => void
      onErrorOccurred: (...args: unknown[]) => void
    }
    setUserAgent: (value: string) => void
    setPermissionRequestHandler: (...args: unknown[]) => void
    setPermissionCheckHandler: (...args: unknown[]) => void
    clearStorageData: () => Promise<void>
    clearCache: () => Promise<void>
    closeAllConnections: () => Promise<void>
  }
}

type MockView = {
  webContents: MockContents
  visible: boolean
  bounds: Electron.Rectangle
  getVisible: () => boolean
  setVisible: (visible: boolean) => void
  getBounds: () => Electron.Rectangle
  setBounds: (bounds: Electron.Rectangle) => void
  setBorderRadius: (radius: number) => void
}

type MockWindow = {
  id: number
  destroyed: boolean
  contentView: {
    children: MockView[]
    on: (...args: unknown[]) => void
    getBounds: () => Electron.Rectangle
    addChildView: (view: MockView) => void
    removeChildView: (view: MockView) => void
  }
  getContentSize: () => [number, number]
  getTitle: () => string
  isMinimized: () => boolean
  isVisible: () => boolean
  isFocused: () => boolean
  isFullScreen: () => boolean
  setFullScreen: (value: boolean) => void
  restore: () => void
  show: () => void
  focus: () => void
  isDestroyed: () => boolean
  on: (...args: unknown[]) => void
  once: (...args: unknown[]) => void
  webContents: {
    mainFrame: { url: string }
    on: (...args: unknown[]) => void
    isDestroyed: () => boolean
    getZoomFactor: () => number
    send: (...args: unknown[]) => void
    focus: () => void
    sendInputEvent: (...args: unknown[]) => void
  }
}

const mocks = vi.hoisted(() => {
  const noop = () => {}
  const asyncNoop = async () => {}
  let nextContentsId = 100
  const createdViews: MockView[] = []
  const windowsBySender = new Map<unknown, MockWindow>()

  const createMockView = (): MockView => {
    const id = nextContentsId++
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    const contents: MockContents = {
      id,
      currentUrl: '',
      destroyed: false,
      listeners,
      mainFrame: {
        framesInSubtree: [],
        processId: id,
        routingId: 1,
        url: '',
        executeJavaScript: asyncNoop,
      },
      getURL: () => contents.currentUrl,
      getTitle: () => 'Fixture Page',
      isDestroyed: () => contents.destroyed,
      isFocused: () => false,
      focus: noop,
      send: noop,
      close: () => {
        contents.destroyed = true
      },
      loadURL: async (url: string) => {
        contents.currentUrl = url
        contents.mainFrame.url = url
        for (const fn of listeners.get('dom-ready') ?? []) fn()
      },
      getUserAgent: () =>
        'Mozilla/5.0 Chrome/148.0.0.0 Safari/537.36 DovoStudio/0.0.9 Electron/45.0.0',
      setUserAgent: noop,
      getZoomFactor: () => 1,
      setZoomFactor: noop,
      setBackgroundThrottling: noop,
      isCurrentlyAudible: () => false,
      isAudioMuted: () => false,
      setAudioMuted: noop,
      setWindowOpenHandler: noop,
      setIgnoreMenuShortcuts: noop,
      on: (event, listener) => {
        const list = listeners.get(event) ?? []
        list.push(listener)
        listeners.set(event, list)
      },
      once: (event, listener) => {
        const list = listeners.get(event) ?? []
        list.push(listener)
        listeners.set(event, list)
      },
      removeListener: (event, listener) => {
        const list = listeners.get(event)
        if (!list) return
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      },
      ipc: { on: noop, handle: noop },
      navigationHistory: {
        canGoBack: () => false,
        canGoForward: () => false,
        getAllEntries: () => [],
        getActiveIndex: () => 0,
      },
      insertCSS: async () => 'drag-guard',
      executeJavaScriptInIsolatedWorld: async () => undefined,
      executeJavaScript: async () => undefined,
      enableDeviceEmulation: noop,
      disableDeviceEmulation: noop,
      debugger: {
        isAttached: () => false,
        attach: noop,
        detach: noop,
        sendCommand: async () => ({}),
      },
      session: {
        on: noop,
        off: noop,
        registerPreloadScript: () => 'preload',
        unregisterPreloadScript: noop,
        webRequest: {
          onBeforeRequest: noop,
          onBeforeSendHeaders: noop,
          onCompleted: noop,
          onErrorOccurred: noop,
        },
        setUserAgent: noop,
        setPermissionRequestHandler: noop,
        setPermissionCheckHandler: noop,
        clearStorageData: asyncNoop,
        clearCache: asyncNoop,
        closeAllConnections: asyncNoop,
      },
    }

    const view: MockView = {
      webContents: contents,
      visible: false,
      bounds: { x: 0, y: 40, width: 900, height: 660 },
      getVisible: () => view.visible,
      setVisible: (visible: boolean) => {
        view.visible = visible
      },
      getBounds: () => view.bounds,
      setBounds: (bounds: Electron.Rectangle) => {
        view.bounds = bounds
      },
      setBorderRadius: noop,
    }
    createdViews.push(view)
    return view
  }

  const createMockWindow = (id: number): MockWindow => {
    const webContents = {
      mainFrame: { url: 'file:///app/index.html' },
      on: noop,
      isDestroyed: () => false,
      getZoomFactor: () => 1,
      send: noop,
      focus: noop,
      sendInputEvent: noop,
    }
    const win: MockWindow = {
      id,
      destroyed: false,
      contentView: {
        children: [],
        on: noop,
        getBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
        addChildView: (view) => {
          const idx = win.contentView.children.indexOf(view)
          if (idx >= 0) win.contentView.children.splice(idx, 1)
          win.contentView.children.push(view)
        },
        removeChildView: (view) => {
          const idx = win.contentView.children.indexOf(view)
          if (idx >= 0) win.contentView.children.splice(idx, 1)
        },
      },
      getContentSize: () => [900, 700],
      getTitle: () => `Studio ${id}`,
      isMinimized: () => false,
      isVisible: () => true,
      isFocused: () => true,
      isFullScreen: () => false,
      setFullScreen: noop,
      restore: noop,
      show: noop,
      focus: noop,
      isDestroyed: () => win.destroyed,
      on: noop,
      once: noop,
      webContents,
    }
    windowsBySender.set(webContents, win)
    return win
  }

  return {
    noop,
    asyncNoop,
    createdViews,
    windowsBySender,
    createMockView,
    createMockWindow,
    raiseOverlay: vi.fn<() => boolean>(() => false),
    openExternal: vi.fn<(url: string) => Promise<void>>(async () => {}),
    openBrowserPageInChrome: vi.fn<typeof import('./browser-chrome.js').openBrowserPageInChrome>(),
    handle:
      vi.fn<
        (name: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => void
      >(),
    on: vi.fn<(name: string, listener: (...args: unknown[]) => void) => void>(),
  }
})

vi.mock('./browser-chrome.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./browser-chrome.js')>()
  return {
    ...actual,
    openBrowserPageInChrome: mocks.openBrowserPageInChrome,
  }
})
vi.mock('./studio-window.js', () => ({
  studioContents: (window: MockWindow) => window.webContents,
  raiseStudioOverlay: mocks.raiseOverlay,
}))
vi.mock('./browser-document-pip-controls.js', () => ({
  DOCUMENT_PIP_HEADER_HEIGHT: 36,
  createDocumentPipWindow: mocks.noop,
  dismissDocumentPipWindow: mocks.noop,
}))
vi.mock('./browser-permissions.js', () => ({
  forgetPrivateBrowserPermissions: mocks.noop,
  browserPermissions: () => ({
    site: () => ({ permissions: { 'automatic-pip': 'block' } }),
    notification: () => undefined,
    setNotification: mocks.noop,
  }),
}))
vi.mock('./browser-media.js', () => ({
  createBrowserMedia: () => ({
    attachSession: mocks.noop,
    attachTab: mocks.noop,
    releaseTab: mocks.noop,
    moveTab: mocks.noop,
    revokeSite: mocks.noop,
    decide: mocks.asyncNoop,
    stop: mocks.noop,
    snapshot: () => ({}),
    reset: mocks.noop,
    releaseWindow: mocks.noop,
    setThreadSources: mocks.noop,
    setRemoteSources: mocks.noop,
    keepAlive: () => false,
  }),
}))
vi.mock('./browser-extensions.js', async () => {
  const { isPrivateBrowserProfile } = await import('@dovo/protocol')
  return {
    workspacePartition: (profileId: string) =>
      `${isPrivateBrowserProfile(profileId) ? '' : 'persist:'}dovo-browser-workspace:${profileId}`,
    createBrowserExtensions: () => ({
      prepare: mocks.asyncNoop,
      ownsUrl: () => false,
      addTab: mocks.noop,
      selectTab: mocks.noop,
      removeTab: mocks.noop,
      handle: async () => undefined,
      sync: async () => true,
      dispose: mocks.asyncNoop,
    }),
  }
})
vi.mock('./browser-extension-browser-apis.js', () => ({
  clearLocalBrowserHistory: mocks.noop,
}))
vi.mock('./browser-language.js', () => ({
  websiteSearchUrl: () => 'http://search.lan/',
  websiteCustomization: () => '',
  websiteLinkProfile: () => undefined,
  keepBrowserSessionCookies: () => false,
  configureBrowserLanguage: mocks.noop,
}))
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => userDataDirectory },
  Menu: { buildFromTemplate: () => ({ popup: mocks.noop }) },
  clipboard: { writeText: mocks.noop },
  dialog: {
    showOpenDialog: mocks.asyncNoop,
    showSaveDialog: mocks.asyncNoop,
    showMessageBox: mocks.asyncNoop,
  },
  BrowserWindow: {
    fromWebContents: (sender: unknown) => mocks.windowsBySender.get(sender),
    fromId: (id: number) => [...mocks.windowsBySender.values()].find((w) => w.id === id),
  },
  WebContentsView: class {
    constructor() {
      return mocks.createMockView()
    }
  },
  ipcMain: {
    handle: mocks.handle,
    on: mocks.on,
    removeListener: mocks.noop,
  },
  shell: { openExternal: mocks.openExternal },
  session: {
    fromPartition: (partition: string) => ({
      storagePath: join(userDataDirectory, 'partitions', partition),
      on: mocks.noop,
      off: mocks.noop,
      clearStorageData: mocks.asyncNoop,
      clearCache: mocks.asyncNoop,
      closeAllConnections: mocks.asyncNoop,
    }),
  },
}))

import { registerBrowser } from './browser.js'
import { validateChromePageUrl, validateChromeProfileId } from './browser-chrome.js'

const defaultBounds = { x: 0, y: 40, width: 900, height: 660 }

function ipcEventFor(win: MockWindow, frameUrl = 'file:///app/index.html') {
  win.webContents.mainFrame = { url: frameUrl }
  return {
    sender: win.webContents,
    senderFrame: win.webContents.mainFrame,
  }
}

function getBrowserHandler() {
  const entry = mocks.handle.mock.calls.find(([channel]) => channel === 'preview:browser')
  if (!entry) throw new Error('preview:browser handler was not registered')
  return entry[1]
}

afterEach(async () => {
  for (const registration of registrations.splice(0)) await registration.dispose()
  mocks.createdViews.length = 0
  mocks.windowsBySender.clear()
  vi.restoreAllMocks()
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.raiseOverlay.mockReturnValue(false)
  mocks.openBrowserPageInChrome.mockImplementation(async (request, deps) => {
    const profileId = validateChromeProfileId(request.profileId)
    const url = validateChromePageUrl(request.url)
    deps?.assertStillValid?.()
    return {
      executable: '/opt/google/chrome/google-chrome',
      args: ['--user-data-dir=/fixture', '--no-first-run', '--no-default-browser-check', '--', url],
      userDataDir: `/fixture/browser-chrome/profiles/profile-${profileId}`,
      url,
      profileId,
      mode: request.mode ?? 'browser',
    }
  })
})

it('opens the current active native workspace view in Chrome using its real live URL and profile, including while occluded by a menu', async () => {
  const win = mocks.createMockWindow(1)
  registrations.push(registerBrowser('/app/index.html'))
  const call = getBrowserHandler()
  const event = ipcEventFor(win)

  await call(event, {
    action: 'show',
    key: 'workspace:tab-1',
    url: 'https://initial.example/',
    profileId: 'work',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })

  // Simulate an in-page navigation/redirect inside Chromium so real URL differs from initial show URL
  const view = mocks.createdViews[0]!
  view.webContents.currentUrl = 'https://redirected.example/app?tab=2'

  // Unoccluded active tab succeeds; smuggled renderer fields are ignored
  const result = await call(event, {
    action: 'open-chrome',
    key: 'workspace:tab-1',
    url: 'https://spoofed.example/',
    profileId: 'spoofed',
  })
  expect(result).toBeUndefined()
  expect(mocks.openBrowserPageInChrome).toHaveBeenLastCalledWith(
    { profileId: 'work', url: 'https://redirected.example/app?tab=2' },
    expect.objectContaining({ assertStillValid: expect.any(Function) }),
  )
  expect(mocks.openExternal).not.toHaveBeenCalled()

  // Occluded by the renderer "..." menu popover (`hide` with `occluded: true`) STILL succeeds
  await call(event, {
    action: 'hide',
    key: 'workspace:tab-1',
    occluded: true,
    bounds: defaultBounds,
  })
  await call(event, { action: 'open-chrome', key: 'workspace:tab-1' })
  expect(mocks.openBrowserPageInChrome).toHaveBeenCalledTimes(2)
  expect(mocks.openBrowserPageInChrome).toHaveBeenLastCalledWith(
    { profileId: 'work', url: 'https://redirected.example/app?tab=2' },
    expect.objectContaining({ assertStillValid: expect.any(Function) }),
  )
  await call(event, { action: 'open-chrome', key: 'workspace:tab-1', mode: 'app' })
  expect(mocks.openBrowserPageInChrome).toHaveBeenLastCalledWith(
    { profileId: 'work', url: 'https://redirected.example/app?tab=2', mode: 'app' },
    expect.objectContaining({ assertStillValid: expect.any(Function) }),
  )
})

it('rejects untrusted senders, missing views, non-workspace previews, inactive/hidden/sleeping tabs, and cross-window keys', async () => {
  const win1 = mocks.createMockWindow(1)
  const win2 = mocks.createMockWindow(2)
  registrations.push(registerBrowser('/app/index.html'))
  const call = getBrowserHandler()
  const event2 = ipcEventFor(win2)

  // Untrusted renderer URL
  await expect(
    call(ipcEventFor(win1, 'https://evil.example/'), {
      action: 'open-chrome',
      key: 'workspace:tab-1',
    }),
  ).rejects.toThrow('Untrusted browser request')
  // Reset win1 mainFrame back to trusted and refresh event reference
  const trustedEvent1 = ipcEventFor(win1)

  // Unknown key rejects (never silently returns undefined)
  await expect(call(trustedEvent1, { action: 'open-chrome', key: 'missing' })).rejects.toThrow(
    /active Browser tab/i,
  )

  // Non-workspace thread preview rejects
  await call(trustedEvent1, {
    action: 'show',
    key: 'thread-preview-1',
    url: 'https://example.com/',
    profileId: 'default',
    workspaceBrowser: false,
    bounds: defaultBounds,
  })
  await expect(
    call(trustedEvent1, { action: 'open-chrome', key: 'thread-preview-1' }),
  ).rejects.toThrow(/active Browser tab/i)

  // Show workspace tab 1, then switch to workspace tab 2 -> tab 1 is inactive and rejected
  await call(trustedEvent1, {
    action: 'show',
    key: 'workspace:tab-1',
    url: 'https://one.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await call(trustedEvent1, {
    action: 'show',
    key: 'workspace:tab-2',
    url: 'https://two.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await expect(
    call(trustedEvent1, { action: 'open-chrome', key: 'workspace:tab-1' }),
  ).rejects.toThrow(/Only the active Browser tab/i)

  // Window 2 cannot open Window 1's active tab
  await expect(call(event2, { action: 'open-chrome', key: 'workspace:tab-2' })).rejects.toThrow(
    /active Browser tab/i,
  )

  // Sleeping active tab is rejected
  await call(trustedEvent1, { action: 'sleep', key: 'workspace:tab-2' })
  await expect(
    call(trustedEvent1, { action: 'open-chrome', key: 'workspace:tab-2' }),
  ).rejects.toThrow(/active Browser tab/i)

  // Wake tab 2, then truly hide it (without occluded: true) -> rejected
  await call(trustedEvent1, {
    action: 'show',
    key: 'workspace:tab-2',
    url: 'https://two.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await call(trustedEvent1, { action: 'hide', key: 'workspace:tab-2' })
  await expect(
    call(trustedEvent1, { action: 'open-chrome', key: 'workspace:tab-2' }),
  ).rejects.toThrow(/Only the active Browser tab/i)

  expect(mocks.openBrowserPageInChrome).not.toHaveBeenCalled()
})

it('rejects a retained background opener behind a floating link preview while allowing the active preview', async () => {
  const win = mocks.createMockWindow(1)
  registrations.push(registerBrowser('/app/index.html'))
  const call = getBrowserHandler()
  const event = ipcEventFor(win)

  await call(event, {
    action: 'show',
    key: 'workspace:opener',
    url: 'https://opener.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await call(event, {
    action: 'show',
    key: 'workspace:preview',
    url: 'https://preview.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
    background: { key: 'workspace:opener', bounds: defaultBounds },
  })

  // Retained background opener is blocked even though it stays visible behind the preview
  await expect(call(event, { action: 'open-chrome', key: 'workspace:opener' })).rejects.toThrow(
    /Only the active Browser tab/i,
  )

  // Also blocked when the floating preview is occluded by its menu
  await call(event, {
    action: 'hide',
    key: 'workspace:preview',
    occluded: true,
    bounds: defaultBounds,
    background: { key: 'workspace:opener', bounds: defaultBounds },
  })
  await expect(call(event, { action: 'open-chrome', key: 'workspace:opener' })).rejects.toThrow(
    /Only the active Browser tab/i,
  )

  // Active floating preview itself succeeds
  await call(event, { action: 'open-chrome', key: 'workspace:preview' })
  expect(mocks.openBrowserPageInChrome).toHaveBeenCalledWith(
    { profileId: 'default', url: 'https://preview.example/' },
    expect.any(Object),
  )
})

it('rejects private profiles, file:// pages, credentialed URLs, and mid-flight URL changes', async () => {
  const win = mocks.createMockWindow(1)
  registrations.push(registerBrowser('/app/index.html'))
  const call = getBrowserHandler()
  const event = ipcEventFor(win)

  // Private profile tab
  await call(event, {
    action: 'show',
    key: 'workspace:private',
    url: 'https://example.com/',
    profileId: 'private-00000000-0000-4000-8000-000000000001',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await expect(call(event, { action: 'open-chrome', key: 'workspace:private' })).rejects.toThrow(
    /Private tabs cannot be opened/i,
  )

  // Local file:// tab
  await call(event, {
    action: 'show',
    key: 'workspace:file',
    url: 'file:///tmp/fixture.html',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await expect(call(event, { action: 'open-chrome', key: 'workspace:file' })).rejects.toThrow(
    /HTTP and HTTPS/i,
  )

  // Real live URL with credentials or chrome-extension://
  await call(event, {
    action: 'show',
    key: 'workspace:web',
    url: 'https://example.com/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  const webView = mocks.createdViews.at(-1)!
  webView.webContents.currentUrl = 'https://user:secret@example.com/'
  await expect(call(event, { action: 'open-chrome', key: 'workspace:web' })).rejects.toThrow(
    /HTTP and HTTPS/i,
  )

  webView.webContents.currentUrl = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/page.html'
  await expect(call(event, { action: 'open-chrome', key: 'workspace:web' })).rejects.toThrow(
    /HTTP and HTTPS/i,
  )

  // TOCTOU: if live URL changes while Chrome executable lookup is running, assertStillValid rejects
  webView.webContents.currentUrl = 'https://safe.example/'
  mocks.openBrowserPageInChrome.mockImplementationOnce(async (_request, deps) => {
    webView.webContents.currentUrl = 'file:///etc/passwd'
    deps?.assertStillValid?.()
    throw new Error('should not reach spawn')
  })
  await expect(call(event, { action: 'open-chrome', key: 'workspace:web' })).rejects.toThrow(
    /Browser tab changed/i,
  )
})

it('rejects opening a detached pinned tab from its source window and allows opening it in its owning detached window', async () => {
  const sourceWin = mocks.createMockWindow(1)
  const detachedWin = mocks.createMockWindow(2)
  registrations.push(
    registerBrowser('/app/index.html', undefined, undefined, {
      create: async () => detachedWin as unknown as Electron.BrowserWindow,
      list: () => [
        sourceWin as unknown as Electron.BrowserWindow,
        detachedWin as unknown as Electron.BrowserWindow,
      ],
    }),
  )
  const call = getBrowserHandler()
  const sourceEvent = ipcEventFor(sourceWin)
  const detachedEvent = ipcEventFor(detachedWin)

  await call(sourceEvent, {
    action: 'show',
    key: 'workspace:pinned-1',
    url: 'https://pinned.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await call(sourceEvent, {
    action: 'move-tab',
    key: 'workspace:pinned-1',
    tab: {
      id: 'pinned-1',
      url: 'https://pinned.example/',
      title: 'Pinned',
      kind: 'web',
      profileId: 'default',
      pinned: true,
    },
  })

  await expect(
    call(sourceEvent, { action: 'open-chrome', key: 'workspace:pinned-1' }),
  ).rejects.toThrow(/detached browser window/i)

  await call(detachedEvent, {
    action: 'show',
    key: 'workspace:pinned-1',
    url: 'https://pinned.example/',
    profileId: 'default',
    workspaceBrowser: true,
    bounds: defaultBounds,
  })
  await call(detachedEvent, { action: 'open-chrome', key: 'workspace:pinned-1' })
  expect(mocks.openBrowserPageInChrome).toHaveBeenLastCalledWith(
    { profileId: 'default', url: 'https://pinned.example/' },
    expect.any(Object),
  )
})
