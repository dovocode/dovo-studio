import { fitPreview, previewPoint } from './preview-coordinates.js'
import { createBrowserUploadPicker } from './browser-upload-viewer'
import { createBrowserCertificateViewer } from './browser-certificate-viewer'
import { createBrowserDownloads } from './browser-download-viewer'
import { decode, decodeResult } from './shared/schema.js'
// Browser-only entry point, bundled into a self-contained canvas viewer by build-browser-viewer.mjs.
import {
  formatHttpAuthScheme,
  isPlainHttpNonLoopback,
  remoteBrowserInputSchema,
  remoteBrowserMessageSchema,
  browserEndReasonSchema,
  type BrowserEndReason,
  type RemoteBrowserInput,
} from './runtime/previews/remote-browser'
import { decodeBrowserFrame } from './runtime/previews/browser-frames'
import {
  browserAgentPointerOpacity,
  createBrowserLoadProgressState,
  isBrowserAgentActive,
  isBrowserLoadProgressActive,
  resolveBrowserAddressEdit,
  stepBrowserLoadProgress,
} from './runtime/previews/browser-liveliness'
import { previewPresetSafeAreaInsets, previewPresets } from './runtime/previews/previews'

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void }
  }
}
function viewerUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID()
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function')
    crypto.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function element<T extends HTMLElement>(id: string, constructor: { new (): T }) {
  const found = document.getElementById(id)
  if (!(found instanceof constructor)) throw new Error(`Missing browser control: ${id}`)
  return found
}
const canvas = element('page', HTMLCanvasElement)
const context = canvas.getContext('2d', { alpha: false, desynchronized: true })
if (!context) throw new Error('Canvas rendering is unavailable')
const drawing = context
const viewport = element('viewport', HTMLDivElement)
const loadProgressEl = element('loadProgress', HTMLDivElement)
const loadProgressFill = element('loadProgressFill', HTMLDivElement)
const agentBadge = element('agentBadge', HTMLDivElement)
const agentBadgeLabel = element('agentBadgeLabel', HTMLSpanElement)
const linkPreview = element('linkPreview', HTMLDivElement)
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
let loadProgressState = createBrowserLoadProgressState()
let loadProgressLoading = false
let loadProgressReported: number | undefined
let loadProgressFrame = 0
let loadProgressLastAt = 0
let hostSupportsLiveliness = false
function renderLoadProgress() {
  const visibleBar =
    isBrowserLoadProgressActive(loadProgressState) && !simulator && !externalNavigation
  loadProgressEl.style.opacity = visibleBar ? String(loadProgressState.opacity) : '0'
  loadProgressFill.style.transform = `scaleX(${visibleBar ? loadProgressState.fill : 0})`
}
function tickLoadProgress(now: number) {
  loadProgressFrame = 0
  const dtMs = loadProgressLastAt ? Math.max(0, Math.min(250, now - loadProgressLastAt)) : 16
  loadProgressLastAt = now
  loadProgressState = stepBrowserLoadProgress(
    loadProgressState,
    {
      loading: loadProgressLoading,
      reportedProgress: loadProgressReported,
      reducedMotion: reducedMotionQuery.matches,
    },
    dtMs,
  )
  renderLoadProgress()
  if (isBrowserLoadProgressActive(loadProgressState) || loadProgressLoading) {
    loadProgressFrame = requestAnimationFrame(tickLoadProgress)
  } else {
    loadProgressLastAt = 0
  }
}
function updateLoadProgress(loading: boolean, reported?: number) {
  loadProgressLoading = !simulator && loading
  loadProgressReported = reported
  if (loadProgressLoading && loadProgressState.phase === 'idle') {
    loadProgressState = stepBrowserLoadProgress(
      loadProgressState,
      {
        loading: true,
        reportedProgress: reported,
        reducedMotion: reducedMotionQuery.matches,
      },
      16,
    )
    renderLoadProgress()
  }
  if (
    (loadProgressLoading || isBrowserLoadProgressActive(loadProgressState)) &&
    !loadProgressFrame
  ) {
    loadProgressLastAt = performance.now()
    loadProgressFrame = requestAnimationFrame(tickLoadProgress)
  }
}
let lastAgentActiveAt: number | undefined
let agentBadgeTimer: ReturnType<typeof setTimeout> | undefined
function updateAgentBadge(agentActiveAt?: number) {
  if (agentActiveAt !== undefined) lastAgentActiveAt = agentActiveAt
  clearTimeout(agentBadgeTimer)
  agentBadgeTimer = undefined
  const active =
    !simulator &&
    !externalNavigation &&
    online &&
    !ownsInput &&
    isBrowserAgentActive(lastAgentActiveAt, Date.now())
  agentBadge.hidden = !active
  if (active && lastAgentActiveAt !== undefined) {
    const remaining = Math.max(200, lastAgentActiveAt + 5000 - Date.now() + 50)
    agentBadgeTimer = setTimeout(() => updateAgentBadge(undefined), remaining)
  }
}
const address = element('address', HTMLInputElement)
const status = element('status', HTMLDivElement)
const browserNotice = element('browserNotice', HTMLDivElement)
const empty = element('empty', HTMLDivElement)
const emptyTitle = element('emptyTitle', HTMLHeadingElement)
const emptyMessage = element('emptyMessage', HTMLParagraphElement)
const sessionState = element('sessionState', HTMLSpanElement)
const more = element('more', HTMLDetailsElement)
const navigation = element('navigation', HTMLFormElement)
const starters = element('starters', HTMLDivElement)
const touchControls = window.matchMedia('(pointer: coarse)')
function positionControls() {
  document.body.classList.toggle('mobile', !!window.ReactNativeWebView || touchControls.matches)
}
positionControls()
touchControls.addEventListener('change', positionControls)
function connectionStatus(state: 'online' | 'offline' | 'connecting') {
  sessionState.dataset.state = state
  sessionState.textContent =
    state === 'online' ? 'Connected' : state === 'offline' ? 'Offline' : 'Connecting'
}
// Keep the options anchored and dismissible without covering the page indefinitely.
document.addEventListener('pointerdown', (event) => {
  if (event.target instanceof Node && !more.contains(event.target)) more.open = false
})
// Keep browser navigation shortcuts local; the host page never owns this address bar.
document.addEventListener(
  'keydown',
  (event) => {
    if (
      simulator ||
      dialog.open ||
      authDialog.open ||
      uploadPicker.open ||
      event.isComposing ||
      !(event.metaKey || event.ctrlKey)
    )
      return
    const key = event.key.toLowerCase()
    if (
      workspaceShortcuts &&
      !event.altKey &&
      ['t', 'w', 'd'].includes(key) &&
      (!event.shiftKey || key === 't')
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat)
        window.parent.postMessage(
          { channel: 'dovo-browser', type: 'shortcut', key, shift: event.shiftKey },
          '*',
        )
      return
    }
    if (['+', '=', '-', '0', 'p'].includes(key) && online && !event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      if (key === 'p') send({ type: 'printPdf', requestId: viewerUuid() })
      else send({ type: 'zoom', direction: key === '0' ? 'reset' : key === '-' ? 'out' : 'in' })
      return
    }
    if (key !== 'l' && (key !== 'r' || !online)) return
    event.preventDefault()
    event.stopPropagation()
    if (key === 'l') {
      if (externalNavigation) bridge('focusAddress')
      else {
        address.focus()
        address.select()
      }
    } else send({ type: 'reload' })
  },
  true,
)
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !contextMenu.hidden) {
    event.preventDefault()
    contextMenu.hidden = true
    return
  }
  if (
    event.key === 'Escape' &&
    more.open &&
    !dialog.open &&
    !authDialog.open &&
    !uploadPicker.open
  ) {
    event.preventDefault()
    more.open = false
    more.querySelector('summary')?.focus()
    return
  }
  if (
    event.key === 'Escape' &&
    loadProgressLoading &&
    hostSupportsLiveliness &&
    online &&
    !simulator &&
    !dialog.open &&
    !authDialog.open &&
    !uploadPicker.open &&
    document.activeElement !== address
  ) {
    event.preventDefault()
    send({ type: 'stop' })
  }
})
for (const button of starters.querySelectorAll('button')) {
  button.onclick = () => {
    address.value = button.dataset.url ?? ''
    addressEdited = true
    navigation.requestSubmit()
  }
}
const back = element('back', HTMLButtonElement)
const forward = element('forward', HTMLButtonElement)
const reload = element('reload', HTMLButtonElement)
const keyboard = element('keyboard', HTMLButtonElement)
const editor = element('editor', HTMLTextAreaElement)
const preset = element('preset', HTMLSelectElement)
const rotate = element('rotate', HTMLButtonElement)
const reconnect = element('reconnect', HTMLButtonElement)
const takeControl = element('takeControl', HTMLButtonElement)
const cancelWait = element('cancelWait', HTMLButtonElement)
type WaitOperation = 'Ticket' | 'Opening' | 'Navigation' | 'Capture'
let controlledViewer = false
let ownsInput = false
let waitOperation: WaitOperation | undefined
let hasFrame = false
let cancelledOpening = false
let deadline: ReturnType<typeof setTimeout> | undefined
let softStallTimer: ReturnType<typeof setTimeout> | undefined
function finishWait() {
  clearTimeout(deadline)
  clearTimeout(softStallTimer)
  deadline = undefined
  softStallTimer = undefined
  waitOperation = undefined
  cancelWait.hidden = true
}
function waitForFrame(operation: WaitOperation) {
  finishWait()
  if (operation === 'Capture' && !visible && !simulator) return
  waitOperation = operation
  const current = socket
  cancelWait.hidden = false
  const stop = (reason: string) => {
    if (current !== socket || !deadline) return
    manualReconnect = true
    if (operation === 'Ticket') {
      cancelledOpening = true
      bridge('cancelOpening')
    }
    suspend()
    notice(reason, true, 'reconnect')
  }
  cancelWait.onclick = () => stop('Stopped waiting for this preview.')
  if (operation === 'Capture' && !simulator) {
    softStallTimer = setTimeout(() => {
      softStallTimer = undefined
      if (current === socket && waitOperation === 'Capture' && !hasFrame) {
        notice('Waiting for the host browser to render a frame…')
      }
    }, 10000)
  }
  deadline = setTimeout(
    () => stop(`${operation} timed out. The thread is still running independently.`),
    30000,
  )
}
takeControl.onclick = () => {
  if (!controlledViewer || socket?.readyState !== WebSocket.OPEN) return
  socket.send(JSON.stringify({ type: 'viewerControl', take: !ownsInput }))
}
const performancePanel = element('streamPerformance', HTMLDetailsElement)
const performanceSummary = element('streamSummary', HTMLElement)
const performanceDetails = element('streamDetails', HTMLDivElement)
let transportMs: number | undefined
let transportAt = 0
let decodeMs: number | undefined
let renderedFrames = 0
let performanceTimer: ReturnType<typeof setInterval> | undefined
let lastPerformanceAt = performance.now()
function renderPerformance() {
  const now = performance.now()
  const fps = Math.round((renderedFrames * 1000) / Math.max(1, now - lastPerformanceAt))
  renderedFrames = 0
  lastPerformanceAt = now
  const network =
    transportMs !== undefined && now - transportAt < 10000
      ? `${Math.round(transportMs)} ms RTT`
      : 'RTT unavailable'
  const scale = canvas.width / width
  const quality =
    canvas.width && !canvas.hidden
      ? `${scale >= 1.5 ? 'Sharp' : 'Live'} ${Math.round(scale * 10) / 10}×`
      : 'Awaiting image'
  performanceSummary.textContent = online
    ? `${fps ? `${fps} fps` : 'Idle'} · ${network} · ${quality}`
    : 'Stream disconnected'
  performanceDetails.textContent = online
    ? `Network round trip: ${network}. Decode and draw: ${decodeMs === undefined ? 'unavailable' : `${Math.round(decodeMs * 10) / 10} ms`}. Image: ${canvas.hidden ? 'unavailable' : `${canvas.width} × ${canvas.height}`}. Network RTT excludes decoder time; it includes transfer and acknowledgement. Capture time and screen presentation are not measured. A still page can be idle while connected.`
    : 'Reconnect to measure the browser stream.'
}
const dialog = element('dialog', HTMLDialogElement)
const dialogText = element('dialogText', HTMLParagraphElement)
const dialogValue = element('dialogValue', HTMLInputElement)
const cancelDialog = element('cancelDialog', HTMLButtonElement)
let discardDialog: (() => void) | undefined
const authDialog = element('authDialog', HTMLDialogElement)
const authTitle = element('authTitle', HTMLHeadingElement)
const authMeta = element('authMeta', HTMLParagraphElement)
const authWarning = element('authWarning', HTMLParagraphElement)
const zoomOutBtn = element('zoomOut', HTMLButtonElement)
const zoomResetBtn = element('zoomReset', HTMLButtonElement)
const zoomInBtn = element('zoomIn', HTMLButtonElement)
const muteAudioBtn = element('muteAudio', HTMLButtonElement)
const muteAudioLabel = element('muteAudioLabel', HTMLSpanElement)
const printPdfBtn = element('printPdf', HTMLButtonElement)
const colorSchemeSelect = element('colorScheme', HTMLSelectElement)
const userAgentSelect = element('userAgentPreset', HTMLSelectElement)
const toggleServiceWorkersBtn = element('toggleServiceWorkers', HTMLButtonElement)
const serviceWorkersLabel = element('serviceWorkersLabel', HTMLSpanElement)
const remoteBypassList = element('remoteBypassList', HTMLDivElement)
const dropOverlay = element('dropOverlay', HTMLDivElement)
const certErrorBanner = element('certErrorBanner', HTMLDivElement)
const certErrorMessage = element('certErrorMessage', HTMLParagraphElement)
const certErrorMeta = element('certErrorMeta', HTMLParagraphElement)
const certErrorBack = element('certErrorBack', HTMLButtonElement)
const certErrorProceed = element('certErrorProceed', HTMLButtonElement)
const contextMenu = element('contextMenu', HTMLDivElement)

