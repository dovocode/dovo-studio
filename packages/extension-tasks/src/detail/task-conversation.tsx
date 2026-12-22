import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { TaskPipelineProgress } from './task-pipeline-progress'
import type { WorkspaceControls } from '../chat/composer/composer-workspace'
import { InlineThreadSuggestions } from '../chat/thread-sharing'
import { CodeReviewCard } from '../review/code-review-card'
import type { CodeFinding } from '@dovo/protocol'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Bot, LoaderCircle, GitFork, Folder, Square } from 'lucide-react'
import { useApplicationState } from '@dovo/studio-core/state'
import { useScopedError } from '@dovo/studio-core/scoped-error'
import {
  randomUUID,
  runtimeRecoveryScope,
  taskBudgetUsage,
  taskFailureVersion,
  taskPreparation,
  providerStartupLabel,
  mergePendingMessages,
  isPendingMessageReconciledBySnapshot,
  pendingMessageQueue,
  startingConversationMessage,
  agentThreadStatusLine,
  deriveAgentSubthreadBarState,
  projectUserThread,
  taskFamilyIds,
  indexTaskSubagents,
  type ThreadSplitMode,
  type PendingMessage,
  type ArtifactReference,
} from '@dovo/protocol'
import { ComposerActivity } from '../chat/composer/composer-activity'
import { TaskQuestions } from '../chat/thread/task-questions'
import { TaskSecureInputs } from '../chat/thread/task-secure-inputs'
import { RunControls } from '../chat/actions/run-controls'
import { ActiveSessionGrantsBanner } from '../chat/approval-action-card'
import { FloatingMiniComposer, SelectiveCompactionBanner } from '../chat/competitive-workspace-ui'
import {
  ReasoningBudgetWarningBanner,
  ThreadErgonomicsToolbar,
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
import type { CheckpointReviewAction } from './checkpoint-review'
import type { EvidenceAction } from '../chat/thread/task-evidence'
import { ChatThread } from '../chat/thread/chat-thread'
import { AgentThreadPane } from '../chat/thread/agent-thread-pane'
import { Composer } from '../chat/composer/composer'
import { MachineHandoffNotice } from './machine-handoff-notice'
import { SpendPauseNotice } from './spend-pause-notice'
import { QuotaResumeNotice } from './quota-resume-notice'
import type { SelectRemoteProject } from '../chat/composer/composer-project'
import { TaskEmptyState } from '../task-creation/task-empty-state'
import { PreparationProgress } from '../chat/thread/preparation-progress'
import { ReviewCommentsTray } from '../chat/thread/review-comments-tray'
import { PlanApproval } from '../chat/thread/plan-approval'
import { ReviewFindings } from '../chat/thread/review-findings'
import { ActiveSubagentsStrip } from './active-subagents-strip'
import { useTaskViewed } from '../chat/thread/use-task-viewed'
import {
  Badge,
  Button,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@dovo/studio-ui'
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
  headerActionsTarget,
  checkpointReview,
}: {
  task: Task
  temporary?: boolean
  workspaceControls?: WorkspaceControls
  onSelectRemote?: SelectRemoteProject
  onStartBackground?: (task: Task) => void
  headerActionsTarget?: HTMLElement | null
  checkpointReview?: CheckpointReviewAction | null
  historyLoaded?: boolean
  historyError?: string
  onRetryHistory?: () => void
  historyRetrying?: boolean
  historyRetryError?: string
  historyUnauthorized?: boolean
  onReview: () => void
  onCodeReview?: (finding?: CodeFinding) => void
  onOpenAgents?: () => void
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
  const [compareOpen, setCompareOpen] = useState(false)
  const [compareFiles, setCompareFiles] = useState<WorktreeCompareFile[]>([])
  const [compareBusy, setCompareBusy] = useState(false)
  const [completionWatches, setCompletionWatches] = useState<ThreadCompletionWatch[]>([])
  const [threadBarriers, setThreadBarriers] = useState<ThreadWaitBarrier[]>([])
  const [linkParentDialogOpen, setLinkParentDialogOpen] = useState(false)
  const [linkParentBusy, setLinkParentBusy] = useState(false)
  const [linkParentError, setLinkParentError] = useState('')
  const host = useStudioHost()
  const [splitGridMode, setSplitGridMode] = useState(false)
  const [threadSplitMode, setThreadSplitMode] = useState<ThreadSplitMode>(() => {
    try {
      const saved = window.sessionStorage.getItem(`dovo:thread-split:${task.id}`)
      if (saved === 'user' || saved === 'split' || saved === 'agent') return saved
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    return 'user'
  })
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(`dovo:thread-split:${task.id}`)
      setThreadSplitMode(
        saved === 'user' || saved === 'split' || saved === 'agent' ? saved : 'user',
      )
    } catch {
      setThreadSplitMode('user')
    }
  }, [task.id])
  const updateThreadSplitMode = useCallback(
    (next: ThreadSplitMode | ((current: ThreadSplitMode) => ThreadSplitMode)) => {
      setThreadSplitMode((current) => {
        const resolved = typeof next === 'function' ? next(current) : next
        try {
          window.sessionStorage.setItem(`dovo:thread-split:${task.id}`, resolved)
        } catch {
          // Ignore storage failures.
        }
        return resolved
      })
    },
    [task.id],
  )
  const [stoppingAgentSubthread, setStoppingAgentSubthread] = useState(false)
  const [stopAgentSubthreadError, setStopAgentSubthreadError] = useState<string | null>(null)
  useEffect(() => {
    setStopAgentSubthreadError(null)
  }, [task.id])
  const [localRevealMessage, setLocalRevealMessage] = useState<string | undefined>(undefined)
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
      const familyIds = taskFamilyIds(tasks, task.id)
      const familyApprovals = (store.snapshot?.approvals ?? []).filter((item) =>
        familyIds.has(item.taskId),
      )
      const familyQuestions = (store.snapshot?.questions ?? []).filter(
        (item) => item.routing !== 'parent' && familyIds.has(item.taskId),
      )
      const familySecureInputs = (store.snapshot?.secureInputs ?? []).filter((item) =>
        familyIds.has(item.taskId),
      )
      const linkedAgentSubthread = task.agentThreadId
        ? tasks.find((candidate) => candidate.id === task.agentThreadId && !candidate.archivedAt)
        : undefined
      // indexTaskSubagents already traverses descendants transitively; filter out the primary
      // linked Agent subthread itself so its own workers are counted once, not twice.
      const activeSubagentCount = indexTaskSubagents(tasks)(task, true).filter(
        (entry) => entry.taskId !== linkedAgentSubthread?.id,
      ).length
      const linkedAgentSubagents = linkedAgentSubthread
        ? indexTaskSubagents(tasks)(linkedAgentSubthread, false)
        : undefined
      return {
        pendingMessages: store.pendingMessages,
        connection: store.connection,
        project: store.workspace.repositories.find(
          (repository) => repository.id === task.repositoryId,
        ),
        hasBlockingInput:
          familyQuestions.length > 0 || familySecureInputs.length > 0 || familyApprovals.length > 0,
        familyNeedsApproval: familyApprovals.length > 0,
        familyNeedsInput: familyQuestions.length > 0 || familySecureInputs.length > 0,
        activeSubagentCount,
        linkedAgentSubthread,
        linkedAgentSubagents,
        agentSubthreadRoutingEnabled: store.snapshot?.agentSubthreadRoutingEnabled === true,
        userAgentThreadsSupported: store.snapshot?.userAgentThreadsSupported === true,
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
      task.agentThreadId,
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
    familyNeedsApproval,
    familyNeedsInput,
    activeSubagentCount,
    linkedAgentSubthread,
    linkedAgentSubagents,
    agentSubthreadRoutingEnabled,
    userAgentThreadsSupported,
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
  const userProjection = useMemo(
    () => (userAgentThreadsSupported ? projectUserThread(task) : null),
    [userAgentThreadsSupported, task],
  )
  const agentBarState = useMemo(
    () =>
      deriveAgentSubthreadBarState({
        routingEnabled: agentSubthreadRoutingEnabled,
        mainTask: task,
        agentSubthread: linkedAgentSubthread,
        activeSubagents: activeSubagentCount,
        fileCount: linkedAgentSubthread?.files.length ?? task.files?.length ?? 0,
        needsApproval: familyNeedsApproval,
        needsInput: familyNeedsInput,
        hasAgentEvents: (task.agentThreadEventCount ?? 0) > 0,
      }),
    [
      agentSubthreadRoutingEnabled,
      task,
      linkedAgentSubthread,
      activeSubagentCount,
      familyNeedsApproval,
      familyNeedsInput,
    ],
  )
  const hasAgentLaneActivity =
    userAgentThreadsSupported &&
    !temporary &&
    (agentBarState.visible || status !== 'draft' || messages.length > 0 || (turns?.length ?? 0) > 0)
  const agentLaneWorking = agentBarState.agentWorking
  const agentTabBadge =
    activeSubagentCount > 0
      ? activeSubagentCount
      : Math.max(task.agentThreadEventCount ?? 0, userProjection?.hiddenAssistantCount ?? 0)
  const agentAnchorLabel = useMemo(() => {
    const names = (task.subagents ?? []).map((worker) => worker.name).filter(Boolean)
    if (!names.length) return undefined
    const shown = names.slice(0, 3).join(', ')
    const extra = names.length > 3 ? ` +${names.length - 3}` : ''
    return `${names.length} ${names.length === 1 ? 'subagent' : 'subagents'} · ${shown}${extra}`
  }, [task.subagents])
  const pairStatusLine = useMemo(
    () =>
      agentThreadStatusLine({
        working: status === 'running' || activeSubagentCount > 0,
        activeSubagents: activeSubagentCount,
        fileCount: task.files?.length ?? 0,
        needsApproval: familyNeedsApproval,
        needsInput: familyNeedsInput,
        status,
        activity: task.activity,
      }),
    [
      status,
      activeSubagentCount,
      task.files?.length,
      familyNeedsApproval,
      familyNeedsInput,
      task.activity,
    ],
  )
  useEffect(() => {
    if (!visible || !userAgentThreadsSupported || temporary) return
    const order: readonly ThreadSplitMode[] = ['user', 'split', 'agent']
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.altKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      updateThreadSplitMode((current) => {
        const index = order.indexOf(current)
        const next =
          event.key === 'ArrowRight'
            ? Math.min(order.length - 1, index + 1)
            : Math.max(0, index - 1)
        return order[next] ?? current
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, userAgentThreadsSupported, temporary, updateThreadSplitMode])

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
  }, [connected, threadBarriersSupported, temporary, task.id, visible, loaded, request])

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
      if (!connected || !threadMediaIndexSupported) return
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
          setMediaItems((prev) => (cursor ? [...prev, ...next] : next))
          setMediaTotal(data.total ?? next.length)
          setMediaCursor(data.nextCursor)
        })
        .catch(() => undefined)
    },
    [connected, threadMediaIndexSupported, task.id, request],
  )

  const openCompare = useCallback(() => {
    if (!connected || !siblingCompareTaskId || !worktreeCherryPickSupported) return
    setCompareOpen(true)
    setCompareBusy(true)
    void request(
      '/api/tasks/compare-worktrees',
      { leftTaskId: task.id, rightTaskId: siblingCompareTaskId },
      Schema.Unknown,
    )
      .then((res) => {
        setCompareFiles((res as { files?: WorktreeCompareFile[] })?.files ?? [])
      })
      .catch(() => undefined)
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
    if (!localQueue.length && linkedAgentSubthread?.queue?.length) {
      return {
        ...task,
        id: linkedAgentSubthread.id,
        status: linkedAgentSubthread.status,
        activeRunId: linkedAgentSubthread.activeRunId,
        queuePaused: linkedAgentSubthread.queuePaused,
        queue: linkedAgentSubthread.queue,
      }
    }
    return {
      ...task,
      queue: localQueue,
    }
  }, [task, visiblePending, startingMessage?.id, linkedAgentSubthread])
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
  const viewed = useTaskViewed(task, visible && loaded && !temporary)
  const preparation = taskPreparation(task)
  const startup = providerStartupLabel(task)
  const hasRunningTurnHeader = !!displayedTask.turns?.some(
    (turn) =>
      turn.status === 'running' &&
      displayedTask.messages.some((message) => message.id === turn.assistantId),
  )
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
                  ? 'Retrying…'
                  : 'Reconnecting…'
                : connected
                  ? 'Retry'
                  : 'Reconnect'}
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
              {hasAgentLaneActivity && (
                <div
                  data-user-agent-switcher
                  data-agent-routing-bar={agentBarState.phase}
                  className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/20 px-4 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`size-2 shrink-0 rounded-full ${
                        agentBarState.phase === 'needs-approval' ||
                        agentBarState.phase === 'needs-input'
                          ? 'bg-amber-400'
                          : agentBarState.phase === 'failed'
                            ? 'bg-destructive'
                            : agentBarState.phase === 'routing' || agentBarState.phase === 'working'
                              ? 'animate-pulse bg-sky-400'
                              : agentBarState.phase === 'ready'
                                ? 'bg-emerald-400'
                                : 'bg-muted-foreground/50'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateThreadSplitMode((current) => (current === 'user' ? 'split' : 'user'))
                      }
                      className="flex min-w-0 items-center gap-1.5 truncate text-left hover:text-foreground"
                      title="Toggle Agent pane beside Main thread"
                    >
                      <span className="shrink-0 font-medium text-foreground">
                        {agentBarState.headline || pairStatusLine || 'Agent'}
                      </span>
                      {agentBarState.detail && (
                        <span className="truncate text-[11px] text-muted-foreground">
                          · {agentBarState.detail}
                        </span>
                      )}
                    </button>
                    {(agentBarState.phase === 'needs-approval' ||
                      agentBarState.phase === 'needs-input') && (
                      <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[10px]">
                        {agentBarState.phase === 'needs-approval' ? 'Approval' : 'Input'}
                      </Badge>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {linkedAgentSubthread && linkedAgentSubthread.status === 'running' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!connected || stoppingAgentSubthread}
                        className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                        title="Stop the running Agent subthread"
                        onClick={() => {
                          if (!connected || stoppingAgentSubthread) return
                          setStoppingAgentSubthread(true)
                          setStopAgentSubthreadError(null)
                          void request(
                            '/api/tasks/cancel',
                            {
                              id: linkedAgentSubthread.id,
                              runId: linkedAgentSubthread.activeRunId,
                            },
                            responses.ok,
                          )
                            .catch((cause: unknown) => {
                              setStopAgentSubthreadError(
                                cause instanceof Error
                                  ? cause.message
                                  : 'Could not stop the running Agent subthread.',
                              )
                            })
                            .finally(() => setStoppingAgentSubthread(false))
                        }}
                      >
                        <Square className="size-2.5 fill-current" aria-hidden="true" />
                        <span>Stop</span>
                      </Button>
                    )}
                    {stopAgentSubthreadError && (
                      <span
                        role="alert"
                        className="max-w-44 truncate text-[11px] text-destructive"
                        title={stopAgentSubthreadError}
                      >
                        {stopAgentSubthreadError}
                      </span>
                    )}
                    {linkedAgentSubthread && host.openThread && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                        title="Open the linked Agent subthread"
                        onClick={() => {
                          void host.openThread?.({
                            runtimeId: activeRuntimeId ?? null,
                            threadId: linkedAgentSubthread.id,
                            title: linkedAgentSubthread.title,
                          })
                        }}
                      >
                        <span>Open</span>
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </Button>
                    )}
                    <div
                      role="tablist"
                      aria-label="Thread view"
                      title="Switch between Main, Split, and Agent views (⌘⌥← / ⌘⌥→)"
                      className="inline-flex items-center rounded-md border border-border/70 bg-muted/40 p-0.5"
                    >
                      {(
                        [
                          ['user', 'Main'],
                          ['split', 'Split'],
                          ['agent', 'Agent'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          role="tab"
                          aria-selected={threadSplitMode === mode}
                          onClick={() => updateThreadSplitMode(mode)}
                          className={`inline-flex h-6 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors ${
                            threadSplitMode === mode
                              ? 'bg-background text-foreground shadow-2xs'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {mode === 'agent' && agentLaneWorking && (
                            <span
                              aria-hidden="true"
                              className="size-1.5 shrink-0 animate-pulse rounded-full bg-sky-400"
                            />
                          )}
                          <span>{label}</span>
                          {mode === 'agent' && agentTabBadge > 0 && threadSplitMode !== 'agent' && (
                            <span className="rounded bg-muted px-1 py-px font-mono text-[10px] leading-none tabular-nums text-muted-foreground">
                              {agentTabBadge}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {(() => {
                const showSplitOrAgent =
                  userAgentThreadsSupported &&
                  !welcome &&
                  (threadSplitMode === 'split' || threadSplitMode === 'agent')
                const chatThread = (
                  <ChatThread
                    evidenceRef={setEvidenceAction}
                    conversationArchivedAt={task.bot?.conversationArchivedAt}
                    lane={userAgentThreadsSupported ? 'user' : undefined}
                    onInspectAgent={
                      userAgentThreadsSupported
                        ? () =>
                            updateThreadSplitMode((current) =>
                              current === 'user' ? 'split' : current,
                            )
                        : undefined
                    }
                    agentAnchorLabel={agentAnchorLabel}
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
                    footer={
                      <>
                        {!!task.watchCounts?.pipelines && (
                          <TaskPipelineProgress key={task.id} taskId={task.id} active={visible} />
                        )}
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
                    revealMessage={localRevealMessage ?? revealMessage}
                    onRevealHandled={() => {
                      setLocalRevealMessage(undefined)
                      onRevealHandled?.()
                    }}
                    pending={threadPending.length ? threadPending : undefined}
                  />
                )
                if (!showSplitOrAgent) return chatThread
                const agentPane = (
                  <AgentThreadPane
                    task={displayedTask}
                    inspectedTask={linkedAgentSubthread}
                    inspectedSubagents={linkedAgentSubagents}
                    fileCount={linkedAgentSubthread?.files.length ?? task.files?.length ?? 0}
                    active={visible}
                    activeSubagents={activeSubagentCount}
                    needsApproval={familyNeedsApproval}
                    needsInput={familyNeedsInput}
                    onTerminal={onTerminal}
                    onBrowser={onBrowser}
                    onPullLink={onPullLink}
                    onManagePulls={() => setManagePullTask(task.id)}
                    onOpenAgents={onOpenAgents}
                    onRevealMessage={(messageId) => {
                      if (threadSplitMode === 'agent') updateThreadSplitMode('split')
                      setLocalRevealMessage(messageId)
                    }}
                    onClose={
                      threadSplitMode === 'split' ? () => updateThreadSplitMode('user') : undefined
                    }
                  />
                )
                if (threadSplitMode === 'agent') {
                  return <div className="flex min-h-0 flex-1 flex-col">{agentPane}</div>
                }
                return (
                  <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
                    <ResizablePanel id="main-thread" defaultSize="60%" minSize="35%">
                      <div className="flex h-full min-h-0 min-w-0 flex-col">{chatThread}</div>
                    </ResizablePanel>
                    <ResizableHandle withHandle />
                    <ResizablePanel id="agent-pane" defaultSize="40%" minSize="25%">
                      <div className="flex h-full min-h-0 min-w-0 flex-col">{agentPane}</div>
                    </ResizablePanel>
                  </ResizablePanelGroup>
                )
              })()}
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
          ) : startup && !hasRunningTurnHeader ? (
            <div
              role="status"
              className="mx-auto flex w-full max-w-[var(--chat-max)] items-center gap-2 px-5 py-2 text-xs text-muted-foreground"
            >
              {task.runPhase === 'provider' ? (
                <Bot className="size-4" />
              ) : task.execution === 'worktree' ? (
                <GitFork className="size-4" />
              ) : (
                <Folder className="size-4" />
              )}
              <span className="flex-1">{uiText(startup)}</span>
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
            </div>
          ) : null}
          <SpendPauseNotice task={task} />
          <TaskQuestions
            taskId={task.id}
            questionId={questionId}
            questionNavigation={questionNavigation}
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
          {visible && <TaskSecureInputs taskId={task.id} />}
          {actionApprovalsSupported && activeSessionGrants.length > 0 && (
            <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
              <ActiveSessionGrantsBanner
                grants={activeSessionGrants}
                onRevoke={(grantId) => {
                  void request(
                    '/api/approvals/session-grants/revoke',
                    { grantId },
                    responses.ok,
                  ).catch(() => {})
                }}
              />
            </div>
          )}
          {selectiveCompactionSupported && compactionRecords.length > 0 && (
            <div className="mx-auto w-full max-w-[var(--chat-max)] px-5 pb-1.5">
              <SelectiveCompactionBanner
                supported
                records={compactionRecords}
                onRestore={(compactionId) => {
                  void request(
                    '/api/tasks/selective-compact',
                    { action: 'restore', taskId: task.id, compactionId },
                    Schema.Unknown,
                  )
                    .then((res) => {
                      const updated = (res as { record?: SelectiveCompactionRecord })?.record
                      if (updated) {
                        setCompactionRecords((prev) =>
                          prev.map((r) => (r.id === updated.id ? updated : r)),
                        )
                      }
                    })
                    .catch(() => {})
                }}
              />
            </div>
          )}
          <RunControls task={task} showFailure={!preparation?.failed} approvalId={approvalId} />
          <PlanApproval task={task} />
          {(task.quotaContinuation || task.turns?.at(-1)?.quotaRetryAt) && (
            <QuotaResumeNotice task={task} command={visible && quotaCommand} />
          )}
          {!temporary &&
            !welcome &&
            (() => {
              const ergonomicsMenu = (
                <ThreadErgonomicsToolbar
                  checkpointReview={checkpointReview}
                  evidenceAction={evidenceAction}
                  taskId={task.id}
                  runtimeId={connection?.runtimeId}
                  activeWatches={completionWatches}
                  splitGridMode={splitGridMode}
                  canSpawnSharedWorktree={
                    Boolean(task.existingWorktreePath || task.execution === 'worktree') &&
                    sharedWorktreeThreadSupported
                  }
                  onToggleSplitGrid={() => {
                    const next = !splitGridMode
                    setSplitGridMode(next)
                    window.dispatchEvent(
                      new CustomEvent('dovo:open-split-thread', {
                        detail: { taskId: task.id, mode: next ? 'grid' : 'focus' },
                      }),
                    )
                  }}
                  onOpenMediaFilmstrip={() => {
                    const next = !mediaOpen
                    setMediaOpen(next)
                    if (next) loadMediaPage()
                  }}
                  onOpenWorktreeCompare={
                    siblingCompareTaskId && worktreeCherryPickSupported ? openCompare : undefined
                  }
                  onSpawnSharedWorktree={() => {
                    if (!connected) return
                    void request(
                      '/api/tasks/spawn-shared-worktree',
                      { sourceTaskId: task.id },
                      Schema.Unknown,
                    ).catch(() => undefined)
                  }}
                  onGroupUnderThread={
                    threadParentLinkingSupported && !task.groupedParent && connected
                      ? () => {
                          setLinkParentError('')
                          setLinkParentDialogOpen(true)
                        }
                      : undefined
                  }
                  onCancelWatch={(watchId) => {
                    void request('/api/tasks/completion-watch/cancel', { watchId }, Schema.Unknown)
                      .then(() =>
                        setCompletionWatches((prev) => prev.filter((w) => w.id !== watchId)),
                      )
                      .catch(() => undefined)
                  }}
                />
              )
              return headerActionsTarget ? (
                createPortal(ergonomicsMenu, headerActionsTarget)
              ) : (
                <div className="pointer-events-none absolute right-2 top-2 z-10">
                  <div className="pointer-events-auto">{ergonomicsMenu}</div>
                </div>
              )
            })()}
          {!hasBlockingInput && (
            <>
              {(budget.tokenExceeded || budget.timeExceeded) && (
                <p
                  role="status"
                  className="mx-auto w-full max-w-[var(--chat-max)] px-5 py-1.5 text-[0.6875rem] text-status-warning"
                >
                  Thread budget reached ·{' '}
                  {budget.tokens !== undefined
                    ? `${budget.tokens.toLocaleString()} tokens`
                    : 'tokens unavailable'}{' '}
                  · {Math.round(budget.minutes)}m
                </p>
              )}
              {viewed.error && (
                <div
                  role="status"
                  className="flex items-center gap-2 px-5 text-xs text-muted-foreground"
                >
                  <span title={viewed.error}>Couldn’t update read status.</span>
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={viewed.retry}>
                    {uiText('Retry')}
                  </Button>
                </div>
              )}
              {onCodeReview && (
                <CodeReviewCard task={task} onOpen={onCodeReview} visible={visible} />
              )}
              <ReviewFindings task={task} className="px-5 pb-2" onOpen={onReview} />
              <ReviewCommentsTray task={task} className="px-5 pb-2" />
              <ActiveSubagentsStrip
                task={task}
                onOpenAgents={onOpenAgents}
                onOpenTerminal={onTerminal}
              />
              {!temporary && !welcome && (
                <div className="mx-auto w-full max-w-[var(--chat-max)] space-y-2 px-5 pb-2 empty:hidden">
                  <ActiveThreadBarriersBanner
                    barriers={threadBarriers}
                    onTriggerNow={(barrierId) => {
                      void request(
                        '/api/tasks/barriers/trigger-now',
                        { barrierId },
                        threadWaitBarrierSingleResponseSchema,
                      )
                        .then(() => window.dispatchEvent(new CustomEvent('dovo:barriers-changed')))
                        .catch(() => undefined)
                    }}
                    onCancel={(barrierId) => {
                      void request(
                        '/api/tasks/barriers/cancel',
                        { barrierId },
                        threadWaitBarrierSingleResponseSchema,
                      )
                        .then(() => window.dispatchEvent(new CustomEvent('dovo:barriers-changed')))
                        .catch(() => undefined)
                    }}
                  />
                  {!task.sideThread &&
                    taskHasParentLink(task) &&
                    (subthreadPromotionSupported ||
                      (threadParentLinkingSupported && Boolean(task.groupedParent))) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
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
                          className="h-5 px-1.5 text-[10px]"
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
                              void request(
                                '/api/tasks/promote-subthread',
                                { taskIds: [task.id] },
                                promoteSubthreadResultSchema,
                              ).catch(() => undefined)
                            } else if (task.groupedParent) {
                              void request(
                                '/api/tasks/group-parent/unlink',
                                { taskIds: [task.id] },
                                Schema.Unknown,
                              ).catch(() => undefined)
                            }
                          }}
                        >
                          Promote to normal thread
                        </Button>
                      </div>
                    )}
                  {smartBotsSupported && task.botJob && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border/70 bg-muted/20 px-2 py-1 text-[11px] text-muted-foreground">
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
                        className="h-5 px-1.5 text-[10px]"
                        disabled={!connected}
                        onClick={() => {
                          void request(
                            '/api/bot-intel/thread/adopt',
                            { taskId: task.id },
                            Schema.Unknown,
                          ).catch(() => undefined)
                        }}
                      >
                        Adopt as thread
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-5 px-1.5 text-[10px]"
                        disabled={!connected}
                        onClick={() => {
                          void request(
                            '/api/bot-intel/tier/escalate',
                            { taskId: task.id },
                            Schema.Unknown,
                          ).catch(() => undefined)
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
                  <ReasoningBudgetWarningBanner
                    warning={reasoningWarning}
                    onDismiss={() => latestTurn && setDismissedReasoningWarnTurn(latestTurn.id)}
                    onRetryLowerEffort={(effort) => {
                      if (!connected) return
                      void request(
                        '/api/tasks/message',
                        {
                          id: task.id,
                          messageId: randomUUID(),
                          text: `Please retry the last step with ${effort} reasoning effort and provide a concise final answer.`,
                          attachmentIds: [],
                        },
                        responses.ok,
                      ).catch(() => undefined)
                    }}
                  />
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
                      onTakeFile={(side, path) => {
                        if (!connected || side === 'left') return
                        setCompareBusy(true)
                        void request(
                          '/api/tasks/cherry-pick-files',
                          {
                            targetTaskId: task.id,
                            sourceTaskId: siblingCompareTaskId,
                            paths: [path],
                            createCheckpoint: true,
                          },
                          Schema.Unknown,
                        )
                          .then(() => openCompare())
                          .finally(() => setCompareBusy(false))
                      }}
                      onClose={() => setCompareOpen(false)}
                    />
                  )}
                </div>
              )}
            </>
          )}
          <div
            ref={composer}
            className={welcome ? 'mb-auto w-full shrink-0 pb-8' : undefined}
            onFocusCapture={() => setComposerCollapsed(false)}
          >
            {task.machineHandoff ? (
              <MachineHandoffNotice handoff={task.machineHandoff} taskId={task.id} />
            ) : (
              <Composer
                startup={welcome}
                onStartBackground={welcome ? onStartBackground : undefined}
                collapsed={minimalComposer && collapseComposerOnScroll && composerCollapsed}
                hasRunningChildTasks={activeSubagentCount > 0}
                key={JSON.stringify([connection?.runtimeId, pendingScope])}
                task={task}
                linkedAgentSubthread={linkedAgentSubthread}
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
                  />
                }
                onPending={onPending}
                onAside={onAside}
                composerInsert={pendingRecovery ?? pendingTemplate ?? composerInsert}
                onComposerInsertApplied={
                  pendingRecovery
                    ? () => {
                        pendingRecovery.done()
                        setRecoveryInsert(null)
                      }
                    : pendingTemplate
                      ? () => setTemplateInsert(null)
                      : onComposerInsertApplied
                }
              />
            )}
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
            onSend={(text) => {
              if (!connected || !text.trim()) return
              void request(
                '/api/tasks/message',
                { id: task.id, messageId: randomUUID(), text: text.trim(), attachmentIds: [] },
                responses.ok,
              ).catch(() => {})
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
