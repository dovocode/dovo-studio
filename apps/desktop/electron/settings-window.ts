import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nativeTooltipWindow } from './native-tooltip.js'
import { studioContents, createStudioWindow } from './studio-window.js'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen } from 'electron'
import {
  clampSettingsWindowBounds,
  decode,
  decodeResult,
  SETTINGS_WINDOW_DEFAULTS,
  settingsWindowBoundsSchema,
  settingsWindowTargetSchema,
  type SettingsWindowBounds,
  type SettingsWindowTarget,
} from '@dovo/protocol'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { defaultWindowColors, readWindowColors, titleBarOverlay } from './window-colors.js'
import { offerLink } from './links.js'
import { registerQuitShortcut } from './quit-shortcut.js'
import { registerWindowUnload } from './window-unload.js'

const RELOAD_INTERVAL = 60_000

function boundsPath() {
  try {
    return join(app.getPath('userData'), 'settings-window-bounds.json')
  } catch {
    return undefined
  }
}

function readPersistedBounds(): SettingsWindowBounds | undefined {
  const path = boundsPath()
  if (!path) return undefined
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    const decoded = decodeResult(settingsWindowBoundsSchema, raw)
    return decoded.success ? decoded.data : undefined
  } catch {
    return undefined
  }
}

function writePersistedBounds(bounds: SettingsWindowBounds) {
  const path = boundsPath()
  if (!path) return
  try {
    writeFileSync(path, JSON.stringify(bounds), 'utf8')
  } catch {
    // Ignore transient disk write failures when saving window geometry.
  }
}

function settingsWindowBounds(saved?: SettingsWindowBounds) {
  let area: Electron.Rectangle
  try {
    area = saved ? screen.getDisplayMatching(saved).workArea : screen.getPrimaryDisplay().workArea
  } catch {
    return SETTINGS_WINDOW_DEFAULTS
  }
  if (area.width <= 0 || area.height <= 0) return SETTINGS_WINDOW_DEFAULTS
  const defaults = {
    width: Math.min(SETTINGS_WINDOW_DEFAULTS.width, area.width),
    height: Math.min(SETTINGS_WINDOW_DEFAULTS.height, area.height),
    minWidth: Math.min(SETTINGS_WINDOW_DEFAULTS.minWidth, area.width),
    minHeight: Math.min(SETTINGS_WINDOW_DEFAULTS.minHeight, area.height),
  }
  return saved ? { ...defaults, ...clampSettingsWindowBounds(saved, [area], defaults) } : defaults
}

/** Single reusable desktop Settings window. Repeated requests focus and deep-link it in place. */
export function registerSettingsWindow(rendererPath: string, preload: string) {
  let active: { window: BrowserWindow; ready: Promise<void>; flushBounds: () => void } | undefined
  let lastBounds: SettingsWindowBounds | undefined = readPersistedBounds()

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
      ...settingsWindowBounds(lastBounds),
      title: `${app.getName()} · Settings`,
      show: false,
      backgroundColor: colors.background,
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 16, y: 15 } }
        : { titleBarOverlay: titleBarOverlay(colors), autoHideMenuBar: true }),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload },
    })
    let boundsTimer: ReturnType<typeof setTimeout> | undefined
    const flushBounds = () => {
      if (boundsTimer) {
        clearTimeout(boundsTimer)
        boundsTimer = undefined
      }
      if (lastBounds) writePersistedBounds(lastBounds)
    }
    const rememberBounds = () => {
      if (!window.isDestroyed() && !window.isMinimized() && !window.isMaximized()) {
        lastBounds = window.getBounds()
        if (boundsTimer) clearTimeout(boundsTimer)
        boundsTimer = setTimeout(flushBounds, 250)
      }
    }
    window.on('resize', rememberBounds)
    window.on('move', rememberBounds)
    window.once('close', flushBounds)
    const release = () => {
      if (boundsTimer) {
        clearTimeout(boundsTimer)
        boundsTimer = undefined
      }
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
    active = { window, ready, flushBounds }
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
      if (active) {
        active.flushBounds()
        if (!active.window.isDestroyed()) active.window.destroy()
      }
      active = undefined
    },
  }
}
