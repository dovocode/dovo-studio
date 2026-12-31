import {
  terminalKeys,
  applyModifiers,
  toggleModifier,
  noModifiers,
} from '../../../../packages/terminal/src/native/terminal-keys'
import { mobileTerminalTheme, type MobileTerminalTheme } from './terminal-theme'
import { Terminal as Xterm, type ITheme } from '@xterm/xterm'
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { fontStack, nerdFontFamily, systemMonoFont } from '@dovo/studio-core/fonts'
import { terminalInputFrames, startSocketHeartbeat } from '@dovo/client-runtime'
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function fixture(parser?: Xterm) {
  const messages: Array<{ type?: string; error?: string; attempt?: number }> = []
  const sockets: Socket[] = []
  let input: (text: string) => void = () => {}
  let onScroll = () => {}
  let resets = 0
  let fits = 0
  const modes = { bracketedPasteMode: true }
  const buffer = { active: { viewportY: 0, baseY: 0 } }
  const writes: Array<() => void> = []
  class Element {
    textContent = ''
    id = ''
    appendChild(child: Element) {
      buttons.push(child)
    }
    disabled = false
    style = { background: '' }
    attributes: Record<string, string> = {}
    listeners: Record<string, () => void> = {}
    setAttribute(name: string, value: string) {
      this.attributes[name] = value
    }
    addEventListener(name: string, listener: () => void) {
      this.listeners[name] = listener
    }
    click() {
      if (!this.disabled) this.listeners.click?.()
    }
  }
  const buttons: Element[] = []
  const textarea = new Element()
  const root = new Element()
  const controls = {
    setAttribute() {},
    appendChild(element: Element) {
      buttons.push(element)
    },
  }
  const variables: Record<string, string> = {}
  const options: { fontFamily: string; fontSize: number; theme?: ITheme } = {
    fontFamily: systemMonoFont,
    fontSize: 12,
  }
  const loads: Array<{ font: string; resolve: () => void; reject: (error: Error) => void }> = []
  class Socket {
    static OPEN = 1
    readyState = 0
    onopen: (() => void) | null = null
    onclose: ((event: { reason: string }) => void) | null = null
    onerror: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    sent: string[] = []
    closed = false
    constructor(readonly url: string) {
      sockets.push(this)
    }
    send(text: string) {
      this.sent.push(text)
    }
    close() {
      this.closed = true
    }
  }
  const window = {
    setTerminalTheme: (_theme: MobileTerminalTheme) => {},
    pasteTerminal: (_text: string, _attempt: number) => {},
    setTerminalReadOnly: (_value: boolean) => {},
    setTerminalFont: (_family: string, _size: number) => {},
    connectTerminal: (_url: string, _attempt: number) => {},
    disconnectTerminal: (_attempt: number) => {},
    ReactNativeWebView: {
      postMessage: (text: string) => {
        messages.push(JSON.parse(text))
      },
    },
  }
  // Execute the actual WebView entry with only its browser/xterm boundary replaced.
  const source = stripTypeScriptTypes(
    readFileSync(new URL('../../terminal/client.ts', import.meta.url), 'utf8'),
  ).replace(/^import [^'"]+from ['"][^'"]+['"]\n/gm, '')
  runInNewContext(source, {
    window,
    startSocketHeartbeat,
    terminalKeys,
    applyModifiers,
    toggleModifier,
    noModifiers,
    Date,
    terminalInputFrames,
    fontStack,
    nerdFontFamily,
    systemMonoFont,
    setTimeout,
    queueMicrotask,
    WebSocket: Socket,
    Terminal: class {
      textarea = textarea
      options = options
      refresh() {}
      cols = 80
      rows = 24
      modes = modes
      buffer = buffer
      loadAddon() {}
      open() {}
      onScroll(listener: () => void) {
        onScroll = listener
      }
      onWriteParsed() {}
      onSelectionChange() {}
      hasSelection() {
        return true
      }
      focus() {
        textarea.listeners.focus()
      }
      blur() {
        textarea.listeners.blur()
      }
      getSelection() {
        return 'selected output'
      }
      paste(text: string) {
        input(modes.bracketedPasteMode ? '\x1b[200~' + text + '\x1b[201~' : text)
      }
      onData(listener: typeof input) {
        input = listener
        parser?.onData(listener)
      }
      reset() {
        resets++
        parser?.reset()
      }
      write(data: string, callback?: () => void) {
        if (parser) parser.write(data, callback)
        else if (callback) writes.push(callback)
      }
      scrollToLine(line: number) {
        buffer.active.viewportY = line
      }
      scrollToBottom() {
        buffer.active.viewportY = buffer.active.baseY
      }
    },
    FitAddon: class {
      fit() {
        fits++
      }
    },
    ResizeObserver: class {
      observe() {}
    },
    document: {
      fonts: {
        load: (font: string) =>
          new Promise<void>((resolve, reject) => loads.push({ font, resolve, reject })),
      },
      body: {},
      head: { appendChild() {} },
      documentElement: {
        style: {
          setProperty: (name: string, value: string) => {
            variables[name] = value
          },
        },
      },
      getElementById: (id: string) => (id === 'terminal' ? root : controls),
      createElement: () => new Element(),
    },
  })
  const opened = (socket: Socket) => {
    socket.readyState = Socket.OPEN
    socket.onopen?.()
  }
  return {
    window,
    options,
    variables,
    scroll: () => onScroll(),
    loads,
    fits: () => fits,
    sockets,
    messages,
    opened,
    replayed: (socket: Socket) => {
      socket.onmessage?.({ data: '' })
      writes.shift()?.()
    },
    input: (text: string) => input(text),
    resets: () => resets,
    modes,
    buffer: buffer.active,
    writes,
    button: (label: string) => {
      const button = buttons.find((item) => item.textContent === label)
      if (!button) throw new Error(`Missing button: ${label}`)
      return button
    },
    textarea,
    root,
  }
}

it('restores a covered viewport after replay, clamps truncation, and ignores stale callbacks', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/terminal', 1)
  f.opened(f.sockets[0])
  f.sockets[0].onmessage?.({ data: 'initial replay' })
  f.writes.shift()?.()
  f.buffer.baseY = 100
  f.buffer.viewportY = 75
  f.window.disconnectTerminal(1)
  f.window.connectTerminal('ws://fixture/terminal', 2)
  f.opened(f.sockets[1])
  f.sockets[1].onmessage?.({ data: 'replay' })
  const stale = f.writes.shift()
  f.buffer.viewportY = 0
  f.window.disconnectTerminal(2)
  f.window.connectTerminal('ws://fixture/terminal', 3)
  f.opened(f.sockets[2])
  f.buffer.baseY = 120
  f.buffer.viewportY = 0
  stale?.()
  expect(f.buffer.viewportY).toBe(0)
  f.sockets[2].onmessage?.({ data: 'replay' })
  f.writes.shift()?.()
  expect(f.buffer.viewportY).toBe(75)
  f.window.disconnectTerminal(3)
  f.window.connectTerminal('ws://fixture/terminal', 4)
  f.opened(f.sockets[3])
  f.buffer.baseY = 40
  f.buffer.viewportY = 0
  f.sockets[3].onmessage?.({ data: 'truncated replay' })
  f.writes.shift()?.()
  expect(f.buffer.viewportY).toBe(40)
})

it('continues following the bottom after a covered terminal resumes', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/terminal', 1)
  f.opened(f.sockets[0])
  f.sockets[0].onmessage?.({ data: 'initial replay' })
  f.writes.shift()?.()
  f.buffer.baseY = 20
  f.buffer.viewportY = 20
  f.window.disconnectTerminal(1)
  f.window.connectTerminal('ws://fixture/terminal', 2)
  f.opened(f.sockets[1])
  f.buffer.baseY = 80
  f.buffer.viewportY = 0
  f.sockets[1].onmessage?.({ data: 'replay' })
  f.writes.shift()?.()
  expect(f.buffer.viewportY).toBe(80)
})

