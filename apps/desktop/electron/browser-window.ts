import { nativeTooltipWindow } from './native-tooltip.js'
import { studioContents, createStudioWindow } from './studio-window.js'
import { readLocalSettingsSection } from '@dovo/protocol/local-settings'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { randomUUID } from 'node:crypto'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { defaultWindowColors, readWindowColors, titleBarOverlay } from './window-colors.js'
import { offerLink } from './links.js'
import { registerQuitShortcut } from './quit-shortcut.js'
import { registerWindowUnload } from './window-unload.js'

const RELOAD_INTERVAL = 60_000

/** Each browser window hosts browser-only controls and its own independent tab workspace. */
export function registerBrowserWindows(rendererPath: string, preload: string) {
  const windows = new Set<BrowserWindow>()
  const pageWindows = new Set<BrowserWindow>()
  const transientWindows = new Set<BrowserWindow>()
  let returnTabs: ((window: BrowserWindow) => Promise<void>) | undefined
  let quitting = false
  const create = async (pageOnly = false, transient = false) => {
    const settings = readLocalSettingsSection('app')
    const browserEnabled =
      !settings ||
      typeof settings !== 'object' ||
      !('browserWorkspaceEnabled' in settings) ||
      settings.browserWorkspaceEnabled !== false
    const unifiedEnabled =
      !!settings &&
      typeof settings === 'object' &&
      'unifiedWorkspaceEnabled' in settings &&
      settings.unifiedWorkspaceEnabled === true
    if (!browserEnabled && !unifiedEnabled)
      throw new Error(
        'Enable experimental Browser in Settings → General before opening a browser window.',
      )
    if (windows.size >= 10) throw new Error('Close a browser window before opening more than 10.')
    const colors =
      readWindowColors(app.getPath('userData')) ??
      defaultWindowColors(nativeTheme.shouldUseDarkColors)
    const window = createStudioWindow({
      width: transient ? 620 : 1180,
      height: transient ? 760 : 800,
      minWidth: pageOnly ? 480 : 840,
      minHeight: 560,
      title: 'Dovo Browser',
      show: false,
      acceptFirstMouse: true,
      backgroundColor: colors.background,
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 16, y: 15 } }
        : { titleBarOverlay: titleBarOverlay(colors), autoHideMenuBar: true }),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload,
        ...(pageOnly ? { additionalArguments: ['--dovo-browser-page'] } : {}),
      },
    })
    windows.add(window)
    if (pageOnly) pageWindows.add(window)
    if (transient) transientWindows.add(window)
    let returned = false
    let returning = false
    window.on('close', (event) => {
      // Website popups close their auth document; they must never move it to the main window.
      if (transient || quitting || returned || !returnTabs) return
      event.preventDefault()
      if (returning) return
      returning = true
      void returnTabs(window)
        .then(() => {
          returned = true
          if (!window.isDestroyed()) window.close()
        })
        .catch((error: unknown) => {
          returning = false
          if (!window.isDestroyed())
            void dialog.showMessageBox(window, {
              type: 'error',
              message: 'Browser tabs could not return to the main window.',
              detail: error instanceof Error ? error.message : String(error),
            })
        })
    })
    window.once('closed', () => {
      windows.delete(window)
      pageWindows.delete(window)
      transientWindows.delete(window)
    })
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
    let reloadedAt = 0
    studioContents(window).on('render-process-gone', (_event, details) => {
      if (window.isDestroyed() || details.reason === 'clean-exit') return
      console.error(
        `Browser window renderer gone (${details.reason}, exit code ${details.exitCode})`,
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
          message: 'This browser window stopped unexpectedly.',
          detail: `Reason: ${details.reason}. Reload the window or close it.`,
          buttons: ['Reload', 'Close window'],
          defaultId: 0,
          cancelId: 1,
        })
        .then(({ response }) => {
          if (window.isDestroyed()) return
          if (response === 0) studioContents(window).reload()
          else window.destroy()
        })
        .catch((error: unknown) => console.error('Browser window recovery prompt failed', error))
    })
    studioContents(window).on('unresponsive', () => {
      if (window.isDestroyed()) return
      void dialog
        .showMessageBox(window, {
          type: 'warning',
          title: app.getName(),
          message: 'This browser window is not responding.',
          detail: 'Wait for it to recover, or reload the window.',
          buttons: ['Wait', 'Reload'],
          defaultId: 0,
          cancelId: 0,
        })
        .then(({ response }) => {
          if (!window.isDestroyed() && response === 1)
            studioContents(window).forcefullyCrashRenderer()
        })
        .catch((error: unknown) => console.error('Browser window recovery prompt failed', error))
    })
    registerQuitShortcut(studioContents(window))
    registerWindowUnload(window)
    const hash = `browser-window=${randomUUID()}`
    try {
      if (process.env.VITE_DEV_SERVER_URL) {
        const url = new URL(process.env.VITE_DEV_SERVER_URL)
        url.hash = hash
        await studioContents(window).loadURL(url.href)
      } else await studioContents(window).loadFile(rendererPath, { hash })
      if (!window.isDestroyed()) {
        window.show()
        window.focus()
      }
    } catch (cause) {
      if (!window.isDestroyed()) window.destroy()
      throw cause
    }
    return window
  }
  ipcMain.handle('browser:new-window', async (event) => {
    requireTrustedRenderer(event, rendererPath)
    await create()
  })
  return {
    create,
    pageOnly: (window: BrowserWindow) => pageWindows.has(window),
    list: () => [...windows].filter((window) => !window.isDestroyed()),
    onClose: (handler: (window: BrowserWindow) => Promise<void>) => {
      returnTabs = handler
    },
    setQuitting: (ready: boolean) => {
      quitting = ready
    },
    returnAll: async () => {
      if (returnTabs)
        for (const window of windows)
          if (!window.isDestroyed() && !transientWindows.has(window)) await returnTabs(window)
    },
    dispose: () => {
      for (const window of windows) {
        if (!window.isDestroyed()) window.destroy()
      }
      windows.clear()
      pageWindows.clear()
      transientWindows.clear()
    },
  }
}
