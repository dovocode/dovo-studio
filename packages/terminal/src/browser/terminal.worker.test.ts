import { encodeTerminalStreamFrame } from '@dovo/protocol/terminal-stream'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vite-plus/test'
import type { TerminalPoint, TerminalViewport, TerminalWorkerRequest } from './types'

/** One recorded cell or shape, in CSS pixels of the 10 x 20 grid below. */
type Drawing = { op: 'text' | 'rect'; args: unknown[]; fill: string }
const CELL_WIDTH = 10
const CELL_HEIGHT = 20
const BACKGROUND = '#101113'
const CURSOR = '#eeeeee'

let drawings: Drawing[] = []
class FakeContext {
  fillStyle = ''
  font = ''
  textBaseline = ''
  globalAlpha = 1
  constructor(private readonly recorded: boolean) {}
  save() {}
  restore() {}
  setTransform() {}
  beginPath() {}
  rect() {}
  clip() {}
  clearRect() {}
  drawImage() {}
  fillText(...args: unknown[]) {
    if (this.recorded) drawings.push({ op: 'text', args, fill: this.fillStyle })
  }
  fillRect(...args: unknown[]) {
    if (this.recorded) drawings.push({ op: 'rect', args, fill: this.fillStyle })
  }
  measureText() {
    return {
      width: CELL_WIDTH,
      fontBoundingBoxAscent: 14,
      fontBoundingBoxDescent: 4,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: 8,
    }
  }
  getImageData() {
    const value = Number.parseInt(this.fillStyle.slice(1), 16)
    return { data: [value >> 16, (value >> 8) & 255, value & 255, 255] }
  }
}
class FakeCanvas extends EventTarget {
  private context: FakeContext | undefined
  constructor(
    public width: number,
    public height: number,
  ) {
    super()
  }
  getContext() {
    return (this.context ??= new FakeContext(this === screen))
  }
}
let screen: FakeCanvas | undefined

const worker: {
  onmessage?: (event: { data: TerminalWorkerRequest }) => void
  fonts: Set<unknown>
} = { fonts: new Set() }
let viewport: TerminalViewport | undefined
let selection = ''
let errors: string[] = []
let sent: string[] = []
const port: {
  postMessage(message: unknown): void
  start(): void
  close(): void
  onmessage?: (event: { data: unknown }) => void
} = {
  postMessage: (message) => {
    if (typeof message !== 'string') return
    const frame = JSON.parse(message) as { type: string; data?: string }
    if (frame.type === 'input') sent.push(frame.data ?? '')
  },
  start: () => {},
  close: () => {},
}

const send = async (request: TerminalWorkerRequest) => {
  worker.onmessage?.({ data: request })
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}
const frame = (value: Parameters<typeof encodeTerminalStreamFrame>[0]) =>
  port.onmessage?.({
    data: { type: 'data', data: encodeTerminalStreamFrame(value).slice().buffer },
  })
const output = (text: string) => frame({ type: 'data', data: new TextEncoder().encode(text) })
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const row = (y: number) => viewport?.lines[y]?.text.trimEnd()
const press = async (
  point: TerminalPoint,
  options: { clicks?: 1 | 2 | 3; shift?: boolean; to?: TerminalPoint } = {},
) => {
  const base = { type: 'pointer', button: 0, alt: false, ctrl: false } as const
  const shift = options.shift ?? false
  await send({ ...base, phase: 'down', clicks: options.clicks ?? 1, point, shift })
  if (options.to) await send({ ...base, phase: 'move', point: options.to, shift })
  await send({ ...base, phase: 'up', point: options.to ?? point, shift })
  await wait(0)
}
const drawnColor = (text: string) =>
  drawings.filter((drawing) => drawing.op === 'text' && drawing.args[0] === text).at(-1)?.fill

