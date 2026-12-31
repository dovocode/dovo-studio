import { tmpdir } from 'node:os'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
const f = vi.hoisted(() => ({
  handlers: new Map<string, (event: Electron.IpcMainInvokeEvent, value?: unknown) => unknown>(),
  callbacks: new Map<string, () => void>(),
  windows: [] as Array<{
    options: Electron.BrowserWindowConstructorOptions
    visible: boolean
    focused: boolean
    destroyed: boolean
    callbacks: Map<string, (event: Electron.Event) => void>
    webContents: { getURL: () => string; send: ReturnType<typeof vi.fn<(channel: string) => void>> }
  }>,
  available: true,
  unregister: vi.fn<(key: string) => void>(),
}))
const launch = vi.hoisted(() => vi.fn<() => Promise<void>>())
const pasteApp = vi.hoisted(() =>
  vi.fn<(target?: unknown) => Promise<{ status: string; reason: string } | void>>(async () => {}),
)
const captureWindowMock = vi.hoisted(() =>
  vi.fn<() => Promise<string | undefined>>(async () => undefined),
)
const focusedWindowRef = vi.hoisted(() => ({ current: null as unknown }))
const appHide = vi.hoisted(() => vi.fn<() => void>())
const writeClipboardText = vi.hoisted(() => vi.fn<(text: string) => Promise<void>>(async () => {}))
vi.mock('./launcher-windows', () => ({
  captureWindow: captureWindowMock,
  manageWindow: async () => false,
}))
vi.mock('./palette-apps', () => ({
  discoverApplications: async () => [{ id: '/app', name: 'Test' }],
  launchApplication: launch,
  pasteToActiveApplication: pasteApp,
}))
vi.mock('./renderer-trust', () => ({
  requireTrustedRenderer: () => {},
  trustedRendererUrl: () => true,
}))
vi.mock('electron', () => ({
  app: { on: () => {}, getPath: () => tmpdir(), hide: appHide },
  clipboard: {
    writeText: writeClipboardText,
    readText: async () => '',
  },
  nativeTheme: { shouldUseDarkColors: true },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } }),
  },
  ipcMain: {
    handle: (
      name: string,
      handler: (event: Electron.IpcMainInvokeEvent, value?: unknown) => unknown,
    ) => f.handlers.set(name, handler),
  },
  globalShortcut: {
    register: (key: string, callback: () => void) => {
      if (!f.available) return false
      f.callbacks.set(key, callback)
      return true
    },
    unregister: f.unregister,
  },
  BrowserWindow: class {
    static getFocusedWindow() {
      return focusedWindowRef.current
    }
    visible = false
    focused = false
    destroyed = false
    webContents = {
      getURL: () => 'file:///app/index.html#task-launcher',
      send: vi.fn<(channel: string) => void>(),
      setWindowOpenHandler: () => {},
      on: () => {},
    }
    constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
      f.windows.push(this)
    }
    isDestroyed() {
      return this.destroyed
    }
    isVisible() {
      return this.visible
    }
    isFocused() {
      if (this.destroyed) throw new TypeError('Object has been destroyed')
      return this.focused
    }
    getSize() {
      return [620, 670]
    }
    setPosition() {}
    setVisibleOnAllWorkspaces() {}
    callbacks = new Map<string, (event: Electron.Event) => void>()
    on(name: string, callback: (event: Electron.Event) => void) {
      this.callbacks.set(name, callback)
    }
    loadFile() {
      return Promise.resolve()
    }
    show() {
      this.visible = true
    }
    focus() {
      this.focused = true
    }
    hide() {
      this.visible = false
      this.focused = false
    }
    destroy() {
      this.destroyed = true
    }
  },
}))
import { registerTaskLauncher } from './task-launcher'
beforeEach(() => {
  f.handlers.clear()
  f.callbacks.clear()
  f.windows.splice(0)
  f.available = true
  focusedWindowRef.current = null
  captureWindowMock.mockReset()
  captureWindowMock.mockResolvedValue(undefined)
  vi.clearAllMocks()
})
function fixture() {
  const main = { getURL: () => 'file:///app/index.html', send: vi.fn<(channel: string) => void>() }
  const bridge = registerTaskLauncher('/app/index.html', '/app/preload.mjs')
  const invoke = (name: string, value?: unknown, sender: unknown = main) =>
    f.handlers.get(`task-launcher:${name}`)?.({ sender } as Electron.IpcMainInvokeEvent, value)
  return { main, bridge, invoke }
}
it('opens and reuses a standalone launcher without sending the main window an open event', () => {
  const { main, bridge, invoke } = fixture()
  invoke('configure', 'CommandOrControl+Shift+Space')
  f.callbacks.get('CommandOrControl+Shift+Space')?.()
  const popup = f.windows[0]!
  expect(popup.visible).toBe(true)
  expect(popup.options.webPreferences).toMatchObject({ sandbox: true, nodeIntegration: false })
  expect(popup.options.type).toBe(process.platform === 'darwin' ? 'panel' : undefined)
  expect(main.send).not.toHaveBeenCalled()
  expect(popup.webContents.send).not.toHaveBeenCalled()
  invoke('ready', undefined, popup.webContents)
  expect(popup.webContents.send).toHaveBeenCalledWith('task-launcher:open')
  invoke('dismiss', undefined, popup.webContents)
  expect(popup.visible).toBe(false)
  invoke('open')
  expect(f.windows).toHaveLength(1)
  expect(popup.visible).toBe(true)
  expect(popup.webContents.send).toHaveBeenCalledTimes(2)
  bridge.dispose()
  expect(popup.destroyed).toBe(true)
  expect(f.unregister).toHaveBeenCalledWith('CommandOrControl+Shift+Space')
})
it('shares validated connections only with the owned popup and rejects popup configuration', () => {
  const { invoke } = fixture()
  const registry = { version: 1, activeId: null, profiles: [] }
  invoke('sync', registry)
  invoke('open')
  const popup = f.windows[0]!
  expect(invoke('current', undefined, popup.webContents)).toEqual(registry)
  expect(() => invoke('current')).toThrow('Only the task launcher')
  expect(() => invoke('ready')).toThrow('Only the task launcher')
  expect(() => invoke('dismiss')).toThrow('Only the task launcher')
  expect(() => invoke('sync', registry, popup.webContents)).toThrow('Only the main window')
  expect(() => invoke('configure', '', popup.webContents)).toThrow('Only the main window')
  expect(() => invoke('current', undefined, { getURL: popup.webContents.getURL })).toThrow(
    'Only the task launcher',
  )
  expect(() => invoke('sync', { version: 2 })).toThrow('Expected 1')
})
it('reports shortcut conflicts and supports disabling and changing the shortcut', () => {
  const { invoke } = fixture()
  f.available = false
  expect(invoke('configure', 'CommandOrControl+Alt+N')).toMatchObject({
    registered: false,
    error: expect.any(String),
  })
  expect(invoke('configure', '')).toEqual({ registered: false, error: null })
  expect(() => invoke('configure', 'F1')).toThrow('Invalid shortcut')
  f.available = true
  invoke('configure', 'CommandOrControl+Alt+N')
  invoke('configure', 'CommandOrControl+Shift+Space')
  expect(f.unregister).toHaveBeenCalledWith('CommandOrControl+Alt+N')
  invoke('configure', '')
  expect(f.unregister).toHaveBeenCalledWith('CommandOrControl+Shift+Space')
})

