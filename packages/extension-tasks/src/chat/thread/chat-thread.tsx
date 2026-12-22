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
  readConversationHistory,
  responses,
  projectUserThread,
  projectLinkedAgentRuns,
  type HiddenAgentWorkAnchor,
  type LinkedAgentRun,
  type Subagent,
  type TerminalInfo,
  type ThreadLane,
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
import { ChatMessage } from './chat-message'
import { TaskEmptyState } from '../../task-creation/task-empty-state'
import type { LinkTarget } from '@dovo/studio-core/links'
import { DeferredTurn } from './deferred-turn'
import { TurnWindow, TurnWindowContext } from './turn-window'
import { TurnWork } from './turn-work'
import { PullLinkActions } from './pull-link-actions'
import { ThreadLinkMenu } from './thread-link-menu'
import { conversationTurnLabel, createConversationTurnKeys } from './conversation-turns'
import { compactionsByMessage } from './compactions-by-message'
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
import { LiveLinkedWorkBlock, MidTurnOutcomeBadge, SettledRunStrip } from './linked-work-block'
import { ThreadMcpSignIn } from './mcp-sign-in'
import { ThreadAgentWidgets } from './thread-agent-widgets'
import { Star, ChevronUp, ChevronDown, X, ArrowRightLeft } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Conversation,
  ConversationContent,
  ConversationHistory,
  ConversationRail,
  ConversationScrollButton,
  Button,
  IconButton,
} from '@dovo/studio-ui'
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

