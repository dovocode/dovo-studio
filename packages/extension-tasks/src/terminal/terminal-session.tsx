import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { terminalFileLinks, type TerminalFileLink } from './terminal-file-links'
import {
  classifyTerminalPasteRisk,
  createRuntimeClient,
  terminalScreenSchema,
  terminalUrlAtColumn,
} from '@dovo/protocol'
import { Schema } from 'effect'
import {
  startReconnecting,
  isPermanentTerminalError,
  isNotificationMuted,
  updateAppPreferences,
  useAppPreferences,
  fontStack,
  systemMonoFont,
  type ReconnectState,
} from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  BrowserTerminal,
  openElectronTerminalPort,
  terminalDropPaths,
  type BrowserTerminalOptions,
} from '@dovo/terminal'
import { terminalFontSources } from '@dovo/studio-ui/terminal-fonts'
import {
  responses,
  statusColors,
  useStudioTheme,
  useResolvedTheme,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { terminalSelection } from './terminal-selection'
import { Checkbox, ContextMenu } from '@dovo/studio-ui'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'

import { useForegroundCompletion } from '../use-foreground-completion'
import { TerminalFindBar, type TerminalFindMatch } from './terminal-find-bar'
import { TerminalLivePill, type ViewportListener } from './terminal-live-pill'
import { importedAppTheme, importedTerminalTheme } from './terminal-theme'

const menuItem =
  'cursor-default rounded-[var(--radius-inner)] px-2 py-1.5 text-xs text-ink-primary outline-none data-[highlighted]:bg-control-hover data-[disabled]:text-ink-disabled'

const ANSI_STRIP_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g

function downloadTerminalScrollback(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function TerminalSession({
  id,
  active,
  onAddSelection,
  onOpenFile,
  onBell,
  onBroadcastInput,
  registerInputSender,
  focusRequest = 0,
  findRequest = 0,
  onFindChange,
  readOnly = false,
  inset = false,
}: {
  id: string
  active: boolean
  onAddSelection?: (text: string) => void
  onOpenFile?: (file: TerminalFileLink) => Promise<void>
  onBell?: () => void
  onBroadcastInput?: (text: string, paste: boolean) => void
  registerInputSender?: (send: ((text: string, paste?: boolean) => void) | null) => void
  focusRequest?: number
  /** 0 hides the find bar. Each higher number opens it, or focuses it if it is open. */
  findRequest?: number
  onFindChange?: (open: boolean) => void
  readOnly?: boolean
  inset?: boolean
}) {
  const uiText = useInterfaceText()

  const {
    connection,
    request,
    connected,
    activeRuntimeId,
    terminalTurnsSupported,
    terminalSearchOptionsSupported,
    terminalScrollbackExportSupported,
    terminalScreenSupported,
    turn,
    revision,
    seenTurn,
    commandRunning,
    lastCommandExitCode,
    sessionTitle,
    repositoryId,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const session = store.snapshot?.terminals?.find((item) => item.id === id)
    return {
      connection: store.connection,
      request: store.request,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      terminalTurnsSupported: store.snapshot?.terminalTurnsSupported === true,
      terminalSearchOptionsSupported: store.snapshot?.terminalSearchOptionsSupported === true,
      terminalScrollbackExportSupported: store.snapshot?.terminalScrollbackExportSupported === true,
      terminalScreenSupported: store.snapshot?.terminalScreenSupported === true,
      turn: session?.turn ?? 0,
      revision: session?.seenRevision ?? 0,
      seenTurn: session?.seenTurn ?? 0,
      commandRunning: session?.commandRunning === true,
      lastCommandExitCode: session?.lastCommandExitCode,
      sessionTitle: session?.customTitle || session?.terminalTitle || session?.title || 'Terminal',
      repositoryId: session?.repositoryId,
    }
  })
  const container = useRef<HTMLDivElement>(null)
  const [error, setError] = useApplicationState('')
  const [selectionError, setSelectionError] = useApplicationState('')
  const [hasSelection, setHasSelection] = useApplicationState(false)
  const [writable, setWritable] = useApplicationState(false)
  const [actionError, setActionError] = useApplicationState('')
  const [pendingPaste, setPendingPaste] = useApplicationState<{
    text: string
    lineCount: number
  } | null>(null)
  const [skipPasteConfirm, setSkipPasteConfirm] = useApplicationState(false)
  const skipPasteConfirmRef = useRef(skipPasteConfirm)
  skipPasteConfirmRef.current = skipPasteConfirm
  const onBellRef = useRef(onBell)
  onBellRef.current = onBell
  const onBroadcastInputRef = useRef(onBroadcastInput)
  onBroadcastInputRef.current = onBroadcastInput
  const registerInputSenderRef = useRef(registerInputSender)
  registerInputSenderRef.current = registerInputSender
  const [reconnectState, setReconnectState] = useApplicationState<ReconnectState | null>(null)
  const [retryCountdownSec, setRetryCountdownSec] = useApplicationState<number | null>(null)
  const reconnectHandleRef = useRef<ReturnType<typeof startReconnecting> | null>(null)
  const [commandFinishedNotice, setCommandFinishedNotice] = useApplicationState('')
  const unread = turn > seenTurn
  const supportsView = terminalTurnsSupported && turn > 0
  const scope = JSON.stringify([activeRuntimeId, connection?.address, connection?.token, id, turn])
  const setSeen = useCallback(
    async (seen = true) => {
      await request(
        '/api/terminals/update',
        { id, view: { turn, expectedRevision: revision, seen } },
        responses.terminal,
      )
    },
    [request, id, turn, revision],
  )
  const viewed = useForegroundCompletion(
    active && connected && writable && supportsView,
    scope,
    JSON.stringify([scope, revision]),
    unread,
    setSeen,
  )
  const fileHandler = useRef(onOpenFile)
  fileHandler.current = onOpenFile
  const actionScope = useRef(0)
  const canWriteRef = useRef<(() => boolean) | null>(null)
  const inputAllowedRef = useRef(false)
  inputAllowedRef.current = active && connected && !readOnly
  const menuContext = useRef<{
    terminal: BrowserTerminal
    scope: number
    selection: string
  } | null>(null)
  useLayoutEffect(() => {
    actionScope.current++
    setActionError('')
    return () => {
      actionScope.current++
    }
  }, [id, connection, request, active, connected, readOnly])
  const preferences = useAppPreferences()
  const {
    terminalFontFamily,
    terminalFontSize,
    terminalCopyOnSelect,
    terminalNotifyLongCommandSeconds,
    colorVision,
    highContrast,
  } = preferences
  const copyOnSelectRef = useRef(terminalCopyOnSelect)
  copyOnSelectRef.current = terminalCopyOnSelect
  const commandStartedAtRef = useRef<number | null>(null)
  const wasRunningRef = useRef(false)
  useEffect(() => {
    if (commandRunning && !wasRunningRef.current) {
      commandStartedAtRef.current = Date.now()
    } else if (!commandRunning && wasRunningRef.current) {
      const startedAt = commandStartedAtRef.current
      commandStartedAtRef.current = null
      const thresholdSeconds = terminalNotifyLongCommandSeconds
      const elapsedSeconds = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0
      const shouldNotify =
        thresholdSeconds > 0 &&
        elapsedSeconds >= thresholdSeconds &&
        !isNotificationMuted(preferences, { projectId: repositoryId }) &&
        (!active || (typeof document !== 'undefined' && document.hidden))
      if (shouldNotify) {
        const exitSummary =
          lastCommandExitCode === undefined
            ? 'finished'
            : lastCommandExitCode === 0
              ? 'succeeded'
              : `exited with code ${lastCommandExitCode}`
        const body = `${sessionTitle} command ${exitSummary} after ${elapsedSeconds}s.`
        setCommandFinishedNotice(body)
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification('Terminal command finished', { body })
          } catch {
            // Fall back to the inline status notice when desktop notifications are blocked.
          }
        }
      }
    }
    wasRunningRef.current = commandRunning
  }, [
    commandRunning,
    lastCommandExitCode,
    terminalNotifyLongCommandSeconds,
    preferences,
    repositoryId,
    active,
    sessionTitle,
  ])
  const [zoomToast, setZoomToast] = useState<number | null>(null)
  useEffect(() => {
    if (zoomToast === null) return
    const timer = setTimeout(() => setZoomToast(null), 1100)
    return () => clearTimeout(timer)
  }, [zoomToast])
  useEffect(() => {
    if (!active) return
    const onZoomKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.altKey) return
      const focused = document.activeElement
      if (focused && focused !== document.body && !container.current?.contains(focused)) return
      const isZoomIn =
        event.key === '+' ||
        event.key === '=' ||
        event.code === 'Equal' ||
        event.code === 'NumpadAdd'
      const isZoomOut =
        event.key === '-' ||
        event.key === '_' ||
        event.code === 'Minus' ||
        event.code === 'NumpadSubtract'
      const isZoomReset = event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0'
      if (!isZoomIn && !isZoomOut && !isZoomReset) return
      event.preventDefault()
      event.stopPropagation()
      const nextSize = isZoomReset
        ? 13
        : Math.min(28, Math.max(9, terminalFontSize + (isZoomIn ? 1 : -1)))
      setZoomToast(nextSize)
      if (nextSize !== terminalFontSize) {
        updateAppPreferences({ terminalFontSize: nextSize })
      }
    }
    window.addEventListener('keydown', onZoomKeyDown, true)
    return () => window.removeEventListener('keydown', onZoomKeyDown, true)
  }, [active, terminalFontSize])
  const appTheme = importedAppTheme(preferences)
  const colors = useStudioTheme()
  const mode = useResolvedTheme()
  const status = useMemo(
    () => statusColors(mode, colorVision, highContrast),
    [mode, colorVision, highContrast],
  )
  const background = inset ? colors.card : colors.background
  const terminalTheme = useMemo(() => {
    if (appTheme) return importedTerminalTheme(appTheme)
    return {
      background,
      foreground: colors.foreground,
      cursor: colors.primary,
      cursorAccent: background,
      selectionBackground: colors.selection,
      black: background,
      brightBlack: colors['muted-foreground'],
      red: status.error,
      brightRed: status.error,
      green: status.success,
      brightGreen: status.success,
      yellow: status.warning,
      brightYellow: status.warning,
      blue: colors.primary,
      brightBlue: colors.primary,
      magenta: colors.pink,
      brightMagenta: colors.pink,
      cyan: colors.signal,
      brightCyan: colors.signal,
      white: colors.foreground,
      brightWhite: colors.foreground,
    }
  }, [appTheme, background, colors, status])
  const terminalOptions = useMemo<BrowserTerminalOptions>(
    () => ({
      fontFamily: fontStack(terminalFontFamily, systemMonoFont),
      fontSize: terminalFontSize,
      theme: terminalTheme,
      scrollbackBytes: 16 * 1024 * 1024,
      fonts: terminalFontFamily === 'JetBrains Mono Nerd Font' ? terminalFontSources : [],
    }),
    [terminalFontFamily, terminalFontSize, terminalTheme],
  )
  const optionsRef = useRef(terminalOptions)
  optionsRef.current = terminalOptions
  const terminalRef = useRef<BrowserTerminal | null>(null)
  const viewportListener = useRef<ViewportListener | undefined>(undefined)
  const checkMultiLinePaste = useCallback((text: string) => {
    const terminal = terminalRef.current
    if (!terminal || skipPasteConfirmRef.current) return true
    const risk = classifyTerminalPasteRisk(text, terminal.hasBracketedPaste())
    if (!terminal.hasBracketedPaste() && (risk.needsConfirmation || risk.lineCount > 1)) {
      setPendingPaste({ text, lineCount: risk.lineCount })
      return false
    }
    return true
  }, [])
  const showMatch = useCallback((match: TerminalFindMatch | null) => {
    const terminal = terminalRef.current
    if (!terminal) return
    if (!match) {
      terminal.setSearchHighlight(null)
      return
    }
    const zeroBasedLine = Math.max(0, match.lineNumber - 1)
    terminal.scrollToLine(zeroBasedLine)
    terminal.setSearchHighlight({
      line: zeroBasedLine,
      start: match.matchStart,
      end: match.matchEnd,
    })
  }, [])
  useEffect(() => {
    if (!container.current || !connection) return
    let writable = false
    setWritable(false)
    setHasSelection(false)
    canWriteRef.current = () => writable
    const terminal = new BrowserTerminal(optionsRef.current)
    terminalRef.current = terminal
    registerInputSenderRef.current?.((text, paste) => {
      if (canWriteRef.current?.() && inputAllowedRef.current) terminal.sendRawInput(text, paste)
    })
    terminal.onError = (cause) => setError(cause.message)
    terminal.onViewport = (viewport) => viewportListener.current?.(viewport)
    terminal.onBell = () => onBellRef.current?.()
    terminal.onUserInput = (text, paste) => onBroadcastInputRef.current?.(text, paste)
    terminal.onBeforePaste = (text) => checkMultiLinePaste(text)
    terminal.onCopy = copyTextToClipboard
    // Browser paste events retain OS permissions. Electron uses its trusted clipboard bridge.
    if (window.dovoReadText)
      terminal.onPaste = async () => {
        const scope = actionScope.current
        const text = await readTextFromClipboard()
        if (scope !== actionScope.current || !canWriteRef.current?.() || !inputAllowedRef.current)
          return
        if (!checkMultiLinePaste(text)) return
        terminal.paste(text)
        terminal.focus()
      }
    terminal.onDrop = (data) => {
      const scope = actionScope.current
      setActionError('')
      void (async () => {
        if (!canWriteRef.current?.() || !inputAllowedRef.current)
          throw new Error('Terminal is not writable.')
        // Resolve the native files while the drop event still owns its data.
        const paths = terminalDropPaths(data)
        if (!paths.length) return
        const result = await request(
          '/api/terminals/quote-paths',
          { id, paths },
          responses.terminalPaths,
        )
        if (scope !== actionScope.current || !canWriteRef.current?.() || !inputAllowedRef.current)
          return
        terminal.paste(result.text)
        terminal.focus()
      })().catch((cause: unknown) => {
        if (scope === actionScope.current)
          setActionError(
            `Could not insert file paths: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
      })
    }
    terminal.onActivate = (point, viewport) => {
      let first = point.y,
        last = point.y
      while (first > 0 && viewport.lines[first - 1]?.wrapped && point.y - first < 16) first--
      while (viewport.lines[last]?.wrapped && last - first < 16 && last < viewport.lines.length - 1)
        last++
      let text = '',
        offset = 0
      for (let row = first; row <= last; row++) {
        const line = viewport.lines[row]
        if (!line) continue
        if (row === point.y) {
          offset = text.length
          let column = 0
          for (let index = 0; index < line.text.length; index++) {
            if (column > point.x) break
            offset = text.length + index
            column += line.widths[index] ?? 0
          }
        }
        text += line.text
      }
      const url = terminal.osc8UrlAt(text, offset) ?? terminalUrlAtColumn(text, offset)
      if (url) {
        const desktop = (
          window as unknown as { dovo?: { openExternal?: (target: string) => Promise<void> } }
        ).dovo
        if (desktop?.openExternal) void desktop.openExternal(url)
        else window.open(url, '_blank', 'noopener,noreferrer')
        return
      }
      const handler = fileHandler.current
      if (!handler) return
      const file = terminalFileLinks(text).find((file) => offset >= file.start && offset < file.end)
      if (!file) return
      const scope = actionScope.current
      setActionError('')
      void handler({
        path: file.path,
        line: file.line,
        ...(file.column ? { column: file.column } : {}),
      }).catch((cause: unknown) => {
        if (scope === actionScope.current)
          setActionError(
            `Could not open terminal file (relative paths use the terminal’s starting directory): ${cause instanceof Error ? cause.message : String(cause)}`,
          )
      })
    }
    terminal.open(container.current)
    const selection = terminal.onSelectionChange(() => {
      const selected = terminal.hasSelection()
      setHasSelection(selected)
      setSelectionError('')
      if (selected && copyOnSelectRef.current) {
        const value = terminal.getSelection()
        if (value) void copyTextToClipboard(value).catch(() => {})
      }
    })
    const reconnect = startReconnecting(
      async (signal, connected) => {
        const ticket = await request('/api/terminals/ticket', { id }, responses.ticket)
        if (signal.aborted) return
        const url = new URL(createRuntimeClient(connection).socketUrl('/ws/terminal', ticket))
        url.searchParams.set('stream', 'binary-v1')
        const port = await openElectronTerminalPort(url.href, signal)
        try {
          await terminal.connect(
            url.href,
            signal,
            () => {
              connected()
              writable = true
              setWritable(true)
              setError('')
            },
            port,
          )
        } finally {
          writable = false
          setWritable(false)
          actionScope.current++
        }
      },
      (cause) => setError(cause.message),
      {
        isPermanentError: isPermanentTerminalError,
        onParked: (cause) =>
          setError(`${cause.message} Reconnect paused until the terminal is reopened.`),
        onStateChange: (next) => setReconnectState(next),
      },
    )
    reconnectHandleRef.current = reconnect
    const wake = () => {
      if (document.visibilityState === 'visible' && !writable && !reconnect.isParked())
        reconnect.restart()
    }
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
      reconnectHandleRef.current = null
      registerInputSenderRef.current?.(null)
      void reconnect.stop()
      selection.dispose()
      terminal.dispose()
      terminalRef.current = null
      canWriteRef.current = null
    }
  }, [id, connection, request])
  useEffect(() => {
    if (reconnectState?.status !== 'waiting' || !reconnectState.nextRetryAt) {
      setRetryCountdownSec(null)
      return
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((reconnectState.nextRetryAt! - Date.now()) / 1000))
      setRetryCountdownSec(remaining)
    }
    update()
    const timer = window.setInterval(update, 500)
    return () => window.clearInterval(timer)
  }, [reconnectState?.status, reconnectState?.nextRetryAt])
  useEffect(() => {
    terminalRef.current?.configure(terminalOptions)
  }, [terminalOptions])
  useEffect(() => {
    terminalRef.current?.setInputEnabled(active && connected && !readOnly)
  }, [active, connected, readOnly, id, connection, request])
  useEffect(() => {
    terminalRef.current?.setVisible(active)
  }, [active])
  useEffect(() => {
    if (active && focusRequest) terminalRef.current?.focus()
  }, [active, focusRequest])
  useEffect(() => {
    if (!active) return
    const handleFocusTerminal = (event: Event) => {
      if (!terminalRef.current) return
      event.preventDefault()
      terminalRef.current.focus()
    }
    window.addEventListener('dovo:focus-terminal', handleFocusTerminal)
    return () => window.removeEventListener('dovo:focus-terminal', handleFocusTerminal)
  }, [active])
  const currentMenu = () => {
    const context = menuContext.current
    return context &&
      context.scope === actionScope.current &&
      context.terminal === terminalRef.current
      ? context
      : null
  }
  const addSelection = (text: string) => {
    try {
      const selection = terminalSelection(text)
      if (selection) onAddSelection?.(selection)
    } catch (cause) {
      setSelectionError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const clipboard = async (operation: 'copy' | 'paste') => {
    const context = currentMenu()
    if (!context) return
    setActionError('')
    try {
      if (operation === 'copy') await copyTextToClipboard(context.selection)
      else {
        const text = await readTextFromClipboard()
        if (currentMenu() !== context) return
        if (!canWriteRef.current?.() || !inputAllowedRef.current)
          throw new Error('Terminal is not writable.')
        if (!checkMultiLinePaste(text)) return
        context.terminal.paste(text)
      }
      if (currentMenu() === context) context.terminal.focus()
    } catch (cause) {
      if (currentMenu() === context)
        setActionError(
          `Could not ${operation} terminal text: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
    }
  }
  const exportScrollback = async (format: 'txt' | 'ansi') => {
    setActionError('')
    try {
      let raw = ''
      if (terminalScrollbackExportSupported) {
        const res = (await request(
          '/api/terminals/export-buffer',
          { terminalId: id },
          Schema.Unknown,
        )) as { export?: { text?: string } }
        raw = res.export?.text ?? ''
      } else if (terminalScreenSupported) {
        const screen = await request(
          '/api/terminals/screen',
          { id, lines: 2000 },
          terminalScreenSchema,
        )
        raw = screen.text
      } else {
        throw new Error('This runtime does not support scrollback export.')
      }
      const slug =
        sessionTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'terminal'
      const content = format === 'txt' ? raw.replace(ANSI_STRIP_RE, '') : raw
      downloadTerminalScrollback(`${slug}-scrollback.${format}`, content)
    } catch (cause) {
      setActionError(
        `Could not export scrollback: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }
  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        if (open && terminalRef.current)
          menuContext.current = {
            terminal: terminalRef.current,
            scope: actionScope.current,
            selection: terminalRef.current.getSelection(),
          }
      }}
    >
      <ContextMenu.Trigger asChild>
        <div className={active ? 'relative min-h-0 min-w-0 flex-1 overflow-hidden' : 'hidden'}>
          <div ref={container} className="h-full p-3" />
          {zoomToast !== null && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute bottom-3 right-3 z-20 rounded-full border border-border-hairline bg-surface-l4/95 px-2.5 py-1 font-mono text-micro font-medium tabular-nums text-ink-primary shadow-sm"
            >
              {zoomToast}px
            </div>
          )}
          {active && findRequest > 0 && (
            <TerminalFindBar
              terminalId={id}
              focusRequest={findRequest}
              request={request}
              supportsSearchOptions={terminalSearchOptionsSupported}
              onActiveMatch={showMatch}
              onClose={() => {
                onFindChange?.(false)
                terminalRef.current?.setSearchHighlight(null)
                terminalRef.current?.focus()
              }}
            />
          )}
          {pendingPaste && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Confirm multi-line paste"
              className="absolute inset-x-4 top-4 z-30 mx-auto max-w-md rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 p-3 text-xs text-ink-primary shadow-[var(--skin-shadow-elevation-2)]"
            >
              <p className="font-medium">
                Paste {pendingPaste.lineCount} lines without bracketed paste?
              </p>
              <p className="mt-1 text-micro text-muted-foreground">
                The active program has not enabled bracketed paste mode, so newlines may execute
                immediately.
              </p>
              <pre className="mt-2 max-h-28 overflow-auto rounded bg-muted/60 p-2 font-mono text-micro">
                {pendingPaste.text.slice(0, 800)}
                {pendingPaste.text.length > 800 ? '\n…' : ''}
              </pre>
              <label className="mt-2 flex items-center gap-1.5 text-micro text-muted-foreground">
                <Checkbox
                  checked={skipPasteConfirm}
                  onCheckedChange={(value) => setSkipPasteConfirm(value === true)}
                />
                Do not ask again in this terminal
              </label>
              <div className="mt-2.5 flex justify-end gap-1.5">
                <button
                  type="button"
                  className="rounded border border-border-hairline px-2 py-1 text-micro hover:bg-control-hover"
                  onClick={() => {
                    setPendingPaste(null)
                    terminalRef.current?.focus()
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="rounded border border-border-hairline px-2 py-1 text-micro hover:bg-control-hover"
                  onClick={() => {
                    const flattened = pendingPaste.text.replace(/\r?\n/g, ' ')
                    setPendingPaste(null)
                    terminalRef.current?.paste(flattened)
                    terminalRef.current?.focus()
                  }}
                >
                  Paste as single line
                </button>
                <button
                  type="button"
                  className="rounded bg-primary px-2 py-1 text-micro font-medium text-primary-foreground hover:opacity-90"
                  onClick={() => {
                    const raw = pendingPaste.text
                    setPendingPaste(null)
                    terminalRef.current?.paste(raw)
                    terminalRef.current?.focus()
                  }}
                >
                  Paste anyway
                </button>
              </div>
            </div>
          )}
          <TerminalLivePill
            viewportListener={viewportListener}
            onJump={() => {
              terminalRef.current?.scrollToBottom()
              terminalRef.current?.focus()
            }}
          />
          {onAddSelection && hasSelection && (
            <button
              type="button"
              className="absolute right-2 top-2 rounded border bg-card px-2 py-1 text-xs"
              onClick={() => addSelection(terminalRef.current?.getSelection() ?? '')}
            >
              Add selection to message
            </button>
          )}
          {selectionError && (
            <p role="alert" className="absolute bottom-0 bg-card p-2 text-xs text-destructive">
              {selectionError}
            </p>
          )}
          {(actionError || error || viewed.error || reconnectState?.status === 'waiting') && (
            <div
              role="alert"
              className="absolute bottom-0 left-0 right-0 flex items-center justify-between gap-2 bg-card/95 px-2.5 py-1.5 text-xs text-destructive"
            >
              <span className="truncate">
                {actionError || error || viewed.error || 'Terminal disconnected.'}
                {reconnectState?.status === 'waiting' && retryCountdownSec !== null
                  ? ` Retrying in ${retryCountdownSec}s (attempt ${reconnectState.attempt}).`
                  : ''}
              </span>
              {(reconnectState?.status === 'waiting' || reconnectState?.status === 'parked') && (
                <button
                  type="button"
                  className="shrink-0 rounded border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro font-medium text-ink-primary hover:bg-control-hover"
                  onClick={() => {
                    setError('')
                    reconnectHandleRef.current?.restart()
                  }}
                >
                  Retry now
                </button>
              )}
            </div>
          )}
          {commandFinishedNotice && (
            <div
              role="status"
              className="absolute bottom-2 right-2 flex items-center gap-2 rounded-md border border-border-hairline bg-card/95 px-2.5 py-1.5 text-xs shadow-sm"
            >
              <span>{commandFinishedNotice}</span>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setCommandFinishedNotice('')}
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-40 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
        <ContextMenu.Item
          className={menuItem}
          disabled={!hasSelection}
          onSelect={() => void clipboard('copy')}
        >
          {uiText('Copy')}
        </ContextMenu.Item>
        <ContextMenu.Item
          className={menuItem}
          disabled={!active || !connected || !writable || readOnly}
          onSelect={() => void clipboard('paste')}
        >
          Paste
        </ContextMenu.Item>
        {onFindChange && (
          <ContextMenu.Item className={menuItem} onSelect={() => onFindChange(true)}>
            Find in terminal
          </ContextMenu.Item>
        )}
        <ContextMenu.Item
          className={menuItem}
          onSelect={() => {
            const terminal = currentMenu()?.terminal
            terminal?.selectAll()
            terminal?.focus()
          }}
        >
          Select all
        </ContextMenu.Item>
        <ContextMenu.Item
          className={menuItem}
          onSelect={() => {
            const terminal = currentMenu()?.terminal
            terminal?.scrollToBottom()
            terminal?.focus()
          }}
        >
          Jump to latest
        </ContextMenu.Item>
        <ContextMenu.Item
          className={menuItem}
          onSelect={() => {
            const terminal = currentMenu()?.terminal
            terminal?.clearScrollback()
            terminal?.focus()
          }}
        >
          Clear scrollback
        </ContextMenu.Item>
        <ContextMenu.Item
          className={menuItem}
          onSelect={() => {
            const terminal = currentMenu()?.terminal
            terminal?.hardReset()
            terminal?.focus()
          }}
        >
          Reset terminal
        </ContextMenu.Item>
        {(terminalScrollbackExportSupported || terminalScreenSupported) && (
          <>
            <ContextMenu.Item
              className={menuItem}
              disabled={!connected}
              onSelect={() => void exportScrollback('txt')}
            >
              Export scrollback (.txt)
            </ContextMenu.Item>
            <ContextMenu.Item
              className={menuItem}
              disabled={!connected}
              onSelect={() => void exportScrollback('ansi')}
            >
              Export scrollback (.ansi)
            </ContextMenu.Item>
          </>
        )}
        {supportsView && (
          <ContextMenu.Item
            className={menuItem}
            disabled={!active || !connected}
            onSelect={() =>
              void setSeen(unread).catch((cause: unknown) => setActionError(String(cause)))
            }
          >
            {unread ? 'Mark read' : 'Mark unread'}
          </ContextMenu.Item>
        )}
        <ContextMenu.Separator className="my-1 h-px bg-border" />
        <ContextMenu.CheckboxItem
          className={menuItem}
          checked={!skipPasteConfirm}
          onCheckedChange={(checked) => setSkipPasteConfirm(checked !== true)}
        >
          Warn on multi-line paste
        </ContextMenu.CheckboxItem>
        <ContextMenu.CheckboxItem
          className={menuItem}
          checked={terminalCopyOnSelect}
          onCheckedChange={(checked) =>
            updateAppPreferences({ terminalCopyOnSelect: checked === true })
          }
        >
          Copy on select
        </ContextMenu.CheckboxItem>
        <ContextMenu.CheckboxItem
          className={menuItem}
          checked={terminalNotifyLongCommandSeconds > 0}
          onCheckedChange={(checked) => {
            const enabled = checked === true
            updateAppPreferences({ terminalNotifyLongCommandSeconds: enabled ? 15 : 0 })
            if (
              enabled &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'default'
            ) {
              void Notification.requestPermission().catch(() => {})
            }
          }}
        >
          {terminalNotifyLongCommandSeconds > 0
            ? `Notify long commands (${terminalNotifyLongCommandSeconds}s)`
            : 'Notify on long commands'}
        </ContextMenu.CheckboxItem>
        <ContextMenu.Item
          className={menuItem}
          onSelect={() =>
            updateAppPreferences({ terminalFontSize: Math.min(28, terminalFontSize + 1) })
          }
        >
          Zoom in ({terminalFontSize}px)
        </ContextMenu.Item>
        <ContextMenu.Item
          className={menuItem}
          onSelect={() =>
            updateAppPreferences({ terminalFontSize: Math.max(9, terminalFontSize - 1) })
          }
        >
          Zoom out
        </ContextMenu.Item>
        {terminalFontSize !== 13 && (
          <ContextMenu.Item
            className={menuItem}
            onSelect={() => updateAppPreferences({ terminalFontSize: 13 })}
          >
            Reset zoom (13px)
          </ContextMenu.Item>
        )}
        {onAddSelection && (
          <>
            <ContextMenu.Separator className="my-1 h-px bg-border" />
            <ContextMenu.Item
              className={menuItem}
              disabled={!hasSelection}
              onSelect={() => {
                const context = currentMenu()
                if (context) addSelection(context.selection)
              }}
            >
              Add selection to message
            </ContextMenu.Item>
          </>
        )}
      </ContextMenu.Content>
    </ContextMenu.Root>
  )
}