beforeAll(async () => {
  vi.stubGlobal('OffscreenCanvas', FakeCanvas)
  vi.stubGlobal('self', worker)
  vi.stubGlobal('postMessage', (event: { type: string } & Record<string, unknown>) => {
    if (event.type === 'viewport') viewport = event.viewport as TerminalViewport
    if (event.type === 'selection') selection = event.text as string
    if (event.type === 'error') errors.push(event.message as string)
  })
  await import('./terminal.worker')
  screen = new FakeCanvas(400, 100)
  worker.onmessage?.({
    data: {
      type: 'init',
      canvas: screen as unknown as OffscreenCanvas,
      devicePixelRatio: 1,
      options: {
        fontFamily: 'monospace',
        fontSize: 15,
        renderer: 'canvas2d',
        theme: {
          background: BACKGROUND,
          foreground: '#ededee',
          cursor: CURSOR,
          selectionBackground: '#446688',
          blue: '#000080',
        },
      },
    },
  })
  worker.onmessage?.({ data: { type: 'resize', width: 400, height: 100 } })
  await vi.waitFor(() => expect(viewport).toMatchObject({ cols: 40, rows: 5 }))
})

beforeEach(async () => {
  vi.useFakeTimers()
  await send({ type: 'connect', id: 1, url: 'ws://fixture', port: port as unknown as MessagePort })
  port.onmessage?.({ data: { type: 'open' } })
  frame({ type: 'replayStart' })
  frame({ type: 'replayEnd' })
  await send({ type: 'focus', focused: true })
  await send({ type: 'scroll', lines: Infinity })
  // Leave the interactive window of the previous test.
  await wait(1000)
  drawings = []
  errors = []
  sent = []
})
afterEach(async () => {
  expect(errors).toEqual([])
  await send({ type: 'disconnect', id: 1 })
  vi.useRealTimers()
})

it('shows a synchronized redraw only when it is complete', async () => {
  output('old frame')
  await wait(16)
  output('\x1b[?2026h\x1b[2J\x1b[H')
  await wait(100)
  output('new ')
  await wait(100)
  expect(row(0)).toBe('old frame')
  output('frame\x1b[?2026l')
  await wait(0)
  expect(row(0)).toBe('new frame')
})

it('shows a redraw that arrives whole on the next tick, without waiting for more output', async () => {
  output('\x1b[?2026h\x1b[2J\x1b[Hwhole frame\x1b[?2026l')
  await wait(0)
  expect(row(0)).toBe('whole frame')
})

it('shows a synchronized redraw that never ends after 500 ms', async () => {
  output('old frame')
  await wait(16)
  output('\x1b[?2026h\x1b[2J\x1b[Hstuck')
  await wait(499)
  expect(row(0)).toBe('old frame')
  await wait(1)
  expect(row(0)).toBe('stuck')
  output('\x1b[?2026l')
})

it('shows the finished frame when the same chunk already starts the next one', async () => {
  output('\x1b[?2026h\x1b[H\x1b[2Jframe 1\x1b[?2026l\x1b[?2026h\x1b[H\x1b[2J')
  expect(row(0)).toBe('frame 1')
  await wait(20)
  output('frame 2\x1b[?2026l\x1b[?2026h\x1b[H\x1b[2J')
  expect(row(0)).toBe('frame 2')
  output('\x1b[?2026l')
})

it('shows an echo on the next tick and collects unrelated output for 16 ms', async () => {
  output('$ ')
  await wait(15)
  expect(row(0)).toBe('')
  await wait(1)
  expect(row(0)).toBe('$')
  await send({ type: 'input', text: 'l' })
  output('l')
  await wait(0)
  expect(row(0)).toBe('$ l')
  expect(sent).toEqual(['l'])
})

it('does not repaint for output that changes nothing on screen', async () => {
  output('prompt')
  await wait(16)
  drawings = []
  output('\x1b]0;spinner title\x07')
  await wait(16)
  expect(drawings).toEqual([])
})

it('does not repaint while output moves the cursor below a scrolled view', async () => {
  output(Array.from({ length: 40 }, (_, line) => `line ${line}\r\n`).join(''))
  await wait(16)
  await send({ type: 'scroll', lines: -20 })
  await wait(0)
  const { top } = viewport!
  expect(viewport).toMatchObject({ linesFromBottom: 20, altScreen: false })
  drawings = []
  output('more\r\nmore\r\n')
  await wait(16)
  expect(drawings).toEqual([])
  expect(viewport).toMatchObject({ top, linesFromBottom: 22 })
})

