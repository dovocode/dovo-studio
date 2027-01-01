import { studioTray, type TrayWaitingThread } from './tray.js'
import { clampWindowBounds, readWindowBounds, writeWindowBounds } from './window-bounds.js'
import { registerFileDrag } from './file-drag.js'
import {
  createBrowserAuthCoordinator,
  openBrowserAuthPrompt,
  resolveAuthPromptParent,
} from './browser-auth-prompt.js'
import { nativeTooltipWindow, setNativeTooltipVisible } from './native-tooltip.js'
import { studioContents, createStudioWindow } from './studio-window.js'
import { forwardWindowActivation, useLinuxXWayland } from './linux-window-backend.js'
import { registerTerminalPorts } from './terminal-ports.js'
import { registerPortForwards } from './port-forwards.js'
import { registerRepositoryOpeners } from './repository-openers.js'
import { registerBrowserWindows } from './browser-window.js'
import { registerDictation } from './dictation.js'
import { registerCuaHost } from './cua-host.js'
import { checkRuntimeConnection } from './runtime-connection-health.js'
import { configureDesktopRuntimeDirectory, desktopDataRoot } from './runtime-data-directory.js'
import { registerQuitShortcut } from './quit-shortcut.js'
import { studioShortcuts } from './studio-shortcuts.js'
import { readStudioAlert } from './shadow-pair-ocr.js'
import { registerWindowUnload, closeStudioWindows } from './window-unload.js'
import { registerDefaultBrowser } from './default-browser.js'
import { registerLinuxDesktop } from './linux-desktop.js'
import { registerInputPreview } from './input-preview.js'
import { decode, windowsRuntimeChoiceSchema, windowsRuntimeErrorMessage } from '@dovo/protocol'
import { readWindowsSecurity } from './windows-security.js'
import {
  windowsRuntimeStatus,
  readWindowsRuntimeChoice,
  writeWindowsRuntimeChoice,
  prepareWslRuntime,
} from './windows-runtime.js'
import { registerRuntimeSync } from './runtime-sync.js'
import { registerThreadWindows } from './thread-window.js'
import { registerSettingsWindow } from './settings-window.js'
import { registerTaskLauncher } from './task-launcher.js'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { quitGuard } from './active-work.js'
import { registerUpdates } from './updates.js'
import { registerRemoteUpdates } from './remote-updates.js'
import { configurePlatformPasskeys } from './browser-passkeys.js'
import { registerBrowser } from './browser.js'
import { registerBrowserStorageIpc } from './browser-storage-ipc.js'
import { registerBrowserFolderSyncIpc } from './browser-folder-sync-ipc.js'
import {
  setLinkReceiver,
  offerLink,
  openExternalLink,
  openBrowserLink,
  hasExternalLinks,
  queueExternalLinks,
  flushExternalLinks,
} from './links.js'
import {
  configureCuaHostEnvironment,
  startLocalRuntime,
  stopLocalRuntime,
  ownedRuntimeWork,
  restartLocalRuntime,
  readLocalRuntimeLogTail,
  prepareLocalRuntimeUpdate,
  localRuntimeNetwork,
  setLocalRuntimeNetwork,
  pauseLocalRuntime,
} from './local-runtime.js'
import { registerAccountStorage } from './account-storage.js'
import { registerConnectionStorage } from './connection-storage.js'
import {
  defaultWindowColors,
  parseWindowColors,
  readWindowColors,
  titleBarOverlay,
  writeWindowColors,
} from './window-colors.js'
import {
  desktopProfile,
  migrateDesktopDataDirectory,
  restoreElectronProfile,
  selectDesktopDataDirectory,
} from './data-directory.js'
import { backgroundRuntimeLabel } from './background-runtime.js'
import { readConnection } from '@dovo/api/connection'
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification as ElectronNotification,
  screen,
} from 'electron'
import { Effect } from 'effect'
import { ManagedPolicy } from '@dovo/runtime/managed-policy'

import { installDesktopCrashGuard } from './crash-guard.js'
import {
  activateExtension,
  activateOnStartup,
  disposeRuntime,
  listExtensions,
  runDesktop,
} from './runtime.js'

// Electron uses BCP 47 language tags (en_US is en-US). Set before app readiness.
app.commandLine.appendSwitch('lang', 'en-US')
if (
  useLinuxXWayland(
    process.platform,
    process.env,
    app.commandLine.hasSwitch('ozone-platform') || app.commandLine.hasSwitch('ozone-platform-hint'),
  )
)
  app.commandLine.appendSwitch('ozone-platform', 'x11')

const __dirname = dirname(fileURLToPath(import.meta.url))
installDesktopCrashGuard({ app })
const startupProfile =
  process.env.DOVO_STARTUP_PROFILE === '1'
    ? (() => {
        let previous = process.uptime() * 1000
        return (phase: string) => {
          const now = process.uptime() * 1000
          console.error(
            `[dovo startup] desktop ${phase}: +${(now - previous).toFixed(1)}ms, total ${now.toFixed(1)}ms`,
          )
          previous = now
        }
      })()
    : undefined
startupProfile?.('modules loaded')
let startupWindowPending = true
const rendererPath = join(__dirname, '../dist/index.html')
const nightly = app.isPackaged && /-nightly\.\d+$/.test(app.getVersion())
const appName = !app.isPackaged
  ? 'Dovo Studio (Dev)'
  : nightly
    ? 'Dovo Studio (Nightly)'
    : 'Dovo Studio'
const explicitDirectory = app.commandLine.hasSwitch('user-data-dir')
const dataRoot = process.env.DOVO_DATA_ROOT ?? desktopDataRoot(homedir(), app.isPackaged)
const currentDirectory =
  !app.isPackaged && !explicitDirectory
    ? join(app.getPath('appData'), appName)
    : app.getPath('userData')
