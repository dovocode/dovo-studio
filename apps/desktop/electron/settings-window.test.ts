import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const fixture = vi.hoisted(() => {
  const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const sent: Array<{ channel: string; payload: unknown }> = []
  const created: Array<{
    options: Record<string, unknown>
    loadFile: ReturnType<typeof vi.fn>
    loadURL: ReturnType<typeof vi.fn>
    show: ReturnType<typeof vi.fn>
    focus: ReturnType<typeof vi.fn>
    destroy: ReturnType<typeof vi.fn>
    destroyed: boolean
    listeners: Map<string, Array<(...args: unknown[]) => void>>
  }> = []
  return { ipcHandlers, sent, created }
})

vi.mock('electron', () => ({
  app: {
    getName: () => 'Dovo Studio',
    getPath: () => '/tmp/dovo-test-userdata',
  },
  BrowserWindow: class {},
  dialog: { showMessageBox: vi.fn(async () => ({ response: 0 })) },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      fixture.ipcHandlers.set(channel, handler)
    },
  },
  nativeTheme: { shouldUseDarkColors: true },
}))

vi.mock('./studio-window.js', () => ({
  createStudioWindow: (options: Record<string, unknown>) => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    const entry = {
      options,
      loadFile: vi.fn(async () => {}),
      loadURL: vi.fn(async () => {}),
      show: vi.fn(),
      focus: vi.fn(),
      destroy: vi.fn(() => {
        entry.destroyed = true
      }),
      destroyed: false,
      listeners,
      isDestroyed: () => entry.destroyed,
      isMinimized: () => false,
      isMaximized: () => false,
      restore: vi.fn(),
      getBounds: () => ({ x: 100, y: 100, width: 1040, height: 720 }),
      on: (event: string, fn: (...args: unknown[]) => void) => {
        listeners.set(event, [...(listeners.get(event) ?? []), fn])
      },
      once: (event: string, fn: (...args: unknown[]) => void) => {
        listeners.set(event, [...(listeners.get(event) ?? []), fn])
      },
    }
    fixture.created.push(entry)
    return entry
  },
  studioContents: (window: (typeof fixture.created)[number]) => ({
    loadFile: window.loadFile,
    loadURL: window.loadURL,
    send: (channel: string, payload: unknown) => {
      fixture.sent.push({ channel, payload })
    },
    on: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    reload: vi.fn(),
  }),
}))

vi.mock('./native-tooltip.js', () => ({ nativeTooltipWindow: () => null }))
vi.mock('./renderer-trust.js', () => ({
  requireTrustedRenderer: vi.fn(),
  trustedRendererUrl: () => true,
}))
vi.mock('./window-colors.js', () => ({
  defaultWindowColors: () => ({ background: '#111111', symbol: '#eeeeee' }),
  readWindowColors: () => null,
  titleBarOverlay: () => ({}),
}))
vi.mock('./links.js', () => ({ offerLink: vi.fn(async () => {}) }))
vi.mock('./quit-shortcut.js', () => ({ registerQuitShortcut: vi.fn() }))
vi.mock('./window-unload.js', () => ({ registerWindowUnload: vi.fn() }))

import { registerSettingsWindow } from './settings-window'

describe('registerSettingsWindow', () => {
  beforeEach(() => {
    fixture.ipcHandlers.clear()
    fixture.sent.length = 0
    fixture.created.length = 0
  })

  it('opens one reusable Settings window and routes subsequent targets via IPC navigate', async () => {
    const controller = registerSettingsWindow('/app/index.html', '/app/preload.mjs')

    await controller.open({ viewId: 'launcher-settings', entityId: 'tab:clipboard' })
    expect(fixture.created).toHaveLength(1)
    expect(fixture.created[0]!.loadFile).toHaveBeenCalledWith('/app/index.html', {
      hash: `settings=${encodeURIComponent(JSON.stringify({ viewId: 'launcher-settings', entityId: 'tab:clipboard' }))}`,
    })
    expect(fixture.created[0]!.show).toHaveBeenCalledTimes(1)
    expect(fixture.created[0]!.focus).toHaveBeenCalledTimes(1)

    await controller.open({ viewId: 'speech-settings', environmentId: 'rt-1' })
    expect(fixture.created).toHaveLength(1)
    expect(fixture.sent).toEqual([
      {
        channel: 'settings-window:navigate',
        payload: { viewId: 'speech-settings', environmentId: 'rt-1' },
      },
    ])
    expect(fixture.created[0]!.focus).toHaveBeenCalledTimes(2)

    controller.dispose()
    expect(fixture.created[0]!.destroy).toHaveBeenCalledTimes(1)
  })
})
