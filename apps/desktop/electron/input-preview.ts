import { registerEditMenu } from './edit-menu.js'
import { Schema } from 'effect'
import { studioContents } from './studio-window.js'
import {
  createRuntimeClient,
  decode,
  inputPreviewSyncSchema,
  inputPreviewAnswerSchema,
  questionOutcomesSchema,
  questionSecretReferencesSchema,
  inputPreviewApprovalDecision,
  inputPreviewKey,
  RuntimeRequestError,
  responses,
  type InputPreviewItem,
  type InputPreview,
  type InputPreviewThreadTarget,
} from '@dovo/protocol'
import { app, BrowserWindow, ipcMain, nativeTheme, screen } from 'electron'
import { requireTrustedRenderer, trustedRendererUrl } from './renderer-trust.js'
import { defaultWindowColors, readWindowColors } from './window-colors.js'

/** Popups open before their renderer paints; match the main window's last palette. */
const desktopAnswerSchema = Schema.Struct({
  ...inputPreviewAnswerSchema.fields,
  outcomes: Schema.optional(questionOutcomesSchema),
  secretReferencesByQuestion: Schema.optional(questionSecretReferencesSchema),
})

const popupBackground = () =>
  (
    readWindowColors(app.getPath('userData')) ??
    defaultWindowColors(nativeTheme.shouldUseDarkColors)
  ).background