let currentMuted = false
let currentZoomFactor = 1
let lastTwoFingerTapAt = 0
let twoFingerZoomed = false
let currentServiceWorkers: 'allow' | 'block' = 'block'
let currentCertErrorHost = ''
let pendingContextMenuPoint: { requestId: string; clientX: number; clientY: number } | undefined

const USER_AGENT_PRESETS: Record<string, string> = {
  mobile:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  desktop:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
}

zoomOutBtn.onclick = () => send({ type: 'zoom', direction: 'out' })
zoomResetBtn.onclick = () => send({ type: 'zoom', direction: 'reset' })
zoomInBtn.onclick = () => send({ type: 'zoom', direction: 'in' })
muteAudioBtn.onclick = () => send({ type: 'mute', muted: !currentMuted })
printPdfBtn.onclick = () => {
  more.open = false
  notice('Generating PDF…')
  send({ type: 'printPdf', requestId: viewerUuid() })
}
colorSchemeSelect.onchange = () => {
  const val = colorSchemeSelect.value as 'no-preference' | 'light' | 'dark'
  send({ type: 'siteSettings', colorScheme: val })
}
userAgentSelect.onchange = () => {
  const ua = USER_AGENT_PRESETS[userAgentSelect.value] ?? ''
  send({ type: 'siteSettings', userAgent: ua })
}
toggleServiceWorkersBtn.onclick = () => {
  const next = currentServiceWorkers === 'block' ? 'allow' : 'block'
  send({ type: 'siteSettings', serviceWorkers: next })
}
certErrorBack.onclick = () => {
  certErrorBanner.hidden = true
  send({ type: 'back' })
}
certErrorProceed.onclick = () => {
  if (!currentCertErrorHost) return
  certErrorBanner.hidden = true
  send({ type: 'certBypass', host: currentCertErrorHost, allow: true })
}
document.addEventListener('pointerdown', (event) => {
  if (event.target instanceof Node && !contextMenu.contains(event.target)) contextMenu.hidden = true
})
const authRetry = element('authRetry', HTMLParagraphElement)
const authUsername = element('authUsername', HTMLInputElement)
const authPassword = element('authPassword', HTMLInputElement)
const authTogglePassword = element('authTogglePassword', HTMLButtonElement)
let discardAuth: (() => void) | undefined
let activeAuthId: string | undefined
authTogglePassword.addEventListener('click', () => {
  const show = authPassword.type === 'password'
  authPassword.type = show ? 'text' : 'password'
  authTogglePassword.textContent = show ? 'Hide' : 'Show'
  authTogglePassword.setAttribute('aria-label', show ? 'Hide password' : 'Show password')
})
let socket: WebSocket | undefined
const certificate = createBrowserCertificateViewer(
  element('siteInfo', HTMLButtonElement),
  element('certificateDialog', HTMLDialogElement),
  element('certificateBody', HTMLDivElement),
  (requestId, documentId) => {
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ type: 'certificateRequest', requestId, documentId }))
  },
)
const downloads = createBrowserDownloads({
  send(message) {
    if (simulator || socket?.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(message))
    return true
  },
  native: () => !!window.ReactNativeWebView,
  handoff(message) {
    window.ReactNativeWebView?.postMessage(JSON.stringify({ channel: 'dovo-browser', ...message }))
  },
})
const uploadPicker = createBrowserUploadPicker({
  send(command) {
    if (simulator || socket?.readyState !== WebSocket.OPEN) return false
    if (controlledViewer && !ownsInput) return false
    socket.send(JSON.stringify(command))
    return true
  },
  notice,
  native: () => !!window.ReactNativeWebView,
  picking(active, id) {
    window.ReactNativeWebView?.postMessage(
      JSON.stringify({ channel: 'dovo-browser', type: 'filePicking', active, id }),
    )
  },
})
let width = 1280,
  height = 800,
  landscape = false,
  safeAreaEnabled = true
let visible = true
let visibilityConfigured = false
let simulator = false
let nativeTouch = false
let activePointer: number | undefined
let pointerPosition: { clientX: number; clientY: number } | undefined
let requestedSize = ''
let fitTimer: ReturnType<typeof setTimeout> | undefined
let currentUrl = '',
  online = false
let addressEdited = false
let lastAddressValue = ''
address.onfocus = () => {
  lastAddressValue = address.value
  address.select()
}
address.oninput = () => {
  const resolved = resolveBrowserAddressEdit(lastAddressValue, address.value)
  if (resolved.value !== address.value) address.value = resolved.value
  lastAddressValue = address.value
  addressEdited = true
  if (resolved.shouldSubmit) navigation.requestSubmit()
}
address.addEventListener('paste', (event) => {
  const raw = event.clipboardData?.getData('text/plain')
  if (!raw || (!raw.includes('\n') && !raw.includes('\r'))) return
  event.preventDefault()
  const cleaned = resolveBrowserAddressEdit('', raw).value
  const start = address.selectionStart ?? address.value.length
  const end = address.selectionEnd ?? address.value.length
  address.value = `${address.value.slice(0, start)}${cleaned}${address.value.slice(end)}`
  const caret = start + cleaned.length
  address.setSelectionRange(caret, caret)
  lastAddressValue = address.value
  addressEdited = true
})
let intentionallyClosed = false
let manualReconnect = false
let browserSessionEnded = false
let lastBrowserSessionId: string | undefined
// Wi-Fi/VPN drops recover on their own; the user only acts after retries run out.
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retryAttempt = 0
const maxRetries = 6
function cancelReconnect() {
  clearTimeout(retryTimer)
  retryTimer = undefined
}
function scheduleReconnect() {
  if (intentionallyClosed || manualReconnect || retryTimer || retryAttempt >= maxRetries)
    return false
  const delay = Math.min(1000 * 2 ** retryAttempt, 15000)
  retryAttempt++
  connectionStatus('connecting')
  notice(simulator ? 'Device connection lost. Reconnecting…' : 'Connection lost. Reconnecting…')
  retryTimer = setTimeout(() => {
    retryTimer = undefined
    bridge('reconnect')
  }, delay)
  return true
}
let keyboardOpen = false,
  keyboardManual = false,
  composing = false