it('applies accessible, cancellable one-shot modifiers to supported inputs', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/keys', 1)
  const socket = f.sockets[0]
  f.opened(socket)
  f.replayed(socket)
  const ctrl = f.button('Ctrl')
  const alt = f.button('Alt')
  ctrl.click()
  expect(ctrl.attributes['aria-pressed']).toBe('true')
  f.input('c')
  expect(ctrl.attributes['aria-pressed']).toBe('false')
  f.input('c')
  alt.click()
  f.input('x')
  alt.click()
  f.button('→').click()
  ctrl.click()
  f.button('↓').click()
  ctrl.click()
  alt.click()
  f.button('↑').click()
  ctrl.click()
  vi.advanceTimersByTime(400)
  ctrl.click()
  f.input('a')
  expect(
    socket.sent.map((text) => JSON.parse(text)).filter((item) => item.type === 'input'),
  ).toEqual(
    ['\x03', 'c', '\x1bx', '\x1b[1;3C', '\x1b[1;5B', '\x1b[1;7A', 'a'].map((data) => ({
      type: 'input',
      data,
    })),
  )
})

it('preserves paste and composition, and clears modifiers on disconnect', async () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/first', 1)
  f.opened(f.sockets[0])
  f.replayed(f.sockets[0])
  f.button('Ctrl').click()
  f.root.listeners.paste()
  f.input('c')
  await Promise.resolve()
  f.textarea.listeners.compositionstart()
  f.input('c')
  f.textarea.listeners.compositionend()
  f.input('c')
  await vi.advanceTimersByTimeAsync(0)
  f.input('c')
  expect(
    f.sockets[0].sent.map((text) => JSON.parse(text)).filter((item) => item.type === 'input'),
  ).toEqual(['c', 'c', 'c', '\x03'].map((data) => ({ type: 'input', data })))
  f.button('Alt').click()
  f.sockets[0].onclose?.({ reason: '' })
  expect(f.button('Alt').attributes['aria-pressed']).toBe('false')
  f.window.connectTerminal('ws://fixture/second', 2)
  f.opened(f.sockets[1])
  f.replayed(f.sockets[1])
  f.input('x')
  expect(JSON.parse(f.sockets[1].sent.at(-1) ?? '{}')).toEqual({ type: 'input', data: 'x' })
})

