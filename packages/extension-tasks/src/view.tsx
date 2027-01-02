import {
  applicationShortcutLabel,
  applicationShortcuts,
  matchesApplicationShortcut,
  shortcutBinding,
  threadCommands,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { botScope } from './bots/bot-scope'
import type { WorkspaceControls } from './chat/composer/composer-workspace'
import type { SelectRemoteProject } from './chat/composer/composer-project'
import type { CodeFinding } from '@dovo/protocol'
import {
  randomUUID,
  checkpointFileCount,
  hasUnviewedTaskCompletion,
  isBrowserLoopbackAddress,
  latestCompletedTaskTurn,
  automaticChangesFileCount,
  pushMruThread,
  stepMruIndex,
  taskInputVisible,
} from '@dovo/protocol'
import { DelegationRelationBar } from './chat/thread/delegation-relation-bar'
import { forgePullTarget, pullRepositoryIdentity } from '@dovo/protocol'
import { FloatingPreview, type PreviewPlacement } from './detail/floating-preview'
import { ResizableSidebar } from './detail/resizable-sidebar'
import { InlineBarSkeleton, PaneSkeleton } from './detail/pane-skeleton'
import { TaskViewDialogs } from './detail/task-view-dialogs'
import {
  BotSettings,
  BotWorkSummary,
  BriefPane,
  BrowserPane,
  CheckpointReview,
  DevicesPane,
  LinkedProjects,
  ModelRaceBar,
  NativeAgentThread,
  PullDetail,
  ReplicatedThread,
  ReviewPane,
  ReviewSideThreadChangesButton,
  SessionDesktopPane,
  SideQuestion,
  TaskAgents,
  TaskFiles,
  TaskLinkedPullPanel,
  TaskProjectPanel,
  TerminalDock,
  ThreadArtifacts,
} from './detail/task-view-lazy'
import { readTaskListViewState, saveTaskListViewState } from './list/task-list-view-state'
import { useCachedTask } from '@dovo/studio-core'
import {
  nativeAgentKey as nativeThreadKey,
  nativeFailureKey,
  prepareRuntimeTask,
  watchRuntimeTask,
} from '@dovo/protocol'
import type { ArtifactReference, Subagent, Task } from '@dovo/protocol'
import { threadPullPreview } from './detail/thread-pull-preview'
import { useApplicationState } from '@dovo/studio-core/state'
import { useScopedError } from '@dovo/studio-core/scoped-error'
import { TaskTools } from './detail/task-tools'
import type { CheckpointReviewAction } from './detail/checkpoint-review'
import type { ConversationActions, ThreadWorkspaceActions } from './detail/thread-workspace-actions'
import { ConversationToolsMenu } from './detail/thread-tools-menu'
import {
  RightPaneTabs,
  PaneAddMenu,
  readRightPaneLayout,
  reorderRightPaneTabs,
  saveRightPaneLayout,
  tabToRestore,
  type RightPaneFile,
  type RightPaneTab,
} from './detail/right-pane-tabs'
import { threadTools } from './detail/tool-icons'
import {
  Activity,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { X, Maximize2, Minimize2, PictureInPicture2, FileDiff } from 'lucide-react'
import { templateTaskFields } from '@dovo/protocol'
import {
  createTask,
  readAppPreferences,
  useAppPreferences,
  responses,
  updateAppPreferences,
  resolveTaskDefaults,
  useStudioHost,
  useWorkspace,
  WorkspaceScope,
  type StudioNavigation,
  type StudioViewProps,
} from '@dovo/studio-core'
import {
  Button,
  ErrorBoundary,
  HeaderContent,
  SidebarHeader,
  useLeftSidebar,
  useNavigationSidebar,
  IconButton,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  ProjectIcon,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useCompactLayout,
  cn,
} from '@dovo/studio-ui'
import { TaskList } from './list/task-list'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { onRevealThreadFile, type RevealThreadFile } from './chat/thread/checkout-file'
import {
  closeMiniPlayer,
  miniPlayerFrame,
  miniPlayerKey,
  openMiniPlayer,
  useMiniPlayer,
} from './detail/mini-player-state'
import { TaskProjectPanelRoot, ThreadInfoPanel } from './detail/thread-info-panel'
import { taskPullLinks } from './detail/task-pull-links'
import { TaskHeader, type TaskSurface } from './detail/task-header'
import { BotTitle } from './detail/bot-title'
import { TaskConversation } from './detail/task-conversation'
import { useLiveRefreshState } from './detail/live-refresh'
import {
  BackgroundRefreshProvider,
  BackgroundRefreshIssue,
  BackgroundRefreshNotice,
} from './detail/background-refresh-notice'
import { useCommittedCallback } from './detail/use-committed-callback'
import { terminalSelectionIsCurrent } from './terminal/terminal-selection'
import {
  collectTasks,
  taskSources,
  taskCollectionKey,
  type TaskEntry,
} from './list/task-collection'
import type { TaskSearchMode } from './dialogs/task-search-dialog'
import { collectLocalStartupDraftEntries } from './dialogs/task-search-dialog'
import { StartupDraft, type StartupLaunch } from './task-creation/startup-draft'
import { directorV2Supported } from './captains/captain-actions'
import { DirectorMoveHost } from './directors/move-to-director'
import { NewDirectorDialog } from './directors/new-director-dialog'
import {
  BringBackButton,
  DiscardSideDraft,
  SideThreadAttentionBadge,
  SideThreadAttentionBanner,
  SideThreadBar,
  SideThreadProvenance,
  SideThreadsPanel,
  useSideThreadAttention,
} from './chat/thread/side-threads-panel'
import {
  forgetSideChatBeside,
  handoffApplied,
  recordHandoff,
  recordSideChatBeside,
  sideChatBeside,
  sideThreadOf,
  unusedSideDraft,
  type SideThreadHandoff,
} from './detail/side-threads'
import {
  sideThreadAttention,
  type SideThreadRequest,
  type RoutedSideThreadRequest,
} from '@dovo/protocol'
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const canOpenBeside = (entry: Task, taskId: string | undefined) =>
  entry.id !== taskId && !entry.archivedAt && !entry.replica

export default function TasksView({
  entityId,
  projectKey,
  threadParent,
  threadRequest,
  nativeAgentKey,
  navigationKey,
  pullTarget,
  messageId,
  threadSurface,
  embedded = false,
  onBotDeleted,
}: StudioViewProps &
  Pick<StudioNavigation, 'threadSurface'> & {
    embedded?: boolean
    onBotDeleted?: (id: string) => void
  }) {
  const uiText = useInterfaceText()

  const store = useWorkspace()
  const { workspace, setWorkspace, activeRuntimeId, switchRuntime } = store
  const { snapshot, connected, runtimes } = store
  // Depend on the exact slices taskSources reads so the collection is only rebuilt when
  // the underlying data changes, not on every context value identity change.
  const sources = useMemo(
    () =>
      taskSources({
        workspace,
        snapshot,
        activeRuntimeId,
        connected,
        runtimes,
        connection: store.connection,
      }),
    [workspace, snapshot, activeRuntimeId, connected, runtimes, store.connection],
  )
  const preferences = useAppPreferences()
  const host = useStudioHost()
  // Unified can replace its host object when palette registration rerenders the shell.
  // Subscriptions depend on the registry function, not unrelated navigation context.
  const { registerCommand } = host
  const localTasks = useMemo(
    () => workspace.tasks.filter((task) => !task.example),
    [workspace.tasks],
  )
  const needsComputer =
    store.ready && !store.connection && !store.runtimeRegistry.profiles.length && !localTasks.length
  const pairComputer = () => host.navigate({ viewId: 'runtime', entityId: 'pair' })
  const [selectedId, setSelectedId] = useApplicationState(entityId ?? '')
  // Track which computer owns selectedId/splitId so switching computers never watches the
  // previous computer's thread ID on the new connection during its initial WebSocket handshake.
  const selectionRuntimeRef = useRef<string | null>(activeRuntimeId)
  const pendingRemoteTargetRef = useRef<{ runtimeId: string; taskId: string } | null>(null)
  if (
    pendingRemoteTargetRef.current &&
    pendingRemoteTargetRef.current.runtimeId === activeRuntimeId &&
    selectedId === pendingRemoteTargetRef.current.taskId
  )
    pendingRemoteTargetRef.current = null
  if (
    selectionRuntimeRef.current !== activeRuntimeId &&
    (entityId === selectedId || !selectedId || localTasks.some((t) => t.id === selectedId))
  )
    selectionRuntimeRef.current = activeRuntimeId
  const [startupDraft, setStartupDraft] = useState<{
    task: Task
    runtimeId: string | null
  } | null>(null)
  const [restoredStartupDraft, setRestoredStartupDraft] = useState<{
    runtimeId: string | null
    taskId: string
    repositoryId: string
  } | null>(null)
  const reportStartupDraft = useCallback((task: Task | null, runtimeId: string | null) => {
    setStartupDraft(task ? { task, runtimeId } : null)
  }, [])
  const [deselected, setDeselected] = useApplicationState(false)
  const deletionSelection = useRef({ id: selectedId, runtimeId: activeRuntimeId })
  deletionSelection.current = { id: selectedId, runtimeId: activeRuntimeId }
  const selectedTask = deselected ? undefined : localTasks.find((t) => t.id === selectedId)
  const {
    task: storedTask,
    loaded: historyLoaded,
    error: historyError,
    retry: retryHistory,
    retrying: historyRetrying,
    retryError: historyRetryError,
    unauthorized: historyUnauthorized,
  } = useCachedTask(selectedTask)
  // Saving a startup draft changes persistence, not its provider or editor identity.
  const usingStartupDraft =
    !selectedTask ||
    (startupDraft?.runtimeId === activeRuntimeId && startupDraft.task.id === selectedTask.id)
  const task = storedTask ?? (usingStartupDraft ? startupDraft?.task : undefined)
  const hasDiff =
    !!task &&
    (workspace.repositories.some((repo) => repo.id === task.repositoryId && !repo.kind) ||
      task.files.length > 0 ||
      !!task.linkedCheckouts?.length ||
      task.historyTotals?.hasChanges ||
      (task.turns ?? []).some(
        (turn) => !!turn.checkpoint && checkpointFileCount(turn.checkpoint) > 0,
      ))
  // Offer only the tools that open on this computer for this thread.
  const addableTools = threadTools({
    bot: !!task?.bot,
    hasDiff,
    hasLinkedPulls: !!task && taskPullLinks(task).length > 0,
    hasArtifacts: !!snapshot?.artifactsEnabled,
    hasAgents: true,
    briefsSupported: !!snapshot?.briefsSupported,
    sessionDesktopsSupported: !!snapshot?.sessionDesktopsSupported,
  })
  useEffect(() => {
    if (!entityId && storedTask && !deselected)
      host.navigate({ viewId: 'tasks', entityId: storedTask.id }, { replace: true })
  }, [entityId, storedTask?.id, deselected])
  const compact = useCompactLayout()
  const [viewerExpanded, setViewerExpanded] = useState(false)
  const editingFile = useRef(false)
  const setFileEditing = useCallback((value: boolean) => {
    editingFile.current = value
  }, [])

  // Split view: a second task from the connected computer or any paired computer, next to the selected one.
  const [splitId, setSplitId] = useApplicationState('')
  const [splitRuntimeId, setSplitRuntimeId] = useApplicationState<string | null>(null)
  const [raceOpen, setRaceOpen] = useApplicationState(false)
  const [raceSeed, setRaceSeed] = useState<{ prompt?: string; repositoryId?: string }>({})
  const [spawnSubagentTick, setSpawnSubagentTick] = useState(0)
  const [labsOpen, setLabsOpen] = useApplicationState(false)
  const [labsTab, setLabsTab] = useApplicationState<'experiment' | 'bisect' | 'scorecard'>(
    'experiment',
  )
  const isCrossComputerSplit = Boolean(
    splitId && splitRuntimeId && splitRuntimeId !== activeRuntimeId,
  )
  const splitRuntimeEntry = isCrossComputerSplit
    ? store.runtimes.find((entry) => entry.profile.id === splitRuntimeId)
    : undefined
  const splitTasksPool = isCrossComputerSplit
    ? (splitRuntimeEntry?.snapshot?.workspace.tasks ?? [])
    : localTasks
  const splitSummary =
    !compact && splitId && (isCrossComputerSplit || splitId !== task?.id)
      ? splitTasksPool.find((item) => item.id === splitId && !item.archivedAt)
      : undefined
  const splitRepositories = isCrossComputerSplit
    ? (splitRuntimeEntry?.snapshot?.workspace.repositories ?? [])
    : workspace.repositories
  const {
    task: splitTask,
    loaded: splitHistoryLoaded,
    error: splitHistoryError,
    retry: retrySplitHistory,
    retrying: splitHistoryRetrying,
    retryError: splitHistoryRetryError,
    unauthorized: splitHistoryUnauthorized,
  } = useCachedTask(splitSummary)
  useEffect(() => {
    const connection = store.connection
    if (!connection) return
    const pendingTarget =
      pendingRemoteTargetRef.current?.runtimeId === activeRuntimeId
        ? pendingRemoteTargetRef.current.taskId
        : undefined
    const sameRuntime = selectionRuntimeRef.current === activeRuntimeId
    const primaryWatch =
      pendingTarget ?? (deselected ? undefined : sameRuntime ? selectedId || entityId : undefined)
    const secondaryWatch = !isCrossComputerSplit && sameRuntime ? splitId : undefined
    const stops = [primaryWatch, secondaryWatch]
      .filter((id): id is string => !!id)
      .map((id) => watchRuntimeTask(connection, id))
    if (isCrossComputerSplit && splitRuntimeEntry?.profile.connection && splitId) {
      stops.push(watchRuntimeTask(splitRuntimeEntry.profile.connection, splitId))
    }
    return () => stops.forEach((stop) => stop())
  }, [
    store.connection,
    activeRuntimeId,
    deselected,
    selectedId,
    entityId,
    splitId,
    isCrossComputerSplit,
    splitRuntimeEntry?.profile.connection,
  ])
  // A side chat shown beside its parent returns with that parent, and only with it. Other
  // side-by-side threads keep their usual behavior.
  const runtimeIdentity = snapshot?.runtimeId
  const besideScope = (parentId: string) => taskCollectionKey(activeRuntimeId, parentId)
  const pairedChild =
    !compact && task ? sideChatBeside(besideScope(task.id), runtimeIdentity) : undefined
  const restorableChild = localTasks.some(
    (item) =>
      item.id === pairedChild && !item.archivedAt && sideThreadOf(item)?.parentTaskId === task?.id,
  )
    ? pairedChild!
    : ''
  // Restores once per parent selection; a side chat opened explicitly with the parent wins.
  const restoredFor = useRef('')
  useEffect(() => {
    if (compact || !task) return
    const parentKey = besideScope(task.id)
    if (restoredFor.current === parentKey) return
    const shown = localTasks.find((item) => item.id === splitId)
    const link = shown && sideThreadOf(shown)
    if (link?.parentTaskId === task.id) {
      restoredFor.current = parentKey
      return
    }
    if (restorableChild) {
      restoredFor.current = parentKey
      setSplitId(restorableChild)
      return
    }
    // A side chat paired with another parent does not follow the selection.
    if (link) setSplitId('')
    // Wait for a paired side chat that has not loaded yet.
    if (!pairedChild) restoredFor.current = parentKey
  }, [task?.id, restorableChild, compact, activeRuntimeId])
  useEffect(() => {
    if (task && splitSummary && sideThreadOf(splitSummary)?.parentTaskId === task.id)
      recordSideChatBeside(besideScope(task.id), runtimeIdentity, splitSummary.id)
  }, [task?.id, splitSummary?.id, runtimeIdentity, activeRuntimeId])
  /** Closing, or explicitly replacing, a side-by-side side chat ends its pairing. */
  const closeSplit = (next = '', nextRuntimeId: string | null = activeRuntimeId) => {
    if (task && splitSummary && sideThreadOf(splitSummary)?.parentTaskId === task.id)
      forgetSideChatBeside(besideScope(task.id))
    setSplitId(next)
    setSplitRuntimeId(next ? nextRuntimeId : null)
  }
  const [listOpen, setListOpen] = useApplicationState(false)
  const [sidebarPreference, setSidebar] = useLeftSidebar(!host.threadWindow)
  const sidebar = !embedded && sidebarPreference
  const navigationSidebar = useNavigationSidebar()
  useEffect(() => {
    if (!embedded && compact && navigationSidebar?.setCollapsed)
      setListOpen(!navigationSidebar.collapsed)
  }, [compact, navigationSidebar?.collapsed, navigationSidebar?.setCollapsed])
  const [sideChatDrafts, setSideChatDrafts] = useState<Record<string, Record<string, string>>>({})
  const [composerInsert, setComposerInsert] = useState<{
    threadKey: string
    id: string
    text: string
    replaceKey?: string
    once?: boolean
  } | null>(null)
  // Side chat results wait for their parent's composer, which appends each receipt once.
  const [handoffs, setHandoffs] = useState<
    { threadKey: string; id: string; text: string; once: true }[]
  >([])
  const threadKey = taskCollectionKey(activeRuntimeId, task?.id ?? selectedId)
  const [threadSurfaces, setThreadSurfaces] = useApplicationState<Record<string, TaskSurface>>({})
  const [threadPaneTabs, setThreadPaneTabs] = useApplicationState<
    Record<string, readonly RightPaneTab[]>
  >({})
  const [threadPaneFiles, setThreadPaneFiles] = useApplicationState<
    Record<string, RightPaneFile | null>
  >({})
  const [threadPaneWidths, setThreadPaneWidths] = useApplicationState<Record<string, number>>({})
  const [threadLastTools, setThreadLastTools] = useApplicationState<Record<string, RightPaneTab>>(
    {},
  )
  // Threads whose open pane waits for enough space. The user did not close it.
  const [autoHiddenPanes, setAutoHiddenPanes] = useApplicationState<readonly string[]>([])
  /** An explicit choice also shows a pane that waits for space. */
  const showThreadSurface = useCallback(
    (key: string, next: TaskSurface) => {
      setAutoHiddenPanes((current) => current.filter((hidden) => hidden !== key))
      setThreadSurfaces((current) => ({ ...current, [key]: next }))
    },
    [setAutoHiddenPanes, setThreadSurfaces],
  )
  const rightPaneId = useId()
  const [fileHeaderActions, setFileHeaderActions] = useState<HTMLDivElement | null>(null)
  const savedThreadPane = useMemo(() => readRightPaneLayout(threadKey), [threadKey])
  const [artifactSelection, setArtifactSelection] = useState<{
    threadKey: string
    id: string
    openId: string
  }>()
  const [nativeThread, setNativeThread] = useState<{
    parentKey: string
    taskId: string
    agent: Subagent
  }>()
  const openedNativeRoute = useRef('')
  useEffect(() => {
    const route = JSON.stringify([activeRuntimeId, entityId, nativeAgentKey, navigationKey])
    if (!nativeAgentKey) {
      openedNativeRoute.current = ''
      return
    }
    if (!entityId || openedNativeRoute.current === route) return
    const owner = workspace.tasks.find((item) => item.id === entityId)
    const agent = owner?.subagents?.find(
      (agent) =>
        agent.source !== 'dovo' &&
        (nativeThreadKey(owner.id, agent) === nativeAgentKey ||
          nativeFailureKey(owner.id, agent) === nativeAgentKey),
    )
    if (!owner || !agent) return
    openedNativeRoute.current = route
    setNativeThread({
      parentKey: taskCollectionKey(activeRuntimeId, owner.id),
      taskId: owner.id,
      agent,
    })
  }, [activeRuntimeId, entityId, nativeAgentKey, navigationKey, workspace.tasks])
  useEffect(() => {
    if (!nativeAgentKey) setNativeThread(undefined)
  }, [entityId, navigationKey, nativeAgentKey])
  const [fileReveal, setFileReveal] = useState<{
    threadKey: string
    path: string
    line: number
    checkoutId?: string
    requestId: string
  }>()
  const requestedSurface = task?.replica
    ? 'chat'
    : (threadSurfaces[threadKey] ?? (compact ? 'chat' : savedThreadPane.active))
  const paneAutoHidden = requestedSurface !== 'chat' && autoHiddenPanes.includes(threadKey)
  const surface = paneAutoHidden ? 'chat' : requestedSurface
  const savedTabs = threadPaneTabs[threadKey] ?? savedThreadPane.tabs
  // Older layouts with retained tabs and chat active were hidden by the user.
  const paneDismissed =
    requestedSurface === 'chat' &&
    (threadSurfaces[threadKey] === 'chat' || savedThreadPane.dismissed || savedTabs.length > 0)
  const lastTool =
    requestedSurface === 'chat'
      ? (threadLastTools[threadKey] ?? savedThreadPane.lastActive)
      : requestedSurface
  const savedWidth = threadPaneWidths[threadKey] ?? savedThreadPane.width
  const savedFile =
    (threadPaneFiles[threadKey] === undefined
      ? savedThreadPane.file
      : threadPaneFiles[threadKey]) ?? undefined
  const recordSelectedFile = useCommittedCallback((file: RightPaneFile | null) => {
    setThreadPaneFiles((current) => ({ ...current, [threadKey]: file }))
    setFileReveal((current) => (current?.threadKey === threadKey ? undefined : current))
  })
  const rightTabs = useMemo(
    () =>
      surface !== 'chat' && !savedTabs.includes(surface) && (!compact || surface !== 'terminal')
        ? [...savedTabs, surface]
        : savedTabs,
    [compact, savedTabs, surface],
  )
  useEffect(() => {
    if (compact || !task || task.replica) return
    if (savedTabs !== rightTabs)
      setThreadPaneTabs((current) => ({ ...current, [threadKey]: rightTabs }))
    // A PR preview requires its navigation target.
    const restorableTabs = rightTabs.filter((tab) => tab !== 'pull-preview')
    saveRightPaneLayout(threadKey, {
      tabs: restorableTabs,
      active: requestedSurface === 'pull-preview' ? 'chat' : requestedSurface,
      lastActive: lastTool,
      dismissed: paneDismissed || undefined,
      file: restorableTabs.includes('files') ? savedFile : undefined,
      width: savedWidth,
    })
  }, [
    compact,
    task?.id,
    task?.replica,
    rightTabs,
    savedTabs,
    savedFile,
    savedWidth,
    paneDismissed,
    requestedSurface,
    lastTool,
    threadKey,
  ])
  const [browserDevToolsRequests, setBrowserDevToolsRequests] = useApplicationState<
    Record<string, string | undefined>
  >({})
  const browserDevToolsRequest = browserDevToolsRequests[threadKey]
  const miniPlayer = useMiniPlayer()
  const miniPlayerHere =
    miniPlayer?.kind === 'browser' && miniPlayerKey(miniPlayer) === threadKey ? miniPlayer : null
  const [expandedBrowsers, setExpandedBrowsers] = useState<Record<string, boolean>>({})
  const browserPlacement: PreviewPlacement = expandedBrowsers[threadKey]
    ? 'expanded'
    : miniPlayerHere && !miniPlayerHere.returning
      ? 'floating'
      : 'inline'
  const setBrowserPlacement = (placement: PreviewPlacement) => {
    setExpandedBrowsers((current) => ({ ...current, [threadKey]: placement === 'expanded' }))
    if (placement === 'floating' && task)
      openMiniPlayer({
        kind: 'browser',
        runtimeId: activeRuntimeId,
        taskId: task.id,
        title: task.title,
      })
    else if (miniPlayerHere) closeMiniPlayer()
  }
  const browserDetached = surface === 'browser' && browserPlacement !== 'inline'
  const toolsExpanded = surface !== 'chat' && (!compact || surface !== 'terminal')
  const fileViewer = surface === 'files' || surface === 'changes'
  const loadChangePreviews =
    surface === 'changes' && !store.snapshot?.selectedWorkingChangeSupported
  const repository = workspace.repositories.find((item) => item.id === task?.repositoryId)
  const refreshChanges = useCallback(async () => {
    if (!task || task.replica || repository?.kind || editingFile.current) return
    await store.request(
      '/api/scm/changes',
      {
        repositoryId: task.repositoryId,
        taskId: task.id,
        includeFiles: false,
        metadataOnly: !loadChangePreviews,
      },
      responses.changesRefresh,
    )
  }, [
    task?.id,
    task?.repositoryId,
    repository?.kind,
    loadChangePreviews,
    store.request,
    store.connection?.address,
    store.connection?.token,
    store.connection?.runtimeId,
  ])
  const { error: changesError, retry: retryChanges } = useLiveRefreshState(
    connected &&
      !!task &&
      !task.replica &&
      !task.archived &&
      !task.archivedAt &&
      !repository?.kind &&
      (task.execution !== 'worktree' || !!task.checkoutBranch || !!task.existingWorktreePath),
    refreshChanges,
  )
  const setSurface = useCommittedCallback((next: TaskSurface) => {
    if (next === 'chat') {
      // The conversation is already in view, so the pane can still return when it fits.
      if (paneAutoHidden) return
      if (requestedSurface !== 'chat')
        setThreadLastTools((current) => ({ ...current, [threadKey]: requestedSurface }))
    }
    showThreadSurface(threadKey, next)
  })
  const hidePaneForSpace = useCommittedCallback(() => {
    if (document.activeElement?.closest('.studio-thread-tools-panel')) focusNext.current = 'chat'
    setAutoHiddenPanes((current) => [...current, threadKey])
  })
  const restoreHiddenPanes = useCommittedCallback(() => {
    if (autoHiddenPanes.length) setAutoHiddenPanes([])
  })
  const [terminalVisited, setTerminalVisited] = useApplicationState(false)
  const [bottomTerminalTaskId, setBottomTerminalTaskId] = useApplicationState('')
  const terminalDockedRight = !compact && savedTabs.includes('terminal')
  const bottomTerminalOpen = !compact && !terminalDockedRight && bottomTerminalTaskId === threadKey
  const [bottomTerminalSlot, setBottomTerminalSlot] = useState<HTMLDivElement | null>(null)
  const [rightTerminalSlot, setRightTerminalSlot] = useState<HTMLDivElement | null>(null)
  const terminalVisible = bottomTerminalOpen || surface === 'terminal'
  const terminalTarget = compact || terminalDockedRight ? rightTerminalSlot : bottomTerminalSlot
  // The terminal a chat command just ran in, so the pane shows it.
  const [browserLink, setBrowserLink] = useState<{
    taskId: string
    id: string
    url: string
    remote?: boolean
    runtimeId?: string | null
  } | null>(null)
  const [reviewTarget, setReviewTarget] = useState<{
    threadKey: string
    finding?: CodeFinding
  } | null>(null)
  const [terminalFocus, setTerminalFocus] = useApplicationState('')
  const panes = useRef<Record<TaskSurface, HTMLDivElement | null>>({
    'bot-settings': null,
    'bot-mcp': null,
    'bot-skills': null,
    'bot-memory': null,
    'bot-routines': null,
    'pull-preview': null,
    'linked-pulls': null,
    chat: null,
    changes: null,
    files: null,
    terminal: null,
    browser: null,
    desktop: null,
    devices: null,
    agents: null,
    projects: null,
    artifacts: null,
    brief: null,
    'side-chats': null,
  })
  const lastFocus = useRef<Partial<Record<TaskSurface, HTMLElement>>>({})
  const focusNext = useRef<TaskSurface | null>(null)
  const selectSurface = useCommittedCallback((next: TaskSurface, moveFocus = false) => {
    if (task?.replica && next !== 'chat') return
    for (const id of [
      'bot-settings',
      'bot-mcp',
      'bot-skills',
      'bot-memory',
      'bot-routines',
      'pull-preview',
      'linked-pulls',
      'chat',
      'changes',
      'files',
      'terminal',
      'browser',
      'desktop',
      'devices',
      'agents',
      'projects',
      'artifacts',
      'brief',
      'side-chats',
    ] as const) {
      const focused = document.activeElement
      const pane = id === 'terminal' ? terminalTarget : panes.current[id]
      if (focused instanceof HTMLElement && pane?.contains(focused)) {
        lastFocus.current[id] = focused
        // A toolbar click keeps focus on the toolbar. In-pane actions and shortcuts
        // move it out of content that is about to become hidden.
        if (id !== next && (id !== 'chat' || compact)) moveFocus = true
      }
    }
    if (moveFocus) focusNext.current = next
    if (!compact && next === 'terminal' && !terminalDockedRight) {
      setTerminalVisited(true)
      setBottomTerminalTaskId(threadKey)
      return
    }
    setSurface(next)
    if (next === 'terminal') {
      setTerminalVisited(true)
      setBottomTerminalTaskId('')
    }
  })
  const revealFile = useCommittedCallback((detail: RevealThreadFile) => {
    if (detail.taskId !== task?.id) return
    setFileReveal({ threadKey, path: detail.path, line: detail.line, requestId: randomUUID() })
    selectSurface('files', true)
  })
  useEffect(() => onRevealThreadFile(revealFile), [revealFile])
  const dockingMiniPlayer = !!miniPlayerHere?.returning
  useEffect(() => {
    if (!dockingMiniPlayer) return
    closeMiniPlayer()
    selectSurface('browser', true)
  }, [dockingMiniPlayer, selectSurface])
  const closeRightTab = useCommittedCallback((tab: RightPaneTab) => {
    const index = rightTabs.indexOf(tab)
    if (index === -1) return
    const next = rightTabs.filter((item) => item !== tab)
    setThreadPaneTabs((current) => ({ ...current, [threadKey]: next }))
    if (tab === 'files') recordSelectedFile(null)
    if (surface === tab) selectSurface(next[index] ?? next[index - 1] ?? 'chat', next.length === 0)
  })
  const addRightTab = useCommittedCallback((tab: RightPaneTab) => {
    if (tab === 'terminal') {
      setTerminalVisited(true)
      setBottomTerminalTaskId('')
      setThreadPaneTabs((current) => ({
        ...current,
        [threadKey]: rightTabs.includes('terminal') ? rightTabs : [...rightTabs, 'terminal'],
      }))
      setSurface('terminal')
    } else selectSurface(tab)
  })
  const toggleTools = useCommittedCallback(() => {
    if (!task || task.replica) return
    if (toolsExpanded) selectSurface('chat', true)
    else {
      const tab = tabToRestore({ tabs: rightTabs, lastActive: lastTool })
      selectSurface(tab ?? 'files')
    }
  })
  const moveTerminal = useCommittedCallback(() => {
    if (terminalDockedRight) {
      closeRightTab('terminal')
      setBottomTerminalTaskId(threadKey)
    } else addRightTab('terminal')
    focusNext.current = 'terminal'
  })
  const [pullPreviews, setPullPreviews] = useApplicationState<
    Record<
      string,
      {
        repositoryId: string
        number: number
        returnTo?: 'chat' | 'linked-pulls'
        tab?: 'overview' | 'changes' | 'checks' | 'artifacts'
        artifactNumber?: number
        fragment?: string
      }
    >
  >({})
  // A PR handoff opens its task with that PR beside the full chat, once per navigation.
  const openedPullTarget = useRef('')
  useEffect(() => {
    if (!entityId || !pullTarget?.repositoryId || pullTarget.runtimeId !== activeRuntimeId) return
    const route = JSON.stringify([entityId, navigationKey, pullTarget])
    if (openedPullTarget.current === route || !workspace.tasks.some((item) => item.id === entityId))
      return
    openedPullTarget.current = route
    const key = taskCollectionKey(activeRuntimeId, entityId)
    setPullPreviews((current) => ({
      ...current,
      [key]: {
        repositoryId: pullTarget.repositoryId!,
        number: pullTarget.number,
        tab: pullTarget.tab,
        artifactNumber: pullTarget.artifactNumber,
        fragment: pullTarget.fragment,
      },
    }))
    showThreadSurface(key, 'pull-preview')
  }, [entityId, navigationKey, pullTarget, activeRuntimeId, workspace.tasks])
  const openArtifact = (reference: ArtifactReference) => {
    const key = taskCollectionKey(activeRuntimeId, reference.taskId)
    setArtifactSelection({ threadKey: key, id: reference.id, openId: randomUUID() })
    if (reference.taskId !== task?.id) {
      setSelectedId(reference.taskId)
      setSplitId(task?.id ?? '')
      showThreadSurface(key, 'artifacts')
    } else selectSurface('artifacts', compact)
  }
  const openPullPreview = (
    target: Task,
    url: string,
    returnTo: 'chat' | 'linked-pulls' = 'chat',
  ) => {
    const link = forgePullTarget(
      url,
      workspace.repositories.map((repository) => ({
        identity: pullRepositoryIdentity(repository),
      })),
    )
    const preview = threadPullPreview(url, target, workspace.repositories)
    if (!preview)
      return (
        host.openPullLink?.(url, {
          runtimeId: activeRuntimeId ?? undefined,
          repositoryId: target.repositoryId,
        }) ?? false
      )
    const key = taskCollectionKey(activeRuntimeId, target.id)
    setPullPreviews((current) => ({
      ...current,
      [key]: {
        ...preview,
        returnTo,
        tab: link?.tab,
        artifactNumber: link?.artifactNumber,
        fragment: link?.fragment,
      },
    }))
    if (target.id !== task?.id) {
      setSelectedId(target.id)
      setSplitId(task?.id ?? '')
      showThreadSurface(key, 'pull-preview')
    } else selectSurface('pull-preview')
    return true
  }
  const proactiveSeen = useRef(new Set<string>())
  useEffect(() => {
    if (
      !preferences.proactivePanels ||
      !task ||
      !historyLoaded ||
      task.status === 'running' ||
      paneDismissed ||
      requestedSurface !== 'chat' ||
      proactiveSeen.current.has(threadKey)
    )
      return
    proactiveSeen.current.add(threadKey)
    if (task.pullRequest?.url) {
      openPullPreview(task, task.pullRequest.url)
      return
    }
    if (task.files.length >= automaticChangesFileCount) {
      selectSurface('changes')
      return
    }
    if (!task.files.length) return
    let cancelled = false
    void import('./files/presentation').then(({ fileStats }) => {
      if (cancelled) return
      const lines = task.files
        .map(fileStats)
        .reduce((sum, stats) => sum + stats.additions + stats.deletions, 0)
      if (lines >= 50) selectSurface('changes')
    })
    return () => {
      cancelled = true
    }
  }, [preferences.proactivePanels, task, historyLoaded, threadKey, paneDismissed, requestedSurface])
  const addCodeReference = useCommittedCallback((taskId: string, text: string) => {
    setComposerInsert({
      threadKey: taskCollectionKey(activeRuntimeId, taskId),
      id: randomUUID(),
      text,
    })
    selectSurface('chat', true)
  })
  const addTerminalSelection = useCommittedCallback(
    (owner: string, taskId: string, text: string) => {
      if (!terminalSelectionIsCurrent(owner, taskId, threadKey, task?.id)) return
      addCodeReference(taskId, text)
    },
  )
  useLayoutEffect(() => {
    const next = focusNext.current
    if (!next) return
    const pane = next === 'terminal' ? terminalTarget : panes.current[next]
    if (!pane) return
    focusNext.current = null
    const previous = lastFocus.current[next]
    const focusable = (element: HTMLElement) =>
      !!element.getClientRects().length && !element.matches(':disabled')
    const input = [...pane.querySelectorAll<HTMLElement>('textarea')].find(focusable)
    const target =
      previous && pane.contains(previous) && focusable(previous)
        ? previous
        : (input ??
          [...pane.querySelectorAll<HTMLElement>('input, button, [tabindex="0"]')].find(focusable))
    ;(target ?? pane).focus({
      preventScroll: true,
    })
  }, [surface, terminalVisited, bottomTerminalOpen, terminalTarget])
  const showTerminal = useCommittedCallback((terminalId: string) => {
    setTerminalFocus(terminalId)
    selectSurface('terminal', true)
  })
  const toggleTerminal = useCommittedCallback(() => {
    if (surface !== 'terminal') setTerminalFocus('')
    if (!compact && bottomTerminalOpen) setBottomTerminalTaskId('')
    else selectSurface(surface === 'terminal' ? 'chat' : 'terminal', true)
  })
  const toggleBottomTerminal = useCommittedCallback(() => {
    if (!task) return
    if (bottomTerminalOpen) setBottomTerminalTaskId('')
    else if (terminalDockedRight) selectSurface(surface === 'terminal' ? 'chat' : 'terminal', true)
    else {
      setTerminalVisited(true)
      setBottomTerminalTaskId(threadKey)
      focusNext.current = 'terminal'
    }
  })
  useEffect(() => {
    if (!compact && surface === 'terminal' && !savedTabs.includes('terminal')) {
      setSurface('chat')
      setBottomTerminalTaskId(threadKey)
    }
  }, [compact, surface, savedTabs, setSurface, setBottomTerminalTaskId, threadKey])
  useEffect(() => {
    if (compact && surface === 'changes' && !hasDiff && reviewTarget?.threadKey !== threadKey)
      selectSurface('files')
  }, [compact, surface, hasDiff, selectSurface, reviewTarget?.threadKey, threadKey])
  const [projectId, setProjectId, projectRef] = useApplicationState(
    () => projectKey ?? readTaskListViewState(host).projectId ?? '',
  )
  useEffect(() => {
    if (projectKey) setProjectId(projectKey)
  }, [projectKey, navigationKey, setProjectId])
  useEffect(
    () => () => saveTaskListViewState(host, { projectId: projectRef.current }),
    [host, projectRef],
  )
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [choosingProject, setChoosingProject] = useApplicationState(false)
  const [mruOpen, setMruOpen] = useState(false)
  const [mruSelectedId, setMruSelectedId] = useState('')
  const [mruHistory, setMruHistory] = useState<string[]>([])
  const [projectQuery, setProjectQuery] = useApplicationState('')
  const [suggestedProject, setSuggestedProject] = useApplicationState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [pendingCreate, setPendingCreate] = useApplicationState<{
    runtimeId: string | null
    repositoryId: string
    templateId?: string
  } | null>(null)
  const startTask = useCommittedCallback(
    async (requestedProject?: string, confirmed = false, templateId?: string) => {
      if (busy) return
      if (needsComputer) {
        pairComputer()
        return
      }
      if (!confirmed) {
        setSuggestedProject(requestedProject ?? projectId)
        setProjectQuery('')
        setError('')
        setChoosingProject(true)
        return
      }
      const selection = requestedProject ?? projectId
      const target = sources
        .flatMap((source) =>
          source.workspace.repositories.map((repository) => ({
            source,
            repository,
          })),
        )
        .find(
          ({ source, repository }) =>
            taskCollectionKey(source.runtimeId, repository.id) === selection,
        )
      if (!target) {
        setError('This project is no longer available. Choose another project.')
        return
      }
      if (!target.source.online) {
        setError('This device is offline. Reconnect it before starting a thread.')
        return
      }
      const runtimeId = target.source.runtimeId
      const repositoryId = target.repository.id
      setBusy(true)
      setError('')
      try {
        if (runtimeId && runtimeId !== activeRuntimeId) await switchRuntime(runtimeId)
        if (!mounted.current) return
        setPendingCreate({
          runtimeId,
          repositoryId,
          templateId,
        })
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error))
        setBusy(false)
      }
    },
  )
  useEffect(() => {
    if (!pendingCreate || pendingCreate.runtimeId !== activeRuntimeId) return
    if (
      pendingCreate.repositoryId &&
      !workspace.repositories.some((repository) => repository.id === pendingCreate.repositoryId)
    ) {
      setError('This project is no longer available. Choose another project.')
      setPendingCreate(null)
      setBusy(false)
      return
    }
    const repository = workspace.repositories.find((repo) => repo.id === pendingCreate.repositoryId)
    const template = repository?.templates?.find((item) => item.id === pendingCreate.templateId)
    const created = createTask({
      title: template?.name ?? 'New thread',
      objective: '',
      agentId: '',
      ...resolveTaskDefaults(store.snapshot?.defaults, repository),
      repositoryId: pendingCreate.repositoryId,
    })
    // A template prefills the draft and settings; nothing is sent until the user sends it.
    const task = template
      ? {
          ...created,
          ...templateTaskFields(template, store.snapshot?.linkedCheckoutTemplatesSupported),
        }
      : created
    setWorkspace((w) => ({
      ...w,
      tasks: [task, ...w.tasks],
    }))
    setSelectedId(task.id)
    setDeselected(false)
    setChoosingProject(false)
    setListOpen(false)
    if (compact) setSidebar(false)
    setPendingCreate(null)
    setBusy(false)
    host.navigate({
      viewId: 'tasks',
      entityId: task.id,
    })
  }, [
    activeRuntimeId,
    host,
    pendingCreate,
    setWorkspace,
    workspace.repositories,
    store.snapshot?.defaults,
    store.snapshot?.linkedCheckoutTemplatesSupported,
  ])
  const selectAttempt = useRef(0)
  const selectTask = async (entry: TaskEntry, messageId?: string) => {
    if (
      busy ||
      (!storedTask &&
        startupDraft?.task.id === entry.task.id &&
        startupDraft.runtimeId === entry.source.runtimeId)
    )
      return
    const isUnpersistedLocalDraft =
      entry.task.status === 'draft' &&
      !entry.source.workspace.tasks.some((item) => item.id === entry.task.id)
    const attempt = ++selectAttempt.current
    setError('')
    if (isUnpersistedLocalDraft) {
      try {
        const runtimeId = entry.source.runtimeId
        const remote = !!runtimeId && runtimeId !== activeRuntimeId
        if (remote) await switchRuntime(runtimeId)
        if (!mounted.current || attempt !== selectAttempt.current) return
        setRestoredStartupDraft({
          runtimeId,
          taskId: entry.task.id,
          repositoryId: entry.task.repositoryId,
        })
        setSelectedId('')
        setDeselected(true)
        setDraftVersion((value) => value + 1)
        host.navigate({ viewId: 'tasks' }, { replace: true })
        setListOpen(false)
        if (compact) setSidebar(false)
      } catch (error) {
        if (attempt === selectAttempt.current)
          setError(error instanceof Error ? error.message : String(error))
      }
      return
    }
    setRestoredStartupDraft(null)
    if (entry.source.online && entry.source.connection)
      prepareRuntimeTask(entry.source.connection, entry.task.id)
    try {
      const runtimeId = entry.source.runtimeId
      const remote = !!runtimeId && runtimeId !== activeRuntimeId
      if (remote && runtimeId) pendingRemoteTargetRef.current = { runtimeId, taskId: entry.task.id }
      const openRemoteThread = remote ? host.openThread : undefined
      if (openRemoteThread) {
        const opened = await openRemoteThread({
          runtimeId,
          threadId: entry.task.id,
          title: entry.task.title,
          messageId,
        })
        if (opened === false) {
          if (pendingRemoteTargetRef.current?.taskId === entry.task.id)
            pendingRemoteTargetRef.current = null
          return
        }
      } else if (remote) {
        await switchRuntime(runtimeId)
      }
      if (!mounted.current || attempt !== selectAttempt.current) return
      selectionRuntimeRef.current = runtimeId ?? activeRuntimeId
      pendingRemoteTargetRef.current = null
      setSelectedId(entry.task.id)
      setDeselected(false)
      if (!openRemoteThread)
        host.navigate({
          viewId: 'tasks',
          entityId: entry.task.id,
          messageId,
        })
      setListOpen(false)
      if (compact) setSidebar(false)
    } catch (error) {
      pendingRemoteTargetRef.current = null
      if (attempt === selectAttempt.current)
        setError(error instanceof Error ? error.message : String(error))
    }
  }
  useEffect(() => {
    if (entityId) {
      setSelectedId(entityId)
      setDeselected(false)
    }
  }, [entityId])
  const deselectTask = () => {
    setDraftVersion((version) => version + 1)
    setSidebar(!compact)
    setDeselected(true)
    setSelectedId('')
    host.navigate({
      viewId: 'tasks',
    })
  }
  const [draftVersion, setDraftVersion] = useApplicationState(0)
  const [newDirectorOpen, setNewDirectorOpen] = useState(false)
  const newThread = useCommittedCallback(() => {
    if (busy) return
    if (needsComputer) {
      pairComputer()
      return
    }
    setDeselected(true)
    setSelectedId('')
    setSplitId('')
    setListOpen(false)
    setChoosingProject(false)
    setError('')
    setSidebar(!compact)
    setDraftVersion((version) => version + 1)
    host.navigate({ viewId: 'tasks' })
  })
  useEffect(() => {
    const disposers = [
      registerCommand({
        ...threadCommands.newThread,
        title: uiText(threadCommands.newThread.title),
        run: newThread,
      }),
      ...(snapshot?.captainsSupported
        ? [
            registerCommand({
              id: 'tasks.new-captain',
              title: uiText('New Director'),
              aliases: ['captain'],
              run: () => setNewDirectorOpen(true),
            }),
          ]
        : []),
    ]
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, [registerCommand, newThread, snapshot?.captainsSupported, uiText])
  useEffect(() => {
    const disposers = [
      registerCommand({
        ...threadCommands.goToThread,
        title: uiText(threadCommands.goToThread.title),
        run: () => setSearching('tasks'),
      }),
      registerCommand({
        ...threadCommands.searchConversations,
        title: uiText(threadCommands.searchConversations.title),
        run: () => setSearching('messages'),
      }),
    ]
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, [registerCommand, uiText])
  useEffect(
    () =>
      registerCommand({
        id: 'tasks.terminal',
        title: 'Toggle terminal',
        category: uiText('Layout'),
        aliases: ['shell', 'console', 'command line'],
        run: toggleTerminal,
      }),
    [registerCommand, toggleTerminal, uiText],
  )
  const toolsShortcut = shortcutBinding('toggleTools', preferences.shortcutOverrides)
    ? applicationShortcutLabel('toggleTools', preferences.shortcutOverrides)
    : undefined
  useEffect(
    () =>
      registerCommand({
        id: 'tasks.toggle-tools',
        title: uiText(applicationShortcuts.toggleTools.label),
        category: uiText('Layout'),
        shortcut: toolsShortcut,
        aliases: ['tools', 'right pane', 'right sidebar', 'panel'],
        run: toggleTools,
      }),
    [registerCommand, toggleTools, uiText, toolsShortcut],
  )
  const mruHistoryRef = useRef<string[]>([])
  const splitContextRef = useRef({
    tasks: workspace.tasks,
    taskId: task?.id,
    splitId,
    splitOpen: false,
    activeRuntimeId,
    threadKey,
  })
  splitContextRef.current = {
    tasks: workspace.tasks,
    taskId: task?.id,
    splitId,
    splitOpen: compact ? !!splitId : !!splitTask,
    activeRuntimeId,
    threadKey,
  }
  const toggleSplitPane = useCallback(() => {
    const current = splitContextRef.current
    if (current.splitOpen) {
      shortcuts.current.closeSplit()
      return
    }
    const eligible = current.tasks.filter((entry) => canOpenBeside(entry, current.taskId))
    const activeTask = current.tasks.find((entry) => entry.id === current.taskId)
    const parentId =
      activeTask?.delegation?.parentTaskId ??
      activeTask?.sideThread?.parentTaskId ??
      activeTask?.groupedParent?.threadId
    const relatedParent = parentId ? eligible.find((entry) => entry.id === parentId) : undefined
    const relatedChild = eligible.find(
      (entry) =>
        entry.delegation?.parentTaskId === current.taskId ||
        entry.sideThread?.parentTaskId === current.taskId ||
        entry.groupedParent?.threadId === current.taskId,
    )
    const byKey = new Map(
      eligible.map(
        (entry) => [taskCollectionKey(current.activeRuntimeId, entry.id), entry] as const,
      ),
    )
    const mruCandidate = mruHistoryRef.current
      .map((key) => byKey.get(key))
      .find((entry): entry is Task => Boolean(entry))
    const candidate = relatedParent ?? relatedChild ?? mruCandidate ?? eligible[0]
    if (!candidate) return
    setSplitId(candidate.id)
    setSplitRuntimeId(null)
  }, [setSplitId, setSplitRuntimeId])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key === '\\'
      ) {
        event.preventDefault()
        toggleSplitPane()
      }
    }
    const onOpenRace = () => {
      setRaceSeed({})
      setRaceOpen(true)
    }
    const onOpenSpawnSubagent = () => {
      if (!splitContextRef.current.taskId) return
      setSpawnSubagentTick((tick) => tick + 1)
      setSurface('agents')
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('dovo:open-model-race', onOpenRace)
    window.addEventListener('dovo:open-spawn-subagent', onOpenSpawnSubagent)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('dovo:open-model-race', onOpenRace)
      window.removeEventListener('dovo:open-spawn-subagent', onOpenSpawnSubagent)
    }
  }, [toggleSplitPane, threadKey])
  useEffect(() => {
    const disposers = [
      registerCommand({
        id: 'tasks.split-toggle',
        title: uiText('Toggle split pane (side-by-side)'),
        category: uiText('Layout'),
        shortcut: '⌘\\',
        aliases: ['split', 'side by side', 'pane', 'mission control'],
        run: toggleSplitPane,
      }),
      registerCommand({
        id: 'tasks.split-swap',
        title: uiText('Swap split panes'),
        category: uiText('Layout'),
        aliases: ['split', 'swap', 'pane'],
        run: () => {
          const { splitId: currentSplit, taskId: previousPrimary } = splitContextRef.current
          if (!currentSplit || !previousPrimary) return
          setSelectedId(currentSplit)
          setSplitId(previousPrimary)
        },
      }),
      registerCommand({
        id: 'tasks.next-waiting',
        title: uiText('Jump to next waiting request'),
        category: uiText('Inbox'),
        shortcut: applicationShortcutLabel('nextWaiting', readAppPreferences().shortcutOverrides),
        aliases: ['next approval', 'waiting', 'triage', 'needs you', 'permission'],
        run: () => shortcuts.current.nextWaiting(),
      }),
      registerCommand({
        id: 'tasks.spawn-subagent',
        title: uiText('Spawn subagent…'),
        category: uiText('Agents'),
        shortcut: applicationShortcutLabel('spawnSubagent', readAppPreferences().shortcutOverrides),
        aliases: ['subagent', 'delegate', 'worker', 'parallel', 'spawn'],
        run: () => {
          if (!splitContextRef.current.taskId) return
          setSpawnSubagentTick((tick) => tick + 1)
          setSurface('agents')
        },
      }),
      registerCommand({
        id: 'tasks.race',
        title: uiText('Race multiple models in parallel worktrees'),
        category: uiText('Models'),
        aliases: ['race', 'best of n', 'compare models', 'parallel', 'worktree'],
        run: () => setRaceOpen(true),
      }),
      registerCommand({
        id: 'tasks.frontierLabs',
        title: uiText('Checkout tools (Worktree check, Git bisect, Model scorecard)'),
        category: uiText('Tools'),
        aliases: ['labs', 'experiment', 'bisect', 'worktree check', 'scorecard'],
        run: () => {
          setLabsTab('experiment')
          setLabsOpen(true)
        },
      }),
    ]
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, [registerCommand, toggleSplitPane, setSelectedId, setSplitId, uiText])
  useEffect(() => {
    const onCheckoutTools = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: 'experiment' | 'bisect' | 'scorecard' }>).detail
      if (detail?.tab) setLabsTab(detail.tab)
      setLabsOpen(true)
    }
    const onOpenSplit = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string; runtimeId?: string | null }>).detail
      if (detail?.taskId) {
        setSplitId(detail.taskId)
        setSplitRuntimeId(detail.runtimeId ?? activeRuntimeId)
      }
    }
    window.addEventListener('dovo:open-checkout-tools', onCheckoutTools)
    window.addEventListener('dovo:open-split-thread', onOpenSplit)
    return () => {
      window.removeEventListener('dovo:open-checkout-tools', onCheckoutTools)
      window.removeEventListener('dovo:open-split-thread', onOpenSplit)
    }
  }, [setLabsOpen, setLabsTab, setSplitId, activeRuntimeId])
  // Sidebar order, reported by the visible task list, for switching tasks from the keyboard.
  const order = useRef<TaskEntry[]>([])
  const reportOrder = useCallback((entries: TaskEntry[]) => {
    order.current = entries
  }, [])
  const shortcuts = useRef({
    toggleTerminal,
    toggleTools,
    newThread,
    selectTask: (_entry: TaskEntry) => {},
    selectSurface,
    surface,
    task,
    selectedKey: '',
    stop: () => {},
    toggleRead: () => {},
    openSpawnSubagent: () => {},
    nextWaiting: () => {},
    split: false,
    closeSplit: () => {},
  })
  const { request } = store
  const [stopError, setStopError] = useScopedError(
    task && (task.activeRunId || task.status === 'running')
      ? JSON.stringify([threadKey, task.activeRunId])
      : undefined,
  )
  const [transcriptNotice, setTranscriptNotice] = useApplicationState('')
  const openThread = useCommittedCallback((id: string, beside: string = '') => {
    setSelectedId(id)
    setDeselected(false)
    setSplitId(compact ? '' : beside)
    host.navigate({ viewId: 'tasks', entityId: id })
  })
  useEffect(() => {
    const onOpenThreadSurface = (event: Event) => {
      const detail = (
        event as CustomEvent<{ taskId?: string; surface?: Parameters<typeof selectSurface>[0] }>
      ).detail
      if (!detail?.taskId) return
      const targetKey = taskCollectionKey(activeRuntimeId, detail.taskId)
      if (detail.surface) {
        showThreadSurface(targetKey, detail.surface)
      }
      openThread(detail.taskId)
      if (detail.surface) selectSurface(detail.surface, true)
    }
    const onNextWaiting = () => {
      shortcuts.current.nextWaiting()
    }
    window.addEventListener('dovo:open-thread-surface', onOpenThreadSurface)
    window.addEventListener('dovo:next-waiting', onNextWaiting)
    return () => {
      window.removeEventListener('dovo:open-thread-surface', onOpenThreadSurface)
      window.removeEventListener('dovo:next-waiting', onNextWaiting)
    }
  }, [activeRuntimeId, openThread, selectSurface])
  // Side chats open beside their parent where there is room, and as a normal thread otherwise.
  // The current tool, such as a PR preview, stays open next to both threads.
  const openSideThread = useCommittedCallback((key: string, childId?: string) => {
    if (!childId) {
      showThreadSurface(key, 'side-chats')
      if (key === threadKey) selectSurface('side-chats', true)
      return
    }
    // Creating a side chat can finish after the user has switched threads or runtimes.
    if (key !== threadKey) return
    if (compact) openThread(childId)
    else setSplitId(childId)
  })
  const [handoffNotice, setHandoffNotice] = useState<{ threadKey: string; text: string } | null>(
    null,
  )
  useEffect(() => {
    if (!handoffNotice) return
    const timer = setTimeout(() => setHandoffNotice(null), 8000)
    return () => clearTimeout(timer)
  }, [handoffNotice])
  const deliverHandoff = useCommittedCallback((handoff: SideThreadHandoff, title: string) => {
    const key = taskCollectionKey(activeRuntimeId, handoff.id)
    // A repeated receipt, or text the saved draft already holds, is not added again.
    const repeat =
      handoffApplied(key, handoff.receiptId) ||
      !!workspace.tasks.find((item) => item.id === handoff.id)?.draft?.includes(handoff.text)
    setHandoffNotice({
      threadKey: key,
      text: repeat
        ? `Results from “${title}” were already brought back to this draft.`
        : `Added results from “${title}” to this draft. Review them before sending.`,
    })
    if (handoffApplied(key, handoff.receiptId)) return
    setHandoffs((current) => [
      ...current.filter((item) => item.threadKey !== key || item.id !== handoff.receiptId),
      { threadKey: key, id: handoff.receiptId, text: handoff.text, once: true },
    ])
  })
  const sideAttention = useSideThreadAttention()
  /** Each explicit attention route. A repeated route to the same request is a new navigation. */
  const attentionSerial = useRef(0)
  const [attentionRoute, setAttentionRoute] = useState<{
    serial: number
    target: SideThreadRequest
    runtimeId: typeof activeRuntimeId
    runtimeIdentity: typeof runtimeIdentity
    originId: string | undefined
    compact: boolean
  }>()
  const primaryAttention =
    threadRequest && threadRequest.id === task?.id && entityId === task?.id
      ? threadRequest
      : undefined
  const primaryPane = useRef<HTMLDivElement>(null)
  const splitPane = useRef<HTMLDivElement>(null)
  const focusedRequest = useRef<SideThreadRequest>(undefined)
  useEffect(() => {
    focusedRequest.current = undefined
    if (primaryAttention) selectSurface('chat')
  }, [primaryAttention, navigationKey, selectSurface])
  const attentionTarget =
    attentionRoute?.runtimeId === activeRuntimeId &&
    attentionRoute?.runtimeIdentity === runtimeIdentity &&
    attentionRoute?.compact === compact &&
    (compact
      ? task?.id === attentionRoute?.target.id && surface === 'chat'
      : task?.id === attentionRoute?.originId && splitTask?.id === attentionRoute?.target.id)
      ? attentionRoute?.target
      : undefined
  useEffect(() => {
    const target = attentionTarget ?? primaryAttention
    if (!target || focusedRequest.current === target) return
    const pane = attentionTarget && !compact ? splitPane : primaryPane
    const selector = `[data-request-kind="${target.kind}"][data-request-id="${CSS.escape(target.requestId)}"]`
    const requestHeading = pane.current?.querySelector<HTMLElement>(selector)
    if (!requestHeading?.getClientRects().length) return
    focusedRequest.current = target
    requestHeading.scrollIntoView({ block: 'nearest' })
    requestHeading.focus({ preventScroll: true })
  })
  const attendSideThread = useCommittedCallback((target: RoutedSideThreadRequest) => {
    if (target.owner) {
      const { owner, ...threadRequest } = target
      const child = runtimes
        .find(
          (peer) =>
            peer.profile.id === owner.runtimeId &&
            peer.snapshot?.runtimeId === owner.runtimeIdentity,
        )
        ?.snapshot?.workspace.tasks.find((item) => item.id === target.id)
      if (child)
        void host.openThread?.({ ...owner, threadId: child.id, title: child.title, threadRequest })
      return
    }
    if (compact) {
      openThread(target.id)
      showThreadSurface(taskCollectionKey(activeRuntimeId, target.id), 'chat')
    } else setSplitId(target.id)
    setAttentionRoute({
      serial: ++attentionSerial.current,
      target,
      runtimeId: activeRuntimeId,
      runtimeIdentity,
      originId: task?.id,
      compact,
    })
  })
  const sideThreadDiscarded = useCommittedCallback((childId: string) => {
    const parentId = sideThreadOf(
      workspace.tasks.find((item) => item.id === childId) ?? { id: '' },
    )?.parentTaskId
    if (parentId && sideChatBeside(besideScope(parentId), runtimeIdentity) === childId)
      forgetSideChatBeside(besideScope(parentId))
    if (splitId === childId) setSplitId('')
    if (task?.id === childId && parentId) openThread(parentId)
  })
  const returnToParent = useCommittedCallback((parentId: string, childId: string) => {
    showThreadSurface(taskCollectionKey(activeRuntimeId, parentId), 'chat')
    openThread(parentId, childId)
  })
  const [searching, setSearching] = useApplicationState<TaskSearchMode | null>(null)
  // After opening a search result, scroll its message into view once the thread renders.
  const [revealMessage, setRevealMessage] = useApplicationState('')
  useEffect(() => {
    const reveal = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail: unknown = event.detail
      if (
        !detail ||
        typeof detail !== 'object' ||
        !('scope' in detail) ||
        !('taskId' in detail) ||
        !('messageId' in detail)
      )
        return
      if (
        detail.scope !== botScope(snapshot?.runtimeId ?? activeRuntimeId, store.connection) ||
        detail.taskId !== task?.id ||
        typeof detail.messageId !== 'string'
      )
        return
      setRevealMessage(detail.messageId)
    }
    window.addEventListener('dovo:bot-memory-source', reveal)
    return () => window.removeEventListener('dovo:bot-memory-source', reveal)
  }, [task?.id, snapshot?.runtimeId, activeRuntimeId, store.connection, setRevealMessage])
  // A link to one message, such as a routine source, opens the chat and scrolls to it once.
  const messageRoute = useRef('')
  useEffect(() => {
    if (!entityId || !messageId || task?.id !== entityId) return
    const route = JSON.stringify([entityId, messageId, navigationKey])
    if (messageRoute.current === route) return
    messageRoute.current = route
    selectSurface('chat')
    setRevealMessage(`message-${entityId}-${messageId}`)
  }, [entityId, messageId, navigationKey, task?.id])
  // A link to one tool, such as Review on Home, opens it once per navigation.
  const surfaceRoute = useRef('')
  useEffect(() => {
    if (!entityId || !threadSurface || task?.id !== entityId) return
    const route = JSON.stringify([activeRuntimeId, entityId, threadSurface, navigationKey])
    if (surfaceRoute.current === route) return
    surfaceRoute.current = route
    selectSurface(threadSurface, true)
  }, [activeRuntimeId, entityId, threadSurface, navigationKey, task?.id])
  const revealHandled = useCallback(() => setRevealMessage(''), [setRevealMessage])
  const allEntries = useMemo(() => collectTasks(sources), [sources])
  useEffect(() => {
    if (!transcriptNotice) return
    const timer = setTimeout(() => setTranscriptNotice(''), 1800)
    return () => clearTimeout(timer)
  }, [transcriptNotice])
  shortcuts.current = {
    toggleTerminal,
    toggleTools,
    newThread,
    selectTask: (entry) => void selectTask(entry),
    selectSurface,
    surface,
    task,
    selectedKey: task ? taskCollectionKey(activeRuntimeId, task.id) : '',
    split: !!splitTask,
    closeSplit: () => closeSplit(),
    openSpawnSubagent: () => {
      if (!splitContextRef.current.taskId) return
      setSpawnSubagentTick((tick) => tick + 1)
      setSurface('agents')
    },
    nextWaiting: () => {
      const waitingEntries = allEntries.filter((entry) => {
        const src = entry.source
        const snap = src.snapshot
        if (!snap || !src.online) return false
        const tasks = src.workspace?.tasks ?? []
        return (
          (snap.approvals ?? []).some((item) => taskInputVisible(tasks, entry.task.id, item)) ||
          (snap.questions ?? []).some(
            (item) => item.routing !== 'parent' && taskInputVisible(tasks, entry.task.id, item),
          ) ||
          (snap.secureInputs ?? []).some((item) => taskInputVisible(tasks, entry.task.id, item))
        )
      })
      if (!waitingEntries.length) {
        setTranscriptNotice('No pending requests')
        return
      }
      const currentKey = task ? taskCollectionKey(activeRuntimeId, task.id) : ''
      const currentIdx = waitingEntries.findIndex((entry) => entry.key === currentKey)
      const target =
        waitingEntries.length === 1
          ? waitingEntries[0]!
          : waitingEntries[(currentIdx + 1) % waitingEntries.length]!
      const isEditableActive = () => {
        const el = document.activeElement
        return Boolean(
          el instanceof HTMLElement &&
          el.closest(
            'input, textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
          ),
        )
      }
      const wasTyping = isEditableActive()
      if (target.key !== currentKey) {
        void selectTask(target)
      }
      selectSurface('chat')
      const focusWaitingCard = (attempt = 0) => {
        if (wasTyping || isEditableActive()) return
        const card = primaryPane.current?.querySelector<HTMLElement>(
          '[data-approval-id], [data-request-kind]',
        )
        if (card) {
          card.scrollIntoView({ block: 'nearest' })
          card.focus({ preventScroll: true })
          return
        }
        if (attempt < 8) requestAnimationFrame(() => focusWaitingCard(attempt + 1))
      }
      requestAnimationFrame(() => focusWaitingCard(0))
    },
    stop: () => {
      if (task?.replica || task?.status !== 'running' || !connected) return
      setStopError('')
      void request(
        '/api/tasks/cancel',
        { id: task.id, runId: task.activeRunId },
        responses.ok,
      ).catch((error: unknown) =>
        setStopError(error instanceof Error ? error.message : String(error)),
      )
    },
    toggleRead: () => {
      if (!task || task.archived || task.replica || !connected) return
      const turn = latestCompletedTaskTurn(task)
      if (!turn) return
      const unread = hasUnviewedTaskCompletion(task)
      void request(
        '/api/tasks/viewed',
        {
          id: task.id,
          turnId: turn.id,
          viewed: unread,
          expectedRevision: task.viewedRevision ?? 0,
        },
        responses.ok,
      )
        .then(() => {
          setTranscriptNotice(unread ? 'Marked as read' : 'Marked as unread')
        })
        .catch((error: unknown) => {
          setTranscriptNotice(
            `Could not update read status: ${error instanceof Error ? error.message : String(error)}`,
          )
        })
    },
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return
      if (
        e.target instanceof Element &&
        e.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
      )
        return
      const current = shortcuts.current
      const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
      const match = (id: Parameters<typeof matchesApplicationShortcut>[1]) =>
        matchesApplicationShortcut(e, id, readAppPreferences().shortcutOverrides, mac)
      const run = (action: () => void) => {
        e.preventDefault()
        action()
      }
      if (match('toggleTools') && current.task) return run(current.toggleTools)
      // A terminal or an editor uses the other keys itself.
      if (
        e.target instanceof Element &&
        e.target.closest('.xterm, [data-terminal], .cm-editor, .monaco-editor')
      )
        return
      if (match('terminal')) return run(current.toggleTerminal)
      // ⌘P jumps to a task; ⌘⇧F searches every conversation.
      if (match('goToThread')) return run(() => setSearching('tasks'))
      if (match('searchAll')) return run(() => setSearching('messages'))
      if (match('searchThread') && current.task)
        return run(() => {
          const focusedThread =
            e.target instanceof Element
              ? e.target.closest<HTMLElement>('[data-task-conversation]')?.dataset.taskConversation
              : undefined
          const id = focusedThread ?? current.task!.id
          if (id === current.task!.id) current.selectSurface('chat')
          window.dispatchEvent(new CustomEvent('dovo:search-thread', { detail: id }))
        })
      // ⌘\ (Ctrl+\ elsewhere) closes the side-by-side task.
      if (match('closeSplit') && current.split) return run(() => current.closeSplit())
      // ⌘; (Ctrl+; elsewhere) asks a side question about the open task.
      if (match('sideQuestion') && current.task)
        return run(() => {
          const focusedThread =
            e.target instanceof Element
              ? e.target.closest<HTMLElement>('[data-task-conversation]')?.dataset.taskConversation
              : undefined
          const event = new CustomEvent('dovo:ask-side-question', {
            detail: focusedThread ?? current.task!.id,
            cancelable: true,
          })
          if (window.dispatchEvent(event)) current.selectSurface('side-chats', true)
        })
      if (match('newThread')) return run(() => current.newThread())
      // Ctrl+O cycles how much of each turn shows: folded steps, every step, replies only.
      if (match('toolActivity'))
        return run(() => {
          const next = (
            { collapsed: 'expanded', expanded: 'hidden', hidden: 'collapsed' } as const
          )[readAppPreferences().toolActivity]
          updateAppPreferences({ toolActivity: next })
          setTranscriptNotice(
            next === 'expanded'
              ? 'Showing every step'
              : next === 'hidden'
                ? 'Showing replies only'
                : 'Showing folded steps',
          )
        })
      if (match('changes'))
        return run(() =>
          current.selectSurface(current.surface === 'changes' ? 'chat' : 'changes', true),
        )
      if (match('spawnSubagent') && current.task) return run(current.openSpawnSubagent)
      if (match('nextWaiting')) return run(current.nextWaiting)
      if (match('toggleRead') && current.task) return run(current.toggleRead)
      if (match('focusComposer'))
        return run(() => {
          current.selectSurface('chat')
          window.dispatchEvent(
            new CustomEvent('dovo:focus-composer', { detail: current.task?.id ?? '' }),
          )
        })
      if (match('stopActiveRun') && current.task?.status === 'running') return run(current.stop)
      if (match('copyLastReply') && current.task)
        return run(() => {
          const lastReply = [...(current.task?.messages ?? [])]
            .reverse()
            .find((message) => message.role === 'assistant' && message.text.trim())
          if (!lastReply) return
          void copyTextToClipboard(lastReply.text)
            .then(() => setTranscriptNotice('Copied last reply'))
            .catch(() => {})
        })
      if (match('toggleDictation'))
        return run(() => {
          window.dispatchEvent(
            new CustomEvent('dovo:toggle-dictation', { detail: current.task?.id ?? '' }),
          )
        })
      if (match('toggleReadAloud'))
        return run(() => {
          window.dispatchEvent(
            new CustomEvent('dovo:toggle-read-aloud', { detail: current.task?.id ?? '' }),
          )
        })
      // Ctrl+Tab opens the interactive MRU thread switcher; ⌘⇧]/⌘⇧[ and Alt+Up/Down move linearly.
      const isCtrlTab = e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab'
      if (isCtrlTab) {
        const entries = order.current
        if (!entries.length) return
        e.preventDefault()
        const delta = e.shiftKey ? -1 : 1
        setMruOpen((wasOpen) => {
          if (!wasOpen) {
            const byKey = new Map(entries.map((entry) => [entry.key, entry]))
            const orderedKeys = [
              ...mruHistoryRef.current.filter((key) => byKey.has(key)),
              ...entries
                .map((entry) => entry.key)
                .filter((key) => !mruHistoryRef.current.includes(key)),
            ].slice(0, 16)
            const nextIdx = stepMruIndex(0, orderedKeys.length, delta)
            setMruSelectedId(orderedKeys[nextIdx] ?? orderedKeys[0] ?? '')
            return true
          }
          return true
        })
        return
      }
      const step =
        mod && e.shiftKey && !e.altKey && (e.code === 'BracketRight' || e.code === 'BracketLeft')
          ? e.code === 'BracketRight'
            ? 1
            : -1
          : e.altKey &&
              !e.metaKey &&
              !e.ctrlKey &&
              !e.shiftKey &&
              (e.key === 'ArrowDown' || e.key === 'ArrowUp')
            ? e.key === 'ArrowDown'
              ? 1
              : -1
            : 0
      if (step) {
        const entries = order.current
        if (!entries.length) return
        const index = entries.findIndex((entry) => entry.key === current.selectedKey)
        const next = entries[(index + step + entries.length) % entries.length]
        if (next && next.key !== current.selectedKey) run(() => current.selectTask(next))
        else e.preventDefault()
        return
      }
      // Esc stops a running agent, but never inside the terminal or a tool pane that uses Esc.
      if (
        e.key === 'Escape' &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        current.task?.status === 'running' &&
        (e.target === document.body ||
          (e.target instanceof Node && !!panes.current.chat?.contains(e.target)))
      )
        return run(current.stop)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  const temporaryEntry = useMemo(() => {
    if (storedTask || !startupDraft) return undefined
    const source = sources.find((source) => source.runtimeId === startupDraft.runtimeId)
    if (!source) return undefined
    return collectTasks([
      {
        ...source,
        workspace: { ...source.workspace, tasks: [startupDraft.task] },
      },
    ])[0]
  }, [storedTask, startupDraft, sources])
  const switcherLocalDrafts = useMemo(() => {
    const recovered = collectLocalStartupDraftEntries(sources, allEntries)
    const includeTemp =
      temporaryEntry &&
      (temporaryEntry.task.draft.trim() || (temporaryEntry.task.draftAttachments?.length ?? 0) > 0)
    return includeTemp
      ? [temporaryEntry, ...recovered.filter((entry) => entry.key !== temporaryEntry.key)]
      : recovered
  }, [sources, allEntries, temporaryEntry, searching])
  const selectedKey = task
    ? taskCollectionKey(activeRuntimeId, task.id)
    : (temporaryEntry?.key ?? '')
  useEffect(() => {
    mruHistoryRef.current = mruHistory
  }, [mruHistory])
  useEffect(() => {
    if (!selectedKey) return
    setMruHistory((prev) => pushMruThread(prev, selectedKey, 16))
  }, [selectedKey])
  const mruItems = useMemo(() => {
    const byKey = new Map(order.current.map((entry) => [entry.key, entry]))
    const orderedKeys = [
      ...mruHistory.filter((key) => byKey.has(key)),
      ...order.current.map((entry) => entry.key).filter((key) => !mruHistory.includes(key)),
    ].slice(0, 16)
    return orderedKeys.map((key) => {
      const entry = byKey.get(key)!
      return {
        id: entry.key,
        title: entry.task.title || entry.task.id,
        status: entry.task.status,
      }
    })
  }, [mruHistory, mruOpen])
  const [checkpointReview, setCheckpointReview] = useState<CheckpointReviewAction | null>(null)
  const [conversationActions, setConversationActions] = useState<ConversationActions | null>(null)
  const [splitActions, setSplitActions] = useState<ConversationActions | null>(null)
  const renderThread = (
    currentTask: Task,
    workspaceControls?: WorkspaceControls,
    temporary = false,
    onSelectRemote?: SelectRemoteProject,
    onStartBackground?: (task: Task) => void,
    launch?: StartupLaunch,
  ) => {
    const task = storedTask?.id === currentTask.id ? storedTask : currentTask
    if (task.replica)
      return (
        <Suspense fallback={<PaneSkeleton label="Loading shared thread" />}>
          <ReplicatedThread key={`${activeRuntimeId}:${task.id}`} task={task} />
        </Suspense>
      )
    const native =
      nativeThread?.parentKey === taskCollectionKey(activeRuntimeId, task.id)
        ? nativeThread
        : undefined
    const nativeAgent =
      native &&
      (workspace.tasks
        .find((item) => item.id === native.taskId)
        ?.subagents?.find(
          (agent) =>
            agent.id === native.agent.id &&
            agent.provider === native.agent.provider &&
            agent.sessionId === native.agent.sessionId,
        ) ??
        native.agent)
    const projectPanelOpen = !task.bot && preferences.projectPanelOpen
    const pendingInsert =
      (composerInsert?.threadKey === threadKey ? composerInsert : null) ??
      handoffs.find((item) => item.threadKey === threadKey) ??
      null
    const setProjectPanelOpen = (open: boolean) => {
      if (open && (compact || (fileViewer && viewerExpanded))) {
        setViewerExpanded(false)
        selectSurface('chat')
      }
      updateAppPreferences({ projectPanelOpen: open })
    }
    const inConversation = (action: (() => void) | undefined) =>
      action &&
      (() => {
        if (compact || (fileViewer && viewerExpanded)) {
          setViewerExpanded(false)
          selectSurface('chat')
        }
        action()
      })
    const workspaceActions: ThreadWorkspaceActions = {
      ...conversationActions,
      onOpenMediaFilmstrip: inConversation(conversationActions?.onOpenMediaFilmstrip),
      onOpenWorktreeCompare: inConversation(conversationActions?.onOpenWorktreeCompare),
      checkpointReview,
      splitGridMode: !!splitTask,
      onToggleSplitGrid:
        !compact && (splitTask || localTasks.some((entry) => canOpenBeside(entry, task.id)))
          ? toggleSplitPane
          : undefined,
    }
    const toolsControl = !compact && !temporary && (
      <TaskTools
        picker
        task={task}
        surface={surface}
        onSelect={(next) => selectSurface(next === surface ? 'chat' : next)}
        hasDiff={hasDiff}
        toolsExpanded={toolsExpanded}
        openTabs={rightTabs}
        toolsShortcut={toolsShortcut}
        onTools={toggleTools}
        bottomTerminalOpen={bottomTerminalOpen}
        terminalDockedRight={terminalDockedRight}
        onBottomTerminal={toggleBottomTerminal}
        artifactsEnabled={!!snapshot?.artifactsEnabled}
        briefsSupported={!!snapshot?.briefsSupported}
        sessionDesktopsSupported={!!snapshot?.sessionDesktopsSupported}
        workspaceActions={workspaceActions}
      />
    )
    const paneHeader = !compact && !(fileViewer && viewerExpanded)
    const header = native ? null : temporary ? (
      <HeaderContent>
        <header
          className={cn('studio-task-thread-header', paneHeader && 'studio-pane-header')}
          data-window-edge
          data-window-right-edge={!splitTask || undefined}
        >
          {uiText('New thread')}
          {paneHeader && <span className="studio-pane-shoulder" aria-hidden="true" />}
        </header>
      </HeaderContent>
    ) : (
      <TaskHeader
        palette={task.id === selectedTask?.id}
        parentThread={task.id === entityId ? threadParent : undefined}
        windowRightEdge={!splitTask}
        onPullLink={(url) => openPullPreview(task, url)}
        task={task}
        toolsControl={toolsControl}
        workspaceActions={workspaceActions}
        botWorkControl={
          task.bot && (
            <Suspense fallback={<InlineBarSkeleton label="Loading bot summary" />}>
              <BotWorkSummary
                task={task}
                onLiveView={(kind) => selectSurface(kind, true)}
                onRoutines={() => selectSurface('bot-routines', true)}
                onWorkers={() => selectSurface('agents', true)}
                onSettings={() => selectSurface('bot-settings', true)}
              />
            </Suspense>
          )
        }
        addControl={
          <PaneAddMenu
            label="Open thread workspace launcher"
            addable={addableTools}
            open={rightTabs}
            onAdd={(tab) => selectSurface(tab)}
            onNewThread={() =>
              void startTask(taskCollectionKey(activeRuntimeId, task.repositoryId), true)
            }
          />
        }
        projectPanelOpen={projectPanelOpen}
        onProjectPanel={() => setProjectPanelOpen(!projectPanelOpen)}
        onCreate={() => void startTask(taskCollectionKey(activeRuntimeId, task.repositoryId), true)}
        onDeselect={deselectTask}
        onProjectDeleted={() => setProjectId('scratch')}
        onOpenForkSource={(taskId, messageId) => {
          host.navigate({ viewId: 'tasks', entityId: taskId, messageId })
        }}
        surface={surface}
        onSurface={(next) => {
          if (next === 'terminal') setTerminalFocus('')
          selectSurface(next)
        }}
        compact={compact}
        sidebarVisible={sidebar}
        hasDiff={hasDiff}
      />
    )
    return (
      <BackgroundRefreshProvider
        key={JSON.stringify([
          activeRuntimeId,
          store.connection?.address,
          store.connection?.token,
          store.connection?.runtimeId,
          task.id,
        ])}
      >
        <TaskProjectPanelRoot
          key={taskCollectionKey(activeRuntimeId, task.id)}
          open={
            !temporary &&
            projectPanelOpen &&
            !native &&
            !(fileViewer && viewerExpanded) &&
            (!compact || surface === 'chat')
          }
          onOpenChange={setProjectPanelOpen}
        >
          {native && nativeAgent && (
            <Suspense fallback={<PaneSkeleton label="Loading agent thread" />}>
              <NativeAgentThread
                key={`${native.parentKey}:${native.taskId}:${nativeAgent.provider}:${nativeAgent.sessionId}:${nativeAgent.id}`}
                taskId={native.taskId}
                agent={nativeAgent}
                parentTitle={task.title}
                projectName={
                  workspace.repositories.find((repo) => repo.id === task.repositoryId)?.name
                }
                windowRightEdge={!splitTask}
                onClose={() => setNativeThread(undefined)}
              />
            </Suspense>
          )}
          {!paneHeader && header}
          <div
            className={cn(
              'studio-thread-pane-body relative flex min-h-0 min-w-0 flex-1 overflow-hidden',
              native && 'hidden',
            )}
          >
            <div
              data-project-panel-frame
              data-info-open={projectPanelOpen || undefined}
              ref={(element) => {
                panes.current.chat = element
              }}
              tabIndex={-1}
              className={cn(
                'relative flex min-h-0 min-w-0 flex-1 flex-col',
                paneHeader && 'studio-thread-pane-frame',
                ((fileViewer && viewerExpanded) ||
                  (surface !== 'chat' && compact && !browserDetached)) &&
                  'hidden',
              )}
            >
              {paneHeader && header}
              {!temporary && (
                <ThreadInfoPanel title={task.title}>
                  {projectPanelOpen && (
                    <Suspense fallback={<PaneSkeleton label="Loading thread info" />}>
                      <TaskProjectPanel
                        active={
                          !native &&
                          !listOpen &&
                          !(fileViewer && viewerExpanded) &&
                          (!compact || surface === 'chat')
                        }
                        key={taskCollectionKey(activeRuntimeId, task.id)}
                        task={task}
                        onPullLink={(url) => openPullPreview(task, url)}
                        onTerminal={(terminalId) => {
                          setProjectPanelOpen(false)
                          showTerminal(terminalId)
                        }}
                        onBrowser={(url) => {
                          setProjectPanelOpen(false)
                          setBrowserLink({
                            taskId: task.id,
                            id: randomUUID(),
                            url,
                            remote: true,
                            runtimeId: activeRuntimeId,
                          })
                          selectSurface('browser')
                        }}
                        onSurface={(next) => {
                          setProjectPanelOpen(false)
                          selectSurface(next)
                        }}
                        workspaceActions={workspaceActions}
                        onClose={() => setProjectPanelOpen(false)}
                      />
                    </Suspense>
                  )}
                </ThreadInfoPanel>
              )}
              <p
                role="status"
                aria-live="polite"
                className={cn(
                  'pointer-events-none absolute left-1/2 top-[calc(var(--studio-thread-pane-top,0px)+0.5rem)] z-10 -translate-x-1/2 rounded-md border bg-popover px-2.5 py-1 text-xs shadow-sm transition-opacity motion-reduce:transition-none',
                  transcriptNotice ? 'opacity-100' : 'opacity-0',
                )}
              >
                {transcriptNotice}
              </p>
              <BackgroundRefreshIssue label="Changes" error={changesError} retry={retryChanges} />
              <BackgroundRefreshNotice />
              {stopError && (
                <p role="alert" className="px-5 pt-2 text-xs text-destructive">
                  Could not stop the agent. {stopError}
                </p>
              )}
              {!temporary && sideThreadOf(task) && (
                <SideThreadBar
                  task={task}
                  link={sideThreadOf(task)!}
                  onReturn={(parentId) => returnToParent(parentId, task.id)}
                  onBroughtBack={(handoff) => {
                    deliverHandoff(handoff, task.title)
                    returnToParent(handoff.id, task.id)
                  }}
                  onDiscarded={sideThreadDiscarded}
                />
              )}
              {!temporary && !sideThreadOf(task) && (
                <SideThreadAttentionBanner task={task} onAttend={attendSideThread} />
              )}
              {!temporary && (
                <DelegationRelationBar
                  task={task}
                  onOpenParent={(parentId) => returnToParent(parentId, task.id)}
                  onOpenSibling={(siblingId) => openThread(siblingId)}
                />
              )}
              {handoffNotice?.threadKey === threadKey && (
                <div
                  role="status"
                  className="flex shrink-0 items-center gap-2 border-b px-4 py-1.5 text-xs text-muted-foreground"
                >
                  <span className="min-w-0 flex-1">{handoffNotice.text}</span>
                  <IconButton
                    label={uiText('Dismiss')}
                    className="size-6"
                    onClick={() => setHandoffNotice(null)}
                  >
                    <X className="size-3.5" />
                  </IconButton>
                </div>
              )}
              {!temporary &&
                !task.replica &&
                !task.bot &&
                !task.linkedCheckouts?.length &&
                snapshot?.checkpointReviewSupported &&
                store.connection &&
                task.turns?.some((t) => t.checkpoint?.after) && (
                  <Suspense fallback={<InlineBarSkeleton label="Loading checkpoint review" />}>
                    <CheckpointReview
                      ref={setCheckpointReview}
                      appSupported={snapshot.checkpointAppSupported}
                      teamSupported={snapshot.engineeringTeamSupported}
                      pythonSupported={snapshot.checkpointPythonSupported}
                      diagnosisSupported={snapshot.checkpointDiagnosisSupported}
                      auditSupported={snapshot.checkpointAuditSupported}
                      computers={runtimes}
                      key={threadKey}
                      taskId={task.id}
                      connection={store.connection}
                      artifacts={!!snapshot.artifactsEnabled}
                      onSelect={(id) => setSelectedId(id)}
                    />
                  </Suspense>
                )}
              {task.raceId && (
                <Suspense fallback={<InlineBarSkeleton label="Loading race bar" />}>
                  <ModelRaceBar task={task} onSelectTask={(taskId) => setSelectedId(taskId)} />
                </Suspense>
              )}
              <ResizablePanelGroup
                orientation="vertical"
                className="studio-thread-stack min-h-0 flex-1"
              >
                <ResizablePanel
                  id="thread"
                  defaultSize={bottomTerminalOpen ? '61%' : '100%'}
                  minSize="30%"
                >
                  <div
                    ref={primaryPane}
                    className="studio-work-pane relative h-full min-h-0"
                    data-conversation-boundary
                  >
                    <TaskConversation
                      approvalId={
                        primaryAttention?.kind === 'approval'
                          ? primaryAttention.requestId
                          : compact && attentionTarget?.kind === 'approval'
                            ? attentionTarget.requestId
                            : undefined
                      }
                      questionId={
                        primaryAttention?.kind === 'input'
                          ? primaryAttention.requestId
                          : compact && attentionTarget?.kind === 'input'
                            ? attentionTarget.requestId
                            : undefined
                      }
                      questionNavigation={
                        primaryAttention?.kind === 'input'
                          ? `navigation:${navigationKey ?? ''}`
                          : compact && attentionTarget?.kind === 'input'
                            ? `attention:${attentionRoute?.serial ?? ''}`
                            : undefined
                      }
                      historyLoaded={usingStartupDraft || historyLoaded}
                      historyError={historyError}
                      onRetryHistory={retryHistory}
                      historyRetrying={historyRetrying}
                      historyRetryError={historyRetryError}
                      historyUnauthorized={historyUnauthorized}
                      key={taskCollectionKey(activeRuntimeId, task.id)}
                      task={task}
                      onWorkspaceActions={setConversationActions}
                      quotaCommand
                      temporary={temporary}
                      workspaceControls={workspaceControls}
                      onSelectRemote={onSelectRemote}
                      onStartBackground={onStartBackground}
                      launch={launch}
                      revealMessage={revealMessage}
                      onRevealHandled={revealHandled}
                      visible={!native && !listOpen && (!compact || surface === 'chat')}
                      onReview={() => selectSurface(hasDiff ? 'changes' : 'files')}
                      onCodeReview={(finding) => {
                        setReviewTarget({ threadKey, finding })
                        selectSurface('changes')
                      }}
                      onOpenAgents={() => selectSurface('agents')}
                      onOpenBotSettings={() => selectSurface('bot-settings')}
                      onTerminal={showTerminal}
                      onPullLink={(url) => openPullPreview(task, url)}
                      onArtifact={openArtifact}
                      onBrowser={(url) => {
                        setBrowserLink({
                          taskId: task.id,
                          id: randomUUID(),
                          url,
                          runtimeId: isBrowserLoopbackAddress(url) ? activeRuntimeId : undefined,
                        })
                        selectSurface('browser')
                      }}
                      onAside={
                        sideThreadOf(task)
                          ? undefined
                          : (childId) => openSideThread(threadKey, childId)
                      }
                      composerInsert={pendingInsert}
                      onComposerInsertApplied={() => {
                        if (pendingInsert && 'once' in pendingInsert) {
                          recordHandoff(threadKey, pendingInsert.id)
                          setHandoffs((current) => current.filter((item) => item !== pendingInsert))
                        } else
                          setComposerInsert((current) =>
                            current?.id === composerInsert?.id ? null : current,
                          )
                      }}
                    />
                  </div>
                </ResizablePanel>
                {bottomTerminalOpen && surface !== 'terminal' && (
                  <>
                    <ResizableHandle className="studio-terminal-resize bg-transparent hover:bg-border focus-visible:bg-border data-[separator=active]:bg-border" />
                    <ResizablePanel id="bottom-terminal" defaultSize="39%" minSize="15%">
                      <div
                        ref={setBottomTerminalSlot}
                        tabIndex={-1}
                        className="studio-work-pane h-full min-h-0"
                      />
                    </ResizablePanel>
                  </>
                )}
              </ResizablePanelGroup>
            </div>
            <ResizableSidebar
              preference="toolsSidebarWidth"
              savedWidth={savedWidth}
              onWidthCommit={(width) =>
                setThreadPaneWidths((current) => ({ ...current, [threadKey]: width }))
              }
              side="right"
              label="tools sidebar"
              maxFraction={0.6}
              maxWidth={960}
              minPrimaryWidth={640}
              minPaneWidth={260}
              onAutoCollapse={hidePaneForSpace}
              onAutoRestore={restoreHiddenPanes}
              open={surface !== 'chat' && !browserDetached && !(fileViewer && viewerExpanded)}
              singlePane={compact}
              resizable={
                !compact &&
                !browserDetached &&
                surface !== 'chat' &&
                !(fileViewer && viewerExpanded)
              }
              aria-label="Workspace tools"
              className={
                browserDetached
                  ? 'contents'
                  : cn(
                      'studio-page-surface min-h-0 min-w-0 flex-col',
                      surface === 'chat' ? 'hidden' : 'flex',
                      compact
                        ? 'flex-1'
                        : cn(
                            // The tab panel clips its content, so the resize handle can reach out.
                            'studio-thread-tools-panel overflow-visible',
                            fileViewer && viewerExpanded ? 'flex-1' : 'shrink-0',
                          ),
                    )
              }
            >
              {!compact && surface !== 'chat' && !browserDetached && (
                <RightPaneTabs
                  tabs={rightTabs}
                  active={surface}
                  addable={addableTools.filter((tab) => !rightTabs.includes(tab))}
                  panelId={rightPaneId}
                  detail={
                    surface === 'files' && savedFile
                      ? savedFile.path.split(/[\\/]/).at(-1)
                      : undefined
                  }
                  detailTitle={surface === 'files' ? savedFile?.path : undefined}
                  actions={
                    surface === 'changes' ? (
                      <IconButton
                        label={viewerExpanded ? 'Restore side panel' : 'Expand viewer'}
                        aria-pressed={viewerExpanded}
                        className="size-7"
                        onClick={() => setViewerExpanded((value) => !value)}
                      >
                        {viewerExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                      </IconButton>
                    ) : surface === 'browser' ? (
                      <>
                        <IconButton
                          label="Float preview"
                          className="size-7"
                          onClick={() => setBrowserPlacement('floating')}
                        >
                          <PictureInPicture2 size={14} />
                        </IconButton>
                        <IconButton
                          label="Expand preview"
                          className="size-7"
                          onClick={() => setBrowserPlacement('expanded')}
                        >
                          <Maximize2 size={14} />
                        </IconButton>
                      </>
                    ) : undefined
                  }
                  actionsRef={surface === 'files' ? setFileHeaderActions : undefined}
                  onSelect={(tab) => selectSurface(tab)}
                  onAdd={addRightTab}
                  onDevTools={
                    host.browser
                      ? () => {
                          const id = randomUUID()
                          setBrowserDevToolsRequests((current) => ({
                            ...current,
                            [threadKey]: id,
                          }))
                          selectSurface('browser')
                        }
                      : undefined
                  }
                  onClose={closeRightTab}
                  onReorder={(from, to) =>
                    setThreadPaneTabs((current) => ({
                      ...current,
                      [threadKey]: reorderRightPaneTabs(rightTabs, from, to),
                    }))
                  }
                  onHide={() => selectSurface('chat', true)}
                />
              )}
              <div
                id={rightPaneId}
                role={!compact && surface !== 'chat' && !browserDetached ? 'tabpanel' : undefined}
                aria-labelledby={
                  !compact && surface !== 'chat' && !browserDetached
                    ? `${rightPaneId}-${surface}`
                    : undefined
                }
                className={
                  browserDetached
                    ? 'contents'
                    : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[inherit]'
                }
              >
                {task.bot && (
                  <div
                    hidden={!surface.startsWith('bot-')}
                    className="min-h-0 flex-1 overflow-y-auto"
                    aria-label={`${surface === 'bot-mcp' ? 'MCP servers' : surface === 'bot-skills' ? 'Skills' : surface === 'bot-memory' ? 'Memory' : surface === 'bot-routines' ? 'Routines' : 'Settings'} panel`}
                    ref={(node) => {
                      panes.current['bot-settings'] = node
                      panes.current['bot-mcp'] = node
                      panes.current['bot-skills'] = node
                      panes.current['bot-memory'] = node
                      panes.current['bot-routines'] = node
                    }}
                  >
                    {compact && (
                      <header className="studio-thread-tools-header flex items-center gap-2 border-b border-border-hairline px-3 py-2 text-xs">
                        <h2 className="flex-1 font-medium">
                          {surface === 'bot-mcp'
                            ? 'MCP servers'
                            : surface === 'bot-skills'
                              ? 'Skills'
                              : surface === 'bot-memory'
                                ? 'Memory'
                                : surface === 'bot-routines'
                                  ? 'Routines'
                                  : uiText('Settings')}
                        </h2>
                        <IconButton
                          label="Close Bot panel"
                          onClick={() => selectSurface('chat', true)}
                        >
                          <X size={14} />
                        </IconButton>
                      </header>
                    )}
                    <Suspense fallback={<PaneSkeleton label="Loading bot settings" />}>
                      <BotSettings
                        key={`${botScope(snapshot?.runtimeId ?? activeRuntimeId, store.connection)}:${task.id}`}
                        task={task}
                        onDeleted={() => {
                          if (
                            (!onBotDeleted && !mounted.current) ||
                            deletionSelection.current.id !== task.id ||
                            deletionSelection.current.runtimeId !== activeRuntimeId
                          )
                            return
                          if (onBotDeleted) onBotDeleted(task.id)
                          else deselectTask()
                        }}
                        section={
                          surface === 'bot-mcp'
                            ? 'mcp'
                            : surface === 'bot-skills'
                              ? 'skill'
                              : surface === 'bot-memory'
                                ? 'memory'
                                : surface === 'bot-routines'
                                  ? 'routines'
                                  : 'settings'
                        }
                      />
                    </Suspense>
                  </div>
                )}
                {compact && surface === 'changes' && (
                  <header className="studio-thread-tools-header flex shrink-0 items-center gap-2 border-b border-border-hairline px-3 py-2 text-xs">
                    <FileDiff size={16} className="text-muted-foreground" aria-hidden="true" />
                    <h2 className="min-w-0 flex-1 truncate font-medium">Changes</h2>
                    <IconButton
                      label={viewerExpanded ? 'Restore side panel' : 'Expand viewer'}
                      aria-pressed={viewerExpanded}
                      className="size-7"
                      onClick={() => setViewerExpanded((value) => !value)}
                    >
                      {viewerExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                    </IconButton>
                    <IconButton
                      label="Close viewer"
                      className="size-7"
                      onClick={() => selectSurface('chat', true)}
                    >
                      <X size={14} />
                    </IconButton>
                  </header>
                )}
                {surface === 'linked-pulls' && (
                  <div
                    ref={(element) => {
                      panes.current['linked-pulls'] = element
                    }}
                    tabIndex={-1}
                    className="flex min-h-0 flex-1 flex-col"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading linked pull requests" />}>
                      <TaskLinkedPullPanel
                        key={threadKey}
                        task={task}
                        onPullLink={(url) => openPullPreview(task, url, 'linked-pulls')}
                        onClose={compact ? () => selectSurface('chat', true) : undefined}
                      />
                    </Suspense>
                  </div>
                )}
                {surface === 'pull-preview' && pullPreviews[threadKey] && (
                  <div
                    ref={(element) => {
                      panes.current['pull-preview'] = element
                    }}
                    tabIndex={-1}
                    className="flex min-h-0 flex-1 flex-col"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading pull request" />}>
                      <PullDetail
                        key={JSON.stringify([threadKey, pullPreviews[threadKey]])}
                        repositoryId={pullPreviews[threadKey]!.repositoryId}
                        number={pullPreviews[threadKey]!.number}
                        initialTab={pullPreviews[threadKey]?.tab}
                        initialArtifactNumber={pullPreviews[threadKey]?.artifactNumber}
                        initialFragment={pullPreviews[threadKey]?.fragment}
                        embedded
                        backLabel={
                          pullPreviews[threadKey]?.returnTo === 'linked-pulls' &&
                          taskPullLinks(task).length
                            ? 'Linked PRs'
                            : undefined
                        }
                        onBack={
                          pullPreviews[threadKey]?.returnTo === 'linked-pulls' &&
                          taskPullLinks(task).length
                            ? () => selectSurface('linked-pulls', true)
                            : compact
                              ? () => selectSurface('chat', true)
                              : undefined
                        }
                        onChanged={() => {}}
                        linkedThread={{
                          task,
                          // The draft stays reviewable beside the PR; nothing is sent automatically.
                          onAsk: (text) => {
                            const preview = pullPreviews[threadKey]
                            setComposerInsert({
                              threadKey,
                              id: randomUUID(),
                              text,
                              // A newer ask about the same PR replaces its untouched earlier context.
                              ...(preview
                                ? {
                                    replaceKey: JSON.stringify([
                                      'pull',
                                      preview.repositoryId,
                                      preview.number,
                                    ]),
                                  }
                                : {}),
                            })
                            if (compact) selectSurface('chat', true)
                          },
                          onQuote: (text) => {
                            setComposerInsert({ threadKey, id: randomUUID(), text, once: true })
                            if (compact) selectSurface('chat', true)
                          },
                        }}
                      />
                    </Suspense>
                  </div>
                )}
                {surface === 'side-chats' && (
                  <div
                    className="flex min-h-0 flex-1 flex-col"
                    ref={(element) => {
                      panes.current['side-chats'] = element
                    }}
                    tabIndex={-1}
                  >
                    <SideThreadsPanel
                      key={task.id}
                      task={task}
                      openId={splitTask?.id}
                      onOpen={(childId) => openSideThread(threadKey, childId)}
                      onOpenThread={(childId) => openThread(childId, compact ? '' : task.id)}
                      onAttend={attendSideThread}
                      onDiscarded={sideThreadDiscarded}
                      onBroughtBack={(handoff, child) => {
                        deliverHandoff(handoff, child.title)
                        selectSurface('chat', true)
                      }}
                      readOnlyQuestions={
                        <Suspense fallback={<InlineBarSkeleton label="Loading side question" />}>
                          <SideQuestion
                            key={task.id}
                            task={task}
                            drafts={sideChatDrafts[threadKey] ?? {}}
                            setDrafts={(update) =>
                              setSideChatDrafts((current) => {
                                const previous = current[threadKey] ?? {}
                                const next =
                                  typeof update === 'function' ? update(previous) : update
                                return next === previous
                                  ? current
                                  : { ...current, [threadKey]: next }
                              })
                            }
                            onAddToComposer={(text) => addCodeReference(task.id, text)}
                          />
                        </Suspense>
                      }
                    />
                  </div>
                )}
                {surface === 'artifacts' && (
                  <div
                    ref={(element) => {
                      panes.current.artifacts = element
                    }}
                    tabIndex={-1}
                    className="min-h-0 min-w-0 flex-1 overflow-hidden"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading artifacts" />}>
                      <ThreadArtifacts
                        key={`${threadKey}:${artifactSelection?.threadKey === threadKey ? artifactSelection.openId : ''}`}
                        taskId={task.id}
                        initialId={
                          artifactSelection?.threadKey === threadKey
                            ? artifactSelection.id
                            : undefined
                        }
                        onClose={compact ? () => selectSurface('chat', true) : undefined}
                      />
                    </Suspense>
                  </div>
                )}
                {surface === 'brief' && snapshot?.briefsSupported && (
                  <div
                    ref={(element) => {
                      panes.current.brief = element
                    }}
                    tabIndex={-1}
                    className="min-h-0 min-w-0 flex-1 overflow-hidden"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading brief" />}>
                      <BriefPane
                        key={`${threadKey}:brief`}
                        briefId={task.captain?.briefId ?? task.briefId}
                        repositoryId={task.repositoryId}
                        taskId={task.id}
                        onClose={compact ? () => selectSurface('chat', true) : undefined}
                      />
                    </Suspense>
                  </div>
                )}
                {surface === 'projects' && (
                  <div
                    ref={(element) => {
                      panes.current.projects = element
                    }}
                    tabIndex={-1}
                    className="min-h-0 flex-1 overflow-y-auto p-4"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading linked projects" />}>
                      <LinkedProjects key={threadKey} task={task} />
                    </Suspense>
                  </div>
                )}
                {surface === 'agents' && (
                  <div
                    ref={(element) => {
                      panes.current.agents = element
                    }}
                    tabIndex={-1}
                    className="min-h-0 flex-1 overflow-y-auto"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading subagents" />}>
                      <TaskAgents
                        key={task.id}
                        task={task}
                        defaultSpawnOpen={spawnSubagentTick > 0}
                        onOpenThread={(thread) => {
                          setNativeThread({
                            ...thread,
                            parentKey: taskCollectionKey(activeRuntimeId, task.id),
                          })
                        }}
                        onInsertResult={(text) => {
                          setComposerInsert({
                            threadKey,
                            id: randomUUID(),
                            text,
                          })
                          if (compact) selectSurface('chat', true)
                        }}
                        onOpenBeside={(childId) => openSideThread(threadKey, childId)}
                        onOpenPull={(url) => void openPullPreview(task, url)}
                        onShowRequests={() => {
                          if (compact) selectSurface('chat', true)
                        }}
                      />
                    </Suspense>
                  </div>
                )}
                {surface === 'desktop' && (
                  <div
                    ref={(element) => {
                      panes.current.desktop = element
                    }}
                    tabIndex={-1}
                    className="min-h-0 min-w-0 flex-1 overflow-hidden"
                  >
                    <Suspense fallback={<PaneSkeleton label="Loading remote desktop" />}>
                      <SessionDesktopPane
                        key={`${threadKey}:desktop`}
                        taskId={task.id}
                        onClose={compact ? () => selectSurface('chat', true) : undefined}
                      />
                    </Suspense>
                  </div>
                )}
                {(surface === 'browser' || surface === 'devices') && (
                  <div
                    ref={(element) => {
                      panes.current[surface] = element
                    }}
                    tabIndex={-1}
                    className={browserDetached ? 'contents' : 'min-h-0 min-w-0 flex-1'}
                  >
                    {surface === 'devices' ? (
                      <Suspense fallback={<PaneSkeleton label="Loading devices" />}>
                        <DevicesPane
                          taskId={task.id}
                          onClose={compact ? () => selectSurface('chat', true) : undefined}
                        />
                      </Suspense>
                    ) : (
                      <FloatingPreview
                        key={threadKey}
                        title={uiText('Browser')}
                        placement={browserPlacement}
                        savedFrame={miniPlayerFrame}
                        onPlacementChange={setBrowserPlacement}
                        inlineClassName="h-full"
                        hideInlineHeader={!compact}
                        returnLabel="Dock preview"
                        onClose={() => {
                          if (miniPlayerHere) closeMiniPlayer()
                          selectSurface('chat', true)
                        }}
                      >
                        <Suspense fallback={<PaneSkeleton label="Loading browser" />}>
                          <ErrorBoundary
                            scope="pane"
                            label="Browser"
                            diagnosticContext={{ surface: 'thread browser pane' }}
                          >
                            <BrowserPane
                              taskId={task.id}
                              devToolsRequest={
                                browserDevToolsRequest
                                  ? {
                                      id: browserDevToolsRequest,
                                      onHandled: () => {
                                        setBrowserDevToolsRequests((current) =>
                                          current[threadKey] === browserDevToolsRequest
                                            ? { ...current, [threadKey]: undefined }
                                            : current,
                                        )
                                      },
                                    }
                                  : undefined
                              }
                              openLink={
                                browserLink?.taskId === task.id &&
                                (browserLink.runtimeId === undefined ||
                                  browserLink.runtimeId === activeRuntimeId)
                                  ? browserLink
                                  : null
                              }
                              onLinkOpened={() => setBrowserLink(null)}
                              onSendToThread={(text) => addCodeReference(task.id, text)}
                            />
                          </ErrorBoundary>
                        </Suspense>
                      </FloatingPreview>
                    )}
                  </div>
                )}
                <div
                  ref={(element) => {
                    panes.current.changes = element
                  }}
                  tabIndex={-1}
                  className={cn(
                    'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                    surface !== 'changes' && 'hidden',
                  )}
                >
                  {(surface === 'changes' || (!compact && rightTabs.includes('changes'))) && (
                    <Activity mode={surface === 'changes' ? 'visible' : 'hidden'}>
                      <Suspense fallback={<PaneSkeleton label="Loading review changes" />}>
                        <ReviewPane
                          key={`${task.id}:${reviewTarget?.threadKey === threadKey ? (reviewTarget.finding?.id ?? 'report') : ''}`}
                          task={task}
                          initialFinding={
                            reviewTarget?.threadKey === threadKey ? reviewTarget.finding : undefined
                          }
                          initialTab={
                            reviewTarget?.threadKey === threadKey && !reviewTarget.finding
                              ? 'findings'
                              : 'diff'
                          }
                          onReference={(text) => addCodeReference(task.id, text)}
                          onCompareWorktrees={workspaceActions.onOpenWorktreeCompare}
                          onEditingChange={setFileEditing}
                        />
                      </Suspense>
                    </Activity>
                  )}
                </div>
                <div
                  ref={(element) => {
                    panes.current.files = element
                  }}
                  tabIndex={-1}
                  className={cn(
                    'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                    surface !== 'files' && 'hidden',
                  )}
                >
                  {surface === 'files' && (
                    <Suspense fallback={<PaneSkeleton label="Loading files" />}>
                      <TaskFiles
                        key={task.id}
                        onClose={() => selectSurface('chat', true)}
                        onExpand={() => setViewerExpanded((value) => !value)}
                        expanded={viewerExpanded}
                        task={task}
                        reveal={fileReveal?.threadKey === threadKey ? fileReveal : undefined}
                        headerActionsTarget={
                          surface === 'files' && !compact ? fileHeaderActions : null
                        }
                        initialFile={compact ? undefined : savedFile}
                        onFileSelected={compact ? undefined : recordSelectedFile}
                        onEditingChange={setFileEditing}
                        onReference={(text) => addCodeReference(task.id, text)}
                      />
                    </Suspense>
                  )}
                </div>
                <div
                  ref={setRightTerminalSlot}
                  tabIndex={-1}
                  className={cn('min-h-0 min-w-0 flex-1', surface !== 'terminal' && 'hidden')}
                />
              </div>
            </ResizableSidebar>
            {(terminalVisited || terminalVisible || terminalDockedRight) && (
              <Suspense fallback={<PaneSkeleton label="Loading terminal" />}>
                <TerminalDock
                  key={threadKey}
                  target={terminalTarget}
                  taskId={task.id}
                  focusId={terminalFocus}
                  visible={terminalVisible && !native}
                  dock={
                    compact
                      ? undefined
                      : { side: terminalDockedRight ? 'right' : 'bottom', onMove: moveTerminal }
                  }
                  onOpenFile={(file) => {
                    setFileReveal({ ...file, threadKey, requestId: randomUUID() })
                    selectSurface('files', true)
                  }}
                  onAddSelection={(taskId, text) => addTerminalSelection(threadKey, taskId, text)}
                  onClose={() => {
                    if (terminalDockedRight) closeRightTab('terminal')
                    else if (compact) selectSurface('chat', true)
                    else setBottomTerminalTaskId('')
                  }}
                />
              </Suspense>
            )}
          </div>
        </TaskProjectPanelRoot>
      </BackgroundRefreshProvider>
    )
  }
  if (needsComputer && !embedded)
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div className="max-w-md space-y-4 text-center">
          <div className="space-y-1.5">
            <h1 className="text-lg font-medium">{uiText('Connect a computer')}</h1>
            <p className="text-sm text-muted-foreground">
              {uiText('Pair the computer that runs your files, terminals, and coding agents.')}
            </p>
          </div>
          <ol className="space-y-1.5 rounded-lg border border-border/70 bg-card/60 p-3.5 text-left text-xs text-muted-foreground">
            <li>
              1.{' '}
              {uiText(
                'Open Dovo Desktop on your computer (or run dovo-server), then go to Devices & runtime → Pair device.',
              )}
            </li>
            <li>
              2.{' '}
              {uiText(
                'Click Connect computer below and enter the address and 8-digit pairing code.',
              )}
            </li>
          </ol>
          <Button onClick={pairComputer}>{uiText('Connect computer')}</Button>
        </div>
      </div>
    )
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1">
        <ResizableSidebar
          as="div"
          preference="threadListWidth"
          side="left"
          label="thread sidebar"
          maxFraction={0.45}
          maxWidth={640}
          minPaneWidth={220}
          resizable={sidebar && !compact}
          className={cn('min-h-0', (!sidebar || compact) && 'hidden')}
        >
          <SidebarHeader enabled={!embedded && !sidebar && !compact} />
          {sidebar && !compact && (
            <div className="h-full min-w-0">
              <TaskList
                projectId={projectId}
                onProjectChange={setProjectId}
                selectedId={selectedKey}
                sources={sources}
                temporaryEntry={temporaryEntry}
                activeRuntimeId={activeRuntimeId}
                busy={busy}
                error={error}
                onSelect={(entry) => void selectTask(entry)}
                onCreate={(project) => void startTask(project)}
                onNewThread={newThread}
                onDeselect={deselectTask}
                onOrderChange={reportOrder}
                onSplit={(entry) => {
                  closeSplit(entry.task.id, entry.source.runtimeId)
                }}
                onTemplate={(entry, templateId) =>
                  void startTask(entry.projectKey, true, templateId)
                }
              />
            </div>
          )}
        </ResizableSidebar>
        <ResizablePanelGroup orientation="horizontal" className="min-w-0 flex-1">
          <ResizablePanel id="conversation" minSize="30%">
            {usingStartupDraft ? (
              <StartupDraft
                key={draftVersion}
                restoredDraft={restoredStartupDraft}
                onDraftChange={reportStartupDraft}
                onBackgroundStarted={() => {
                  setDeselected(true)
                  setSelectedId('')
                  host.navigate({ viewId: 'tasks' })
                }}
                onProject={() => void startTask()}
                onStartRace={(initialPrompt, initialRepositoryId) => {
                  setRaceSeed({ prompt: initialPrompt, repositoryId: initialRepositoryId })
                  setRaceOpen(true)
                }}
                onOpenThread={(runtimeId, taskId, isBot) => {
                  const targetRuntimeId = runtimeId === 'local' ? activeRuntimeId : runtimeId
                  const entry = allEntries.find(
                    (candidate) =>
                      candidate.task.id === taskId &&
                      (candidate.source.runtimeId ?? activeRuntimeId) === targetRuntimeId,
                  )
                  if (entry) {
                    void selectTask(entry)
                    return
                  }
                  if (isBot) {
                    host.navigate({ viewId: 'bots', entityId: taskId })
                    return
                  }
                  openThread(taskId)
                }}
                onReviewThread={(runtimeId, taskId) => {
                  const targetRuntimeId = runtimeId === 'local' ? activeRuntimeId : runtimeId
                  const key = taskCollectionKey(targetRuntimeId, taskId)
                  showThreadSurface(key, 'changes')
                  const entry = allEntries.find(
                    (candidate) =>
                      candidate.task.id === taskId &&
                      (candidate.source.runtimeId ?? activeRuntimeId) === targetRuntimeId,
                  )
                  if (entry) {
                    void selectTask(entry)
                    return
                  }
                  openThread(taskId)
                }}
                onSplitThread={(runtimeId, taskId) => {
                  const targetRuntimeId = runtimeId === 'local' ? activeRuntimeId : runtimeId
                  closeSplit(taskId, targetRuntimeId)
                }}
                renderThread={renderThread}
                onCommit={(draft) => {
                  setSelectedId(draft.id)
                  setDeselected(false)
                  host.navigate({ viewId: 'tasks', entityId: draft.id }, { replace: true })
                }}
              />
            ) : task ? (
              renderThread(task)
            ) : null}
          </ResizablePanel>
          {splitTask && (
            <>
              <ResizableHandle />
              <ResizablePanel id="split" defaultSize="36%" minSize="24%">
                <section
                  aria-label={`Side by side: ${splitTask.title}`}
                  className="studio-work-pane flex h-full min-h-0 flex-col border-l"
                >
                  <header className="studio-task-thread-header text-xs" data-window-right-edge>
                    {!splitTask.bot && (
                      <ProjectIcon
                        repository={splitRepositories.find(
                          (repo) => repo.id === splitTask.repositoryId,
                        )}
                        className="size-4 rounded-full bg-muted"
                      />
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {isCrossComputerSplit && splitRuntimeEntry && (
                            <span className="mr-1.5 rounded border border-border/60 bg-muted/50 px-1 py-0.5 text-micro font-normal text-muted-foreground">
                              {splitRuntimeEntry.profile.name}
                            </span>
                          )}
                          {sideThreadOf(splitTask)?.parentTaskId === task?.id && (
                            <span className="mr-1.5 font-normal text-muted-foreground">
                              Side chat ·
                            </span>
                          )}
                          {splitTask.bot ? (
                            <BotTitle
                              name={splitTask.title}
                              avatar={splitTask.bot.avatar}
                              pinned={splitTask.pinned}
                            />
                          ) : (
                            splitTask.title
                          )}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{splitTask.title}</TooltipContent>
                    </Tooltip>
                    {sideThreadOf(splitTask) &&
                      (() => {
                        const kind = sideThreadAttention(sideAttention, splitTask.id)
                        return kind && <SideThreadAttentionBadge kind={kind} />
                      })()}
                    {task && sideThreadOf(splitTask)?.parentTaskId === task.id && (
                      <>
                        <DiscardSideDraft child={splitTask} onDiscarded={sideThreadDiscarded} />
                        {!unusedSideDraft(splitTask) && (
                          <>
                            <Suspense fallback={<InlineBarSkeleton label="Loading side changes" />}>
                              <ReviewSideThreadChangesButton task={splitTask} />
                            </Suspense>
                            <BringBackButton
                              child={splitTask}
                              parent={task}
                              onDone={(handoff) => {
                                deliverHandoff(handoff, splitTask.title)
                                selectSurface('chat', true)
                              }}
                            />
                          </>
                        )}
                      </>
                    )}
                    <ConversationToolsMenu title={splitTask.title} actions={splitActions} />
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-micro"
                      onClick={() => {
                        const previous = task?.id ?? ''
                        const previousRuntime = activeRuntimeId
                        if (isCrossComputerSplit && splitRuntimeId) {
                          setSplitId(previous)
                          setSplitRuntimeId(previous ? previousRuntime : null)
                          void host.openThread?.({
                            runtimeId: splitRuntimeId,
                            threadId: splitTask.id,
                            title: splitTask.title,
                          })
                          return
                        }
                        setSelectedId(splitTask.id)
                        setDeselected(false)
                        setSplitId(previous)
                        setSplitRuntimeId(previous ? previousRuntime : null)
                        host.navigate({ viewId: 'tasks', entityId: splitTask.id })
                      }}
                    >
                      Swap
                    </Button>
                    <IconButton
                      label="Close side-by-side thread (⌘/Ctrl+\)"
                      className="size-6"
                      onClick={() => closeSplit()}
                    >
                      <X className="size-3.5" />
                    </IconButton>
                  </header>
                  {sideThreadOf(splitTask) && (
                    <SideThreadProvenance
                      link={sideThreadOf(splitTask)!}
                      className="shrink-0 border-b px-4 py-1.5"
                    />
                  )}
                  <div ref={splitPane} className="min-h-0 flex-1">
                    {(() => {
                      const conversation = (
                        <TaskConversation
                          approvalId={
                            attentionTarget?.kind === 'approval'
                              ? attentionTarget.requestId
                              : undefined
                          }
                          questionId={
                            attentionTarget?.kind === 'input'
                              ? attentionTarget.requestId
                              : undefined
                          }
                          questionNavigation={
                            attentionTarget?.kind === 'input'
                              ? `attention:${attentionRoute?.serial ?? ''}`
                              : undefined
                          }
                          historyLoaded={isCrossComputerSplit ? true : splitHistoryLoaded}
                          historyError={isCrossComputerSplit ? '' : splitHistoryError}
                          onRetryHistory={retrySplitHistory}
                          historyRetrying={splitHistoryRetrying}
                          historyRetryError={splitHistoryRetryError}
                          historyUnauthorized={splitHistoryUnauthorized}
                          onPullLink={(url) => openPullPreview(splitTask, url)}
                          onArtifact={openArtifact}
                          key={`split:${splitRuntimeId ?? activeRuntimeId ?? 'local'}:${splitTask.id}`}
                          task={splitTask}
                          onWorkspaceActions={setSplitActions}
                          onAside={
                            isCrossComputerSplit || sideThreadOf(splitTask)
                              ? undefined
                              : (childId) => {
                                  const key = taskCollectionKey(activeRuntimeId, splitTask.id)
                                  if (!childId) showThreadSurface(key, 'side-chats')
                                  if (shortcuts.current.selectedKey !== threadKey) return
                                  // The asking thread moves to the main pane, its side chat beside it.
                                  openThread(splitTask.id, childId ?? task?.id ?? '')
                                }
                          }
                          visible
                          onBrowser={(url) => {
                            setBrowserLink({
                              taskId: splitTask.id,
                              id: randomUUID(),
                              url,
                              runtimeId: isBrowserLoopbackAddress(url)
                                ? (splitRuntimeId ?? activeRuntimeId)
                                : undefined,
                            })
                            showThreadSurface(
                              taskCollectionKey(splitRuntimeId ?? activeRuntimeId, splitTask.id),
                              'browser',
                            )
                            if (!isCrossComputerSplit) {
                              setSelectedId(splitTask.id)
                              setSplitId(task?.id ?? '')
                            }
                          }}
                          onReview={() => {
                            if (!isCrossComputerSplit) {
                              setSelectedId(splitTask.id)
                              setSplitId(task?.id ?? '')
                            }
                            selectSurface('changes')
                          }}
                        />
                      )
                      return isCrossComputerSplit && splitRuntimeEntry ? (
                        <WorkspaceScope profile={splitRuntimeEntry.profile}>
                          {conversation}
                        </WorkspaceScope>
                      ) : (
                        conversation
                      )
                    })()}
                  </div>
                </section>
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </div>
      <Dialog
        modal={false}
        open={compact && listOpen}
        onOpenChange={(open, details) => {
          const target = details.event?.target
          if (
            details.reason === 'outside-press' &&
            target instanceof Element &&
            target.closest('[aria-label="Main navigation"]')
          )
            return details.cancel()
          setListOpen(open)
          if (compact) setSidebar(open)
        }}
      >
        <DialogContent className="left-auto right-2 flex h-[80dvh] max-w-[min(24rem,calc(100vw-68px))] translate-x-0 flex-col overflow-hidden p-0">
          <DialogTitle className="shrink-0 px-4 pt-4">{uiText('Threads')}</DialogTitle>
          <DialogDescription className="sr-only">Select or create a thread.</DialogDescription>
          <TaskList
            projectId={projectId}
            onProjectChange={setProjectId}
            selectedId={selectedKey}
            sources={sources}
            temporaryEntry={temporaryEntry}
            activeRuntimeId={activeRuntimeId}
            busy={busy}
            error={error}
            onSelect={(entry) => void selectTask(entry)}
            onCreate={(project) => void startTask(project)}
            onNewThread={newThread}
            onDeselect={deselectTask}
            onOrderChange={reportOrder}
          />
        </DialogContent>
      </Dialog>
      <DirectorMoveHost />
      <NewDirectorDialog
        open={newDirectorOpen}
        onOpenChange={setNewDirectorOpen}
        onContinue={newThread}
        busy={busy}
        v2={directorV2Supported(snapshot)}
        agents={workspace.agents}
      />
      <TaskViewDialogs
        searching={searching}
        allEntries={allEntries}
        switcherLocalDrafts={switcherLocalDrafts}
        onSearchModeChange={setSearching}
        onCloseSearch={() => setSearching(null)}
        onSelectSearchEntry={(entry, messageId) => void selectTask(entry, messageId)}
        raceOpen={raceOpen}
        raceSeed={raceSeed}
        onRaceOpenChange={(nextOpen) => {
          setRaceOpen(nextOpen)
          if (!nextOpen) setRaceSeed({})
        }}
        onSelectRaceTask={(taskId) => setSelectedId(taskId)}
        labsOpen={labsOpen}
        labsTab={labsTab}
        activeTaskId={selectedTask?.id}
        onLabsOpenChange={setLabsOpen}
        choosingProject={choosingProject}
        sources={sources}
        busy={busy}
        error={error}
        projectQuery={projectQuery}
        onProjectQueryChange={setProjectQuery}
        suggestedProject={suggestedProject}
        onProjectOpenChange={(open) => {
          if (!busy) setChoosingProject(open)
        }}
        onSelectProject={(projectKey) => void startTask(projectKey, true)}
        miniPlayerShownInThread={browserDetached && !!miniPlayerHere}
        mruOpen={mruOpen}
        mruItems={mruItems}
        mruSelectedId={mruSelectedId}
        onSelectMruId={setMruSelectedId}
        onCloseMru={() => setMruOpen(false)}
        onPickMru={(key) => {
          setMruOpen(false)
          const entry = order.current.find((item) => item.key === key)
          if (entry) void selectTask(entry)
        }}
      />
    </>
  )
}
