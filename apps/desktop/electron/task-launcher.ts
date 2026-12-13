import { DesktopPalette } from './desktop-palette.js'
import { Schema } from 'effect'
import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen } from 'electron'
import {
  decode,
  paletteRequestSchema,
  mutableArray,
  strictStruct,
  type PaletteTarget,
  runtimeRegistrySchema,
  taskLauncherShortcuts,
  type RuntimeRegistry,
} from '@dovo/protocol'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { defaultWindowColors, readWindowColors } from './window-colors.js'

/** Popups open before their renderer paints; match the main window's last palette. */
const popupBackground = () =>
  (
    readWindowColors(app.getPath('userData')) ??
    defaultWindowColors(nativeTheme.shouldUseDarkColors)
  ).background
export function registerTaskLauncher(rendererPath: string, preload: string) {
  let shortcut = ''
  let popup: BrowserWindow | undefined
  let ready = false
  let pending = false
  let quitting = false
  let registry: RuntimeRegistry = { version: 1, activeId: null, profiles: [] }
  app.on('before-quit', () => {
    quitting = true
  })
  const authorizeMain = (event: Electron.IpcMainInvokeEvent) => {
    requireTrustedRenderer(event, rendererPath)
    if (new URL(event.sender.getURL()).hash)
      throw new Error('Only the main window can configure the task launcher')
  }
  const authorizePopup = (event: Electron.IpcMainInvokeEvent) => {
    requireTrustedRenderer(event, rendererPath)
    if (event.sender !== popup?.webContents)
      throw new Error('Only the task launcher can access this request')
  }
  let target: PaletteTarget | { prompt: string } = { prompt: '' }
  const open = (next: PaletteTarget | { prompt: string } = { prompt: '' }) => {
    target = next
    if (!popup || popup.isDestroyed()) {
      ready = false
      popup = new BrowserWindow({
        width: 620,
        height: 670,
        minWidth: 460,
        minHeight: 420,
        title: 'Dovo · Quick task',
        frame: false,
        show: false,
        alwaysOnTop: true,
        ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
        backgroundColor: popupBackground(),
        autoHideMenuBar: true,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload },
      })
      popup.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      const guardNavigation = (event: Electron.Event, url: string) => {
        if (!trustedRendererUrl(url, rendererPath, process.env.VITE_DEV_SERVER_URL))
          event.preventDefault()
      }
      popup.webContents.on('will-navigate', guardNavigation)
      popup.webContents.on('will-redirect', guardNavigation)
      popup.on('close', (event) => {
        if (quitting) return
        event.preventDefault()
        popup?.hide()
      })
      if (process.env.VITE_DEV_SERVER_URL) {
        const url = new URL(process.env.VITE_DEV_SERVER_URL)
        url.hash = 'task-launcher'
        void popup.loadURL(url.href)
      } else void popup.loadFile(rendererPath, { hash: 'task-launcher' })
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const [width, height] = popup.getSize()
    popup.setPosition(
      area.x + Math.max(0, Math.round((area.width - width) / 2)),
      area.y + Math.max(0, Math.round((area.height - height) / 3)),
    )
    popup.show()
    popup.focus()
    if (ready) popup.webContents.send('task-launcher:open')
    else pending = true
  }
  const palette = new DesktopPalette(open, () => registry)
  app.on('ready', () => palette.start())
  ipcMain.handle('task-launcher:target', (event) => {
    authorizePopup(event)
    return target
  })
  ipcMain.handle('task-launcher:targets', (event, value: unknown) => {
    authorizeMain(event)
    palette.setTargets(
      decode(mutableArray(strictStruct({ id: Schema.String, runtimeId: Schema.String })), value),
    )
  })
  ipcMain.handle('task-launcher:show-palette', (event, value: unknown) => {
    authorizeMain(event)
    open(decode(Schema.Literals(['history', 'search', 'settings']), value))
  })
  ipcMain.handle('task-launcher:palette', async (event, value: unknown) => {
    authorizePopup(event)
    const input = decode(paletteRequestSchema, value)
    const result = await palette.request(input)
    if (
      input.action === 'copy' ||
      (input.action === 'run' &&
        !result.settings.commands.some((c) => c.id === input.id && c.kind === 'prompt'))
    )
      popup?.hide()
    return result
  })
  ipcMain.handle('task-launcher:sync', (event, value: unknown) => {
    authorizeMain(event)
    registry = decode(runtimeRegistrySchema, value)
  })
  ipcMain.handle('task-launcher:current', (event) => {
    authorizePopup(event)
    return registry
  })
  ipcMain.handle('task-launcher:dismiss', (event) => {
    authorizePopup(event)
    popup?.hide()
  })
  ipcMain.handle('task-launcher:open', (event) => {
    authorizeMain(event)
    open()
  })
  ipcMain.handle('task-launcher:configure', (event, value: unknown) => {
    authorizeMain(event)
    if (!taskLauncherShortcuts.some((option) => option === value))
      throw new Error('Invalid shortcut')
    if (value === shortcut) return { registered: !!shortcut, error: null }
    if (shortcut) globalShortcut.unregister(shortcut)
    shortcut = ''
    if (!value) return { registered: false, error: null }
    if (typeof value !== 'string' || !globalShortcut.register(value, () => open()))
      return {
        registered: false,
        error: 'This shortcut is unavailable. Choose another in General settings.',
      }
    shortcut = value
    return { registered: true, error: null }
  })
  ipcMain.handle('task-launcher:ready', (event) => {
    authorizePopup(event)
    ready = true
    if (pending) {
      pending = false
      popup?.webContents.send('task-launcher:open')
    }
  })
  return {
    setQuitting: (ready: boolean) => {
      quitting = ready
    },
    dispose: () => {
      if (shortcut) globalShortcut.unregister(shortcut)
      palette.dispose()
      popup?.destroy()
    },
  }
}
