import { ClickCounter, WheelLines } from './gestures'
import { findOsc8UrlAtColumn, type Osc8LinkEntry } from './osc8-links'
import type {
  BrowserTerminalOptions,
  TerminalPoint,
  TerminalSearchHighlight,
  TerminalViewport,
  TerminalWorkerEvent,
  TerminalWorkerRequest,
} from './types'

const SCROLLBAR_VISIBLE_MS = 1200
const MINIMUM_THUMB_PX = 28

/** Main-thread DOM/input adapter. Terminal parsing and rendering live in the worker. */
export class BrowserTerminal {
  private worker: Worker
  private canvas = document.createElement('canvas')
  private textarea = document.createElement('textarea')
  private accessible = document.createElement('pre')
  private scrollbar = document.createElement('input')
  private element = document.createElement('div')
  private observer: ResizeObserver | undefined
  private bitmapContext: CanvasRenderingContext2D | null = null
  private densityQuery: MediaQueryList | undefined
  private ratio = window.devicePixelRatio || 1
  private viewport: TerminalViewport | undefined
  private osc8Links: Osc8LinkEntry[] = []
  private selection = ''
  private disposed = false
  private composing = false
  private dragging = false
  private wheel = new WheelLines()
  private clicks = new ClickCounter()
  private height = 0
  private scrollbarTimer: ReturnType<typeof setTimeout> | undefined
  private connection = 0
  private listeners = new Set<() => void>()
  private connectionListener:
    | ((event: Extract<TerminalWorkerEvent, { type: 'connection' }>) => void)
    | undefined
  private readyResolve!: () => void
  private readyReject!: (error: Error) => void
  readonly ready = new Promise<void>((resolve, reject) => {
    this.readyResolve = resolve
    this.readyReject = reject
  })
  onError: (error: Error) => void = () => {}
  onViewport: (viewport: TerminalViewport) => void = () => {}
  onActivate: (point: TerminalPoint, viewport: TerminalViewport) => void = () => {}
  onDrop: (data: DataTransfer) => void = () => {}
  onBell: () => void = () => {}
  onUserInput: (text: string, paste: boolean) => void = () => {}
  onBeforePaste?: (text: string) => boolean
  onCopy?: (text: string) => Promise<void>
  onPaste?: () => Promise<void>
  renderer: string | undefined