let keyboardGestureUntil = 0
let lastKeyInputAt = 0
let pendingTapBlurCheck = false
let handledBeforeInputDelete = false
let primaryModifier: 'Control' | 'Meta' | undefined
function editableFocus(editable: boolean) {
  if (editable) {
    pendingTapBlurCheck = false
    if (performance.now() < keyboardGestureUntil && document.activeElement !== editor) {
      keyboardGestureUntil = 0
      setKeyboard(true, false)
    }
  } else if (
    document.activeElement === editor &&
    !keyboardManual &&
    pendingTapBlurCheck &&
    performance.now() - lastKeyInputAt > 1200
  ) {
    pendingTapBlurCheck = false
    setKeyboard(false)
  }
}
const sentinel = '\u200b'
const bridge = (
  type:
    | 'ready'
    | 'cancelOpening'
    | 'reconnect'
    | 'close'
    | 'screenshot'
    | 'focusAddress'
    | 'copyText'
    | 'requestPaste',
  payload?: string,
) => {
  const message = {
    channel: 'dovo-browser',
    type,
    ...(type === 'screenshot' && payload ? { image: payload } : {}),
    ...(type === 'copyText' && payload !== undefined ? { text: payload } : {}),
  }
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message))
  else window.parent.postMessage(message, '*')
}
function copyToHostClipboard(text: string) {
  bridge('copyText', text)
  void navigator.clipboard?.writeText(text).catch(() => {})
}
function pasteFromHostClipboard() {
  if (!online) return
  if (window.ReactNativeWebView || window.parent !== window) {
    bridge('requestPaste')
    return
  }
  void navigator.clipboard
    ?.readText()
    .then((text) => {
      if (text) send({ type: 'text', text: text.slice(0, 16000) })
    })
    .catch(() => {})
}
let externalNavigation = false
let workspaceShortcuts = false
let screenshotReady = false
element('screenshot', HTMLButtonElement).onclick = () => {
  element('more', HTMLDetailsElement).open = false
  if (canvas.hidden || !screenshotReady || !online) {
    notice('Wait for a preview image before taking a screenshot.')
    return
  }
  try {
    bridge('screenshot', canvas.toDataURL('image/png'))
  } catch {
    notice('Could not capture the preview. Please try again.', true)
  }
}
function send(message: RemoteBrowserInput) {
  if (socket?.readyState !== WebSocket.OPEN) return
  if (
    controlledViewer &&
    !ownsInput &&
    message.type !== 'visibility' &&
    message.type !== 'status'
  ) {
    if (message.type !== 'resize' && message.type !== 'pointer')
      notice('Take control to interact with this tab.')
    return
  }
  if (['navigate', 'reload', 'forward', 'back', 'navigate-history'].includes(message.type))
    waitForFrame('Navigation')
  socket.send(JSON.stringify(message))
}
type NoticeAction = 'reload' | 'reconnect' | 'reopen'
let noticeAction: NoticeAction | undefined
function notice(message: string, error = false, action?: NoticeAction) {
  noticeAction = action
  browserNotice.hidden = !message
  status.textContent = message
  status.setAttribute('role', error ? 'alert' : 'status')
  status.classList.toggle('error', error)
  reconnect.hidden = !action
  const actionLabels = {
    reload: 'Reload page',
    reconnect: 'Reconnect',
    reopen:
      currentUrl && currentUrl !== 'about:blank'
        ? 'Open URL in a new session'
        : 'Open a new session',
  }
  if (action) reconnect.textContent = actionLabels[action]
}
function enabled(value: boolean) {
  online = value
  takeControl.hidden = !value || !controlledViewer
  if (!value) {
    finishWait()
    ownsInput = false
    takeControl.textContent = 'Take control'
  }
  connectionStatus(value ? 'online' : 'offline')
  const connection = { channel: 'dovo-browser', type: 'connection', online: value, manualReconnect }
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(connection))
  else window.parent.postMessage(connection, '*')
  for (const button of starters.querySelectorAll('button')) button.disabled = !value
  clearInterval(performanceTimer)
  performanceTimer = undefined
  transportMs = undefined
  decodeMs = undefined
  renderedFrames = 0
  lastPerformanceAt = performance.now()
  renderPerformance()
  if (value && !simulator) performanceTimer = setInterval(renderPerformance, 1000)
  element('home', HTMLButtonElement).disabled = !value
  element('deviceButton', HTMLSelectElement).disabled = !value
  reload.disabled = !value
  keyboard.disabled = !value
  preset.disabled = !value
  rotate.disabled = !value || preset.value === 'fill'
  element('go', HTMLButtonElement).disabled = !value
  element('close', HTMLButtonElement).disabled = !value
  if (!value) {
    certificate.update(undefined)
    downloads.disconnect()
    uploadPicker.disconnect()
    discardDialog?.()
    discardDialog = undefined
    discardAuth?.()
    discardAuth = undefined
    primaryModifier = undefined
    keyboardGestureUntil = 0
    canvas.style.cursor = ''
    linkPreview.hidden = true
    activePointer = undefined
    pointerPosition = undefined
    touch = undefined
    cancelAnimationFrame(moveFrame)
    clearTimeout(moveTimer)
    moveTimer = undefined
    moveFrame = 0
    move = undefined
    reload.setAttribute('aria-busy', 'false')
    reload.title = 'Reload'
    hostSupportsLiveliness = false
    updateLoadProgress(false)
    lastAgentActiveAt = undefined
    updateAgentBadge(undefined)
    hideAgentPointer()
    back.disabled = forward.disabled = true
    setKeyboard(false)
  }
}
function fit() {
  if (!online || simulator || !viewport.clientWidth || !viewport.clientHeight) return
  const chosen = previewPresets.find((item) => item.id === preset.value) ?? previewPresets[0]
  const w = chosen.width ? (landscape ? chosen.height : chosen.width) : viewport.clientWidth
  const h = chosen.height ? (landscape ? chosen.width : chosen.height) : viewport.clientHeight
  const safeAreaInsets = safeAreaEnabled
    ? previewPresetSafeAreaInsets(chosen.id, landscape)
    : { top: 0, right: 0, bottom: 0, left: 0 }
  const size = `${w}:${h}:${safeAreaInsets.top}:${safeAreaInsets.right}:${safeAreaInsets.bottom}:${safeAreaInsets.left}`
  rotate.disabled = !online || preset.value === 'fill'
  if (size === requestedSize) return
  requestedSize = size
  send({
    type: 'resize',
    width: Math.round(Math.min(1920, Math.max(240, w))),
    height: Math.round(Math.min(1920, Math.max(240, h))),
    safeAreaInsets,
  })
  rotate.disabled = !online || preset.value === 'fill'
}
new ResizeObserver(() => {
  clearTimeout(fitTimer)
  fitTimer = setTimeout(fit, 150)
}).observe(viewport)
// A viewport chosen here beats the host's default for the rest of the session.
let presetChosen = false
preset.addEventListener('change', () => {
  presetChosen = true
  fit()
})
rotate.onclick = () => {
  landscape = !landscape
  fit()
}
function layoutCanvas() {
  const rect = fitPreview(viewport.getBoundingClientRect(), { width, height })
  canvas.style.width = `${rect.width}px`
  canvas.style.height = `${rect.height}px`
}
new ResizeObserver(layoutCanvas).observe(viewport)
if (window.visualViewport) {
  const syncVisualViewport = () => {
    if (!document.body.classList.contains('mobile')) {
      if (document.documentElement.style.height) document.documentElement.style.height = ''
      return
    }
    const vv = window.visualViewport
    if (!vv || !vv.height) return
    document.documentElement.style.height = `${Math.round(vv.height)}px`
    layoutCanvas()
  }
  window.visualViewport.addEventListener('resize', syncVisualViewport)
  window.visualViewport.addEventListener('scroll', syncVisualViewport)
}
function configure(device: unknown) {
  simulator = !!device && typeof device === 'object' && 'platform' in device
  performancePanel.hidden = simulator
  document.body.classList.toggle('device', simulator)
  element('navigation', HTMLFormElement).hidden = simulator
  for (const id of ['forward', 'reload', 'preset', 'rotate'])
    element(id, HTMLElement).hidden = simulator
  element('home', HTMLButtonElement).hidden = !simulator
  element('deviceButton', HTMLSelectElement).hidden = !(
    device &&
    typeof device === 'object' &&
    'kind' in device &&
    device.kind === 'physical'
  )
  back.hidden =
    simulator &&
    !!device &&
    typeof device === 'object' &&
    'platform' in device &&
    device.platform === 'ios'
  canvas.setAttribute(
    'aria-label',
    simulator
      ? 'Live device screen. Tap and drag to interact.'
      : 'Remote browser page. Tap to interact, swipe to scroll. Use Keyboard to type.',
  )

  element('close', HTMLButtonElement).setAttribute(
    'aria-label',
    simulator ? 'Close device preview' : 'Close browser session',
  )
  element('viewportOptions', HTMLDivElement).hidden = simulator
  element('closeLabel', HTMLSpanElement).textContent = simulator
    ? 'Close device preview'
    : 'Close browser session'
  emptyTitle.textContent = simulator ? 'Your device, live.' : 'Your project, live.'
  emptyMessage.textContent = simulator
    ? 'Connecting to your device. Its screen will appear here.'
    : 'Open a website or preview a development server running on this computer.'
  starters.hidden = simulator
  if (simulator) notice('Connecting to device…')
}
async function decodeImage(blob: Blob) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    }
  }
  const url = URL.createObjectURL(blob)
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Invalid browser image'))
      image.src = url
    })
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}
const browserEndLabel = {
  page: 'The page closed itself.',
  requested: 'The browser session was closed.',
  expired: 'The browser session expired.',
  'context-lost': 'The host browser lost this session.',
  crashed: 'The host browser crashed.',
} satisfies Record<BrowserEndReason, string>
function connect(url: string, previousSessionId?: string, previousEndReason?: BrowserEndReason) {
  if (!window.ReactNativeWebView && document.hidden) return
  screenshotReady = false
  const target = new URL(url)
  if (!['ws:', 'wss:'].includes(target.protocol)) throw new Error('Invalid browser connection')
  const freshSession = simulator || intentionallyClosed || browserSessionEnded
  if (freshSession) lastBrowserSessionId = undefined
  const priorBrowserSessionId = freshSession
    ? undefined
    : (lastBrowserSessionId ?? previousSessionId)
  intentionallyClosed = false
  manualReconnect = false
  browserSessionEnded = false
  nativeTouch = false
  hostSupportsLiveliness = false
  requestedSize = ''
  target.searchParams.set('frames', 'binary-v1')
  if (!simulator) target.searchParams.set('metrics', '1')
  if (!simulator) target.searchParams.set('interaction', '1')
  const previous = socket
  socket = undefined
  previous?.close()
  if (controlledViewer) target.searchParams.set('control', 'explicit')
  const next = new WebSocket(target.href)
  next.binaryType = 'arraybuffer'
  socket = next
  enabled(false)
  downloads.connect(target.href)
  notice(simulator ? 'Connecting to device…' : 'Connecting to host browser…')
  connectionStatus('connecting')
  waitForFrame('Opening')
  next.onopen = () => {
    if (socket !== next) return
    retryAttempt = 0
    cancelReconnect()
    enabled(true)
    if (visibilityConfigured && !simulator) send({ type: 'visibility', visible })
    waitForFrame('Capture')
    notice('')
    fit()
  }
  next.onclose = (event) => {
    if (socket !== next) return
    manualReconnect = event.code === 1008
    if (manualReconnect) cancelReconnect()
    enabled(false)
    if (browserSessionEnded) return
    // 1000: the host ended the session. 1008: invalid ticket or revoked device.
    if (event.code !== 1000 && event.code !== 1008 && scheduleReconnect()) return
    notice(
      simulator
        ? 'Device disconnected. Reconnect to continue.'
        : 'Connection lost. Reconnect to the browser session.',
      true,
      'reconnect',
    )
  }
  next.onerror = () => {
    if (socket === next && !retryTimer)
      notice(
        'Cannot reach the host browser. Check your connection and reconnect.',
        true,
        'reconnect',
      )
  }
  type Frame = { width: number; height: number; blob: Blob; sequence?: number; receivedAt: number }
  let pendingFrame: Frame | undefined
  let rendering = false
  hasFrame = false
  let browserSessionId: string | undefined
  let receivedState = false
  const acknowledge = (frame: Frame, dropped = false) => {
    if (frame.sequence && next.readyState === WebSocket.OPEN)
      next.send(
        JSON.stringify({
          type: 'frameAck',
          sequence: frame.sequence,
          decodeMs: Math.min(10000, performance.now() - frame.receivedAt),
          dropped,
        }),
      )
  }
  const render = async (frame: Frame) => {
    if (pendingFrame) acknowledge(pendingFrame, true)
    pendingFrame = frame
    if (rendering) return
    rendering = true
    try {
      while (pendingFrame && socket === next) {
        const current = pendingFrame
        pendingFrame = undefined
        try {
          const decodeStartedAt = performance.now()
          const image = await decodeImage(current.blob)
          try {
            if (socket !== next || next.readyState !== WebSocket.OPEN) continue
            hasFrame = true
            screenshotReady = true
            if (waitOperation !== 'Navigation') finishWait()
            if (status.textContent === 'Waiting for the host browser to render a frame…') notice('')
            const resized = width !== current.width || height !== current.height
            width = current.width
            height = current.height
            // Resizing clears the backing store and resets the graphics context.
            // Keep it allocated for consecutive frames at the same resolution.
            if (canvas.width !== image.width) canvas.width = image.width
            if (canvas.height !== image.height) canvas.height = image.height
            canvas.dataset.viewportWidth = String(width)
            canvas.dataset.viewportHeight = String(height)
            drawing.imageSmoothingQuality = 'high'
            drawing.drawImage(image.source, 0, 0)
            decodeMs = performance.now() - decodeStartedAt
            renderedFrames++
            if (resized || canvas.hidden) layoutCanvas()
            canvas.hidden = !currentUrl || currentUrl === 'about:blank'
          } finally {
            image.close()
          }
        } finally {
          acknowledge(current)
        }
      }
    } catch {
      notice('Could not render the browser frame. Reconnect to try again.', true)
      next.close()
    } finally {
      rendering = false
    }
  }
  next.onmessage = (event) => {
    if (socket !== next) return
    try {
      if (event.data instanceof ArrayBuffer) {
        const frame = decodeBrowserFrame(event.data)
        void render({
          ...frame,
          blob: new Blob([frame.data], { type: 'image/jpeg' }),
          receivedAt: performance.now(),
        })
        return
      }
      const message = decode(remoteBrowserMessageSchema, JSON.parse(String(event.data)))
      if (message.type === 'viewerControl') {
        ownsInput = message.owned
        takeControl.textContent = ownsInput
          ? 'Release control'
          : message.busy
            ? 'View only · In use'
            : 'Take control'
        takeControl.disabled = message.busy && !ownsInput
        if (ownsInput) {
          hideAgentPointer()
          updateAgentBadge(undefined)
          notice('')
          requestedSize = ''
          fit()
        } else {
          updateAgentBadge(undefined)
          setKeyboard(false)
          editor.blur()
        }
        return
      }
      if (message.type === 'frame') {
        // Backward compatibility with a host that has not been updated yet.
        const bytes = Uint8Array.from(atob(message.data), (value) => value.charCodeAt(0))
        void render({
          ...message,
          blob: new Blob([bytes], { type: 'image/jpeg' }),
          receivedAt: performance.now(),
        })
      } else if (message.type === 'certificate') {
        certificate.show(message.requestId, message.result)
      } else if (message.type === 'download') {
        if (!simulator) downloads.offer(message)
      } else if (message.type === 'downloadRemoved') {
        downloads.removed(message.id)
      } else if (message.type === 'downloadReady') {
        downloads.ready(message)
      } else if (message.type === 'downloadError') {
        downloads.error(message)
      } else if (message.type === 'fileChooser') {
        if (!simulator) uploadPicker.offer(message)
      } else if (message.type === 'fileChooserClosed') {
        uploadPicker.closed(message.id)
      } else if (message.type === 'fileUploadAck') {
        uploadPicker.acknowledge(message.requestId, message.error)
      } else if (message.type === 'streamStats') {
        transportMs = message.transportMs
        transportAt = performance.now()
      } else if (message.type === 'agentPointer') {
        if (!simulator && !ownsInput) {
          showAgentPointer(
            message.x,
            message.y,
            message.action ? `Agent · ${message.action}` : undefined,
            true,
            message.phase === 'click',
          )
          updateAgentBadge(Date.now())
        }
      } else if (message.type === 'interaction') {
        canvas.style.cursor = message.cursor
        linkPreview.textContent = message.href
        linkPreview.hidden = !message.href
        editableFocus(message.editable)
      } else if (message.type === 'state') {
        if (browserSessionId && message.sessionId && browserSessionId !== message.sessionId) return
        browserSessionId ??= message.sessionId
        if (!simulator) {
          if (!receivedState) {
            receivedState = true
            if (previousEndReason && previousEndReason !== 'requested')
              notice(
                `${browserEndLabel[previousEndReason]} Reopened in a new browser session. Unsaved changes may be missing.`,
              )
            else if (
              priorBrowserSessionId &&
              message.sessionId &&
              priorBrowserSessionId !== message.sessionId
            )
              notice('Reconnected in a new browser session. Unsaved changes may be missing.')
          }
          lastBrowserSessionId = browserSessionId
          certificate.update(message)
        }
        if (message.loadProgress !== undefined || message.audible !== undefined)
          hostSupportsLiveliness = true
        reload.setAttribute('aria-busy', String(message.loading))
        reload.title = message.loading && hostSupportsLiveliness ? 'Stop loading' : 'Reload'
        updateLoadProgress(message.loading, message.loadProgress)
        if (message.agentActiveAt !== undefined) {
          agentBadgeLabel.textContent = 'Agent browsing'
          updateAgentBadge(message.agentActiveAt)
        }
        nativeTouch = message.touch === true
        primaryModifier = message.primaryModifier
        currentUrl = message.url
        if (!message.loading) {
          if (currentUrl === 'about:blank') finishWait()
          else if (waitOperation === 'Navigation') waitForFrame('Capture')
        }
        if (!addressEdited && document.activeElement !== address)
          address.value = currentUrl === 'about:blank' ? '' : currentUrl
        back.disabled = !message.back
        forward.disabled = !message.forward
        empty.hidden = currentUrl !== 'about:blank'
        canvas.hidden = !empty.hidden || !hasFrame
        if (!canvas.hidden) layoutCanvas()
        keyboard.title = message.editable ? 'Type into focused field' : 'Keyboard'
        editableFocus(message.editable)
        document.title = message.title || 'Host browser'
        if (message.zoomFactor !== undefined) {
          currentZoomFactor = message.zoomFactor
          zoomResetBtn.textContent = `${Math.round(message.zoomFactor * 100)}%`
        }
        if (message.muted !== undefined) {
          currentMuted = message.muted
          muteAudioLabel.textContent = currentMuted ? 'Unmute audio' : 'Mute audio'
        }
        if (message.colorScheme) colorSchemeSelect.value = message.colorScheme
        if (message.serviceWorkers) {
          currentServiceWorkers = message.serviceWorkers
          serviceWorkersLabel.textContent =
            currentServiceWorkers === 'allow'
              ? 'Service workers: Allowed'
              : 'Service workers: Blocked'
        }
        if (message.certError) {
          currentCertErrorHost = message.certError.host
          certErrorMessage.textContent = `This host could not verify the TLS certificate for ${message.certError.host}.`
          certErrorMeta.textContent = `${message.certError.url} · ${message.certError.error}`
          certErrorBanner.hidden = false
        } else if (message.certError === null) {
          currentCertErrorHost = ''
          certErrorBanner.hidden = true
        }
        if (message.bypassedHosts) {
          remoteBypassList.replaceChildren()
          remoteBypassList.hidden = message.bypassedHosts.length === 0
          for (const host of message.bypassedHosts) {
            const btn = document.createElement('button')
            btn.type = 'button'
            btn.textContent = `Revoke TLS bypass: ${host}`
            btn.onclick = () => send({ type: 'certBypass', host, allow: false })
            remoteBypassList.appendChild(btn)
          }
        }
        if (window.ReactNativeWebView)
          window.ReactNativeWebView.postMessage(
            JSON.stringify({ channel: 'dovo-browser', ...message }),
          )
        else window.parent.postMessage({ channel: 'dovo-browser', ...message }, '*')
      } else if (message.type === 'notice') {
        notice(message.message)
      } else if (message.type === 'error' || message.type === 'closed') {
        if (message.type === 'closed') {
          if (browserSessionId && message.sessionId && browserSessionId !== message.sessionId)
            return
          browserSessionEnded = !simulator
          if (window.ReactNativeWebView)
            window.ReactNativeWebView.postMessage(
              JSON.stringify({ channel: 'dovo-browser', ...message }),
            )
          else window.parent.postMessage({ channel: 'dovo-browser', ...message }, '*')
          enabled(false)
          notice(
            message.reason
              ? browserEndLabel[message.reason]
              : browserSessionEnded
                ? 'Browser session ended.'
                : message.message,
            true,
            browserSessionEnded ? 'reopen' : 'reconnect',
          )
        } else if (message.operation === 'navigation') {
          finishWait()
          notice('Could not load this page.', true, 'reload')
        } else {
          notice(message.message, true)
        }
      } else if (message.type === 'dialog') {
        discardDialog?.()
        const respond = () => {
          // A discarded dialog's queued close event can arrive after a new one opens.
          if (dialog.open) return
          dialog.removeEventListener('close', respond)
          if (socket !== next || !online) return
          send({
            type: 'dialog',
            accept: dialog.returnValue === 'accept',
            text: dialogValue.hidden ? undefined : dialogValue.value,
          })
        }
        discardDialog = () => {
          dialog.removeEventListener('close', respond)
          if (dialog.open) dialog.close()
        }
        dialogText.textContent = message.message
        dialogValue.value = message.defaultValue
        dialogValue.hidden = message.kind !== 'prompt'
        cancelDialog.hidden = message.kind === 'alert'
        dialog.returnValue = ''
        dialog.addEventListener('close', respond)
        dialog.showModal()
      } else if (message.type === 'authChallengeClosed') {
        if (activeAuthId === message.id) {
          discardAuth?.()
          discardAuth = undefined
        }
      } else if (message.type === 'authChallenge') {
        discardAuth?.()
        const challengeId = message.id
        activeAuthId = challengeId
        const respondAuth = () => {
          if (authDialog.open) return
          authDialog.removeEventListener('close', respondAuth)
          const accepted = authDialog.returnValue === 'accept'
          const username = authUsername.value
          const password = authPassword.value
          authPassword.value = ''
          authPassword.type = 'password'
          authTogglePassword.textContent = 'Show'
          authTogglePassword.setAttribute('aria-label', 'Show password')
          if (activeAuthId === challengeId) activeAuthId = undefined
          if (socket !== next || !online) return
          send(
            accepted
              ? { type: 'auth', id: challengeId, accept: true, username, password }
              : { type: 'auth', id: challengeId, accept: false },
          )
        }
        discardAuth = () => {
          authDialog.removeEventListener('close', respondAuth)
          authPassword.value = ''
          authPassword.type = 'password'
          authTogglePassword.textContent = 'Show'
          authTogglePassword.setAttribute('aria-label', 'Show password')
          if (activeAuthId === challengeId) activeAuthId = undefined
          if (authDialog.open) authDialog.close()
        }
        const schemeLabel = formatHttpAuthScheme(message.scheme)
        const targetLabel = message.port ? `${message.host}:${message.port}` : message.host
        authTitle.textContent = message.isProxy
          ? 'Proxy authentication required'
          : `Sign in to ${targetLabel}`
        authMeta.textContent = message.realm
          ? `${schemeLabel} authentication · “${message.realm}”`
          : `${schemeLabel} authentication required`
        const insecure = isPlainHttpNonLoopback(message.origin || message.url)
        authWarning.hidden = !insecure
        authWarning.textContent = insecure
          ? 'Your connection to this site is not private (HTTP). Credentials are sent unencrypted.'
          : ''
        authRetry.hidden = message.attempt <= 1
        authRetry.textContent =
          message.attempt > 1 ? 'The server rejected your previous credentials. Try again.' : ''
        if (message.attempt <= 1) authUsername.value = ''
        authPassword.value = ''
        authPassword.type = 'password'
        authTogglePassword.textContent = 'Show'
        authTogglePassword.setAttribute('aria-label', 'Show password')
        authDialog.returnValue = ''
        authDialog.addEventListener('close', respondAuth)
        authDialog.showModal()
        authUsername.focus()
      } else if (message.type === 'pdfReady') {
        const binary = atob(message.dataBase64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const blob = new Blob([bytes], { type: 'application/pdf' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = message.name
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 10_000)
        notice(`Saved ${message.name}.`)
      } else if (message.type === 'pdfError') {
        notice(message.message, true)
      } else if (message.type === 'contextMenu') {
        const pending = pendingContextMenuPoint
        if (!pending || pending.requestId !== message.requestId) return
        pendingContextMenuPoint = undefined
        contextMenu.replaceChildren()
        const addBtn = (label: string, onClick: () => void, disabled = false) => {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.role = 'menuitem'
          btn.disabled = disabled
          btn.textContent = label
          btn.onclick = () => {
            contextMenu.hidden = true
            onClick()
          }
          contextMenu.appendChild(btn)
        }
        const addSep = () => contextMenu.appendChild(document.createElement('hr'))
        if (message.editable) {
          addBtn('Paste', () => pasteFromHostClipboard())
          addBtn('Select all', () =>
            send({ type: 'key', key: `${primaryModifier ?? 'Control'}+a` }),
          )
          addSep()
        }
        if (message.linkUrl) {
          const link = message.linkUrl
          addBtn('Open link in new tab', () => send({ type: 'openTab', url: link }))
          addBtn('Copy link address', () => copyToHostClipboard(link))
          addSep()
        }
        if (message.imageUrl) {
          const img = message.imageUrl
          addBtn('Open image in new tab', () => send({ type: 'openTab', url: img }))
          addBtn('Copy image address', () => copyToHostClipboard(img))
          addSep()
        }
        if (message.selectionText) {
          const selected = message.selectionText
          addBtn('Copy', () => copyToHostClipboard(selected))
          addSep()
        }
        if (!message.editable) {
          addBtn('Paste', () => pasteFromHostClipboard())
          if (document.body.classList.contains('mobile'))
            addBtn('Show keyboard', () => setKeyboard(true, true))
          addSep()
        }
        addBtn('Back', () => send({ type: 'back' }), back.disabled)
        addBtn('Forward', () => send({ type: 'forward' }), forward.disabled)
        addBtn('Reload', () => send({ type: 'reload' }))
        addSep()
        addBtn('Save as PDF…', () => send({ type: 'printPdf', requestId: viewerUuid() }))
        if (/^https?:\/\//i.test(message.pageUrl)) {
          addBtn('View page source', () =>
            send({ type: 'openTab', url: `view-source:${message.pageUrl}` }),
          )
        }
        contextMenu.hidden = false
        const menuW = contextMenu.offsetWidth || 220
        const menuH = contextMenu.offsetHeight || 240
        contextMenu.style.left = `${Math.max(8, Math.min(pending.clientX, window.innerWidth - menuW - 8))}px`
        contextMenu.style.top = `${Math.max(8, Math.min(pending.clientY, window.innerHeight - menuH - 8))}px`
      }
    } catch {
      notice('The host sent an invalid browser response.', true)
    }
  }
}
window.addEventListener('message', (event) => {
  // Only the containing Dovo view can supply a one-use socket URL. Pages being
  // previewed are pixels, never executable content inside this document.
  if (!window.ReactNativeWebView && event.source !== window.parent) return
  const message: unknown = event.data
  if (
    !message ||
    typeof message !== 'object' ||
    !('channel' in message) ||
    message.channel !== 'dovo-browser'
  )
    return
  if (
    'type' in message &&
    message.type === 'filePickingReady' &&
    'id' in message &&
    typeof message.id === 'string'
  ) {
    uploadPicker.ready(message.id)
    return
  }
  if (
    'type' in message &&
    message.type === 'downloadResult' &&
    'id' in message &&
    typeof message.id === 'string' &&
    'requestId' in message &&
    typeof message.requestId === 'string' &&
    'message' in message &&
    typeof message.message === 'string'
  ) {
    downloads.result({ id: message.id, requestId: message.requestId, message: message.message })
    return
  }
  if ('type' in message && message.type === 'opening') {
    cancelledOpening = false
    waitForFrame('Ticket')
    return
  }
  if ('type' in message && message.type === 'appearance') {
    if ('theme' in message && (message.theme === 'light' || message.theme === 'dark'))
      document.documentElement.dataset.theme = message.theme
    return
  }
  if ('type' in message && message.type === 'presentation') {
    externalNavigation = 'externalNavigation' in message && message.externalNavigation === true
    workspaceShortcuts = 'workspaceShortcuts' in message && message.workspaceShortcuts === true
    document.body.classList.toggle('expanded', 'expanded' in message && message.expanded === true)
    renderLoadProgress()
    updateAgentBadge(undefined)
    return
  }
  if ('type' in message && message.type === 'input' && 'input' in message) {
    try {
      if (online) {
        const input = decode(remoteBrowserInputSchema, message.input)
        if (
          noticeAction === 'reload' &&
          (input.type === 'navigate' ||
            input.type === 'back' ||
            input.type === 'forward' ||
            input.type === 'reload')
        )
          notice('')
        send(input)
      }
    } catch {
      notice('Invalid browser input.', true)
    }
    return
  }
  if ('type' in message && message.type === 'certificate') {
    if (!simulator) certificate.open()
    return
  }
  if ('type' in message && message.type === 'performance') {
    const data = {
      channel: 'dovo-browser',
      type: 'performance',
      summary: performanceSummary.textContent,
      details: `${performanceSummary.textContent}\n\n${performanceDetails.textContent}`,
    }
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(data))
    else window.parent.postMessage(data, '*')
    return
  }
  if ('type' in message && message.type === 'keyboard') {
    keyboard.click()
    return
  }
  if ('type' in message && message.type === 'screenshot') {
    element('screenshot', HTMLButtonElement).click()
    return
  }
  if (
    'type' in message &&
    message.type === 'agentPointer' &&
    'x' in message &&
    'y' in message &&
    typeof message.x === 'number' &&
    typeof message.y === 'number'
  ) {
    const caption =
      'caption' in message && typeof message.caption === 'string' ? message.caption : undefined
    const show = !('visible' in message) || message.visible !== false
    showAgentPointer(message.x, message.y, caption, show)
    return
  }
  if (
    'type' in message &&
    message.type === 'beforeAfterWipe' &&
    'beforeImage' in message &&
    typeof message.beforeImage === 'string'
  ) {
    showBeforeAfterWipe(message.beforeImage)
    return
  }
  if (
    'type' in message &&
    message.type === 'snapshot' &&
    'id' in message &&
    Number.isSafeInteger(message.id)
  ) {
    let image: string | undefined
    try {
      if (!canvas.hidden && screenshotReady) image = canvas.toDataURL('image/png')
    } catch {
      // Opening a link must still work when no rendered frame can be retained.
    }
    window.parent.postMessage(
      { channel: 'dovo-browser', type: 'snapshot', id: message.id, image },
      '*',
    )
    return
  }
  if (
    'type' in message &&
    message.type === 'viewport' &&
    'preset' in message &&
    previewPresets.some((item) => item.id === message.preset)
  ) {
    presetChosen = true
    preset.value = String(message.preset)
    landscape = 'landscape' in message && message.landscape === true
    if ('safeArea' in message && typeof message.safeArea === 'boolean')
      safeAreaEnabled = message.safeArea
    fit()
    return
  }
  if (
    'type' in message &&
    message.type === 'visibility' &&
    'visible' in message &&
    typeof message.visible === 'boolean'
  ) {
    visible = message.visible
    visibilityConfigured = true
    if (online && !simulator) {
      send({ type: 'visibility', visible })
      if (!visible && waitOperation === 'Capture') finishWait()
      else if (visible && !hasFrame && currentUrl !== 'about:blank' && !waitOperation)
        waitForFrame('Capture')
    }
    return
  }
  if ('type' in message && message.type === 'reconnect') {
    reconnectBrowser()
    return
  }
  if ('type' in message && message.type === 'close') {
    element('close', HTMLButtonElement).click()
    return
  }
  if ('type' in message && message.type === 'reload') {
    if (online) reload.click()
    return
  }
  if ('type' in message && message.type === 'configure') {
    configure('device' in message ? message.device : undefined)
    // The app’s default browser viewport.
    const viewport = 'viewport' in message ? message.viewport : undefined
    if (!presetChosen && previewPresets.some((item) => item.id === viewport)) {
      preset.value = String(viewport)
      fit()
    }
    return
  }
  if (
    'type' in message &&
    message.type === 'connect' &&
    'url' in message &&
    typeof message.url === 'string'
  ) {
    try {
      configure('device' in message ? message.device : undefined)
      if (cancelledOpening) return
      controlledViewer = 'viewerControl' in message && message.viewerControl === true
      takeControl.disabled = false
      const previousSessionId =
        'previousSessionId' in message ? message.previousSessionId : undefined
      const endReason = decodeResult(
        browserEndReasonSchema,
        'previousEndReason' in message ? message.previousEndReason : undefined,
      )
      connect(
        message.url,
        typeof previousSessionId === 'string' ? previousSessionId : undefined,
        endReason.success ? endReason.data : undefined,
      )
      if ('browserLivelinessSupported' in message && message.browserLivelinessSupported === true)
        hostSupportsLiveliness = true
    } catch {
      finishWait()
      notice('Invalid host browser connection.', true)
    }
  } else if (
    'type' in message &&
    message.type === 'error' &&
    'message' in message &&
    typeof message.message === 'string'
  ) {
    enabled(false)
    // A failed ticket request during automatic recovery is retried with backoff.
    if (!retryAttempt || !scheduleReconnect())
      notice(message.message, true, browserSessionEnded ? 'reopen' : 'reconnect')
  }
})
function reconnectBrowser() {
  manualReconnect = false
  retryAttempt = 0
  cancelReconnect()
  notice(simulator ? 'Connecting to device…' : 'Connecting to host browser…')
  connectionStatus('connecting')
  bridge('reconnect')
}
reconnect.onclick = () => {
  if (noticeAction === 'reload') reload.click()
  else reconnectBrowser()
}
element('close', HTMLButtonElement).onclick = () => {
  intentionallyClosed = true
  cancelReconnect()
  bridge('close')
}
navigation.onsubmit = (event) => {
  event.preventDefault()
  if (!online || !address.value.trim()) return
  notice('')
  send({ type: 'navigate', url: address.value })
  addressEdited = false
  address.blur()
}
element('deviceButton', HTMLSelectElement).onchange = (event) => {
  const select = event.currentTarget
  if (!(select instanceof HTMLSelectElement) || !select.value) return
  send({ type: 'key', key: select.value })
  select.value = ''
}
element('home', HTMLButtonElement).onclick = () => send({ type: 'key', key: 'Home' })
back.onclick = () => {
  notice('')
  send({ type: 'back' })
}
forward.onclick = () => {
  notice('')
  send({ type: 'forward' })
}
reload.onclick = () => {
  notice('')
  if (loadProgressLoading && hostSupportsLiveliness && noticeAction !== 'reload') {
    send({ type: 'stop' })
    return
  }
  send({ type: 'reload' })
}
function position(event: { clientX: number; clientY: number }) {
  return previewPoint(canvas.getBoundingClientRect(), { width, height }, event)
}
const button = (event: PointerEvent) =>
  event.button === 2
    ? ('right' as const)
    : event.button === 1
      ? ('middle' as const)
      : ('left' as const)
function modifiers(event: PointerEvent): ('Control' | 'Meta' | 'Alt' | 'Shift')[] {
  const values: ('Control' | 'Meta' | 'Alt' | 'Shift')[] = []
  if (event.ctrlKey) values.push('Control')
  if (event.metaKey) values.push('Meta')
  if (event.altKey) values.push('Alt')
  if (event.shiftKey) values.push('Shift')
  return values
}
let lastClick: { at: number; x: number; y: number; button: string; count: 1 | 2 | 3 } | undefined
let clickCount: 1 | 2 | 3 = 1
let touch: { id: number; x: number; y: number; moved: boolean } | undefined
let move: RemoteBrowserInput | undefined
let moveFrame = 0
let moveTimer: ReturnType<typeof setTimeout> | undefined
let lastMovement = -Infinity
function flushMovement() {
  cancelAnimationFrame(moveFrame)
  clearTimeout(moveTimer)
  moveTimer = undefined
  moveFrame = 0
  if (move) {
    send(move)
    lastMovement = performance.now()
  }
  move = undefined
}
function coalesce(message: RemoteBrowserInput) {
  if (message.type === 'scroll' && move?.type === 'scroll') {
    message = {
      ...message,
      deltaX: Math.max(-4000, Math.min(4000, message.deltaX + move.deltaX)),
      deltaY: Math.max(-4000, Math.min(4000, message.deltaY + move.deltaY)),
    }
  }
  move = message
  // Browser input does not need to wait for a display refresh (up to 16.7ms at
  // 60Hz). Send the leading event immediately and coalesce only bursts within
  // 4ms. Native devices retain frame-paced gestures to avoid overloading RPC.
  if (!simulator) {
    const delay = 4 - (performance.now() - lastMovement)
    if (delay <= 0) flushMovement()
    else if (!moveTimer) moveTimer = setTimeout(flushMovement, delay)
    return
  }
  if (!moveFrame)
    moveFrame = requestAnimationFrame(() => {
      moveFrame = 0
      if (move) send(move)
      move = undefined
    })
}
let agentCursorEl: HTMLDivElement | null = null
let agentCursorRingEl: HTMLSpanElement | null = null
let agentCursorLabelEl: HTMLSpanElement | null = null
let agentCursorUpdatedAt = 0
let agentCursorFadeTimer: ReturnType<typeof setTimeout> | undefined
function hideAgentPointer() {
  clearTimeout(agentCursorFadeTimer)
  agentCursorFadeTimer = undefined
  agentCursorEl?.remove()
  agentCursorEl = null
  agentCursorRingEl = null
  agentCursorLabelEl = null
}
function scheduleAgentPointerFade() {
  clearTimeout(agentCursorFadeTimer)
  agentCursorFadeTimer = undefined
  if (!agentCursorEl) return
  const elapsed = performance.now() - agentCursorUpdatedAt
  const opacity = browserAgentPointerOpacity(elapsed, ownsInput)
  if (opacity <= 0) {
    hideAgentPointer()
    return
  }
  agentCursorEl.style.opacity = String(opacity)
  const nextDelay =
    elapsed < 700 ? Math.max(40, 700 - elapsed + 10) : Math.max(100, 5000 - elapsed + 20)
  agentCursorFadeTimer = setTimeout(scheduleAgentPointerFade, nextDelay)
}
function showAgentPointer(x: number, y: number, caption?: string, show = true, clicked = false) {
  if (!show) {
    hideAgentPointer()
    return
  }
  if (!agentCursorEl) {
    agentCursorEl = document.createElement('div')
    agentCursorEl.className = 'dovo-agent-cursor'
    const arrowWrap = document.createElement('span')
    arrowWrap.className = 'dovo-agent-cursor-arrow'
    arrowWrap.innerHTML =
      '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 3l14 7.5-6.2 1.8L9.6 19 4 3z" fill="var(--accent)" stroke="var(--bg)" stroke-width="1.6" stroke-linejoin="round"/></svg>'
    agentCursorRingEl = document.createElement('span')
    agentCursorRingEl.className = 'dovo-agent-cursor-ring'
    arrowWrap.appendChild(agentCursorRingEl)
    agentCursorLabelEl = document.createElement('span')
    agentCursorLabelEl.className = 'dovo-agent-cursor-label'
    agentCursorLabelEl.hidden = true
    agentCursorEl.append(arrowWrap, agentCursorLabelEl)
    document.body.appendChild(agentCursorEl)
  }
  const rect = canvas.getBoundingClientRect()
  const left = rect.left + (width ? (x / width) * rect.width : x)
  const top = rect.top + (height ? (y / height) * rect.height : y)
  agentCursorEl.style.left = `${left}px`
  agentCursorEl.style.top = `${top}px`
  agentCursorEl.style.opacity = '1'
  if (agentCursorLabelEl) {
    agentCursorLabelEl.textContent = caption ?? ''
    agentCursorLabelEl.hidden = !caption
  }
  if (clicked && agentCursorRingEl && !reducedMotionQuery.matches) {
    agentCursorRingEl.classList.remove('ping')
    agentCursorRingEl.getBoundingClientRect()
    agentCursorRingEl.classList.add('ping')
  }
  agentCursorUpdatedAt = performance.now()
  scheduleAgentPointerFade()
}

let wipeOverlayEl: HTMLDivElement | null = null
let wipeTimer: ReturnType<typeof setTimeout> | undefined
function clearBeforeAfterWipe() {
  if (wipeTimer) clearTimeout(wipeTimer)
  wipeTimer = undefined
  wipeOverlayEl?.remove()
  wipeOverlayEl = null
}
function showBeforeAfterWipe(beforeImage: string) {
  clearBeforeAfterWipe()
  const overlay = document.createElement('div')
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:45;pointer-events:none;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding-bottom:14px;'
  const img = document.createElement('img')
  img.src = beforeImage
  img.style.cssText =
    'position:fixed;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;clip-path:inset(0 50% 0 0);'
  const bar = document.createElement('div')
  bar.style.cssText =
    'pointer-events:auto;display:flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;background:rgba(15,23,42,0.92);color:#f8fafc;font:12px system-ui,sans-serif;border:1px solid rgba(255,255,255,0.16);'
  const label = document.createElement('span')
  label.textContent = 'Changed by agent · drag to compare'
  const slider = document.createElement('input')
  slider.type = 'range'
  slider.min = '0'
  slider.max = '100'
  slider.value = '50'
  slider.oninput = () => {
    img.style.clipPath = `inset(0 ${100 - Number(slider.value)}% 0 0)`
  }
  const dismiss = document.createElement('button')
  dismiss.type = 'button'
  dismiss.textContent = '×'
  dismiss.style.cssText =
    'background:none;border:none;color:#cbd5e1;cursor:pointer;font-size:15px;padding:0 2px;'
  dismiss.onclick = clearBeforeAfterWipe
  bar.append(label, slider, dismiss)
  overlay.append(img, bar)
  document.body.appendChild(overlay)
  wipeOverlayEl = overlay
  wipeTimer = setTimeout(clearBeforeAfterWipe, 8000)
}
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && wipeOverlayEl) clearBeforeAfterWipe()
})

