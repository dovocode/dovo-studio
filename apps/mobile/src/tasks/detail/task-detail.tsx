import { ChangedFileContext, changedFileLink } from '../../ui/content/changed-file-link'
import { RichFile } from '../../ui/content/rich-file'
import { RaceBar } from './race-bar'
import { RaceComparison } from './race-comparison'
import { LockedUseNotice } from '../list/locked-use-notice'
import { WaitBarriersNotice } from '../list/wait-barriers-notice'
import { DelegationRelationBar } from './delegation-relation-bar'
import { ThreadFindBar } from '../conversation/components/thread-find-bar'
import { requestMessageReveal } from '../conversation/message-reveal'
import { useAppActive } from '../../runtime/state/app-active'
import { markMobileResume } from '../../runtime/state/resume-timing'
import { TaskEvidence } from './task-evidence'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotCall } from '../../bots/bot-call'
import { useBotWorkspace } from '../../bots/bot-workspace-panel'
import { useOptionalMobileAccount } from '../../runtime/connection/account-context'
import { BotAvatar } from '../../bots/bot-avatar'
import { HarnessIcon } from '../../agents/harness-icon'
import { RuntimeIcon } from '../../ui/content/runtime-icon'
import { ProjectIcon } from '../../scm/connections/project-icon'
import { threadHeaderHarness } from './thread-header-harness'
import { TaskPipelineProgress } from './task-pipeline-progress'
import { ThreadSharing, InlineThreadSuggestions } from './thread-sharing'
import { useTaskPanes } from '../../shell/task-panes'
import { useSoftwareKeyboard } from '../../shell/use-software-keyboard'
import { contentColumn } from '../../ui/layout/content-column'
import {
  createRuntimeClient,
  directorWorkerClaim,
  generatedTitleSchema,
  isDirector,
  taskPullLinks,
  nativeFailureKey,
  nativeAgentKey as nativeThreadKey,
  workspacePatchResultSchema,
  checkpointFileCount,
  projectDisplayName,
  taskDisplayProject,
  runtimeComputerName,
  resolveThreadRuntime,
  runtimeReachability,
  runtimeSyncOnline,
  conversationPageSchema,
  readConversationHistory,
  cachedThread,
  retainedThread,
  cachedRuntimeThread,
  needsThreadCacheRead,
  recentRuntimeThread,
  rememberRecentRuntimeThread,
  runtimeSnapshotCacheSchema,
  watchRuntimeTask,
  canChangeTaskCheckout,
  REVIEW_PROMPT,
  responses,
  taskFailureVersion,
  taskPreparation,
  taskTranscript,
  taskBudgetUsage,
  taskHasParentLink,
  removableThreadParent,
  promoteSubthreadResultSchema,
  mutableStruct,
  type Repository,
  type Task,
  type RuntimeIcon as RuntimeIconName,
  type Subagent,
  markdownFileName,
} from '@dovo/protocol'
import { CodeReviewCard } from '../../scm/review/code-review-card'
import { TaskProjectSheet } from './task-project-sheet'
import { ThreadWorkspaceSheet, type ThreadWorkspaceTile } from './thread-workspace-sheet'
import { TaskLinkedPullSheet } from './task-linked-pull-sheet'
import { TaskThreadBehavior } from './task-thread-behavior'
import { dismissComposerKeyboard } from '../composer/native-composer-input'
import { chooseSnoozeDuration } from './use-task-lifecycle'
import { Effect, Schema } from 'effect'
import { useCarMode } from '../../runtime/preferences/app-preferences'
import { useAction } from '../../ui/controls/use-action'
import {
  computerDraftKey,
  createDetailDrafts,
  useDetailDraft,
} from '../../runtime/state/detail-drafts'
import { detailDraftStorage } from '../../runtime/state/detail-draft-storage'
import { useApplicationState } from '../../runtime/state/application-state'
import { TaskAgents } from './task-agents'
import { NativeAgentThread } from './native-agent-thread'
import { BrowserPane, DevicesPane } from '../preview/browser-pane'
import { Conversation } from '../conversation/view'
import { ConversationProvider } from '../conversation/state/provider'
import { useNavigation } from '../../shell/navigation'
import { ProjectTransferDialog } from '../../scm/connections/project-transfer'
import { ContinueElsewhere } from './continue-elsewhere'
import { SpendPauseNotice } from './spend-pause-notice'
import { QuotaResumeNotice } from './quota-resume-notice'
import { LinkedProjects } from './linked-projects'
import { RenameThread } from './rename-thread'
import { ThreadNotice } from './thread-notice'
import { useTaskLifecycle } from './use-task-lifecycle'
import { listActiveDirectors } from '../directors/director-api'
import { DirectorSettingsSheet } from '../directors/director-settings-sheet'
import { DirectorWorkerBar } from '../directors/director-worker-bar'
import { MoveToDirectorSheet } from '../directors/move-to-director-sheet'
import { useOptionalTaskListUndo } from '../list/task-list-undo'
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  BackHandler,
  Platform,
  View,
  useWindowDimensions,
} from 'react-native'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { Text } from '../../ui/content/text'
import * as runtimeProvider from '../../runtime/connection/provider'
import { RuntimeScope, type Runtime } from '../../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../../runtime/connection/selector'

type HeaderHarness = ReturnType<typeof threadHeaderHarness>

function sameHeaderHarness(a: HeaderHarness, b: HeaderHarness) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.provider === b.provider &&
      a.iconProvider === b.iconProvider &&
      a.name === b.name)
  )
}

function sameTaskDetailContentRuntime<T extends { harness: HeaderHarness }>(a: T, b: T) {
  if (!sameHeaderHarness(a.harness, b.harness)) return false
  const keys = Object.keys(a) as (keyof T)[]
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    if (key === 'harness') continue
    if (!Object.is(a[key], b[key])) return false
  }
  return true
}
import { Action } from '../../ui/controls/action'
import { Icon } from '../../ui/controls/icon'
import { Sheet } from '../../ui/layout/sheet'
import { StatusBarFade } from '../../ui/layout/status-bar-fade'
import { useTheme } from '../../ui/theme'
import { avatarTitleInset, barTextScale } from '../../ui/layout/header-title-width'
import { ChromeInsetsContext, useChromeInsets } from '../../ui/layout/chrome-insets'
import {
  InlineScreenHeaderContext,
  HeaderBackButton,
  ScreenHeader,
  type HeaderAction,
} from '../../ui/layout/screen-header'
import { taskRouteHref, type OpenThreadInInspector, type taskHref } from '../../shell/task-route'
import { router } from 'expo-router'
import { ReplicatedThread } from './replicated-thread'
import { InlineThreadInputContext } from './inline-thread-input'
import { Composer } from '../composer/composer'
import { TaskFiles, type ThreadFileDraft } from '../files/task-files'
import { TaskReview, type FileEditDraft } from './task-review'
import { TerminalPane } from '../../terminal/terminal-pane'
import { useTaskViewed } from './use-task-viewed'
import { copyText } from '../../ui/content/clipboard'
import { MarkdownExportSheet } from './markdown-export-sheet'
import { useCopyThreadStudioId } from './copy-thread-studio-id'
import { PreparationProgress } from '../conversation/components/preparation-progress'
import { ReviewComments } from '../conversation/components/review-comments'
import {
  SideThreadActions,
  SideChatAttention,
  useSideChatNeedsAttention,
} from '../conversation/components/agent-side-chats'
import { SideThreadChanges } from './side-thread-changes'
import { SideQuestion } from '../conversation/components/side-question'
import { ProjectInstructions } from './project-instructions'
import { ProjectApprovalRules } from './project-approval-rules'
import { ReviewFindings } from '../conversation/components/review-findings'
import { randomUUID } from 'expo-crypto'
import { ArtifactBrowser } from '../../ui/content/artifacts'
import { userErrorMessage } from '../../runtime/diagnostics/error-message'
type StartupControls = {
  temporary: boolean
  onStartInBackground: NonNullable<ComponentProps<typeof Composer>['onStartInBackground']>
  onNewThread: () => void
  onSelectRemote: NonNullable<ComponentProps<typeof Composer>['onSelectRemote']>
}

const CheckpointReview = lazy(() =>
  import('./checkpoint-review').then((m) => ({ default: m.CheckpointReview })),
)
const BotSettings = lazy(() =>
  import('../../bots/bot-settings').then((module) => ({ default: module.BotSettings })),
)

function threadHasChanges(task: Task, localRepository: boolean) {
  return (
    localRepository ||
    !!task.pullStatus ||
    !!task.linkedPullRequests?.length ||
    task.files.length > 0 ||
    !!task.linkedCheckouts?.length ||
    !!task.historyTotals?.hasChanges ||
    (task.turns ?? []).some((turn) => !!turn.checkpoint && checkpointFileCount(turn.checkpoint) > 0)
  )
}

const compactThreadToolbarWidth = 480

/** Keep the title and context at the same size before and after history arrives. */
function ThreadHeaderTitle({
  botId,
  title,
  subtitle,
  loadingStatus,
  bot,
  pinned,
  project,
  harness,
  computer,
  computerIcon,
}: {
  bot?: Task['bot']
  botId?: string
  pinned?: boolean
  project?: Repository
  title: string
  subtitle: string
  /** Run state and elapsed time belong to the activity pill above the composer. */
  loadingStatus: string
  harness?: ReturnType<typeof threadHeaderHarness>
  computer: string
  computerIcon?: RuntimeIconName
}) {
  const { colors } = useTheme()
  if (bot) {
    return (
      <View>
        <BotAvatar botId={botId} avatar={bot.avatar} name={title} size={44} round />
        {pinned && (
          <View
            style={{
              position: 'absolute',
              right: 0,
              bottom: 0,
              width: 14,
              height: 14,
              borderRadius: 7,
              backgroundColor: colors.warning,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="star" size={8} filled color={colors.onSaturated} />
          </View>
        )}
      </View>
    )
  }
  return (
    <View
      accessibilityLabel={[title, subtitle, loadingStatus, harness?.name, computer]
        .filter(Boolean)
        .join('. ')}
      style={{
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 2,
        minWidth: 0,
      }}
    >
      {project && <ProjectIcon repository={project} size={32} round />}
      <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', gap: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={Platform.OS === 'ios' ? barTextScale : undefined}
            style={{
              color: colors.text,
              fontSize: 16,
              lineHeight: 20,
              fontWeight: '600',
              letterSpacing: -0.25,
              flexShrink: 1,
            }}
          >
            {title}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 }}>
          {harness && <HarnessIcon provider={harness.iconProvider} size={11} />}
          <RuntimeIcon icon={computerIcon} size={11} color={colors.muted} />
          <Text
            testID="Task device subtitle"
            accessibilityLabel={subtitle}
            numberOfLines={1}
            maxFontSizeMultiplier={Platform.OS === 'ios' ? barTextScale : undefined}
            style={{
              color: colors.muted,
              fontSize: 12,
              lineHeight: 15,
              fontWeight: '500',
              letterSpacing: -0.1,
              flexShrink: 1,
            }}
          >
            {[subtitle, loadingStatus].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>
    </View>
  )
}

const placeholderMessages = [
  { user: true, width: '58%', height: 40 },
  { user: false, width: '88%', height: 88 },
  { user: true, width: '42%', height: 40 },
  { user: false, width: '76%', height: 64 },
] as const
function MessagePlaceholders() {
  const { colors } = useTheme()
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ gap: 18, flexShrink: 1, justifyContent: 'flex-end', overflow: 'hidden' }}
    >
      {placeholderMessages.map(({ user, width, height }, index) => (
        <View
          key={index}
          style={{
            alignSelf: user ? 'flex-end' : 'flex-start',
            width,
            height,
            borderRadius: 16,
            backgroundColor: colors.surface,
          }}
        />
      ))}
    </View>
  )
}