it('tags socket status with its attempt and ignores obsolete disconnect commands', () => {
  const f = fixture()
  expect(f.messages).toEqual([{ type: 'ready' }])
  f.window.connectTerminal('ws://fixture/first-ticket', 1)
  const first = f.sockets[0]
  f.opened(first)
  f.replayed(first)
  first.onclose?.({ reason: 'Network dropped' })
  expect(f.messages.at(-1)).toEqual({ error: 'Network dropped', attempt: 1 })
  f.window.connectTerminal('ws://fixture/fresh-ticket', 2)
  expect(first.closed).toBe(true)
  expect(first.onclose).toBeNull()
  f.opened(f.sockets[1])
  f.window.disconnectTerminal(1)
  expect(f.sockets[1].closed).toBe(false)
  expect(f.messages.at(-1)).toEqual({ error: 'Network dropped', attempt: 1 })
  expect(f.resets()).toBe(1)
  f.replayed(f.sockets[1])
  expect(f.messages.at(-1)).toEqual({ type: 'connected', attempt: 2 })
  expect(f.resets()).toBe(2)
  f.window.disconnectTerminal(2)
  expect(f.sockets[1].closed).toBe(true)
})

it('never queues or replays terminal input across a reconnect', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/first', 1)
  f.opened(f.sockets[0])
  f.replayed(f.sockets[0])
  f.input('before')
  f.window.disconnectTerminal(1)
  f.input('offline')
  f.window.connectTerminal('ws://fixture/second', 2)
  const second = f.sockets[1]
  f.opened(second)
  f.input('waiting for replay')
  second.onmessage?.({ data: 'replay' })
  f.input('rendering replay')
  f.writes.shift()?.()
  f.input('after')
  expect(
    f.sockets[1].sent.map((text) => JSON.parse(text)).filter((item) => item.type === 'input'),
  ).toEqual([{ type: 'input', data: 'after' }])
})

