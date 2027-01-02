import { TaskEvidence, type EvidenceAction } from './task-evidence'
import { useTaskEvidence, currentEvidenceChecks } from '@dovo/studio-core/task-evidence'
import { TurnAnnouncer } from './turn-announcer'
import { ThreadActionCard } from './thread-action-card'
import { botScope } from '../../bots/bot-scope'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { selectConversationConnection } from './workspace-selection'
import {
  providerRetryLabel,
  providerStartupLabel,
  createRuntimeClient,
  checkpointRestoreNotice,
  threadPullLink,
  createConversationTimeline,
  conversationHarnessHandoffs,
  providerDisplayName,
  resolveScopedAgents,
  type HarnessHandoffMarker,
  type PendingMessage,
  type ThreadAction,
  conversationPageSchema,
  taskTranscript,
  taskInputVisible,
  readConversationHistory,
  responses,
} from '@dovo/protocol'
import {
  matchesApplicationShortcut,
  reducedMotion,
  useAppPreferences,
  useWorkspaceSelector,
  sameWorkspaceFields,
  useStudioHost,
} from '@dovo/studio-core'
import { useConversationHistory } from './use-conversation-history'
import { pipelineCards } from '@dovo/protocol'
import { ChatMessage } from './chat-message'
import { hasRichResult } from './rich-result'
import { TaskEmptyState } from '../../task-creation/task-empty-state'
import type { LinkTarget } from '@dovo/studio-core/links'
import { DeferredTurn } from './deferred-turn'
import { TurnWindow, TurnWindowContext } from './turn-window'
import { TurnWork } from './turn-work'
import { PullLinkActions } from './pull-link-actions'
import { ThreadLinkMenu } from './thread-link-menu'
import { MarkdownExportDialog } from './markdown-export-dialog'
import { conversationTurnLabel, createConversationTurnKeys } from './conversation-turns'
import { compactionsByMessage } from './compactions-by-message'
import { foldSupersededUpdates } from './superseded-updates'
import { projectDirectorThread, type DirectorUpdate } from '@dovo/studio-core/directors'
import { DirectorUpdates } from '../../directors/director-update-chip'
import { useThreadSearch } from './use-thread-search'
import {
  Fragment,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { TaskActivity, useTaskActivity } from './task-activity'
import { ThreadMcpSignIn } from './mcp-sign-in'
import { ThreadAgentWidgets } from './thread-agent-widgets'
import { Star, ChevronUp, ChevronDown, X, ArrowRightLeft, ArrowUp } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Conversation,
  ConversationContent,
  ConversationHistory,
  ConversationRail,
  ConversationScrollButton,
  Button,
  ErrorBoundary,
  IconButton,
  Input,
  Popover,
} from '@dovo/studio-ui'
import type { ThreadSearchRoleFilter } from './thread-search'
import type { Task } from '@dovo/studio-core'
import { useCommittedCallback } from '../../detail/use-committed-callback'
const emptyTools: ReturnType<typeof useTaskActivity>['tools'] = []
const emptyCompactions: NonNullable<Task['compactions']> = []
function HarnessHandoffDivider({ marker }: { marker?: HarnessHandoffMarker }) {
  const uiText = useInterfaceText()
  if (!marker) return null
  const { provider, label, previousProvider, previousLabel } = marker
  const name = label ?? providerDisplayName(provider)
  const previousName =
    previousLabel ?? (previousProvider ? providerDisplayName(previousProvider) : undefined)
  return (
    <div role="note" className="flex items-center gap-3 text-xs text-muted-foreground">
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1">
        <ArrowRightLeft aria-hidden="true" className="size-3 shrink-0" />
        {previousName && previousName !== name
          ? uiText('Harness switched from {value0} to {value1}', {
              value0: previousName,
              value1: name,
            })
          : uiText('Continued with {value0}', { value0: name })}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
    </div>
  )
}

function SupersededUpdatesPill({
  count,
  open,
  onToggle,
}: {
  count: number
  open: boolean
  onToggle: () => void
}) {
  const uiText = useInterfaceText()
  return (
    <button
      type="button"
      data-superseded-updates={count}
      aria-expanded={open}
      className="inline-flex items-center gap-1.5 self-start rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      onClick={onToggle}
    >
      {open ? (
        <ChevronUp aria-hidden="true" className="size-3" />
      ) : (
        <ChevronDown aria-hidden="true" className="size-3" />
      )}
      {open
        ? uiText('Hide {value0} earlier worker updates', { value0: count })
        : uiText('{value0} earlier worker updates', { value0: count })}
    </button>
  )
}