it('allows updater panel closes before app.before-quit and restores hiding after recovery', () => {
  const { bridge, invoke } = fixture()
  invoke('open')
  const close = f.windows[0].callbacks.get('close')!
  const preventDefault = vi.fn<() => void>()
  close({ preventDefault, defaultPrevented: false })
  expect(preventDefault).toHaveBeenCalledOnce()
  preventDefault.mockClear()
  bridge.setQuitting(true)
  close({ preventDefault, defaultPrevented: false })
  expect(preventDefault).not.toHaveBeenCalled()
  bridge.setQuitting(false)
  close({ preventDefault, defaultPrevented: false })
  expect(preventDefault).toHaveBeenCalledOnce()
})
it('limits history and launch commands to the trusted popup', async () => {
  const { invoke } = fixture()
  invoke('show-palette', 'history')
  const sender = f.windows[0].webContents
  expect(invoke('target', undefined, sender)).toBe('history')
  await expect(invoke('palette', { action: 'read' })).rejects.toThrow('Only the task launcher')
  expect(() => invoke('targets', [], sender)).toThrow('Only the main window')
  await expect(
    invoke('palette', { action: 'run', id: '/app', extra: 'bad' }, sender),
  ).rejects.toThrow(/extra|unexpected|Expected/i)
})
it('a delayed app launch cannot dismiss a newer palette', async () => {
  const { invoke, bridge } = fixture()
  invoke('open')
  const popup = f.windows[0]!
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  launch.mockReturnValueOnce(delayed).mockResolvedValueOnce(undefined)
  const start = () => invoke('palette', { action: 'run', id: '/app' }, popup.webContents)
  const pending = start()
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce())
  invoke('open')
  release()
  await pending
  expect(popup.visible).toBe(true)
  await start()
  expect(popup.visible).toBe(false)
  bridge.dispose()
})