const multiTouch = new Map<number, { x: number; y: number }>()
let twoFingerStart: { cx: number; dist: number } | null = null
let longPressTimer: ReturnType<typeof setTimeout> | undefined
let longPressOrigin: { pointerId: number; clientX: number; clientY: number } | undefined
let longPressTriggered = false
function cancelLongPress() {
  if (longPressTimer) clearTimeout(longPressTimer)
  longPressTimer = undefined
  longPressOrigin = undefined
}
function requestContextMenu(clientX: number, clientY: number, pt: { x: number; y: number }) {
  const requestId = viewerUuid()
  pendingContextMenuPoint = { requestId, clientX, clientY }
  send({ type: 'contextMenuHitTest', requestId, ...pt })
}

canvas.onpointerdown = (event) => {
  if (agentCursorEl) {
    hideAgentPointer()
    window.parent.postMessage({ channel: 'dovo-browser', type: 'humanTakeover' }, '*')
  }
  if (!online) return
  // Support mouse thumb Back (3) and Forward (4) buttons on streamed browser pages.
  if (!simulator && event.pointerType === 'mouse' && (event.button === 3 || event.button === 4)) {
    event.preventDefault()
    send({ type: event.button === 3 ? 'back' : 'forward' })
    return
  }
  if (event.altKey && !simulator) {
    event.preventDefault()
    const pt = position(event)
    window.parent.postMessage({ channel: 'dovo-browser', type: 'pointInspect', ...pt }, '*')
    return
  }
  if (event.pointerType === 'touch' && !simulator) {
    multiTouch.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (multiTouch.size === 2) {
      cancelLongPress()
      twoFingerZoomed = false
      const [a, b] = [...multiTouch.values()]
      twoFingerStart = {
        cx: (a!.x + b!.x) / 2,
        dist: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)),
      }
      return
    }
  }
  if (activePointer !== undefined) return
  activePointer = event.pointerId
  pointerPosition = { clientX: event.clientX, clientY: event.clientY }
  flushMovement()
  canvas.setPointerCapture(event.pointerId)
  // Avoid stealing focus from the virtual keyboard input on touch so typing/scrolling stays smooth.
  if (event.pointerType !== 'touch' || !keyboardOpen) canvas.focus({ preventScroll: true })
  if (!simulator && event.pointerType === 'touch') keyboardGestureUntil = performance.now() + 2000
  const point = position(event)
  if (!simulator && event.pointerType === 'touch' && multiTouch.size <= 1) {
    cancelLongPress()
    longPressTriggered = false
    const downClientX = event.clientX
    const downClientY = event.clientY
    const downPoint = point
    longPressOrigin = { pointerId: event.pointerId, clientX: downClientX, clientY: downClientY }
    longPressTimer = setTimeout(() => {
      longPressTimer = undefined
      if (activePointer !== event.pointerId || !online) return
      longPressTriggered = true
      if (touch?.id === event.pointerId) touch.moved = true
      if (nativeTouch) {
        send({
          type: 'pointer',
          phase: 'up',
          button: 'left',
          pointerType: 'touch',
          ...downPoint,
        })
      }
      requestContextMenu(downClientX, downClientY, downPoint)
    }, 480)
  }
  clickCount =
    lastClick &&
    performance.now() - lastClick.at < 500 &&
    Math.hypot(point.x - lastClick.x, point.y - lastClick.y) < 5 &&
    lastClick.button === button(event)
      ? lastClick.count === 1
        ? 2
        : lastClick.count === 2
          ? 3
          : 1
      : 1
  lastClick = { at: performance.now(), ...point, button: button(event), count: clickCount }
  if (event.pointerType === 'touch' && !simulator && !nativeTouch)
    touch = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  else
    send({
      type: 'pointer',
      phase: 'down',
      button: button(event),
      pointerType: event.pointerType === 'touch' ? 'touch' : 'mouse',
      clickCount,
      modifiers: modifiers(event),
      ...position(event),
    })
}
function movePointer(event: PointerEvent) {
  if (event.pointerType === 'touch' && !simulator && multiTouch.has(event.pointerId)) {
    multiTouch.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (multiTouch.size === 2 && twoFingerStart) {
      const [a, b] = [...multiTouch.values()]
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      const ratio = dist / Math.max(1, twoFingerStart.dist)
      if (ratio >= 1.15) {
        send({ type: 'zoom', direction: 'in' })
        twoFingerStart = { cx: (a!.x + b!.x) / 2, dist: Math.max(1, dist) }
        twoFingerZoomed = true
      } else if (ratio <= 0.87) {
        send({ type: 'zoom', direction: 'out' })
        twoFingerStart = { cx: (a!.x + b!.x) / 2, dist: Math.max(1, dist) }
        twoFingerZoomed = true
      }
      return
    }
  }
  if (!online || (activePointer !== undefined && activePointer !== event.pointerId)) return
  if ((simulator || event.pointerType === 'touch') && activePointer === undefined) return
  if (
    longPressOrigin?.pointerId === event.pointerId &&
    Math.hypot(event.clientX - longPressOrigin.clientX, event.clientY - longPressOrigin.clientY) >
      10
  ) {
    cancelLongPress()
  }
  pointerPosition = { clientX: event.clientX, clientY: event.clientY }
  if (
    !simulator &&
    !nativeTouch &&
    event.pointerType === 'touch' &&
    touch?.id === event.pointerId
  ) {
    const dx = touch.x - event.clientX,
      dy = touch.y - event.clientY
    if (touch.moved || Math.abs(dx) + Math.abs(dy) > 5) {
      touch.moved = true
      const rect = canvas.getBoundingClientRect()
      coalesce({
        type: 'scroll',
        ...position(event),
        deltaX: Math.max(-4000, Math.min(4000, (dx * width) / rect.width)),
        deltaY: Math.max(-4000, Math.min(4000, (dy * height) / rect.height)),
      })
      touch.x = event.clientX
      touch.y = event.clientY
    }
  } else if (simulator || nativeTouch || event.pointerType !== 'touch')
    coalesce({
      type: 'pointer',
      phase: 'move',
      button: button(event),
      pointerType: event.pointerType === 'touch' ? 'touch' : 'mouse',
      modifiers: modifiers(event),
      ...position(event),
    })
}
canvas.onpointermove = movePointer
canvas.onpointerup = (event) => {
  if (multiTouch.has(event.pointerId)) {
    if (multiTouch.size === 2 && twoFingerStart) {
      multiTouch.set(event.pointerId, { x: event.clientX, y: event.clientY })
      const [a, b] = [...multiTouch.values()]
      const cx = (a!.x + b!.x) / 2
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      const dx = cx - twoFingerStart.cx
      const dDist = dist - twoFingerStart.dist
      if (!twoFingerZoomed && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dDist)) {
        send({ type: dx > 0 ? 'back' : 'forward' })
      } else if (!twoFingerZoomed && Math.abs(dDist) > 36) {
        send({ type: 'zoom', direction: dDist > 0 ? 'in' : 'out' })
      } else if (!twoFingerZoomed && Math.abs(dx) <= 24 && Math.abs(dDist) <= 24) {
        const now = performance.now()
        if (now - lastTwoFingerTapAt < 450) {
          send({ type: 'zoom', direction: 'reset' })
          lastTwoFingerTapAt = 0
        } else {
          lastTwoFingerTapAt = now
        }
      }
      twoFingerStart = null
      twoFingerZoomed = false
    }
    multiTouch.delete(event.pointerId)
  }
  if (!online || activePointer !== event.pointerId) return
  const wasLongPress = longPressTriggered
  const movedDuringTouch =
    (touch?.id === event.pointerId && touch.moved) ||
    (longPressOrigin?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - longPressOrigin.clientX, event.clientY - longPressOrigin.clientY) >
        10)
  cancelLongPress()
  longPressTriggered = false
  if (wasLongPress) {
    activePointer = undefined
    pointerPosition = undefined
    touch = undefined
    return
  }
  // WebKit may deliver the final position only on release, especially for fast flicks.
  // Chromium touchEnd contains no coordinates, so forward that movement first.
  if (pointerPosition?.clientX !== event.clientX || pointerPosition?.clientY !== event.clientY)
    movePointer(event)
  activePointer = undefined
  pointerPosition = undefined
  flushMovement()
  if (event.pointerType === 'touch' && !simulator && !movedDuringTouch) {
    if (clickCount === 2 && Math.abs(currentZoomFactor - 1) > 0.01) {
      send({ type: 'zoom', direction: 'reset' })
    }
    keyboardGestureUntil = performance.now() + 2000
    if (keyboardOpen && !keyboardManual) pendingTapBlurCheck = true
  }
  if (event.pointerType === 'touch' && !simulator && !nativeTouch) {
    if (touch?.id === event.pointerId && !touch.moved) {
      send({ type: 'pointer', phase: 'down', button: 'left', ...position(event) })
      send({ type: 'pointer', phase: 'up', button: 'left', ...position(event) })
    }
    touch = undefined
  } else
    send({
      type: 'pointer',
      phase: 'up',
      button: button(event),
      pointerType: event.pointerType === 'touch' ? 'touch' : 'mouse',
      clickCount,
      modifiers: modifiers(event),
      ...position(event),
    })
}
function cancelPointer(event: PointerEvent) {
  multiTouch.delete(event.pointerId)
  if (multiTouch.size < 2) twoFingerStart = null
  if (activePointer !== event.pointerId) return
  cancelLongPress()
  const wasLongPress = longPressTriggered
  longPressTriggered = false
  activePointer = undefined
  cancelAnimationFrame(moveFrame)
  clearTimeout(moveTimer)
  moveTimer = undefined
  moveFrame = 0
  move = undefined
  touch = undefined
  if (!wasLongPress)
    send({
      type: 'pointer',
      phase: 'up',
      button: button(event),
      pointerType: event.pointerType === 'touch' ? 'touch' : 'mouse',
      ...position(pointerPosition ?? event),
    })
  pointerPosition = undefined
}
canvas.onpointercancel = cancelPointer
// Losing capture must release the host and clear the local pointer lock. Otherwise
// every later swipe is ignored until the viewer reconnects.
canvas.onlostpointercapture = cancelPointer
canvas.oncontextmenu = (event) => {
  event.preventDefault()
  if (simulator || !online) return
  if (event.shiftKey) return
  requestContextMenu(event.clientX, event.clientY, position(event))
}
canvas.addEventListener('auxclick', (event) => {
  if (!simulator && (event.button === 3 || event.button === 4)) event.preventDefault()
})
viewport.addEventListener('dragover', (event) => {
  if (simulator || !online || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  dropOverlay.hidden = false
})
viewport.addEventListener('dragleave', (event) => {
  if (event.target === viewport || !viewport.contains(event.relatedTarget as Node | null))
    dropOverlay.hidden = true
})
viewport.addEventListener('drop', (event) => {
  dropOverlay.hidden = true
  if (simulator || !online) return
  const dropped = [...(event.dataTransfer?.files ?? [])].slice(0, 5)
  if (!dropped.length) return
  event.preventDefault()
  const pt = position(event)
  void (async () => {
    try {
      const files: { name: string; mimeType: string; dataBase64: string }[] = []
      for (const file of dropped) {
        if (file.size > 10 * 1024 * 1024)
          throw new Error(`${file.name} exceeds the 10 MB drag-and-drop upload limit.`)
        const buf = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (let i = 0; i < buf.length; i += 0x8000)
          binary += String.fromCharCode(...buf.subarray(i, i + 0x8000))
        files.push({
          name: file.name || 'file',
          mimeType: file.type || 'application/octet-stream',
          dataBase64: btoa(binary),
        })
      }
      send({ type: 'fileDrop', ...pt, files })
      notice(`Dropped ${files.length} file(s) onto page.`)
    } catch (cause) {
      notice(cause instanceof Error ? cause.message : String(cause), true)
    }
  })()
})
canvas.onpointerleave = () => {
  linkPreview.hidden = true
}
canvas.onpointerenter = () => {
  linkPreview.hidden = !linkPreview.textContent
}
canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault()
    const multiplier = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? height : 1
    coalesce({
      type: 'scroll',
      ...position(event),
      deltaX: Math.max(-4000, Math.min(4000, event.deltaX * multiplier)),
      deltaY: Math.max(-4000, Math.min(4000, event.deltaY * multiplier)),
    })
  },
  { passive: false },
)
const keys = new Set([
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])
function keydown(event: KeyboardEvent) {
  if (event.isComposing || !online) return
  lastKeyInputAt = performance.now()
  pendingTapBlurCheck = false
  // Let the client generate its paste event. Forwarding the shortcut would paste
  // the host's clipboard instead of the text the user explicitly chose here.
  if (
    ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'v') ||
    (event.shiftKey && event.key === 'Insert')
  )
    return
  if (
    keys.has(event.key) ||
    ((event.metaKey || event.ctrlKey || event.altKey) && event.key.length === 1)
  ) {
    event.preventDefault()
    const modifiers = [
      event.ctrlKey &&
        (primaryModifier === 'Meta' && !/Mac|iPhone|iPad/.test(navigator.platform)
          ? 'Meta'
          : 'Control'),
      event.metaKey && (primaryModifier ?? 'Meta'),
      event.altKey && 'Alt',
      event.shiftKey && 'Shift',
    ].filter(Boolean)
    send({ type: 'key', key: [...new Set(modifiers), event.key].join('+') })
  } else if (event.target === canvas && event.key.length === 1) {
    event.preventDefault()
    send({ type: 'text', text: event.key })
  }
}
canvas.onkeydown = keydown
editor.onkeydown = keydown
function handlePaste(event: ClipboardEvent) {
  if (!online) return
  const text = event.clipboardData?.getData('text/plain')
  if (text) {
    event.preventDefault()
    lastKeyInputAt = performance.now()
    pendingTapBlurCheck = false
    send({ type: 'text', text: text.slice(0, 16000) })
  }
}
canvas.onpaste = handlePaste
editor.onpaste = handlePaste
document.addEventListener('paste', (event) => {
  if (
    event.defaultPrevented ||
    event.target === address ||
    event.target === dialogValue ||
    event.target === authUsername ||
    event.target === authPassword
  )
    return
  handlePaste(event)
})
function setKeyboard(open: boolean, manual = false) {
  keyboardOpen = open
  keyboardManual = open ? manual : false
  pendingTapBlurCheck = false
  keyboard.setAttribute('aria-pressed', String(open))
  if (open) {
    editor.value = sentinel
    editor.focus({ preventScroll: true })
    editor.setSelectionRange(1, 1)
  } else editor.blur()
}
keyboard.onclick = () => setKeyboard(!keyboardOpen, !keyboardOpen)
editor.addEventListener('beforeinput', (event) => {
  if (composing || event.isComposing) return
  lastKeyInputAt = performance.now()
  pendingTapBlurCheck = false
  if (event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward') {
    handledBeforeInputDelete = true
    event.preventDefault()
    send({ type: 'key', key: event.inputType === 'deleteContentBackward' ? 'Backspace' : 'Delete' })
  } else if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') {
    event.preventDefault()
    send({ type: 'key', key: 'Enter' })
  } else if (event.inputType === 'insertFromPaste' && event.data) {
    event.preventDefault()
    send({ type: 'text', text: event.data.slice(0, 16000) })
  }
})
function inputText() {
  if (composing) return
  lastKeyInputAt = performance.now()
  pendingTapBlurCheck = false
  const raw = editor.value
  const text = raw.replaceAll(sentinel, '')
  if (text) send({ type: 'text', text: text.slice(0, 16000) })
  else if (raw === '' && !handledBeforeInputDelete) send({ type: 'key', key: 'Backspace' })
  handledBeforeInputDelete = false
  editor.value = sentinel
  if (document.activeElement === editor) editor.setSelectionRange(1, 1)
}
editor.oninput = inputText
editor.addEventListener('compositionstart', () => {
  composing = true
  lastKeyInputAt = performance.now()
  pendingTapBlurCheck = false
})
editor.addEventListener('compositionend', () => {
  composing = false
  inputText()
})
editor.onblur = () => {
  keyboardOpen = false
  keyboardManual = false
  keyboard.setAttribute('aria-pressed', 'false')
}
function suspend() {
  cancelReconnect()
  // Disconnect synchronously so suspended documents cannot accept stale input.
  const previous = socket
  socket = undefined
  enabled(false)
  previous?.close()
}
window.addEventListener('pagehide', suspend)
// Backgrounding disconnects the stream; the app obtains a fresh one-use ticket on return.
document.addEventListener('visibilitychange', () => {
  if (window.ReactNativeWebView) return
  if (document.hidden) suspend()
  else if (!online && !intentionallyClosed && !manualReconnect && !browserSessionEnded)
    bridge('reconnect')
})
enabled(false)
connectionStatus('connecting')
bridge('ready')
