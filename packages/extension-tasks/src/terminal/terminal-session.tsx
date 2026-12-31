import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { terminalFileLinks, type TerminalFileLink } from './terminal-file-links'
import { createRuntimeClient, terminalUrlAtColumn } from '@dovo/protocol'
import {
  startReconnecting,
  isPermanentTerminalError,
  useAppPreferences,
  fontStack,
  systemMonoFont,
} from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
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
import { ContextMenu } from '@dovo/studio-ui'
import { copyTextToClipboard, readTextFromClipboard } from '@dovo/studio-ui/clipboard'

import { useForegroundCompletion } from '../use-foreground-completion'
import { TerminalFindBar, type TerminalFindMatch } from './terminal-find-bar'
import { TerminalLivePill, type ViewportListener } from './terminal-live-pill'
import { importedAppTheme, importedTerminalTheme } from './terminal-theme'

const menuItem =
  'cursor-default rounded-[var(--radius-inner)] px-2 py-1.5 text-xs text-ink-primary outline-none data-[highlighted]:bg-control-hover data-[disabled]:text-ink-disabled'
export function TerminalSession({
  id,
  active,
  onAddSelection,
  onOpenFile,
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
    turn,
    revision,
    seenTurn,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const session = store.snapshot?.terminals?.find((item) => item.id === id)
    return {
      connection: store.connection,
      request: store.request,
      connected: store.connected,
      activeRuntimeId: store.activeRuntimeId,
      terminalTurnsSupported: store.snapshot?.terminalTurnsSupported === true,
      turn: session?.turn ?? 0,
      revision: session?.seenRevision ?? 0,
      seenTurn: session?.seenTurn ?? 0,
    }
  })
  const container = useRef<HTMLDivElement>(null)
  const [error, setError] = useApplicationState('')
  const [selectionError, setSelectionError] = useApplicationState('')
  const [hasSelection, setHasSelection] = useApplicationState(false)
  const [writable, setWritable] = useApplicationState(false)
  const [actionError, setActionError] = useApplicationState('')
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
  const { terminalFontFamily, terminalFontSize, colorVision, highContrast } = preferences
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
  const showMatch = useCallback(
    (match: TerminalFindMatch) => terminalRef.current?.scrollToLine(match.lineNumber),
    [],
  )
  useEffect(() => {
    if (!container.current || !connection) return
    let writable = false
    setWritable(false)
    setHasSelection(false)
    canWriteRef.current = () => writable
    const terminal = new BrowserTerminal(optionsRef.current)
    terminalRef.current = terminal
    terminal.onError = (cause) => setError(cause.message)
    terminal.onViewport = (viewport) => viewportListener.current?.(viewport)
    terminal.onCopy = copyTextToClipboard
    // Browser paste events retain OS permissions. Electron uses its trusted clipboard bridge.
    if (window.dovoReadText)
      terminal.onPaste = async () => {
        const scope = actionScope.current
        const text = await readTextFromClipboard()
        if (scope !== actionScope.current || !canWriteRef.current?.() || !inputAllowedRef.current)
          return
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
      const url = terminalUrlAtColumn(text, offset)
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
      setHasSelection(terminal.hasSelection())
      setSelectionError('')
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
      },
    )
    const wake = () => {
      if (document.visibilityState === 'visible' && !writable && !reconnect.isParked())
        reconnect.restart()
    }
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
      void reconnect.stop()
      selection.dispose()
      terminal.dispose()
      terminalRef.current = null
      canWriteRef.current = null
    }
  }, [id, connection, request])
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
          {active && findRequest > 0 && (
            <TerminalFindBar
              terminalId={id}
              focusRequest={findRequest}
              request={request}
              onActiveMatch={showMatch}
              onClose={() => {
                onFindChange?.(false)
                terminalRef.current?.focus()
              }}
            />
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
          {(actionError || error || viewed.error) && (
            <p role="alert" className="absolute bottom-0 bg-card p-2 text-xs text-destructive">
              {actionError || error || viewed.error}
            </p>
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