it('opens system-wide dictation, toggles when pressed again while visible, and pastes dictated text', async () => {
  const { invoke, bridge } = fixture()
  invoke('show-palette', 'dictation')
  const popup = f.windows[0]!
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  expect(invoke('target', undefined, popup.webContents)).toBe('dictation')
  invoke('ready', undefined, popup.webContents)
  expect(popup.webContents.send).toHaveBeenCalledWith('task-launcher:open')
  popup.webContents.send.mockClear()

  // Triggering dictation while the popup is already visible toggles instead of remounting.
  invoke('show-palette', 'dictation')
  expect(popup.webContents.send).toHaveBeenCalledExactlyOnceWith('task-launcher:dictation-toggle')

  // Rejects non-popup callers and empty text.
  await expect(invoke('paste-text', 'hello')).rejects.toThrow('Only the task launcher')
  await expect(invoke('paste-text', '', popup.webContents)).rejects.toThrow(/Expected|least/i)

  // Valid dictated text writes clipboard, hides popup, and triggers OS paste.
  await invoke('paste-text', 'Hello from voice', popup.webContents)
  expect(writeClipboardText).toHaveBeenCalledWith('Hello from voice')
  expect(popup.visible).toBe(false)
  expect(pasteApp).toHaveBeenCalledOnce()

  // Triggering dictation while Quick Task is visible switches to dictation instead of dropping toggle.
  invoke('open')
  expect(popup.visible).toBe(true)
  popup.webContents.send.mockClear()
  invoke('show-palette', 'dictation')
  expect(invoke('target', undefined, popup.webContents)).toBe('dictation')
  await vi.waitFor(() => expect(popup.webContents.send).toHaveBeenCalledWith('task-launcher:open'))

  // Triggering dictation while dictation is open & unfocused still toggles stop/paste.
  popup.focused = false
  popup.webContents.send.mockClear()
  invoke('show-palette', 'dictation')
  expect(popup.webContents.send).toHaveBeenCalledExactlyOnceWith('task-launcher:dictation-toggle')

  // Triggering dictation while Search is open & unfocused opens system-wide dictation directly.
  invoke('show-palette', 'search')
  await vi.waitFor(() => expect(invoke('target', undefined, popup.webContents)).toBe('search'))
  popup.focused = false
  popup.webContents.send.mockClear()
  invoke('show-palette', 'dictation')
  expect(invoke('target', undefined, popup.webContents)).toBe('dictation')
  await vi.waitFor(() => expect(popup.webContents.send).toHaveBeenCalledWith('task-launcher:open'))
  // Opening after the previous popup was destroyed recreates it cleanly without throwing.
  popup.destroyed = true
  expect(() => invoke('open')).not.toThrow()
  expect(f.windows.at(-1)?.visible).toBe(true)
  bridge.dispose()
})

it('passes the captured external window or focused Dovo window to direct clipboard paste', async () => {
  const { invoke, bridge } = fixture()
  captureWindowMock.mockResolvedValueOnce('dovo-win:v1:external-token')

  // 1. Open clipboard history from an external app (no focused Dovo window).
  invoke('show-palette', 'history')
  const popup = f.windows[0]!
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  await invoke('paste-text', 'from external app', popup.webContents)
  expect(popup.visible).toBe(false)
  expect(pasteApp).toHaveBeenLastCalledWith(
    expect.objectContaining({
      windowId: 'dovo-win:v1:external-token',
      dovoWindow: undefined,
      deactivateApp: expect.any(Function),
    }),
  )

  // 2. Open clipboard history while a Dovo Studio window is focused.
  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: vi.fn<() => void>(),
    focus: vi.fn<() => void>(),
    webContents: { isDestroyed: () => false, paste: vi.fn<() => void>() },
  }
  focusedWindowRef.current = mainWindow
  captureWindowMock.mockResolvedValueOnce('dovo-win:v1:dovo-token')
  invoke('show-palette', 'history')
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  await invoke('paste-text', 'into dovo studio', popup.webContents)
  expect(popup.visible).toBe(false)
  expect(pasteApp).toHaveBeenLastCalledWith(
    expect.objectContaining({
      windowId: 'dovo-win:v1:dovo-token',
      dovoWindow: mainWindow,
    }),
  )

  // 3. Switching from an active Search popup to Dictation keeps the originally captured windowId.
  focusedWindowRef.current = null
  captureWindowMock.mockResolvedValueOnce('dovo-win:v1:browser-token')
  invoke('show-palette', 'search')
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  invoke('show-palette', 'dictation')
  await invoke('paste-text', 'dictated after search', popup.webContents)
  expect(pasteApp).toHaveBeenLastCalledWith(
    expect.objectContaining({
      windowId: 'dovo-win:v1:browser-token',
      dovoWindow: undefined,
    }),
  )
  bridge.dispose()
})