export function ChatThread({
  task: liveTask,
  onUseTemplate,
  onTerminal,
  pending,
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
  lane,
  onInspectAgent,
  agentAnchorLabel,
  linkedAgentSubthread,
  linkedAgentSubagents,
  linkedAgentTerminals,
  familyNeedsApproval,
  familyNeedsInput,
  agentDrawerOpen,
  onPinAgentDrawer,
  onReview,
  onApplyToWork,
  onFocusSubagent,
  onStopSubagent,
}: {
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
  lane?: ThreadLane
  onInspectAgent?: () => void
  agentAnchorLabel?: string
  linkedAgentSubthread?: Task
  linkedAgentSubagents?: readonly Subagent[]
  linkedAgentTerminals?: readonly TerminalInfo[]
  familyNeedsApproval?: boolean
  familyNeedsInput?: boolean
  agentDrawerOpen?: boolean
  onPinAgentDrawer?: (runId?: string) => void
  onReview?: () => void
  onApplyToWork?: (text: string, sourceAssistantMessageId?: string) => Promise<void> | void
  onFocusSubagent?: (subagentTaskId: string, title: string) => void
  onStopSubagent?: (subagentTaskId: string) => void
  onUseTemplate?: (prompt: string) => void
  /** Shows the terminal after a chat command ran in it. */
  onTerminal?: (terminalId: string) => void
  pending?: readonly PendingMessage[] | null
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
  const { request, connected, connection, activeRuntimeId } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const linkScope = JSON.stringify([connection?.address, connection?.token, liveTask.id])
  const [recentScope, setRecentScope] = useState('')
  const onRecentReady = useCallback(() => setRecentScope(linkScope), [linkScope])
  const history = useConversationHistory(liveTask, recentScope === linkScope)
  const userProjection = useMemo(
    () => (lane === 'user' ? projectUserThread(history.task) : null),
    [lane, history.task],
  )
  const task = userProjection ? userProjection.task : history.task
  const hiddenAnchors = userProjection?.hiddenAnchors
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
  useLayoutEffect(() => {
    if (!active) copyOperation.current?.abort()
    return () => copyOperation.current?.abort()
  }, [active, linkScope, task.historyRevision])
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
  useEffect(() => {
    if (!bookmarkJump) return
    const frame = requestAnimationFrame(() =>
      document
        .getElementById(bookmarkJump)
        ?.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'center' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [bookmarkJump])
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
  const [matchIndex, setMatchIndex] = useState(0)
  const filter = useDeferredValue(searchOpen ? query : '')
  const search = useThreadSearch(task, filter)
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
  const targetVisible = !!target && task.messages.some((message) => message.id === target)
  useEffect(() => {
    if (
      target &&
      !task.messages.some((message) => message.id === target) &&
      history.hasMore &&
      !history.busy &&
      !history.error &&
      connected
    )
      void history.load()
  }, [target, task.messages, history.hasMore, history.busy, history.error, history.load, connected])
  useEffect(() => {
    if (!target || !targetVisible) return
    let highlight: ReturnType<typeof setTimeout> | undefined
    let highlighted: HTMLElement | null = null
    const frame = requestAnimationFrame(() => {
      const element = document.getElementById(`message-${task.id}-${target}`)
      element?.scrollIntoView({ behavior: revealId ? 'instant' : 'smooth', block: 'center' })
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
    }
  }, [target, targetVisible, task.id, filter, revealId, onRevealHandled])
  const { openThreadsAtLastMessage, shortcutOverrides } = useAppPreferences()
  const backgroundCompactionSupported = useWorkspaceSelector(
    (store) => store.snapshot?.backgroundCompactionSupported === true,
  )
  const userMessageIds = useMemo(
    () => task.messages.filter((message) => message.role === 'user').map((message) => message.id),
    [task.messages],
  )
  const openedAtLastMessageRef = useRef<string | null>(null)
  useEffect(() => {
    if (!active || !openThreadsAtLastMessage || revealId || !userMessageIds.length) return
    if (openedAtLastMessageRef.current === task.id) return
    openedAtLastMessageRef.current = task.id
    const lastId = userMessageIds.at(-1)
    if (!lastId) return
    const frame = requestAnimationFrame(() => {
      document
        .getElementById(`message-${task.id}-${lastId}`)
        ?.scrollIntoView({ behavior: 'instant', block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [active, openThreadsAtLastMessage, revealId, task.id, userMessageIds])
  const turnCursorRef = useRef<number>(-1)
  useEffect(() => {
    turnCursorRef.current = userMessageIds.length - 1
  }, [task.id, userMessageIds.length])
  useEffect(() => {
    if (!active || !userMessageIds.length) return
    const onKeyDown = (event: KeyboardEvent) => {
      const prev = matchesApplicationShortcut(event, 'prevTurn', shortcutOverrides)
      const next = !prev && matchesApplicationShortcut(event, 'nextTurn', shortcutOverrides)
      if (!prev && !next) return
      event.preventDefault()
      const current =
        turnCursorRef.current < 0 || turnCursorRef.current >= userMessageIds.length
          ? userMessageIds.length - 1
          : turnCursorRef.current
      const nextIndex = prev
        ? Math.max(0, current - 1)
        : Math.min(userMessageIds.length - 1, current + 1)
      turnCursorRef.current = nextIndex
      const id = userMessageIds[nextIndex]
      if (!id) return
      document
        .getElementById(`message-${task.id}-${id}`)
        ?.scrollIntoView({ behavior: reducedMotion() ? 'instant' : 'smooth', block: 'start' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, shortcutOverrides, task.id, userMessageIds])
  const lastTurn = task.turns?.at(-1)
  const bookmarks = useMemo(
    () => task.messages.filter((message) => message.role === 'assistant' && message.bookmarked),
    [task.messages],
  )
  const activity = useTaskActivity(task.id, task.status === 'running', conversationArchivedAt)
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
      seeking: (!!target && !targetVisible) || !!restoreTurn,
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
      groups.map((group) => {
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
    [task.id, groups],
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
  const linkedAgentRunning = linkedAgentSubthread?.status === 'running'
  const linkedRuns = useMemo(
    () => projectLinkedAgentRuns(history.task, linkedAgentSubthread),
    [history.task, linkedAgentSubthread],
  )
  const settledRunByAssistantId = useMemo<ReadonlyMap<string, LinkedAgentRun>>(() => {
    if (!linkedRuns.length) return emptySettledRuns
    const map = new Map<string, LinkedAgentRun>()
    for (const run of linkedRuns) {
      if (run.status !== 'running' && run.mainAssistantMessageId) {
        map.set(run.mainAssistantMessageId, run)
      }
    }
    return map.size ? map : emptySettledRuns
  }, [linkedRuns])
  const activeLinkedRun = useMemo(
    () =>
      linkedAgentRunning
        ? (linkedRuns.find((run) => run.status === 'running') ?? linkedRuns.at(-1))
        : undefined,
    [linkedAgentRunning, linkedRuns],
  )
  const startup = providerStartupLabel(fullTask ?? liveTask)
  const latestTurnId = lastTurn?.id
  const taskTurns = timeline.index.orderedTurns
  const turnContent = useMemo<TurnContent>(
    () => ({
      taskId: task.id,
      taskRunning,
      workRunning: taskRunning || linkedAgentRunning,
      startup,
      latestTurnId,
      connected,
      request,
      onUseTemplate,
      onTerminal,
      onBookmark: history.setBookmark,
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
      hiddenAnchors,
      settledRunByAssistantId,
      onInspectAgent,
      onPinAgentDrawer,
      onReview,
      onApplyToWork,
      agentAnchorLabel,
    }),
    [
      task.id,
      taskRunning,
      linkedAgentRunning,
      startup,
      latestTurnId,
      connected,
      request,
      onUseTemplate,
      onTerminal,
      history.setBookmark,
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
      hiddenAnchors,
      settledRunByAssistantId,
      onInspectAgent,
      onPinAgentDrawer,
      onReview,
      onApplyToWork,
      agentAnchorLabel,
    ],
  )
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
        <div className="flex shrink-0 items-center justify-end gap-1 border-b px-3 py-1">
          <input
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
            className="h-7 min-w-0 flex-1 rounded border bg-background px-2 text-xs"
          />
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
              {search.loading ? 'Loading…' : 'Older matches'}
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
          {selectedMatch.role === 'user' ? 'You' : 'Agent'} · {selectedMatch.preview}
        </p>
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
              {!!bookmarks.length && (
                <nav
                  aria-label="Bookmarked replies"
                  className="flex flex-wrap gap-1 rounded-md border p-2"
                >
                  {bookmarks.map((message, index) => (
                    <Button
                      key={message.id}
                      size="sm"
                      variant="ghost"
                      className="h-7 max-w-52 truncate text-xs"
                      onClick={() => {
                        const id = `message-${task.id}-${message.id}`
                        setBookmarkJump(id)
                        document.getElementById(id)?.scrollIntoView({
                          behavior: reducedMotion() ? 'instant' : 'smooth',
                          block: 'center',
                        })
                      }}
                      title={message.text.slice(0, 180)}
                    >
                      <Star className="size-3 fill-current" /> {index + 1}.{' '}
                      {message.text.slice(0, 32)}
                    </Button>
                  ))}
                </nav>
              )}
              {emptyDraft && <TaskEmptyState task={fullTask} />}
              <div className="flex flex-col gap-5">
                {groups.map((group, groupIndex) => {
                  const reveal = group.messages.some(
                    (message) =>
                      message.id === highlightedMessage ||
                      message.id === revealId ||
                      `message-${task.id}-${message.id}` === bookmarkJump,
                  )
                  return (
                    <ChatTurnSection
                      key={group.key}
                      group={group}
                      pinned={
                        reveal ||
                        restoreTurn === `turn-${task.id}-${group.id}` ||
                        groupIndex >= groups.length - 2 ||
                        group.status === 'running'
                      }
                      reveal={reveal}
                      handoff={handoffs.before.get(group.id)}
                      content={turnContent}
                    />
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
              {linkedAgentSubthread &&
                (linkedAgentRunning || familyNeedsApproval || familyNeedsInput) && (
                  <LiveLinkedWorkBlock
                    agentSubthread={linkedAgentSubthread}
                    activeRun={activeLinkedRun}
                    subagents={linkedAgentSubagents}
                    activeTerminals={linkedAgentTerminals}
                    needsApproval={familyNeedsApproval}
                    needsInput={familyNeedsInput}
                    drawerOpen={agentDrawerOpen}
                    onPinDrawer={onPinAgentDrawer}
                    onTerminal={onTerminal}
                    onFocusSubagent={onFocusSubagent}
                    onStopSubagent={onStopSubagent}
                  />
                )}
              <TaskActivity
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
          <ConversationScrollButton />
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
    </TurnWindowContext>
  )
}

const emptyActionsByMessage: ReadonlyMap<string, readonly ThreadAction[]> = new Map()
const emptySettledRuns: ReadonlyMap<string, LinkedAgentRun> = new Map()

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
  | 'pullStatus'
  | 'proofSummary'
  | 'recordedChecks'
> & {
  workRunning?: boolean
  turns: ReadonlyMap<string, NonNullable<Task['turns']>[number]>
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
  hiddenAnchors?: ReadonlyMap<string, HiddenAgentWorkAnchor>
  settledRunByAssistantId?: ReadonlyMap<string, LinkedAgentRun>
  onInspectAgent?: () => void
  onPinAgentDrawer?: (runId?: string) => void
  onReview?: () => void
  onApplyToWork?: (text: string, sourceAssistantMessageId?: string) => Promise<void> | void
  agentAnchorLabel?: string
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
    a.workRunning !== b.workRunning ||
    a.connected !== b.connected ||
    a.request !== b.request ||
    a.onUseTemplate !== b.onUseTemplate ||
    a.onTerminal !== b.onTerminal ||
    a.onBookmark !== b.onBookmark ||
    a.pullStatus !== b.pullStatus ||
    a.proofSummary !== b.proofSummary ||
    a.recordedChecks !== b.recordedChecks ||
    a.actionScope !== b.actionScope ||
    a.onInspectAgent !== b.onInspectAgent ||
    a.onPinAgentDrawer !== b.onPinAgentDrawer ||
    a.onReview !== b.onReview ||
    a.onApplyToWork !== b.onApplyToWork ||
    a.agentAnchorLabel !== b.agentAnchorLabel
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
    const prevTurn = a.turns.get(id)
    const nextTurn = b.turns.get(id)
    if (prevTurn !== nextTurn) return false
    if (a.activity.byMessage.get(id) !== b.activity.byMessage.get(id)) return false
    if (nextTurn && a.activity.byTurn.get(nextTurn.id) !== b.activity.byTurn.get(nextTurn.id))
      return false
    if (a.compactions.get(id) !== b.compactions.get(id)) return false
    if (a.hiddenAnchors?.get(id) !== b.hiddenAnchors?.get(id)) return false
    if (a.settledRunByAssistantId?.get(id) !== b.settledRunByAssistantId?.get(id)) return false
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
    hiddenAnchors,
    settledRunByAssistantId,
    onInspectAgent,
    onPinAgentDrawer,
    onReview,
    onApplyToWork,
    agentAnchorLabel,
    workRunning,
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
              {group.messages.map((message, messageIndex) => {
                const turn = turns.get(message.id)
                const settledRun =
                  message.role === 'assistant'
                    ? settledRunByAssistantId?.get(message.id)
                    : undefined
                const precedingUserText =
                  message.role === 'assistant' && message.forkedMidTurn
                    ? [...group.messages.slice(0, messageIndex)]
                        .reverse()
                        .find((item) => item.role === 'user')
                        ?.text.trim()
                    : undefined
                return (
                  <Fragment key={message.id}>
                    {message.id === firstAssistant?.id && header}
                    {settledRun && (
                      <SettledRunStrip
                        run={settledRun}
                        showCheckpoint={!turn?.checkpoint}
                        onReview={onReview}
                        onPinDrawer={onPinAgentDrawer}
                      />
                    )}
                    <ChatMessage
                      {...messageProps}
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
                    {message.role === 'assistant' && message.forkedMidTurn && (
                      <MidTurnOutcomeBadge
                        messageId={message.id}
                        delivery={
                          message.forkedDelivery ?? (message.forkedSteered ? 'steered' : 'answered')
                        }
                        canApply={Boolean(workRunning && content.connected)}
                        applyText={precedingUserText || message.text.trim()}
                        onApplyToWork={onApplyToWork}
                      />
                    )}
                    {(() => {
                      const anchor = hiddenAnchors?.get(message.id)
                      if (!anchor) return null
                      const stepSummary = `${anchor.hiddenStepCount} background ${anchor.hiddenStepCount === 1 ? 'step' : 'steps'}`
                      const summary = agentAnchorLabel
                        ? `${stepSummary} · ${agentAnchorLabel}`
                        : stepSummary
                      return (
                        <button
                          type="button"
                          data-agent-work-anchor
                          onClick={() =>
                            onPinAgentDrawer ? onPinAgentDrawer() : onInspectAgent?.()
                          }
                          className="group inline-flex w-fit max-w-full items-center gap-2 rounded-full border border-border/60 bg-muted/35 px-3 py-1 text-[11px] text-muted-foreground transition-colors hover:border-border hover:bg-muted/60 hover:text-foreground"
                        >
                          <span
                            aria-hidden="true"
                            className={`size-1.5 shrink-0 rounded-full ${
                              workRunning ? 'animate-pulse bg-sky-400' : 'bg-emerald-400/80'
                            }`}
                          />
                          <span className="truncate">{summary}</span>
                          <span className="shrink-0 font-medium text-foreground/80 group-hover:text-foreground">
                            Inspect ›
                          </span>
                        </button>
                      )
                    })()}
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
            >
              {render}
            </TurnWork>
          )
        }}
      </DeferredTurn>
    </section>
  )
}, sameChatTurnSectionProps)