it('reports a silent connection loss and closes the stale socket', async () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/silent', 9)
  f.opened(f.sockets[0])
  await vi.advanceTimersByTimeAsync(10000)
  expect(f.messages.at(-1)).toEqual({ error: 'Terminal stopped responding.', attempt: 9 })
  expect(f.sockets[0].closed).toBe(true)
  await vi.advanceTimersByTimeAsync(60000)
  expect(f.messages.filter((message) => message.error)).toHaveLength(1)
})

it('loads both font weights before resizing, keeping the connected terminal intact', async () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/fonts', 1)
  f.opened(f.sockets[0])
  f.replayed(f.sockets[0])
  f.window.setTerminalFont(nerdFontFamily, 18)
  expect(f.options.fontSize).toBe(12)
  expect(f.loads.map((load) => load.font)).toEqual([
    `400 18px ${fontStack(nerdFontFamily, systemMonoFont)}`,
    `700 18px ${fontStack(nerdFontFamily, systemMonoFont)}`,
  ])
  f.loads[0].resolve()
  await Promise.resolve()
  expect(f.fits()).toBe(1)
  f.loads[1].resolve()
  await vi.waitFor(() => expect(f.options.fontSize).toBe(18))
  expect(f.fits()).toBe(2)
  expect(f.options.fontFamily).toContain(nerdFontFamily)
  expect(f.sockets).toHaveLength(1)
  expect(f.sockets[0].closed).toBe(false)
  expect(f.resets()).toBe(1)
  expect(JSON.parse(f.sockets[0].sent.at(-1) ?? '{}').type).toBe('resize')
})

it('ignores invalid font settings and obsolete font loads', async () => {
  const f = fixture()
  f.window.setTerminalFont('unavailable custom font', 12)
  f.window.setTerminalFont(nerdFontFamily, 999)
  f.window.setTerminalFont(nerdFontFamily, 12.5)
  expect(f.loads).toHaveLength(0)
  f.window.setTerminalFont(nerdFontFamily, 18)
  f.window.setTerminalFont('', 14)
  f.loads[2].resolve()
  f.loads[3].resolve()
  await vi.waitFor(() => expect(f.options.fontSize).toBe(14))
  f.loads[0].resolve()
  f.loads[1].resolve()
  await Promise.resolve()
  expect(f.options).toEqual({ fontFamily: systemMonoFont, fontSize: 14 })
  expect(f.fits()).toBe(1)
})

it('lets xterm answer one split live query after each reconnect without answering history or interpreting printed JSON', async () => {
  vi.useRealTimers()
  const parser = new Xterm()
  const f = fixture(parser)
  const json = JSON.stringify({ type: 'replay', data: 'this is printed text' })
  try {
    for (const attempt of [1, 2, 3]) {
      f.window.connectTerminal('ws://fixture/terminal', attempt)
      const socket = f.sockets.at(-1)!
      f.opened(socket)
      const inputs = () =>
        socket.sent.map((line) => JSON.parse(line)).filter((frame) => frame.type === 'input')
      socket.onmessage?.({ data: 'saved\x1b[6n\r\n' })
      await vi.waitFor(() => expect(f.messages).toContainEqual({ type: 'connected', attempt }))
      expect(inputs()).toEqual([])
      socket.onmessage?.({ data: json })
      socket.onmessage?.({ data: '\r\nlive\x1b[' })
      socket.onmessage?.({ data: '6n' })
      await new Promise<void>((resolve) => parser.write('', resolve))
      expect.soft(parser.buffer.active.getLine(1)?.translateToString(true)).toBe(json)
      expect(inputs()).toEqual([{ type: 'input', data: '\x1b[3;5R' }])
    }
  } finally {
    f.window.disconnectTerminal(f.sockets.length)
    parser.dispose()
  }
})