it('limits launcher settings IPC to main or settings windows and redacts clipboard history', async () => {
  const { invoke, bridge } = fixture()
  const settingsSender = {
    getURL: () =>
      `file:///app/index.html#settings=${encodeURIComponent(JSON.stringify({ viewId: 'launcher-settings' }))}`,
  }
  const state = (await invoke('settings', { action: 'read' }, settingsSender)) as {
    history: unknown[]
    predictions: unknown[]
    apps: unknown[]
  }
  expect(state.history).toEqual([])
  expect(state.predictions).toEqual([])
  expect(state.apps.length).toBeGreaterThan(0)
  await expect(invoke('settings', { action: 'run', id: '/app' }, settingsSender)).rejects.toThrow(
    'Only launcher settings actions',
  )

  invoke('open')
  const popup = f.windows[0]!
  await expect(invoke('settings', { action: 'read' }, popup.webContents)).rejects.toThrow(
    'Only the main window',
  )
  bridge.dispose()
})

it('preserves the previous working global shortcut when replacement registration fails', () => {
  const { invoke, bridge } = fixture()
  f.available = true
  expect(invoke('configure', 'CommandOrControl+Alt+N')).toEqual({
    registered: true,
    error: null,
  })
  f.unregister.mockClear()
  // Simulate replacement conflict: previous working shortcut must NOT be unregistered!
  f.available = false
  expect(invoke('configure', 'CommandOrControl+Shift+Space')).toMatchObject({
    registered: true,
    error: expect.stringContaining('remains active'),
  })
  expect(f.unregister).not.toHaveBeenCalled()
  bridge.dispose()
})

it('validates named resize presets and enforces mode-aware blur dismissal', async () => {
  const { invoke, bridge } = fixture()
  invoke('show-palette', 'search')
  const popup = f.windows[0]!
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  expect(() => invoke('resize-mode', 'split', popup.webContents)).not.toThrow()
  expect(() => invoke('resize-mode', 'arbitrary-size', popup.webContents)).toThrow(
    /Expected|literal/i,
  )
  const blurEvent = { preventDefault: () => {}, defaultPrevented: false }
  // Root search dismisses on external blur.
  popup.callbacks.get('blur')?.(blurEvent)
  expect(popup.visible).toBe(false)

  // Quick AI keeps open on external blur until explicitly dismissed.
  invoke('show-palette', 'ai')
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  popup.callbacks.get('blur')?.(blurEvent)
  expect(popup.visible).toBe(true)

  // Renderer can explicitly switch blur policy back to dismiss.
  invoke('blur-policy', 'dismiss', popup.webContents)
  popup.callbacks.get('blur')?.(blurEvent)
  expect(popup.visible).toBe(false)
  bridge.dispose()
})

it('re-shows the dictation popup when direct paste falls back to copied-only', async () => {
  const { invoke, bridge } = fixture()
  invoke('show-palette', 'dictation')
  const popup = f.windows[0]!
  await vi.waitFor(() => expect(popup.visible).toBe(true))
  pasteApp.mockResolvedValueOnce({ status: 'copied-only', reason: 'automation-unavailable' })
  const result = await invoke('paste-text', 'Copied fallback text', popup.webContents)
  expect(result).toEqual({ status: 'copied-only', reason: 'automation-unavailable' })
  expect(popup.visible).toBe(true)
  bridge.dispose()
})

it('reclaims the hidden launcher renderer after 5 minutes idle and recreates it on next open', () => {
  vi.useFakeTimers()
  try {
    const { invoke, bridge } = fixture()
    invoke('open')
    const first = f.windows[0]!
    expect(first.visible).toBe(true)
    invoke('dismiss', undefined, first.webContents)
    expect(first.visible).toBe(false)

    // Reopening within 5 minutes reuses the warm window and cancels idle teardown.
    vi.advanceTimersByTime(4 * 60_000)
    expect(first.destroyed).toBe(false)
    invoke('open')
    expect(f.windows).toHaveLength(1)
    expect(first.visible).toBe(true)

    // Dismissing and remaining hidden past 5 minutes destroys the popup to free RAM.
    invoke('dismiss', undefined, first.webContents)
    vi.advanceTimersByTime(5 * 60_000)
    expect(first.destroyed).toBe(true)

    // Next open cleanly creates a fresh popup window.
    invoke('open')
    expect(f.windows).toHaveLength(2)
    expect(f.windows[1]?.visible).toBe(true)
    bridge.dispose()
  } finally {
    vi.useRealTimers()
  }
})
