import { nativeTooltipWindow } from './native-tooltip.js'
import { studioContents, createStudioWindow } from './studio-window.js'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { decode, settingsWindowTargetSchema, type SettingsWindowTarget } from '@dovo/protocol'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { defaultWindowColors, readWindowColors, titleBarOverlay } from './window-colors.js'
import { offerLink } from './links.js'
import { registerQuitShortcut } from './quit-shortcut.js'
import { registerWindowUnload } from './window-unload.js'

const RELOAD_INTERVAL = 60_000

/** Single reusable desktop Settings window. Repeated requests focus and deep-link it in place. */
export function registerSettingsWindow(rendererPath: string, preload: string) {
  let active: { window: BrowserWindow; ready: Promise<void> } | undefined
  let lastBounds: Electron.Rectangle | undefined

  const focus = (window: BrowserWindow) => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  const guardRenderer = (window: BrowserWindow) => {
    let reloadedAt = 0
    studioContents(window).on('render-process-gone', (_event, details) => {
      if (window.isDestroyed() || details.reason === 'clean-exit') return
      console.error(
        `Settings window renderer gone (${details.reason}, exit code ${details.exitCode})`,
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
          message: 'The Settings window stopped unexpectedly.',
          detail: `Reason: ${details.reason}. Reopening Settings restores it.`,
          buttons: ['Reload', 'Close window'],
          defaultId: 0,
          cancelId: 1,
        })
        .then(({ response }) => {
          if (window.isDestroyed()) return
          if (response === 0) studioContents(window).reload()
          else window.destroy()
        })
        .catch((error: unknown) => console.error('Settings window recovery prompt failed', error))
    })
  }

  async function open(rawTarget: SettingsWindowTarget = {}) {
    const target = decode(settingsWindowTargetSchema, rawTarget)
    if (active && !active.window.isDestroyed()) {
      const current = active
      await current.ready
      if (!current.window.isDestroyed()) {
        studioContents(current.window).send('settings-window:navigate', target)
        focus(current.window)
        return
      }
    }
    const colors =
      readWindowColors(app.getPath('userData')) ??
      defaultWindowColors(nativeTheme.shouldUseDarkColors)
    const window = createStudioWindow({
      width: 1040,
      height: 720,
      ...lastBounds,
      minWidth: 740,
      minHeight: 520,
      title: `${app.getName()} · Settings`,
      show: false,
      backgroundColor: colors.background,
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 16, y: 15 } }
        : { titleBarOverlay: titleBarOverlay(colors), autoHideMenuBar: true }),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload },
    })
    const rememberBounds = () => {
      if (!window.isDestroyed() && !window.isMinimized() && !window.isMaximized()) {
        lastBounds = window.getBounds()
      }
    }
    window.on('resize', rememberBounds)
    window.on('move', rememberBounds)
    const release = () => {
      if (active?.window === window) active = undefined
    }
    window.once('closed', release)
    studioContents(window).setWindowOpenHandler((details) => {
      const tooltip = nativeTooltipWindow(window, details, rendererPath)
      if (tooltip) return tooltip
      void offerLink(window, details.url)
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
    guardRenderer(window)
    const hash = `settings=${encodeURIComponent(JSON.stringify(target))}`
    const ready = (
      process.env.VITE_DEV_SERVER_URL
        ? studioContents(window).loadURL(`${process.env.VITE_DEV_SERVER_URL}#${hash}`)
        : studioContents(window).loadFile(rendererPath, { hash })
    ).then(
      () => focus(window),
      (error: unknown) => {
        release()
        if (!window.isDestroyed()) window.destroy()
        throw error
      },
    )
    active = { window, ready }
    await ready
  }

  ipcMain.handle('settings-window:open', (event, rawTarget: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    return open(rawTarget === undefined ? {} : decode(settingsWindowTargetSchema, rawTarget))
  })

  return {
    open,
    window: () => (active && !active.window.isDestroyed() ? active.window : undefined),
    dispose: () => {
      if (active && !active.window.isDestroyed()) active.window.destroy()
      active = undefined
    },
  }
}