/** A new computer, thread or connection state starts a fresh recovery action. */
function PendingConversation({
  connected,
  unauthorized,
  historyError,
  runtimeHost,
  bottomInset,
  onRetry,
}: {
  connected: boolean
  unauthorized: boolean
  historyError: string
  runtimeHost: string
  bottomInset: number
  onRetry: () => Promise<void>
}) {
  const uiText = useInterfaceText()

  const { styles } = useTheme()
  const chrome = useChromeInsets()
  const recovery = useAction()
  const loading = connected && !historyError && !recovery.error && !unauthorized
  return (
    <View
      style={{
        flex: 1,
        justifyContent: loading ? 'flex-end' : 'center',
        gap: 12,
        paddingTop: chrome.top + 20,
        paddingBottom: bottomInset + 20,
        paddingHorizontal: 20,
      }}
    >
      {loading && <MessagePlaceholders />}
      <Text accessibilityRole={historyError ? 'alert' : undefined} style={styles.muted}>
        {unauthorized
          ? uiText('This computer rejected this device’s pairing. Open Computers to pair it again.')
          : historyError ||
            (connected
              ? recovery.error
                ? uiText('Could not load the conversation.')
                : uiText('Loading conversation…')
              : uiText('This conversation is not cached. Connect {value0} to load it.', {
                  value0: runtimeHost,
                }))}
      </Text>
      {!!recovery.error && !unauthorized && (
        <Text accessibilityRole="alert" style={styles.muted}>
          {recovery.error}
        </Text>
      )}
      {!unauthorized && (historyError || recovery.error || recovery.busy || !connected) && (
        <Action
          label={
            recovery.busy
              ? connected
                ? uiText('Retrying…')
                : uiText('Reconnecting…')
              : connected
                ? uiText('Retry')
                : uiText('Reconnect')
          }
          disabled={recovery.busy}
          onPress={() => recovery.act(onRetry)}
        />
      )}
    </View>
  )
}
type DetailInspector = {
  width: number
  keyboardVisible: boolean
  onBringBack?: (id: string) => boolean
}

export function TaskDetail({
  task,
  onBack,
  questionId,
  nativeAgentKey,
  startup,
  parentNavigation,
  onOpenForkSource,
  inspector,
}: {
  task: Task
  onBack: () => void
  questionId?: string
  nativeAgentKey?: string
  startup?: StartupControls
  parentNavigation?: ReactNode
  onOpenForkSource?: () => void
  inspector?: DetailInspector
}) {
  const {
    profile,
    unauthorized,
    connection,
    liveDetail,
    runtimeHost: snapshotRuntimeHost,
    connected,
    refresh,
    readCache,
  } = useSelectedRuntime(
    runtimeProvider,
    useCallback(
      (runtime: Runtime) => {
        const s = runtime.snapshot
        return {
          profile: runtime.profile,
          unauthorized:
            runtime.overviews.find((entry) => entry.profile.id === runtime.profile?.id)
              ?.unauthorized ?? false,
          connection: runtime.connection,
          liveDetail: !s?.detailTaskIds || s.detailTaskIds.includes(task.id),
          runtimeHost: s?.runtimeHost,
          connected: runtime.connected,
          refresh: runtime.refresh,
          readCache: runtime.readCache,
        }
      },
      [task.id],
    ),
  )
  const recoveryScope = JSON.stringify([
    profile?.id,
    connection?.address,
    connection?.token,
    task.id,
    connected,
  ])
  const { focused } = useNavigation()
  const [locallyCreated] = useState(() => !!startup?.temporary)
  useEffect(() => {
    if (profile && focused && !startup?.temporary)
      return watchRuntimeTask(profile.connection, task.id)
  }, [profile?.connection, task.id, focused, startup?.temporary])
  // A locally created thread already has its complete empty transcript. Keep its mounted
  // conversation while the runtime starts publishing detailed snapshots.
  const loaded = locallyCreated || liveDetail
  const [cacheError, setCacheError] = useState<{
    cache: typeof readCache
    id: string
    error: string
  } | null>(null)
  const [cached, setCached] = useState<{ cache: typeof readCache; task: Task } | null>(null)
  const [cacheRetry, setCacheRetry] = useState(0)
  const revision = task.historyRevision ?? 0
  const taskRef = useRef(task)
  taskRef.current = task
  useEffect(() => {
    if (liveDetail && !startup?.temporary && readCache && !readCache.closed) {
      rememberRecentRuntimeThread(readCache, task)
      setCached(null)
      setCacheError(null)
    }
  }, [liveDetail, startup?.temporary, readCache, task])
  const recent =
    readCache && !readCache.closed ? recentRuntimeThread(readCache, task.id) : undefined
  const replica =
    readCache && !readCache.closed ? cachedRuntimeThread(readCache, task.id) : undefined
  const retained = useMemo(() => {
    if (loaded) return task
    return retainedThread(task, recent, replica)
  }, [loaded, recent, replica, task])
  const retainedHistory = retained !== task
  useEffect(() => {
    if (
      loaded ||
      !readCache ||
      retainedHistory ||
      !needsThreadCacheRead(readCache, connected, cacheRetry > 0)
    )
      return
    let stopped = false
    void readCache
      .read('snapshot', runtimeSnapshotCacheSchema)
      .then((entry) => {
        if (stopped) return
        setCacheError(null)
        const value = entry?.value.snapshot
        const saved = value?.workspace.tasks.find((item) => item.id === task.id)
        const currentTask = taskRef.current
        if (
          saved &&
          currentTask.id === task.id &&
          (!value?.detailTaskIds || value.detailTaskIds.includes(task.id))
        ) {
          if (cachedThread(currentTask, saved) !== currentTask) {
            if (!recentRuntimeThread(readCache, task.id))
              rememberRecentRuntimeThread(readCache, saved)
            setCached({ cache: readCache, task: saved })
          } else {
            setCached((previous) =>
              previous?.cache === readCache && previous.task.id === task.id ? null : previous,
            )
          }
        }
      })
      .catch((error: unknown) => {
        if (!stopped)
          setCacheError({
            cache: readCache,
            id: task.id,
            error: error instanceof Error ? error.message : String(error),
          })
      })
    return () => {
      stopped = true
    }
  }, [loaded, readCache, task.id, revision, retainedHistory, cacheRetry, connected])
  const available = !readCache?.closed && cached?.cache === readCache && cached?.task.id === task.id
  const saved = available ? cached?.task : undefined
  const displayTask = useMemo(
    () => (retainedHistory ? retained : !loaded && saved ? cachedThread(task, saved) : task),
    [loaded, retained, retainedHistory, saved, task],
  )
  const historyLoaded = loaded || displayTask !== task
  const active = useAppActive()
  useEffect(() => {
    if (!active || !focused || !historyLoaded || startup?.temporary) return
    const frame = requestAnimationFrame(() => markMobileResume('history-ready'))
    return () => cancelAnimationFrame(frame)
  }, [active, focused, historyLoaded, startup?.temporary])
  const historyError =
    cacheError?.cache === readCache && cacheError.id === task.id ? cacheError.error : ''
  const runtimeHost = runtimeComputerName({
    profile,
    snapshot: { runtimeHost: snapshotRuntimeHost ?? task.turns?.at(-1)?.runtimeHost },
  })
  return (
    <TaskDetailContent
      task={displayTask}
      renderLoading={
        historyLoaded
          ? undefined
          : (bottomInset) => (
              <PendingConversation
                key={recoveryScope}
                connected={connected}
                unauthorized={unauthorized}
                historyError={historyError}
                runtimeHost={runtimeHost}
                bottomInset={bottomInset}
                onRetry={() => {
                  setCacheError(null)
                  setCacheRetry((value) => value + 1)
                  return refresh()
                }}
              />
            )
      }
      onBack={onBack}
      questionId={questionId}
      nativeAgentKey={nativeAgentKey}
      startup={startup}
      parentNavigation={parentNavigation}
      onOpenForkSource={onOpenForkSource}
      inspector={inspector}
    />
  )
}
type InspectedThreadTarget = ReturnType<typeof taskHref>['params']