const selectedDirectory = selectDesktopDataDirectory({
  packaged: app.isPackaged,
  explicitDirectory: app.commandLine.hasSwitch('user-data-dir'),
  current: desktopProfile(currentDirectory),
  legacy: desktopProfile(join(app.getPath('appData'), '@dovo', 'desktop')),
  ...(nightly ? { shared: desktopProfile(join(app.getPath('appData'), 'Dovo Studio')) } : {}),
})
// Keep the existing Electron lock identity, and acquire it before any migration.
app.setName('dovo-studio')
app.setPath('userData', currentDirectory)
app.setPath('sessionData', currentDirectory)
forwardWindowActivation(process.platform, process.env, app.commandLine)
const ownsInstance = app.requestSingleInstanceLock()
const stopRuntimeForMigration = (directory: string) => {
  const discovery = join(directory, 'runtime-connection.json')
  if (!existsSync(discovery)) return
  const { pid } = readConnection(discovery)
  let alive = true
  try {
    process.kill(pid, 0)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') alive = false
    else throw error
  }
  // Keep the old directory while a runtime is alive. Migration must never stop work.
  if (alive) throw new Error('Stop the existing runtime before moving desktop data')
  const uid = process.getuid?.()
  if (process.platform !== 'darwin' || uid === undefined) {
    return
  }
  const label = backgroundRuntimeLabel(directory)
  const target = `gui/${uid}/${label}`
  let description: string | null = null
  try {
    description = execFileSync('launchctl', ['print', target], { encoding: 'utf8' })
  } catch {
    // A stopped service may already have been unloaded.
  }
  if (description) {
    const servicePid = Number(description.match(/(?:^|\n)\s*pid = (\d+)/)?.[1])
    if (Number.isFinite(servicePid) && servicePid > 0 && servicePid !== pid)
      throw new Error('The running service does not match this desktop profile')
    execFileSync('launchctl', ['bootout', target])
  }
  rmSync(join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`), { force: true })
}
let dataDirectory = selectedDirectory
if (ownsInstance && !explicitDirectory) {
  try {
    dataDirectory = migrateDesktopDataDirectory(
      selectedDirectory,
      join(dataRoot, 'desktop'),
      stopRuntimeForMigration,
    )
  } catch (error) {
    console.error('Could not move desktop runtime data; using the existing workspace.', error)
  }
}
// Preserve the established Keychain identity while restoring native Electron storage.
configureDesktopRuntimeDirectory(dataDirectory)
process.env.DOVO_DATA_ROOT = dataRoot
process.env.DOVO_SETTINGS_PATH = join(dataRoot, 'settings.json')
if (ownsInstance && !explicitDirectory) {
  try {
    restoreElectronProfile(dataDirectory, currentDirectory)
  } catch (error) {
    console.error('Could not restore Electron profile; existing files have been preserved.', error)
  }
}
registerLinuxDesktop(nightly, appName, rendererPath)
registerDefaultBrowser(rendererPath, nightly)
const connectionStorage = registerConnectionStorage(
  join(__dirname, '../dist/index.html'),
  (settings) => browserBridge.refreshSessionCookies(settings),
)
app.once('before-quit', () => connectionStorage?.flushAppSettings?.())
registerAccountStorage(rendererPath)
const dictation = registerDictation(
  rendererPath,
  app.isPackaged
    ? join(process.resourcesPath, 'dictation')
    : join(__dirname, '../../../work/dictation', `${process.platform}-${process.arch}`, 'bundle'),
  dataDirectory,
)
app.once('will-quit', () => dictation.dispose())
const cuaHost = registerCuaHost(
  app.isPackaged
    ? join(process.resourcesPath, 'cua')
    : join(__dirname, '../../../work/cua', `${process.platform}-${process.arch}`, 'bundle'),
  nightly ? 'com.dovo.studio.nightly' : 'com.dovo.studio',
  join(dataDirectory, 'cua-host.json'),
  app.isPackaged
    ? join(process.resourcesPath, 'locked-use')
    : join(__dirname, '../../../work/locked-use', `${process.platform}-${process.arch}`, 'bundle'),
)
configureCuaHostEnvironment(() => cuaHost.env())
app.once('will-quit', () => {
  void cuaHost.dispose()
})
const inputPreview = registerInputPreview(rendererPath, join(__dirname, 'preload.mjs'))
app.once('will-quit', () => inputPreview.dispose())
registerRepositoryOpeners(rendererPath)
registerFileDrag(rendererPath)
const browserWindows = registerBrowserWindows(rendererPath, join(__dirname, 'preload.mjs'))
app.once('will-quit', () => browserWindows.dispose())
let taskLauncherRef: ReturnType<typeof registerTaskLauncher> | undefined
const browserStorageIpc = registerBrowserStorageIpc(
  join(__dirname, '../dist/index.html'),
  dataDirectory,
)
const browserFolderSyncIpc = registerBrowserFolderSyncIpc(
  join(__dirname, '../dist/index.html'),
  dataDirectory,
)
app.once('will-quit', () => {
  browserStorageIpc.dispose()
  browserFolderSyncIpc.dispose()
})
const browserBridge = registerBrowser(
  join(__dirname, '../dist/index.html'),
  dataDirectory,
  join(__dirname, 'preload.mjs'),
  {
    ...browserWindows,
    isMain: (window) => window === mainWindow,
    recentClipboardTexts: () => taskLauncherRef?.recentClipboardTexts() ?? [],
    main: async () => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow()
      const window = mainWindow
      if (!window) throw new Error('The main window could not be opened.')
      await mainWindowReady
      if (window.isDestroyed()) throw new Error('The main window was closed.')
      return window
    },
  },
)
browserWindows.onClose(browserBridge.returnWindowTabs)
app.once('will-quit', () => {
  void browserBridge.dispose()
})

const threadWindows = registerThreadWindows(rendererPath, join(__dirname, 'preload.mjs'))
app.once('will-quit', () => threadWindows.dispose())
const settingsWindow = registerSettingsWindow(rendererPath, join(__dirname, 'preload.mjs'))
app.once('will-quit', () => settingsWindow.dispose())
const taskLauncher = registerTaskLauncher(
  rendererPath,
  join(__dirname, 'preload.mjs'),
  threadWindows,
  settingsWindow,
)
taskLauncherRef = taskLauncher
app.once('will-quit', () => taskLauncher.dispose())
const terminalPorts = registerTerminalPorts(rendererPath)
app.once('will-quit', () => terminalPorts.dispose())
const portForwards = registerPortForwards(rendererPath)
app.once('will-quit', () => portForwards.dispose())
const runtimeSync = registerRuntimeSync(
  rendererPath,
  async (connection) => {
    const local = await startLocalRuntime(__dirname)
    return local.token === connection.token && local.address !== connection.address ? local : null
  },
  () => {
    void startLocalRuntime(__dirname)
      .then((local) =>
        fetch(new URL('/api/peers/wake', local.address), {
          method: 'POST',
          headers: { Authorization: `Bearer ${local.token}`, 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(4000),
        }),
      )
      .catch(() => {})
  },
)
app.once('will-quit', () => runtimeSync.dispose())
let mainWindow: BrowserWindow | undefined
let mainWindowReady: Promise<void> = Promise.resolve()
queueExternalLinks(process.argv.slice(1))
const reuseOrCreateMainWindowForDeepLink = () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    const existing = BrowserWindow.getAllWindows().find(
      (candidate) => !candidate.isDestroyed() && candidate !== settingsWindow.window(),
    )
    if (existing) {
      mainWindow = existing
    } else if (app.isReady()) {
      createWindow()
    }
  }
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}
const syncPause = (paused: boolean) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const contents = studioContents(mainWindow)
  if (!contents.isDestroyed()) contents.send('os:notifications-paused', paused)
}
const tray = studioTray(
  app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../build/icon.png'),
  reuseOrCreateMainWindowForDeepLink,
  () => app.quit(),
  syncPause,
  {
    onNewThread: () => {
      reuseOrCreateMainWindowForDeepLink()
      if (!mainWindow || mainWindow.isDestroyed()) return
      const contents = studioContents(mainWindow)
      if (!contents.isDestroyed()) contents.send('os:tray-action', 'new-thread')
    },
    onOpenLauncher: () => {
      taskLauncherRef?.open?.()
    },
    onOpenWaitingThread: (thread) => {
      reuseOrCreateMainWindowForDeepLink()
      if (!mainWindow || mainWindow.isDestroyed()) return
      const contents = studioContents(mainWindow)
      if (!contents.isDestroyed())
        contents.send('os:notification-open', {
          runtimeId: thread.runtimeId,
          taskId: thread.id,
        })
    },
  },
)
app.once('will-quit', tray.dispose)
const shortcuts = studioShortcuts(globalShortcut, (action) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const contents = studioContents(mainWindow)
  if (
    contents.isDestroyed() ||
    !trustedRendererUrl(contents.getURL(), rendererPath, process.env.VITE_DEV_SERVER_URL)
  )
    return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  contents.focus()
  contents.send('os:studio-shortcut', action)
})
app.once('will-quit', shortcuts.dispose)
function requireMainStudio(event: Electron.IpcMainInvokeEvent) {
  requireTrustedRenderer(event, rendererPath)
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== studioContents(mainWindow))
    throw new Error('This action requires the main Studio window.')
}
let alertCapture: AbortController | undefined
ipcMain.handle('shadow-pair:ocr', async (event, capture: unknown) => {
  requireMainStudio(event)
  if (typeof capture !== 'boolean') throw new Error('Expected a screen capture choice.')
  alertCapture?.abort()
  if (!capture) return
  const controller = new AbortController()
  alertCapture = controller
  const abort = () => controller.abort()
  event.sender.once('destroyed', abort)
  event.sender.once('did-start-navigation', abort)
  try {
    return await readStudioAlert(
      event.sender,
      () => startLocalRuntime(__dirname),
      controller.signal,
    )
  } finally {
    event.sender.removeListener('destroyed', abort)
    event.sender.removeListener('did-start-navigation', abort)
    if (alertCapture === controller) alertCapture = undefined
  }
})
ipcMain.handle('os:studio-shortcuts', (event, enabled: unknown) => {
  requireMainStudio(event)
  if (typeof enabled !== 'boolean') throw new Error('Expected global shortcut preferences.')
  return shortcuts.configure(enabled)
})
ipcMain.handle(
  'os:update-tray',
  (event, enabled: unknown, running: unknown, waiting: unknown, rawWaitingThreads?: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== studioContents(mainWindow))
      return
    if (
      typeof enabled !== 'boolean' ||
      typeof running !== 'number' ||
      !Number.isSafeInteger(running) ||
      running < 0 ||
      typeof waiting !== 'number' ||
      !Number.isSafeInteger(waiting) ||
      waiting < 0
    )
      throw new Error('Invalid tray status')
    const waitingThreads: TrayWaitingThread[] = []
    if (Array.isArray(rawWaitingThreads)) {
      for (const item of rawWaitingThreads.slice(0, 6)) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as { id?: unknown }).id === 'string' &&
          typeof (item as { title?: unknown }).title === 'string' &&
          typeof (item as { runtimeId?: unknown }).runtimeId === 'string'
        ) {
          waitingThreads.push({
            id: (item as { id: string }).id.slice(0, 128),
            title: (item as { title: string }).title.slice(0, 120),
            runtimeId: (item as { runtimeId: string }).runtimeId.slice(0, 128),
          })
        }
      }
    }
    tray.update(enabled, running, waiting, waitingThreads)
    syncPause(tray.paused)
  },
)
const deliverExternalLinks = () => {
  if (!hasExternalLinks() || !mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  const window = mainWindow
  void flushExternalLinks(window, (url) => browserBridge.openRoutedLink(window, url)).catch(
    (error: unknown) => console.error('Could not open the external browser link.', error),
  )
}
app.on('open-url', (event, url) => {
  event.preventDefault()
  queueExternalLinks([url])
  reuseOrCreateMainWindowForDeepLink()
  deliverExternalLinks()
})
ipcMain.handle('files:menu', async (event, address: unknown, path: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (
    typeof path !== 'string' ||
    typeof address !== 'string' ||
    (process.platform === 'win32' && readWindowsRuntimeChoice()?.mode === 'wsl') ||
    address !== (await startLocalRuntime(__dirname)).address
  )
    throw new Error('Copy file requires a file on this computer.')
  const { copyLocalFile } = await import('./launcher-files.js')
  Menu.buildFromTemplate([
    {
      label: 'Copy file',
      click: () => {
        void copyLocalFile(path).catch((error: unknown) =>
          dialog.showErrorBox(
            'Could not copy file',
            error instanceof Error ? error.message : 'Check file access.',
          ),
        )
      },
    },
  ]).popup({ window: BrowserWindow.fromWebContents(event.sender) ?? undefined })
})

ipcMain.handle('clipboard:write-text', async (event, text: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (typeof text !== 'string') throw new Error('Expected clipboard text')
  await clipboard.writeText(text)
})
ipcMain.handle('window:tooltip-visible', (event, visible: unknown, regions: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (typeof visible !== 'boolean') throw new Error('Expected tooltip visibility')
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (owner && !owner.isDestroyed()) return setNativeTooltipVisible(owner, visible, regions)
})
ipcMain.handle('clipboard:read-text', (event) => {
  requireTrustedRenderer(event, rendererPath)
  return clipboard.readText()
})

const BADGE_GLYPHS: Record<string, readonly string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
}

/** Rasterize a 16x16 BGRA taskbar overlay badge without SVG (Electron Windows ignores SVG data URLs) (#16). */
function attentionOverlayImage(count: number) {
  const size = 16
  const buf = Buffer.alloc(size * size * 4)
  const center = 7.5
  const radius = 7.3
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - center
      const dy = y - center
      if (dx * dx + dy * dy <= radius * radius) {
        const off = (y * size + x) * 4
        // BGRA for #e11d48
        buf[off] = 0x48
        buf[off + 1] = 0x1d
        buf[off + 2] = 0xe1
        buf[off + 3] = 0xff
      }
    }
  }
  const label = count > 9 ? '9+' : String(count)
  const chars = [...label].map((ch) => BADGE_GLYPHS[ch] ?? BADGE_GLYPHS['9']!)
  const totalWidth = chars.length * 3 + Math.max(0, chars.length - 1)
  const startX = Math.floor((size - totalWidth) / 2)
  const startY = Math.floor((size - 5) / 2)
  chars.forEach((glyph, idx) => {
    const gx = startX + idx * 4
    for (let gy = 0; gy < 5; gy += 1) {
      const row = glyph[gy]!
      for (let rx = 0; rx < 3; rx += 1) {
        if (row[rx] !== '1') continue
        const px = gx + rx
        const py = startY + gy
        if (px < 0 || px >= size || py < 0 || py >= size) continue
        const off = (py * size + px) * 4
        buf[off] = 0xff
        buf[off + 1] = 0xff
        buf[off + 2] = 0xff
        buf[off + 3] = 0xff
      }
    }
  })
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}

/** Retain active OS notifications until closed so Electron cannot GC action handlers (#17). */
const activeApprovalNotifications = new Set<ElectronNotification>()

ipcMain.handle('os:set-attention-badge', (event, rawCount: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  const count =
    typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount > 0
      ? Math.floor(rawCount)
      : 0
  if (process.platform === 'darwin') {
    app.dock?.setBadge(count > 0 ? String(count) : '')
  }
  if (typeof app.setBadgeCount === 'function') {
    app.setBadgeCount(count)
  }
  if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setOverlayIcon(
      count > 0 ? attentionOverlayImage(count) : null,
      count > 0 ? `${count} waiting for input` : '',
    )
  }
})

ipcMain.handle('os:notify-approval', (event, raw: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (tray.paused || !ElectronNotification.isSupported() || !raw || typeof raw !== 'object')
    return false
  const payload = raw as {
    title?: unknown
    body?: unknown
    runtimeId?: unknown
    approvalId?: unknown
    taskId?: unknown
    silent?: unknown
  }
  const title =
    typeof payload.title === 'string' ? payload.title.slice(0, 200) : 'Needs your approval'
  const body = typeof payload.body === 'string' ? payload.body.slice(0, 500) : ''
  const runtimeId = typeof payload.runtimeId === 'string' ? payload.runtimeId : null
  const approvalId = typeof payload.approvalId === 'string' ? payload.approvalId : ''
  const taskId = typeof payload.taskId === 'string' ? payload.taskId : ''
  if (!approvalId) return false
  const sender = event.sender
  const notification = new ElectronNotification({
    title,
    body,
    silent: payload.silent === true,
    ...(process.platform === 'darwin'
      ? {
          actions: [
            { type: 'button', text: 'Allow once' },
            { type: 'button', text: 'Deny' },
          ],
        }
      : {}),
  })
  activeApprovalNotifications.add(notification)
  const release = () => {
    activeApprovalNotifications.delete(notification)
  }
  notification.on('close', release)
  notification.on('failed', release)
  const resolveNotificationTarget = () => {
    if (!sender.isDestroyed()) return sender
    if (mainWindow && !mainWindow.isDestroyed()) {
      const contents = studioContents(mainWindow)
      if (!contents.isDestroyed()) return contents
    }
    return undefined
  }
  notification.on('action', (_ev, index) => {
    release()
    const target = resolveNotificationTarget()
    if (!target) return
    target.send('os:approval-action', {
      runtimeId,
      approvalId,
      taskId,
      decision: index === 0 ? 'approve' : 'deny',
    })
  })
  notification.on('click', () => {
    release()
    reuseOrCreateMainWindowForDeepLink()
    const target = resolveNotificationTarget()
    if (target) {
      target.send('os:notification-open', { runtimeId, taskId, approvalId })
    }
  })
  notification.show()
  return true
})

ipcMain.handle('runtime:recover', async (event) => {
  requireTrustedRenderer(event, rendererPath)
  return restartLocalRuntime(__dirname)
})

ipcMain.handle('runtime:log-tail', (event) => {
  requireTrustedRenderer(event, rendererPath)
  return readLocalRuntimeLogTail()
})

/** The renderer reports its resolved palette; Windows and Linux paint the caption buttons
 * natively, so they would otherwise stay dark on a light theme. The last palette is kept for
 * the next launch, before any renderer has painted. */
ipcMain.handle('window:colors', (event, value: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  const colors = parseWindowColors(value)
  if (!colors) throw new Error('Expected window colours as six-digit hex values')
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || window.isDestroyed()) return
  window.setBackgroundColor(colors.background)
  if (
    process.platform !== 'darwin' &&
    (window === mainWindow ||
      /^#(?:thread|browser-window|settings)=/.test(new URL(event.sender.getURL()).hash))
  )
    window.setTitleBarOverlay(titleBarOverlay(colors))
  writeWindowColors(app.getPath('userData'), colors)
})
function createWindow(): void {
  const userDataDir = app.getPath('userData')
  const colors =
    readWindowColors(userDataDir) ?? defaultWindowColors(nativeTheme.shouldUseDarkColors)
  const displays =
    typeof screen?.getAllDisplays === 'function'
      ? screen.getAllDisplays().map((display) => display.workArea)
      : []
  const savedBounds = clampWindowBounds(readWindowBounds(userDataDir), displays, {
    width: 1180,
    height: 760,
  })
  const window = createStudioWindow({
    x: savedBounds.x,
    y: savedBounds.y,
    width: savedBounds.width,
    height: savedBounds.height,
    minWidth: 840,
    minHeight: 560,
    title: appName,
    acceptFirstMouse: true,
    backgroundColor: colors.background,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 16, y: 15 } }
      : {
          titleBarOverlay: titleBarOverlay(colors),
          autoHideMenuBar: true,
        }),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      preload: join(__dirname, 'preload.mjs'),
    },
  })
  if (savedBounds.maximized && typeof window.maximize === 'function') {
    window.maximize()
  }
  let boundsTimer: ReturnType<typeof setTimeout> | undefined
  const persistBoundsNow = () => {
    if (boundsTimer) {
      clearTimeout(boundsTimer)
      boundsTimer = undefined
    }
    if (window.isDestroyed() || typeof window.getBounds !== 'function') return
    const maximized = typeof window.isMaximized === 'function' && window.isMaximized()
    const rect =
      maximized && typeof window.getNormalBounds === 'function'
        ? window.getNormalBounds()
        : window.getBounds()
    writeWindowBounds(userDataDir, {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      maximized,
    })
  }
  const scheduleBoundsPersist = () => {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(persistBoundsNow, 250)
    boundsTimer.unref?.()
  }
  window.on('resize', scheduleBoundsPersist)
  window.on('move', scheduleBoundsPersist)
  window.on('maximize', scheduleBoundsPersist)
  window.on('unmaximize', scheduleBoundsPersist)
  const uiContents = studioContents(window)
  uiContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.alt) return
    const modifier =
      process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta
    if (!modifier) return
    if (
      typeof uiContents.getZoomLevel !== 'function' ||
      typeof uiContents.setZoomLevel !== 'function'
    )
      return
    if (input.key === '=' || input.key === '+') {
      event.preventDefault()
      uiContents.setZoomLevel(Math.min(4, uiContents.getZoomLevel() + 0.5))
    } else if (input.key === '-' || input.key === '_') {
      event.preventDefault()
      uiContents.setZoomLevel(Math.max(-3, uiContents.getZoomLevel() - 0.5))
    } else if (input.key === '0') {
      event.preventDefault()
      uiContents.setZoomLevel(0)
    }
  })
  uiContents.on('context-menu', (_event, params) => {
    if (!params.isEditable && !params.misspelledWord) return
    const template: Electron.MenuItemConstructorOptions[] = []
    if (params.misspelledWord) {
      if (params.dictionarySuggestions.length > 0) {
        for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
          template.push({
            label: suggestion,
            click: () => uiContents.replaceMisspelling(suggestion),
          })
        }
      } else {
        template.push({ label: 'No spelling suggestions', enabled: false })
      }
      template.push(
        { type: 'separator' },
        {
          label: 'Add to dictionary',
          click: () => uiContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
        },
        { type: 'separator' },
      )
    }
    if (params.isEditable) {
      template.push(
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: params.editFlags.canSelectAll },
      )
    }
    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window })
    }
  })
  if (startupProfile && startupWindowPending) {
    startupWindowPending = false
    studioContents(window).once('did-finish-load', () => startupProfile('window loaded'))
  }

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
  mainWindow = window
  window.on('close', (event) => {
    persistBoundsNow()
    tray.close(
      event,
      window,
      shuttingDown || quitting || preparingUpdate || studioContents(window).isDestroyed(),
    )
  })
  window.once('closed', () => {
    if (boundsTimer) {
      clearTimeout(boundsTimer)
      boundsTimer = undefined
    }
    if (mainWindow === window) {
      shortcuts.dispose()
      mainWindow = undefined
    }
  })
  registerQuitShortcut(studioContents(window))
  registerWindowUnload(window)
  studioContents(window).on('will-navigate', guardNavigation)
  studioContents(window).on('will-redirect', guardNavigation)
  // A crashed or hung renderer must not leave a blank or frozen window. Reload once per
  // minute automatically; after that, let the person choose rather than loop.
  let reloadedAt = 0
  studioContents(window).on('render-process-gone', (_event, details) => {
    if (window.isDestroyed() || details.reason === 'clean-exit') return
    console.error(`Renderer process gone (${details.reason}, exit code ${details.exitCode})`)
    if (Date.now() - reloadedAt > 60_000) {
      reloadedAt = Date.now()
      studioContents(window).reload()
      return
    }
    void dialog
      .showMessageBox(window, {
        type: 'error',
        title: appName,
        message: 'The Dovo Studio window stopped unexpectedly.',
        detail: `Reason: ${details.reason}. Your tasks keep running on the runtime; reopening the window restores them.`,
        buttons: ['Reload', 'Quit'],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        if (window.isDestroyed()) return
        if (response === 0) studioContents(window).reload()
        else app.quit()
      })
  })
  studioContents(window).on('unresponsive', () => {
    if (window.isDestroyed()) return
    void dialog
      .showMessageBox(window, {
        type: 'warning',
        title: appName,
        message: 'The Dovo Studio window is not responding.',
        detail:
          'Wait for it to recover, or reload the window. Your tasks keep running on the runtime.',
        buttons: ['Wait', 'Reload'],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        if (!window.isDestroyed() && response === 1)
          studioContents(window).forcefullyCrashRenderer()
      })
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindowReady = studioContents(window).loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindowReady = studioContents(window).loadFile(join(__dirname, '../dist/index.html'))
  }
  void mainWindowReady.catch((error: unknown) =>
    console.error('Could not load the main window.', error),
  )
}

app.on('second-instance', (_event, args) => {
  queueExternalLinks(args.slice(1))
  reuseOrCreateMainWindowForDeepLink()
  deliverExternalLinks()
})

ipcMain.handle('links:ready', (event, ready: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (typeof ready !== 'boolean') throw new Error('Expected link receiver readiness')
  setLinkReceiver(event.sender, ready)
  if (ready && (mainWindow ? studioContents(mainWindow) : undefined) === event.sender)
    deliverExternalLinks()
})
ipcMain.handle('links:browser', async (event, url: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || typeof url !== 'string') throw new Error('Expected a link URL and window')
  await openBrowserLink(window, url)
})
ipcMain.handle('links:external', async (event, url: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (typeof url !== 'string') throw new Error('Expected a link URL')
  await openExternalLink(url)
})

let activateSelectedRuntime = false
let switchingRuntime = false
ipcMain.handle('runtime:connection', async (event) => {
  requireTrustedRenderer(event, rendererPath)
  if (switchingRuntime) throw new Error('A runtime switch is already in progress')
  const connection = await startLocalRuntime(__dirname)
  if (!activateSelectedRuntime) return connection
  activateSelectedRuntime = false
  return { ...connection, activate: true }
})
ipcMain.handle('runtime:windows-connection', async (event) => {
  requireTrustedRenderer(event, rendererPath)
  if (process.platform !== 'win32')
    throw new Error('Windows runtime selection is only available on Windows')
  if (switchingRuntime) throw new Error('A runtime switch is already in progress')
  try {
    const connection = await startLocalRuntime(__dirname)
    await checkRuntimeConnection(connection)
    return connection
  } catch (cause) {
    throw windowsRuntimeFailure('Could not connect to the selected runtime', cause)
  }
})

ipcMain.handle('runtime:windows-read', (event) => {
  requireTrustedRenderer(event, rendererPath)
  if (process.platform !== 'win32')
    throw new Error('Windows runtime selection is only available on Windows')
  return windowsRuntimeStatus()
})
ipcMain.handle('runtime:windows-security', (event) => {
  requireTrustedRenderer(event, rendererPath)
  return readWindowsSecurity()
})
function windowsRuntimeFailure(stage: string, cause: unknown) {
  console.error(stage, cause)
  const message =
    cause instanceof AggregateError
      ? `${cause.message}: ${cause.errors.map(windowsRuntimeErrorMessage).join('; ')}`
      : windowsRuntimeErrorMessage(cause)
  const detail =
    cause instanceof AggregateError
      ? message
      : /fetch failed|ECONNREFUSED/.test(message)
        ? 'The local runtime is not accepting the connection. Retry; if it still fails, restart Dovo Studio and inspect the runtime log.'
        : cause instanceof Error && cause.name === 'TimeoutError'
          ? 'The local runtime did not respond within 10 seconds. Retry or restart Dovo Studio.'
          : message
  const restored =
    message.includes('The previous execution environment was restored.') &&
    !detail.includes('The previous execution environment was restored.')
      ? ' The previous execution environment was restored.'
      : ''
  return new Error(`${stage}. ${detail}${restored}`, { cause })
}
ipcMain.handle('runtime:windows-save', async (event, value: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (process.platform !== 'win32')
    throw new Error('Windows runtime selection is only available on Windows')
  if (switchingRuntime) throw new Error('A runtime switch is already in progress')
  const choice = decode(windowsRuntimeChoiceSchema, value)
  switchingRuntime = true
  let stage = 'Could not prepare the selected execution environment'
  try {
    if (choice.mode === 'wsl') await prepareWslRuntime(choice.distribution)
    const previous = readWindowsRuntimeChoice()
    // Accepting the existing native environment is setup, not a runtime restart.
    if (choice.mode === 'native' && previous?.mode !== 'wsl') {
      stage = 'Could not connect to the Native Windows runtime'
      const connection = await startLocalRuntime(__dirname)
      await checkRuntimeConnection(connection)
      stage = 'Could not save the runtime selection'
      writeWindowsRuntimeChoice(choice)
      activateSelectedRuntime = true
      return connection
    }
    stage = 'Could not stop the current runtime for switching'
    await pauseLocalRuntime()
    stage =
      choice.mode === 'wsl'
        ? `Could not connect to WSL (${choice.distribution})`
        : 'Could not connect to the Native Windows runtime'
    try {
      writeWindowsRuntimeChoice(choice)
      const connection = await startLocalRuntime(__dirname)
      await checkRuntimeConnection(connection)
      activateSelectedRuntime = true
      return connection
    } catch (cause) {
      try {
        await pauseLocalRuntime()
        writeWindowsRuntimeChoice(previous)
        const recovered = await startLocalRuntime(__dirname)
        await checkRuntimeConnection(recovered)
      } catch (recovery) {
        throw new AggregateError([cause, recovery], 'Runtime switch and recovery failed')
      }
      throw new Error(
        `${windowsRuntimeErrorMessage(cause)} The previous execution environment was restored.`,
        { cause },
      )
    }
  } catch (cause) {
    throw windowsRuntimeFailure(stage, cause)
  } finally {
    switchingRuntime = false
  }
})

ipcMain.handle('runtime:network', (event, address: unknown, enabled?: unknown, port?: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (
    typeof address !== 'string' ||
    (enabled !== undefined && typeof enabled !== 'boolean') ||
    (port !== undefined && (typeof port !== 'number' || enabled === undefined))
  )
    throw new Error('Invalid runtime network settings')
  return enabled === undefined
    ? localRuntimeNetwork(__dirname, address)
    : setLocalRuntimeNetwork(__dirname, address, enabled, port)
})

ipcMain.handle('repositories:pick-directory', (event, runtimeAddress: unknown) =>
  runDesktop(
    Effect.tryPromise({
      try: async () => {
        const window = BrowserWindow.fromWebContents(event.sender)
        if (!window || event.senderFrame !== event.sender.mainFrame)
          throw new Error('Folder picker is only available from the desktop window')
        requireTrustedRenderer(event, rendererPath)
        const local = await startLocalRuntime(__dirname)
        if (runtimeAddress !== local.address)
          throw new Error(
            'The system dialog selects folders on this computer. Use Browse in Add project to select a folder on the connected runtime.',
          )
        if (process.platform === 'win32' && readWindowsRuntimeChoice()?.mode === 'wsl')
          throw new Error(
            'Use Browse to select a Linux folder inside the selected WSL distribution.',
          )
        const result = await dialog.showOpenDialog(window, {
          title: 'Select repository or clone parent folder',
          buttonLabel: 'Select folder',
          properties: ['openDirectory', 'createDirectory'],
        })
        return result.canceled ? null : (result.filePaths[0] ?? null)
      },
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
  ),
)

ipcMain.handle('runtime:list-extensions', (event) => {
  requireTrustedRenderer(event, rendererPath)
  return runDesktop(listExtensions)
})

ipcMain.handle('runtime:activate', async (event, id: unknown) => {
  requireTrustedRenderer(event, rendererPath)
  if (typeof id !== 'string' || id.length > 200) throw new Error('Invalid extension identifier')
  return runDesktop(activateExtension(id))
})

const startup = Effect.gen(function* () {
  yield* Effect.try({
    try: () => ManagedPolicy.load().requireClient('desktop'),
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })
  // Overlap local runtime discovery/launch with Electron Chromium initialization.
  // Keep errors captured so a pre-ready failure never produces an unhandled rejection.
  const runtimeBoot: Promise<{ ok: true } | { ok: false; error: Error }> = startLocalRuntime(
    __dirname,
  ).then(
    () => ({ ok: true as const }),
    (cause: unknown) => ({
      ok: false as const,
      error: cause instanceof Error ? cause : new Error(String(cause)),
    }),
  )
  yield* Effect.tryPromise({
    try: () => app.whenReady(),
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })
  startupProfile?.('Electron ready')
  void configurePlatformPasskeys(app)
  // Show the window immediately; the renderer renders its loading state and awaits
  // runtime:connection itself. Booting the runtime in the background removes the runtime
  // cold-start latency from time-to-first-pixel.
  yield* Effect.sync(() => {
    if (!app.isPackaged && process.platform === 'darwin')
      app.dock?.setIcon(join(__dirname, '../build/icon.png'))
    ipcMain.on('app:info', (event) => {
      try {
        requireTrustedRenderer(event, rendererPath)
        event.returnValue = {
          version: app.getVersion(),
          channel: !app.isPackaged ? 'dev' : nightly ? 'nightly' : 'stable',
          viewer: {
            platform: process.platform,
            // An x64 Electron build can run on Apple Silicon through Rosetta.
            architecture: app.runningUnderARM64Translation ? 'arm64' : process.arch,
            processArchitecture: process.arch,
          },
        } satisfies NonNullable<import('@dovo/studio-core').StudioHostApi['appInfo']>
      } catch (error) {
        console.error('Rejected untrusted app:info request:', error)
        event.returnValue = undefined
      }
    })
    const updates = registerUpdates(__dirname, async (beforeStop) => {
      preparingUpdate = true
      const reopen = () => {
        if (!mainWindow || mainWindow.isDestroyed()) createWindow()
      }
      try {
        await browserWindows.returnAll()
        browserWindows.setQuitting(true)
        if (!(await closeStudioWindows()))
          throw new Error('Update cancelled. Save your edits before updating.')
        await beforeStop()
        const restore = await prepareLocalRuntimeUpdate(__dirname)
        quitting = true
        browserWindows.setQuitting(true)
        // macOS quitAndInstall closes panels before app.before-quit is emitted.
        taskLauncher.setQuitting(true)
        inputPreview.setQuitting(true)
        return async () => {
          quitting = false
          browserWindows.setQuitting(false)
          taskLauncher.setQuitting(false)
          inputPreview.setQuitting(false)
          try {
            await restore()
          } finally {
            reopen()
          }
        }
      } catch (error) {
        browserWindows.setQuitting(false)
        reopen()
        throw error
      } finally {
        preparingUpdate = false
      }
    })
    void registerRemoteUpdates(dataDirectory, updates, dataRoot)
      .then((close) => {
        if (close)
          app.once('will-quit', () => {
            void close().catch(console.error)
          })
      })
      .catch((error: unknown) => console.error('Could not enable remote desktop updates:', error))
    ipcMain.handle('updates:state', (event) => {
      requireTrustedRenderer(event, rendererPath)
      return updates.state()
    })
    ipcMain.handle('updates:check', async (event) => {
      requireTrustedRenderer(event, rendererPath)
      await updates.check()
    })
    ipcMain.handle('updates:channel', async (event, channel: unknown) => {
      requireTrustedRenderer(event, rendererPath)
      await updates.setChannel(channel)
    })
    ipcMain.handle('updates:cancelIdle', (event) => {
      requireTrustedRenderer(event, rendererPath)
      updates.cancelIdle()
    })
    ipcMain.handle('updates:dismissNotes', (event) => {
      requireTrustedRenderer(event, rendererPath)
      updates.dismissNotes()
    })
    ipcMain.handle('updates:install', async (event) => {
      requireTrustedRenderer(event, rendererPath)
      await updates.install()
    })
    createWindow()
    startupProfile?.('window created')
    const checkUpdates = () =>
      void updates
        .refresh()
        .catch((error: unknown) => console.error('Could not check for desktop updates:', error))
    setTimeout(checkUpdates, 5000).unref()
    setInterval(checkUpdates, 60 * 60 * 1000).unref()
  })
  const runtimeResult = yield* Effect.promise(() => runtimeBoot)
  if (!runtimeResult.ok) {
    // Keep the window and updater available; the workspace displays connection errors.
    console.error('Local runtime needs attention:', runtimeResult.error.message)
  }
  startupProfile?.('local runtime attempt finished')
  yield* activateOnStartup

  const browserAuth = createBrowserAuthCoordinator({
    openPrompt: openBrowserAuthPrompt,
    findParentWindow: (contents) => resolveAuthPromptParent(contents as never),
  })
  browserAuthRef = browserAuth
  app.on('login', (event, webContents, details, authInfo, callback) => {
    browserAuth.handleLogin(event, webContents, details, authInfo, callback)
  })

  app.on('activate', () => {
    if (mainWindow && !mainWindow.isDestroyed()) reuseOrCreateMainWindowForDeepLink()
    else if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

if (!ownsInstance) app.quit()
else
  void runDesktop(startup).catch((error: unknown) => {
    console.error('Desktop startup failed:', error)
    app.quit()
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !preparingUpdate) app.quit()
})

let browserAuthRef: ReturnType<typeof createBrowserAuthCoordinator> | undefined
let quitting = false
const confirmQuit = quitGuard(
  ownedRuntimeWork,
  async (work) =>
    (
      await dialog.showMessageBox({
        type: 'question',
        message: 'Quitting may interrupt work on this computer.',
        detail:
          work.join('\n') + '\n\nChoose Quit after work to wait. Quit again to change this choice.',
        buttons: ['Keep open', 'Quit after work', 'Stop and quit'],
        defaultId: 0,
        cancelId: 0,
      })
    ).response,
  () => app.quit(),
)
let shuttingDown = false
let preparingUpdate = false
app.on('before-quit', (event) => {
  if (quitting) return
  event.preventDefault()
  if (shuttingDown) return
  shuttingDown = true
  void (async () => {
    try {
      if (!(await confirmQuit())) {
        shuttingDown = false
        if (!mainWindow || mainWindow.isDestroyed()) createWindow()
        return
      }
      // Return and persist detached workspaces before any window/runtime is torn down.
      await browserWindows.returnAll()
      browserWindows.setQuitting(true)
      if (!(await closeStudioWindows())) {
        browserWindows.setQuitting(false)
        shuttingDown = false
        return
      }
    } catch (error) {
      browserWindows.setQuitting(false)
      shuttingDown = false
      await dialog.showMessageBox({
        type: 'error',
        message: 'Dovo could not save the detached browser tabs before quitting.',
        detail: error instanceof Error ? error.message : String(error),
      })
      return
    }
    taskLauncher.setQuitting(true)
    inputPreview.setQuitting(true)
    browserAuthRef?.dispose()
    await Promise.all([
      stopLocalRuntime(),
      runDesktop(disposeRuntime),
      cuaHost.dispose(),
      browserBridge.dispose(),
    ]).catch((error) => console.error('Desktop shutdown failed', error))
    quitting = true
    browserWindows.setQuitting(true)
    app.quit()
  })()
})
