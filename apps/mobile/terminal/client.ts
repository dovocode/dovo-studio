declare global {
  interface Window {
    ReactNativeWebView: { postMessage(message: string): void }
    setTerminalTheme(colors: MobileTerminalTheme): void
    pasteTerminal(text: string, attempt: number): void
    setTerminalFont(family: string, size: number): void
    setTerminalReadOnly(readOnly: boolean): void
    connectTerminal(url: string, attempt: number): void
    disconnectTerminal(attempt: number | undefined): void
  }
}
import { fontStack, nerdFontFamily, systemMonoFont } from '@dovo/studio-core/fonts'
import { startSocketHeartbeat, terminalInputFrames } from '@dovo/client-runtime'
import type { MobileTerminalTheme } from '../src/terminal/terminal-theme'
import {
  terminalKeys,
  applyModifiers,
  toggleModifier,
  noModifiers,
} from '../../../packages/terminal/src/native/terminal-keys'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
const terminal = new Terminal({
  fontSize: 12,
  fontFamily: systemMonoFont,
  scrollback: 2000,
})
const fit = new FitAddon()
terminal.loadAddon(fit)
const root = document.getElementById('terminal')
const controls = document.getElementById('keys')
if (!root || !controls) throw new Error('Terminal document is incomplete')
const style = document.createElement('style')
style.textContent = `
  html,body { background:var(--terminal); color:var(--text); }
  #terminal { position:relative }
  #keys { padding:4px; gap:5px; background:var(--surface); border-top:1px solid var(--border); scrollbar-width:none }
  #keys::-webkit-scrollbar { display:none }
  #keys button, #jump {
    border:1px solid var(--border); border-radius:10px; padding:0 9px;
    background:var(--elevated); color:var(--text); font:600 13px system-ui;
    min-height:40px; min-width:42px; touch-action:manipulation;
  }
  #keys button:active, #jump:active { transform:scale(.96); background:var(--selection) }
  #keys button:disabled { color:var(--muted); opacity:1 }
  #keys button[aria-pressed=true] { border-color:var(--accent); color:var(--accent); background:var(--selection) }
  #keys button[data-locked=true] { background:var(--action); color:var(--onAccent); text-decoration:underline }
  #keys button[data-keyboard] { position:sticky; right:0; font-size:18px; outline:4px solid var(--surface) }
  #jump { position:absolute; bottom:10px; right:12px; z-index:10; border-radius:22px; background:var(--action); color:var(--onAccent); padding:0 14px }
  #jump:disabled { opacity:0; transform:translateY(6px); pointer-events:none }
  @media (prefers-reduced-motion:no-preference) { #jump { transition:opacity .15s,transform .15s } }
`
document.head.appendChild(style)
terminal.open(root)
window.setTerminalTheme = ({ theme, chrome }) => {
  const { background, foreground, cursorColor, selectionBackground, selectionForeground, palette } =
    theme
  const [
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  ] = palette
  terminal.options.theme = {
    background,
    foreground,
    cursor: cursorColor,
    cursorAccent: background,
    selectionBackground,
    selectionForeground,
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack,
    brightRed,
    brightGreen,
    brightYellow,
    brightBlue,
    brightMagenta,
    brightCyan,
    brightWhite,
  }
  for (const [name, value] of Object.entries({ terminal: background, ...chrome }))
    document.documentElement.style.setProperty(`--${name}`, value)
}
const post = (message: object) => window.ReactNativeWebView.postMessage(JSON.stringify(message))
const jump = document.createElement('button')
jump.id = 'jump'
jump.textContent = '↓ Jump to bottom'
jump.setAttribute('aria-label', 'Jump to bottom')
jump.disabled = true
jump.setAttribute('aria-hidden', 'true')
jump.addEventListener('mousedown', (event) => event.preventDefault())
jump.addEventListener('click', () => {
  terminal.scrollToBottom()
  updateJump()
  post({ type: 'haptic' })
})
root.appendChild(jump)
function updateJump() {
  const { viewportY, baseY } = terminal.buffer.active
  const atBottom = viewportY >= baseY
  if (jump.disabled !== atBottom) {
    jump.disabled = atBottom
    jump.setAttribute('aria-hidden', String(atBottom))
  }
}
terminal.onScroll(updateJump)
terminal.onWriteParsed(updateJump)
let socket: WebSocket | undefined
let readOnly = false
let heartbeat: ReturnType<typeof startSocketHeartbeat> | undefined
const resize = () => {
  fit.fit()
  if (socket?.readyState === WebSocket.OPEN)
    socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }))
}
let fontRevision = 0
window.setTerminalFont = (family, size) => {
  if (
    (family !== '' && family !== nerdFontFamily) ||
    !Number.isInteger(size) ||
    size < 8 ||
    size > 32
  )
    return
  const revision = ++fontRevision
  const stack = fontStack(family, systemMonoFont)
  void Promise.all([
    document.fonts.load(`400 ${size}px ${stack}`),
    document.fonts.load(`700 ${size}px ${stack}`),
  ])
    .then(() => {
      if (revision !== fontRevision) return
      terminal.options.fontFamily = stack
      terminal.options.fontSize = size
      resize()
      terminal.refresh(0, terminal.rows - 1)
    })
    .catch((error: unknown) => {
      if (revision === fontRevision)
        window.ReactNativeWebView.postMessage(
          JSON.stringify({ error: `Could not load terminal font: ${String(error)}` }),
        )
    })
}
new ResizeObserver(resize).observe(root)
let keys = noModifiers
let composing = false
let compositionRevision = 0
let pasting = false
const modifierButtons = new Map<keyof typeof keys, HTMLButtonElement>()
const updateModifiers = (next: typeof keys) => {
  if (next === keys) return
  keys = next
  for (const [name, button] of modifierButtons) {
    const value = keys[name]
    button.setAttribute('aria-pressed', String(value !== 'off'))
    button.setAttribute('data-locked', String(value === 'locked'))
    button.setAttribute('aria-label', value === 'locked' ? `${name} locked` : name)
  }
}
const clearModifiers = () => updateModifiers(noModifiers)

