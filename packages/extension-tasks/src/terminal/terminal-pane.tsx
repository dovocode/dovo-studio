import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  readTerminalLayout,
  saveTerminalLayout,
  swapTerminalGroupPanes,
  MAX_TERMINAL_PANES,
  nextTerminalPane,
} from './terminal-layout-state'
import { Schema } from 'effect'
import { mutableStruct } from '@dovo/protocol'
import type { TerminalFileLink } from './terminal-file-links'
import {
  STUDIO_TERMINAL_SCOPE,
  classifyTerminalPasteRisk,
  formatTerminalErrorForAgent,
  runtimeComputerName,
  terminalGroups,
  terminalScreenSchema,
  splitTerminal,
  type TerminalGroup,
  type TerminalInfo,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useRef } from 'react'
import {
  ChevronDown,
  Plus,
  X,
  Columns2,
  Rows2,
  Pencil,
  PanelBottom,
  PanelRight,
  Radio,
  Download,
  Copy,
  RotateCw,
  ArrowLeftRight,
  Play,
  Check,
  Sparkles,
} from 'lucide-react'
import { canChangeTaskCheckout, responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Checkbox,
  IconButton,
  Input,
  cn,
  ChoicePicker,
  DropdownMenu,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { TerminalCloseDialog } from './terminal-close-dialog'
import { isTerminalFindShortcut } from './terminal-find-bar'
import { TerminalLabel, useUnheardBells } from './terminal-indicators'
import { shortDirectory, terminalSubtitle, terminalTooltip } from './terminal-liveliness'
import { TerminalRename } from './terminal-rename'
import { TerminalSession } from './terminal-session'
import { terminalStatus } from './terminal-status'
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
function scopedTerminalLayout(scope: string, previousScope: string, anchor?: string) {
  const saved = readTerminalLayout(scope)
  if (!anchor || saved.groups.length) return saved
  // Migrate only this anchor's existing split group from the former shared standalone layout.
  const previous = readTerminalLayout(previousScope)
  const group = previous.groups.find((group) => group.sessions.includes(anchor))
  return group
    ? {
        selected: group.sessions.includes(previous.selected) ? previous.selected : anchor,
        groups: [group],
        splitWeights: previous.splitWeights,
      }
    : saved
}
export type TerminalPaneCommand = {
  requestId: string
  action: 'split-columns' | 'split-rows' | 'duplicate-cwd' | 'close'
}

const TERMINAL_QUOTE_MAX_CHARS = 8000

/** Build a terminal quote preserving the tail (errors/stack traces) and accurately reporting any truncation. */
export function formatTerminalOutputQuote(
  text: string,
  options?: { maxChars?: number; bufferTruncated?: boolean },
): string {
  const maxChars = options?.maxChars ?? TERMINAL_QUOTE_MAX_CHARS
  const totalLines = classifyTerminalPasteRisk(text, true).lineCount
  if (text.length <= maxChars) {
    const notice = options?.bufferTruncated ? ', replay buffer truncated' : ''
    return `Terminal output (${totalLines} lines${notice}):\n\`\`\`text\n${text}\n\`\`\``
  }
  let tail = text.slice(-maxChars)
  const firstNewline = tail.indexOf('\n')
  if (firstNewline >= 0 && firstNewline < tail.length - 1) {
    tail = tail.slice(firstNewline + 1)
  }
  const includedLines = classifyTerminalPasteRisk(tail, true).lineCount
  const replayNote = options?.bufferTruncated ? '; replay buffer also truncated' : ''
  return `Terminal output (last ${includedLines} of ${totalLines} lines, truncated to ${maxChars.toLocaleString()} chars${replayNote}):\n\`\`\`text\n${tail}\n\`\`\``
}

export function TerminalPane({
  taskId,
  onClose,
  focusId = '',
  visible = true,
  onAddSelection,
  onOpenFile,
  repositoryId,
  autoCreate = true,
  onSelectSession,
  onNewSession,
  sessionScopeId,
  onSessionsClosed,
  command,
  onCommandHandled,
  onBell,
  dock,
  inset = !!dock,
}: {
  taskId: string
  command?: TerminalPaneCommand
  onCommandHandled?: (id: string) => void
  onBell?: (terminalId: string) => void
  /** Hide the pane. Omit it when the pane fills a workspace item and cannot be hidden. */
  onClose?: () => void
  dock?: { side: 'bottom' | 'right'; onMove: () => void }
  /** Paint the terminal with the pane color when it fills a workspace pane. Docked panes do. */
  inset?: boolean
  /** Select this session, for example after a chat command ran in it. */
  focusId?: string
  visible?: boolean
  onAddSelection?: (taskId: string, text: string) => void
  onOpenFile?: (file: TerminalFileLink & { checkoutId?: string }) => void
  repositoryId?: string
  autoCreate?: boolean
  onSelectSession?: (id: string) => void
  /** Standalone sessions are opened through the workspace starter and sidebar. */
  onNewSession?: () => void
  /** Fixed standalone workspace anchor. Only this session and locally created peers are shown. */
  sessionScopeId?: string
  /** Confirmed successful closes only, including the successful subset of a failed batch. */
  onSessionsClosed?: (ids: readonly string[]) => void
}) {
  const uiText = useInterfaceText()
  const DockIcon = dock?.side === 'right' ? PanelBottom : PanelRight

  const { snapshot, workspace, connected, request, connection, runtimes, activeRuntimeId } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      snapshot: store.snapshot,
      workspace: store.workspace,
      connected: store.connected,
      request: store.request,
      connection: store.connection,
      runtimes: store.runtimes,
      activeRuntimeId: store.activeRuntimeId,
    }))
  const computer = runtimeComputerName({
    profile: runtimes?.find((entry) => entry.profile.id === activeRuntimeId)?.profile,
    snapshot,
  })
  const scopedSession = taskId === STUDIO_TERMINAL_SCOPE ? sessionScopeId : undefined
  const sharedScope = JSON.stringify([connection?.runtimeId ?? connection?.address, taskId])
  const scope = JSON.stringify([
    connection?.runtimeId ?? connection?.address,
    taskId,
    ...(scopedSession ? [scopedSession] : []),
  ])
  const ownerScope = JSON.stringify([scope, connection?.address, connection?.token])
  const initialLayout = useRef(scopedTerminalLayout(scope, sharedScope, scopedSession))
  const currentScope = useRef({ scope: ownerScope, request, generation: 0 })
  if (currentScope.current.scope !== ownerScope || currentScope.current.request !== request) {
    currentScope.current = {
      scope: ownerScope,
      request,
      generation: currentScope.current.generation + 1,
    }
  }
  useEffect(
    () => () => {
      currentScope.current.generation++
    },
    [scope, request, ownerScope],
  )
  const previousScope = useRef(scope)
  const [layoutOwner, setLayoutOwner] = useApplicationState(scope)
  const [selected, setSelected] = useApplicationState(
      scopedSession
        ? initialLayout.current.selected || focusId
        : focusId || initialLayout.current.selected,
    ),
    [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false)
  const [savedGroups, setGroups] = useApplicationState<TerminalGroup[]>(
    initialLayout.current.groups,
  )
  const [closedSessions, setClosedSessions] = useApplicationState<string[]>([])
  const [zoomedPaneId, setZoomedPaneId] = useApplicationState<string | null>(null)
  const [broadcastEnabled, setBroadcastEnabled] = useApplicationState(false)
  const [broadcastTargets, setBroadcastTargets] = useApplicationState<string[]>([])
  const [splitWeights, setSplitWeights] = useApplicationState<Record<string, number[]>>(
    () => initialLayout.current.splitWeights,
  )
  const [commandBlocksFailedOnly, setCommandBlocksFailedOnly] = useApplicationState(false)
  const [commandBlocksExpanded, setCommandBlocksExpanded] = useApplicationState(false)
  const [copiedExitError, setCopiedExitError] = useApplicationState(false)
  const [copiedBlockId, setCopiedBlockId] = useApplicationState('')
  const inputSendersRef = useRef(new Map<string, (text: string, paste?: boolean) => void>())
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const [find, setFind] = useApplicationState<{ id: string; request: number } | null>(null)
  const [commandBlocksOpen, setCommandBlocksOpen] = useApplicationState(false)
  const [commandBlocksState, setCommandBlocksState] = useApplicationState<{
    terminalId: string
    blocks: Array<{ id: string; command: string; exitCode?: number; outputPreview: string }>
  }>({ terminalId: '', blocks: [] })
  const activeTerminalIdRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    closeTarget.current = null
    setClosing(null)
    pending.current = false
    setBusy(false)
    setError('')
    if (previousScope.current === scope) return
    previousScope.current = scope
    const saved = scopedTerminalLayout(scope, sharedScope, scopedSession)
    setGroups(saved.groups)
    setSplitWeights(saved.splitWeights)
    setLayoutOwner(scope)
    setSelected(scopedSession ? saved.selected || focusId : focusId || saved.selected)
    setClosedSessions([])
    autoTried.current = false
    setFocusRequest({ id: '', count: 0 })
  }, [scope, request, ownerScope])
  const [checkoutId, setCheckoutId] = useApplicationState('')
  type CloseTarget = {
    ids: string[]
    labels: string[]
    next?: string
    restore?: string
    generation: number
    request: typeof request
  }
  const closeTarget = useRef<CloseTarget | null>(null)
  const [closing, setClosing] = useApplicationState<CloseTarget | null>(null)
  const [bufferViewer, setBufferViewer] = useApplicationState<{
    title: string
    text: string
    query: string
    truncated?: boolean
  } | null>(null)
  useEffect(() => {
    if (!visible || !connected) {
      closeTarget.current = null
      setClosing(null)
    }
  }, [visible, connected])
  const pending = useRef(false)
  const autoTried = useRef(false)
  useEffect(() => {
    if (focusId && !scopedSession) focusPane(focusId)
  }, [focusId, scopedSession])
  const scopedIds = scopedSession
    ? new Set([scopedSession, ...savedGroups.flatMap((group) => group.sessions)])
    : undefined
  const rememberedSessions = useRef<{ ownerScope: string; sessions: TerminalInfo[] }>(undefined)
  if (rememberedSessions.current?.ownerScope !== ownerScope) rememberedSessions.current = undefined
  if (snapshot) rememberedSessions.current = { ownerScope, sessions: snapshot.terminals }
  const sessionSnapshot =
    snapshot?.terminals ?? (!connected ? rememberedSessions.current?.sessions : undefined)
  const sessions =
      sessionSnapshot?.filter(
        (session) =>
          session.taskId === taskId &&
          (!scopedIds || (scopedIds.has(session.id) && !closedSessions.includes(session.id))),
      ) ?? [],
    active =
      sessions.find((session) => session.id === selected) ??
      sessions.find((session) =>
        savedGroups
          .find((group) => group.sessions.includes(selected))
          ?.sessions.includes(session.id),
      ) ??
      sessions[0]
  const groups = terminalGroups(
    savedGroups,
    sessions.map((session) => session.id),
  )
  const liveSessions = useRef(sessions)
  liveSessions.current = sessions
  activeTerminalIdRef.current = active?.id
  const commandBlocks =
    active?.id && commandBlocksState.terminalId === active.id ? commandBlocksState.blocks : []
  useEffect(() => {
    if (
      !commandBlocksOpen ||
      !connected ||
      !active?.id ||
      !snapshot?.terminalCommandBlocksSupported
    )
      return
    const terminalId = active.id
    let cancelled = false
    void request('/api/terminals/command-blocks', { terminalId }, Schema.Unknown)
      .then((res) => {
        if (cancelled || activeTerminalIdRef.current !== terminalId) return
        const list = (res as { blocks?: typeof commandBlocks })?.blocks ?? []
        setCommandBlocksState({ terminalId, blocks: list })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [commandBlocksOpen, connected, active?.id, snapshot?.terminalCommandBlocksSupported, request])
  const group = groups.find((group) => group.sessions.includes(active?.id ?? ''))
  const checkoutLabel = (session: (typeof sessions)[number]) => {
    if (taskId === STUDIO_TERMINAL_SCOPE)
      return (
        workspace.repositories.find((repo) => repo.id === session.repositoryId)?.name ??
        'Home folder'
      )
    const link = task?.linkedCheckouts?.find((item) => item.id === session.checkoutId)
    const repository = workspace.repositories.find(
      (repo) => repo.id === (link?.repositoryId ?? task?.repositoryId),
    )
    return `${repository?.name ?? 'Project'} · ${link?.branch ?? (link ? link.execution : (task?.checkoutBranch ?? 'Primary checkout'))}`
  }
  const layout = group?.layout ?? 'columns'
  const splitLimit =
    Math.max(
      group?.sessions.length ?? 0,
      scopedSession
        ? (savedGroups.find((group) => group.sessions.includes(active?.id ?? selected))?.sessions
            .length ?? 0)
        : 0,
    ) >= MAX_TERMINAL_PANES
  const [focusRequest, setFocusRequest] = useApplicationState({ id: '', count: 0 })
  const focusPane = (id: string) => {
    setSelected(id)
    setFocusRequest((current) => ({ id, count: current.count + 1 }))
    onSelectSession?.(id)
  }
  useEffect(() => {
    if (!copiedExitError) return
    const timer = setTimeout(() => setCopiedExitError(false), 1500)
    return () => clearTimeout(timer)
  }, [copiedExitError])
  useEffect(() => {
    if (!copiedBlockId) return
    const timer = setTimeout(() => setCopiedBlockId(''), 1500)
    return () => clearTimeout(timer)
  }, [copiedBlockId])
  useEffect(() => {
    if (connected && (scopedSession || sessions.length) && layoutOwner === scope)
      saveTerminalLayout(
        scope,
        scopedSession ? selected : (active?.id ?? selected),
        scopedIds
          ? terminalGroups(
              savedGroups,
              [...scopedIds].filter((id) => !closedSessions.includes(id)),
            )
          : groups,
        splitWeights,
      )
  }, [
    scope,
    layoutOwner,
    connected,
    selected,
    savedGroups,
    closedSessions,
    splitWeights,
    sessions.map((session) => session.id).join(','),
  ])
  useEffect(() => {
    if (
      visible &&
      active &&
      !focusRequest.id &&
      (!scopedIds || !scopedIds.has(selected) || active.id === selected)
    )
      focusPane(active.id)
  }, [visible, active?.id])
  const root = useRef<HTMLElement>(null)
  const openFind = (id: string) =>
    setFind((current) => ({ id, request: (current?.request ?? 0) + 1 }))
  const closeFind = (id: string) => setFind((current) => (current?.id === id ? null : current))
  const searchableId = active && !(active.dormant && !active.exited) ? active.id : undefined
  const findOpen = !!find && find.id === searchableId
  const findIsShown = visible && !!find && !!group?.sessions.includes(find.id)
  useEffect(() => {
    if (find && !findIsShown) setFind(null)
  }, [find, findIsShown])
  useEffect(() => {
    if (!visible || !searchableId) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isTerminalFindShortcut(event)) return
      const focused = document.activeElement
      if (focused && focused !== document.body && !root.current?.contains(focused)) return
      event.preventDefault()
      event.stopPropagation()
      openFind(searchableId)
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [visible, searchableId])
  const unheardBells = useUnheardBells(sessions, visible ? active?.id : undefined)
  const labelState = {
    terminals: sessionSnapshot ?? [],
    connected,
    visible,
    unheardBells,
  }
  const tooltip = (session: TerminalInfo) =>
    terminalTooltip(
      `${computer} · ${checkoutLabel(session)}`,
      terminalStatus(session, connected, sessionSnapshot),
      unheardBells.has(session.id),
    )
  const task = workspace.tasks.find((item) => item.id === taskId)
  const shellReady =
    taskId === STUDIO_TERMINAL_SCOPE ||
    (!!task &&
      (task.execution !== 'worktree' ||
        !!task.existingWorktreePath ||
        !canChangeTaskCheckout(task)))
  const act = (operation: () => Promise<unknown>) => {
    if (!connected || !shellReady || pending.current || closeTarget.current) return
    pending.current = true
    const generation = currentScope.current.generation
    setBusy(true)
    setError('')
    void operation()
      .catch((error) => {
        if (generation === currentScope.current.generation) setError(String(error))
      })
      .finally(() => {
        if (generation !== currentScope.current.generation) return
        pending.current = false
        setBusy(false)
      })
  }
  const askClose = (ids: string[]) => {
    if (!connected || !visible || pending.current || closeTarget.current) return
    const target: CloseTarget = {
      // Keep the workspace anchor alive if another pane in a group fails to close.
      ids:
        scopedSession && ids.includes(scopedSession)
          ? [...ids.filter((id) => id !== scopedSession), scopedSession]
          : [...ids],
      labels: ids.map((id) => sessions.find((session) => session.id === id)?.title ?? id),
      next: ids.includes(active?.id ?? '')
        ? (group?.sessions.find((id) => !ids.includes(id)) ??
          groups.flatMap((item) => item.sessions).find((id) => !ids.includes(id)))
        : active?.id,
      restore: active?.id,
      generation: currentScope.current.generation,
      request,
    }
    closeTarget.current = target
    setClosing(target)
  }
  const closePane = (id: string) => askClose([id])
  const clearClose = () => {
    closeTarget.current = null
    setClosing(null)
  }
  const confirmClose = () => {
    const target = closeTarget.current
    clearClose()
    if (!target || target.generation !== currentScope.current.generation || !visible) return
    act(async () => {
      const closed: string[] = []
      try {
        for (const id of target.ids) {
          if (target.generation !== currentScope.current.generation) return
          await target.request('/api/terminals/close', { id }, responses.ok)
          closed.push(id)
        }
        if (target.next && target.generation === currentScope.current.generation)
          focusPane(target.next)
      } catch (error) {
        if (target.generation === currentScope.current.generation) {
          const remaining = liveSessions.current.filter((session) => !closed.includes(session.id))
          const restore = remaining.find((session) => session.id === target.restore) ?? remaining[0]
          if (restore) focusPane(restore.id)
        }
        throw error
      } finally {
        if (closed.length && target.generation === currentScope.current.generation) {
          if (scopedSession) {
            setClosedSessions((previous) => [...new Set([...previous, ...closed])])
            setGroups((previous) =>
              previous
                .map((group) => ({
                  ...group,
                  sessions: group.sessions.filter((id) => !closed.includes(id)),
                }))
                .filter((group) => group.sessions.length),
            )
          }
          onSessionsClosed?.(closed)
        }
      }
    })
  }
  const create = (split?: TerminalGroup['layout'], workingDirectory?: string) => {
    if (scopedSession && !split && !workingDirectory) {
      onNewSession?.()
      return
    }
    if (split && splitLimit) {
      setError(`A terminal can have at most ${MAX_TERMINAL_PANES} panes.`)
      return
    }
    const generation = currentScope.current.generation
    const canUseCwd = Boolean(
      workingDirectory && snapshot?.owner && taskId === STUDIO_TERMINAL_SCOPE,
    )
    act(() =>
      request(
        taskId === STUDIO_TERMINAL_SCOPE ? '/api/terminals/workspace' : '/api/terminals',
        taskId === STUDIO_TERMINAL_SCOPE
          ? canUseCwd
            ? { workingDirectory }
            : active
              ? { sourceTerminalId: active.id }
              : { repositoryId }
          : {
              taskId,
              checkoutId: split || workingDirectory ? active?.checkoutId : checkoutId || undefined,
            },
        responses.terminal,
      ).then((session) => {
        if (generation !== currentScope.current.generation) return
        if (scopedSession)
          setGroups((previous) => {
            const known = terminalGroups(
              previous,
              [
                ...new Set([
                  scopedSession,
                  ...previous.flatMap((group) => group.sessions),
                  ...sessions.map((session) => session.id),
                ]),
              ].filter((id) => !closedSessions.includes(id)),
            )
            return split && active
              ? splitTerminal(known, active.id, session.id, split)
              : terminalGroups(known, [...known.flatMap((group) => group.sessions), session.id])
          })
        else if (split && active) setGroups(splitTerminal(groups, active.id, session.id, split))
        focusPane(session.id)
      }),
    )
  }
  const handledCommand = useRef('')
  useEffect(() => {
    if (
      !command ||
      handledCommand.current === command.requestId ||
      !visible ||
      !connected ||
      !shellReady ||
      busy ||
      closing ||
      !active
    )
      return
    handledCommand.current = command.requestId
    if (command.action === 'close') askClose(group?.sessions ?? [active.id])
    else if (command.action === 'duplicate-cwd') create(undefined, active.cwd || active.directory)
    else create(command.action === 'split-columns' ? 'columns' : 'rows')
    onCommandHandled?.(command.requestId)
  }, [command?.requestId, visible, connected, shellReady, busy, closing, active?.id])
  useEffect(() => {
    if (!autoCreate || taskId === STUDIO_TERMINAL_SCOPE) return
    if (!visible) {
      autoTried.current = false
      return
    }
    if (autoTried.current || !connected || !shellReady || !!focusId) return
    autoTried.current = true
    if (sessions.length) return
    const generation = currentScope.current.generation
    act(() =>
      request('/api/terminals/ensure', { taskId }, responses.terminal).then((session) => {
        if (generation === currentScope.current.generation) setSelected(session.id)
      }),
    )
  }, [connected, shellReady, taskId, sessions, focusId, visible])
  const dockedRight = dock?.side === 'right'
  return (
    <section
      ref={root}
      className={cn(
        'studio-terminal-pane flex h-full min-h-0 min-w-0 flex-col overflow-hidden text-foreground',
        dockedRight
          ? 'bg-transparent'
          : inset
            ? 'bg-card'
            : 'border-t border-foreground/15 bg-background',
      )}
      aria-label={uiText('Terminal')}
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || !visible) return
        const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
        if (mod && event.altKey && group && group.sessions.length > 1 && active) {
          if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) {
            event.preventDefault()
            event.stopPropagation()
            const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
            const next = nextTerminalPane(group.sessions, active.id, delta)
            if (next) focusPane(next)
            return
          }
        }
        if (
          mod &&
          !event.altKey &&
          !event.shiftKey &&
          (event.key === '[' || event.key === ']') &&
          group &&
          group.sessions.length > 1 &&
          active
        ) {
          event.preventDefault()
          event.stopPropagation()
          const next = nextTerminalPane(group.sessions, active.id, event.key === '[' ? -1 : 1)
          if (next) focusPane(next)
          return
        }
        if (
          event.altKey ||
          (mac
            ? !event.metaKey || event.ctrlKey
            : !event.ctrlKey || !event.shiftKey || event.metaKey)
        )
          return
        const key = event.key.toLowerCase()
        if (!(mac ? ['d', 'n', 'w'] : ['d', 'e', 'n', 'w']).includes(key)) return
        event.preventDefault()
        event.stopPropagation()
        if (key === 'd') create(mac && event.shiftKey ? 'rows' : 'columns')
        else if (key === 'e') create('rows')
        else if (key === 'n') create()
        else if (active) closePane(active.id)
      }}
    >
      {!!task?.linkedCheckouts?.length && (
        <ChoicePicker
          aria-label="New terminal checkout"
          value={checkoutId}
          onValueChange={setCheckoutId}
        >
          <option value="">Primary checkout</option>
          {task.linkedCheckouts.map((link) => (
            <option key={link.id} value={link.id}>
              {workspace.repositories.find((repo) => repo.id === link.repositoryId)?.name ??
                link.repositoryId}{' '}
              · {link.branch ?? link.execution}
            </option>
          ))}
        </ChoicePicker>
      )}
      <header
        aria-label={scopedSession ? 'Terminal controls' : 'Terminal tabs and controls'}
        className={cn(
          'studio-terminal-pane-header flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-hairline px-2',
          dockedRight ? 'h-9 bg-transparent' : 'studio-pane-header h-8',
        )}
      >
        {!scopedSession &&
          groups.map((tab, index) => {
            const [session, ...panes] = tab.sessions.map((id) =>
              sessions.find((session) => session.id === id)!,
            )
            if (!session) return null
            return (
              <div
                key={tab.id}
                data-terminal-tab
                data-active={tab.id === group?.id || undefined}
                className="studio-pane-tab relative flex shrink-0 items-center rounded-md"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  aria-current={tab.id === group?.id ? 'true' : undefined}
                  title={tooltip(session)}
                  className={cn(
                    'h-6 px-2 text-xs transition-colors',
                    tab.id === group?.id
                      ? 'font-medium text-foreground'
                      : 'font-normal text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => focusPane(session.id)}
                >
                  <TerminalLabel sessions={[session, ...panes]} {...labelState}>
                    {tab.sessions.length > 1
                      ? `${session.title} · ${tab.sessions.length} panes`
                      : session.title}
                    {task?.linkedCheckouts?.length ? ` · ${checkoutLabel(session)}` : ''}
                  </TerminalLabel>
                </Button>
                <TerminalRename session={session} onError={setError}>
                  {(rename) => (
                    <IconButton
                      label={`Rename ${session.title}`}
                      className="studio-tab-reveal size-6"
                      disabled={!connected || busy}
                      onClick={rename}
                    >
                      <Pencil size={12} />
                    </IconButton>
                  )}
                </TerminalRename>
                <IconButton
                  label={`Close terminal tab ${index + 1}`}
                  className={cn('size-6', tab.id !== group?.id && 'studio-tab-reveal')}
                  disabled={!connected || busy}
                  onClick={() => askClose(tab.sessions)}
                >
                  <X size={12} />
                </IconButton>
              </div>
            )
          })}
        {scopedSession && group && (
          <IconButton
            label="Close terminal session"
            className="size-6"
            disabled={!connected || busy}
            onClick={() => askClose(group.sessions)}
          >
            <X size={12} />
          </IconButton>
        )}
        <IconButton
          label="New terminal session"
          className="size-6"
          disabled={!connected || !shellReady || busy || (!!scopedSession && !onNewSession)}
          onClick={() => create()}
        >
          <Plus size={12} />
        </IconButton>
        <span
          className={dockedRight ? 'flex-1' : 'studio-pane-shoulder flex-1'}
          aria-hidden="true"
        />
        {/* Layout controls and the location appear on hover or focus; touch shows them always. */}
        <div className="studio-header-reveal flex shrink-0 items-center gap-1">
          <IconButton
            label={`Split terminal left/right (${mac ? 'Cmd+D' : 'Ctrl+Shift+D'}, max 4 panes)`}
            className="size-6"
            disabled={!connected || !active || busy || !shellReady || splitLimit}
            onClick={() => create('columns')}
          >
            <Columns2 size={12} />
          </IconButton>
          <IconButton
            label={`Split terminal top/bottom (${mac ? 'Cmd+Shift+D' : 'Ctrl+Shift+E'}, max 4 panes)`}
            className="size-6"
            disabled={!connected || !active || busy || !shellReady || splitLimit}
            onClick={() => create('rows')}
          >
            <Rows2 size={12} />
          </IconButton>
          {group && group.sessions.length > 1 && (
            <>
              <Button
                size="sm"
                variant={zoomedPaneId ? 'secondary' : 'ghost'}
                className="h-6 px-2 text-micro"
                title="Zoom active pane (Cmd/Ctrl+Shift+Enter)"
                onClick={() =>
                  setZoomedPaneId((current) =>
                    current && current === active?.id ? null : (active?.id ?? null),
                  )
                }
              >
                {zoomedPaneId ? 'Unzoom' : 'Zoom'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro"
                onClick={() => {
                  const next = nextTerminalPane(group.sessions, active?.id ?? '', 1)
                  if (next) focusPane(next)
                }}
              >
                Next pane
              </Button>
              <Button
                size="sm"
                variant={broadcastEnabled ? 'secondary' : 'ghost'}
                aria-pressed={broadcastEnabled}
                className={cn(
                  'h-6 gap-1 px-2 text-micro',
                  broadcastEnabled && 'text-status-warning',
                )}
                onClick={() => {
                  const next = !broadcastEnabled
                  setBroadcastEnabled(next)
                  if (next) setBroadcastTargets([...group.sessions])
                }}
              >
                <Radio size={11} />
                Broadcast
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro"
                onClick={() =>
                  setGroups((previous) =>
                    previous.map((item) =>
                      item.id === group.id
                        ? { ...item, layout: layout === 'rows' ? 'columns' : 'rows' }
                        : item,
                    ),
                  )
                }
              >
                {layout === 'rows' ? 'Side by side' : 'Stack panes'}
              </Button>
            </>
          )}
          {dock && (
            <IconButton
              label={
                dock.side === 'bottom'
                  ? 'Move terminal to right pane'
                  : 'Move terminal to bottom pane'
              }
              className="size-6 shrink-0"
              onClick={dock.onMove}
            >
              <DockIcon size={12} />
            </IconButton>
          )}
          {active && (
            <>
              <Button
                size="sm"
                variant={findOpen ? 'secondary' : 'ghost'}
                className="h-6 px-2 text-micro"
                title={`Find in terminal scrollback (${mac ? 'Cmd+F' : 'Ctrl+Shift+F'})`}
                aria-pressed={findOpen}
                disabled={!searchableId}
                onClick={() => {
                  if (!searchableId) return
                  if (findOpen) {
                    closeFind(searchableId)
                    focusPane(searchableId)
                  } else openFind(searchableId)
                }}
              >
                Find
              </Button>
              {snapshot?.terminalCommandBlocksSupported && (
                <Button
                  size="sm"
                  variant={commandBlocksOpen ? 'secondary' : 'ghost'}
                  className="h-6 px-2 text-micro"
                  title="Jump between OSC 133 command blocks or send output to chat"
                  onClick={() => {
                    const next = !commandBlocksOpen
                    setCommandBlocksOpen(next)
                  }}
                >
                  Blocks
                </Button>
              )}
            </>
          )}
          {active && (
            <span className="studio-terminal-location px-1 text-xs text-muted-foreground">
              {computer} · {checkoutLabel(active)}
            </span>
          )}
          {(active?.cwd || active?.directory) && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label="Working directory actions"
                  className="studio-terminal-location max-w-56 truncate rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-control-hover hover:text-foreground"
                >
                  {shortDirectory(active.cwd || active.directory || '')}
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="studio-menu-surface z-50 min-w-48 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-xs shadow-lg"
              >
                <DropdownMenu.Item
                  className="flex cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs outline-none data-[highlighted]:bg-accent/65"
                  onSelect={() => {
                    const dir = active.cwd || active.directory || ''
                    if (dir) void copyTextToClipboard(dir).catch(() => {})
                  }}
                >
                  <Copy className="size-3.5 shrink-0" />
                  Copy working directory
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="flex cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs outline-none data-[highlighted]:bg-accent/65 data-[disabled]:pointer-events-none data-[disabled]:opacity-40"
                  disabled={!connected || busy || !shellReady}
                  onSelect={() => create(undefined, active.cwd || active.directory)}
                >
                  <Plus className="size-3.5 shrink-0" />
                  Duplicate terminal here
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          )}
        </div>
        {active && (active.exited || !connected) && (
          <div className="flex shrink-0 items-center gap-2 px-1 text-xs text-muted-foreground">
            {active.exited ? (
              <>
                <span role="status">
                  {active.exitCode == null
                    ? uiText('Process exited')
                    : uiText('Process exited ({value0})', { value0: active.exitCode })}
                </span>
                {connected && shellReady && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 gap-1 px-2 text-xs"
                    disabled={busy}
                    onClick={() => create(undefined, active.cwd || active.directory)}
                  >
                    <RotateCw size={11} aria-hidden="true" />
                    {uiText('Restart in same directory')}
                  </Button>
                )}
                {active &&
                  connected &&
                  (snapshot?.terminalScrollbackExportSupported ||
                    snapshot?.terminalScreenSupported) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      disabled={busy}
                      onClick={() => {
                        const session = active
                        const loadBuffer = snapshot?.terminalScrollbackExportSupported
                          ? request(
                              '/api/terminals/export-buffer',
                              { terminalId: session.id },
                              Schema.Unknown,
                            ).then((res) => {
                              const data = res as {
                                export?: { text?: string; title?: string; truncated?: boolean }
                              }
                              return {
                                title: data.export?.title ?? session.title,
                                text: data.export?.text ?? '',
                                truncated: data.export?.truncated === true,
                              }
                            })
                          : request(
                              '/api/terminals/screen',
                              { id: session.id, lines: 300 },
                              terminalScreenSchema,
                            ).then((screen) => ({
                              title: session.title,
                              text: screen.text,
                              truncated: false,
                            }))
                        void loadBuffer
                          .then((buf) =>
                            setBufferViewer({
                              title: buf.title,
                              text: buf.text,
                              query: '',
                              truncated: buf.truncated,
                            }),
                          )
                          .catch(() => {})
                      }}
                    >
                      {uiText('Open output')}
                    </Button>
                  )}
                {active.exitCode != null &&
                  active.exitCode !== 0 &&
                  onAddSelection &&
                  taskId !== STUDIO_TERMINAL_SCOPE && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs"
                      disabled={busy}
                      onClick={() => {
                        const session = active
                        const header = `Terminal "${session.title}" exited with code ${session.exitCode}. Please diagnose and fix this error:`
                        if (!connected || !snapshot?.terminalScreenSupported) {
                          onAddSelection(taskId, header)
                          return
                        }
                        act(() =>
                          request(
                            '/api/terminals/screen',
                            { id: session.id, lines: 80 },
                            terminalScreenSchema,
                          )
                            .then((screen) => {
                              const lines = screen.text
                                .split('\n')
                                .map((line) => line.trimEnd())
                                .filter(
                                  (line, index, all) => line.length > 0 || index < all.length - 1,
                                )
                              const tail = lines.slice(-40).join('\n').trim()
                              onAddSelection(
                                taskId,
                                tail ? `${header}\n\n\`\`\`text\n${tail}\n\`\`\`` : header,
                              )
                            })
                            .catch(() => {
                              onAddSelection(taskId, header)
                            }),
                        )
                      }}
                    >
                      {uiText('Send error to thread')}
                    </Button>
                  )}
                {active.exitCode != null &&
                  active.exitCode !== 0 &&
                  (taskId === STUDIO_TERMINAL_SCOPE || !onAddSelection) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 gap-1 px-2 text-xs"
                      disabled={busy}
                      onClick={() => {
                        const session = active
                        const header = `Terminal "${session.title}" exited with code ${session.exitCode}.`
                        const copyFormatted = (body: string) =>
                          void copyTextToClipboard(formatTerminalErrorForAgent(body, session.title))
                            .then(() => setCopiedExitError(true))
                            .catch(() => {})
                        if (!connected || !snapshot?.terminalScreenSupported) {
                          copyFormatted(header)
                          return
                        }
                        act(() =>
                          request(
                            '/api/terminals/screen',
                            { id: session.id, lines: 80 },
                            terminalScreenSchema,
                          )
                            .then((screen) => {
                              const tail = screen.text
                                .split('\n')
                                .map((line) => line.trimEnd())
                                .filter(
                                  (line, index, all) => line.length > 0 || index < all.length - 1,
                                )
                                .slice(-40)
                                .join('\n')
                                .trim()
                              copyFormatted(tail ? `${header}\n\n${tail}` : header)
                            })
                            .catch(() => copyFormatted(header)),
                        )
                      }}
                    >
                      {copiedExitError ? (
                        <Check size={11} className="text-status-success" aria-hidden="true" />
                      ) : (
                        <Sparkles size={11} aria-hidden="true" />
                      )}
                      {copiedExitError ? uiText('Copied error') : uiText('Copy error for agent')}
                    </Button>
                  )}
              </>
            ) : (
              <span role="status">{uiText('Computer offline · Input unavailable')}</span>
            )}
          </div>
        )}
        {onClose && !dockedRight && (
          <IconButton
            label="Hide terminal pane"
            title="Hide terminal (Ctrl+`). Running shells stay alive."
            className="size-6 shrink-0"
            onClick={onClose}
          >
            <ChevronDown size={12} />
          </IconButton>
        )}
      </header>
      {bufferViewer && (
        <div
          role="region"
          aria-label="Terminal output viewer"
          className="flex max-h-[min(16rem,45dvh)] shrink-0 flex-col gap-1.5 border-b bg-muted/20 p-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <span className="truncate font-medium">{bufferViewer.title}</span>
            <Input
              type="search"
              aria-label="Filter terminal output"
              value={bufferViewer.query}
              onChange={(e) =>
                setBufferViewer((prev) => (prev ? { ...prev, query: e.target.value } : null))
              }
              placeholder="Search output…"
              className="h-6 flex-1 px-2 text-xs"
            />
            {onAddSelection && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-xs"
                onClick={() => {
                  const filtered = bufferViewer.query.trim()
                    ? bufferViewer.text
                        .split('\n')
                        .filter((l) => l.toLowerCase().includes(bufferViewer.query.toLowerCase()))
                        .join('\n')
                    : bufferViewer.text
                  if (filtered.trim()) {
                    onAddSelection(
                      taskId,
                      formatTerminalOutputQuote(filtered, {
                        bufferTruncated: bufferViewer.truncated === true,
                      }),
                    )
                  }
                }}
              >
                Quote
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => {
                const text = bufferViewer.text.replace(
                  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g,
                  '',
                )
                const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `${bufferViewer.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'terminal'}.txt`
                a.click()
                setTimeout(() => URL.revokeObjectURL(url), 1000)
              }}
            >
              <Download size={11} />
              .txt
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => {
                const blob = new Blob([bufferViewer.text], { type: 'text/plain;charset=utf-8' })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = `${bufferViewer.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'terminal'}.ansi`
                a.click()
                setTimeout(() => URL.revokeObjectURL(url), 1000)
              }}
            >
              <Download size={11} />
              .ansi
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-xs"
              onClick={() => setBufferViewer(null)}
            >
              {uiText('Close')}
            </Button>
          </div>
          {bufferViewer.truncated && (
            <p role="status" className="text-micro text-status-warning">
              {uiText('Earlier scrollback was truncated by the terminal replay buffer limit.')}
            </p>
          )}
          <pre className="max-h-[min(16rem,40dvh)] overflow-y-auto overscroll-contain whitespace-pre-wrap break-all rounded bg-background p-2 font-mono text-micro">
            {(bufferViewer.query.trim()
              ? bufferViewer.text
                  .split('\n')
                  .filter((l) => l.toLowerCase().includes(bufferViewer.query.toLowerCase()))
                  .join('\n')
              : bufferViewer.text) || '(Empty buffer)'}
          </pre>
        </div>
      )}
      {commandBlocksOpen && active && (
        <div
          role="region"
          aria-label="Terminal command blocks"
          className="flex shrink-0 flex-col gap-1.5 border-b border-border bg-muted/20 px-2 py-1.5 text-xs"
        >
          {commandBlocks.length === 0 ? (
            <span className="text-micro text-muted-foreground">
              No OSC 133 command blocks captured yet in this shell.
            </span>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={commandBlocksFailedOnly ? 'secondary' : 'ghost'}
                    aria-pressed={commandBlocksFailedOnly}
                    className="h-5 px-2 text-micro"
                    onClick={() => setCommandBlocksFailedOnly((prev) => !prev)}
                  >
                    Failed only (
                    {
                      commandBlocks.filter(
                        (block) => block.exitCode !== undefined && block.exitCode !== 0,
                      ).length
                    }
                    )
                  </Button>
                  {commandBlocks.length > 6 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-5 px-2 text-micro text-muted-foreground"
                      onClick={() => setCommandBlocksExpanded((prev) => !prev)}
                    >
                      {commandBlocksExpanded
                        ? 'Show recent 6'
                        : `Show all (${commandBlocks.length})`}
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex max-h-36 flex-wrap items-center gap-1.5 overflow-y-auto">
                {(() => {
                  const filtered = commandBlocksFailedOnly
                    ? commandBlocks.filter(
                        (block) => block.exitCode !== undefined && block.exitCode !== 0,
                      )
                    : commandBlocks
                  const visibleBlocks = commandBlocksExpanded ? filtered : filtered.slice(-6)
                  if (!visibleBlocks.length) {
                    return (
                      <span className="text-micro text-muted-foreground">
                        No failed commands captured.
                      </span>
                    )
                  }
                  return visibleBlocks.map((block) => (
                    <span
                      key={block.id}
                      className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-micro"
                    >
                      <span className="max-w-44 truncate font-mono" title={block.command}>
                        {block.command}
                      </span>
                      {block.exitCode !== undefined && (
                        <span
                          className={
                            block.exitCode === 0 ? 'text-status-success' : 'text-destructive'
                          }
                        >
                          ({block.exitCode})
                        </span>
                      )}
                      {block.outputPreview && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Copy output for ${block.command}`}
                          title="Copy output"
                          className="h-5 gap-0.5 px-1 text-micro"
                          onClick={() =>
                            void copyTextToClipboard(block.outputPreview)
                              .then(() => setCopiedBlockId(block.id))
                              .catch(() => {})
                          }
                        >
                          {copiedBlockId === block.id ? (
                            <Check size={10} className="text-status-success" aria-hidden="true" />
                          ) : (
                            <Copy size={10} aria-hidden="true" />
                          )}
                          {copiedBlockId === block.id ? 'Copied' : 'Copy'}
                        </Button>
                      )}
                      {connected && !active.exited && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy || active.commandRunning}
                          title={
                            active.commandRunning
                              ? 'Wait for the running command to finish before re-running'
                              : `Re-run ${block.command}`
                          }
                          className="h-5 gap-0.5 px-1 text-micro"
                          onClick={() => {
                            inputSendersRef.current.get(active.id)?.(`${block.command}\r`, false)
                          }}
                        >
                          <Play size={10} aria-hidden="true" />
                          Re-run
                        </Button>
                      )}
                      {onAddSelection && block.outputPreview && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-5 px-1 text-micro"
                          onClick={() =>
                            onAddSelection(
                              taskId,
                              `Command \`${block.command}\` (exit ${block.exitCode ?? '?'}):\n\`\`\`text\n${block.outputPreview.slice(0, 4000)}\n\`\`\``,
                            )
                          }
                        >
                          Send to chat
                        </Button>
                      )}
                    </span>
                  ))
                })()}
              </div>
            </>
          )}
        </div>
      )}
      {broadcastEnabled && group && group.sessions.length > 1 && (
        <div
          role="status"
          aria-live="polite"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-status-warning/40 bg-status-warning/10 px-2.5 py-1 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Radio size={12} className="text-status-warning" />
            <span className="font-medium text-status-warning">
              Broadcasting input to{' '}
              {broadcastTargets.filter((id) => group.sessions.includes(id)).length} panes
            </span>
            {group.sessions.map((paneId) => {
              const pane = sessions.find((item) => item.id === paneId)
              if (!pane) return null
              const checked = broadcastTargets.includes(paneId)
              return (
                <label key={paneId} className="inline-flex items-center gap-1 text-micro">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(value) =>
                      setBroadcastTargets((prev) =>
                        value === true
                          ? [...new Set([...prev, paneId])]
                          : prev.filter((item) => item !== paneId),
                      )
                    }
                  />
                  <span className="max-w-28 truncate">{pane.title}</span>
                </label>
              )
            })}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-5 px-2 text-micro"
            onClick={() => setBroadcastEnabled(false)}
          >
            Stop broadcasting
          </Button>
        </div>
      )}
      {!!sessions.length && (
        <div
          ref={splitContainerRef}
          className={cn(
            'flex min-h-0 min-w-0 flex-1',
            layout === 'columns' ? 'flex-row' : 'flex-col',
          )}
        >
          {groups
            .flatMap((g) => g.sessions)
            .map((id) => sessions.find((session) => session.id === id)!)
            .map((session) => {
              const inActiveGroup = Boolean(group?.sessions.includes(session.id))
              const groupIndex = inActiveGroup ? group!.sessions.indexOf(session.id) : -1
              const groupKey = group?.id ?? ''
              const groupCount = group?.sessions.length ?? 1
              const savedWeights =
                groupKey && splitWeights[groupKey]?.length === groupCount
                  ? splitWeights[groupKey]!
                  : Array.from({ length: groupCount }, () => 1)
              const paneWeight = groupIndex >= 0 ? (savedWeights[groupIndex] ?? 1) : 1
              const showSplitter =
                inActiveGroup &&
                !zoomedPaneId &&
                groupCount > 1 &&
                groupIndex >= 0 &&
                groupIndex < groupCount - 1
              const adjustSplit = (deltaRatio: number) => {
                if (!group || groupIndex < 0 || groupIndex >= group.sessions.length - 1) return
                setSplitWeights((prev) => {
                  const base =
                    prev[group.id]?.length === group.sessions.length
                      ? [...prev[group.id]!]
                      : Array.from({ length: group.sessions.length }, () => 1)
                  const totalPair = (base[groupIndex] ?? 1) + (base[groupIndex + 1] ?? 1)
                  const minWeight = totalPair * 0.15
                  const nextA = Math.max(
                    minWeight,
                    Math.min(
                      totalPair - minWeight,
                      (base[groupIndex] ?? 1) + deltaRatio * totalPair,
                    ),
                  )
                  base[groupIndex] = nextA
                  base[groupIndex + 1] = totalPair - nextA
                  return { ...prev, [group.id]: base }
                })
              }
              return (
                <div key={session.id} className="contents">
                  <div
                    data-terminal-session={session.id}
                    data-active-pane={session.id === active?.id}
                    style={
                      inActiveGroup && !zoomedPaneId && groupCount > 1
                        ? { flex: `${paneWeight} 1 0%` }
                        : undefined
                    }
                    onPointerDown={() => setSelected(session.id)}
                    onFocusCapture={() => setSelected(session.id)}
                    className={cn(
                      'group/terminal flex min-h-0 min-w-0 flex-1 flex-col',
                      (!inActiveGroup || (zoomedPaneId && zoomedPaneId !== session.id)) && 'hidden',
                      group && group.sessions.length > 1 && 'border',
                      group &&
                        group.sessions.length > 1 &&
                        (session.id === active?.id
                          ? 'border-primary/50 focus-within:border-primary'
                          : 'border-border'),
                    )}
                  >
                    {group && group.sessions.length > 1 && (
                      <div
                        className={cn(
                          'relative flex h-7 shrink-0 items-center justify-between px-2 text-micro',
                          session.id === active?.id ? 'text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {session.id === active?.id && (
                          <span
                            aria-hidden
                            className="absolute inset-x-0 top-0 h-0.5 bg-primary opacity-40 group-focus-within/terminal:opacity-100"
                          />
                        )}
                        <TerminalRename session={session} onError={setError}>
                          {(rename) => (
                            <button
                              type="button"
                              aria-label={`Rename ${session.title} pane`}
                              disabled={!connected || busy}
                              onClick={rename}
                              className="flex min-w-0 items-center gap-2 text-left"
                            >
                              <TerminalLabel sessions={[session]} {...labelState}>
                                {session.title} · {checkoutLabel(session)}
                              </TerminalLabel>
                              <span className="truncate text-muted-foreground">
                                {terminalSubtitle(
                                  session,
                                  terminalStatus(session, connected, sessionSnapshot),
                                )}
                              </span>
                              <Pencil size={12} className="shrink-0" />
                            </button>
                          )}
                        </TerminalRename>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <IconButton
                            label={`Swap ${session.title} pane position`}
                            title="Swap pane position"
                            className="size-6"
                            disabled={!connected || busy}
                            onClick={() =>
                              group &&
                              setGroups((previous) =>
                                swapTerminalGroupPanes(
                                  terminalGroups(
                                    previous,
                                    sessions.map((item) => item.id),
                                  ),
                                  group.id,
                                  session.id,
                                ),
                              )
                            }
                          >
                            <ArrowLeftRight size={11} />
                          </IconButton>
                          <IconButton
                            label={`Close ${session.title} pane`}
                            className="size-6"
                            disabled={!connected || busy}
                            onClick={() => closePane(session.id)}
                          >
                            <X size={12} />
                          </IconButton>
                        </div>
                      </div>
                    )}
                    {(session.recoveryError || session.recoverySetup) && (
                      <p
                        role="status"
                        className="shrink-0 border-b px-3 py-2 text-xs text-muted-foreground"
                      >
                        {session.recoveryError ?? session.recoverySetup}
                      </p>
                    )}
                    {session.dormant && !session.exited ? (
                      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
                        <p>
                          This terminal is sleeping
                          {session.recoveryProgram ? ` · ${session.recoveryProgram}` : ''}.
                        </p>
                        <Button
                          size="sm"
                          disabled={!connected || busy}
                          onClick={() =>
                            act(() =>
                              request(
                                '/api/terminals/update',
                                { id: session.id, settled: false },
                                responses.terminal,
                              ),
                            )
                          }
                        >
                          Restore session
                        </Button>
                      </div>
                    ) : (
                      <TerminalSession
                        inset={inset}
                        id={session.id}
                        focusRequest={focusRequest.id === session.id ? focusRequest.count : 0}
                        findRequest={find?.id === session.id ? find.request : 0}
                        onFindChange={(open) =>
                          open ? openFind(session.id) : closeFind(session.id)
                        }
                        onBell={() => onBell?.(session.id)}
                        registerInputSender={(sender) => {
                          if (sender) inputSendersRef.current.set(session.id, sender)
                          else inputSendersRef.current.delete(session.id)
                        }}
                        onBroadcastInput={(text, paste) => {
                          if (!broadcastEnabled || !group || !broadcastTargets.includes(session.id))
                            return
                          for (const targetId of broadcastTargets) {
                            if (targetId === session.id || !group.sessions.includes(targetId))
                              continue
                            inputSendersRef.current.get(targetId)?.(text, paste)
                          }
                        }}
                        onOpenFile={
                          onOpenFile
                            ? async (file) => {
                                const generation = currentScope.current.generation
                                const result = await request(
                                  '/api/terminals/file',
                                  { id: session.id, path: file.path },
                                  mutableStruct({
                                    taskId: Schema.String,
                                    path: Schema.String,
                                    checkoutId: Schema.optional(Schema.String),
                                  }),
                                )
                                if (generation !== currentScope.current.generation) return
                                if (result.taskId !== taskId)
                                  throw new Error('This terminal belongs to another thread')
                                onOpenFile({
                                  ...file,
                                  path: result.path,
                                  ...(result.checkoutId ? { checkoutId: result.checkoutId } : {}),
                                })
                              }
                            : undefined
                        }
                        readOnly={!!session.exited}
                        active={visible && !!group?.sessions.includes(session.id)}
                        onAddSelection={
                          onAddSelection ? (text) => onAddSelection(taskId, text) : undefined
                        }
                      />
                    )}
                  </div>
                  {showSplitter && (
                    <div
                      role="separator"
                      tabIndex={0}
                      aria-label="Resize terminal split pane"
                      aria-orientation={layout === 'columns' ? 'vertical' : 'horizontal'}
                      onDoubleClick={() =>
                        group &&
                        setSplitWeights((prev) => ({
                          ...prev,
                          [group.id]: Array.from({ length: group.sessions.length }, () => 1),
                        }))
                      }
                      onKeyDown={(event) => {
                        if (
                          layout === 'columns' &&
                          (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                        ) {
                          event.preventDefault()
                          adjustSplit(event.key === 'ArrowLeft' ? -0.05 : 0.05)
                        } else if (
                          layout === 'rows' &&
                          (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                        ) {
                          event.preventDefault()
                          adjustSplit(event.key === 'ArrowUp' ? -0.05 : 0.05)
                        }
                      }}
                      onPointerDown={(event) => {
                        event.preventDefault()
                        const startPos = layout === 'columns' ? event.clientX : event.clientY
                        const containerRect = splitContainerRef.current?.getBoundingClientRect()
                        const containerSize =
                          layout === 'columns'
                            ? (containerRect?.width ?? 600)
                            : (containerRect?.height ?? 400)
                        const initialWeights = [...savedWeights]
                        const totalWeight = initialWeights.reduce((sum, v) => sum + v, 0) || 1
                        const onMove = (moveEvent: PointerEvent) => {
                          const currentPos =
                            layout === 'columns' ? moveEvent.clientX : moveEvent.clientY
                          const deltaWeight =
                            ((currentPos - startPos) / Math.max(1, containerSize)) * totalWeight
                          const pairSum =
                            (initialWeights[groupIndex] ?? 1) +
                            (initialWeights[groupIndex + 1] ?? 1)
                          const minWeight = pairSum * 0.15
                          const nextA = Math.max(
                            minWeight,
                            Math.min(
                              pairSum - minWeight,
                              (initialWeights[groupIndex] ?? 1) + deltaWeight,
                            ),
                          )
                          const next = [...initialWeights]
                          next[groupIndex] = nextA
                          next[groupIndex + 1] = pairSum - nextA
                          setSplitWeights((prev) => ({ ...prev, [groupKey]: next }))
                        }
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove)
                          window.removeEventListener('pointerup', onUp)
                        }
                        window.addEventListener('pointermove', onMove)
                        window.addEventListener('pointerup', onUp)
                      }}
                      className={cn(
                        'shrink-0 bg-border/60 transition-colors hover:bg-primary/60 focus-visible:bg-primary',
                        layout === 'columns' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize',
                      )}
                    />
                  )}
                </div>
              )
            })}
        </div>
      )}
      {!sessions.length && (
        <div className="p-4 text-xs text-muted-foreground">
          <p>
            {connected
              ? shellReady
                ? taskId === STUDIO_TERMINAL_SCOPE
                  ? 'No terminal open. Open a shell on this computer.'
                  : 'No terminal open. Open a shell in this thread’s checkout.'
                : 'Send the first message to create this worktree before opening a shell.'
              : 'Connect a runtime to use terminals.'}
          </p>
          <Button
            size="sm"
            className="mt-3"
            disabled={!connected || !shellReady || busy}
            onClick={() => create()}
          >
            Open terminal
          </Button>
        </div>
      )}
      {closing &&
        closing.generation === currentScope.current.generation &&
        visible &&
        connected && (
          <TerminalCloseDialog
            labels={closing.labels}
            onCancel={() => {
              clearClose()
              if (closing.restore) focusPane(closing.restore)
            }}
            onConfirm={confirmClose}
          />
        )}
      {error && (
        <p role="alert" className="break-words p-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