export function ChatThread({
  task: liveTask,
  onUseTemplate,
  onTerminal,
  pending,
  onRetryPending,
  onBrowser,
  onPullLink,
  revealMessage,
  onRevealHandled,
  onManagePulls,
  onReadingHistory,
  followRequest,
  active = true,
  evidenceRef,
  conversationArchivedAt,
  footer,
  emptyState,
  onOpenUpdate,
}: {
  /** Set for the calm view of a Director. Runtime notices become chips that open their subject. */
  onOpenUpdate?: (update: DirectorUpdate) => void
  task: Pick<
    Task,
    'id' | 'messages' | 'turns' | 'status' | 'queue' | 'compactions' | 'harnessHandoff'
  > &
    Partial<Pick<Task, 'harness' | 'agentId' | 'repositoryId' | 'bot'>> & {
      archived?: Task['archived']
      autoProjectFallback?: Task['autoProjectFallback']
      runPhase?: Task['runPhase']
      runAttempt?: Task['runAttempt']
      historyBefore: Task['historyBefore']
      historyRevision: Task['historyRevision']
    }
  onUseTemplate?: (prompt: string) => void
  /** Shows the terminal after a chat command ran in it. */
  onTerminal?: (terminalId: string) => void
  pending?: readonly PendingMessage[] | null
  onRetryPending?: (pending: PendingMessage) => void
  onBrowser?: (url: string) => void
  onPullLink?: (url: string) => boolean
  revealMessage?: string
  onRevealHandled?: () => void
  onManagePulls?: () => void
  onReadingHistory?: () => void
  followRequest?: number
  conversationArchivedAt?: string
  footer?: ReactNode
  emptyState?: ReactNode
  active?: boolean
  evidenceRef?: Ref<EvidenceAction>
}) {
  const uiText = useInterfaceText()

  const { request, connected, connection, activeRuntimeId } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const linkScope = JSON.stringify([connection?.address, connection?.token, liveTask.id])
  const [recentScope, setRecentScope] = useState('')
  const onRecentReady = useCallback(() => setRecentScope(linkScope), [linkScope])
  const history = useConversationHistory(liveTask, recentScope === linkScope)
  const task = history.task
  const turnWindow = useMemo(() => new TurnWindow(), [linkScope])
  const { openLink, openPullLink } = useStudioHost()
  const openLinkDetails = (target: LinkTarget) =>
    target.kind === 'pull' &&
    target.runtimeId === activeRuntimeId &&
    (onPullLink?.(target.navigationUrl) ?? false)
  const [linkError, setLinkError] = useState('')
  const [selectedPull, setSelectedPull] = useState<{ scope: string; url: string } | null>(null)
  const pull = selectedPull?.scope === linkScope ? threadPullLink(selectedPull.url) : null
  const fullTask = useWorkspaceSelector(
    useCallback(
      (value) => value.workspace.tasks.find((item) => item.id === liveTask.id),
      [liveTask.id],
    ),
  )
  const supportsEvidence = useWorkspaceSelector(
    (value) => value.snapshot?.taskEvidenceSupported === true,
  )
  const showEvidence = !!(active && connected && supportsEvidence && fullTask && !fullTask.replica)
  const evidence = useTaskEvidence(
    connection,
    task.id,
    JSON.stringify([task.status, task.turns?.at(-1)?.id, fullTask?.proofSummary]),
    showEvidence,
    fullTask?.proofSummary?.revision,
  )
  const recordedChecks = useMemo(() => currentEvidenceChecks(evidence.data), [evidence.data])
  const handoffRepositoryId = fullTask?.repositoryId ?? liveTask.repositoryId
  const { acpInstallations, scopedDefaults, workspaceAgents, handoffRepository } =
    useWorkspaceSelector(
      useCallback(
        (value) => ({
          acpInstallations: value.snapshot?.acpInstallations,
          scopedDefaults: value.snapshot?.defaults,
          workspaceAgents: value.workspace?.agents,
          handoffRepository: handoffRepositoryId
            ? value.workspace?.repositories?.find((repo) => repo.id === handoffRepositoryId)
            : undefined,
        }),
        [handoffRepositoryId],
      ),
      sameWorkspaceFields,
    )
  const handoffAgents = useMemo(
    () =>
      resolveScopedAgents(
        scopedDefaults,
        fullTask?.bot || liveTask.bot ? undefined : handoffRepository,
        workspaceAgents ?? [],
      ),
    [scopedDefaults, fullTask?.bot, liveTask.bot, handoffRepository, workspaceAgents],
  )
  const linkOperation = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    const controller = new AbortController()
    linkOperation.current = controller
    return () => controller.abort()
  }, [active, linkScope])
  const copyOperation = useRef<AbortController | null>(null)
  const [copying, setCopying] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportLoading, setExportLoading] = useState(false)
  const [exportError, setExportError] = useState('')
  const [exportData, setExportData] = useState<{
    messages: Task['messages']
    turns?: Task['turns']
  } | null>(null)
  useLayoutEffect(() => {
    if (!active) copyOperation.current?.abort()
    return () => copyOperation.current?.abort()
  }, [active, linkScope, task.historyRevision])
  const openExportDialog = () => {
    setExportOpen(true)
    setExportError('')
    setExportData({ messages: task.messages, turns: task.turns })
    if (!history.hasMore || !connection || !connected) return
    setExportLoading(true)
    void readConversationHistory(
      task,
      (before, signal) =>
        createRuntimeClient(connection).request(
          '/api/tasks/history',
          { id: task.id, before },
          conversationPageSchema,
          { method: 'POST', signal },
        ),
      new AbortController().signal,
    )
      .then((transcript) => {
        setExportData({ messages: transcript.messages, turns: transcript.turns })
      })
      .catch((cause: unknown) => {
        setExportError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => setExportLoading(false))
  }
  const initialLastViewedTurnRef = useRef<{ scope: string; turnId: string | undefined }>({
    scope: '',
    turnId: undefined,
  })
  if (initialLastViewedTurnRef.current.scope !== linkScope) {
    initialLastViewedTurnRef.current = {
      scope: linkScope,
      turnId: fullTask?.lastViewedTurnId,
    }
  }
  const initialLastViewedTurnId = initialLastViewedTurnRef.current.turnId
  const copyThread = async () => {
    if (!active || copyOperation.current) return
    const operation = new AbortController()
    copyOperation.current = operation
    setCopying(true)
    try {
      const transcript = await readConversationHistory(
        task,
        (before, signal) => {
          if (!connection || !connected) throw new Error('Reconnect to copy the full conversation.')
          return createRuntimeClient(connection).request(
            '/api/tasks/history',
            { id: task.id, before },
            conversationPageSchema,
            { method: 'POST', signal },
          )
        },
        operation.signal,
      )
      if (!operation.signal.aborted)
        await copyTextToClipboard(
          taskTranscript({ ...transcript, title: fullTask?.title ?? 'Thread' }),
        )
    } catch (cause) {
      if (!operation.signal.aborted) throw cause
    } finally {
      if (copyOperation.current === operation) {
        copyOperation.current = null
        setCopying(false)
      }
    }
  }
  const loadEarlier = useCommittedCallback(() => void history.load())
  const selectPull = (url: string) => {
    if (!fullTask || !threadPullLink(url)) return false
    setSelectedPull({ scope: linkScope, url })
    return true
  }
  const [bookmarkJump, setBookmarkJump] = useState('')
  const [restoreTurn, setRestoreTurn] = useState<string>()
  const landedJump = useRef('')
  const jumpToMessage = useCallback(
    (messageId: string) => {
      const id = `message-${task.id}-${messageId}`
      const element = document.getElementById(id)
      element?.scrollIntoView({
        behavior: reducedMotion() ? 'instant' : 'smooth',
        block: 'center',
      })
      landedJump.current = element ? id : ''
      setBookmarkJump(id)
    },
    [task.id],
  )
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchOpener = useRef<HTMLElement | null>(null)
  const openSearch = useCallback(() => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused !== searchInput.current)
      searchOpener.current = focused
    setSearchOpen(true)
    requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }, [])
  const closeSearch = () => {
    setSearchOpen(false)
    const opener = searchOpener.current
    if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true })
    else
      document
        .querySelector<HTMLElement>(`[data-task-id="${CSS.escape(task.id)}"]`)
        ?.focus({ preventScroll: true })
  }
  useEffect(() => {
    const open = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === task.id) {
        openSearch()
      }
    }
    window.addEventListener('dovo:search-thread', open)
    return () => window.removeEventListener('dovo:search-thread', open)
  }, [task.id, openSearch])
  const [query, setQuery] = useState('')
  const [searchRole, setSearchRole] = useState<ThreadSearchRoleFilter>('all')
  const [searchMatchCase, setSearchMatchCase] = useState(false)
  const [matchIndex, setMatchIndex] = useState(0)
  const [bookmarksOpen, setBookmarksOpen] = useState(false)
  const [unreadBannerDismissed, setUnreadBannerDismissed] = useState(false)
  const [unreadAboveFold, setUnreadAboveFold] = useState(false)
  const filter = useDeferredValue(searchOpen ? query : '')
  const search = useThreadSearch(task, filter, { role: searchRole, matchCase: searchMatchCase })
  const matches = search.matches
  const selectedMatch = matches[Math.min(matchIndex, Math.max(0, matches.length - 1))]
  const revealPrefix = `message-${task.id}-`
  const revealId = revealMessage?.startsWith(revealPrefix)
    ? revealMessage.slice(revealPrefix.length)
    : undefined
  // An explicit jump from global search wins over a previous in-thread search.
  // Close that search so clearing the jump highlight cannot scroll back to it.
  useEffect(() => {
    if (revealId) setSearchOpen(false)
  }, [revealId])
  const target = revealId ?? selectedMatch?.id
  const jumpTarget = bookmarkJump.startsWith(revealPrefix)
    ? bookmarkJump.slice(revealPrefix.length)
    : undefined
  const loaded = (id: string | undefined) =>
    !!id && task.messages.some((message) => message.id === id)
  const targetVisible = loaded(target)
  const jumpLoaded = loaded(jumpTarget)
  // A search hit or a quoted message can be older than the pages on screen.
  const missing = (!!target && !targetVisible) || (!!jumpTarget && !jumpLoaded)
  useEffect(() => {
    if (missing && history.hasMore && !history.busy && !history.error && connected)
      void history.load()
  }, [
    missing,
    task.messages,
    history.hasMore,
    history.busy,
    history.error,
    history.load,
    connected,
  ])
  useEffect(() => {
    setUnreadBannerDismissed(false)
    setUnreadAboveFold(false)
  }, [linkScope])
  useEffect(() => {
    if (!target || !targetVisible) return
    let highlight: ReturnType<typeof setTimeout> | undefined
    let highlighted: HTMLElement | null = null
    const createdMarks: HTMLElement[] = []
    const needle = searchOpen ? filter.trim() : ''
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(`message-${task.id}-${target}`)
      if (element && needle && target !== revealId) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        const textNodes: Text[] = []
        let current = walker.nextNode()
        while (current) {
          const parent = current.parentElement
          if (
            current instanceof Text &&
            current.nodeValue &&
            parent &&
            !parent.closest('button, script, style, mark[data-dovo-search-mark]')
          ) {
            textNodes.push(current)
          }
          current = walker.nextNode()
        }
        const compareNeedle = searchMatchCase ? needle : needle.toLowerCase()
        for (const node of textNodes) {
          const value = node.nodeValue ?? ''
          const hay = searchMatchCase ? value : value.toLowerCase()
          let pos = hay.indexOf(compareNeedle)
          if (pos < 0) continue
          const fragment = document.createDocumentFragment()
          let last = 0
          while (pos >= 0 && createdMarks.length < 40) {
            if (pos > last) fragment.appendChild(document.createTextNode(value.slice(last, pos)))
            const mark = document.createElement('mark')
            mark.dataset.dovoSearchMark = 'true'
            mark.className = 'rounded-sm bg-status-warning/35 px-0.5 text-foreground'
            mark.textContent = value.slice(pos, pos + needle.length)
            fragment.appendChild(mark)
            createdMarks.push(mark)
            last = pos + needle.length
            pos = hay.indexOf(compareNeedle, last)
          }
          if (last < value.length) fragment.appendChild(document.createTextNode(value.slice(last)))
          node.parentNode?.replaceChild(fragment, node)
          if (createdMarks.length >= 40) break
        }
      }
      const scrollTarget = createdMarks[0] ?? element
      scrollTarget?.scrollIntoView({ behavior: revealId ? 'instant' : 'smooth', block: 'center' })
      if (element && target === revealId) {
        highlighted = element
        element.classList.add('studio-search-hit')
        highlight = setTimeout(() => {
          element.classList.remove('studio-search-hit')
          onRevealHandled?.()
        }, 1600)
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      if (highlight) clearTimeout(highlight)
      highlighted?.classList.remove('studio-search-hit')
      for (const mark of createdMarks) {
        const parent = mark.parentNode
        if (!parent) continue
        parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark)
        parent.normalize()
      }
    }
  }, [
    target,
    targetVisible,
    task.id,
    filter,
    revealId,
    onRevealHandled,
    searchOpen,
    searchMatchCase,
  ])
  const { openThreadsAtLastMessage, shortcutOverrides, foldSupersededBackgroundUpdates } =
    useAppPreferences()
  const backgroundCompactionSupported = useWorkspaceSelector(
    (store) => store.snapshot?.backgroundCompactionSupported === true,
  )
  const needsYou = useWorkspaceSelector((store) => {
    const snap = store.snapshot
    if (!snap) return false
    const tasks = snap.workspace?.tasks ?? []
    return (
      (snap.approvals ?? []).some((item) => taskInputVisible(tasks, task.id, item)) ||
      (snap.questions ?? []).some(
        (item) => item.routing !== 'parent' && taskInputVisible(tasks, task.id, item),
      ) ||
      (snap.secureInputs ?? []).some((item) => taskInputVisible(tasks, task.id, item))
    )
  })
  const latestAssistantSignal = useMemo(() => {
    for (let i = task.messages.length - 1; i >= 0; i--) {
      const msg = task.messages[i]
      if (msg?.role === 'assistant') return `${task.id}:${msg.id}:${msg.text.length}`
    }
    return `${task.id}:none`
  }, [task.id, task.messages])
  const lastTurn = task.turns?.at(-1)
  const bookmarks = useMemo(
    () => task.messages.filter((message) => message.role === 'assistant' && message.bookmarked),
    [task.messages],
  )
  const activity = useTaskActivity(
    task.id,
    task.status === 'running',
    conversationArchivedAt,
    task.turns?.some((turn) => turn.provider === 'codex'),
  )
  const projectTimeline = useMemo(createConversationTimeline, [linkScope])
  const timeline = projectTimeline(task)
  const turns = timeline.index.owners
  const retainActivityGroups = useMemo(() => {
    let previous = {
      byMessage: new Map<string, typeof emptyTools>(),
      byTurn: new Map<string, typeof emptyTools>(),
    }
    return (next: typeof previous) => {
      for (const kind of ['byMessage', 'byTurn'] as const)
        for (const [id, tools] of next[kind]) {
          const old = previous[kind].get(id)
          if (
            old &&
            old.length === tools.length &&
            old.every((tool, index) => tool === tools[index])
          )
            next[kind].set(id, old)
        }
      previous = next
      return next
    }
  }, [])
  const activityGroups = useMemo(() => {
    const { byMessage, byTurn, unassigned } = timeline.index.activity(activity.tools)
    return {
      ...retainActivityGroups({ byMessage: new Map(byMessage), byTurn: new Map(byTurn) }),
      unassigned,
    }
  }, [activity.tools, timeline.index, retainActivityGroups])
  const messageCompactions = useMemo(
    () => compactionsByMessage(task),
    [task.compactions, task.turns],
  )
  const retainTurnKeys = useMemo(() => createConversationTurnKeys(), [linkScope])
  const groups = useMemo(
    () => retainTurnKeys(timeline.groups, timeline.index),
    [timeline, retainTurnKeys],
  )
  const groupsRef = useRef(groups)
  groupsRef.current = groups
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(() => new Set())
  const calm = onOpenUpdate !== undefined
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set())
  // A jump to a hidden message leaves it open, so the reader keeps their place.
  useEffect(() => {
    const found = [target, jumpTarget].filter((id) => id !== undefined)
    if (calm && found.some((id) => !revealed.has(id)))
      setRevealed((current) => new Set([...current, ...found]))
  }, [calm, target, jumpTarget, revealed])
  const rich = useMemo(
    () =>
      new Set(
        calm
          ? [...activityGroups.byMessage].flatMap(([id, tools]) =>
              tools.some(hasRichResult) ? [id] : [],
            )
          : [],
      ),
    [calm, activityGroups],
  )
  const rows = useMemo(() => {
    const jumps = [target, jumpTarget].filter((id) => id !== undefined)
    if (calm)
      return projectDirectorThread(groups, {
        revealed: new Set([...revealed, ...jumps]),
        keep: rich,
      }).rows
    return foldSupersededBackgroundUpdates === false
      ? groups.map((group) => ({ kind: 'turn' as const, group }))
      : foldSupersededUpdates(
          groups,
          ({ key, messageIds }) =>
            openFolds.has(key) || jumps.some((id) => messageIds.includes(id)),
        )
  }, [groups, calm, revealed, rich, openFolds, target, jumpTarget, foldSupersededBackgroundUpdates])
  // Hidden work can leave a page too short to scroll, and scrolling is what loads earlier pages.
  useEffect(() => {
    if (!calm || !active || !connected || !history.hasMore || history.busy || history.error) return
    const frame = requestAnimationFrame(() => {
      const root = turnWindow.scrollRoot
      if (root && root.clientHeight > 0 && root.scrollHeight <= root.clientHeight) loadEarlier()
    })
    return () => cancelAnimationFrame(frame)
  }, [
    calm,
    active,
    connected,
    history.hasMore,
    history.busy,
    history.error,
    rows,
    turnWindow,
    loadEarlier,
  ])
  // A jump into a fold leaves it open, so the reader keeps their place when the jump ends.
  useEffect(() => {
    const opened = rows.find((row) => row.kind === 'fold' && row.open && !openFolds.has(row.key))
    if (opened?.kind === 'fold') setOpenFolds((current) => new Set(current).add(opened.key))
  }, [rows, openFolds])
  const visibleGroups = useMemo(
    () => rows.flatMap((row) => (row.kind === 'turn' ? [row.group] : [])),
    [rows],
  )
  useEffect(() => {
    if (!jumpTarget || !jumpLoaded || landedJump.current === bookmarkJump) return
    // The turn mounts now and changes the height of the list, which pulls a smooth scroll back to
    // the latest reply. Land on the turn at once and refine when its message is mounted.
    const center = (id: string) =>
      document.getElementById(id)?.scrollIntoView({ behavior: 'instant', block: 'center' })
    const turn = groupsRef.current.find((group) =>
      group.messages.some((message) => message.id === jumpTarget),
    )
    let secondFrame: number | undefined
    const frame = requestAnimationFrame(() => {
      if (turn) center(`turn-${task.id}-${turn.id}`)
      secondFrame = requestAnimationFrame(() => {
        center(bookmarkJump)
        landedJump.current = bookmarkJump
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame)
    }
  }, [bookmarkJump, jumpTarget, jumpLoaded, task.id])
  const openTurnIds = useMemo(
    () => visibleGroups.map((group) => `turn-${task.id}-${group.id}`),
    [visibleGroups, task.id],
  )
  const openTurnIdsRef = useRef(openTurnIds)
  openTurnIdsRef.current = openTurnIds
  const openedAtLastMessageRef = useRef<string | null>(null)
  useEffect(() => {
    if (!active || !openThreadsAtLastMessage || revealId || !openTurnIds.length) return
    if (openedAtLastMessageRef.current === task.id) return
    openedAtLastMessageRef.current = task.id
    const lastId = openTurnIds.at(-1)
    if (!lastId) return
    const frame = requestAnimationFrame(() => {
      document.getElementById(lastId)?.scrollIntoView({ behavior: 'instant', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [active, openThreadsAtLastMessage, revealId, task.id, openTurnIds])
  const turnCursorRef = useRef<number>(-1)
  useEffect(() => {
    turnCursorRef.current = openTurnIds.length - 1
  }, [task.id, openTurnIds.length])
  useEffect(() => {
    if (!active) return
    const findVisibleTurnIndex = (ids: readonly string[]): number => {
      const elements = ids.map((id) => document.getElementById(id))
      const first = elements.find((el): el is HTMLElement => el !== null)
      const scroller = first?.closest<HTMLElement>('.studio-conversation-scroll')
      const topEdge = (scroller?.getBoundingClientRect().top ?? 0) + 72
      let candidate = -1
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i]
        if (!el) continue
        if (el.getBoundingClientRect().top <= topEdge) candidate = i
        else break
      }
      if (candidate >= 0) return candidate
      if (turnCursorRef.current >= 0 && turnCursorRef.current < ids.length) {
        return turnCursorRef.current
      }
      return ids.length - 1
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const ids = openTurnIdsRef.current
      if (!ids.length) return
      const prev = matchesApplicationShortcut(event, 'prevTurn', shortcutOverrides)
      const next = !prev && matchesApplicationShortcut(event, 'nextTurn', shortcutOverrides)
      if (!prev && !next) return
      event.preventDefault()
      const current = findVisibleTurnIndex(ids)
      const nextIndex = prev ? Math.max(0, current - 1) : Math.min(ids.length - 1, current + 1)
      turnCursorRef.current = nextIndex
      const id = ids[nextIndex]
      if (!id) return
      document
        .getElementById(id)
        ?.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'start' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, shortcutOverrides, task.id])
  const handoffTask = useMemo(
    () => ({
      ...task,
      harness: fullTask?.harness ?? liveTask.harness,
      agentId: fullTask?.agentId ?? liveTask.agentId,
    }),
    [task, fullTask?.harness, fullTask?.agentId, liveTask.harness, liveTask.agentId],
  )
  const handoffs = useMemo(
    () =>
      conversationHarnessHandoffs(handoffTask, history.hasMore, groups, {
        agents: handoffAgents,
        acpInstallations,
      }),
    [handoffTask, history.hasMore, groups, handoffAgents, acpInstallations],
  )
  const retention = useRef({ groups, seeking: false, trim: history.trim })
  useEffect(() => {
    retention.current = {
      groups,
      seeking: missing || !!restoreTurn,
      trim: history.trim,
    }
  })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = turnWindow.subscribe(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const root = turnWindow.scrollRoot
        const { groups, seeking, trim } = retention.current
        // Only at the live end can distant earlier pages leave without moving the reader.
        if (seeking || !root || root.scrollHeight - root.clientHeight - root.scrollTop > 16) return
        trim(groups.find((group) => turnWindow.mounted.has(group.key))?.messages[0]?.id)
      }, 1000)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [turnWindow])
  const emptyDraft =
    task.status === 'draft' &&
    !task.messages.length &&
    !task.queue?.length &&
    !task.turns?.length &&
    !task.historyBefore &&
    !task.compactions?.length &&
    !activity.tools.length &&
    !activity.error &&
    !history.error &&
    !search.error
  const markers = useMemo(
    () =>
      visibleGroups.map((group) => {
        const prompt =
          group.messages.find((message) => message.role === 'user') ?? group.messages[0]
        const response = group.messages
          .filter((message) => message.role === 'assistant' && message.text.trim())
          .at(-1)
        return {
          id: `turn-${task.id}-${group.id}`,
          label: (
            prompt?.text.trim() ||
            prompt?.attachments?.map((file) => file.name).join(', ') ||
            'Attached files'
          ).slice(0, 180),
          preview: response?.text.trim().slice(0, 320),
          status: group.status,
        }
      }),
    [task.id, visibleGroups],
  )
  const actionTask = fullTask?.threadActions?.length ? fullTask : undefined
  const actionsByMessage = useMemo<ReadonlyMap<string, readonly ThreadAction[]>>(() => {
    const threadActions = actionTask?.threadActions
    if (!threadActions?.length) return emptyActionsByMessage
    const lastByTurn = new Map<string, string>()
    for (const item of task.messages) {
      if (item.turnId) lastByTurn.set(item.turnId, item.id)
    }
    const grouped = new Map<string, ThreadAction[]>()
    for (const action of threadActions) {
      const anchorId = lastByTurn.get(action.runId)
      if (!anchorId) continue
      let list = grouped.get(anchorId)
      if (!list) {
        list = []
        grouped.set(anchorId, list)
      }
      list.push(action)
    }
    return grouped.size ? grouped : emptyActionsByMessage
  }, [actionTask?.threadActions, task.messages])
  const actionScope = actionTask ? botScope(activeRuntimeId, connection) : undefined
  const highlightedMessage = selectedMatch?.id
  const taskRunning = task.status === 'running'
  const startup = providerStartupLabel(fullTask ?? liveTask)
  const latestTurnId = lastTurn?.id
  const taskTurns = timeline.index.orderedTurns
  const cards = useMemo(() => pipelineCards(task.messages), [task.messages])
  const turnContent = useMemo<TurnContent>(
    () => ({
      taskId: task.id,
      cards,
      taskRunning,
      startup,
      latestTurnId,
      connected,
      request,
      onUseTemplate,
      onTerminal,
      onBookmark: history.setBookmark,
      onJumpToMessage: jumpToMessage,
      onRetryPending,
      pullStatus: fullTask?.pullStatus,
      proofSummary: fullTask?.proofSummary,
      recordedChecks,
      turns,
      taskTurns,
      activity: activityGroups,
      compactions: messageCompactions,
      highlightedMessage,
      pending,
      actionTask,
      actionsByMessage,
      actionScope,
      calm,
    }),
    [
      task.id,
      cards,
      taskRunning,
      startup,
      latestTurnId,
      connected,
      request,
      onUseTemplate,
      onTerminal,
      history.setBookmark,
      jumpToMessage,
      onRetryPending,
      fullTask?.pullStatus,
      fullTask?.proofSummary,
      recordedChecks,
      turns,
      taskTurns,
      activityGroups,
      messageCompactions,
      highlightedMessage,
      pending,
      actionTask,
      actionsByMessage,
      actionScope,
      calm,
    ],
  )
  const lastViewedIdx = initialLastViewedTurnId
    ? rows.findIndex((row) => row.kind === 'turn' && row.group.id === initialLastViewedTurnId)
    : -1
  const firstUnreadIdx =
    lastViewedIdx >= 0
      ? rows.findIndex(
          (row, idx) =>
            idx > lastViewedIdx &&
            row.kind === 'turn' &&
            row.group.messages.some((message) => message.role === 'assistant'),
        )
      : -1
  useEffect(() => {
    if (firstUnreadIdx < 0 || unreadBannerDismissed) {
      setUnreadAboveFold(false)
      return
    }
    const update = () => {
      const divider = document.querySelector<HTMLElement>(
        `[data-unread-divider="${CSS.escape(task.id)}"]`,
      )
      const scrollEl = divider?.closest<HTMLElement>('.studio-conversation-scroll')
      if (!divider || !scrollEl) {
        setUnreadAboveFold(false)
        return
      }
      const divRect = divider.getBoundingClientRect()
      const scrollRect = scrollEl.getBoundingClientRect()
      setUnreadAboveFold(divRect.bottom < scrollRect.top + 8)
    }
    const frame = requestAnimationFrame(update)
    const scrollEl = document.querySelector<HTMLElement>('.studio-conversation-scroll')
    scrollEl?.addEventListener('scroll', update, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      scrollEl?.removeEventListener('scroll', update)
    }
  }, [firstUnreadIdx, unreadBannerDismissed, task.id, rows.length])
  const removeBookmark = (messageId: string) => {
    if (!connected) return
    void request(
      '/api/tasks/message/bookmark',
      { id: task.id, messageId, bookmarked: false },
      responses.ok,
    )
      .then(() => history.setBookmark(messageId, false))
      .catch(() => {})
  }
  if (emptyDraft && emptyState) return emptyState
  return (
    <TurnWindowContext value={turnWindow}>
      <TurnAnnouncer
        key={`announcer:${linkScope}`}
        scope={linkScope}
        task={task}
        steps={activity.tools}
        active={active && connected}
      />
      {searchOpen && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 border-b px-3 py-1">
          <Input
            ref={searchInput}
            type="search"
            autoFocus
            aria-label="Search this thread"
            placeholder="Search this thread…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setMatchIndex(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                closeSearch()
              }
              if (event.key === 'Enter' && matches.length)
                setMatchIndex(
                  (index) => (index + (event.shiftKey ? matches.length - 1 : 1)) % matches.length,
                )
            }}
            className="h-7 min-w-36 flex-1 px-2 text-xs"
          />
          <div
            className="inline-flex items-center gap-0.5"
            role="group"
            aria-label="Speaker filter"
          >
            {(
              [
                ['all', 'All'],
                ['user', 'You'],
                ['assistant', 'Agent'],
              ] as const
            ).map(([role, label]) => (
              <Button
                key={role}
                type="button"
                size="sm"
                variant={searchRole === role ? 'secondary' : 'ghost'}
                aria-pressed={searchRole === role}
                className="h-7 px-1.5 text-micro"
                onClick={() => {
                  setSearchRole(role)
                  setMatchIndex(0)
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant={searchMatchCase ? 'secondary' : 'ghost'}
            aria-label="Match case"
            aria-pressed={searchMatchCase}
            className="h-7 px-1.5 font-mono text-micro"
            onClick={() => {
              setSearchMatchCase((value) => !value)
              setMatchIndex(0)
            }}
          >
            Aa
          </Button>
          <span role="status" className="text-xs tabular-nums text-muted-foreground">
            {matches.length ? Math.min(matchIndex + 1, matches.length) : 0}/{matches.length}
            {search.loading ? '…' : search.hasMore ? '+' : ''}
          </span>
          {search.hasMore && (
            <Button
              size="sm"
              variant="ghost"
              disabled={search.loading}
              onClick={() => void search.loadMore()}
            >
              {search.loading ? uiText('Loading…') : 'Older matches'}
            </Button>
          )}
          <IconButton
            label="Previous match"
            className="size-7"
            disabled={!matches.length}
            onClick={() => setMatchIndex((index) => (index + matches.length - 1) % matches.length)}
          >
            <ChevronUp size={14} />
          </IconButton>
          <IconButton
            label="Next match"
            className="size-7"
            disabled={!matches.length}
            onClick={() => setMatchIndex((index) => (index + 1) % matches.length)}
          >
            <ChevronDown size={14} />
          </IconButton>
          <IconButton label="Close thread search" className="size-7" onClick={closeSearch}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {searchOpen && selectedMatch && (
        <p
          className="shrink-0 truncate border-b px-3 py-1 text-xs text-muted-foreground"
          title={selectedMatch.preview}
        >
          {selectedMatch.role === 'user' ? 'You' : 'Agent'} ·{' '}
          {(() => {
            const needle = filter.trim()
            if (!needle) return selectedMatch.preview
            const hay = searchMatchCase
              ? selectedMatch.preview
              : selectedMatch.preview.toLowerCase()
            const targetNeedle = searchMatchCase ? needle : needle.toLowerCase()
            const idx = hay.indexOf(targetNeedle)
            if (idx < 0) return selectedMatch.preview
            return (
              <>
                {selectedMatch.preview.slice(0, idx)}
                <mark className="rounded-sm bg-status-warning/35 px-0.5 text-foreground">
                  {selectedMatch.preview.slice(idx, idx + needle.length)}
                </mark>
                {selectedMatch.preview.slice(idx + needle.length)}
              </>
            )
          })()}
        </p>
      )}
      {(bookmarks.length > 0 || unreadAboveFold) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-hairline bg-surface-l1/75 px-3 py-1 text-xs">
          {bookmarks.length > 0 && (
            <Popover.Root open={bookmarksOpen} onOpenChange={setBookmarksOpen}>
              <Popover.Trigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 gap-1.5 px-2 text-xs text-foreground"
                  aria-label={`Bookmarked replies (${bookmarks.length})`}
                >
                  <Star className="size-3 fill-current text-primary" aria-hidden="true" />
                  <span className="tabular-nums">
                    {bookmarks.length} {bookmarks.length === 1 ? 'bookmark' : 'bookmarks'}
                  </span>
                </Button>
              </Popover.Trigger>
              <Popover.Content
                align="start"
                sideOffset={6}
                aria-label="Bookmarked replies"
                className="studio-menu-surface z-50 max-h-72 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5 text-xs shadow-[var(--skin-shadow-elevation-4)]"
              >
                <div className="space-y-0.5">
                  {bookmarks.map((message, index) => (
                    <div
                      key={message.id}
                      className="flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-control-hover"
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-ink-primary"
                        onClick={() => {
                          jumpToMessage(message.id)
                          setBookmarksOpen(false)
                        }}
                        title={message.text.slice(0, 200)}
                      >
                        <Star
                          className="size-3 shrink-0 fill-current text-primary"
                          aria-hidden="true"
                        />
                        <span className="shrink-0 tabular-nums text-ink-tertiary">
                          {index + 1}.
                        </span>
                        <span className="min-w-0 truncate">
                          {message.text.replace(/\s+/g, ' ').trim().slice(0, 72) ||
                            'Bookmarked reply'}
                        </span>
                      </button>
                      <IconButton
                        label={`Remove bookmark ${index + 1}`}
                        className="size-6 shrink-0 text-ink-tertiary hover:text-destructive"
                        disabled={!connected}
                        onClick={() => removeBookmark(message.id)}
                      >
                        <X size={12} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              </Popover.Content>
            </Popover.Root>
          )}
          {unreadAboveFold && (
            <div className="ml-auto inline-flex items-center gap-1 rounded-full border border-primary/35 bg-primary/10 px-2 py-0.5 text-micro font-medium text-primary">
              <button
                type="button"
                className="inline-flex items-center gap-1 hover:underline"
                onClick={() => {
                  const divider = document.querySelector<HTMLElement>(
                    `[data-unread-divider="${CSS.escape(task.id)}"]`,
                  )
                  divider?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  setUnreadAboveFold(false)
                }}
              >
                <ArrowUp className="size-3" aria-hidden="true" />
                <span>{uiText('Jump to unread')}</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss jump to unread"
                className="ml-0.5 rounded-full p-0.5 hover:bg-primary/15"
                onClick={() => setUnreadBannerDismissed(true)}
              >
                <X className="size-2.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
      {linkError && (
        <p role="alert" className="px-3 py-1 text-xs text-destructive">
          {linkError}
        </p>
      )}
      <ThreadLinkMenu
        key={linkScope}
        task={{ ...task, repositoryId: fullTask?.repositoryId }}
        onSearch={openSearch}
        onCopyThread={copyThread}
        onExportThread={openExportDialog}
        copying={copying}
        canBookmark={(id) => connected && turns.get(id)?.status !== 'running'}
        onBookmark={async (messageId, bookmarked) => {
          await request(
            '/api/tasks/message/bookmark',
            { id: task.id, messageId, bookmarked },
            responses.ok,
          )
          history.setBookmark(messageId, bookmarked)
        }}
        onManagePulls={onManagePulls}
        onBrowser={onBrowser}
        onDetails={openLinkDetails}
        runtimeId={activeRuntimeId ?? undefined}
        onLinkPull={
          fullTask
            ? (url) => {
                selectPull(url)
              }
            : undefined
        }
        linked={(url) => {
          const pull = threadPullLink(url)
          return (
            !!pull &&
            (fullTask?.pullRequest?.url === pull.url ||
              !!fullTask?.linkedPullRequests?.some((item) => item.url === pull.url))
          )
        }}
      >
        <Conversation
          key={linkScope}
          onClickCapture={(event) => {
            if (
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return
            const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
            if (!(anchor instanceof HTMLAnchorElement) || !/^https?:\/\//i.test(anchor.href)) return
            if (!openLink) return
            event.preventDefault()
            event.stopPropagation()
            const url = anchor.href
            setLinkError('')
            try {
              openLink(url, {
                origin: {
                  runtimeId: activeRuntimeId ?? undefined,
                  repositoryId: fullTask?.repositoryId,
                },
                details: openLinkDetails,
                browser: onBrowser,
                signal: linkOperation.current?.signal,
              })
            } catch (cause) {
              setLinkError(cause instanceof Error ? cause.message : String(cause))
            }
          }}
        >
          <ConversationHistory
            positionKey={linkScope}
            navigationKey={target}
            followRequest={followRequest}
            hasEarlier={history.hasMore && connected && !history.error}
            loadingEarlier={history.busy}
            onRestoreAnchor={setRestoreTurn}
            active={active}
            settled={liveTask.archived}
            onReady={onRecentReady}
            onReadingHistory={onReadingHistory}
            onLoadEarlier={
              history.hasMore && !history.busy && !history.error && connected
                ? loadEarlier
                : undefined
            }
          >
            <ConversationContent
              scrollClassName="studio-conversation-scroll"
              className={
                emptyDraft
                  ? 'mx-auto h-full w-full max-w-[var(--chat-max)] gap-0 p-0'
                  : 'studio-conversation-content mx-auto w-full max-w-[var(--chat-max)] gap-5 py-4'
              }
            >
              {liveTask.autoProjectFallback && (
                <p role="note" className="text-xs text-muted-foreground">
                  Scope found no matching project; continued without a project.
                </p>
              )}
              {history.busy && (
                <p role="status" className="text-xs text-muted-foreground">
                  Loading earlier messages…
                </p>
              )}
              {history.hasMore && !!history.error && (
                <Button
                  variant="ghost"
                  disabled={history.busy || !connected}
                  onClick={() => void history.load()}
                >
                  Retry loading earlier messages
                </Button>
              )}
              {search.error && (
                <p role="alert" className="text-xs text-destructive">
                  Could not search older history: {search.error}
                </p>
              )}
              {history.error && (
                <p role="alert" className="text-xs text-destructive">
                  {history.error}
                </p>
              )}
              {emptyDraft && <TaskEmptyState task={fullTask} />}
              <div className="flex flex-col gap-5">
                {rows.map((row, rowIndex) => {
                  if (row.kind === 'fold')
                    return (
                      <SupersededUpdatesPill
                        key={row.key}
                        count={row.count}
                        open={row.open}
                        onToggle={() =>
                          setOpenFolds((current) => {
                            const next = new Set(current)
                            if (row.open) next.delete(row.key)
                            else next.add(row.key)
                            return next
                          })
                        }
                      />
                    )
                  if (row.kind === 'updates')
                    return (
                      <DirectorUpdates
                        key={row.key}
                        updates={row.updates}
                        onOpen={(update) => onOpenUpdate?.(update)}
                      />
                    )
                  const { group } = row
                  const reveal = group.messages.some(
                    (message) =>
                      message.id === highlightedMessage ||
                      message.id === revealId ||
                      `message-${task.id}-${message.id}` === bookmarkJump,
                  )
                  return (
                    <Fragment key={group.key}>
                      {rowIndex === firstUnreadIdx && (
                        <div
                          role="separator"
                          aria-label="New since last visit"
                          data-unread-divider={task.id}
                          className="flex items-center gap-3 text-micro font-medium text-primary"
                        >
                          <span aria-hidden="true" className="h-px flex-1 bg-primary/35" />
                          <span className="rounded-full border border-primary/35 bg-primary/10 px-2.5 py-0.5">
                            {uiText('New since last visit')}
                          </span>
                          <span aria-hidden="true" className="h-px flex-1 bg-primary/35" />
                        </div>
                      )}
                      <ChatTurnSection
                        group={group}
                        pinned={
                          reveal ||
                          restoreTurn === `turn-${task.id}-${group.id}` ||
                          rowIndex >= rows.length - 2 ||
                          group.status === 'running'
                        }
                        reveal={reveal}
                        handoff={handoffs.before.get(group.id)}
                        content={turnContent}
                      />
                    </Fragment>
                  )
                })}
              </div>
              {handoffs.latest && <HarnessHandoffDivider marker={handoffs.latest} />}
              {fullTask?.threadActions
                ?.filter(
                  (action) => !task.messages.some((message) => message.turnId === action.runId),
                )
                .map((action) => (
                  <ThreadActionCard
                    onTerminal={onTerminal}
                    key={`${botScope(activeRuntimeId, connection)}:${action.id}`}
                    task={fullTask}
                    action={action}
                  />
                ))}
              {!calm && (
                <TaskActivity
                  taskId={task.id}
                  connected={connected}
                  request={request}
                  tools={activityGroups.unassigned}
                  showReasoning={task.status === 'running'}
                  working={
                    connected &&
                    task.status === 'running' &&
                    !task.messages.some(
                      (message) =>
                        message.role === 'assistant' && turns.get(message.id)?.status === 'running',
                    )
                  }
                  status={
                    task.status === 'running'
                      ? 'running'
                      : task.status === 'failed'
                        ? 'failed'
                        : task.status === 'cancelled'
                          ? 'cancelled'
                          : 'completed'
                  }
                  error={activity.error}
                />
              )}
              {active && fullTask && !fullTask.replica && (
                <>
                  <ThreadMcpSignIn taskId={task.id} status={task.status} />
                  <ThreadAgentWidgets taskId={task.id} />
                  {!backgroundCompactionSupported && task.status === 'running' && (
                    <span className="sr-only">
                      Background compaction requires an updated runtime.
                    </span>
                  )}
                </>
              )}
              {footer}
            </ConversationContent>
          </ConversationHistory>
          <ConversationRail items={markers} />
          <ConversationScrollButton
            label={
              needsYou ? 'Needs you' : task.status === 'running' ? 'Jump to live output' : undefined
            }
            attention={needsYou}
            newReplySignal={latestAssistantSignal}
            newReplyLabel="New reply"
          />
        </Conversation>
      </ThreadLinkMenu>
      {showEvidence && evidenceRef && <TaskEvidence ref={evidenceRef} history={evidence} />}
      {pull && fullTask && (
        <PullLinkActions
          key={`${linkScope}:${pull.url}`}
          task={fullTask}
          pull={pull}
          onOpen={(url) => onPullLink?.(url) || openPullLink?.(url) || false}
          onClose={() => setSelectedPull(null)}
        />
      )}
      {exportOpen && (
        <MarkdownExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title={fullTask?.title ?? 'Thread'}
          messages={exportData?.messages ?? task.messages}
          turns={exportData?.turns ?? task.turns}
          loading={exportLoading}
          error={exportError}
        />
      )}
    </TurnWindowContext>
  )
}

const emptyActionsByMessage: ReadonlyMap<string, readonly ThreadAction[]> = new Map()

type TurnContent = Pick<
  Parameters<typeof ChatMessage>[0],
  | 'taskId'
  | 'taskRunning'
  | 'latestTurnId'
  | 'connected'
  | 'request'
  | 'onUseTemplate'
  | 'onTerminal'
  | 'onBookmark'
  | 'onJumpToMessage'
  | 'onRetryPending'
  | 'pullStatus'
  | 'proofSummary'
  | 'recordedChecks'
> & {
  turns: ReadonlyMap<string, NonNullable<Task['turns']>[number]>
  cards: ReturnType<typeof pipelineCards>
  taskTurns: Task['turns']
  startup?: string
  activity: {
    byMessage: ReadonlyMap<string, typeof emptyTools>
    byTurn: ReadonlyMap<string, typeof emptyTools>
  }
  compactions: ReadonlyMap<string, typeof emptyCompactions>
  highlightedMessage?: string
  pending?: readonly PendingMessage[] | null
  actionTask?: Task
  actionsByMessage: ReadonlyMap<string, readonly ThreadAction[]>
  actionScope?: number
  calm: boolean
}

type ChatTurnSectionProps = {
  group: ReturnType<ReturnType<typeof createConversationTurnKeys>>[number]
  pinned: boolean
  reveal: boolean
  handoff?: HarnessHandoffMarker
  content: TurnContent
}

/**
 * Completed turns must stay frozen while a later turn streams at 20 fps.
 * Compare only the slices of `content` that actually apply to this turn group.
 */
function sameChatTurnSectionProps(prev: ChatTurnSectionProps, next: ChatTurnSectionProps): boolean {
  if (
    prev.group !== next.group ||
    prev.pinned !== next.pinned ||
    prev.reveal !== next.reveal ||
    prev.handoff !== next.handoff
  )
    return false
  const a = prev.content
  const b = next.content
  if (a === b) return true
  if (
    a.taskId !== b.taskId ||
    a.taskRunning !== b.taskRunning ||
    a.connected !== b.connected ||
    a.request !== b.request ||
    a.onUseTemplate !== b.onUseTemplate ||
    a.onTerminal !== b.onTerminal ||
    a.onBookmark !== b.onBookmark ||
    a.onJumpToMessage !== b.onJumpToMessage ||
    a.onRetryPending !== b.onRetryPending ||
    a.pullStatus !== b.pullStatus ||
    a.proofSummary !== b.proofSummary ||
    a.recordedChecks !== b.recordedChecks ||
    a.calm !== b.calm ||
    a.actionScope !== b.actionScope
  )
    return false
  const groupTurnId = next.group.turn?.id
  if (next.group.turn?.status === 'running' && a.startup !== b.startup) return false
  if (
    a.latestTurnId !== b.latestTurnId &&
    (groupTurnId === a.latestTurnId || groupTurnId === b.latestTurnId)
  )
    return false
  if (groupTurnId && a.taskTurns !== b.taskTurns) {
    if (
      checkpointRestoreNotice(a.taskTurns ?? [], groupTurnId) !==
      checkpointRestoreNotice(b.taskTurns ?? [], groupTurnId)
    )
      return false
  }
  let turnHasActions = false
  for (const message of next.group.messages) {
    const id = message.id
    if (a.cards?.get(id) !== b.cards?.get(id)) return false
    const prevTurn = a.turns.get(id)
    const nextTurn = b.turns.get(id)
    if (prevTurn !== nextTurn) return false
    if (a.activity.byMessage.get(id) !== b.activity.byMessage.get(id)) return false
    if (nextTurn && a.activity.byTurn.get(nextTurn.id) !== b.activity.byTurn.get(nextTurn.id))
      return false
    if (a.compactions.get(id) !== b.compactions.get(id)) return false
    if ((a.highlightedMessage === id) !== (b.highlightedMessage === id)) return false
    if (
      (a.pending?.find((item) => item.message.id === id) ?? null) !==
      (b.pending?.find((item) => item.message.id === id) ?? null)
    )
      return false
    const prevActions = a.actionsByMessage.get(id)
    const nextActions = b.actionsByMessage.get(id)
    if (prevActions?.length || nextActions?.length) {
      turnHasActions = true
      if (
        !prevActions ||
        !nextActions ||
        prevActions.length !== nextActions.length ||
        prevActions.some((item, index) => item !== nextActions[index])
      )
        return false
    }
  }
  if (
    turnHasActions &&
    (a.actionTask?.id !== b.actionTask?.id ||
      a.actionTask?.repositoryId !== b.actionTask?.repositoryId ||
      a.actionTask?.agentId !== b.actionTask?.agentId ||
      a.actionTask?.harness !== b.actionTask?.harness ||
      a.actionTask?.status !== b.actionTask?.status)
  )
    return false
  return true
}

const ChatTurnSection = memo(function ChatTurnSection({
  group,
  pinned,
  reveal,
  handoff,
  content,
}: ChatTurnSectionProps) {
  const {
    turns,
    taskTurns,
    activity,
    compactions,
    highlightedMessage,
    pending,
    actionTask,
    actionsByMessage,
    actionScope,
    cards,
    calm,
    ...messageProps
  } = content
  return (
    <section
      id={`turn-${content.taskId}-${group.id}`}
      data-conversation-anchor
      aria-label={`User request · ${conversationTurnLabel(group.status)}`}
      className="studio-chat-turn flex min-w-0 flex-col gap-3"
      style={
        group.status === 'completed'
          ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 240px' }
          : undefined
      }
    >
      {handoff && <HarnessHandoffDivider marker={handoff} />}
      <DeferredTurn id={group.key} pinned={pinned}>
        {() => {
          const firstAssistant = group.messages.find((message) => message.role === 'assistant')
          const finalAssistant = group.messages
            .filter((message) => message.role === 'assistant')
            .at(-1)
          const restoreNotice = group.turn
            ? checkpointRestoreNotice(taskTurns ?? [], group.turn.id)
            : undefined
          const render = (open: boolean, header?: ReactNode) => (
            <div className="flex flex-col gap-3">
              {group.turn && providerRetryLabel(group.turn) && (
                <p role="status" className="text-xs text-muted-foreground">
                  {providerRetryLabel(group.turn)}
                </p>
              )}
              {group.messages.map((message) => {
                const turn = turns.get(message.id)
                return (
                  <Fragment key={message.id}>
                    {message.id === firstAssistant?.id && header}
                    <ErrorBoundary
                      scope="inline"
                      label="message"
                      diagnosticContext={{ surface: 'chat message' }}
                    >
                      <ChatMessage
                        {...messageProps}
                        pipelineCard={cards?.get(message.id)}
                        workOpen={open}
                        footer={message.id === finalAssistant?.id}
                        final={group.status !== 'running' && message.id === finalAssistant?.id}
                        message={message}
                        turn={turn}
                        groupStatus={group.status}
                        tools={activity.byMessage.get(message.id) ?? emptyTools}
                        summaryTools={
                          turn ? (activity.byTurn.get(turn.id) ?? emptyTools) : emptyTools
                        }
                        compactions={compactions.get(message.id) ?? emptyCompactions}
                        highlighted={highlightedMessage === message.id}
                        pending={pending?.find((item) => item.message.id === message.id) ?? null}
                        restoreNotice={restoreNotice}
                      />
                      {actionTask &&
                        actionsByMessage
                          .get(message.id)
                          ?.map((action) => (
                            <ThreadActionCard
                              onTerminal={content.onTerminal}
                              key={`${actionScope}:${action.id}`}
                              task={actionTask}
                              action={action}
                            />
                          ))}
                    </ErrorBoundary>
                  </Fragment>
                )
              })}
            </div>
          )
          // Keep the message tree mounted as an optimistic prompt gains its turn.
          return (
            <TurnWork
              turn={group.turn}
              startup={group.turn?.status === 'running' ? content.startup : undefined}
              reveal={reveal}
              calm={calm}
            >
              {render}
            </TurnWork>
          )
        }}
      </DeferredTurn>
    </section>
  )
}, sameChatTurnSectionProps)