  constructor(private options: BrowserTerminalOptions) {
    this.worker = new Worker(new URL('./terminal.worker.ts', import.meta.url), {
      type: 'module',
      name: 'dovo-terminal',
    })
    this.worker.onmessage = (event: MessageEvent<TerminalWorkerEvent>) => this.receive(event.data)
    this.worker.onerror = (event) => {
      const error = new Error(event.message || 'Terminal worker stopped.')
      this.readyReject(error)
      this.onError(error)
      this.connectionListener?.({
        type: 'connection',
        id: this.connection,
        state: 'error',
        message: error.message,
      })
    }
    this.element.className = 'dovo-terminal'
    this.canvas.className = 'dovo-terminal-canvas'
    this.textarea.className = 'dovo-terminal-input'
    this.textarea.setAttribute('aria-label', 'Terminal input')
    this.textarea.setAttribute('aria-keyshortcuts', 'Shift+Escape')
    this.textarea.setAttribute('aria-description', 'Press Shift+Escape to leave terminal input.')
    this.textarea.setAttribute('autocapitalize', 'off')
    this.textarea.autocomplete = 'off'
    this.textarea.spellcheck = false
    this.accessible.className = 'dovo-terminal-accessible'
    this.accessible.setAttribute('aria-label', 'Terminal output')
    this.accessible.setAttribute('role', 'log')
    this.accessible.setAttribute('aria-live', 'off')
    this.scrollbar.type = 'range'
    this.scrollbar.className = 'dovo-terminal-scrollbar'
    this.scrollbar.setAttribute('aria-label', 'Terminal scrollback')
    this.scrollbar.setAttribute('aria-orientation', 'vertical')
    this.scrollbar.min = '0'
    this.scrollbar.max = '0'
    this.scrollbar.step = '1'
    this.element.append(this.canvas, this.textarea, this.accessible, this.scrollbar)
    this.attachInput()
    this.watchDensity()
    window.addEventListener('resize', this.watchDensity)
    const transferable = typeof this.canvas.transferControlToOffscreen === 'function'
    const offscreen = transferable ? this.canvas.transferControlToOffscreen() : undefined
    this.post(
      { type: 'init', canvas: offscreen, options, devicePixelRatio: window.devicePixelRatio || 1 },
      offscreen ? [offscreen] : [],
    )
    // Consumers can install error handlers immediately after construction.
    void this.ready.catch(() => {})
  }
  private post(message: TerminalWorkerRequest, transfer: Transferable[] = []) {
    if (!this.disposed) this.worker.postMessage(message, transfer)
  }
  private receive(event: TerminalWorkerEvent) {
    if (this.disposed) return
    if (event.type === 'ready') this.readyResolve()
    else if (event.type === 'error') {
      const error = new Error(event.message)
      this.readyReject(error)
      this.onError(error)
    } else if (event.type === 'selection') {
      this.selection = event.text
      for (const listener of this.listeners) listener()
    } else if (event.type === 'connection') this.connectionListener?.(event)
    else if (event.type === 'renderer') {
      this.renderer = event.renderer
      this.element.dataset.renderer = event.renderer
    } else if (event.type === 'replaceCanvas') {
      const replacement = document.createElement('canvas')
      replacement.className = this.canvas.className
      this.canvas.replaceWith(replacement)
      this.canvas = replacement
      this.bitmapContext = null
      const canvas =
        event.renderer !== 'canvas2d' &&
        typeof replacement.transferControlToOffscreen === 'function'
          ? replacement.transferControlToOffscreen()
          : undefined
      this.post({ type: 'canvas', canvas, renderer: event.renderer }, canvas ? [canvas] : [])
      this.fit()
    } else if (event.type === 'bitmap') {
      // Software presentation survives a failed GPU compositor/context path. Parsing and
      // drawing text still happen in the worker; the main thread only presents a bitmap.
      if (this.canvas.width !== event.bitmap.width) this.canvas.width = event.bitmap.width
      if (this.canvas.height !== event.bitmap.height) this.canvas.height = event.bitmap.height
      const context = (this.bitmapContext ??= this.canvas.getContext('2d', {
        alpha: false,
        willReadFrequently: true,
      }))
      if (context) context.drawImage(event.bitmap, 0, 0)
      event.bitmap.close()
    } else if (event.type === 'osc8Links') {
      this.osc8Links = event.links
    } else if (event.type === 'bell') {
      this.onBell()
    } else if (event.type === 'userInput') {
      this.onUserInput(event.text, event.paste)
    } else if (event.type === 'viewport') {
      const previous = this.viewport
      this.viewport = event.viewport
      // Output changes only one of these. Moving through scrollback changes both.
      if (
        previous &&
        previous.top !== event.viewport.top &&
        previous.linesFromBottom !== event.viewport.linesFromBottom
      )
        this.showScrollbar()
      this.element.dataset.mouseTracking = String(event.viewport.mouseTracking)
      this.updateScrollbar(event.viewport)
      const text = event.viewport.lines.map((line) => line.text.trimEnd()).join('\n')
      if (this.accessible.textContent !== text) this.accessible.textContent = text
      const x = event.viewport.cursor.x * event.viewport.metrics.cellWidth,
        y = Math.max(0, event.viewport.cursor.y) * event.viewport.metrics.cellHeight
      this.textarea.style.left = `${Math.min(x, this.element.clientWidth - 10)}px`
      this.textarea.style.top = `${Math.min(y, this.element.clientHeight - 10)}px`
      this.onViewport(event.viewport)
    }
  }
  private updateScrollbar({ history, rows, top }: TerminalViewport) {
    this.scrollbar.max = String(history)
    this.scrollbar.value = String(top)
    this.scrollbar.hidden = !history
    const thumb = Math.max(MINIMUM_THUMB_PX, (this.height * rows) / (rows + history))
    this.scrollbar.style.setProperty('--dovo-terminal-thumb', `${Math.round(thumb)}px`)
  }
  private showScrollbar() {
    this.element.dataset.scrolling = ''
    clearTimeout(this.scrollbarTimer)
    this.scrollbarTimer = setTimeout(() => {
      delete this.element.dataset.scrolling
    }, SCROLLBAR_VISIBLE_MS)
  }
  open(container: HTMLElement) {
    this.observer?.disconnect()
    container.append(this.element)
    this.observer = new ResizeObserver(() => this.fit())
    this.observer.observe(this.element)
    this.fit()
  }
  fit() {
    const bounds = this.element.getBoundingClientRect()
    const width = Math.floor(bounds.width * this.ratio) / this.ratio,
      height = Math.floor(bounds.height * this.ratio) / this.ratio
    if (width > 0 && height > 0) {
      this.height = height
      // Match the CSS presentation size to whole device pixels too; otherwise
      // Chromium rescales an already-rasterized canvas in fractional layouts.
      this.canvas.style.width = `${width}px`
      this.canvas.style.height = `${height}px`
      if (typeof this.canvas.transferControlToOffscreen !== 'function') {
        this.canvas.width = Math.round(width * this.ratio)
        this.canvas.height = Math.round(height * this.ratio)
      }
      this.post({ type: 'resize', width, height })
    }
  }
  configure(options: BrowserTerminalOptions) {
    this.options = options
    this.post({ type: 'configure', options, devicePixelRatio: window.devicePixelRatio || 1 })
  }
  private watchDensity = () => {
    this.densityQuery?.removeEventListener('change', this.watchDensity)
    const ratio = window.devicePixelRatio || 1
    if (ratio !== this.ratio) {
      this.ratio = ratio
      this.configure(this.options)
      this.fit()
    }
    this.densityQuery = window.matchMedia(`(resolution: ${ratio}dppx)`)
    this.densityQuery.addEventListener('change', this.watchDensity)
  }
  setInputEnabled(enabled: boolean) {
    this.post({ type: 'inputEnabled', enabled })
  }
  setVisible(visible: boolean) {
    this.post({ type: 'visible', visible })
    if (visible) this.fit()
  }
  async connect(url: string, signal: AbortSignal, opened: () => void, port?: MessagePort) {
    await this.ready
    if (signal.aborted || this.disposed) {
      port?.close()
      return
    }
    const id = ++this.connection
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        if (this.connection === id) this.connectionListener = undefined
        signal.removeEventListener('abort', abort)
        clearTimeout(timeout)
      }
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        cleanup()
        this.post({ type: 'disconnect', id })
        if (error) reject(error)
        else resolve()
      }
      const abort = () => finish()
      const timeout = setTimeout(() => finish(new Error('Terminal connection timed out.')), 10000)
      this.connectionListener = (event) => {
        if (event.id !== id) return
        if (event.state === 'open') {
          clearTimeout(timeout)
          opened()
        } else finish(new Error(event.message || 'Terminal disconnected.'))
      }
      signal.addEventListener('abort', abort, { once: true })
      this.post({ type: 'connect', id, url, port }, port ? [port] : [])
    })
  }
  private point(event: MouseEvent): TerminalPoint {
    const rect = this.canvas.getBoundingClientRect(),
      metrics = this.viewport?.metrics
    return {
      x: Math.floor((event.clientX - rect.left) / (metrics?.cellWidth ?? 8)),
      y: Math.floor((event.clientY - rect.top) / (metrics?.cellHeight ?? 16)),
    }
  }
  private attachInput() {
    this.element.addEventListener('dragover', (event) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    })
    this.element.addEventListener('drop', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.dataTransfer) this.onDrop(event.dataTransfer)
    })
    this.textarea.addEventListener('compositionstart', () => {
      this.composing = true
    })
    this.textarea.addEventListener('compositionend', (event) => {
      this.composing = false
      if (event.data) {
        this.post({ type: 'input', text: event.data })
        this.onUserInput(event.data, false)
      }
      this.textarea.value = ''
    })
    this.textarea.addEventListener('input', (event) => {
      if (this.composing || event.isComposing) return
      if (event.inputType === 'insertFromComposition') {
        this.textarea.value = ''
        return
      }
      if (this.textarea.value) {
        this.post({ type: 'input', text: this.textarea.value })
        this.onUserInput(this.textarea.value, false)
      }
      this.textarea.value = ''
    })
    this.textarea.addEventListener('keydown', (event) => {
      if (this.composing || event.isComposing || event.keyCode === 229) return
      const key = event.key.toLowerCase()
      const metaOnly = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
      const ctrlShiftOnly = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey
      const ctrlOnly = event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey
      const shiftOnly = event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
      if (event.key === 'Escape' && shiftOnly) {
        event.preventDefault()
        event.stopPropagation()
        this.textarea.blur()
        return
      }
      if ((key === 'k' || event.code === 'KeyK') && (metaOnly || ctrlShiftOnly)) {
        event.preventDefault()
        this.clearScrollback()
        return
      }
      const copy = key === 'c' && (metaOnly || ctrlShiftOnly || (ctrlOnly && this.hasSelection()))
      const paste =
        (key === 'v' && (metaOnly || ctrlShiftOnly)) || (event.key === 'Insert' && shiftOnly)
      if (copy && this.hasSelection() && this.onCopy) {
        event.preventDefault()
        void this.onCopy(this.selection).catch((cause) =>
          this.onError(cause instanceof Error ? cause : new Error(String(cause))),
        )
        return
      }
      if (paste && this.onPaste) {
        event.preventDefault()
        void this.onPaste().catch((cause) =>
          this.onError(cause instanceof Error ? cause : new Error(String(cause))),
        )
        return
      }
      if ((metaOnly || ctrlShiftOnly) && key === 'v') return
      if ((metaOnly || ctrlShiftOnly) && key === 'c') return
      if (event.metaKey) return
      if (event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown')) {
        event.preventDefault()
        this.post({
          type: 'scroll',
          lines: (event.key === 'PageUp' ? -1 : 1) * (this.viewport?.rows ?? 20),
        })
        return
      }
      if (
        event.key.length === 1 &&
        ((!event.ctrlKey && !event.altKey) || (event.ctrlKey && event.altKey))
      )
        return
      if (['Control', 'Alt', 'Shift', 'Meta', 'CapsLock'].includes(event.key)) return
      event.preventDefault()
      this.post({
        type: 'key',
        code: event.code,
        key: event.key,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        shift: event.shiftKey,
        meta: event.metaKey,
        repeat: event.repeat,
      })
    })
    this.element.addEventListener('paste', (event) => {
      event.preventDefault()
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (this.onBeforePaste && !this.onBeforePaste(text)) return
      this.paste(text)
    })
    this.element.addEventListener('copy', (event) => {
      if (this.selection) {
        event.preventDefault()
        event.clipboardData?.setData('text/plain', this.selection)
      }
    })
    this.textarea.addEventListener('focus', () => this.post({ type: 'focus', focused: true }))
    this.textarea.addEventListener('blur', () => this.post({ type: 'focus', focused: false }))
    this.element.addEventListener('pointerdown', (event) => {
      const programReceivesMouse = this.viewport?.mouseTracking && !event.shiftKey
      if (event.target === this.scrollbar || (event.button !== 0 && !programReceivesMouse)) return
      event.preventDefault()
      this.focus()
      if (
        (event.ctrlKey || event.metaKey) &&
        this.viewport &&
        (!this.viewport.mouseTracking || event.shiftKey)
      ) {
        this.clicks.reset()
        this.onActivate(this.point(event), this.viewport)
        return
      }
      const movesCursor = event.altKey && !event.shiftKey
      const selects = !programReceivesMouse && !movesCursor
      if (!selects) this.clicks.reset()
      this.dragging = true
      this.element.setPointerCapture(event.pointerId)
      this.post({
        type: 'pointer',
        phase: 'down',
        clicks: selects ? this.clicks.press(event) : 1,
        point: this.point(event),
        button: event.button,
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey,
      })
    })
    this.element.addEventListener('pointermove', (event) => {
      this.canvas.style.cursor = event.shiftKey ? 'text' : ''
      if (this.dragging || this.viewport?.mouseTracking)
        this.post({
          type: 'pointer',
          phase: 'move',
          point: this.point(event),
          button: event.button,
          shift: event.shiftKey,
          alt: event.altKey,
          ctrl: event.ctrlKey,
        })
    })
    const release = (event: PointerEvent) => {
      if (!this.dragging) return
      this.dragging = false
      this.post({
        type: 'pointer',
        phase: 'up',
        point: this.point(event),
        button: event.button,
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey,
      })
      if (this.element.hasPointerCapture(event.pointerId))
        this.element.releasePointerCapture(event.pointerId)
    }
    this.element.addEventListener('contextmenu', (event) => {
      if (this.viewport?.mouseTracking && !event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
      }
    })
    this.element.addEventListener('pointerup', release)
    this.element.addEventListener('pointercancel', release)
    this.element.addEventListener('lostpointercapture', release)
    this.element.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault()
        const lines = this.wheel.take(event, {
          cellHeight: this.viewport?.metrics.cellHeight ?? 16,
          rows: this.viewport?.rows ?? 20,
        })
        if (!lines) return
        this.post({
          type: 'scroll',
          lines,
          point: this.point(event),
          shift: event.shiftKey,
          alt: event.altKey,
          ctrl: event.ctrlKey,
        })
      },
      { passive: false },
    )
    this.scrollbar.addEventListener('input', () =>
      this.post({
        type: 'scroll',
        lines: Number(this.scrollbar.value) - (this.viewport?.top ?? 0),
      }),
    )
  }
  focus() {
    this.textarea.focus({ preventScroll: true })
  }
  paste(text: string) {
    this.post({ type: 'input', text, paste: true })
    this.onUserInput(text, true)
  }
  sendRawInput(text: string, paste = false) {
    this.post({ type: 'input', text, paste })
  }
  hasBracketedPaste() {
    return this.viewport?.bracketedPaste === true
  }
  clearScrollback() {
    this.post({ type: 'clearScrollback' })
  }
  hardReset() {
    this.post({ type: 'hardReset' })
  }
  setSearchHighlight(highlight: TerminalSearchHighlight | null) {
    this.post({ type: 'setSearchHighlight', highlight })
  }
  getSelection() {
    return this.selection
  }
  osc8UrlAt(lineText: string, offset: number) {
    return findOsc8UrlAtColumn(this.osc8Links, lineText, offset)
  }
  hasSelection() {
    return this.selection.length > 0
  }
  onSelectionChange(listener: () => void) {
    this.listeners.add(listener)
    return { dispose: () => this.listeners.delete(listener) }
  }
  selectAll() {
    this.post({ type: 'selectAll' })
  }
  clearSelection() {
    this.post({ type: 'clearSelection' })
  }
  scrollToTop() {
    this.post({ type: 'scroll', lines: -Infinity })
  }
  scrollToBottom() {
    this.post({ type: 'scroll', lines: Infinity })
  }
  scrollToLine(line: number) {
    if (Number.isFinite(line))
      this.post({ type: 'scrollToLine', line: Math.max(0, Math.floor(line)) })
  }
  dispose() {
    if (this.disposed) return
    this.post({ type: 'dispose' })
    this.disposed = true
    clearTimeout(this.scrollbarTimer)
    this.observer?.disconnect()
    window.removeEventListener('resize', this.watchDensity)
    this.densityQuery?.removeEventListener('change', this.watchDensity)
    this.worker.terminate()
    this.element.remove()
    this.listeners.clear()
    this.connectionListener?.({
      type: 'connection',
      id: this.connection,
      state: 'close',
      message: 'Terminal closed.',
    })
  }
}