function InspectedThread({
  target,
  parentRuntimeId,
  parentTaskId,
  width,
  onClose,
}: {
  target: InspectedThreadTarget
  parentRuntimeId: string | null
  parentTaskId: string
  width: number
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles } = useTheme()
  const { focused } = useNavigation()
  const keyboardVisible = useSoftwareKeyboard()
  const { owner, reachability, task, refreshRuntime, recovering } = useSelectedRuntime(
    runtimeProvider,
    useCallback(
      (runtime: Runtime) => {
        const resolvedOwner = resolveThreadRuntime(target, runtime.profiles, runtime.overviews)
        const source = runtime.overviews.find((item) => item.profile.id === resolvedOwner?.id)
        return {
          owner: resolvedOwner,
          reachability: source ? runtimeReachability(source) : 'offline',
          task: source?.snapshot?.workspace.tasks.find((item) => item.id === target.taskId),
          refreshRuntime: runtime.refreshRuntime,
          recovering: runtime.recovering,
        }
      },
      [target],
    ),
  )
  const [approvalId, setApprovalId] = useState(target.approvalId)
  const [questionId, setQuestionId] = useState(target.questionId)
  useEffect(() => {
    if (!owner || !focused) return
    const stop = watchRuntimeTask(owner.connection, target.taskId)
    if (!recovering && !runtimeSyncOnline(owner.connection))
      void refreshRuntime(owner).catch(() => undefined)
    return stop
  }, [owner, focused, target.taskId, refreshRuntime, recovering])
  if (!owner || !task)
    return (
      <View style={styles.screen}>
        <ScreenHeader title={uiText('Task')} leading={<HeaderBackButton onPress={onClose} />} />
        <Text style={[styles.muted, { padding: 16 }]}>
          {reachability === 'offline'
            ? uiText('Offline')
            : reachability === 'connecting'
              ? uiText('Connecting…')
              : uiText('Loading conversation…')}
        </Text>
        <Action
          secondary
          label={uiText('Open thread')}
          onPress={() => router.push(taskRouteHref(target, uiText('Parent thread')))}
        />
      </View>
    )
  return (
    <RuntimeScope runtimeId={owner.id}>
      {task.replica ? (
        <ReplicatedThread task={task} onBack={onClose} />
      ) : (
        <InlineThreadInputContext.Provider
          value={{
            questionId,
            approvalId,
            clearQuestion: () => setQuestionId(undefined),
            clearApproval: () => setApprovalId(undefined),
          }}
        >
          <TaskDetail
            task={task}
            onBack={onClose}
            nativeAgentKey={target.nativeAgentKey}
            inspector={{
              width,
              keyboardVisible,
              onBringBack: (id) => {
                if (owner.id !== parentRuntimeId || id !== parentTaskId) return false
                onClose()
                return true
              },
            }}
          />
        </InlineThreadInputContext.Provider>
      )}
    </RuntimeScope>
  )
}
const fileDraftSchema = mutableStruct({
  path: Schema.String,
  contents: Schema.String,
  expected: Schema.String,
})
// Side chat questions and file edits stay on the device after the app restarts. A file edit
// larger than the storage limit stays in memory only, with a notice.
const threadDrafts = createDetailDrafts<{
  sideChat: Record<string, string>
  file: FileEditDraft | null
  browsedFile: ThreadFileDraft | null
}>({
  isClean: (draft) =>
    !draft.file && !draft.browsedFile && Object.values(draft.sideChat).every((text) => !text),
  persist: {
    name: 'thread',
    schema: mutableStruct({
      sideChat: Schema.Record(Schema.String, Schema.String),
      file: Schema.NullOr(fileDraftSchema),
      browsedFile: Schema.NullOr(
        mutableStruct({ ...fileDraftSchema.fields, checkoutId: Schema.String }),
      ),
    }),
    storage: detailDraftStorage,
  },
})
function TaskDetailContent({
  task,
  renderLoading,
  onBack,
  questionId,
  nativeAgentKey,
  startup,
  parentNavigation,
  onOpenForkSource,
  inspector,
}: {
  task: Task
  /** Shown above the composer until the messages arrive. `task` has no history before that. */
  renderLoading?: (bottomInset: number) => ReactNode
  onBack: () => void
  questionId?: string
  nativeAgentKey?: string
  startup?: StartupControls
  parentNavigation?: ReactNode
  onOpenForkSource?: () => void
  inspector?: DetailInspector
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()

  const { focused, navigate } = useNavigation()
  const { width, fontScale } = useWindowDimensions()
  const panes = useTaskPanes()
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const [nativeThread, setNativeThread] = useState<{
    parentKey: string
    taskId: string
    agent: Subagent
  }>()
  const {
    connected,
    profile,
    callEffect,
    activeId,
    connection,
    profiles,
    runtimeId: snapshotRuntimeId,
    runtimeHost: snapshotRuntimeHost,
    runtimeIcon,
    repositories,
    harness,
    hasActiveRun,
    groupedParentTitle,
    nativeAgentFromSnapshot,
    threadHandoffsSupported,
    artifactsEnabled,
    modelRaceComparisonSupported,
    checkpointReviewSupported,
    checkpointAppSupported,
    engineeringTeamSupported,
    checkpointPythonSupported,
    checkpointDiagnosisSupported,
    checkpointAuditSupported,
    taskEvidenceSupported,
    threadParentLinkingSupported,
    subthreadPromotionSupported,
  } = useSelectedRuntime(
    runtimeProvider,
    useCallback(
      (runtime: Runtime) => {
        const s = runtime.snapshot
        const groupedParentId =
          task.groupedParent?.threadId ?? removableThreadParent(task)?.parentTaskId
        const activeNative =
          nativeThread?.parentKey === JSON.stringify([runtime.activeId, task.id])
            ? nativeThread
            : undefined
        return {
          connected: runtime.connected,
          profile: runtime.profile,
          callEffect: runtime.callEffect,
          activeId: runtime.activeId,
          connection: runtime.connection,
          profiles: runtime.profiles,
          runtimeId: s?.runtimeId,
          runtimeHost: s?.runtimeHost,
          runtimeIcon: s?.runtimeIcon,
          repositories: s?.workspace.repositories,
          harness: threadHeaderHarness(task, s),
          hasActiveRun: !!s?.runs.some((run) => run.taskIds.includes(task.id)),
          groupedParentTitle: groupedParentId
            ? s?.workspace.tasks.find((candidate) => candidate.id === groupedParentId)?.title
            : undefined,
          nativeAgentFromSnapshot: activeNative
            ? s?.workspace.tasks
                .find((item) => item.id === activeNative.taskId)
                ?.subagents?.find(
                  (agent) =>
                    agent.id === activeNative.agent.id &&
                    agent.provider === activeNative.agent.provider &&
                    agent.sessionId === activeNative.agent.sessionId,
                )
            : undefined,
          threadHandoffsSupported: s?.threadHandoffsSupported === true,
          artifactsEnabled: s?.artifactsEnabled === true,
          modelRaceComparisonSupported: s?.modelRaceComparisonSupported === true,
          checkpointReviewSupported: s?.checkpointReviewSupported === true,
          checkpointAppSupported: s?.checkpointAppSupported,
          engineeringTeamSupported: s?.engineeringTeamSupported,
          checkpointPythonSupported: s?.checkpointPythonSupported,
          checkpointDiagnosisSupported: s?.checkpointDiagnosisSupported,
          checkpointAuditSupported: s?.checkpointAuditSupported,
          taskEvidenceSupported: s?.taskEvidenceSupported === true,
          threadParentLinkingSupported: s?.threadParentLinkingSupported === true,
          subthreadPromotionSupported: s?.subthreadPromotionSupported === true,
        }
      },
      [task, nativeThread],
    ),
    sameTaskDetailContentRuntime,
  )
  const copyStudioId = useCopyThreadStudioId(
    task,
    snapshotRuntimeId ?? profile?.connection.runtimeId,
  )
  const worktreeThread = useAction()
  const [transferring, setTransferring] = useState(false)
  const [continuing, setContinuing] = useState<'choose' | 'machine' | null>(null)
  const account = useOptionalMobileAccount()
  const canShare = !!account?.directory && !account.deletionPending
  const [sharingTaskId, setSharingTaskId] = useState<string>()
  const [exportingMarkdown, setExportingMarkdown] = useState(false)
  const [evidenceAction, setEvidenceAction] = useState<HeaderAction | null>(null)
  const [checkpointReview, setCheckpointReview] = useState<HeaderAction | null>(null)
  const worktreeActions: HeaderAction[] =
    !task.bot && task.execution === 'worktree' && (task.checkoutBranch || task.existingWorktreePath)
      ? (['reuse', 'fork'] as const).map((mode) => ({
          label: mode === 'reuse' ? uiText('New thread in this worktree') : uiText('Fork worktree'),
          icon: mode === 'reuse' ? 'chat' : 'changes',
          overflow: true,
          group: 'Advanced',
          disabled: !connected || worktreeThread.busy || task.status === 'running',
          onPress: () =>
            worktreeThread.act(() =>
              callEffect(
                '/api/tasks/worktree-thread',
                { id: task.id, mode },
                mutableStruct({ id: Schema.String }),
              ).pipe(
                Effect.tap((result) =>
                  Effect.sync(() => navigate('tasks', result.id, activeId ?? undefined)),
                ),
              ),
            ),
        }))
      : []
  useEffect(() => {
    if (worktreeThread.error) Alert.alert(uiText('Could not create thread'), worktreeThread.error)
  }, [worktreeThread.error])
  const resume = useAction()
  const preparation = taskPreparation(task)
  const budget = taskBudgetUsage(task)
  const parentId = task.groupedParent?.threadId ?? removableThreadParent(task)?.parentTaskId
  const showsParent =
    !task.sideThread &&
    task.delegation?.role !== 'agent-thread' &&
    taskHasParentLink(task) &&
    (subthreadPromotionSupported || (threadParentLinkingSupported && Boolean(task.groupedParent)))
  const parentLink =
    showsParent && parentId
      ? { id: parentId, title: groupedParentTitle, label: task.groupedParent?.label }
      : undefined
  const promoteThread = {
    label: uiText('Promote to thread'),
    disabled:
      !connected ||
      (task.status === 'running' && Boolean(task.delegation)) ||
      (!subthreadPromotionSupported && !task.groupedParent),
    run: () =>
      subthreadPromotionSupported
        ? callEffect(
            '/api/tasks/promote-subthread',
            { taskIds: [task.id] },
            promoteSubthreadResultSchema,
          )
        : callEffect('/api/tasks/group-parent/unlink', { taskIds: [task.id] }, Schema.Unknown),
  }
  const retry = useAction(
    preparation?.failed ? JSON.stringify([activeId, task.id, taskFailureVersion(task)]) : undefined,
  )
  const {
    draft: detailDraft,
    setField: setDraftField,
    persistence: draftPersistence,
  } = useDetailDraft(threadDrafts, computerDraftKey(profile, 'thread', task.id), () => ({
    sideChat: {},
    file: null,
    browsedFile: null,
  }))
  const [asking, setAsking] = useApplicationState(false)
  const [selectedSideChat, setSelectedSideChat] = useState<string>()
  const [editingInstructions, setEditingInstructions] = useApplicationState(false)
  const [editingApprovalRules, setEditingApprovalRules] = useApplicationState(false)
  const review = useAction()
  const compaction = useAction()
  const branch = task.checkoutBranch
  const projectAction = useAction()
  useEffect(() => {
    if (projectAction.error) Alert.alert(uiText('Could not run the action'), projectAction.error)
  }, [projectAction.error])
  // Project actions run in the task's terminal on the computer; a worktree needs a first message.
  const actionsReady = !(task.execution === 'worktree' && canChangeTaskCheckout(task))
  const projectActions: HeaderAction[] =
    !task.bot && actionsReady
      ? (repositories?.find((repo) => repo.id === task.repositoryId)?.actions ?? []).map(
          (action): HeaderAction => ({
            label: uiText('Run {value0}', { value0: action.name }),
            group: 'Project',
            icon: 'terminal',
            overflow: true,
            disabled: !connected || projectAction.busy,
            onPress: () =>
              Alert.alert(uiText('Run {value0}?', { value0: action.name }), action.command, [
                { text: uiText('Cancel'), style: 'cancel' },
                {
                  text: uiText('Run'),
                  onPress: () =>
                    projectAction.act(() =>
                      callEffect(
                        '/api/terminals/run',
                        { taskId: task.id, command: action.command },
                        responses.terminal,
                      ).pipe(
                        Effect.tap((terminal) =>
                          Effect.sync(() => {
                            setTerminalId(terminal.id)
                            setPane('terminal')
                          }),
                        ),
                      ),
                    ),
                },
              ]),
          }),
        )
      : []
  const copyConversation = useAction()
  const copyOperation = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    if (!focused) copyOperation.current?.abort()
    return () => copyOperation.current?.abort()
  }, [
    focused,
    profile?.connection.address,
    profile?.connection.token,
    task.id,
    task.historyRevision,
  ])
  useEffect(() => {
    if (copyConversation.error)
      Alert.alert(uiText('Could not copy conversation'), copyConversation.error)
  }, [copyConversation.error])
  const copied = (value: string) =>
    void copyText(value).then(
      (result) => {
        if (result === 'copied') AccessibilityInfo.announceForAccessibility('Copied')
      },
      (error: unknown) => Alert.alert(uiText('Could not copy'), userErrorMessage(error, uiText)),
    )
  const conversationActions: HeaderAction[] = task.messages.length
    ? [
        {
          label: uiText('Review changes'),
          group: 'Navigate',
          icon: 'changes',
          overflow: true,
          disabled: !connected || task.status === 'running' || !task.files.length || review.busy,
          onPress: () =>
            review.act(() =>
              callEffect(
                '/api/tasks/message',
                { id: task.id, messageId: randomUUID(), text: REVIEW_PROMPT, review: true },
                responses.ok,
              ),
            ),
        },
        {
          label: uiText('Copy conversation'),
          group: 'Thread',
          icon: 'copy',
          overflow: true,
          disabled: copyConversation.busy || (!!task.historyBefore && !connected),
          onPress: () =>
            copyConversation.act(async () => {
              if (!focused || copyOperation.current) return
              const operation = new AbortController()
              copyOperation.current = operation
              try {
                const transcript = await readConversationHistory(
                  task,
                  (before, signal) => {
                    if (!profile || !connected)
                      throw new Error('Reconnect to copy the full conversation.')
                    return createRuntimeClient(profile.connection).request(
                      '/api/tasks/history',
                      { id: task.id, before },
                      conversationPageSchema,
                      { method: 'POST', signal },
                    )
                  },
                  operation.signal,
                )
                if (operation.signal.aborted) return
                const result = await copyText(taskTranscript(transcript))
                if (result === 'copied') AccessibilityInfo.announceForAccessibility('Copied')
              } catch (cause) {
                if (!operation.signal.aborted) throw cause
              } finally {
                if (copyOperation.current === operation) copyOperation.current = null
              }
            }),
        },
        {
          label: uiText('Export Markdown'),
          group: 'Thread',
          icon: 'copy',
          overflow: true,
          disabled: !task.messages.length,
          onPress: () => {
            dismissComposerKeyboard()
            setExportingMarkdown(true)
          },
        },
      ]
    : []
  useEffect(() => {
    if (compaction.error) Alert.alert(uiText('Could not compact context'), compaction.error)
  }, [compaction.error])
  const compactActions: HeaderAction[] =
    task.sessionId && !task.archived
      ? [
          {
            label: uiText('Compact agent context'),
            group: 'Advanced',
            icon: 'collapse',
            overflow: true,
            disabled:
              !connected || task.status === 'running' || !!task.queue?.length || compaction.busy,
            onPress: () =>
              compaction.act(() => callEffect('/api/tasks/compact', { id: task.id }, responses.ok)),
          },
        ]
      : []
  const handoff = useAction()
  useEffect(() => {
    if (!handoff.error) return
    const id = handoff.blockingTaskId
    const computer = runtimeRef.current
    const other = id && computer.snapshot?.workspace.tasks.find((t) => t.id === id)
    Alert.alert(
      uiText('Could not move the task'),
      handoff.error,
      other
        ? [
            { text: uiText('Cancel'), style: 'cancel' },
            {
              text: uiText('Open thread'),
              onPress: () => navigate('tasks', other.id, computer.activeId ?? undefined),
            },
          ]
        : undefined,
    )
  }, [handoff.error, handoff.blockingTaskId])
  const inWorktree = task.execution === 'worktree'
  const repository = repositories?.find((repo) => repo.id === task.repositoryId)
  const displayProject = taskDisplayProject(task, repositories ?? [])
  const hasProject = !task.bot && !!displayProject && displayProject.kind !== 'scratch'
  const moveActions: HeaderAction[] =
    !task.bot &&
    !repository?.kind &&
    !canChangeTaskCheckout(task) &&
    !task.pullRequest &&
    !task.workItem
      ? [
          {
            group: 'Advanced',
            label: inWorktree
              ? uiText('Move to the project folder')
              : uiText('Move to its own worktree'),
            icon: 'changes',
            overflow: true,
            disabled: !connected || handoff.busy || task.status === 'running',
            onPress: () =>
              Alert.alert(
                inWorktree
                  ? uiText('Move to the project folder?')
                  : uiText('Move to its own worktree?'),
                inWorktree
                  ? uiText(
                      'The project folder switches to this task’s branch and its worktree is removed. The task’s uncommitted changes come along. The project folder must have no uncommitted changes.',
                    )
                  : uiText(
                      'A new worktree and branch are created from the project folder’s current branch. All uncommitted changes in the project folder move with this task.',
                    ),
                [
                  { text: uiText('Cancel'), style: 'cancel' },
                  {
                    text: uiText('Move task'),
                    onPress: () =>
                      handoff.act(() =>
                        callEffect(
                          '/api/tasks/handoff',
                          { id: task.id, target: inWorktree ? 'main' : 'worktree' },
                          responses.ok,
                        ),
                      ),
                  },
                ],
              ),
          },
        ]
      : []
  const continueActions: HeaderAction[] =
    !task.bot && threadHandoffsSupported && task.status !== 'draft'
      ? [
          {
            label: uiText('Continue elsewhere'),
            group: 'Thread',
            icon: 'laptop',
            overflow: true,
            disabled: !connected || !!task.archivedAt || !!task.machineHandoff,
            onPress: () => {
              dismissComposerKeyboard()
              setContinuing('choose')
            },
          },
        ]
      : []
  const transferActions: HeaderAction[] =
    repository && repository.kind !== 'scratch'
      ? [
          {
            label: inWorktree
              ? uiText('Copy worktree to another machine')
              : uiText('Copy project checkout to another machine'),
            group: 'Project',
            icon: 'copy',
            overflow: true,
            disabled: !connected,
            onPress: () => {
              dismissComposerKeyboard()
              setTransferring(true)
            },
          },
        ]
      : []
  const branchActions: HeaderAction[] =
    !task.bot && branch
      ? [
          {
            label: uiText('Copy branch name'),
            group: 'Project',
            icon: 'copy',
            overflow: true,
            onPress: () => copied(branch),
          },
        ]
      : []
  const forkSourceActions: HeaderAction[] =
    task.forkedFrom && onOpenForkSource
      ? [
          {
            label: uiText('Forked from {value0}', { value0: task.forkedFrom.title }),
            group: 'Thread',
            icon: 'changes',
            overflow: true,
            onPress: () => {
              dismissComposerKeyboard()
              onOpenForkSource()
            },
          },
        ]
      : []
  const latestTurn = task.turns?.at(-1)
  const runtimeHost = runtimeComputerName({
    profile,
    snapshot: { runtimeHost: snapshotRuntimeHost ?? latestTurn?.runtimeHost },
  })
  const subtitle = task.bot?.role ?? projectDisplayName(displayProject, '')
  const loadingStatus = !renderLoading
    ? ''
    : connected
      ? uiText('Loading conversation…')
      : uiText('Offline')
  const [checkpoint, setCheckpoint] = useApplicationState('')
  const [checkpointPath, setCheckpointPath] = useApplicationState('')
  const [checkpointCheckoutId, setCheckpointCheckoutId] = useApplicationState('')
  const [reviewLine, setReviewLine] = useApplicationState<number | undefined>(undefined)
  /** The reply link that opened the Diff tab, for its Full file button. */
  const [reviewLink, setReviewLink] = useState('')
  const [fullFile, setFullFile] = useState('')
  const [reviewTab, setReviewTab] = useApplicationState<'diff' | 'findings'>('diff')
  const [terminalId, setTerminalId] = useApplicationState('')
  const openedNativeRoute = useRef('')
  useEffect(() => {
    const route = JSON.stringify([activeId, task.id, nativeAgentKey])
    if (!nativeAgentKey || openedNativeRoute.current === route) return
    const agent = task.subagents?.find(
      (agent) =>
        agent.source !== 'dovo' &&
        (nativeThreadKey(task.id, agent) === nativeAgentKey ||
          nativeFailureKey(task.id, agent) === nativeAgentKey),
    )
    if (!agent) return
    openedNativeRoute.current = route
    setNativeThread({ parentKey: JSON.stringify([activeId, task.id]), taskId: task.id, agent })
  }, [activeId, task.id, task.subagents, nativeAgentKey])
  const native =
    nativeThread?.parentKey === JSON.stringify([activeId, task.id]) ? nativeThread : undefined
  const nativeAgent = native && (nativeAgentFromSnapshot ?? native.agent)
  const car = useCarMode()
  const [pane, setPane] = useApplicationState<
    'chat' | 'diff' | 'files' | 'terminal' | 'browser' | 'devices' | 'agents'
  >('chat')
  // Keep Git controls reachable after committing, including push-only retries.
  const hasDiff = !!detailDraft.file || threadHasChanges(task, !!repository && !repository.kind)
  useEffect(() => {
    if (pane === 'diff' && !hasDiff) setPane('chat')
  }, [pane, hasDiff])
  const linkTarget = useRef({ task, path: repository?.path, hasDiff })
  linkTarget.current = { task, path: repository?.path, hasDiff }
  const openChangedFile = useCallback(
    (url: string) => {
      const { task, path, hasDiff } = linkTarget.current
      const change = hasDiff ? changedFileLink(url, task, path) : undefined
      if (!change) return undefined
      return () => {
        setReviewLink(url)
        setReviewTab('diff')
        setCheckpoint(change.turnId ?? '')
        setCheckpointPath(change.path)
        setCheckpointCheckoutId('')
        setReviewLine(change.line)
        setPane('diff')
      }
    },
    [
      setReviewTab,
      setCheckpoint,
      setCheckpointPath,
      setCheckpointCheckoutId,
      setReviewLine,
      setPane,
    ],
  )
  const [expandedPreview, setExpandedPreview] = useApplicationState(false)
  const detailWidth = inspector?.width ?? (panes.detailWidth || width)
  const compactToolbar = detailWidth < compactThreadToolbarWidth
  const inspectorWidth =
    !inspector && Platform.OS === 'android' && !car && detailWidth >= 760 * Math.max(1, fontScale)
      ? Math.min(520, Math.round(detailWidth * 0.46))
      : 0
  const [childThread, setChildThread] = useState<InspectedThreadTarget>()
  const fullChild = !!childThread && !inspectorWidth
  const openChild: OpenThreadInInspector = ({ params }) => {
    const owner = resolveThreadRuntime(params, profiles, runtimeRef.current.overviews)
    if (!inspectorWidth || !owner || (owner.id === activeId && params.taskId === task.id))
      return false
    dismissComposerKeyboard()
    setExpandedPreview(false)
    setNativeThread(undefined)
    setChildThread(params)
    return true
  }
  const closeChild = () => {
    dismissComposerKeyboard()
    setChildThread(undefined)
  }
  const inspectedPane =
    inspectorWidth > 0 &&
    !expandedPreview &&
    (pane === 'agents' || pane === 'browser' || pane === 'devices')
  const nativeInInspector = inspectorWidth > 0 && !!native && !!nativeAgent
  const sideInInspector = inspectorWidth > 0 && asking && !nativeInInspector
  const inspectorOpen =
    !!inspectorWidth && (inspectedPane || nativeInInspector || sideInInspector || !!childThread)
  const chatVisible = !fullChild && (pane === 'chat' || inspectorOpen)
  const fullNative = !!native && !nativeInInspector
  const [serverLink, setServerLink] = useState<{
    runtimeId: string | null
    taskId: string
    id: string
    url: string
  } | null>(null)
  const backToChat = () => {
    dismissComposerKeyboard()
    if (childThread) {
      setChildThread(undefined)
      return
    }
    setNativeThread(undefined)
    setAsking(false)
    setExpandedPreview(false)
    setPane('chat')
  }
  useEffect(() => {
    if (Platform.OS === 'android' && focused && childThread) {
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        setChildThread(undefined)
        return true
      })
      return () => back.remove()
    }
    if (Platform.OS !== 'android' || !focused || sideInInspector) return
    if (!nativeInInspector && (native || (pane !== 'diff' && !inspectedPane))) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (nativeInInspector) setNativeThread(undefined)
      else setPane('chat')
      return true
    })
    return () => back.remove()
  }, [focused, native, pane, inspectedPane, nativeInInspector, sideInInspector, childThread])
  const [linkingProjects, setLinkingProjects] = useApplicationState(false)
  const [renaming, setRenaming] = useApplicationState(false)
  const [calling, setCalling] = useState(false)
  const [botSettings, setBotSettings] = useState<
    'settings' | 'mcp' | 'skill' | 'memory' | 'routines'
  >()
  const [artifactsOpen, setArtifactsOpen] = useState(false)
  const [workspaceOpen, setWorkspaceOpen] = useState(false)
  const [sideChanges, setSideChanges] = useState(false)
  const [projectInfo, setProjectInfo] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [historyBrowsing, setHistoryBrowsing] = useState(false)
  // A blank draft is already a new thread, so the header offers no second one.
  const [blankDraft, setBlankDraft] = useState(true)
  // Navigation keeps screens mounted; thread info belongs only to this view.
  useEffect(() => {
    setProjectInfo(false)
    setWorkspaceOpen(false)
    setSideChanges(false)
  }, [focused, activeId, task.id, pane, native?.parentKey])
  useEffect(() => {
    setFindOpen(false)
  }, [focused, activeId, task.id, native?.parentKey])
  useEffect(() => {
    if (pane !== 'chat') setFindOpen(false)
  }, [pane])
  const [linkedPulls, setLinkedPulls] = useState(false)
  const [linkedPullUrl, setLinkedPullUrl] = useState<string | undefined>(undefined)
  const [threadBehavior, setThreadBehavior] = useState(false)
  const pulls = taskPullLinks(task)
  const lifecycle = useTaskLifecycle(task, undefined, onBack)
  const newSession = useAction()
  useEffect(() => {
    const error = lifecycle.error || newSession.error
    if (error) Alert.alert(uiText('Could not update thread'), error)
  }, [lifecycle.error, newSession.error])
  const viewed = useTaskViewed(
    task,
    !renderLoading && !native && pane === 'chat' && !linkingProjects && !renaming,
  )
  const nativeView = native && nativeAgent && (
    <NativeAgentThread
      key={`${native.parentKey}:${native.taskId}:${nativeAgent.provider}:${nativeAgent.sessionId}:${nativeAgent.id}`}
      taskId={native.taskId}
      agent={nativeAgent}
      parentTitle={task.title}
      onClose={() => setNativeThread(undefined)}
    />
  )
  const [directorSettingsOpen, setDirectorSettingsOpen] = useState(false)
  const [moveToDirectorOpen, setMoveToDirectorOpen] = useState(false)
  const [directorFocusDecisionKey, setDirectorFocusDecisionKey] = useState<string | undefined>(
    undefined,
  )
  const taskListUndo = useOptionalTaskListUndo()
  const activeDirectorChoices = useMemo(
    () =>
      !task.bot && !task.archivedAt && !task.replica && !isDirector(task)
        ? listActiveDirectors(
            runtimeRef.current.overviews,
            new Set([
              `${runtimeRef.current.snapshot?.runtimeId ?? activeId ?? 'local'}:${task.id}`,
              ...(activeId ? [`${activeId}:${task.id}`] : []),
            ]),
            [
              {
                runtimeId:
                  runtimeRef.current.snapshot?.runtimeId ??
                  profile?.connection.runtimeId ??
                  activeId ??
                  'local',
                profileId: activeId ?? undefined,
              },
            ],
          )
        : [],
    [task, activeId, snapshotRuntimeId, profile?.connection.runtimeId],
  )
  const sideChatNeedsAttention = useSideChatNeedsAttention(task.id)
  const pinnedAboveChat =
    task.bot?.state === 'paused' ||
    Boolean(directorWorkerClaim(task)) ||
    parentNavigation ||
    task.sideThread ||
    sideChatNeedsAttention ||
    (projectInfo && !car) ||
    viewed.error ||
    findOpen
  // Only an unobstructed conversation insets itself. The native thread has its own header.
  const scrollUnder = fullNative || (chatVisible && !inspectorOpen && !pinnedAboveChat)
  const chrome = useChromeInsets()
  const bodyChrome = useMemo(
    () => ({
      top: scrollUnder ? chrome.top + (task.bot && !fullNative ? avatarTitleInset : 0) : 0,
      bottom: chrome.bottom,
    }),
    [scrollUnder, chrome, task.bot, fullNative],
  )
  const selectWorkspacePane = useCallback(
    (nextPane: 'chat' | 'diff' | 'files' | 'terminal' | 'browser' | 'devices' | 'agents') => {
      dismissComposerKeyboard()
      setAsking(false)
      setChildThread(undefined)
      setNativeThread(undefined)
      setReviewLink('')
      setCheckpoint('')
      setExpandedPreview(false)
      if (nextPane === 'terminal') setTerminalId('')
      setPane(nextPane)
    },
    [setAsking, setCheckpoint, setExpandedPreview, setPane, setTerminalId],
  )
  const botWorkspace = useBotWorkspace({
    task,
    pane,
    onLiveView: (kind) => selectWorkspacePane(kind),
    onRoutines: () => setBotSettings('routines'),
    onWorkers: () => selectWorkspacePane('agents'),
  })
  const linkedProjectsCount = (task.pendingLinkedCheckouts ?? task.linkedCheckouts)?.length ?? 0
  const workspaceTiles: ThreadWorkspaceTile[] = [
    ...botWorkspace.tiles,
    ...(pane !== 'chat'
      ? [
          {
            id: 'chat',
            group: 'workspace' as const,
            label: uiText('Chat'),
            icon: 'chat' as const,
            onPress: () => selectWorkspacePane('chat'),
          },
        ]
      : []),
    {
      id: 'files',
      group: 'workspace',
      label: uiText('Files'),
      icon: 'folder',
      selected: pane === 'files',
      onPress: () => selectWorkspacePane('files'),
    },
    ...(!task.bot
      ? [
          {
            id: 'linked-projects',
            group: 'workspace' as const,
            label: uiText('Linked projects'),
            icon: 'projects' as const,
            badge: linkedProjectsCount > 0 ? String(linkedProjectsCount) : undefined,
            onPress: () => {
              dismissComposerKeyboard()
              setLinkingProjects(true)
            },
          },
        ]
      : []),
    ...(artifactsEnabled
      ? [
          {
            id: 'artifacts',
            group: 'workspace' as const,
            label: uiText('Artifacts'),
            icon: 'artifact' as const,
            onPress: () => setArtifactsOpen(true),
          },
        ]
      : []),
    ...(!task.bot
      ? [
          {
            id: 'agents',
            group: 'workspace' as const,
            label: isDirector(task) ? uiText('Crew') : uiText('Agents'),
            icon: 'agents' as const,
            badge:
              (task.subagents?.length ?? 0) + (task.captain?.attached?.length ?? 0) > 0
                ? String((task.subagents?.length ?? 0) + (task.captain?.attached?.length ?? 0))
                : undefined,
            selected: pane === 'agents',
            onPress: () => selectWorkspacePane('agents'),
          },
        ]
      : []),
    ...(task.messages.length > 0
      ? [
          {
            id: 'side-chats',
            group: 'workspace' as const,
            label: uiText('Side chats'),
            icon: 'tasks' as const,
            attention: sideChatNeedsAttention,
            disabled: !connected,
            onPress: () => {
              dismissComposerKeyboard()
              setAsking(true)
            },
          },
        ]
      : []),
    ...(!task.bot
      ? [
          {
            id: 'thread-info',
            group: 'workspace' as const,
            label: uiText('Thread info'),
            icon: 'info' as const,
            selected: projectInfo,
            onPress: () => {
              dismissComposerKeyboard()
              setProjectInfo(true)
            },
          },
        ]
      : []),
    ...(hasDiff
      ? [
          {
            id: 'diff',
            group: 'review' as const,
            label: uiText('Changes'),
            icon: 'changes' as const,
            badge: task.files.length > 0 ? String(task.files.length) : undefined,
            selected: pane === 'diff',
            onPress: () => selectWorkspacePane('diff'),
          },
        ]
      : []),
    ...(pulls.length > 0
      ? [
          {
            id: 'linked-pulls',
            group: 'review' as const,
            label: uiText('Linked PRs'),
            icon: 'pulls' as const,
            badge: String(pulls.length),
            onPress: () => {
              dismissComposerKeyboard()
              setLinkedPulls(true)
            },
          },
        ]
      : []),
    {
      id: 'terminal',
      group: 'previews',
      label: uiText('Terminal'),
      icon: 'terminal',
      selected: pane === 'terminal',
      onPress: () => selectWorkspacePane('terminal'),
    },
    {
      id: 'browser',
      group: 'previews',
      label: uiText('Browser'),
      icon: 'web',
      selected: pane === 'browser',
      onPress: () => selectWorkspacePane('browser'),
    },
    {
      id: 'devices',
      group: 'previews',
      label: uiText('Devices'),
      icon: 'device',
      selected: pane === 'devices',
      onPress: () => selectWorkspacePane('devices'),
    },
  ]
  return (
    <View style={styles.screen}>
      {fullNative && nativeView}
      <ScreenHeader
        title={task.title}
        scrollUnder={scrollUnder}
        titleMenu={!startup?.temporary && (task.bot ? 'avatar' : true)}
        titleMenuDisabled={!!renderLoading}
        titleMenuContext={[task.bot?.role, harness?.name, runtimeHost, task.bot && loadingStatus]
          .filter(Boolean)
          .join(' · ')}
        titleContent={
          startup?.temporary ? undefined : (
            <ThreadHeaderTitle
              bot={task.bot}
              botId={task.id}
              pinned={task.pinned}
              title={task.title}
              subtitle={subtitle}
              harness={harness}
              computer={runtimeHost}
              computerIcon={runtimeIcon}
              loadingStatus={loadingStatus}
              project={hasProject ? displayProject : undefined}
            />
          )
        }
        hidden={
          fullChild || fullNative || ((pane === 'browser' || pane === 'devices') && expandedPreview)
        }
        gestureEnabled={
          pane !== 'browser' &&
          pane !== 'devices' &&
          pane !== 'diff' &&
          !(pane === 'chat' && historyBrowsing)
        }
        onBack={
          pane === 'diff' || inspectorOpen
            ? backToChat
            : pane === 'browser' || pane === 'devices'
              ? onBack
              : undefined
        }
        leading={
          <HeaderBackButton onPress={pane === 'diff' || inspectorOpen ? backToChat : onBack} />
        }
        collapsedMenuGroups={['Project', 'Advanced']}
        buttons={
          startup?.temporary
            ? blankDraft
              ? []
              : [{ label: uiText('New thread'), icon: 'add', onPress: startup.onNewThread }]
            : (
                [
                  ...(pane !== 'chat'
                    ? [
                        {
                          label: uiText('Back to chat'),
                          icon: 'chat' as const,
                          group: 'Navigate',
                          overflow: compactToolbar || !!task.bot || car,
                          onPress: () => selectWorkspacePane('chat'),
                        },
                      ]
                    : hasDiff
                      ? [
                          {
                            label: uiText('Changes ({value0})', { value0: task.files.length }),
                            icon: 'changes' as const,
                            group: 'Navigate',
                            overflow: compactToolbar || !!task.bot || car,
                            onPress: () => selectWorkspacePane('diff'),
                          },
                        ]
                      : []),
                  {
                    label: uiText('Workspace'),
                    icon: 'stack' as const,
                    group: 'Navigate',
                    selected: workspaceOpen || (pane !== 'chat' && pane !== 'diff'),
                    overflow: car,
                    onPress: () => {
                      dismissComposerKeyboard()
                      setWorkspaceOpen(true)
                    },
                  },
                ] as HeaderAction[]
              )
                .concat(
                  [
                    ...(task.bot
                      ? [
                          {
                            label: uiText('Call'),
                            icon: 'phone' as const,
                            group: 'Tools',
                            onPress: () => setCalling(true),
                            disabled: !connected || task.bot.state !== 'active' || !!task.replica,
                            overflow: false,
                          },
                          ...(
                            [
                              ['settings', 'Settings', 'settings'],
                              ['mcp', 'MCP servers', 'mcp'],
                              ['skill', 'Skills', 'skill'],
                              ['memory', 'Memory', 'memory'],
                              ['routines', 'Routines', 'routines'],
                            ] as const
                          ).map(([section, label, icon]) => ({
                            label,
                            icon,
                            group: 'Tools',
                            overflow: true,
                            onPress: () => setBotSettings(section),
                          })),
                        ]
                      : []),
                    {
                      label: uiText('Thread info'),
                      group: 'Project',
                      icon: 'info',
                      overflow: compactToolbar || car || !hasProject,
                      selected: projectInfo,
                      onPress: () => {
                        dismissComposerKeyboard()
                        setProjectInfo(!projectInfo)
                      },
                    },
                    ...forkSourceActions,
                    {
                      label: task.bot ? uiText('Rename Bot') : uiText('Rename thread'),
                      group: 'Thread',
                      icon: 'edit',
                      overflow: true,
                      disabled: !connected,
                      onPress: () => setRenaming(true),
                    },
                    {
                      label: task.bot
                        ? task.pinned
                          ? uiText('Unpin Bot')
                          : uiText('Pin Bot')
                        : task.pinned
                          ? uiText('Unpin thread')
                          : uiText('Pin thread'),
                      group: 'Thread',
                      icon: task.pinned ? 'unpin' : 'pin',
                      overflow: true,
                      disabled: !lifecycle.enabled || lifecycle.busy,
                      onPress: lifecycle.togglePinned,
                    },
                    {
                      label: uiText('Search'),
                      group: 'Thread',
                      icon: 'search',
                      overflow: true,
                      selected: findOpen,
                      disabled: task.messages.length === 0,
                      onPress: () => {
                        if (pane !== 'chat') {
                          setPane('chat')
                          setFindOpen(true)
                        } else {
                          setFindOpen((open) => !open)
                        }
                      },
                    },
                    ...(copyStudioId ? [{ ...copyStudioId, group: 'Thread', overflow: true }] : []),
                    ...(!task.bot &&
                    !task.archivedAt &&
                    lifecycle.directorsSupported &&
                    (isDirector(task) || !directorWorkerClaim(task))
                      ? [
                          ...(isDirector(task)
                            ? [
                                {
                                  label: uiText('Director settings'),
                                  group: 'Thread',
                                  icon: 'settings' as const,
                                  overflow: true,
                                  onPress: () => setDirectorSettingsOpen(true),
                                },
                              ]
                            : []),
                          {
                            label: isDirector(task)
                              ? uiText('Stop being a Director')
                              : uiText('Promote to Director'),
                            group: 'Thread',
                            icon: 'agents' as const,
                            overflow: true,
                            disabled: !lifecycle.enabled || lifecycle.busy,
                            onPress: lifecycle.toggleCaptain,
                          },
                        ]
                      : []),
                    ...(!task.bot &&
                    !task.archivedAt &&
                    !task.replica &&
                    !isDirector(task) &&
                    activeDirectorChoices.length > 0
                      ? [
                          {
                            label: activeDirectorChoices.some((d) => d.takeoverSupported)
                              ? uiText('Move to Director')
                              : uiText('Watch in Director'),
                            group: 'Thread',
                            icon: 'agents' as const,
                            overflow: true,
                            disabled: !connected,
                            onPress: () => setMoveToDirectorOpen(true),
                          },
                        ]
                      : []),
                    ...(!task.bot
                      ? [
                          {
                            label: uiText('Regenerate title'),
                            group: 'Advanced',
                            icon: 'refresh' as const,
                            overflow: true,
                            disabled: !connected || newSession.busy || task.status === 'running',
                            onPress: () =>
                              newSession.act(() =>
                                callEffect(
                                  '/api/tasks/title',
                                  { taskId: task.id },
                                  generatedTitleSchema,
                                ).pipe(
                                  Effect.flatMap((generated) =>
                                    callEffect(
                                      '/api/workspace',
                                      {
                                        collection: 'tasks',
                                        id: task.id,
                                        changes: {
                                          title: { before: task.title, after: generated.title },
                                        },
                                      },
                                      workspacePatchResultSchema,
                                      'PATCH',
                                    ),
                                  ),
                                ),
                              ),
                          },
                          {
                            label: task.archived
                              ? uiText('Reopen thread')
                              : uiText('Settle thread'),
                            group: 'Thread',
                            icon: 'check' as const,
                            overflow: true,
                            disabled:
                              !lifecycle.enabled || lifecycle.busy || task.status === 'running',
                            onPress: lifecycle.toggleSettled,
                          },
                        ]
                      : []),
                    {
                      label: lifecycle.unread ? uiText('Mark as read') : uiText('Mark as unread'),
                      group: 'Thread',
                      icon: lifecycle.unread ? 'read' : 'unread',
                      overflow: true,
                      disabled: !lifecycle.readStateEnabled || lifecycle.busy,
                      onPress: lifecycle.toggleRead,
                    },
                    ...(!task.bot
                      ? [
                          {
                            label: task.snoozedUntil
                              ? uiText('Unsnooze thread')
                              : uiText('Snooze thread'),
                            group: 'Thread',
                            icon: 'snooze' as const,
                            overflow: true,
                            disabled: !lifecycle.enabled || lifecycle.busy || !!task.archivedAt,
                            onPress: () =>
                              task.snoozedUntil
                                ? lifecycle.snooze(null)
                                : chooseSnoozeDuration('Snooze thread', (until) =>
                                    lifecycle.snooze(until),
                                  ),
                          },
                          {
                            label: uiText('Auto-settle & auto-archive'),
                            group: 'Advanced',
                            icon: 'archive' as const,
                            overflow: true,
                            disabled: !connected,
                            onPress: () => setThreadBehavior(true),
                          },
                          {
                            label: task.archivedAt
                              ? uiText('Restore thread')
                              : uiText('Archive thread'),
                            group: 'Thread',
                            icon: 'archive' as const,
                            overflow: true,
                            disabled:
                              !lifecycle.enabled ||
                              lifecycle.busy ||
                              task.status === 'running' ||
                              (!!task.archivedAt && task.machineHandoff?.state === 'moved'),
                            onPress: lifecycle.toggleArchived,
                          },
                          {
                            label: uiText('Delete thread…'),
                            group: 'Delete',
                            destructive: true,
                            icon: 'trash' as const,
                            overflow: true,
                            disabled:
                              !lifecycle.enabled ||
                              lifecycle.busy ||
                              task.status === 'running' ||
                              task.machineHandoff?.state === 'preparing',
                            onPress: lifecycle.deleteThread,
                          },
                        ]
                      : []),
                    ...(task.sessionId
                      ? [
                          {
                            label: uiText('Start fresh agent session'),
                            group: 'Advanced',
                            icon: 'newChat' as const,
                            overflow: true,
                            disabled: !connected || newSession.busy || task.status === 'running',
                            onPress: () =>
                              newSession.act(() =>
                                callEffect('/api/tasks/new-session', { id: task.id }, responses.ok),
                              ),
                          },
                        ]
                      : []),
                    ...(!task.bot
                      ? [
                          {
                            label: uiText('Edit project instructions'),
                            group: 'Advanced',
                            icon: 'settings' as const,
                            overflow: true,
                            onPress: () => setEditingInstructions(true),
                          },
                          {
                            label: uiText('Project approval rules'),
                            group: 'Advanced',
                            icon: 'settings' as const,
                            overflow: true,
                            disabled: !task.repositoryId,
                            onPress: () => setEditingApprovalRules(true),
                          },
                        ]
                      : []),
                  ] satisfies HeaderAction[],
                  projectActions,
                  checkpointReview ? [checkpointReview] : [],
                  evidenceAction ? [evidenceAction] : [],
                  conversationActions,
                  compactActions,
                  branchActions,
                  worktreeActions,
                  moveActions,
                  transferActions,
                  continueActions,
                )
                .filter((action) => !task.bot || action.group !== 'Project')
                .sort((a, b) => {
                  const order = ['Tools', 'Navigate', 'Thread', 'Project', 'Advanced', 'Delete']
                  return order.indexOf(a.group ?? '') - order.indexOf(b.group ?? '')
                })
                .map((action) =>
                  renderLoading && !forkSourceActions.includes(action)
                    ? { ...action, disabled: true }
                    : action,
                )
        }
      />
      {scrollUnder && !fullNative && <StatusBarFade />}
      {!fullChild && !native && !expandedPreview && task.bot?.state === 'paused' && (
        <View
          style={{
            paddingHorizontal: 16,
            paddingVertical: 8,
            flexDirection: 'row',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <Text style={{ flex: 1 }}>
            {task.bot.role}
            {uiText(' · Paused. New messages stay queued until you resume.')}
          </Text>
        </View>
      )}
      {!fullChild && !native && !expandedPreview && <DirectorWorkerBar task={task} />}
      {!fullChild && !native && !expandedPreview && parentNavigation}
      {!fullChild && !native && !expandedPreview && task.sideThread && (
        <View style={inspector?.keyboardVisible ? { display: 'none' } : undefined}>
          <SideThreadActions
            task={task}
            onReview={() => setSideChanges(true)}
            onBringBack={inspector?.onBringBack}
          />
        </View>
      )}
      {!childThread && !native && !expandedPreview && (
        <SideChatAttention task={task} onOpenChild={openChild} />
      )}
      {sideChanges && !!task.sideThread && !native && (
        <SideThreadChanges
          key={`${activeId}:${task.id}`}
          taskId={task.id}
          onClose={() => setSideChanges(false)}
        />
      )}
      {calling && task.bot && (
        <BotCall
          key={`${activeId}:${connection?.address}:${connection?.token}:${task.id}`}
          task={task}
          onClose={() => setCalling(false)}
        />
      )}
      {botSettings && task.bot && (
        <Suspense fallback={<ActivityIndicator />}>
          <BotSettings
            task={task}
            initialSection={botSettings}
            onDeleted={onBack}
            onClose={() => setBotSettings(undefined)}
          />
        </Suspense>
      )}
      {projectInfo && !native && !task.bot && (
        <TaskProjectSheet
          key={`${activeId}:${task.id}`}
          inline={!car}
          task={task}
          scripts={projectActions}
          onShare={
            !task.example && !startup?.temporary && canShare
              ? () => {
                  dismissComposerKeyboard()
                  setProjectInfo(false)
                  setSharingTaskId(task.id)
                }
              : undefined
          }
          onBrowser={(url) => {
            setServerLink({ runtimeId: activeId, taskId: task.id, id: randomUUID(), url })
            setProjectInfo(false)
            setPane('browser')
          }}
          branchActions={[...branchActions, ...worktreeActions, ...moveActions, ...transferActions]}
          onClose={() => setProjectInfo(false)}
          onProjects={() => {
            setProjectInfo(false)
            setLinkingProjects(true)
          }}
          onAgents={() => {
            setPane('agents')
          }}
          onChanges={() => {
            setPane('diff')
          }}
          onPulls={(url) => {
            setLinkedPullUrl(url)
            setLinkedPulls(true)
          }}
        />
      )}
      {/* Offline and reconnect state lives in the floating pill above the composer. */}
      {viewed.error && !native && (
        <View
          style={[
            styles.row,
            {
              paddingHorizontal: 16,
              gap: 8,
              flexWrap: 'nowrap',
            },
          ]}
        >
          <Text
            style={[
              styles.muted,
              {
                flex: 1,
                fontSize: 12,
              },
            ]}
          >
            <InterfaceText>{'Couldn’t save read status.'}</InterfaceText>
          </Text>
          <Action secondary label={uiText('Retry')} disabled={viewed.busy} onPress={viewed.retry} />
        </View>
      )}
      <View
        style={{
          flex: 1,
          display: fullNative ? 'none' : 'flex',
          flexDirection: inspectorOpen ? 'row' : 'column',
        }}
      >
        <ChromeInsetsContext.Provider value={bodyChrome}>
          <ChangedFileContext.Provider value={openChangedFile}>
            <ConversationProvider
              key={task.id}
              task={task}
              temporary={startup?.temporary}
              historyLoaded={!renderLoading}
              visible={
                focused &&
                !fullNative &&
                chatVisible &&
                !projectInfo &&
                !linkingProjects &&
                !renaming &&
                (!asking || sideInInspector) &&
                !transferring &&
                !continuing &&
                !sharingTaskId &&
                !artifactsOpen &&
                !linkedPulls &&
                !threadBehavior &&
                !editingInstructions &&
                !editingApprovalRules
              }
              openTerminal={(id) => {
                setTerminalId(id)
                setPane('terminal')
              }}
              openCheckpoint={(id, path, checkoutId) => {
                setReviewLink('')
                setReviewLine(undefined)
                setReviewTab('diff')
                setCheckpointPath(path ?? '')
                setCheckpointCheckoutId(checkoutId ?? '')
                setCheckpoint(id)
                setPane('diff')
              }}
            >
              {!startup?.temporary && canShare && sharingTaskId === task.id && (
                <ThreadSharing onClose={() => setSharingTaskId(undefined)} />
              )}
              <View
                style={{
                  ...contentColumn.conversation,
                  flex: 1,
                  minWidth: 0,
                  display: chatVisible ? 'flex' : 'none',
                }}
              >
                {chatVisible && focused && findOpen && (
                  <ThreadFindBar
                    messages={task.messages}
                    onSelectMessage={(hit) => {
                      if (connection) requestMessageReveal(connection, task.id, hit.messageId)
                    }}
                    onClose={() => setFindOpen(false)}
                  />
                )}
                <Composer
                  onHistoryBrowsingChange={setHistoryBrowsing}
                  onBlankDraftChange={setBlankDraft}
                  onStartInBackground={startup?.onStartInBackground}
                  questionId={questionId}
                  secureInputActive={focused && pane === 'chat'}
                  directorFocusDecisionKey={directorFocusDecisionKey}
                  onClearDirectorFocusDecision={() => setDirectorFocusDecisionKey(undefined)}
                  floatOverContent
                  renderAbove={(setup, bottomInset) =>
                    renderLoading?.(bottomInset ?? 0) ?? (
                      <>
                        <Conversation
                          setup={setup}
                          bottomInset={bottomInset}
                          showFailure={!preparation?.failed}
                        >
                          {task.watchCounts?.pipelines ? (
                            <View style={{ paddingHorizontal: 16 }}>
                              <TaskPipelineProgress
                                key={task.id}
                                taskId={task.id}
                                active={pane === 'chat' && focused}
                              />
                            </View>
                          ) : null}
                          {preparation ? (
                            <PreparationProgress
                              preparation={preparation}
                              onRetry={
                                connected
                                  ? () =>
                                      retry.act(() =>
                                        callEffect('/api/tasks/run', { id: task.id }, responses.ok),
                                      )
                                  : undefined
                              }
                              retrying={retry.busy || !!task.activeRunId}
                              retryError={retry.error}
                            />
                          ) : null}
                          {(task.quotaContinuation || task.turns?.at(-1)?.quotaRetryAt) && (
                            <QuotaResumeNotice task={task} />
                          )}
                          <SpendPauseNotice task={task} />
                          {((chatVisible && focused && !task.replica) || parentLink) && (
                            <DelegationRelationBar
                              task={task}
                              link={parentLink}
                              promote={promoteThread}
                              onOpenParent={(parentId) =>
                                navigate('tasks', parentId, activeId ?? undefined)
                              }
                            />
                          )}
                          {chatVisible && focused && !task.replica && (
                            <>
                              <LockedUseNotice taskId={task.id} />
                              <WaitBarriersNotice taskId={task.id} />
                            </>
                          )}
                          {chatVisible && focused && !task.replica && task.raceId && (
                            <RaceBar task={task} raceId={task.raceId} />
                          )}
                          {chatVisible &&
                            focused &&
                            !task.replica &&
                            task.raceId &&
                            modelRaceComparisonSupported && <RaceComparison raceId={task.raceId} />}
                          {chatVisible &&
                            focused &&
                            !task.replica &&
                            !task.bot &&
                            !task.linkedCheckouts?.length &&
                            checkpointReviewSupported &&
                            connection &&
                            task.turns?.some((t) => t.checkpoint?.after) && (
                              <Suspense fallback={null}>
                                <CheckpointReview
                                  ref={setCheckpointReview}
                                  appSupported={checkpointAppSupported}
                                  teamSupported={engineeringTeamSupported}
                                  pythonSupported={checkpointPythonSupported}
                                  diagnosisSupported={checkpointDiagnosisSupported}
                                  auditSupported={checkpointAuditSupported}
                                  computers={runtimeRef.current.overviews}
                                  key={JSON.stringify([activeId, task.id])}
                                  taskId={task.id}
                                  connection={connection}
                                  artifacts={artifactsEnabled}
                                  onSelect={(id) => navigate('tasks', id, activeId ?? undefined)}
                                />
                              </Suspense>
                            )}
                          {chatVisible && focused && !task.replica && taskEvidenceSupported && (
                            <TaskEvidence
                              ref={setEvidenceAction}
                              key={task.id}
                              taskId={task.id}
                              version={JSON.stringify([
                                task.status,
                                latestTurn?.id,
                                task.proofSummary,
                              ])}
                            />
                          )}
                          {(budget.tokenExceeded || budget.timeExceeded) && (
                            <ThreadNotice
                              icon="info"
                              tone="warning"
                              message={uiText(
                                'Task budget reached · {value0} tokens · {value1} agent minutes. The agent can continue.',
                                {
                                  value0: budget.tokens ?? uiText('unknown'),
                                  value1: Math.round(budget.minutes),
                                },
                              )}
                            />
                          )}
                          {task.restartRecovery &&
                            task.status !== 'running' &&
                            !task.archived &&
                            !hasActiveRun && (
                              <ThreadNotice
                                icon="pause"
                                message={uiText('Interrupted')}
                                actions={[
                                  {
                                    label:
                                      task.runPhase === 'finalizing'
                                        ? uiText('Retry saving changes')
                                        : uiText('Resume task'),
                                    disabled: !connected || resume.busy,
                                    onPress: () =>
                                      resume.act(() =>
                                        callEffect(
                                          '/api/tasks/run',
                                          {
                                            id: task.id,
                                            ...(task.runPhase === 'finalizing'
                                              ? { saveOnly: true }
                                              : {}),
                                          },
                                          responses.ok,
                                        ),
                                      ),
                                  },
                                ]}
                                error={resume.error}
                              />
                            )}
                          {task.status === 'cancelled' &&
                            !task.archived &&
                            !task.restartRecovery && (
                              <ThreadNotice
                                icon="stop"
                                message={uiText('Stopped · {value0}', {
                                  value0: task.queue?.length
                                    ? uiText('{value0} queued messages ready', {
                                        value0: task.queue.length,
                                      })
                                    : uiText('continue with a follow-up'),
                                })}
                                actions={[
                                  {
                                    label: uiText('Continue'),
                                    disabled: !connected || resume.busy,
                                    onPress: () =>
                                      resume.act(() =>
                                        Effect.gen(function* () {
                                          if (!task.queue?.length)
                                            yield* callEffect(
                                              '/api/tasks/message',
                                              {
                                                id: task.id,
                                                messageId: randomUUID(),
                                                text: 'Continue from where you stopped.',
                                                attachmentIds: [],
                                              },
                                              responses.ok,
                                            )
                                          yield* callEffect(
                                            '/api/tasks/queue',
                                            { id: task.id, action: 'resume' },
                                            responses.ok,
                                          )
                                        }),
                                      ),
                                  },
                                ]}
                                error={resume.error}
                              />
                            )}
                          <CodeReviewCard
                            task={task}
                            onOpen={(finding) => {
                              setReviewLink('')
                              setCheckpoint('')
                              setCheckpointPath(finding?.path ?? '')
                              setReviewLine(finding?.line)
                              setReviewTab(finding ? 'diff' : 'findings')
                              setPane('diff')
                            }}
                          />
                          <ReviewFindings task={task} onOpen={() => setPane('diff')} />
                          <ReviewComments task={task} />
                          {!startup?.temporary && <InlineThreadSuggestions />}
                        </Conversation>
                      </>
                    )
                  }
                  key={task.id}
                  task={task}
                  onSelectRemote={startup?.temporary ? startup.onSelectRemote : undefined}
                  onAsk={(chatId) => {
                    if (chatId) setSelectedSideChat(chatId)
                    dismissComposerKeyboard()
                    setAsking(true)
                  }}
                />
              </View>
              {pane === 'files' && !inspectorOpen && !childThread && (
                <TaskFiles
                  key={`${activeId}:${task.id}`}
                  task={task}
                  draft={detailDraft.browsedFile}
                  onDraftChange={(draft) => setDraftField('browsedFile', draft)}
                  draftPersistence={draftPersistence}
                />
              )}
              <View
                style={
                  inspectorOpen
                    ? {
                        width: inspectorWidth,
                        minWidth: 0,
                        borderLeftWidth: 1,
                        borderLeftColor: colors.border,
                      }
                    : fullChild || (pane !== 'chat' && pane !== 'files')
                      ? { flex: 1, minWidth: 0 }
                      : undefined
                }
              >
                {childThread && (
                  <InlineScreenHeaderContext.Provider value>
                    <InspectedThread
                      key={JSON.stringify(childThread)}
                      target={childThread}
                      parentRuntimeId={activeId}
                      parentTaskId={task.id}
                      width={inspectorWidth || detailWidth}
                      onClose={closeChild}
                    />
                  </InlineScreenHeaderContext.Provider>
                )}
                {nativeInInspector && nativeView}
                {inspectedPane && !nativeInInspector && !sideInInspector && !childThread && (
                  <View style={{ alignSelf: 'flex-end', paddingHorizontal: 8 }}>
                    <Action secondary label={uiText('Close inspector')} onPress={backToChat} />
                  </View>
                )}
                {pane === 'agents' && !nativeInInspector && !sideInInspector && !childThread && (
                  <TaskAgents
                    key={task.id}
                    task={task}
                    onOpenChild={openChild}
                    onSelectDecision={(decisionKeyOrThreadId) => {
                      setDirectorFocusDecisionKey(decisionKeyOrThreadId)
                      setPane('chat')
                    }}
                    onOpenThread={(thread) => {
                      dismissComposerKeyboard()
                      setNativeThread({ ...thread, parentKey: JSON.stringify([activeId, task.id]) })
                    }}
                  />
                )}
                {asking && !childThread && (
                  <SideQuestion
                    inline={sideInInspector}
                    onOpenChild={openChild}
                    task={task}
                    selectedChatId={selectedSideChat}
                    drafts={detailDraft.sideChat}
                    draftPersistence={draftPersistence}
                    setDrafts={(update) =>
                      setDraftField(
                        'sideChat',
                        typeof update === 'function' ? update(detailDraft.sideChat) : update,
                      )
                    }
                    onClose={() => setAsking(false)}
                  />
                )}
                {pane === 'browser' && !nativeInInspector && !sideInInspector && !childThread && (
                  <BrowserPane
                    taskId={task.id}
                    openLink={
                      serverLink?.taskId === task.id && serverLink.runtimeId === activeId
                        ? serverLink
                        : undefined
                    }
                    onLinkOpened={() => setServerLink(null)}
                    expanded={expandedPreview}
                    onExpand={setExpandedPreview}
                  />
                )}
                {pane === 'devices' && !nativeInInspector && !sideInInspector && !childThread && (
                  <DevicesPane
                    taskId={task.id}
                    expanded={expandedPreview}
                    onExpand={setExpandedPreview}
                  />
                )}
                {pane === 'diff' && !inspectorOpen && !childThread && (
                  <TaskReview
                    onOpenThread={(id) => navigate('tasks', id, activeId ?? undefined)}
                    onFullFile={reviewLink ? () => setFullFile(reviewLink) : undefined}
                    initialCheckpoint={checkpoint}
                    initialPath={checkpointPath}
                    initialCheckoutId={checkpoint ? checkpointCheckoutId : ''}
                    initialLine={!checkpoint ? reviewLine : undefined}
                    initialTab={!checkpoint ? reviewTab : 'diff'}
                    edit={detailDraft.file}
                    onEditChange={(draft) => setDraftField('file', draft)}
                    draftPersistence={draftPersistence}
                  />
                )}
                {pane === 'terminal' && !inspectorOpen && !childThread && (
                  <TerminalPane
                    task={task}
                    selected={terminalId}
                    onSelect={setTerminalId}
                    visible={
                      focused &&
                      !native &&
                      !projectInfo &&
                      !linkingProjects &&
                      !renaming &&
                      !asking &&
                      !transferring &&
                      !continuing &&
                      !sharingTaskId &&
                      !artifactsOpen &&
                      !linkedPulls &&
                      !threadBehavior &&
                      !editingInstructions &&
                      !editingApprovalRules
                    }
                  />
                )}
              </View>
            </ConversationProvider>
          </ChangedFileContext.Provider>
        </ChromeInsetsContext.Provider>
      </View>
      {!!fullFile && (
        <RichFile
          key={fullFile}
          taskId={task.id}
          path={fullFile}
          label={markdownFileName(fullFile)}
          previewOnly
          onClose={() => setFullFile('')}
        />
      )}
      {transferring && repository && !task.bot && (
        <ProjectTransferDialog
          repository={repository}
          sourceTask={task}
          onClose={() => setTransferring(false)}
        />
      )}
      {continuing === 'choose' && (
        <ContinueElsewhere
          key={`${activeId}:${task.id}`}
          task={task}
          repository={repository}
          onMachine={() => setContinuing('machine')}
          onClose={() => setContinuing(null)}
        />
      )}
      {continuing === 'machine' && repository && (
        <ProjectTransferDialog
          key={`${activeId}:${task.id}`}
          repository={repository}
          sourceTask={task}
          continuation
          onClose={() => setContinuing(null)}
        />
      )}
      {workspaceOpen && !native && (
        <ThreadWorkspaceSheet
          tiles={workspaceTiles}
          subtitle={botWorkspace.subtitle}
          subtitleTone={botWorkspace.subtitleTone}
          onClose={() => setWorkspaceOpen(false)}
        />
      )}
      {botWorkspace.modals}
      {artifactsOpen && artifactsEnabled && (
        <ArtifactBrowser
          key={`${activeId}:${task.id}`}
          taskId={task.id}
          onClose={() => setArtifactsOpen(false)}
        />
      )}
      {linkedPulls && (
        <TaskLinkedPullSheet
          key={`${activeId}:${task.id}`}
          task={task}
          initialUrl={linkedPullUrl}
          onClose={() => {
            setLinkedPulls(false)
            setLinkedPullUrl(undefined)
          }}
        />
      )}
      {threadBehavior && !task.bot && (
        <TaskThreadBehavior
          key={`${activeId}:${task.id}`}
          task={task}
          onClose={() => setThreadBehavior(false)}
        />
      )}
      {linkingProjects && !task.bot && (
        <Sheet title={uiText('Linked projects')} onClose={() => setLinkingProjects(false)}>
          <LinkedProjects key={task.id} task={task} />
        </Sheet>
      )}
      {renaming && <RenameThread task={task} onClose={() => setRenaming(false)} />}
      {exportingMarkdown && (
        <MarkdownExportSheet
          key={JSON.stringify([activeId, task.id])}
          task={task}
          connection={profile?.connection}
          connected={connected}
          onClose={() => setExportingMarkdown(false)}
        />
      )}
      {editingInstructions && task.repositoryId && (
        <ProjectInstructions
          repositoryId={task.repositoryId}
          onClose={() => setEditingInstructions(false)}
        />
      )}
      {editingApprovalRules && task.repositoryId && (
        <ProjectApprovalRules
          repositoryId={task.repositoryId}
          onClose={() => setEditingApprovalRules(false)}
        />
      )}
      {directorSettingsOpen && isDirector(task) && (
        <DirectorSettingsSheet task={task} onClose={() => setDirectorSettingsOpen(false)} />
      )}
      {moveToDirectorOpen && (
        <MoveToDirectorSheet
          targets={[
            {
              runtimeId:
                runtimeRef.current.snapshot?.runtimeId ??
                profile?.connection.runtimeId ??
                activeId ??
                'local',
              profileId: activeId ?? undefined,
              threadId: task.id,
              title: task.title,
              alreadyClaimed: Boolean(directorWorkerClaim(task)),
            },
          ]}
          onCompleted={(undo) => {
            taskListUndo?.showCustomUndo(undo)
          }}
          onClose={() => setMoveToDirectorOpen(false)}
        />
      )}
    </View>
  )
}
