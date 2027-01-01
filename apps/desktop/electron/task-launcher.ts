import { registerEditMenu } from './edit-menu.js'
import { join } from 'node:path'
import { LauncherLayouts } from './launcher-layouts.js'
import type { registerThreadWindows } from './thread-window.js'
import type { registerSettingsWindow } from './settings-window.js'
import { captureWindow, manageWindow } from './launcher-windows.js'
import { readSelection, replaceSelection, screenImage } from './launcher-input.js'
import { DesktopPalette } from './desktop-palette.js'
import { pasteToActiveApplication } from './palette-apps.js'
import { Schema } from 'effect'
import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen } from 'electron'
import {
  decode,
  LAUNCHER_WINDOW_PRESETS,
  launcherBlurPolicySchema,
  launcherWindowPresetBounds,
  launcherWindowPresetSchema,
  maxValue,
  minValue,
  paletteRequestSchema,
  mutableArray,
  strictStruct,
  type LauncherBlurPolicy,
  type LauncherTarget,
  type LauncherContext,
  type LauncherWindowPreset,
  type PasteDeliveryResult,
  runtimeRegistrySchema,
  settingsWindowTargetSchema,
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
/** Guards Electron BrowserWindow queries so destroyed popups are never inspected. */
export function isActiveLauncherPopup(
  popup:
    | {
        isDestroyed(): boolean
        isVisible(): boolean
        isFocused?: () => boolean
      }
    | undefined,
): boolean {
  return Boolean(
    popup &&
    !popup.isDestroyed() &&
    popup.isVisible() &&
    (typeof popup.isFocused === 'function' ? popup.isFocused() : true),
  )
}

export function registerTaskLauncher(
  rendererPath: string,
  preload: string,
  windows?: ReturnType<typeof registerThreadWindows>,
  settingsWindow?: ReturnType<typeof registerSettingsWindow>,
) {
  let shortcut = ''
  let popup: BrowserWindow | undefined
  let ready = false
  let pending = false
  let quitting = false
  let registry: RuntimeRegistry = { version: 1, activeId: null, profiles: [] }
  const authorizeMain = (event: Electron.IpcMainInvokeEvent) => {
    requireTrustedRenderer(event, rendererPath)
    if (new URL(event.sender.getURL()).hash)
      throw new Error('Only the main window can configure the task launcher')
  }
  const authorizeMainOrSettings = (event: Electron.IpcMainInvokeEvent) => {
    requireTrustedRenderer(event, rendererPath)
    const { hash } = new URL(event.sender.getURL())
    if (hash && !hash.startsWith('#settings='))
      throw new Error('Only the main window or settings window can configure the task launcher')
  }
  const authorizePopup = (event: Electron.IpcMainInvokeEvent) => {
    requireTrustedRenderer(event, rendererPath)
    if (event.sender !== popup?.webContents)
      throw new Error('Only the task launcher can access this request')
  }
  let owner: Electron.WebContents | undefined
  let windowId: Promise<string | undefined> = Promise.resolve(undefined)
  let previousDovoWindow: BrowserWindow | undefined
  let selection: { id: string; text: string } | undefined
  let context: Promise<LauncherContext | undefined> | undefined
  let ticket = 0
  let target: LauncherTarget = { prompt: '' }
  let activePreset: LauncherWindowPreset = 'search'
  let blurPolicy: LauncherBlurPolicy = 'keep'
  const CAPTURE_OPEN_DEADLINE_MS = 500
  const IDLE_DESTROY_DELAY_MS = 5 * 60_000
  let idleDestroyTimer: ReturnType<typeof setTimeout> | undefined
  const clearIdleDestroy = () => {
    if (idleDestroyTimer !== undefined) {
      clearTimeout(idleDestroyTimer)
      idleDestroyTimer = undefined
    }
  }
  const scheduleIdleDestroy = () => {
    clearIdleDestroy()
    if (!popup || popup.isDestroyed() || popup.isVisible()) return
    idleDestroyTimer = setTimeout(() => {
      idleDestroyTimer = undefined
      if (popup && !popup.isDestroyed() && !popup.isVisible()) {
        popup.destroy()
        popup = undefined
        ready = false
        pending = false
      }
    }, IDLE_DESTROY_DELAY_MS)
    idleDestroyTimer.unref?.()
  }
  const hidePopup = () => {
    if (!popup || popup.isDestroyed?.()) return
    popup.hide()
    scheduleIdleDestroy()
  }
  const deactivateApp = () => {
    if (process.platform === 'darwin' && typeof app.hide === 'function') app.hide()
  }
  const presetForTarget = (next: LauncherTarget): LauncherWindowPreset => {
    if (next === 'dictation') return 'dictation-compact'
    if (next === 'history' || next === 'ai' || (typeof next === 'object' && 'ai' in next))
      return 'split'
    if (typeof next === 'object' && 'prompt' in next) return 'task'
    return 'search'
  }
  const defaultBlurPolicyFor = (next: LauncherTarget): LauncherBlurPolicy => {
    if (next === 'search' || next === 'history') return 'dismiss'
    return 'keep'
  }
  const selectDisplayWorkArea = () => {
    if (
      previousDovoWindow &&
      !previousDovoWindow.isDestroyed() &&
      typeof previousDovoWindow.getBounds === 'function' &&
      typeof screen.getDisplayMatching === 'function'
    ) {
      return screen.getDisplayMatching(previousDovoWindow.getBounds()).workArea
    }
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  }
  const applyWindowPreset = (preset: LauncherWindowPreset, anchorToCurrent: boolean) => {
    if (!popup || popup.isDestroyed()) return
    activePreset = preset
    const area = selectDisplayWorkArea()
    const currentBounds =
      anchorToCurrent && typeof popup.getBounds === 'function' ? popup.getBounds() : undefined
    const nextBounds = launcherWindowPresetBounds(preset, area, currentBounds)
    const spec = LAUNCHER_WINDOW_PRESETS[preset]
    if (typeof popup.setMinimumSize === 'function') {
      popup.setMinimumSize(
        Math.min(spec.minWidth, area.width),
        Math.min(spec.minHeight, area.height),
      )
    }
    if (typeof popup.setBounds === 'function') {
      popup.setBounds(nextBounds)
    } else {
      popup.setPosition(nextBounds.x, nextBounds.y)
    }
  }
  const open = (next: LauncherTarget = { prompt: '' }) => {
    clearIdleDestroy()
    const isPaletteTarget = typeof target !== 'object' || !('prompt' in target)
    if (
      next === 'dictation' &&
      popup &&
      !popup.isDestroyed() &&
      popup.isVisible() &&
      ready &&
      isPaletteTarget &&
      (target === 'dictation' || (typeof popup.isFocused === 'function' ? popup.isFocused() : true))
    ) {
      popup.focus()
      popup.webContents.send('task-launcher:dictation-toggle')
      return
    }
    const wasActivePopup = isActiveLauncherPopup(popup)
    const current = ++ticket
    context = undefined
    palette.setSource('')
    selection = undefined
    const wantsSelection =
      typeof next === 'object' && 'selection' in next && Boolean(next.selection)
    // Capture the active external window for direct dictation too so auto-paste can verify its destination.
    const capture = !wasActivePopup && (typeof next === 'string' || wantsSelection)
    if (!wasActivePopup) {
      const focused =
        typeof BrowserWindow.getFocusedWindow === 'function'
          ? BrowserWindow.getFocusedWindow()
          : null
      previousDovoWindow =
        focused && focused !== popup && !focused.isDestroyed() ? focused : undefined
      windowId = capture ? captureWindow().catch(() => undefined) : Promise.resolve(undefined)
    }
    target = next
    blurPolicy = defaultBlurPolicyFor(next)
    const initialPreset = presetForTarget(next)
    const initialSpec = LAUNCHER_WINDOW_PRESETS[initialPreset]
    if (!popup || popup.isDestroyed()) {
      ready = false
      popup = new BrowserWindow({
        width: initialSpec.width,
        height: initialSpec.height,
        minWidth: initialSpec.minWidth,
        minHeight: initialSpec.minHeight,
        title: 'Dovo · Quick task',
        frame: false,
        show: false,
        alwaysOnTop: true,
        ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
        backgroundColor: popupBackground(),
        autoHideMenuBar: true,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload },
      })
      registerEditMenu(popup)
      popup.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      const guardNavigation = (event: Electron.Event, url: string) => {
        if (!trustedRendererUrl(url, rendererPath, process.env.VITE_DEV_SERVER_URL))
          event.preventDefault()
      }
      popup.webContents.on('will-navigate', guardNavigation)
      popup.webContents.on('will-redirect', guardNavigation)
      popup.webContents.on('render-process-gone', (_event, details) => {
        if (details.reason === 'clean-exit') return
        console.error(
          `Task launcher renderer gone (${details.reason}, exit code ${details.exitCode})`,
        )
        clearIdleDestroy()
        const dead = popup
        popup = undefined
        ready = false
        pending = false
        if (dead && !dead.isDestroyed?.()) dead.destroy()
      })
      popup.on('hide', () => {
        if (owner && !owner.isDestroyed())
          owner.send('task-launcher:query', { mode: 'hide', text: '', key: '' })
        selection = undefined
        context = undefined
        palette.setSource('')
        scheduleIdleDestroy()
      })
      popup.on('blur', () => {
        if (
          !quitting &&
          blurPolicy === 'dismiss' &&
          popup &&
          !popup.isDestroyed?.() &&
          popup.isVisible()
        ) {
          hidePopup()
        }
      })
      popup.on('close', (event) => {
        if (quitting) return
        event.preventDefault()
        hidePopup()
      })
      popup.on('closed', () => {
        clearIdleDestroy()
        popup = undefined
        ready = false
        pending = false
      })
      if (process.env.VITE_DEV_SERVER_URL) {
        const url = new URL(process.env.VITE_DEV_SERVER_URL)
        url.hash = 'task-launcher'
        void popup.loadURL(url.href)
      } else void popup.loadFile(rendererPath, { hash: 'task-launcher' })
    }
    applyWindowPreset(initialPreset, wasActivePopup)
    const display = () => {
      if (current !== ticket || !popup || popup.isDestroyed?.()) return
      clearIdleDestroy()
      popup.show()
      popup.focus()
      if (ready) popup.webContents.send('task-launcher:open')
      else pending = true
    }
    if (capture) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const bounded = Promise.race([
        windowId,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), CAPTURE_OPEN_DEADLINE_MS)
          timer.unref?.()
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer)
      })
      void bounded.then(display)
    } else display()
  }
  const palette = new DesktopPalette(open, () => registry)
  if (typeof app.isReady === 'function' && app.isReady()) palette.start()
  else app.on('ready', () => palette.start())
  ipcMain.handle('task-launcher:target', (event) => {
    authorizePopup(event)
    return target
  })
  ipcMain.handle('task-launcher:targets', (event, value: unknown) => {
    authorizeMain(event)
    palette.setTargets(
      decode(
        mutableArray(
          strictStruct({
            id: Schema.String,
            runtimeId: Schema.String,
            autoSync: Schema.optional(Schema.Boolean),
          }),
        ),
        value,
      ),
    )
  })
  ipcMain.handle('task-launcher:show-palette', (event, value: unknown) => {
    authorizeMainOrSettings(event)
    open(decode(Schema.Literals(['history', 'search', 'settings', 'ai', 'dictation']), value))
  })
  ipcMain.handle('task-launcher:open-settings', async (event, rawTarget: unknown) => {
    authorizePopup(event)
    const target = rawTarget === undefined ? {} : decode(settingsWindowTargetSchema, rawTarget)
    hidePopup()
    if (settingsWindow) {
      await settingsWindow.open(target)
      return
    }
    open('settings')
  })
  ipcMain.handle('task-launcher:settings', async (event, value: unknown) => {
    authorizeMainOrSettings(event)
    const input = decode(paletteRequestSchema, value)
    if (
      input.action !== 'read' &&
      input.action !== 'save' &&
      input.action !== 'clear' &&
      input.action !== 'sync'
    ) {
      throw new Error('Only launcher settings actions are allowed from the settings window')
    }
    const result = await palette.request(input)
    return { ...result, history: [], predictions: [] }
  })
  ipcMain.handle('task-launcher:resize-mode', (event, rawPreset: unknown) => {
    authorizePopup(event)
    const preset = decode(launcherWindowPresetSchema, rawPreset)
    if (preset === activePreset) return
    applyWindowPreset(preset, true)
  })
  ipcMain.handle('task-launcher:blur-policy', (event, rawPolicy: unknown) => {
    authorizePopup(event)
    blurPolicy = decode(launcherBlurPolicySchema, rawPolicy)
  })
  ipcMain.handle('task-launcher:palette', async (event, value: unknown) => {
    authorizePopup(event)
    const input = decode(paletteRequestSchema, value)
    const current = ticket
    const result = await palette.request(input)
    let pasteResult: PasteDeliveryResult | undefined
    if (
      current === ticket &&
      (input.action === 'copy' ||
        input.action === 'paste' ||
        input.action === 'search' ||
        input.action === 'run')
    ) {
      const targetDovo = previousDovoWindow
      const targetWindow = input.action === 'paste' ? await windowId : undefined
      if (current === ticket) {
        hidePopup()
        if (input.action === 'paste') {
          pasteResult = await pasteToActiveApplication({
            windowId: targetWindow,
            dovoWindow: targetDovo,
            popupWebContents: popup?.webContents,
            deactivateApp,
          })
        }
      }
    }
    return pasteResult ? { ...result, pasteResult } : result
  })
  ipcMain.handle('task-launcher:sync', (event, value: unknown) => {
    authorizeMain(event)
    registry = decode(runtimeRegistrySchema, value)
    owner = event.sender
  })
  ipcMain.handle('task-launcher:browse', (event, value: unknown) => {
    authorizePopup(event)
    const query = decode(
      strictStruct({
        mode: Schema.Literals(['search', 'agents', 'hide', 'messages', 'related']),
        text: Schema.String,
        key: Schema.String,
      }),
      value,
    )
    if (owner && !owner.isDestroyed()) owner.send('task-launcher:query', query)
  })
  ipcMain.handle('task-launcher:publish', (event, key: unknown, items: unknown) => {
    authorizeMain(event)
    if (event.sender !== owner || !popup?.isVisible()) return
    const entries = decode(
      mutableArray(
        strictStruct({
          id: Schema.String,
          title: Schema.String,
          detail: Schema.String,
          category: Schema.String,
          priority: Schema.optional(Schema.Number),
          reason: Schema.optional(Schema.String),
          runtimeId: Schema.optional(Schema.String),
          taskId: Schema.optional(Schema.String),
          runId: Schema.optional(Schema.String),
          status: Schema.optional(Schema.String),
          tone: Schema.optional(
            Schema.Literals(['neutral', 'active', 'attention', 'success', 'danger']),
          ),
          projectName: Schema.optional(Schema.String),
          branch: Schema.optional(Schema.String),
          computerName: Schema.optional(Schema.String),
          agentName: Schema.optional(Schema.String),
          updatedAt: Schema.optional(Schema.String),
          changedFiles: Schema.optional(Schema.Number),
          offline: Schema.optional(Schema.Boolean),
          queueCount: Schema.optional(Schema.Number),
          queuePaused: Schema.optional(Schema.Boolean),
          canStop: Schema.optional(Schema.Boolean),
          approvalId: Schema.optional(Schema.String),
          approvalTitle: Schema.optional(Schema.String),
          approvalCanApprove: Schema.optional(Schema.Boolean),
          pendingQuestions: Schema.optional(Schema.Number),
        }),
      ),
      items,
    )
    if (!popup || popup.isDestroyed?.() || popup.webContents.isDestroyed?.()) return
    popup.webContents.send('task-launcher:entries', { key: decode(Schema.String, key), entries })
  })
  ipcMain.handle('task-launcher:run', (event, value: unknown) => {
    authorizePopup(event)
    const id = decode(Schema.String, value)
    if (!owner || owner.isDestroyed()) throw new Error('Reopen Studio first.')
    owner.send('task-launcher:run', id)
    const main = BrowserWindow.fromWebContents(owner)
    hidePopup()
    if (main?.isMinimized()) main.restore()
    main?.show()
    main?.focus()
  })
  ipcMain.handle('task-launcher:window', async (event, value: unknown) => {
    authorizePopup(event)
    const action = decode(
      Schema.Literals(['left', 'right', 'maximize', 'restore', 'next-display']),
      value,
    )
    const current = ticket
    const id = await windowId
    if (current !== ticket) return
    if (!id) throw new Error('Choose a window first. This desktop may not support window controls.')
    await manageWindow(id, action)
    if (current === ticket) hidePopup()
  })
  let layouts: LauncherLayouts | undefined
  ipcMain.handle('task-launcher:layouts', (event, input: unknown) => {
    authorizePopup(event)
    if (!windows || !popup?.isVisible()) throw new Error('Open the desktop launcher.')
    layouts ??= new LauncherLayouts(windows, () => registry)
    return layouts.request(input)
  })
  const nativeTools = async (event: Electron.IpcMainInvokeEvent) => {
    authorizePopup(event)
    const current = ticket
    const tools = await import('./launcher-files.js')
    if (current !== ticket || !popup?.isVisible()) throw new Error('Reopen the launcher.')
    return tools
  }
  ipcMain.handle('task-launcher:files', async (event, query: unknown) => {
    const tools = await nativeTools(event)
    return tools.searchFiles(decode(Schema.String, query))
  })
  ipcMain.handle('task-launcher:file', async (event, raw: unknown) => {
    const tools = await nativeTools(event)
    const { id, action } = decode(
      strictStruct({
        id: Schema.String,
        action: Schema.Literals(['preview', 'open', 'reveal', 'copy']),
      }),
      raw,
    )
    return tools.fileAction(id, action)
  })
  ipcMain.handle('task-launcher:system', async (event, raw: unknown) => {
    const tools = await nativeTools(event)
    return tools.systemAction(
      decode(Schema.Literals(['volume-up', 'volume-down', 'mute', 'display-settings']), raw),
    )
  })
  ipcMain.handle('task-launcher:clips', (event, input: unknown) => {
    authorizePopup(event)
    if (!popup?.isVisible()) throw new Error('Open the launcher first.')
    return palette.savedClips(input)
  })
  ipcMain.handle('task-launcher:currency', async (event, value: unknown) => {
    authorizePopup(event)
    const { from, to } = decode(strictStruct({ from: Schema.String, to: Schema.String }), value)
    if (!popup?.isVisible()) throw new Error('Open the launcher first.')
    const { configureCurrencyRateCacheFile, convertCurrency } = await import('./launcher-rates.js')
    configureCurrencyRateCacheFile(join(app.getPath('userData'), 'launcher-rates-cache.json'))
    return convertCurrency(from, to)
  })
  ipcMain.handle('task-launcher:context', async (event) => {
    authorizePopup(event)
    if (!palette.contextEnabled || !popup?.isVisible()) return
    const current = ticket
    const id = await windowId
    if (!id || ticket !== current || !palette.contextEnabled || !popup?.isVisible()) return
    context ??= import('./launcher-context.js')
      .then(({ readApplicationContext }) => readApplicationContext(id))
      .catch(() => undefined)
    const result = await context
    if (current !== ticket || !palette.contextEnabled || !popup?.isVisible()) return
    palette.setSource(result?.app ?? '')
    return result
  })
  ipcMain.handle('task-launcher:selection', async (event) => {
    authorizePopup(event)
    const current = ticket
    const id = await windowId
    if (!id) throw new Error('Copy the text and use Attach clipboard on this desktop.')
    const text = await readSelection(id)
    if (!text.trim() || text.length > 16000)
      throw new Error('Select up to 16,000 characters or attach copied text.')
    if (current !== ticket || !popup?.isVisible()) throw new Error('The active window changed.')
    selection = { id, text }
    return text
  })
  ipcMain.handle('task-launcher:replace', async (event, value: unknown) => {
    authorizePopup(event)
    const { expected, text } = decode(
      strictStruct({ expected: Schema.String, text: Schema.String }),
      value,
    )
    if (!selection || expected !== selection.text || !text || text.length > 16000)
      throw new Error('Select the original text again.')
    const current = ticket
    const captured = selection
    selection = undefined
    await replaceSelection(captured.id, expected, text)
    if (current === ticket) hidePopup()
  })
  ipcMain.handle('task-launcher:paste-text', async (event, value: unknown) => {
    authorizePopup(event)
    const text = decode(maxValue(minValue(Schema.String, 1), 100_000), value)
    const current = ticket
    await palette.writeClipboard(text)
    const targetDovo = previousDovoWindow
    const targetWindow = await windowId
    if (current === ticket) {
      hidePopup()
      const delivered = await pasteToActiveApplication({
        windowId: targetWindow,
        dovoWindow: targetDovo,
        popupWebContents: popup?.webContents,
        deactivateApp,
      })
      if (
        delivered?.status === 'copied-only' &&
        current === ticket &&
        popup &&
        !popup.isDestroyed()
      ) {
        clearIdleDestroy()
        popup.show()
      }
      return (
        delivered ??
        ({ status: 'pasted', reason: 'verified-external' } satisfies PasteDeliveryResult)
      )
    }
    return { status: 'copied-only', reason: 'target-missing' } satisfies PasteDeliveryResult
  })
  ipcMain.handle('task-launcher:capture', async (event, value: unknown) => {
    authorizePopup(event)
    const source = decode(Schema.Literals(['screen', 'clipboard']), value)
    if (!popup?.isVisible()) throw new Error('Open the launcher first.')
    return screenImage(popup, source)
  })
  ipcMain.handle('task-launcher:current', (event) => {
    authorizePopup(event)
    return registry
  })
  ipcMain.handle('task-launcher:dismiss', (event) => {
    authorizePopup(event)
    ticket++
    hidePopup()
  })
  ipcMain.handle('task-launcher:open', (event) => {
    authorizeMain(event)
    open()
  })
  ipcMain.handle('task-launcher:configure', (event, value: unknown) => {
    authorizeMainOrSettings(event)
    if (!taskLauncherShortcuts.some((option) => option === value))
      throw new Error('Invalid shortcut')
    if (value === shortcut) return { registered: !!shortcut, error: null }
    const previous = shortcut
    if (!value) {
      if (previous) globalShortcut.unregister(previous)
      shortcut = ''
      return { registered: false, error: null }
    }
    if (typeof value !== 'string' || !globalShortcut.register(value, () => open())) {
      return {
        registered: !!previous,
        error: previous
          ? `This shortcut is unavailable. Your previous shortcut (${previous}) remains active.`
          : 'This shortcut is unavailable. Choose another in Keyboard shortcuts.',
      }
    }
    if (previous) globalShortcut.unregister(previous)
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
    open: () => open(),
    recentClipboardTexts: (limit = 8) => palette.recentClipTexts(limit),
    setQuitting: (ready: boolean) => {
      quitting = ready
    },
    dispose: () => {
      clearIdleDestroy()
      if (shortcut) globalShortcut.unregister(shortcut)
      palette.dispose()
      if (popup && !popup.isDestroyed()) popup.destroy()
      popup = undefined
    },
  }
}