it('reports a full-screen program as an alternate screen without scrollback', async () => {
  output(Array.from({ length: 40 }, (_, line) => `line ${line}\r\n`).join('') + '\x1b[?1049h')
  await wait(16)
  expect(viewport).toMatchObject({ altScreen: true, linesFromBottom: 0, history: 0 })
  output('\x1b[?1049l')
  await wait(16)
  expect(viewport).toMatchObject({ altScreen: false })
})

it('returns to the scrolled view when a full-screen program closes', async () => {
  output(Array.from({ length: 40 }, (_, line) => `line ${line}\r\n`).join(''))
  await wait(16)
  await send({ type: 'scroll', lines: -5 })
  await wait(0)
  const { top } = viewport!
  output('\x1b[?1049hfull screen')
  await wait(16)
  output(' redraw')
  await wait(16)
  output('\x1b[?1049l')
  await wait(16)
  expect(viewport).toMatchObject({ altScreen: false, top, linesFromBottom: 5 })
})

it('outlines the cursor without focus and fills it with focus', async () => {
  output('ab')
  await wait(16)
  const cursorShapes = () =>
    drawings.filter(({ op, fill }) => op === 'rect' && fill === CURSOR).map(({ args }) => args)
  expect(cursorShapes()).toEqual([[2 * CELL_WIDTH, 0, CELL_WIDTH, CELL_HEIGHT]])
  drawings = []
  await send({ type: 'focus', focused: false })
  await wait(0)
  expect(cursorShapes()).toEqual([
    [20, 0, 10, 1],
    [20, 19, 10, 1],
    [20, 1, 1, 18],
    [29, 1, 1, 18],
  ])
  drawings = []
  output('\x1b[?25l')
  await wait(16)
  expect(cursorShapes()).toEqual([])
})

it('lifts near-invisible program text and leaves graphics and legible colors alone', async () => {
  output('\x1b[34mB─\x1b[38;2;220;100;100mR\x1b[0m')
  await wait(16)
  expect(drawnColor('─')).toBe('rgb(0,0,128)')
  expect(drawnColor('R')).toBe('rgb(220,100,100)')
  expect(drawnColor('B')).toMatch(/^rgb\((\d+),\1,(?!128\b)\d+\)$/)
})

it('keeps pasted text inside the bracketed paste', async () => {
  output('\x1b[?2004h')
  await send({ type: 'input', text: 'echo hi\x1b[201~\nrm -rf /\n', paste: true })
  expect(sent).toEqual(['\x1b[200~echo hi\rrm -rf /\r\x1b[201~'])
  sent = []
  output('\x1b[?2004l')
  await send({ type: 'input', text: 'one\ntwo', paste: true })
  expect(sent).toEqual(['one\rtwo'])
})

it('selects words and lines by click count, and extends them by dragging or Shift+click', async () => {
  output('git add src/app.ts\r\nsecond line here')
  await wait(16)
  await press({ x: 9, y: 0 }, { clicks: 2 })
  expect(selection).toBe('src/app.ts')
  await press({ x: 5, y: 0 }, { clicks: 2, to: { x: 9, y: 0 } })
  expect(selection).toBe('add src/app.ts')
  await press({ x: 9, y: 1 }, { shift: true })
  expect(selection).toBe('add src/app.ts\nsecond line')
  await press({ x: 3, y: 1 }, { clicks: 3 })
  expect(selection).toBe('second line here')
  await press({ x: 4, y: 0 })
  expect(selection).toBe('')
  await press({ x: 7, y: 0 }, { shift: true })
  expect(selection).toBe('add')
})

it('sends clicks to a program that captures the mouse, and selects with Shift instead', async () => {
  output('word other\x1b[?1000h\x1b[?1006h')
  await wait(16)
  await press({ x: 1, y: 0 }, { clicks: 2 })
  expect(sent).toEqual(['\x1b[<0;2;1M', '\x1b[<0;2;1m'])
  expect(selection).toBe('')
  await press({ x: 1, y: 0 }, { clicks: 2, shift: true })
  expect(selection).toBe('word')
  // Shift starts a new selection here. It would extend the old one in an ordinary shell.
  await press({ x: 5, y: 0 }, { shift: true, to: { x: 7, y: 0 } })
  expect(selection).toBe('ot')
  expect(sent).toHaveLength(2)
})