function sanitizePaste(text: string) {
  // A removed marker can join two halves of another end marker.
  if (!text.includes('\x1b[201~') && !text.includes('\x9b201~')) return text
  let clean = ''
  for (const char of text) {
    clean += char
    if (char === '~') {
      if (clean.endsWith('\x1b[201~')) clean = clean.slice(0, -6)
      else if (clean.endsWith('\x9b201~')) clean = clean.slice(0, -5)
    }
  }
  return clean
}
const sendInput = (data: string) => {
  if (readOnly || awaitingReplay || socket?.readyState !== WebSocket.OPEN) return
  const bracketed =
    terminal.modes.bracketedPasteMode && data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~')
  if (bracketed) data = '\x1b[200~' + sanitizePaste(data.slice(6, -6)) + '\x1b[201~'
  else if (pasting) data = sanitizePaste(data)
  else if (!composing) {
    const next = applyModifiers(data, keys)
    data = next.data
    updateModifiers(next.keys)
  }
  for (const frame of terminalInputFrames(data, bracketed || pasting))
    socket.send(JSON.stringify(frame))
}
terminal.onData(sendInput)
window.pasteTerminal = (text, attempt) => {
  if (
    attempt !== currentAttempt ||
    readOnly ||
    awaitingReplay ||
    socket?.readyState !== WebSocket.OPEN
  )
    return
  pasting = true
  try {
    terminal.paste(text)
  } finally {
    pasting = false
  }
}
terminal.textarea?.addEventListener('compositionstart', () => {
  compositionRevision++
  composing = true
})
terminal.textarea?.addEventListener('compositionend', () => {
  const revision = compositionRevision
  setTimeout(() => {
    if (revision === compositionRevision) composing = false
  }, 0)
})
root.addEventListener(
  'paste',
  () => {
    pasting = true
    queueMicrotask(() => {
      pasting = false
    })
  },
  true,
)
const buttons: HTMLButtonElement[] = []
function addButton(title: string, label: string, press: () => void) {
  const button = document.createElement('button')
  button.textContent = title
  button.setAttribute('aria-label', label)
  button.disabled = true
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', () => {
    post({ type: 'haptic' })
    press()
  })
  controls!.appendChild(button)
  buttons.push(button)
  return button
}
for (const [title, data] of terminalKeys) {
  const button = addButton(title, title, () => {
    if (data === null) updateModifiers(toggleModifier(keys, title, Date.now()))
    else sendInput(data)
  })
  if (data === null) {
    modifierButtons.set(title, button)
    button.setAttribute('aria-pressed', 'false')
  }
}
const copy = addButton('Copy', 'Copy terminal selection', () =>
  post({ type: 'copy', text: terminal.getSelection() }),
)
terminal.onSelectionChange(() => {
  copy.disabled = !terminal.hasSelection()
})
addButton('Paste', 'Paste into terminal', () => post({ type: 'paste', attempt: currentAttempt }))
let focused = false
const keyboard = addButton('⌨', 'Show terminal keyboard', () =>
  focused ? terminal.blur() : terminal.focus(),
)
keyboard.setAttribute('data-keyboard', 'true')
function setFocused(value: boolean) {
  focused = value
  keyboard.textContent = value ? '⌄' : '⌨'
  keyboard.setAttribute('aria-label', value ? 'Hide terminal keyboard' : 'Show terminal keyboard')
}
terminal.textarea?.addEventListener('focus', () => setFocused(true))
terminal.textarea?.addEventListener('blur', () => setFocused(false))
terminal.textarea?.setAttribute('aria-label', 'Terminal input')
function updateButtons(connected: boolean) {
  for (const button of buttons) {
    if (button === copy) {
      button.disabled = !terminal.hasSelection()
      continue
    }
    button.disabled = readOnly || !connected
  }
}
window.setTerminalReadOnly = (value) => {
  readOnly = value
  controls.setAttribute('data-readonly', String(value))
  terminal.options.disableStdin = value
  if (value) {
    terminal.blur()
    clearModifiers()
  }
  updateButtons(!awaitingReplay && socket?.readyState === WebSocket.OPEN)
}
let currentAttempt: number | undefined
let savedViewport: { line: number; follow: boolean } | undefined
let awaitingReplay = false
window.disconnectTerminal = (attempt) => {
  if (attempt !== currentAttempt || !socket) return
  if (!awaitingReplay) {
    const buffer = terminal.buffer.active
    savedViewport = { line: buffer.viewportY, follow: buffer.viewportY === buffer.baseY }
  }
  heartbeat?.stop()
  heartbeat = undefined
  clearModifiers()
  socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
  socket.close()
  socket = undefined
  updateButtons(false)
}
window.connectTerminal = (url, attempt) => {
  window.disconnectTerminal(currentAttempt)
  currentAttempt = attempt
  socket = new WebSocket(url)
  socket.binaryType = 'arraybuffer'
  const current = socket
  awaitingReplay = true
  let replayReceived = false
  socket.onopen = () => {
    resize()
    heartbeat = startSocketHeartbeat(
      (message) => current.send(message),
      () => {
        window.disconnectTerminal(attempt)
        window.ReactNativeWebView.postMessage(
          JSON.stringify({ error: 'Terminal stopped responding.', attempt }),
        )
      },
    )
  }
  socket.onmessage = (event) => {
    if (typeof event.data === 'string') {
      // The first text frame is history. xterm emits its replies before the write
      // callback. Keep live chunks in parser order, even across a split query.
      if (replayReceived) return terminal.write(event.data)
      replayReceived = true
      terminal.reset()
      terminal.write(event.data, () => {
        if (currentAttempt !== attempt || socket !== current) return
        awaitingReplay = false
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'connected', attempt }))
        updateButtons(true)
        if (savedViewport?.follow) terminal.scrollToBottom()
        else if (savedViewport)
          terminal.scrollToLine(Math.min(savedViewport.line, terminal.buffer.active.baseY))
        savedViewport = undefined
        updateJump()
      })
    } else heartbeat?.receive(event.data)
  }
  socket.onclose = (event) => {
    heartbeat?.stop()
    clearModifiers()
    updateButtons(false)
    window.ReactNativeWebView.postMessage(
      JSON.stringify({ error: event.reason || 'Terminal disconnected.', attempt }),
    )
  }
  socket.onerror = () => {
    heartbeat?.stop()
    clearModifiers()
    updateButtons(false)
    window.ReactNativeWebView.postMessage(
      JSON.stringify({ error: 'Terminal connection failed.', attempt }),
    )
  }
}

window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ready' }))
