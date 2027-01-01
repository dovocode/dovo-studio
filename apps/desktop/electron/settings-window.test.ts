import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

type MockWindow = {
  options: Record<string, unknown>
  destroyed: boolean
  bounds: { x: number; y: number; width: number; height: number }
  loadFile: ReturnType<typeof vi.fn<(path: string, opts?: unknown) => Promise<void>>>
  loadURL: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  show: ReturnType<typeof vi.fn<() => void>>
  focus: ReturnType<typeof vi.fn<() => void>>
  destroy: ReturnType<typeof vi.fn<() => void>>
  send: ReturnType<typeof vi.fn<(channel: string, payload?: unknown) => void>>
  listeners: Map<string, ((...args: unknown[]) => void)[]>
}

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  windows: [] as MockWindow[],
  userData: '/tmp',
  displays: [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
}))

vi.mock('electron', () => ({
  app: {
    getName: () => 'Dovo Studio',
    getPath: () => state.userData,
  },
  BrowserWindow: class {},
  dialog: {
    showMessageBox: vi.fn<() => Promise<{ response: number }>>(async () => ({ response: 0 })),
  },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      state.handlers.set(channel, handler)
    },
  },
  nativeTheme: { shouldUseDarkColors: true },
  screen: {
    getDisplayMatching: () => state.displays[0],
    getPrimaryDisplay: () => state.displays[0],
  },
}))

vi.mock('./studio-window.js', () => ({
  createStudioWindow: (options: Record<string, unknown>) => {
    const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
    const entry: MockWindow = {
      options,
      destroyed: false,
      bounds: {
        x: typeof options.x === 'number' ? options.x : 100,
        y: typeof options.y === 'number' ? options.y : 80,
        width: typeof options.width === 'number' ? options.width : 1040,
        height: typeof options.height === 'number' ? options.height : 720,
      },
      loadFile: vi.fn<(path: string, opts?: unknown) => Promise<void>>(async () => {}),
      loadURL: vi.fn<(url: string) => Promise<void>>(async () => {}),
      show: vi.fn<() => void>(),
      focus: vi.fn<() => void>(),
      destroy: vi.fn<() => void>(() => {
        entry.destroyed = true
      }),
      send: vi.fn<(channel: string, payload?: unknown) => void>(),
      listeners,
    }
    state.windows.push(entry)
    return {
      isDestroyed: () => entry.destroyed,
      isMinimized: () => false,
      isMaximized: () => false,
      restore: () => {},
      show: entry.show,
      focus: entry.focus,
      destroy: entry.destroy,
      getBounds: () => entry.bounds,
      on: (event: string, fn: (...args: unknown[]) => void) => {
        listeners.set(event, [...(listeners.get(event) ?? []), fn])
      },
      once: (event: string, fn: (...args: unknown[]) => void) => {
        listeners.set(event, [...(listeners.get(event) ?? []), fn])
      },
      webContents: {
        loadFile: entry.loadFile,
        loadURL: entry.loadURL,
        send: entry.send,
        on: () => {},
        setWindowOpenHandler: () => {},
        reload: () => {},
      },
    }
  },
  studioContents: (window: { webContents: unknown }) => window.webContents,
}))

vi.mock('./renderer-trust.js', () => ({
  requireTrustedRenderer: () => {},
  trustedRendererUrl: () => true,
}))
vi.mock('./window-colors.js', () => ({
  defaultWindowColors: () => ({ background: '#111111', foreground: '#eeeeee' }),
  readWindowColors: () => null,
  titleBarOverlay: () => ({ color: '#111111', symbolColor: '#eeeeee', height: 36 }),
}))
vi.mock('./links.js', () => ({ offerLink: async () => {} }))
vi.mock('./quit-shortcut.js', () => ({ registerQuitShortcut: () => {} }))
vi.mock('./window-unload.js', () => ({ registerWindowUnload: () => {} }))
vi.mock('./native-tooltip.js', () => ({ nativeTooltipWindow: () => undefined }))

import { registerSettingsWindow } from './settings-window.js'

describe('registerSettingsWindow', () => {
  beforeEach(() => {
    state.handlers.clear()
    state.windows.length = 0
    state.userData = mkdtempSync(join(tmpdir(), 'dovo-settings-win-'))
    state.displays = [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }]
  })

  afterEach(() => {
    rmSync(state.userData, { recursive: true, force: true })
  })

  it('opens a single reusable settings window, deep-links in place, and clamps persisted bounds', async () => {
    const controller = registerSettingsWindow('/app/index.html', '/app/preload.mjs')

    await controller.open({ viewId: 'launcher-settings', entityId: 'tab:clipboard' })
    expect(state.windows).toHaveLength(1)
    expect(state.windows[0]!.loadFile).toHaveBeenCalledWith('/app/index.html', {
      hash: `settings=${encodeURIComponent(
        JSON.stringify({ viewId: 'launcher-settings', entityId: 'tab:clipboard' }),
      )}`,
    })
    expect(state.windows[0]!.focus).toHaveBeenCalledTimes(1)

    // Repeated requests reuse the same window and push navigation via IPC.
    const ipcOpen = state.handlers.get('settings-window:open')!
    await ipcOpen({}, { viewId: 'shortcuts', environmentId: 'mac-1' })
    expect(state.windows).toHaveLength(1)
    expect(state.windows[0]!.send).toHaveBeenCalledWith('settings-window:navigate', {
      viewId: 'shortcuts',
      environmentId: 'mac-1',
    })
    expect(state.windows[0]!.focus).toHaveBeenCalledTimes(2)

    // Simulate moving the window onto a wide secondary display, then unplugging that display.
    state.windows[0]!.bounds = { x: 2600, y: 120, width: 1200, height: 800 }
    for (const listener of state.windows[0]!.listeners.get('move') ?? []) listener()
    controller.dispose()
    expect(controller.window()).toBeUndefined()

    // Re-registering loads persisted bounds and clamps them safely onto the remaining 1440x900 screen.
    const nextController = registerSettingsWindow('/app/index.html', '/app/preload.mjs')
    await nextController.open({ viewId: 'general' })
    expect(state.windows).toHaveLength(2)
    expect(state.windows[1]!.options.x).toBe(240)
    expect(state.windows[1]!.options.y).toBe(100)
    expect(state.windows[1]!.options.width).toBe(1200)
    expect(state.windows[1]!.options.height).toBe(800)
    nextController.dispose()

    state.displays = [{ workArea: { x: -620, y: 30, width: 620, height: 450 } }]
    const compact = registerSettingsWindow('/app/index.html', '/app/preload.mjs')
    await compact.open({ viewId: 'appearance' })
    expect(state.windows[2]!.options).toMatchObject({
      x: -620,
      y: 30,
      width: 620,
      height: 450,
      minWidth: 620,
      minHeight: 450,
    })
    compact.dispose()
  })
})
