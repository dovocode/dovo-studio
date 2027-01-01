import { nativeTooltipWindow } from './native-tooltip.js'
import { studioContents, createStudioWindow } from './studio-window.js'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen } from 'electron'
import { decode, threadWindowTargetSchema, type ThreadWindowTarget } from '@dovo/protocol'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { defaultWindowColors, readWindowColors, titleBarOverlay } from './window-colors.js'
import { offerLink } from './links.js'
import { registerQuitShortcut } from './quit-shortcut.js'
import { registerWindowUnload } from './window-unload.js'

/** A pop-out stays registered while it loads so a repeated request focuses it once it is
 * ready, rather than showing a blank window early or opening a duplicate. */
interface ThreadWindowEntry {
  window: BrowserWindow
  target: ThreadWindowTarget
  ready: Promise<void>
}
/** Automatic reloads of a crashed pop-out are spaced at least this far apart; a second crash
 * inside the window asks the person instead of looping. */
const RELOAD_INTERVAL = 60_000
const MIN_WIDTH = 640
const MIN_HEIGHT = 480

function threadBounds(saved?: Electron.Rectangle): Electron.Rectangle {
  const area = saved
    ? screen.getDisplayMatching(saved).workArea
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(Math.max(MIN_WIDTH, saved?.width ?? 1000), area.width)
  const height = Math.min(Math.max(MIN_HEIGHT, saved?.height ?? 760), area.height)
  const x = saved?.x ?? area.x + Math.floor((area.width - width) / 2)
  const y = saved?.y ?? area.y + Math.floor((area.height - height) / 2)
  return {
    x: Math.min(Math.max(area.x, x), area.x + area.width - width),
    y: Math.min(Math.max(area.y, y), area.y + area.height - height),
    width,
    height,
  }
}

export function registerThreadWindows(rendererPath: string, preload: string) {
  const windows = new Map<string, ThreadWindowEntry>()
  const focus = (window: BrowserWindow) => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  /** A crashed or hung pop-out renderer must not linger as a blank window that every later
   * pop-out request keeps focusing. Reload once per minute; afterwards let the person choose. */
  const guardRenderer = (window: BrowserWindow, title: string) => {
    let reloadedAt = 0
    studioContents(window).on('render-process-gone', (_event, details) => {
      if (window.isDestroyed() || details.reason === 'clean-exit') return
      console.error(
        `Thread window renderer gone (${details.reason}, exit code ${details.exitCode}): ${title}`,
      )
      if (Date.now() - reloadedAt > RELOAD_INTERVAL) {
        reloadedAt = Date.now()
        studioContents(window).reload()
        return
      }
      void dialog
        .showMessageBox(window, {
          type: 'error',
          title: app.getName(),
          message: 'This thread window stopped unexpectedly.',
          detail: `Reason: ${details.reason}. The thread keeps running on its runtime; reopening the window restores it.`,
          buttons: ['Reload', 'Close window'],
          defaultId: 0,
          cancelId: 1,
        })
        .then(({ response }) => {
          if (window.isDestroyed()) return
          if (response === 0) studioContents(window).reload()
          else window.destroy()
        })
        .catch((error: unknown) => console.error('Thread window recovery prompt failed', error))
    })
    studioContents(window).on('unresponsive', () => {
      if (window.isDestroyed()) return
      void dialog
        .showMessageBox(window, {
          type: 'warning',
          title: app.getName(),
          message: 'This thread window is not responding.',
          detail:
            'Wait for it to recover, or reload the window. The thread keeps running on its runtime.',
          buttons: ['Wait', 'Reload'],
          defaultId: 0,
          cancelId: 0,
        })
        .then(({ response }) => {
          if (!window.isDestroyed() && response === 1)
            studioContents(window).forcefullyCrashRenderer()
        })
        .catch((error: unknown) => console.error('Thread window recovery prompt failed', error))
    })
  }
  const minimum = (bounds: Electron.Rectangle) => ({
    minWidth: Math.min(MIN_WIDTH, bounds.width),
    minHeight: Math.min(MIN_HEIGHT, bounds.height),
  })
  async function open(target: ThreadWindowTarget, saved?: Electron.Rectangle) {
    const key = JSON.stringify([target.runtimeId, target.taskId])
    const existing = windows.get(key)
    if (existing && !existing.window.isDestroyed()) {
      await existing.ready
      if (saved && !existing.window.isDestroyed()) {
        const bounds = threadBounds(saved)
        const { minWidth, minHeight } = minimum(bounds)
        existing.window.setMinimumSize(minWidth, minHeight)
        existing.window.setBounds(bounds)
      }
      focus(existing.window)
      return
    }
    const colors =
      readWindowColors(app.getPath('userData')) ??
      defaultWindowColors(nativeTheme.shouldUseDarkColors)
    const bounds = threadBounds(saved)
    const window = createStudioWindow({
      ...bounds,
      ...minimum(bounds),
      title: `Dovo · ${target.title}`,
      show: false,
      backgroundColor: colors.background,
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 16, y: 15 } }
        : { titleBarOverlay: titleBarOverlay(colors), autoHideMenuBar: true }),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload },
    })
    const release = () => {
      if (windows.get(key)?.window === window) windows.delete(key)
    }
    window.once('closed', release)
    studioContents(window).setWindowOpenHandler((details) => {
      const tooltip = nativeTooltipWindow(window, details, rendererPath)
      if (tooltip) return tooltip
      const { url } = details
      void offerLink(window, url)
      return { action: 'deny' }
    })
    const guardNavigation = (event: Electron.Event, url: string) => {
      if (!trustedRendererUrl(url, rendererPath, process.env.VITE_DEV_SERVER_URL)) {
        event.preventDefault()
        void offerLink(window, url)
      }
    }
    studioContents(window).on('will-navigate', guardNavigation)
    studioContents(window).on('will-redirect', guardNavigation)
    registerQuitShortcut(studioContents(window))
    registerWindowUnload(window)
    guardRenderer(window, target.title)
    const hash = 'thread=' + encodeURIComponent(JSON.stringify(target))
    const ready = (async () => {
      if (process.env.VITE_DEV_SERVER_URL) {
        const url = new URL(process.env.VITE_DEV_SERVER_URL)
        url.hash = hash
        await studioContents(window).loadURL(url.href)
      } else await studioContents(window).loadFile(rendererPath, { hash })
      if (!window.isDestroyed()) {
        window.show()
        window.focus()
      }
    })()
    windows.set(key, { target, window, ready })
    try {
      await ready
    } catch (cause) {
      release()
      if (!window.isDestroyed()) window.destroy()
      throw cause
    }
  }
  ipcMain.handle('thread:pop-out', async (event, value: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    await open(decode(threadWindowTargetSchema, value))
  })
  return {
    capture: () =>
      [...windows.values()]
        .filter((e) => !e.window.isDestroyed())
        .map((e) => ({ target: e.target, bounds: e.window.getNormalBounds() })),
    restore: (target: ThreadWindowTarget, bounds: Electron.Rectangle) => open(target, bounds),
    dispose: () => {
      for (const { window } of windows.values()) if (!window.isDestroyed()) window.destroy()
      windows.clear()
    },
  }
}