export function registerInputPreview(rendererPath: string, preload: string) {
  let owner: BrowserWindow | undefined
  let popup: BrowserWindow | undefined
  let items: InputPreviewItem[] = []
  let quitting = false
  let enabled = false
  let showWhileFocused = false
  let selected: string | undefined
  const dismissed = new Set<string>()
  const submitting = new Set<string>()
  const current = () => items.find((item) => inputPreviewKey(item) === selected)
  const payload = (): InputPreview | null => {
    const item = current()
    if (!item) return null
    const { connection: _connection, ...preview } = item
    return { ...preview, key: inputPreviewKey(item), waiting: items.length }
  }
  const reconcile = () => {
    const keys = new Set(items.map(inputPreviewKey))
    for (const key of dismissed) if (!keys.has(key)) dismissed.delete(key)
    if (!current() || dismissed.has(selected ?? '')) {
      const next = items.find((item) => !dismissed.has(inputPreviewKey(item)))
      selected = next ? inputPreviewKey(next) : undefined
    }
    const ownerFocused = Boolean(owner && !owner.isDestroyed?.() && owner.isFocused())
    const popupAlive = Boolean(popup && !popup.isDestroyed?.())
    const popupFocused = Boolean(popupAlive && popup?.isFocused())
    const show = ownerFocused ? showWhileFocused : enabled || (showWhileFocused && popupFocused)
    if (!show || !current()) {
      if (popupAlive && popup && !popup.webContents.isDestroyed?.()) {
        popup.webContents.send('input-preview:state', payload())
      }
      if (popupAlive) popup?.hide()
      return
    }
    if (!popup || popup.isDestroyed?.()) {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
      popup = new BrowserWindow({
        width: 480,
        height: 560,
        minWidth: 360,
        minHeight: 300,
        x: display.x + Math.max(0, display.width - 500),
        y: display.y + Math.max(0, display.height - 580),
        title: 'Dovo · Needs your input',
        // A normal macOS window activates the app while answering, bringing the
        // main window forward when the preview hides. Panels take keyboard focus
        // without activating the app; opening the thread remains explicit.
        ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
        alwaysOnTop: true,
        frame: false,
        show: false,
        autoHideMenuBar: true,
        backgroundColor: popupBackground(),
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
          `Input preview renderer gone (${details.reason}, exit code ${details.exitCode})`,
        )
        const dead = popup
        popup = undefined
        if (dead && !dead.isDestroyed?.()) dead.destroy()
      })
      popup.on('close', (event) => {
        if (quitting) return
        event.preventDefault()
        if (selected) dismissed.add(selected)
        if (popup && !popup.isDestroyed?.()) popup.hide()
      })
      popup.on('closed', () => {
        popup = undefined
      })
      popup.on('blur', () => setImmediate(reconcile))
      popup.webContents.once('did-finish-load', () => reconcile())
      if (process.env.VITE_DEV_SERVER_URL) {
        const url = new URL(process.env.VITE_DEV_SERVER_URL)
        url.hash = 'input-preview'
        void popup.loadURL(url.href)
      } else void popup.loadFile(rendererPath, { hash: 'input-preview' })
    }
    if (popup.isDestroyed?.() || popup.webContents.isDestroyed?.()) return
    popup.webContents.send('input-preview:state', payload())
    if (!popup.isVisible()) {
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
      const [width, height] = popup.getSize()
      popup.setPosition(
        area.x + Math.max(0, area.width - width - 20),
        area.y + Math.max(0, area.height - height - 20),
      )
    }
    if (!popup.webContents.isLoadingMainFrame()) popup.showInactive()
  }
  ipcMain.handle('input-preview:sync', (event, value: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (event.sender === popup?.webContents) throw new Error('Preview cannot publish requests')
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('Missing app window')
    if (!owner) {
      owner = window
      owner.on('focus', reconcile)
      // A native focus transfer to the preview settles after the owner's blur event.
      owner.on('blur', () => setImmediate(reconcile))
      owner.on('closed', () => {
        if (popup && !popup.isDestroyed()) popup.destroy()
        popup = undefined
        owner = undefined
        items = []
      })
    }
    if (window !== owner) throw new Error('Only the app window can publish requests')
    const next = decode(inputPreviewSyncSchema, value)
    items = next.items
    enabled = next.enabled
    showWhileFocused = next.showWhileFocused === true
    studioContents(owner).setBackgroundThrottling(!enabled)
    reconcile()
  })
  const requirePopup = (event: Electron.IpcMainInvokeEvent) => {
    requireTrustedRenderer(event, rendererPath)
    if (event.sender !== popup?.webContents) throw new Error('Only the input preview can respond')
  }
  ipcMain.handle('input-preview:current', (event) => {
    requirePopup(event)
    return payload()
  })
  ipcMain.handle('input-preview:dismiss', (event, key: unknown) => {
    requirePopup(event)
    const item = current()
    if (!item || inputPreviewKey(item) !== key) return
    dismissed.add(inputPreviewKey(item))
    reconcile()
  })
  ipcMain.handle('input-preview:open', (event, key: unknown) => {
    requirePopup(event)
    const item = current()
    if (!item || !owner || owner.isDestroyed() || inputPreviewKey(item) !== key) return
    dismissed.add(inputPreviewKey(item))
    if (popup && !popup.isDestroyed()) popup.hide()
    if (owner.isMinimized()) owner.restore()
    const entityId = item.parentTaskId ?? item.request.value.taskId
    const target: InputPreviewThreadTarget = {
      runtimeId: item.runtimeId,
      entityId,
      threadRequest: {
        id: entityId,
        kind: item.request.kind === 'question' ? 'input' : 'approval',
        requestId: item.request.value.id,
      },
    }
    const ownerContents = studioContents(owner)
    if (!ownerContents.isDestroyed?.()) ownerContents.send('input-preview:open-thread', target)
    owner.show()
    owner.focus()
  })
  ipcMain.handle('input-preview:answer', async (event, value: unknown) => {
    requirePopup(event)
    const input = decode(desktopAnswerSchema, value)
    const item = current()
    if (!item || inputPreviewKey(item) !== input.key)
      throw new Error('This request is no longer waiting')
    if (!item.connected) throw new Error('Reconnect this server before answering')
    if (submitting.has(input.key)) throw new Error('This answer is already being submitted')
    submitting.add(input.key)
    try {
      const question = item.request.kind === 'question'
      if (question ? typeof input.answer === 'boolean' : typeof input.answer !== 'boolean')
        throw new Error('Invalid response for this request')
      const decision =
        item.request.kind === 'approval'
          ? inputPreviewApprovalDecision(item.request.value, input)
          : undefined
      await createRuntimeClient(item.connection).request(
        question ? '/api/tasks/answer' : '/api/approvals',
        question
          ? {
              id: item.request.value.id,
              answers: input.answer,
              outcomes: input.outcomes,
              secretReferencesByQuestion: input.secretReferencesByQuestion,
            }
          : { id: item.request.value.id, allow: decision !== 'deny', decision },
        responses.ok,
      )
      dismissed.add(input.key)
      reconcile()
    } catch (error) {
      // The server validates pending state atomically; a snapshot first adds latency and races.
      if (error instanceof RuntimeRequestError && (error.status === 404 || error.status === 409)) {
        dismissed.add(input.key)
        reconcile()
      }
      throw error
    } finally {
      submitting.delete(input.key)
    }
  })
  return {
    setQuitting: (ready: boolean) => {
      quitting = ready
    },
    dispose: () => {
      if (popup && !popup.isDestroyed()) popup.destroy()
    },
  }
}
