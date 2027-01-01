import type { TerminalRendererKind, TerminalRenderOptions } from './render-types'
import type { Osc8LinkEntry } from './osc8-links'

export type TerminalTheme = {
  background: string
  foreground: string
  cursor: string
  selectionBackground: string
  selectionForeground?: string
} & Partial<
  Record<
    | 'black'
    | 'red'
    | 'green'
    | 'yellow'
    | 'blue'
    | 'magenta'
    | 'cyan'
    | 'white'
    | 'brightBlack'
    | 'brightRed'
    | 'brightGreen'
    | 'brightYellow'
    | 'brightBlue'
    | 'brightMagenta'
    | 'brightCyan'
    | 'brightWhite',
    string
  >
>

export type TerminalFontSource = { family: string; url: string; weight: string }
export type BrowserTerminalOptions = {
  fontFamily: string
  fontSize: number
  theme: TerminalTheme
  /** Bounded Ghostty history allocation in bytes (default 16 MiB). */
  scrollbackBytes?: number
  fonts?: TerminalFontSource[]
  renderer?: TerminalRendererKind
}
export type TerminalPoint = { x: number; y: number }
/** Presses in quick succession on one spot. The fourth press starts over at 1. */
export type ClickCount = 1 | 2 | 3
export type TerminalViewportLine = { text: string; widths: number[]; wrapped: boolean }
export type TerminalSearchHighlight = {
  /** 0-indexed absolute line across scrollback + screen, or -1 if unpinned. */
  line: number
  start: number
  end: number
}
export type TerminalViewport = {
  cols: number
  rows: number
  top: number
  history: number
  lines: TerminalViewportLine[]
  metrics: Pick<TerminalRenderOptions, 'cellWidth' | 'cellHeight'>
  cursor: TerminalPoint
  mouseTracking: boolean
  /** True when the active shell/program enabled DECSET 2004 bracketed paste mode. */
  bracketedPaste?: boolean
  /** Scrollback lines below the visible rows. 0 while the terminal follows live output. */
  linesFromBottom?: number
  /** A full-screen program is active, so there is no scrollback to move through. */
  altScreen?: boolean
}
export type TerminalWorkerRequest =
  | {
      type: 'init'
      canvas?: OffscreenCanvas
      options: BrowserTerminalOptions
      devicePixelRatio: number
    }
  | { type: 'canvas'; canvas?: OffscreenCanvas; renderer: TerminalRendererKind }
  | { type: 'configure'; options: BrowserTerminalOptions; devicePixelRatio: number }
  | { type: 'resize'; width: number; height: number }
  | { type: 'visible'; visible: boolean }
  | { type: 'inputEnabled'; enabled: boolean }
  | { type: 'connect'; id: number; url: string; port?: MessagePort }
  | { type: 'disconnect'; id: number }
  | { type: 'input'; text: string; paste?: boolean }
  | {
      type: 'key'
      code: string
      key: string
      ctrl: boolean
      alt: boolean
      shift: boolean
      meta: boolean
      repeat: boolean
    }
  | { type: 'focus'; focused: boolean }
  | ({
      type: 'pointer'
      point: TerminalPoint
      button: number
      shift: boolean
      alt: boolean
      ctrl: boolean
    } & ({ phase: 'down'; clicks: ClickCount } | { phase: 'move' | 'up' }))
  | {
      type: 'scroll'
      lines: number
      point?: TerminalPoint
      shift?: boolean
      alt?: boolean
      ctrl?: boolean
    }
  | { type: 'scrollToLine'; line: number }
  | { type: 'setSearchHighlight'; highlight: TerminalSearchHighlight | null }
  | { type: 'clearScrollback' }
  | { type: 'hardReset' }
  | { type: 'selectAll' }
  | { type: 'clearSelection' }
  | { type: 'readSelection' }
  | { type: 'dispose' }

export type TerminalWorkerEvent =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'connection'; id: number; state: 'open' | 'close' | 'error'; message?: string }
  | { type: 'viewport'; viewport: TerminalViewport }
  | { type: 'selection'; text: string }
  | { type: 'bell' }
  | { type: 'userInput'; text: string; paste: boolean }
  | { type: 'renderer'; renderer: TerminalRendererKind }
  | { type: 'replaceCanvas'; renderer: TerminalRendererKind }
  | { type: 'bitmap'; bitmap: ImageBitmap }
  | { type: 'osc8Links'; links: Osc8LinkEntry[] }

/** Only transport controls cross Electron IPC; terminal bytes are binary messages. */
export type TerminalPortEvent =
  | { type: 'open' }
  | { type: 'data'; data: ArrayBuffer | string }
  | { type: 'error'; message: string }
  | { type: 'close'; message: string }
