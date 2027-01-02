import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { TaskPipelineProgress } from './task-pipeline-progress'
import type { WorkspaceControls } from '../chat/composer/composer-workspace'
import { InlineThreadSuggestions } from '../chat/thread-sharing'
import { CodeReviewCard } from '../review/code-review-card'
import type { CodeFinding } from '@dovo/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { useApplicationState } from '@dovo/studio-core/state'
import { useScopedError } from '@dovo/studio-core/scoped-error'
import {
  randomUUID,
  runtimeRecoveryScope,
  taskBudgetUsage,
  taskFailureVersion,
  taskPreparation,
  mergePendingMessages,
  isPendingMessageReconciledBySnapshot,
  pendingMessageQueue,
  startingConversationMessage,
  isDirector,
  taskFamilyIds,
  type PendingMessage,
  type ArtifactReference,
} from '@dovo/protocol'
import { ComposerActivity } from '../chat/composer/composer-activity'
import { RunControls } from '../chat/actions/run-controls'
import { ActiveSessionGrantsBanner } from '../chat/approval-action-card'
import { FloatingMiniComposer, SelectiveCompactionBanner } from '../chat/competitive-workspace-ui'
import {
  ReasoningBudgetWarningBanner,
  ThreadMediaFilmstripDrawer,
  WorktreeCompareAndCherryPickPanel,
} from '../chat/daily-ergonomics-ui'
import { ActiveThreadBarriersBanner } from '../chat/wait-for-threads-dialog'
import { LinkSubthreadsDialog } from '../list/link-subthreads-dialog'
import {
  detectReasoningBudgetExhaustion,
  promoteSubthreadResultSchema,
  removableThreadParent,
  taskHasParentLink,
  worktreeCherryPickResponseSchema,
  threadWaitBarrierListResponseSchema,
  threadWaitBarrierSingleResponseSchema,
  type SelectiveCompactionRecord,
  type ThreadCompletionWatch,
  type ThreadMediaItem,
  type ThreadWaitBarrier,
  type WorktreeCompareFile,
} from '@dovo/protocol'
import { Schema } from 'effect'
import {
  useAppPreferences,
  useStudioHost,
  responses,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import type { ConversationActions } from './thread-workspace-actions'
import { useCommittedCallback } from './use-committed-callback'
import type { EvidenceAction } from '../chat/thread/task-evidence'
import { ChatThread } from '../chat/thread/chat-thread'
import { Composer } from '../chat/composer/composer'
import { MachineHandoffNotice } from './machine-handoff-notice'
import { ScheduledMoveNotice, SideConversationsElsewhere } from './thread-move-notices'
import { SpendPauseNotice } from './spend-pause-notice'
import { DecisionDeckPauseNotice } from './decision-deck-pause-notice'
import { QuotaResumeNotice } from './quota-resume-notice'
import type { SelectRemoteProject } from '../chat/composer/composer-project'
import type { StartupLaunch } from '../task-creation/startup-draft'
import { TaskEmptyState } from '../task-creation/task-empty-state'
import { PreparationProgress } from '../chat/thread/preparation-progress'
import { ReviewCommentsTray } from '../chat/thread/review-comments-tray'
import { ReviewFindings } from '../chat/thread/review-findings'
import { ActiveSubagentsStrip } from './active-subagents-strip'
import { SupervisionStrip } from '../bots/orchestrator/supervision-strip'
import { DirectorRequests } from '../directors/director-requests'
import { DirectorStatusLine } from '../directors/director-status-line'
import { DirectorWorkerBar } from '../directors/director-worker-bar'
import { useOpenDirectorUpdate } from '../directors/use-open-director-update'
import { useUserAction } from './use-user-action'
import { useTaskViewed } from '../chat/thread/use-task-viewed'
import { Button, ErrorBoundary } from '@dovo/studio-ui'
import { ArtifactOpenContext } from '../chat/artifact-open-context'
import { TaskPullLinkDialog } from '../dialogs/task-pull-link-dialog'
import { ChatImageEditProvider } from '../chat/composer/chat-image-edit'
import { ConversationVisibilityContext } from '../chat/conversation-visibility'
const conversationPreferenceKeys = ['collapseComposerOnScroll', 'minimalComposer'] as const
const EMPTY_THREAD_PENDING: readonly PendingMessage[] = []

function LinkParentSubthreadsModal({
  task,
  connected,
  busy,
  error,
  onOpenChange,
  onConfirm,
}: {
  task: Task
  connected: boolean
  busy: boolean
  error: string
  onOpenChange: (open: boolean) => void
  onConfirm: (input: { parentTaskId: string; label?: string }) => void
}) {
  const { workspaceTasks } = useSelectedWorkspace((store) => ({
    workspaceTasks: store.workspace?.tasks,
  }))
  const candidates = useMemo(
    () =>
      (workspaceTasks ?? [])
        .filter((t) => !t.archived && !t.archivedAt && !t.replica && t.id !== task.id)
        .map((t) => ({
          taskId: t.id,
          title: t.title || t.id,
          status: t.status,
        })),
    [workspaceTasks, task.id],
  )
  return (
    <LinkSubthreadsDialog
      open
      onOpenChange={onOpenChange}
      childTitles={[task.title || task.id]}
      candidates={candidates}
      busy={busy}
      error={error}
      onConfirm={(input) => {
        if (!connected) return
        onConfirm(input)
      }}
    />
  )
}

const sharedViewerClientId = `desk-${randomUUID()}`
const pendingViewerPresenceClears = new Map<string, ReturnType<typeof setTimeout>>()

export function TaskConversation({
  task,
  historyLoaded,
  historyError,
  onRetryHistory,
  historyRetrying = false,
  historyRetryError = '',
  historyUnauthorized = false,
  onReview,
  onCodeReview,
  onOpenAgents,
  onOpenBotSettings,
  onTerminal,
  onBrowser,
  onPullLink,
  onArtifact,
  revealMessage,
  approvalId,
  questionId,
  questionNavigation,
  onRevealHandled,
  onAside,
  visible,
  quotaCommand,
  composerInsert,
  onComposerInsertApplied,
  temporary,
  workspaceControls,
  onSelectRemote,
  onStartBackground,
  launch,
  onWorkspaceActions,
}: {
  task: Task
  temporary?: boolean
  workspaceControls?: WorkspaceControls
  onSelectRemote?: SelectRemoteProject
  onStartBackground?: (task: Task) => void
  /** Starters and onboarding, shown beneath the composer on Start Thread. */
  launch?: StartupLaunch
  /** Reports what the header and panels around this conversation can offer, then null on close. */
  onWorkspaceActions?: (actions: ConversationActions | null) => void
  historyLoaded?: boolean
  historyError?: string
  onRetryHistory?: () => void
  historyRetrying?: boolean
  historyRetryError?: string
  historyUnauthorized?: boolean
  onReview: () => void
  onCodeReview?: (finding?: CodeFinding) => void
  onOpenAgents?: () => void
  onOpenBotSettings?: () => void
  onTerminal?: (terminalId: string) => void
  onBrowser?: (url: string) => void
  onPullLink?: (url: string) => boolean
  onArtifact?: (reference: ArtifactReference) => void
  revealMessage?: string
  approvalId?: string
  questionId?: string
  /** Changes with each explicit navigation to `questionId`, including a repeat of the same one. */
  questionNavigation?: string
  onRevealHandled?: () => void
  /** Opens side chats, showing a newly created draft agent side chat when provided. */
  onAside?: (childId?: string) => void
  visible: boolean
  quotaCommand?: boolean
  composerInsert?: { id: string; text: string; once?: boolean; replaceKey?: string } | null
  onComposerInsertApplied?: () => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const userAction = useUserAction(task.id)
  const [showAllNotices, setShowAllNotices] = useState(false)

  const { collapseComposerOnScroll, minimalComposer } = useAppPreferences(
    conversationPreferenceKeys,
  )
  const [templateInsert, setTemplateInsert] = useState<{
    id: string
    text: string
    taskId: string
  } | null>(null)
  const pendingTemplate = templateInsert?.taskId === task.id ? templateInsert : null
  const [recoveryInsert, setRecoveryInsert] = useState<{
    id: string
    text: string
    taskId: string
    scope: string
    once: true
    done: () => void
  } | null>(null)
  const useTemplate = useCallback(
    (text: string) => {
      setComposerCollapsed(false)
      setTemplateInsert({ id: randomUUID(), text, taskId: task.id })
    },
    [task.id],
  )
  const [composerCollapsed, setComposerCollapsed] = useState(false)
  const [projectMoving, setProjectMoving] = useState(false)
  const composer = useRef<HTMLDivElement>(null)
  const readingHistory = useCallback(() => {
    // Typing and focus expansion resize the viewport; they must never collapse the editor.
    if (
      minimalComposer &&
      collapseComposerOnScroll &&
      !composer.current?.contains(document.activeElement)
    )
      setComposerCollapsed(true)
  }, [collapseComposerOnScroll, minimalComposer])
  const [managePullTask, setManagePullTask] = useState<string | null>(null)
  const [evidenceAction, setEvidenceAction] = useState<EvidenceAction | null>(null)
  const [mediaOpen, setMediaOpen] = useState(false)
  const [mediaItems, setMediaItems] = useState<ThreadMediaItem[]>([])
  const [mediaTotal, setMediaTotal] = useState(0)
  const [mediaCursor, setMediaCursor] = useState<string | undefined>(undefined)
  const mediaLoadingRef = useRef(false)
  const [compareOpen, setCompareOpen] = useState(false)
  const [compareFiles, setCompareFiles] = useState<WorktreeCompareFile[]>([])
  const [compareBusy, setCompareBusy] = useState(false)
  const [compareError, setCompareError] = useState('')
  const [completionWatches, setCompletionWatches] = useState<ThreadCompletionWatch[]>([])
  const [threadBarriers, setThreadBarriers] = useState<ThreadWaitBarrier[]>([])
  const [linkParentDialogOpen, setLinkParentDialogOpen] = useState(false)
  const [linkParentBusy, setLinkParentBusy] = useState(false)
  const [linkParentError, setLinkParentError] = useState('')
  const [dismissedReasoningWarnTurn, setDismissedReasoningWarnTurn] = useState('')
  const viewerClientId = useRef(sharedViewerClientId)
  const [followRequest, setFollowRequest] = useState(0)
  const followLatest = useCallback(() => setFollowRequest((revision) => revision + 1), [])
  const [pending, setPending] = useApplicationState<
    (PendingMessage & { scope: string; seenInJournal?: boolean })[]
  >([])
  const hasAcceptedLocalPending = pending.some(
    (item) => item.taskId === task.id && item.acceptedAtRevision !== undefined,
  )
  const director = isDirector(task)
  const linkedRequestId = questionId ?? approvalId
  const selectConversationWorkspace = useCallback(
    (store: WorkspaceContextValue) => {
      const tasks = store.workspace?.tasks ?? []
      const worktreeCherryPickSupported = store.snapshot?.worktreeCherryPickSupported === true
      const sibling =
        worktreeCherryPickSupported && task.repositoryId
          ? tasks.find(
              (candidate) =>
                candidate.id !== task.id &&
                !candidate.archived &&
                candidate.repositoryId === task.repositoryId &&
                ((task.raceId && candidate.raceId === task.raceId) ||
                  candidate.checkoutBranch !== task.checkoutBranch),
            )
          : undefined
      const groupedParentId = task.groupedParent?.threadId
      const parentLink = removableThreadParent(task)
      const parentLinkId = parentLink?.parentTaskId
      const botJobBotId = task.botJob?.botId
      // A Director answers its crew in the request deck, which leaves the composer in use.
      const blockingIds = director ? new Set([task.id]) : taskFamilyIds(tasks, task.id)
      const blocks = (item: { taskId: string; routing?: 'parent' | 'human' }) =>
        item.routing !== 'parent' && blockingIds.has(item.taskId)
      const isCrewRequest = (item: { id: string; taskId: string }) =>
        director && item.id === linkedRequestId && item.taskId !== task.id
      return {
        pendingMessages: store.pendingMessages,
        connection: store.connection,
        project: store.workspace.repositories.find(
          (repository) => repository.id === task.repositoryId,
        ),
        hasBlockingInput:
          (store.snapshot?.approvals ?? []).some(blocks) ||
          (store.snapshot?.questions ?? []).some(blocks) ||
          (store.snapshot?.secureInputs ?? []).some(blocks),
        linkIsCrewRequest:
          (store.snapshot?.approvals ?? []).some(isCrewRequest) ||
          (store.snapshot?.questions ?? []).some(isCrewRequest),
        detailLoaded:
          !store.snapshot?.detailTaskIds || store.snapshot.detailTaskIds.includes(task.id),
        request: store.request,
        connected: store.connected,
        activeRuntimeId: store.activeRuntimeId,
        actionApprovalsSupported: store.snapshot?.actionApprovalsSupported === true,
        selectiveCompactionSupported: store.snapshot?.selectiveCompactionSupported === true,
        activeViewerPresenceSupported: store.snapshot?.activeViewerPresenceSupported === true,
        threadLaunchNotifySupported: store.snapshot?.threadLaunchNotifySupported === true,
        threadMediaIndexSupported: store.snapshot?.threadMediaIndexSupported === true,
        worktreeCherryPickSupported,
        sharedWorktreeThreadSupported: store.snapshot?.sharedWorktreeThreadSupported === true,
        threadBarriersSupported: store.snapshot?.threadBarriersSupported === true,
        barrierRevision: store.snapshot?.activeBarriers
          ?.map((barrier) => `${barrier.id}:${barrier.status}:${barrier.updatedAt}`)
          .join(),
        threadParentLinkingSupported: store.snapshot?.threadParentLinkingSupported === true,
        subthreadPromotionSupported: store.snapshot?.subthreadPromotionSupported === true,
        smartBotsSupported: store.snapshot?.smartBotsSupported === true,
        siblingCompareTaskId: sibling?.id,
        siblingCompareTaskLabel: sibling ? (sibling.checkoutBranch ?? sibling.title) : undefined,
        groupedParentTitle: groupedParentId
          ? tasks.find((t) => t.id === groupedParentId)?.title
          : undefined,
        parentLinkTitle: parentLinkId ? tasks.find((t) => t.id === parentLinkId)?.title : undefined,
        botJobBotTitle: botJobBotId ? tasks.find((t) => t.id === botJobBotId)?.title : undefined,
        snapshotActiveSessionGrants: store.snapshot?.activeSessionGrants,
        snapshotRevision: hasAcceptedLocalPending ? store.snapshot?.revision : undefined,
        snapshotRuntimeInstanceId: hasAcceptedLocalPending
          ? store.snapshot?.runtimeInstanceId
          : undefined,
      }
    },
    [
      task.id,
      director,
      linkedRequestId,
      task.repositoryId,
      task.raceId,
      task.checkoutBranch,
      task.groupedParent?.threadId,
      task.sideThread?.parentTaskId,
      task.delegation?.parentTaskId,
      task.spawnParent?.threadId,
      task.botJob?.botId,
      hasAcceptedLocalPending,
    ],
  )
  const {
    pendingMessages: savedMessages,
    connection,
    project,
    hasBlockingInput,
    linkIsCrewRequest,
    detailLoaded,
    request,
    connected,
    activeRuntimeId,
    actionApprovalsSupported,
    selectiveCompactionSupported,
    activeViewerPresenceSupported,
    threadLaunchNotifySupported,
    threadMediaIndexSupported,
    worktreeCherryPickSupported,
    sharedWorktreeThreadSupported,
    threadBarriersSupported,
    barrierRevision,
    threadParentLinkingSupported,
    subthreadPromotionSupported,
    smartBotsSupported,
    siblingCompareTaskId,
    siblingCompareTaskLabel,
    groupedParentTitle,
    parentLinkTitle,
    botJobBotTitle,
    snapshotActiveSessionGrants,
    snapshotRevision,
    snapshotRuntimeInstanceId,
  } = useSelectedWorkspace(selectConversationWorkspace)
  // Answering removes the request. The link must not fall back to the composer after that.
  const [crewLinkId, setCrewLinkId] = useState<string>()
  if (linkIsCrewRequest && crewLinkId !== linkedRequestId) setCrewLinkId(linkedRequestId)
  const crewLink = linkedRequestId !== undefined && crewLinkId === linkedRequestId
  const [activityShown, setActivityShown] = useState(false)
  const openUpdate = useOpenDirectorUpdate(task, {
    onThread: onAside,
    onPullLink,
    onShowActivity: () => setActivityShown(true),
  })
  const loaded = historyLoaded ?? detailLoaded
  const activeSessionGrants = useMemo(
    () => (snapshotActiveSessionGrants ?? []).filter((g) => g.taskId === task.id),
    [snapshotActiveSessionGrants, task.id],
  )
  const [compactionRecords, setCompactionRecords] = useState<SelectiveCompactionRecord[]>([])
  useEffect(() => {
    if (!connected || !selectiveCompactionSupported || temporary || !visible || !loaded) return
    let live = true
    void request(
      '/api/tasks/selective-compact',
      { action: 'list', taskId: task.id },
      Schema.Unknown,
    )
      .then((res) => {
        if (!live) return
        const records = (res as { records?: SelectiveCompactionRecord[] })?.records
        if (Array.isArray(records)) setCompactionRecords(records)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, selectiveCompactionSupported, temporary, visible, loaded, request, task.id])
  const pendingRecovery =
    recoveryInsert?.taskId === task.id && recoveryInsert.scope === runtimeRecoveryScope(connection)
      ? recoveryInsert
      : null
  const pendingScope = JSON.stringify([connection?.address, connection?.token, task.id])
  const onPending = useCallback(
    (message: PendingMessage | null) => {
      if (message?.state === 'sending' && message.destination !== 'queue')
        setFollowRequest((revision) => revision + 1)
      setPending((items) =>
        message
          ? [
              ...items.filter(
                (item) => item.scope !== pendingScope || item.message.id !== message.message.id,
              ),
              { ...message, scope: pendingScope },
            ]
          : items,
      )
    },
    [pendingScope],
  )
  const { id, messages, queue, turns, status, compactions } = task

  // Active-viewer push suppression lease (Tier 1 #3): mute phone pushes while focused on desktop/web.
  // Coalesce unmount clears across immediate thread switches so clicking another thread sends one lease.
  useEffect(() => {
    if (!connected || !activeViewerPresenceSupported || temporary) return
    const presenceKey = `${connection?.address ?? ''}\0${connection?.token ?? ''}`
    const clearPending = () => {
      const pendingTimer = pendingViewerPresenceClears.get(presenceKey)
      if (pendingTimer !== undefined) {
        clearTimeout(pendingTimer)
        pendingViewerPresenceClears.delete(presenceKey)
      }
    }
    const sendLease = (focused: boolean) => {
      clearPending()
      void request(
        '/api/notifications/viewer-presence',
        {
          clientId: viewerClientId.current,
          taskId: focused ? task.id : null,
          focused,
          surface: 'desktop',
          ttlMs: 30_000,
        },
        Schema.Unknown,
      ).catch(() => undefined)
    }
    const sync = () =>
      sendLease(visible && document.visibilityState === 'visible' && document.hasFocus())
    sync()
    const timer = window.setInterval(sync, 20_000)
    const onBlur = () => sendLease(false)
    window.addEventListener('focus', sync)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', sync)
      clearPending()
      pendingViewerPresenceClears.set(
        presenceKey,
        setTimeout(() => {
          pendingViewerPresenceClears.delete(presenceKey)
          void request(
            '/api/notifications/viewer-presence',
            {
              clientId: viewerClientId.current,
              taskId: null,
              focused: false,
              surface: 'desktop',
              ttlMs: 30_000,
            },
            Schema.Unknown,
          ).catch(() => undefined)
        }, 0),
      )
    }
  }, [
    connected,
    activeViewerPresenceSupported,
    temporary,
    task.id,
    visible,
    request,
    connection?.address,
    connection?.token,
  ])

  // Load active completion watches for this thread when supported.
  useEffect(() => {
    if (!connected || !threadBarriersSupported || !visible || !loaded || temporary) return
    let active = true
    const loadBarriers = () => {
      void request(
        '/api/tasks/barriers/list',
        { status: 'waiting', destinationTaskId: task.id },
        threadWaitBarrierListResponseSchema,
      )
        .then((res) => {
          if (active) setThreadBarriers(res.barriers)
        })
        .catch(() => undefined)
    }
    loadBarriers()
    window.addEventListener('dovo:barriers-changed', loadBarriers)
    return () => {
      active = false
      window.removeEventListener('dovo:barriers-changed', loadBarriers)
    }
  }, [
    connected,
    threadBarriersSupported,
    barrierRevision,
    temporary,
    task.id,
    visible,
    loaded,
    request,
  ])

  useEffect(() => {
    if (!connected || !threadLaunchNotifySupported || !visible || !loaded || temporary) return
    let active = true
    void request(
      '/api/tasks/completion-watch/list',
      { targetTaskId: task.id, onlyActive: true },
      Schema.Unknown,
    )
      .then((res) => {
        if (!active) return
        const list = (res as { watches?: ThreadCompletionWatch[] })?.watches ?? []
        setCompletionWatches(list)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [connected, threadLaunchNotifySupported, temporary, task.id, visible, loaded, request])

  const latestTurn = turns?.at(-1)
  const reasoningWarning = useMemo(() => {
    if (!latestTurn || dismissedReasoningWarnTurn === latestTurn.id) return null
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
    const usage = (
      latestTurn as { usage?: { reasoning?: number; output?: number; maxOutput?: number } }
    ).usage
    if (!usage?.reasoning || !usage?.maxOutput) return null
    return detectReasoningBudgetExhaustion({
      reasoningTokens: usage.reasoning,
      outputTokens: usage.output ?? 0,
      maxOutputTokens: usage.maxOutput,
      replyText: lastAssistant?.text ?? '',
    })
  }, [latestTurn, messages, dismissedReasoningWarnTurn])

  const loadMediaPage = useCallback(
    (cursor?: string) => {
      if (!connected || !threadMediaIndexSupported || mediaLoadingRef.current) return
      mediaLoadingRef.current = true
      void request(
        '/api/tasks/media',
        { taskId: task.id, ...(cursor ? { cursor } : {}), limit: 24 },
        Schema.Unknown,
      )
        .then((res) => {
          const data = res as {
            items?: ThreadMediaItem[]
            total?: number
            nextCursor?: string
          }
          const next = data.items ?? []
          setMediaItems((prev) => {
            if (!cursor) return next
            const seen = new Set(prev.map((item) => item.id))
            return [...prev, ...next.filter((item) => !seen.has(item.id))]
          })
          setMediaTotal(data.total ?? next.length)
          setMediaCursor(data.nextCursor)
        })
        .catch(() => undefined)
        .finally(() => {
          mediaLoadingRef.current = false
        })
    },
    [connected, threadMediaIndexSupported, task.id, request],
  )

  const openCompare = useCallback(() => {
    if (!connected || !siblingCompareTaskId || !worktreeCherryPickSupported) return
    setCompareOpen(true)
    setCompareBusy(true)
    setCompareError('')
    void request(
      '/api/tasks/compare-worktrees',
      { leftTaskId: task.id, rightTaskId: siblingCompareTaskId },
      Schema.Unknown,
    )
      .then((res) => {
        setCompareFiles((res as { files?: WorktreeCompareFile[] })?.files ?? [])
      })
      .catch((cause: unknown) => {
        setCompareError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => setCompareBusy(false))
  }, [connected, siblingCompareTaskId, worktreeCherryPickSupported, task.id, request])
  const savedPending = useMemo(() => savedMessages?.(task) ?? [], [savedMessages, task])
  const visiblePending = useMemo(
    () =>
      mergePendingMessages(
        task,
        savedPending,
        pending.filter((item) => item.scope === pendingScope),
      ),
    [id, messages, queue, pending, savedPending, task, pendingScope],
  )
  useEffect(() => {
    const savedJournalIds = new Set(savedPending.map((item) => item.message.id))
    const acceptedJournalIds = new Set(
      savedPending.filter((item) => item.state === 'accepted').map((item) => item.message.id),
    )
    const snapshotCursor =
      snapshotRevision !== undefined && snapshotRuntimeInstanceId
        ? { revision: snapshotRevision, runtimeInstanceId: snapshotRuntimeInstanceId }
        : undefined
    setPending((items) => {
      if (!items.length) return items
      const accepted = new Set([
        ...messages.map((item) => item.id),
        ...(queue ?? []).map((item) => item.id),
        ...(task.consumedMessageIds ?? []),
      ])
      let changed = false
      const next: typeof items = []
      for (const item of items) {
        if (item.scope !== pendingScope) {
          next.push(item)
          continue
        }
        const inJournal = savedJournalIds.has(item.message.id)
        if (
          accepted.has(item.message.id) ||
          isPendingMessageReconciledBySnapshot(item, snapshotCursor) ||
          (item.seenInJournal && !inJournal)
        ) {
          changed = true
          continue
        }
        const nextState =
          item.state === 'sending' && acceptedJournalIds.has(item.message.id) ? 'saved' : item.state
        const seenInJournal = item.seenInJournal || inJournal
        if (nextState !== item.state || seenInJournal !== item.seenInJournal) {
          changed = true
          next.push({ ...item, state: nextState, seenInJournal })
          continue
        }
        next.push(item)
      }
      return changed ? next : items
    })
  }, [
    id,
    messages,
    queue,
    task.consumedMessageIds,
    pendingScope,
    savedPending,
    snapshotRevision,
    snapshotRuntimeInstanceId,
  ])
  const threadPending = useMemo(() => {
    const filtered = visiblePending.filter((item) => item.destination !== 'queue')
    return filtered.length ? filtered : EMPTY_THREAD_PENDING
  }, [visiblePending])
  const activeRunningTurnId = useMemo(
    () =>
      status === 'running'
        ? [...(turns ?? [])].reverse().find((turn) => turn.status === 'running')?.id
        : undefined,
    [status, turns],
  )
  const startingMessage = startingConversationMessage(task)
  const queueTask = useMemo(() => {
    const localQueue = pendingMessageQueue(task, visiblePending).filter(
      (message) => message.id !== startingMessage?.id,
    )
    return {
      ...task,
      queue: localQueue,
    }
  }, [task, visiblePending, startingMessage?.id])
  const displayedTask = useMemo(
    () => ({
      id,
      messages:
        startingMessage || threadPending.length
          ? [
              ...messages,
              ...(startingMessage ? [startingMessage] : []),
              ...threadPending.map((item) =>
                activeRunningTurnId && item.state !== 'failed' && !item.message.turnId
                  ? { ...item.message, turnId: activeRunningTurnId }
                  : item.message,
              ),
            ]
          : messages,
      queue,
      turns,
      status,
      compactions,
      subagents: task.subagents,
      activity: task.activity,
      agentThreadEventCount: task.agentThreadEventCount,
      agentThreadRevision: task.agentThreadRevision,
      archived: task.archived,
      autoProjectFallback: task.autoProjectFallback,
      historyBefore: task.historyBefore,
      historyRevision: task.historyRevision,
    }),
    [
      id,
      messages,
      queue,
      turns,
      status,
      compactions,
      threadPending,
      activeRunningTurnId,
      startingMessage,
      task.subagents,
      task.activity,
      task.agentThreadEventCount,
      task.agentThreadRevision,
      task.archived,
      task.autoProjectFallback,
      task.historyBefore,
      task.historyRevision,
    ],
  )
  const welcome =
    status === 'draft' &&
    !displayedTask.messages.length &&
    !queue?.length &&
    !turns?.length &&
    !task.historyBefore &&
    !compactions?.length &&
    !historyError
  const openMediaFilmstrip = useCommittedCallback(() => {
    if (!mediaOpen) loadMediaPage()
    setMediaOpen(!mediaOpen)
  })
  const groupUnderThread = useCommittedCallback(() => {
    setLinkParentError('')
    setLinkParentDialogOpen(true)
  })
  const spawnSharedWorktree = useCommittedCallback(() => {
    void userAction.run('spawn-shared-worktree', 'start shared worktree thread', async () => {
      const { taskId } = await request(
        '/api/tasks/spawn-shared-worktree',
        { sourceTaskId: task.id },
        Schema.Struct({ taskId: Schema.String }),
      )
      host.navigate({ viewId: 'tasks', entityId: taskId })
    })
  })
  const cancelWatch = useCommittedCallback((watchId: string) => {
    void userAction.run(`cancel-watch:${watchId}`, 'cancel completion watch', async () => {
      await request('/api/tasks/completion-watch/cancel', { watchId }, Schema.Unknown)
      setCompletionWatches((prev) => prev.filter((watch) => watch.id !== watchId))
    })
  })
  const reportsActions = !temporary && !welcome
  // A pending question or approval replaces the area where these panels and dialogs open.
  const canOpenPanels = reportsActions && !hasBlockingInput
  const canOpenMedia = canOpenPanels && threadMediaIndexSupported && (connected || mediaOpen)
  const canCompare =
    canOpenPanels && connected && !!siblingCompareTaskId && worktreeCherryPickSupported
  const canGroup = canOpenPanels && connected && threadParentLinkingSupported && !task.groupedParent
  const canSpawnSharedWorktree =
    reportsActions &&
    connected &&
    sharedWorktreeThreadSupported &&
    (!!task.existingWorktreePath || task.execution === 'worktree')
  const workspaceActions = useMemo<ConversationActions | null>(
    () =>
      reportsActions
        ? {
            mediaOpen,
            onOpenMediaFilmstrip: canOpenMedia ? openMediaFilmstrip : undefined,
            evidenceAction,
            onOpenWorktreeCompare: canCompare ? openCompare : undefined,
            onSpawnSharedWorktree: canSpawnSharedWorktree ? spawnSharedWorktree : undefined,
            onGroupUnderThread: canGroup ? groupUnderThread : undefined,
            activeWatches: completionWatches,
            onCancelWatch: cancelWatch,
          }
        : null,
    [
      reportsActions,
      mediaOpen,
      canOpenMedia,
      openMediaFilmstrip,
      evidenceAction,
      canCompare,
      openCompare,
      canSpawnSharedWorktree,
      spawnSharedWorktree,
      canGroup,
      groupUnderThread,
      completionWatches,
      cancelWatch,
    ],
  )
  useEffect(() => {
    if (!onWorkspaceActions || !workspaceActions) return
    onWorkspaceActions(workspaceActions)
    return () => onWorkspaceActions(null)
  }, [onWorkspaceActions, workspaceActions])
  const viewed = useTaskViewed(task, visible && loaded && !temporary)
  const preparation = taskPreparation(task)
  const budget = taskBudgetUsage(task)
  const [retrying, setRetrying] = useApplicationState(false)
  const [retryError, setRetryError] = useScopedError(
    preparation?.failed
      ? JSON.stringify([activeRuntimeId, task.id, taskFailureVersion(task)])
      : undefined,
  )
  const retry = () => {
    if (retrying || task.activeRunId) return
    setRetrying(true)
    setRetryError('')
    void request('/api/tasks/run', { id: task.id }, responses.ok)
      .catch((error: unknown) =>
        setRetryError(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setRetrying(false))
  }
  if (!loaded)
    return (
      <div
        role={historyError ? 'alert' : 'status'}
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
      >
        {connected && !historyError && !historyRetryError && !historyUnauthorized && (
          <LoaderCircle className="size-4 animate-spin" />
        )}
        <p>
          {historyUnauthorized
            ? 'This computer rejected this device’s pairing. Open Computers to pair it again.'
            : historyError ||
              (connected
                ? historyRetryError
                  ? 'Could not load the conversation.'
                  : 'Loading conversation…'
                : 'Connect this thread’s computer to load the conversation.')}
        </p>
        {historyRetryError && !historyUnauthorized && (
          <p role="alert" className="text-xs">
            {historyRetryError}
          </p>
        )}
        {onRetryHistory &&
          !historyUnauthorized &&
          (historyError || historyRetryError || historyRetrying || !connected) && (
            <Button variant="outline" size="sm" onClick={onRetryHistory} disabled={historyRetrying}>
              {historyRetrying
                ? connected
                  ? uiText('Retrying…')
                  : uiText('Reconnecting…')
                : connected
                  ? uiText('Retry')
                  : uiText('Reconnect')}
            </Button>
          )}
      </div>
    )
  return (
    <ConversationVisibilityContext.Provider value={visible}>
      <ChatImageEditProvider
        key={task.id}
        disabled={!!task.archivedAt || !!task.example}
        onEdit={() => setComposerCollapsed(false)}
      >
        <div
          data-task-conversation={task.id}
          data-startup-draft={welcome ? '' : undefined}
          data-conversation-pane
          className={`relative flex h-full min-h-0 flex-col ${welcome ? 'startup-draft overflow-y-auto' : '[container-type:size]'}`}
        >
          {!temporary && (
            <SupervisionStrip
              bot={task}
              onOpenTask={(taskId) => host.navigate({ viewId: 'tasks', entityId: taskId })}
              onChangeHarness={onOpenBotSettings}
            />
          )}
          {!temporary && <DirectorWorkerBar task={task} />}
          {temporary ? (
            <TaskEmptyState
              task={task}
              disabled={projectMoving}
              onMoving={setProjectMoving}
              onSelectRemote={onSelectRemote}
              welcome
              projectName={project?.kind !== 'scratch' ? project?.name : undefined}
            />
          ) : (
            <ArtifactOpenContext value={onArtifact}>
              <ChatThread
                evidenceRef={setEvidenceAction}
                conversationArchivedAt={task.bot?.conversationArchivedAt}
                emptyState={
                  welcome ? (
                    <TaskEmptyState
                      task={task}
                      disabled={projectMoving}
                      onMoving={setProjectMoving}
                      onSelectRemote={onSelectRemote}
                      welcome
                      projectName={project?.kind !== 'scratch' ? project?.name : undefined}
                    />
                  ) : undefined
                }
                onUseTemplate={useTemplate}
                onOpenUpdate={director && !activityShown ? openUpdate : undefined}
                footer={
                  <>
                    {director && (
                      <DirectorStatusLine
                        task={task}
                        activityShown={activityShown}
                        onActivityShown={setActivityShown}
                      />
                    )}
                    {task.watchCounts?.pipelines ? (
                      <TaskPipelineProgress key={task.id} taskId={task.id} active={visible} />
                    ) : null}
                    {!task.example && (
                      <InlineThreadSuggestions
                        taskId={task.id}
                        active={visible}
                        onUseSuggestion={(text) => {
                          setTemplateInsert({ id: randomUUID(), text, taskId: task.id })
                          setComposerCollapsed(false)
                        }}
                      />
                    )}
                  </>
                }
                active={visible}
                followRequest={followRequest}
                onReadingHistory={readingHistory}
                onManagePulls={() => setManagePullTask(task.id)}
                task={displayedTask}
                onTerminal={onTerminal}
                onBrowser={onBrowser}
                onPullLink={onPullLink}
                revealMessage={revealMessage}
                onRevealHandled={onRevealHandled}
                pending={threadPending.length ? threadPending : undefined}
                onRetryPending={(item) => {
                  setComposerCollapsed(false)
                  window.dispatchEvent(
                    new CustomEvent('dovo:retry-pending-message', {
                      detail: { taskId: task.id, messageId: item.message.id },
                    }),
                  )
                }}
              />
            </ArtifactOpenContext>
          )}
          {/* Priority-ordered Attention Slot: blocking decisions take sole focus above the composer. */}
          {preparation ? (
            <PreparationProgress
              preparation={preparation}
              onRetry={connected ? retry : undefined}
              retrying={retrying || !!task.activeRunId}
              retryError={retryError}
            />
          ) : null}
          {userAction.error && (
            <div
              role="alert"
              className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] items-center justify-between gap-2 px-5 text-xs text-status-danger"
            >
              <span className="min-w-0 truncate">
                Could not {userAction.error.label}: {userAction.error.message}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs [@media(pointer:coarse)]:min-h-9"
                  disabled={userAction.busyKey === userAction.error.key}
                  onClick={() => void userAction.error?.retry()}
                >
                  {uiText('Retry')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs text-muted-foreground [@media(pointer:coarse)]:min-h-9"
                  onClick={userAction.clear}
                >
                  {uiText('Dismiss')}
                </Button>
              </div>
            </div>
          )}
          <RunControls task={task} showFailure={!preparation?.failed} mode="non-approvals" />
          {(() => {
            const rankedNotices: Array<{ key: string; node: ReactNode }> = []
            if (task.spendPause) {
              rankedNotices.push({
                key: 'spend-pause',
                node: <SpendPauseNotice task={task} />,
              })
            }
            if (task.decisionDeckPause) {
              rankedNotices.push({
                key: 'decision-deck-pause',
                node: <DecisionDeckPauseNotice task={task} />,
              })
            }
            if (task.quotaContinuation || task.turns?.at(-1)?.quotaRetryAt) {
              rankedNotices.push({
                key: 'quota-resume',
                node: <QuotaResumeNotice task={task} command={visible && quotaCommand} />,
              })
            }
            if (actionApprovalsSupported && activeSessionGrants.length > 0) {
              rankedNotices.push({
                key: 'session-grants',
                node: (
                  <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
                    <ActiveSessionGrantsBanner
                      grants={activeSessionGrants}
                      onRevoke={(grantId) => {
                        void userAction.run(`revoke-grant:${grantId}`, 'revoke session grant', () =>
                          request(
                            '/api/approvals/session-grants/revoke',
                            { grantId },
                            responses.ok,
                          ),
                        )
                      }}
                    />
                  </div>
                ),
              })
            }
            if (selectiveCompactionSupported && compactionRecords.length > 0) {
              rankedNotices.push({
                key: 'selective-compaction',
                node: (
                  <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
                    <SelectiveCompactionBanner
                      supported
                      records={compactionRecords}
                      onRestore={(compactionId) => {
                        void userAction.run(
                          `restore-compaction:${compactionId}`,
                          'restore compacted messages',
                          () =>
                            request(
                              '/api/tasks/selective-compact',
                              { action: 'restore', taskId: task.id, compactionId },
                              Schema.Unknown,
                            ).then((res) => {
                              const updated = (res as { record?: SelectiveCompactionRecord })
                                ?.record
                              if (updated) {
                                setCompactionRecords((prev) =>
                                  prev.map((r) => (r.id === updated.id ? updated : r)),
                                )
                              }
                            }),
                        )
                      }}
                    />
                  </div>
                ),
              })
            }
            if (!hasBlockingInput && (budget.tokenExceeded || budget.timeExceeded)) {
              rankedNotices.push({
                key: 'thread-budget',
                node: (
                  <p
                    role="status"
                    className="mx-auto w-full max-w-[var(--chat-max)] px-5 py-1.5 text-micro text-status-warning"
                  >
                    Thread budget reached ·{' '}
                    {budget.tokens !== undefined
                      ? `${budget.tokens.toLocaleString()} tokens`
                      : 'tokens unavailable'}{' '}
                    · {Math.round(budget.minutes)}m
                  </p>
                ),
              })
            }
            if (!hasBlockingInput && viewed.error) {
              rankedNotices.push({
                key: 'viewed-error',
                node: (
                  <div
                    role="status"
                    className="mx-auto flex w-full max-w-[var(--chat-max)] items-center gap-2 px-5 text-xs text-muted-foreground"
                  >
                    <span title={viewed.error}>Couldn’t update read status.</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      onClick={viewed.retry}
                    >
                      {uiText('Retry')}
                    </Button>
                  </div>
                ),
              })
            }
            if (!hasBlockingInput && !temporary && !welcome && threadBarriers.length > 0) {
              rankedNotices.push({
                key: 'thread-barriers',
                node: (
                  <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
                    <ActiveThreadBarriersBanner
                      barriers={threadBarriers}
                      onTriggerNow={(barrierId) => {
                        void userAction.run(
                          `trigger-barrier:${barrierId}`,
                          'trigger waiting barrier',
                          () =>
                            request(
                              '/api/tasks/barriers/trigger-now',
                              { barrierId },
                              threadWaitBarrierSingleResponseSchema,
                            ).then(() =>
                              window.dispatchEvent(new CustomEvent('dovo:barriers-changed')),
                            ),
                        )
                      }}
                      onCancel={(barrierId) => {
                        void userAction.run(
                          `cancel-barrier:${barrierId}`,
                          'cancel waiting barrier',
                          () =>
                            request(
                              '/api/tasks/barriers/cancel',
                              { barrierId },
                              threadWaitBarrierSingleResponseSchema,
                            ).then(() =>
                              window.dispatchEvent(new CustomEvent('dovo:barriers-changed')),
                            ),
                        )
                      }}
                    />
                  </div>
                ),
              })
            }
            if (!hasBlockingInput && !temporary && !welcome && reasoningWarning) {
              rankedNotices.push({
                key: 'reasoning-warning',
                node: (
                  <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
                    <ReasoningBudgetWarningBanner
                      warning={reasoningWarning}
                      onDismiss={() => latestTurn && setDismissedReasoningWarnTurn(latestTurn.id)}
                      onRetryLowerEffort={(effort) => {
                        if (!connected) return
                        void userAction.run(
                          `retry-lower-effort:${effort}`,
                          `retry with ${effort} reasoning effort`,
                          () =>
                            request(
                              '/api/tasks/message',
                              {
                                id: task.id,
                                messageId: randomUUID(),
                                text: `Please retry the last step with ${effort} reasoning effort and provide a concise final answer.`,
                                attachmentIds: [],
                              },
                              responses.ok,
                            ),
                        )
                      }}
                    />
                  </div>
                ),
              })
            }
            if (!rankedNotices.length) return null
            const displayed = showAllNotices ? rankedNotices : rankedNotices.slice(0, 1)
            const hiddenCount = rankedNotices.length - 1
            return (
              <div data-ranked-notices="" className="space-y-1">
                {displayed.map((notice) => (
                  <div key={notice.key}>{notice.node}</div>
                ))}
                {hiddenCount > 0 && (
                  <div className="mx-auto flex w-full max-w-[var(--chat-max)] justify-end px-5 pb-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-expanded={showAllNotices}
                      className="h-6 px-2 text-micro text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-9"
                      onClick={() => setShowAllNotices((prev) => !prev)}
                    >
                      {showAllNotices
                        ? 'Show fewer notices'
                        : `+${hiddenCount} more ${hiddenCount === 1 ? 'notice' : 'notices'}`}
                    </Button>
                  </div>
                )}
              </div>
            )
          })()}
          {!hasBlockingInput && (
            <>
              {onCodeReview && (
                <CodeReviewCard task={task} onOpen={onCodeReview} visible={visible} />
              )}
              <ReviewFindings task={task} className="px-5 pb-2" onOpen={onReview} />
              <ReviewCommentsTray task={task} className="px-5 pb-2" />
              <ActiveSubagentsStrip
                task={task}
                onOpenAgents={onOpenAgents}
                onOpenChild={({ taskId }) =>
                  onAside ? onAside(taskId) : host.navigate({ viewId: 'tasks', entityId: taskId })
                }
                onOpenTerminal={onTerminal}
              />
              {!temporary && !welcome && (
                <div className="mx-auto w-full max-w-[var(--chat-max)] space-y-2 px-5 pb-2 empty:hidden">
                  {!task.sideThread &&
                    task.delegation?.role !== 'agent-thread' &&
                    taskHasParentLink(task) &&
                    (subthreadPromotionSupported ||
                      (threadParentLinkingSupported && Boolean(task.groupedParent))) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-micro text-muted-foreground">
                        <span>
                          Subthread of{' '}
                          <strong className="font-medium text-foreground">
                            {parentLinkTitle ??
                              groupedParentTitle ??
                              removableThreadParent(task)?.parentTaskId.slice(0, 8) ??
                              'parent thread'}
                          </strong>
                          {task.groupedParent?.label ? ` · ${task.groupedParent.label}` : ''}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-micro [@media(pointer:coarse)]:min-h-9 [@media(pointer:coarse)]:px-2.5"
                          disabled={
                            !connected ||
                            (task.status === 'running' && Boolean(task.delegation)) ||
                            (!subthreadPromotionSupported && !task.groupedParent)
                          }
                          title={
                            task.status === 'running' && task.delegation
                              ? 'Wait for this subthread to finish or stop it before promoting.'
                              : !subthreadPromotionSupported && !task.groupedParent
                                ? 'Update this computer to promote subthreads to normal threads.'
                                : 'Remove parent link and promote to a normal top-level thread'
                          }
                          onClick={() => {
                            if (!connected) return
                            if (subthreadPromotionSupported) {
                              void userAction.run(
                                `promote-subthread:${task.id}`,
                                'promote subthread',
                                () =>
                                  request(
                                    '/api/tasks/promote-subthread',
                                    { taskIds: [task.id] },
                                    promoteSubthreadResultSchema,
                                  ),
                              )
                            } else if (task.groupedParent) {
                              void userAction.run(
                                `unlink-parent:${task.id}`,
                                'unlink parent thread',
                                () =>
                                  request(
                                    '/api/tasks/group-parent/unlink',
                                    { taskIds: [task.id] },
                                    Schema.Unknown,
                                  ),
                              )
                            }
                          }}
                        >
                          Promote to normal thread
                        </Button>
                      </div>
                    )}
                  {smartBotsSupported && task.botJob && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border/70 bg-muted/20 px-2 py-1 text-micro text-muted-foreground">
                      <span>
                        Started by Bot{' '}
                        <strong className="font-medium text-foreground">
                          {botJobBotTitle ?? task.botJob.botId.slice(0, 8)}
                        </strong>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-micro [@media(pointer:coarse)]:min-h-9 [@media(pointer:coarse)]:px-2.5"
                        disabled={!connected}
                        onClick={() => {
                          void userAction.run(`adopt-bot:${task.id}`, 'adopt Bot thread', () =>
                            request(
                              '/api/bot-intel/thread/adopt',
                              { taskId: task.id },
                              Schema.Unknown,
                            ),
                          )
                        }}
                      >
                        Adopt as thread
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-micro [@media(pointer:coarse)]:min-h-9 [@media(pointer:coarse)]:px-2.5"
                        disabled={!connected}
                        onClick={() => {
                          void userAction.run(
                            `escalate-bot:${task.id}`,
                            'escalate Bot thread',
                            () =>
                              request(
                                '/api/bot-intel/tier/escalate',
                                { taskId: task.id },
                                Schema.Unknown,
                              ),
                          )
                        }}
                      >
                        Escalate to Closer
                      </Button>
                    </div>
                  )}
                  {linkParentDialogOpen && (
                    <LinkParentSubthreadsModal
                      task={task}
                      connected={connected}
                      busy={linkParentBusy}
                      error={linkParentError}
                      onOpenChange={setLinkParentDialogOpen}
                      onConfirm={(input) => {
                        setLinkParentBusy(true)
                        setLinkParentError('')
                        void request(
                          '/api/tasks/group-parent/link',
                          {
                            taskIds: [task.id],
                            parentTaskId: input.parentTaskId,
                            ...(input.label ? { label: input.label } : {}),
                          },
                          Schema.Unknown,
                        )
                          .then(() => setLinkParentDialogOpen(false))
                          .catch((cause) =>
                            setLinkParentError(
                              cause instanceof Error ? cause.message : String(cause),
                            ),
                          )
                          .finally(() => setLinkParentBusy(false))
                      }}
                    />
                  )}
                  <ThreadMediaFilmstripDrawer
                    open={mediaOpen}
                    items={mediaItems}
                    total={mediaTotal}
                    hasMore={Boolean(mediaCursor)}
                    onLoadMore={() => loadMediaPage(mediaCursor)}
                    onClose={() => setMediaOpen(false)}
                  />
                  {compareOpen && siblingCompareTaskId && (
                    <WorktreeCompareAndCherryPickPanel
                      leftLabel={task.checkoutBranch ?? task.title}
                      rightLabel={siblingCompareTaskLabel ?? siblingCompareTaskId}
                      files={compareFiles}
                      busy={compareBusy}
                      error={compareError}
                      onTakeFile={(_side, path) => {
                        if (!connected) return
                        setCompareBusy(true)
                        setCompareError('')
                        void request(
                          '/api/tasks/cherry-pick-files',
                          {
                            targetTaskId: task.id,
                            sourceTaskId: siblingCompareTaskId,
                            paths: [path],
                            createCheckpoint: true,
                          },
                          worktreeCherryPickResponseSchema,
                        )
                          .then((res) => {
                            if (!res.ok || res.conflictedPaths.length > 0) {
                              setCompareError(
                                `Could not apply ${res.conflictedPaths.join(', ') || path}.`,
                              )
                            }
                            openCompare()
                          })
                          .catch((cause: unknown) => {
                            setCompareError(cause instanceof Error ? cause.message : String(cause))
                          })
                          .finally(() => setCompareBusy(false))
                      }}
                      onClose={() => setCompareOpen(false)}
                    />
                  )}
                </div>
              )}
            </>
          )}
          {director && !temporary && (
            <DirectorRequests task={task} requestId={crewLink ? linkedRequestId : undefined} />
          )}
          <div
            ref={composer}
            className={welcome ? 'mb-auto w-full shrink-0 pb-8' : undefined}
            onFocusCapture={() => setComposerCollapsed(false)}
          >
            {!task.machineHandoff && (
              <>
                <ScheduledMoveNotice taskId={task.id} />
                <SideConversationsElsewhere task={task} />
              </>
            )}
            {task.machineHandoff ? (
              <MachineHandoffNotice handoff={task.machineHandoff} taskId={task.id} />
            ) : (
              <ErrorBoundary
                key={JSON.stringify([connection?.runtimeId, pendingScope])}
                scope="pane"
                label="Composer"
                diagnosticContext={{ surface: 'composer' }}
              >
                <Composer
                  startup={welcome}
                  onStartBackground={welcome ? onStartBackground : undefined}
                  collapsed={minimalComposer && collapseComposerOnScroll && composerCollapsed}
                  task={task}
                  temporary={temporary}
                  workspaceControls={workspaceControls}
                  workspaceMoving={projectMoving}
                  onWorkspaceMoving={setProjectMoving}
                  onSelectRemote={onSelectRemote}
                  queuedMessages={
                    <ComposerActivity
                      key={task.id}
                      task={queueTask}
                      pending={visiblePending}
                      onSteer={followLatest}
                      visible={visible}
                      questionId={crewLink ? undefined : questionId}
                      questionNavigation={questionNavigation}
                      approvalId={crewLink ? undefined : approvalId}
                      onUseDraft={(text, done) => {
                        setComposerCollapsed(false)
                        setRecoveryInsert({
                          id: randomUUID(),
                          taskId: task.id,
                          scope: runtimeRecoveryScope(connection),
                          text,
                          once: true,
                          done,
                        })
                      }}
                    />
                  }
                  onPending={onPending}
                  onAside={onAside}
                  composerInsert={
                    pendingRecovery ?? pendingTemplate ?? composerInsert ?? launch?.insert
                  }
                  onComposerInsertApplied={
                    pendingRecovery
                      ? () => {
                          pendingRecovery.done()
                          setRecoveryInsert(null)
                        }
                      : pendingTemplate
                        ? () => setTemplateInsert(null)
                        : composerInsert
                          ? onComposerInsertApplied
                          : launch?.onInsertApplied
                  }
                />
              </ErrorBoundary>
            )}
            {welcome && launch?.content}
          </div>
          <FloatingMiniComposer
            visible={Boolean(
              visible &&
              !welcome &&
              !hasBlockingInput &&
              minimalComposer &&
              collapseComposerOnScroll &&
              composerCollapsed,
            )}
            onSend={async (text) => {
              const trimmed = text.trim()
              if (!trimmed) return
              if (!connected) throw new Error('Disconnected. Reconnect to send.')
              await request(
                '/api/tasks/message',
                { id: task.id, messageId: randomUUID(), text: trimmed, attachmentIds: [] },
                responses.ok,
              )
            }}
          />
          {managePullTask === task.id && (
            <TaskPullLinkDialog key={task.id} task={task} onClose={() => setManagePullTask(null)} />
          )}
        </div>
      </ChatImageEditProvider>
    </ConversationVisibilityContext.Provider>
  )
}