it('changes xterm and key colors in place without resetting the grid', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/theme', 1)
  f.opened(f.sockets[0])
  f.replayed(f.sockets[0])
  for (const mode of ['light', 'dark'] as const) {
    const background = mode === 'light' ? '#ffffff' : '#000000'
    const text = mode === 'dark' ? '#ffffff' : '#000000'
    const colors = mobileTerminalTheme(mode, {
      background,
      text,
      accent: text,
      border: text,
      surface: background,
      elevated: background,
      selection: background,
      muted: text,
      action: text,
      onAccent: background,
    })
    f.window.setTerminalTheme(colors)
    expect(f.options.theme).toMatchObject({
      background,
      foreground: text,
      cursor: text,
      selectionBackground: background,
      red: colors.theme.palette[1],
      brightWhite: colors.theme.palette[15],
    })
    expect(f.variables['--surface']).toBe(background)
    expect(f.variables['--text']).toBe(text)
  }
  expect(f.sockets).toHaveLength(1)
  expect(f.resets()).toBe(1)
})

it('strips embedded paste ends, preserves the real end and ignores stale and read-only paste', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/paste', 1)
  const socket = f.sockets[0]
  f.opened(socket)
  f.replayed(socket)
  f.window.pasteTerminal('old', 0)
  f.window.pasteTerminal('a\x1b[201~b\x9b201~c', 1)
  f.input('\x1b[200~d\x1b[20\x1b[201~1~e\x1b[201~')
  f.window.setTerminalReadOnly(true)
  f.window.pasteTerminal('blocked', 1)
  expect(
    socket.sent
      .map((line) => JSON.parse(line))
      .filter((frame) => frame.type === 'input')
      .map((frame) => frame.data),
  ).toEqual(['\x1b[200~abc\x1b[201~', '\x1b[200~de\x1b[201~'])
})

it('locks and clears modifiers, sends quick symbols, and jumps only from scrollback', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/keybar', 1)
  const socket = f.sockets[0]
  f.opened(socket)
  f.replayed(socket)
  const alt = f.button('Alt')
  alt.click()
  alt.click()
  expect(alt.attributes['data-locked']).toBe('true')
  f.button('/').click()
  f.button('~').click()
  alt.click()
  f.button('^D').click()
  expect(
    socket.sent
      .map((line) => JSON.parse(line))
      .filter((frame) => frame.type === 'input')
      .map((frame) => frame.data),
  ).toEqual(['\x1b/', '\x1b~', '\x04'])
  f.button('⌨').click()
  expect(f.button('⌄').attributes['aria-label']).toBe('Hide terminal keyboard')
  f.button('⌄').click()
  const jump = f.button('↓ Jump to bottom')
  expect(jump.disabled).toBe(true)
  f.buffer.baseY = 80
  f.scroll()
  expect(jump.disabled).toBe(false)
  jump.click()
  expect(f.buffer.viewportY).toBe(80)
  expect(jump.disabled).toBe(true)
})

it('requests clipboard actions from the host only when the corresponding control is enabled', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/clipboard', 7)
  const socket = f.sockets[0]
  f.opened(socket)
  f.button('Paste').click()
  expect(f.messages).toEqual([{ type: 'ready' }])
  f.replayed(socket)
  f.button('Paste').click()
  expect(f.messages.slice(-2)).toEqual([{ type: 'haptic' }, { type: 'paste', attempt: 7 }])
  f.window.setTerminalReadOnly(true)
  f.button('Copy').click()
  f.button('Paste').click()
  expect(f.messages.at(-1)).toEqual({ type: 'copy', text: 'selected output' })
})

it('treats a literal end marker in a browser paste as clipboard text when bracketed mode is off', () => {
  const f = fixture()
  f.window.connectTerminal('ws://fixture/browser-paste', 1)
  const socket = f.sockets[0]
  f.opened(socket)
  f.replayed(socket)
  f.modes.bracketedPasteMode = false
  f.root.listeners.paste()
  f.input('\x1b[200~clipboard\x1b[201~')
  expect(JSON.parse(socket.sent.at(-1)!)).toEqual({ type: 'input', data: '\x1b[200~clipboard' })
})
