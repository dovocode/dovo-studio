import { DictationNotice } from './dictation-notice'
import {
  applicationShortcutLabel,
  matchesApplicationShortcut,
  readAppPreferences,
  responses,
  shortcutBinding,
  threadCommands,
  useStudioExtensions,
  extensionComponentVersion,
  studioExtensionPageTarget,
} from '@dovo/studio-core'
import {
  parseStudioLink,
  recordClientAction,
  reduceSettingsWindowNavigation,
  resolveTerminalBrowserOpen,
  STUDIO_TERMINAL_SCOPE,
} from '@dovo/protocol'
import { runtimeSyncStatus } from '@dovo/protocol'
import {
  appearanceSyncPayloadSchema,
  mutableArray,
  mutableStruct,
  threadHandoffEventSchema,
  type ThreadHandoffEvent,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { searchKnowledgeGlobal } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { studioThemeIds, type StudioThemeId } from '@dovo/studio-core/themes'
import { AppInterfaceLanguage } from './interface-language'
import { PreferenceSaveNotice } from './preference-save-notice'
import { previewUrl, browserLinkProfile } from '@dovo/protocol'
import { RemoteDesktopSharing } from './remote-desktop-sharing'
import { LockedUseIndicator } from './locked-use-indicator'
import { ExternalBrowserLinkChooser } from './external-browser-link-chooser'
import { BrowserMediaControls } from './browser-media-controls'
import {
  taskParentReference,
  resolveThreadRuntime,
  prepareRuntimeTask,
  workspacePatchResultSchema,
} from '@dovo/protocol'
import { StudioToolsBridge } from './studio-tools-bridge'
import { StudioPairedComputersBridge } from './studio-paired-computers-bridge'
import {
  resolveLinkTargets,
  type LinkTarget,
  type LinkOrigin,
  type LinkOptions,
} from '@dovo/studio-core/links'
import { configuredTaskHarness, decodeWorkTarget, encodeWorkTarget } from '@dovo/protocol'
import { useLinkChooser } from './link-chooser'
const PipelineLinkDialog = lazy(() =>
  import('./pipeline-link-dialog').then((module) => ({ default: module.PipelineLinkDialog })),
)
import { StudioDiffWorkerProvider } from '@dovo/studio-ui/diff-worker'
import { ApplicationStateProvider, useApplicationState } from '@dovo/studio-core/state'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import {
  buildAgentSkinPrompt,
  queueAgentPrompt,
  type StudioViewProps,
  updateAppPreferences,
  useAppPreferences,
  StudioHostProvider,
  SettingsTargetProvider,
  useOptionalSettingsTarget,
  WorkspaceProvider,
  useWorkspace,
  type StudioCommand,
  type StudioExtension,
  type StudioHostApi,
  type StudioNavigation,
  type StudioView,
  type StudioThreadReference,
} from '@dovo/studio-core'
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  ErrorBoundary,
  TooltipProvider,
  StudioConfirmationProvider,
  StudioToastProvider,
  SidebarHeaderLayout,
  HeaderFallback,
  HeaderMainSlot,
  useCompactLayout,
  useNavigationSidebar,
} from '@dovo/studio-ui'
import { SettingsNav } from './settings-nav'
import { useConfirmSettingsNavigation, WorkspaceDraftScope } from '@dovo/studio-core'
import { appSettingsExtension } from './app-extension'
import { useAppearance, type WindowColors } from './appearance'
import { LazySkinOverlay } from './lazy-skin-overlay'
import { OfflineOutboxDrawer } from './offline-outbox-drawer'
import { buildScopedPaletteCommands } from './workbench-federated-commands'
import { useSkinAudioRuntime } from './skin-audio-runtime'
import { useTaskNotifications, type NotificationTarget } from './task-notifications'
import { TaskNotificationNotice } from './task-notice'
import { createExtensionCatalog } from './extension-catalog'
import {
  navigationViewVisible,
  paletteCommands,
  paletteThreadDestination,
  serializeUnifiedWorkspaceHandoff,
  threadCommandDestination,
  UNIFIED_WORKSPACE_TABS_KEY,
  type UnifiedWorkspaceHandoffTab,
} from './navigation-commands'
import {
  desktopPinnedApps,
  knowledgeCommands,
  localToolCommands,
  pendingDecisionTotal,
} from './local-tool-commands'
import { ActivityBar, normalWorkspaceModes, visibleWorkspaceTarget } from './activity-bar'
import { EmbeddedViewsContext, RailViewsContext, visibleRailGroups } from './rail'
import type { InputPreviewBridge, DesktopUpdateBridge, DesktopUpdateState } from '@dovo/protocol'
const CommandPalette = lazy(() =>
  import('./command-palette').then((module) => ({ default: module.CommandPalette })),
)
const ShortcutsCheatsheetDialog = lazy(() =>
  import('./app-settings/shortcuts').then((module) => ({
    default: module.ShortcutsCheatsheetDialog,
  })),
)
const TaskLauncher = lazy(() =>
  import('./task-launcher').then((module) => ({ default: module.TaskLauncher })),
)
import { ReportProblem } from './report-problem/report-problem'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { TitleBar, type DesktopPlatform } from './title-bar'
import { useSelectedWorkspace, useWorkspaceLiveRef } from './workspace-selector'
import { workbenchDiagnosticContext } from './workbench-diagnostics'
import { pullReviewDraftScope } from '@dovo/studio-core/pull-code-review'
export type WorkbenchLocation =
  | { kind: 'section'; viewId: string; entityId?: string; settings?: string }
  | {
      kind: 'pull'
      pullTarget: NonNullable<StudioNavigation['pullTarget']>
      ownerScope: string
    }
  | ({
      kind: 'thread'
      threadId: string
    } & (
      | { runtimeIdentity: string; runtimeId?: never }
      | { runtimeId: string; runtimeIdentity?: never }
    ))

type WorkbenchHistory = {
  initial?: WorkbenchLocation
  write: (location: WorkbenchLocation, replace: boolean) => void
  listen: (travel: (location: WorkbenchLocation) => Promise<boolean>) => () => void
  back: () => boolean
}

type NavigationOptions = {
  replace?: boolean
  fromUrl?: boolean
  runtimeId?: string | null
  unifiedHandoff?: UnifiedWorkspaceHandoffTab | null
}

function readUnifiedTabsSnapshot(): string | null {
  try {
    return typeof sessionStorage === 'undefined'
      ? null
      : sessionStorage.getItem(UNIFIED_WORKSPACE_TABS_KEY)
  } catch {
    return null
  }
}

function writeUnifiedTabsSnapshot(raw: string | null | undefined) {
  if (raw === undefined) return
  try {
    if (typeof sessionStorage === 'undefined') return
    if (raw === null) sessionStorage.removeItem(UNIFIED_WORKSPACE_TABS_KEY)
    else sessionStorage.setItem(UNIFIED_WORKSPACE_TABS_KEY, raw)
  } catch {
    // Session storage is optional; Unified falls back to Home when unavailable.
  }
}

function NavigationSidebarObserver({
  onAvailableChange,
}: {
  onAvailableChange: (available: boolean) => void
}) {
  const available = useNavigationSidebar()?.collapsible ?? false
  useLayoutEffect(() => {
    onAvailableChange(available)
  }, [available, onAvailableChange])
  return null
}

type WorkbenchProps = {
  captureContent?: ReactNode
  threadWindow?: import('@dovo/protocol').ThreadWindowTarget
  settingsWindow?: import('@dovo/protocol').SettingsWindowTarget
  openSettingsWindow?: (target?: import('@dovo/protocol').SettingsWindowTarget) => Promise<void>
  onSettingsWindowNavigate?: (
    listener: (target: import('@dovo/protocol').SettingsWindowTarget) => void,
  ) => () => void
  popOutThread?: StudioHostApi['popOutThread']
  appInfo?: StudioHostApi['appInfo']
  extensions: readonly StudioExtension[]
  fileDrag?: StudioHostApi['fileDrag']
  repositoryOpener?: StudioHostApi['repositoryOpener']
  pickDirectory?: StudioHostApi['pickDirectory']
  browserWindowId?: string
  browserPageOnly?: boolean
  openBrowserWindow?: StudioHostApi['openBrowserWindow']
  onBrowserMediaChange?: StudioHostApi['onBrowserMediaChange']
  onBrowserWorkspaceFocus?: (listener: () => void) => () => void
  onBrowserPreviewInput?: StudioHostApi['onBrowserPreviewInput']
  defaultBrowser?: StudioHostApi['defaultBrowser']
  browser?: StudioHostApi['browser']
  browserFrames?: StudioHostApi['browserFrames']
  browserExtensions?: StudioHostApi['browserExtensions']
  browserStorage?: StudioHostApi['browserStorage']
  browserFolderSync?: StudioHostApi['browserFolderSync']
  onBrowserContextAction?: StudioHostApi['onBrowserContextAction']
  onBrowserWebMcpTools?: StudioHostApi['onBrowserWebMcpTools']
  onOpenLink?: (listener: (url: string) => void) => () => void
  openBrowserLink?: StudioHostApi['openBrowserLink']
  accountStorage?: StudioHostApi['accountStorage']
  openExternalLink?: StudioHostApi['openExternalLink']
  desktopPlatform?: DesktopPlatform
  inputPreview?: InputPreviewBridge
  taskLauncher?: StudioHostApi['taskLauncher']
  updates?: DesktopUpdateBridge
  /** Desktop only: paints the native title bar and caption buttons in the theme's colours. */
  windowColors?: (colors: WindowColors) => Promise<void>
  webHistory?: WorkbenchHistory
}
type ViewModule = { default: ComponentType<StudioViewProps> }
/** React.lazy remembers a rejected import forever, so one failed chunk fetch or activation
 * would disable the view until reload. Resolve to a retry screen that loads again on demand. */
function loadView(load: () => Promise<ViewModule>) {
  // Once a retry succeeds, later visits render the view instead of the failure screen.
  let loaded: ViewModule | undefined
  const retry = () =>
    load().then((module) => {
      loaded = module
      return module
    })
  return lazy(async (): Promise<ViewModule> => {
    try {
      return (loaded = await load())
    } catch (error) {
      return {
        default: (props) =>
          loaded ? (
            <loaded.default {...props} />
          ) : (
            <ViewLoadFailure load={retry} error={error} props={props} />
          ),
      }
    }
  })
}
function ViewLoadFailure({
  load,
  error,
  props,
}: {
  load: () => Promise<ViewModule>
  error: unknown
  props: StudioViewProps
}) {
  const [state, setState] = useState<{
    Loaded?: ComponentType<StudioViewProps>
    error: unknown
    busy: boolean
  }>({ error, busy: false })
  if (state.Loaded) return <state.Loaded {...props} />
  return (
    <div role="alert" className="m-6 space-y-3 rounded-lg border border-destructive/30 p-5">
      <h2>This view could not load</h2>
      <p className="text-xs text-muted-foreground">
        {state.error instanceof Error ? state.error.message : String(state.error)}
      </p>
      <Button
        size="sm"
        disabled={state.busy}
        onClick={() => {
          setState((current) => ({ ...current, busy: true }))
          void load().then(
            (module) => setState({ Loaded: module.default, error: null, busy: false }),
            (cause: unknown) => setState({ error: cause, busy: false }),
          )
        }}
      >
        Retry view
      </Button>
    </div>
  )
}
export function Workbench(props: WorkbenchProps) {
  return (
    <ErrorBoundary scope="app" diagnosticContext={{ surface: 'workbench providers' }}>
      <ApplicationStateProvider>
        <WorkspaceProvider runtimeId={props.threadWindow?.runtimeId}>
          <StudioConfirmationProvider>
            <StudioToastProvider>
              <SettingsTargetProvider>
                <TooltipProvider delayDuration={350}>
                  <WorkbenchErrorBoundary appInfo={props.appInfo}>
                    <StudioDiffWorkerProvider>
                      <AppInterfaceLanguage>
                        <WorkbenchContent {...props} />
                      </AppInterfaceLanguage>
                    </StudioDiffWorkerProvider>
                  </WorkbenchErrorBoundary>
                </TooltipProvider>
              </SettingsTargetProvider>
            </StudioToastProvider>
          </StudioConfirmationProvider>
        </WorkspaceProvider>
      </ApplicationStateProvider>
    </ErrorBoundary>
  )
}
const selectBoundaryDiagnostic = (store: ReturnType<typeof useWorkspace>) => {
  const entry = store.runtimes.find((runtime) => runtime.profile.id === store.activeRuntimeId)
  return {
    computerName: entry?.profile.name,
    runtimeVersion: entry?.snapshot?.releaseVersion,
  }
}

function WorkbenchErrorBoundary({
  children,
  appInfo,
}: {
  children: ReactNode
  appInfo: StudioHostApi['appInfo']
}) {
  const { computerName, runtimeVersion } = useSelectedWorkspace(selectBoundaryDiagnostic)
  const diagnosticContext = useMemo(
    () => ({
      ...workbenchDiagnosticContext(
        appInfo,
        typeof navigator === 'undefined' ? undefined : navigator.platform,
      ),
      computerName,
      runtimeVersion,
    }),
    [appInfo, computerName, runtimeVersion],
  )
  return (
    <ErrorBoundary scope="app" diagnosticContext={diagnosticContext}>
      {children}
    </ErrorBoundary>
  )
}
function WorkbenchContent({
  captureContent,
  extensions,
  threadWindow,
  settingsWindow,
  openSettingsWindow,
  onSettingsWindowNavigate,
  popOutThread,
  fileDrag,
  repositoryOpener,
  pickDirectory,
  browser,
  defaultBrowser,
  browserExtensions,
  browserStorage,
  browserFolderSync,
  onBrowserContextAction,
  onBrowserWebMcpTools,
  browserFrames,
  browserWindowId,
  browserPageOnly,
  openBrowserWindow,
  onBrowserWorkspaceFocus,
  onBrowserPreviewInput,
  onBrowserMediaChange,
  openBrowserLink,
  accountStorage,
  openExternalLink,
  onOpenLink,
  appInfo,
  desktopPlatform,
  updates,
  inputPreview,
  taskLauncher,
  windowColors,
  webHistory,
}: WorkbenchProps) {
  const uiText = useInterfaceText()

  const {
    botsOverviewEnabled,
    showIssues,
    showJira,
    browserWorkspaceEnabled,
    unifiedWorkspaceEnabled,
    browserProfiles,
    skin = 'none',
    skinAudio = false,
    customSkins = [],
    theme,
    themePalette,
    threadDensity,
    syncAppearanceAcrossDevices,
  } = useAppPreferences()
  const workspaceModes = { unifiedWorkspaceEnabled, browserWorkspaceEnabled }
  useAppearance(windowColors)
  useSkinAudioRuntime()
  const [update, setUpdate] = useState<DesktopUpdateState>({ status: 'idle' })
  useEffect(() => {
    if (!updates) return
    let active = true
    void updates
      .state()
      .then((state) => {
        if (active) setUpdate(state)
      })
      .catch(() => undefined)
    const unsubscribe = updates.subscribe((state) => {
      if (active) setUpdate(state)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [updates])
  // Start with a fresh composer; explicit navigation still opens existing threads.
  const [target, updateTarget] = useApplicationState<StudioNavigation>(() => {
    if (browserWindowId || threadWindow)
      return { viewId: browserWindowId ? 'browser' : 'tasks', entityId: threadWindow?.taskId }
    const views = extensions.flatMap((extension) => extension.views)
    const initialView =
      views.find((view) => !view.navigationGroup) ??
      views.find((view) => view.navigationGroup === 'settings')
    return visibleWorkspaceTarget({ viewId: initialView?.id ?? '' }, workspaceModes)
  })
  const [palette, setPalette] = useApplicationState(false)
  const [shortcutsCheatsheetOpen, setShortcutsCheatsheetOpen] = useState(false)
  const workspaceRef = useWorkspaceLiveRef()
  const selectWorkbenchWorkspace = useCallback(
    (store: ReturnType<typeof useWorkspace>) => {
      const { snapshot, workspace, runtimes } = store
      const targetTask =
        target.entityId && (target.viewId === 'tasks' || target.viewId === 'bots')
          ? workspace.tasks.find((task) => task.id === target.entityId)
          : undefined
      const pinnedPages = snapshot?.studioExtensionPinnedPages ?? []
      return {
        ready: store.ready,
        restoringConnection: store.restoringConnection,
        storageError: store.storageError,
        connected: store.connected,
        syncError: store.syncError,
        runtimeRegistry: store.runtimeRegistry,
        connection: store.connection,
        pendingSync: store.pendingSync,
        retrySync: store.retrySync,
        request: store.request,
        readRuntime: store.readRuntime,
        refreshRuntime: store.refreshRuntime,
        switchRuntime: store.switchRuntime,
        artifactsEnabled:
          snapshot?.artifactsEnabled === true ||
          runtimes.some((runtime) => runtime.snapshot?.artifactsEnabled === true),
        dashboardsEnabled:
          snapshot?.dashboardsSupported === true ||
          runtimes.some((runtime) => runtime.snapshot?.dashboardsSupported === true),
        studioExtensionsEnabled:
          snapshot?.studioExtensionsSupported === true ||
          runtimes.some((runtime) => runtime.snapshot?.studioExtensionsSupported === true),
        studioExtensionsSupported: snapshot?.studioExtensionsSupported === true,
        studioExtensionsRevision: snapshot?.studioExtensionsRevision,
        extensionCompVersion: extensionComponentVersion(snapshot),
        studioExtensionMarketplaceSupported: snapshot?.studioExtensionMarketplaceSupported === true,
        pinnedExtensionPagesKey: pinnedPages.length
          ? pinnedPages.map((p) => `${p.extensionId}:${p.pageId}:${p.title}`).join('|')
          : '',
        pinnedAppsKey: desktopPinnedApps(snapshot)
          .map((app) => `${app.id}:${app.name}`)
          .join('|'),
        decisionDeckEnabled:
          snapshot?.decisionDeckSupported === true ||
          runtimes.some((runtime) => runtime.snapshot?.decisionDeckSupported === true),
        pendingDecisions: pendingDecisionTotal(store),
        knowledgeSearchEnabled:
          store.connected &&
          snapshot?.knowledgeBrainSupported === true &&
          snapshot.knowledgeBrainGlobalSearchSupported === true,
        onlineCount: runtimes.filter((runtime) => runtime.connected).length,
        pendingSavedActions: runtimes.reduce(
          (sum, runtime) => sum + (store.mutationStatus?.(runtime.profile)?.pending ?? 0),
          0,
        ),
        degradedSyncCount: runtimes.filter(
          (runtime) =>
            runtime.connected &&
            runtimeSyncStatus(runtime.profile.connection) !== undefined &&
            runtimeSyncStatus(runtime.profile.connection) !== 'live',
        ).length,
        localOffline: runtimes.some(
          (runtime) =>
            !runtime.connected &&
            /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(
              runtime.profile.connection.address,
            ),
        ),
        needsDefaultsSetup: !!snapshot?.defaults && !configuredTaskHarness(snapshot.defaults),
        activeRuntimeIdentity: snapshot?.runtimeId,
        appearanceSyncSupported: snapshot?.appearanceSyncSupported === true,
        threadHandoffSupported: snapshot?.threadHandoffSupported === true,
        terminalBrowserOpenSupported: snapshot?.terminalBrowserOpenSupported === true,
        terminalBrowserOpensKey: snapshot?.terminalBrowserOpens?.length
          ? snapshot.terminalBrowserOpens.map((item) => item.id).join(',')
          : '',
        targetTaskMeta: targetTask
          ? JSON.stringify([
              targetTask.id,
              !!targetTask.bot,
              targetTask.delegation?.parentTaskId,
              targetTask.spawnParent?.threadId,
              targetTask.groupedParent?.threadId,
              targetTask.sideThread?.parentTaskId,
              targetTask.botMention?.sourceTaskId,
              targetTask.botConversation?.botId,
              targetTask.botJob?.botId,
            ])
          : '',
        paletteRuntimes: palette ? runtimes : null,
      }
    },
    [target.viewId, target.entityId, palette],
  )
  const {
    ready,
    restoringConnection,
    storageError,
    connected,
    syncError,
    runtimeRegistry,
    connection,
    pendingSync,
    retrySync,
    request,
    readRuntime,
    refreshRuntime,
    switchRuntime,
    artifactsEnabled,
    dashboardsEnabled,
    studioExtensionsEnabled,
    studioExtensionsSupported,
    studioExtensionsRevision,
    extensionCompVersion,
    studioExtensionMarketplaceSupported,
    pinnedExtensionPagesKey,
    pinnedAppsKey,
    decisionDeckEnabled,
    pendingDecisions,
    knowledgeSearchEnabled,
    onlineCount,
    pendingSavedActions,
    degradedSyncCount,
    localOffline,
    needsDefaultsSetup,
    activeRuntimeIdentity,
    appearanceSyncSupported,
    threadHandoffSupported,
    terminalBrowserOpenSupported,
    terminalBrowserOpensKey,
    targetTaskMeta,
  } = useSelectedWorkspace(selectWorkbenchWorkspace)
  const [switchError, setSwitchError] = useApplicationState('')
  const [switching, setSwitching] = useApplicationState(false)
  const [outboxOpen, setOutboxOpen] = useState(false)
  const [incomingHandoff, setIncomingHandoff] = useState<ThreadHandoffEvent | null>(null)
  const dismissedHandoffIds = useRef(new Set<string>())
  const lastSyncedAppearance = useRef('')
  const lastSyncedRuntime = useRef<string | null>(null)

  // #29: Opt-in Desktop appearance sync with paired runtime.
  useEffect(() => {
    if (!syncAppearanceAcrossDevices) {
      lastSyncedAppearance.current = ''
      lastSyncedRuntime.current = null
      return
    }
    const runtimeKey = activeRuntimeIdentity ?? null
    if (lastSyncedRuntime.current !== runtimeKey) {
      lastSyncedRuntime.current = runtimeKey
      lastSyncedAppearance.current = ''
    }
    if (!connected || !appearanceSyncSupported) return
    const key = `${theme}:${themePalette}:${threadDensity}`
    if (lastSyncedAppearance.current === key) return
    let cancelled = false
    const responseSchema = mutableStruct({
      appearance: Schema.NullOr(appearanceSyncPayloadSchema),
    })
    const payload =
      lastSyncedAppearance.current === ''
        ? {}
        : {
            theme,
            themePalette,
            threadDensity,
            updatedAt: new Date().toISOString(),
          }
    void request('/api/preferences/appearance-sync', payload, responseSchema)
      .then((res) => {
        if (cancelled) return
        if (res.appearance && lastSyncedAppearance.current === '') {
          const syncedPalette = (studioThemeIds as readonly string[]).includes(
            res.appearance.themePalette,
          )
            ? (res.appearance.themePalette as StudioThemeId)
            : themePalette
          lastSyncedAppearance.current = `${res.appearance.theme}:${syncedPalette}:${res.appearance.threadDensity}`
          if (
            res.appearance.theme !== theme ||
            syncedPalette !== themePalette ||
            res.appearance.threadDensity !== threadDensity
          ) {
            updateAppPreferences({
              theme: res.appearance.theme,
              themePalette: syncedPalette,
              threadDensity: res.appearance.threadDensity,
            })
          }
        } else {
          lastSyncedAppearance.current = key
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [
    syncAppearanceAcrossDevices,
    activeRuntimeIdentity,
    connected,
    appearanceSyncSupported,
    theme,
    themePalette,
    threadDensity,
    request,
  ])

  // #26: Surface recent incoming thread handoffs from paired devices.
  useEffect(() => {
    if (!connected || !threadHandoffSupported) return
    let cancelled = false
    const listSchema = mutableStruct({
      handoffs: mutableArray(threadHandoffEventSchema),
    })
    const check = () => {
      void request('/api/tasks/device-handoff', { action: 'list' }, listSchema)
        .then((res) => {
          if (cancelled) return
          const cutoff = Date.now() - 5 * 60_000
          const recent = res.handoffs.find(
            (item) =>
              !dismissedHandoffIds.current.has(item.id) &&
              item.taskId !== target.entityId &&
              Date.parse(item.createdAt) >= cutoff,
          )
          setIncomingHandoff(recent ?? null)
        })
        .catch(() => {})
    }
    check()
    const onFocus = () => check()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
    }
  }, [connected, threadHandoffSupported, request, target.entityId])
  const [settingsTarget, setSettingsTarget] = useApplicationState<StudioNavigation | null>(
    settingsWindow
      ? {
          viewId: settingsWindow.viewId || 'general',
          entityId: settingsWindow.entityId,
        }
      : null,
  )
  const settingsScopeTarget = useOptionalSettingsTarget()
  const settingsScopeTargetRef = useRef(settingsScopeTarget)
  settingsScopeTargetRef.current = settingsScopeTarget
  const settingsTrigger = useRef<HTMLElement | null>(null)
  const main = useRef<HTMLElement | null>(null)
  const confirmSettingsNavigation = useConfirmSettingsNavigation()
  // Confirmation changes with computer scope; host navigation always uses the current guard.
  const settingsConfirmation = useRef(confirmSettingsNavigation)
  settingsConfirmation.current = confirmSettingsNavigation
  const threadSelections = useRef(new Map<string | null, string>())
  const botSelections = useRef(new Map<string | null, string>())
  const settingsNavigation = useRef({ target, settingsTarget, extensions })
  settingsNavigation.current = { target, settingsTarget, extensions }
  const history = useRef<
    Array<{ target: StudioNavigation; runtimeId: string | null; unifiedState?: string | null }>
  >([])
  const forwardHistory = useRef<
    Array<{ target: StudioNavigation; runtimeId: string | null; unifiedState?: string | null }>
  >([])
  const closedViews = useRef<Array<{ target: StudioNavigation; runtimeId: string | null }>>([])
  const [sidebarAvailable, setSidebarAvailable] = useState(false)
  const sidebarAvailableRef = useRef(false)
  sidebarAvailableRef.current = sidebarAvailable
  const [workspaceSessionKey, setWorkspaceSessionKey] = useState(0)
  const navigationAttempt = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      navigationAttempt.current++
    }
  }, [])
  const taskNavigationGuard = useCallback(() => {
    const attempt = navigationAttempt.current
    return () => mounted.current && attempt === navigationAttempt.current
  }, [])
  const currentRuntime = useRef(runtimeRegistry.activeId)
  currentRuntime.current = runtimeRegistry.activeId
  const currentProfiles = useRef(runtimeRegistry.profiles)
  currentProfiles.current = runtimeRegistry.profiles
  const currentConnection = useRef(connection)
  currentConnection.current = connection
  const browserHistory = useRef(webHistory)
  browserHistory.current = webHistory
  const pullOwnerScope = useCallback((runtimeId: string) => {
    const profile = currentProfiles.current.find((candidate) => candidate.id === runtimeId)
    return pullReviewDraftScope(
      profile?.connection ??
        (runtimeId === currentRuntime.current ? currentConnection.current : null),
    )
  }, [])
  const [navigationKey, setNavigationKey] = useState(0)
  const [settingsNavigationKey, setSettingsNavigationKey] = useState(0)
  const canLeave = useCallback(
    (scope: 'settings' | 'all' = 'all') => settingsConfirmation.current(scope),
    [],
  )
  useEffect(() => {
    if (!settingsWindow || !settingsScopeTarget) return
    if (settingsWindow.environmentId !== undefined || settingsWindow.projectId !== undefined) {
      void settingsScopeTarget.setTarget({
        environmentId: settingsWindow.environmentId ?? settingsScopeTarget.target.environmentId,
        projectId: settingsWindow.projectId ?? settingsScopeTarget.target.projectId,
      })
    }
    // Apply initial scope target once when the dedicated Settings window mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!settingsWindow || !onSettingsWindowNavigate) return
    return onSettingsWindowNavigate((nextTarget) => {
      void (async () => {
        const allowDiscard = await canLeave('settings')
        if (!mounted.current) return
        const currentScope = settingsScopeTargetRef.current
        const currentNav = settingsNavigation.current.settingsTarget
        const transition = reduceSettingsWindowNavigation(
          {
            viewId: currentNav?.viewId || settingsWindow.viewId || 'general',
            entityId: currentNav?.entityId,
            environmentId: currentScope?.target.environmentId ?? '',
            projectId: currentScope?.target.projectId ?? '',
            dirty: !allowDiscard,
          },
          nextTarget,
          allowDiscard,
        )
        if (!transition.accepted) return
        if (
          currentScope &&
          (nextTarget.environmentId !== undefined || nextTarget.projectId !== undefined)
        ) {
          await currentScope.setTarget({
            environmentId: transition.state.environmentId,
            projectId: transition.state.projectId,
          })
        }
        const nav: StudioNavigation = {
          viewId: transition.state.viewId,
          entityId: transition.state.entityId,
        }
        settingsNavigation.current.settingsTarget = nav
        setSettingsTarget(nav)
        setSettingsNavigationKey((key) => key + 1)
      })()
    })
  }, [settingsWindow, onSettingsWindowNavigate, canLeave, setSettingsTarget])
  useEffect(() => {
    if (!settingsWindow) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'w' &&
        !event.defaultPrevented
      ) {
        event.preventDefault()
        window.close()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [settingsWindow])
  const isSettingsView = useCallback(
    (viewId: string) =>
      [appSettingsExtension, ...settingsNavigation.current.extensions].some((extension) =>
        extension.views.some((view) => view.navigationGroup === 'settings' && view.id === viewId),
      ),
    [],
  )
  const closeSettings = useCallback(async () => {
    const attempt = ++navigationAttempt.current
    if (!(await canLeave('settings')) || !mounted.current || attempt !== navigationAttempt.current)
      return false
    const closing = settingsNavigation.current.settingsTarget
    if (closing) {
      closedViews.current.push({ target: closing, runtimeId: currentRuntime.current })
      if (closedViews.current.length > 25) closedViews.current.shift()
    }
    settingsNavigation.current.settingsTarget = null
    setSettingsTarget(null)
    return true
  }, [canLeave, setSettingsTarget])
  const commitNavigation = useCallback(
    (next: StudioNavigation, options?: NavigationOptions) => {
      if (browserWindowId && next.viewId !== 'browser') return false
      recordClientAction('navigation', 'app')
      // Keep existing links to the former device-only PR page working.
      if (next.viewId === 'pull-request-settings')
        next = { ...next, viewId: 'pull-request-monitoring-settings' }
      const navigation = settingsNavigation.current
      const { target } = navigation
      if (isSettingsView(next.viewId)) {
        if (!settingsWindow && openSettingsWindow) {
          const currentScope = settingsScopeTargetRef.current
          void openSettingsWindow({
            viewId: next.viewId,
            entityId: next.entityId,
            environmentId: currentScope?.target.environmentId || undefined,
            projectId: currentScope?.target.projectId || undefined,
          })
          return true
        }
        if (!navigation.settingsTarget)
          settingsTrigger.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null
        navigation.settingsTarget = next
        setSettingsTarget(next)
        setSettingsNavigationKey((key) => key + 1)
        return true
      }
      const keepSettings = Boolean(
        options?.replace && !options?.fromUrl && target.viewId === next.viewId,
      )
      if (navigation.settingsTarget && !keepSettings) {
        navigation.settingsTarget = null
        setSettingsTarget(null)
      }
      const runtimeId =
        options?.runtimeId === undefined ? currentRuntime.current : options.runtimeId
      const profile = currentProfiles.current.find((profile) => profile.id === runtimeId)
      const preparedThreadId =
        next.viewId === 'tasks'
          ? next.entityId
          : next.viewId === 'workspace'
            ? next.threadConnection?.threadId
            : undefined
      if (preparedThreadId && profile) {
        prepareRuntimeTask(profile.connection, preparedThreadId)
      }
      const previousUnifiedState =
        options?.unifiedHandoff !== undefined ? readUnifiedTabsSnapshot() : undefined
      if (
        !browserHistory.current &&
        !options?.replace &&
        (target.viewId !== next.viewId ||
          target.entityId !== next.entityId ||
          JSON.stringify(target.pullTarget) !== JSON.stringify(next.pullTarget) ||
          JSON.stringify(target.automationTarget) !== JSON.stringify(next.automationTarget) ||
          JSON.stringify(target.threadConnection) !== JSON.stringify(next.threadConnection) ||
          options?.unifiedHandoff !== undefined)
      ) {
        history.current.push({
          target,
          runtimeId: currentRuntime.current,
          ...(previousUnifiedState !== undefined ? { unifiedState: previousUnifiedState } : {}),
        })
        if (history.current.length > 50) history.current.shift()
        forwardHistory.current.length = 0
      }
      if (options?.unifiedHandoff !== undefined) {
        writeUnifiedTabsSnapshot(serializeUnifiedWorkspaceHandoff(options.unifiedHandoff))
        if (target.viewId === 'workspace' && next.viewId === 'workspace') {
          setWorkspaceSessionKey((key) => key + 1)
        }
      }
      settingsNavigation.current.target = next
      updateTarget(next)
      setNavigationKey((key) => key + 1)
      if (!options?.fromUrl && browserHistory.current) {
        const runtimeIdentity =
          profile?.connection.runtimeId ??
          workspaceRef.current.runtimes.find((source) => source.profile.id === runtimeId)?.snapshot
            ?.runtimeId
        const owner = runtimeIdentity ? { runtimeIdentity } : runtimeId ? { runtimeId } : undefined
        const pullTarget = next.viewId === 'pulls' ? next.pullTarget : undefined
        const ownerScope = pullTarget && pullOwnerScope(pullTarget.runtimeId)
        const historyThreadId =
          next.viewId === 'tasks'
            ? next.entityId
            : next.viewId === 'workspace'
              ? next.threadConnection?.threadId
              : undefined
        const location: WorkbenchLocation =
          historyThreadId && owner
            ? { kind: 'thread', threadId: historyThreadId, ...owner }
            : pullTarget && ownerScope
              ? { kind: 'pull', pullTarget, ownerScope }
              : {
                  kind: 'section',
                  viewId: next.viewId,
                  ...(next.entityId ? { entityId: next.entityId } : {}),
                }
        browserHistory.current.write(location, options?.replace ?? false)
      }
      return true
    },
    [
      updateTarget,
      setSettingsTarget,
      browserWindowId,
      isSettingsView,
      pullOwnerScope,
      settingsWindow,
      openSettingsWindow,
    ],
  )
  const navigate = useCallback(
    async (next: StudioNavigation, options?: NavigationOptions) => {
      const keepSettings = Boolean(
        options?.replace &&
        !options?.fromUrl &&
        settingsNavigation.current.settingsTarget &&
        settingsNavigation.current.target.viewId === next.viewId,
      )
      if (keepSettings) return commitNavigation(next, options)
      const attempt = ++navigationAttempt.current
      const runtimeId = currentRuntime.current
      if (
        !(await canLeave(isSettingsView(next.viewId) ? 'settings' : 'all')) ||
        !mounted.current ||
        attempt !== navigationAttempt.current ||
        runtimeId !== currentRuntime.current
      )
        return false
      return commitNavigation(next, options)
    },
    [canLeave, commitNavigation, isSettingsView],
  )
  const goBack = useCallback(async () => {
    if (settingsNavigation.current.settingsTarget) {
      await closeSettings()
      return true
    }
    if (browserHistory.current) return browserHistory.current.back()
    const previous = history.current.at(-1)
    const attempt = ++navigationAttempt.current
    const runtimeId = currentRuntime.current
    if (!previous) return false
    if (
      !(await canLeave()) ||
      !mounted.current ||
      attempt !== navigationAttempt.current ||
      runtimeId !== currentRuntime.current
    )
      return true
    try {
      if (
        (previous.target.viewId === 'tasks' || previous.target.viewId === 'workspace') &&
        previous.runtimeId &&
        previous.runtimeId !== currentRuntime.current
      ) {
        const previousProfile = currentProfiles.current.find(
          (entry) => entry.id === previous.runtimeId,
        )
        const previousThreadId =
          previous.target.entityId ?? previous.target.threadConnection?.threadId
        if (previousProfile && previousThreadId)
          prepareRuntimeTask(previousProfile.connection, previousThreadId)
        await switchRuntime(previous.runtimeId)
      }
      if (!mounted.current || attempt !== navigationAttempt.current) return true
      const currentEntry = {
        target: settingsNavigation.current.target,
        runtimeId: currentRuntime.current,
        ...(previous.unifiedState !== undefined ? { unifiedState: readUnifiedTabsSnapshot() } : {}),
      }
      history.current.pop()
      forwardHistory.current.push(currentEntry)
      if (forwardHistory.current.length > 50) forwardHistory.current.shift()
      if (previous.unifiedState !== undefined) {
        writeUnifiedTabsSnapshot(previous.unifiedState)
        if (
          settingsNavigation.current.target.viewId === 'workspace' &&
          previous.target.viewId === 'workspace'
        ) {
          setWorkspaceSessionKey((key) => key + 1)
        }
      }
      settingsNavigation.current.target = previous.target
      updateTarget(previous.target)
      setNavigationKey((key) => key + 1)
      return true
    } catch (cause) {
      if (attempt === navigationAttempt.current)
        setSwitchError(cause instanceof Error ? cause.message : String(cause))
      return true
    }
  }, [canLeave, closeSettings, updateTarget, switchRuntime, setSwitchError])
  const goForward = useCallback(async () => {
    if (browserHistory.current) {
      window.history.forward()
      return true
    }
    const nextEntry = forwardHistory.current.at(-1)
    const attempt = ++navigationAttempt.current
    const runtimeId = currentRuntime.current
    if (!nextEntry) return false
    if (
      !(await canLeave()) ||
      !mounted.current ||
      attempt !== navigationAttempt.current ||
      runtimeId !== currentRuntime.current
    )
      return true
    try {
      if (
        (nextEntry.target.viewId === 'tasks' || nextEntry.target.viewId === 'workspace') &&
        nextEntry.runtimeId &&
        nextEntry.runtimeId !== currentRuntime.current
      ) {
        const nextProfile = currentProfiles.current.find(
          (entry) => entry.id === nextEntry.runtimeId,
        )
        const nextThreadId =
          nextEntry.target.entityId ?? nextEntry.target.threadConnection?.threadId
        if (nextProfile && nextThreadId) prepareRuntimeTask(nextProfile.connection, nextThreadId)
        await switchRuntime(nextEntry.runtimeId)
      }
      if (!mounted.current || attempt !== navigationAttempt.current) return true
      const currentEntry = {
        target: settingsNavigation.current.target,
        runtimeId: currentRuntime.current,
        ...(nextEntry.unifiedState !== undefined
          ? { unifiedState: readUnifiedTabsSnapshot() }
          : {}),
      }
      forwardHistory.current.pop()
      history.current.push(currentEntry)
      if (history.current.length > 50) history.current.shift()
      if (nextEntry.unifiedState !== undefined) {
        writeUnifiedTabsSnapshot(nextEntry.unifiedState)
        if (
          settingsNavigation.current.target.viewId === 'workspace' &&
          nextEntry.target.viewId === 'workspace'
        ) {
          setWorkspaceSessionKey((key) => key + 1)
        }
      }
      settingsNavigation.current.target = nextEntry.target
      updateTarget(nextEntry.target)
      setNavigationKey((key) => key + 1)
      return true
    } catch (cause) {
      if (attempt === navigationAttempt.current)
        setSwitchError(cause instanceof Error ? cause.message : String(cause))
      return true
    }
  }, [canLeave, updateTarget, switchRuntime, setSwitchError])
  const recordClosedView = useCallback((entry: StudioNavigation, runtimeId?: string | null) => {
    closedViews.current.push({
      target: entry,
      runtimeId: runtimeId === undefined ? currentRuntime.current : runtimeId,
    })
    if (closedViews.current.length > 25) closedViews.current.shift()
  }, [])
  const reopenClosedView = useCallback(async () => {
    const closed = closedViews.current.pop()
    if (!closed) return false
    const attempt = ++navigationAttempt.current
    const runtimeId = currentRuntime.current
    if (
      !(await canLeave()) ||
      !mounted.current ||
      attempt !== navigationAttempt.current ||
      runtimeId !== currentRuntime.current
    ) {
      closedViews.current.push(closed)
      return true
    }
    try {
      if (closed.runtimeId && closed.runtimeId !== currentRuntime.current) {
        await switchRuntime(closed.runtimeId)
      }
      if (!mounted.current || attempt !== navigationAttempt.current) return true
      return commitNavigation(closed.target, { runtimeId: closed.runtimeId })
    } catch (cause) {
      if (attempt === navigationAttempt.current)
        setSwitchError(cause instanceof Error ? cause.message : String(cause))
      return true
    }
  }, [canLeave, commitNavigation, setSwitchError, switchRuntime])
  // Moving between Separate and Unified transitions the main pane cleanly once Settings closes,
  // and returning from Unified to Separate restores the active thread on this computer.
  const previousUnifiedLayout = useRef(unifiedWorkspaceEnabled)
  const rawFallbackTarget =
    browserWindowId || threadWindow ? target : visibleWorkspaceTarget(target, workspaceModes)
  const fallbackTarget =
    rawFallbackTarget !== target &&
    rawFallbackTarget.viewId === 'tasks' &&
    !rawFallbackTarget.entityId
      ? {
          ...rawFallbackTarget,
          entityId: threadSelections.current.get(runtimeRegistry.activeId),
        }
      : rawFallbackTarget
  const settingsOpen = !!settingsTarget
  useEffect(() => {
    if (settingsOpen) return
    const switchedToUnified = !previousUnifiedLayout.current && unifiedWorkspaceEnabled
    previousUnifiedLayout.current = unifiedWorkspaceEnabled
    if (
      !browserWindowId &&
      !threadWindow &&
      switchedToUnified &&
      normalWorkspaceModes.has(target.viewId)
    ) {
      void navigate({ viewId: 'workspace' }, { replace: true })
      return
    }
    if (fallbackTarget !== target) void navigate(fallbackTarget, { replace: true })
  }, [
    unifiedWorkspaceEnabled,
    browserWorkspaceEnabled,
    fallbackTarget.viewId,
    fallbackTarget.entityId,
    target.viewId,
    settingsOpen,
    browserWindowId,
    threadWindow,
  ])
  const compact = useCompactLayout()
  const [collapsedSections, setCollapsedSections] = useApplicationState<Record<string, boolean>>({})
  const sidebarCollapsed =
    collapsedSections[target.viewId] ?? ((compact && target.viewId === 'tasks') || !!threadWindow)
  const setSidebarCollapsed = useCallback(
    (next: boolean | ((previous: boolean) => boolean)) => {
      setCollapsedSections((previous) => ({
        ...previous,
        [target.viewId]:
          typeof next === 'function'
            ? next(
                previous[target.viewId] ??
                  ((compact && target.viewId === 'tasks') || !!threadWindow),
              )
            : next,
      }))
    },
    [setCollapsedSections, target.viewId, compact, threadWindow],
  )
  const navigateSection = (viewId: string) => {
    const open = () =>
      navigate({
        viewId,
        entityId:
          viewId === 'tasks'
            ? threadSelections.current.get(runtimeRegistry.activeId)
            : viewId === 'bots'
              ? botSelections.current.get(runtimeRegistry.activeId)
              : undefined,
      })
    if (viewId === 'browser' && browser && !browserWindowId) {
      const attempt = ++navigationAttempt.current
      void browser({ action: 'focus-detached-browser', key: 'studio:browser:main' })
        .then((result) => {
          if (mounted.current && attempt === navigationAttempt.current && !result?.focusedWindowId)
            void open()
        })
        .catch((cause) => {
          if (mounted.current && attempt === navigationAttempt.current)
            setSwitchError(cause instanceof Error ? cause.message : String(cause))
        })
      return
    }
    void open()
  }
  // Section history is local to this session and computer; explicit navigation
  // to a fresh composer still clears it. Ignore an old computer's pending target.
  useEffect(() => {
    if (target.viewId !== 'tasks' && target.viewId !== 'bots') return
    const selections = target.viewId === 'bots' ? botSelections.current : threadSelections.current
    const tasks = workspaceRef.current.workspace.tasks
    if (!target.entityId) selections.delete(runtimeRegistry.activeId)
    else if (
      tasks.some((task) => task.id === target.entityId && (target.viewId !== 'bots' || task.bot))
    )
      selections.set(runtimeRegistry.activeId, target.entityId)
    if (target.entityId && tasks.some((task) => task.id === target.entityId && task.bot))
      botSelections.current.set(runtimeRegistry.activeId, target.entityId)
  }, [target, runtimeRegistry.activeId, targetTaskMeta, workspaceRef])
  const openNotification = useCallback(
    (destination: NotificationTarget | (StudioNavigation & { runtimeId: string })) => {
      const attempt = ++navigationAttempt.current
      setSwitchError('')
      const runtimeId = currentRuntime.current
      void (async () => {
        if (
          !(await canLeave()) ||
          !mounted.current ||
          attempt !== navigationAttempt.current ||
          runtimeId !== currentRuntime.current
        )
          return
        if (destination.runtimeId !== currentRuntime.current)
          await switchRuntime(destination.runtimeId)
        if (!mounted.current || attempt !== navigationAttempt.current) return
        if (
          destination.viewId === 'tasks' &&
          destination.entityId &&
          readAppPreferences().unifiedWorkspaceEnabled &&
          !browserWindowId &&
          !threadWindow
        ) {
          threadSelections.current.set(destination.runtimeId, destination.entityId)
          commitNavigation(
            {
              viewId: 'workspace',
              threadRequest: destination.threadRequest,
              threadConnection: {
                runtimeId: destination.runtimeId,
                threadId: destination.entityId,
                title: 'Thread',
                threadRequest: destination.threadRequest,
              },
            },
            {
              runtimeId: destination.runtimeId,
              unifiedHandoff: {
                kind: 'thread',
                runtimeId: destination.runtimeId,
                id: destination.entityId,
              },
            },
          )
          return
        }
        commitNavigation(
          {
            viewId: destination.viewId,
            entityId: destination.entityId,
            threadRequest: destination.threadRequest,
          },
          { runtimeId: destination.runtimeId },
        )
      })().catch((error: unknown) => {
        if (attempt === navigationAttempt.current)
          setSwitchError(error instanceof Error ? error.message : String(error))
      })
    },
    [canLeave, switchRuntime, commitNavigation, setSwitchError],
  )
  const openThread = useCallback(
    async (
      destination: StudioThreadReference & { parent?: StudioThreadReference },
      fromUrl = false,
    ) => {
      if (browserWindowId) {
        if (!popOutThread || !destination.runtimeId) {
          setSwitchError('Open this draft in the main Studio window.')
          return false
        }
        void popOutThread({
          runtimeId: destination.runtimeId,
          taskId: destination.threadId,
          title: destination.title,
        }).catch((cause: unknown) => setSwitchError(String(cause)))
        return true
      }
      const attempt = ++navigationAttempt.current
      const capturedRuntime = currentRuntime.current
      if (
        !(await canLeave()) ||
        !mounted.current ||
        attempt !== navigationAttempt.current ||
        capturedRuntime !== currentRuntime.current
      )
        return false
      const previous = {
        target: settingsNavigation.current.target,
        runtimeId: currentRuntime.current,
      }
      const live = workspaceRef.current
      const runtimes = live.runtimes
      const activeIdentity = live.snapshot?.runtimeId
      setSwitchError('')
      const profile = resolveThreadRuntime(destination, currentProfiles.current, runtimes)
      // A direct local connection may have no saved profile, but still has a stable identity.
      const local =
        destination.runtimeId === null &&
        currentRuntime.current === null &&
        (!destination.runtimeIdentity || destination.runtimeIdentity === activeIdentity)
      if (!profile && !local) {
        commitNavigation({ viewId: 'runtime', threadConnection: destination })
        return true
      }
      const runtimeId = profile?.id ?? null
      try {
        if (profile && destination.threadId)
          prepareRuntimeTask(profile.connection, destination.threadId)
        if (runtimeId !== currentRuntime.current) {
          if (!runtimeId) throw new Error('The parent computer is no longer available')
          await switchRuntime(runtimeId)
        }
        if (!mounted.current || attempt !== navigationAttempt.current) return false
        const useUnified =
          readAppPreferences().unifiedWorkspaceEnabled && !browserWindowId && !threadWindow
        if (!browserHistory.current) {
          history.current.push({
            ...previous,
            ...(useUnified && runtimeId ? { unifiedState: readUnifiedTabsSnapshot() } : {}),
          })
          if (history.current.length > 50) history.current.shift()
        }
        if (useUnified) {
          if (destination.threadId) threadSelections.current.set(runtimeId, destination.threadId)
          return commitNavigation(
            {
              viewId: 'workspace',
              messageId: destination.messageId,
              threadParent: destination.parent,
              nativeAgentKey: destination.nativeAgentKey,
              threadRequest: destination.threadRequest,
              threadConnection: destination,
            },
            {
              replace: true,
              fromUrl,
              runtimeId,
              ...(runtimeId
                ? {
                    unifiedHandoff: {
                      kind: 'thread',
                      runtimeId,
                      id: destination.threadId,
                    },
                  }
                : {}),
            },
          )
        }
        return commitNavigation(
          {
            viewId: 'tasks',
            entityId: destination.threadId,
            messageId: destination.messageId,
            threadParent: destination.parent,
            nativeAgentKey: destination.nativeAgentKey,
            threadRequest: destination.threadRequest,
          },
          { replace: !browserHistory.current || fromUrl, fromUrl, runtimeId },
        )
      } catch (error) {
        if (attempt === navigationAttempt.current)
          setSwitchError(error instanceof Error ? error.message : String(error))
        return false
      }
    },
    [canLeave, switchRuntime, commitNavigation, setSwitchError, browserWindowId, popOutThread],
  )
  const travel = useCallback(
    (location: WorkbenchLocation) => {
      const options = { replace: true, fromUrl: true }
      if (location.kind === 'section') {
        if (location.settings) {
          return navigate({ viewId: location.settings, entityId: location.entityId }, options)
        }
        return navigate(
          location.viewId === 'pulls'
            ? { viewId: 'pulls', pullTarget: null }
            : {
                viewId: location.viewId,
                ...(location.entityId ? { entityId: location.entityId } : {}),
              },
          options,
        )
      }
      if (location.kind === 'pull') {
        const { pullTarget } = location
        return navigate(
          pullOwnerScope(pullTarget.runtimeId) === location.ownerScope
            ? { viewId: 'pulls', entityId: pullTarget.url, pullTarget }
            : { viewId: 'pulls', pullTarget: null },
          options,
        )
      }
      return openThread(
        {
          threadId: location.threadId,
          runtimeId: location.runtimeId ?? null,
          runtimeIdentity: location.runtimeIdentity,
          title: 'this thread',
        },
        true,
      )
    },
    [navigate, openThread, pullOwnerScope],
  )
  useEffect(() => {
    if (!ready || restoringConnection || !webHistory) return
    return webHistory.listen(travel)
  }, [ready, restoringConnection, webHistory, travel])
  const didOpenInitialLocation = useRef(false)
  useEffect(() => {
    if (!ready || restoringConnection || !webHistory?.initial || didOpenInitialLocation.current)
      return
    didOpenInitialLocation.current = true
    void travel(webHistory.initial)
  }, [ready, restoringConnection, webHistory, travel])
  const [pipelinePreview, setPipelinePreview] = useState<LinkTarget | null>(null)
  const navigateLinkTarget = (destination: LinkTarget) => {
    if (destination.kind === 'pull') {
      void navigate({
        viewId: 'pulls',
        entityId: destination.navigationUrl,
        pullTarget: {
          runtimeId: destination.runtimeId,
          repositoryId: destination.repositoryId,
          number: destination.number,
          url: destination.navigationUrl,
          tab: destination.tab,
          fragment: destination.fragment,
        },
      })
    } else
      void navigate({
        viewId:
          destination.kind === 'pipeline'
            ? 'pipelines'
            : destination.kind === 'jira'
              ? 'jira'
              : 'issues',
        entityId: encodeWorkTarget({
          runtimeId: destination.runtimeId,
          repositoryId: destination.repositoryId,
          jiraSourceId: destination.jiraSourceId,
          id: destination.itemId,
          url: destination.url,
        }),
      })
  }
  const openLinkTarget = (destination: LinkTarget) => {
    if (destination.kind === 'pipeline') setPipelinePreview(destination)
    else navigateLinkTarget(destination)
  }
  const linkOrigin = (): LinkOrigin => {
    const integration = target.pullTarget ?? decodeWorkTarget(target.entityId)
    return {
      runtimeId: integration?.runtimeId ?? runtimeRegistry.activeId ?? undefined,
      repositoryId:
        integration?.repositoryId ??
        (target.viewId === 'tasks'
          ? workspaceRef.current.workspace.tasks.find((task) => task.id === target.entityId)
              ?.repositoryId
          : undefined),
      jiraSourceId:
        integration && 'jiraSourceId' in integration ? integration.jiraSourceId : undefined,
    }
  }
  const linkTargets = (url: string, origin: LinkOrigin) => {
    const live = workspaceRef.current
    return resolveLinkTargets(
      url,
      live.runtimes.map((entry) =>
        entry.profile.id === runtimeRegistry.activeId && live.snapshot
          ? { ...entry, snapshot: { ...live.snapshot, workspace: live.workspace } }
          : entry,
      ),
      origin,
    )
  }
  const openSharedBrowserLink = useCallback(
    async (url: string) => {
      const address = previewUrl(url)
      if (browser && !browserWindowId) {
        const focused = await browser({
          action: 'focus-detached-browser',
          key: 'studio:browser:main',
          url: address,
        })
        if (focused?.focusedWindowId) return
      }
      await navigate({ viewId: 'browser', entityId: address })
    },
    [browser, browserWindowId, navigate],
  )
  const browserLinkTarget = useRef(openBrowserLink)
  browserLinkTarget.current =
    browserWorkspaceEnabled &&
    extensions.some((extension) => extension.views.some((view) => view.id === 'browser'))
      ? openSharedBrowserLink
      : openBrowserLink
  const browserLink = useCallback(async (url: string) => {
    const handler = browserLinkTarget.current
    if (handler) await handler(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }, [])
  const handledTerminalBrowserOpens = useRef<Set<string>>(new Set())
  useEffect(() => {
    const opens = workspaceRef.current.snapshot?.terminalBrowserOpens
    if (!opens?.length || !terminalBrowserOpenSupported) return
    for (const item of opens) {
      if (handledTerminalBrowserOpens.current.has(item.id)) continue
      handledTerminalBrowserOpens.current.add(item.id)
      const routed = resolveTerminalBrowserOpen({
        rawUrl: item.url,
        hasBrowserWorkspace: browserWorkspaceEnabled,
      })
      if (routed.route !== 'reject' && routed.url) {
        if (routed.route === 'thread-browser') {
          void browserLink(routed.url)
        } else if (openExternalLink) {
          void openExternalLink(routed.url)
        } else {
          window.open(routed.url, '_blank', 'noopener,noreferrer')
        }
      }
      void request('/api/terminals/browser-open/ack', { id: item.id }, responses.ok).catch(
        () => undefined,
      )
    }
  }, [
    terminalBrowserOpensKey,
    terminalBrowserOpenSupported,
    browserWorkspaceEnabled,
    browserLink,
    openExternalLink,
    request,
  ])
  const {
    openLink: chooseLink,
    getLinkActions,
    cancel: cancelLink,
    dialog: linkDialog,
  } = useLinkChooser({
    origin: linkOrigin,
    targets: linkTargets,
    details: openLinkTarget,
    browser: browserLink,
    external: (url) =>
      openExternalLink ? openExternalLink(url) : window.open(url, '_blank', 'noopener,noreferrer'),
    onError: (cause) => setSwitchError(cause instanceof Error ? cause.message : String(cause)),
  })
  const linkRouting = useRef({
    browser,
    browserWorkspaceEnabled,
    browserProfiles,
    chooseLink,
    linkOrigin,
    linkTargets,
  })
  linkRouting.current = {
    browser,
    browserWorkspaceEnabled,
    browserProfiles,
    chooseLink,
    linkOrigin,
    linkTargets,
  }
  const openLink = useCallback(
    (url: string, options?: LinkOptions) => {
      const {
        browser,
        browserWorkspaceEnabled,
        browserProfiles,
        chooseLink,
        linkOrigin,
        linkTargets,
      } = linkRouting.current
      const origin = { ...linkOrigin(), ...options?.origin }
      const pipelines = linkTargets(url, origin).filter((target) => target.kind === 'pipeline')
      if (!options?.actions?.length && !options?.signal?.aborted && pipelines.length === 1) {
        setPipelinePreview(pipelines[0])
        return
      }
      if (
        browser &&
        browserWorkspaceEnabled &&
        !options?.browser &&
        browserLinkProfile(url, browserProfiles)
      ) {
        void openSharedBrowserLink(url).catch((cause) => setSwitchError(String(cause)))
        return
      }
      chooseLink(url, options)
    },
    [openSharedBrowserLink],
  )
  useEffect(() => {
    cancelLink()
    setPipelinePreview(null)
  }, [navigationKey, runtimeRegistry.activeId, cancelLink])
  useEffect(() => (!browser ? onOpenLink?.(openLink) : undefined), [onOpenLink, openLink, browser])
  useEffect(
    () =>
      onBrowserWorkspaceFocus?.(() => {
        // The native browser is shared by Browser and Unified. Return to whichever
        // workspace hosts it, closing Settings if it is currently open over the app.
        const { settingsTarget, target } = settingsNavigation.current
        if (!settingsTarget && (target.viewId === 'workspace' || target.viewId === 'browser'))
          return
        if (unifiedWorkspaceEnabled) {
          void navigate({ viewId: 'workspace' })
          return
        }
        if (!browserWorkspaceEnabled) updateAppPreferences({ browserWorkspaceEnabled: true })
        void navigate({ viewId: 'browser' })
      }),
    [onBrowserWorkspaceFocus, navigate, browserWorkspaceEnabled, unifiedWorkspaceEnabled],
  )
  const linkContext = useRef({ origin: linkOrigin, targets: linkTargets, details: openLinkTarget })
  linkContext.current = { origin: linkOrigin, targets: linkTargets, details: openLinkTarget }
  const openResolvedLink = useCallback(
    (kind: 'pull' | 'pipeline', url: string, origin?: LinkOrigin) => {
      const context = linkContext.current
      const owner = { ...context.origin(), ...origin }
      const targets = context.targets(url, owner).filter((target) => target.kind === kind)
      if (!targets.length) return false
      if (targets.length === 1) context.details(targets[0])
      else openLink(url, { origin: owner })
      return true
    },
    [openLink],
  )
  const openPullLink = useCallback(
    (url: string, origin?: LinkOrigin) => openResolvedLink('pull', url, origin),
    [openResolvedLink],
  )
  const openPipelineLink = useCallback(
    (url: string, origin?: LinkOrigin) => openResolvedLink('pipeline', url, origin),
    [openResolvedLink],
  )
  const taskNotice = useTaskNotifications(
    openNotification,
    inputPreview,
    target.entityId && (target.viewId === 'tasks' || target.viewId === 'jobs')
      ? {
          runtimeId: runtimeRegistry.activeId ?? '',
          viewId: target.viewId,
          entityId: target.entityId,
        }
      : undefined,
    !threadWindow && !browserWindowId,
    target.viewId === 'browser',
  )
  const [browserIndicator, setBrowserIndicator] = useState<'unread' | 'attention'>()
  const sectionIndicators: Record<string, 'unread' | 'attention' | undefined> = {
    ...taskNotice.sectionIndicators,
    browser: browserIndicator,
  }
  const [launcherOpen, setLauncherOpen] = useState(false)
  useEffect(
    () => taskLauncher?.studio?.onQuery((q) => setLauncherOpen(q.mode === 'search')),
    [taskLauncher],
  )
  const extensionPalette = useStudioExtensions(
    request,
    (palette || launcherOpen) && connected && studioExtensionsSupported,
    runtimeRegistry.activeId,
    studioExtensionsRevision,
    extensionCompVersion,
  )
  const commands = useRef(new Map<string, StudioCommand>())
  const [commandVersion, refreshCommands] = useApplicationState(0)
  /** A command to run once its view mounts and registers it. */
  const [pendingCommand, setPendingCommand] = useState<{ viewId: string; id: string }>()
  const registerCommand = useCallback((command: StudioCommand) => {
    if (commands.current.has(command.id)) throw new Error(`Duplicate command: ${command.id}`)
    commands.current.set(command.id, command)
    refreshCommands((n) => n + 1)
    return () => {
      commands.current.delete(command.id)
      refreshCommands((n) => n + 1)
    }
  }, [])
  /** Runs a view's command, opening the view first when the command is not registered yet. */
  const runViewCommand = async (destination: StudioNavigation, id: string) => {
    const command = commands.current.get(id)
    if (command) return command.run()
    if (await navigate(destination)) setPendingCommand({ viewId: destination.viewId, id })
  }
  const detachBrowser = () => runViewCommand({ viewId: 'browser' }, 'browser.detach')
  useEffect(() => {
    if (!pendingCommand) return
    if (target.viewId !== pendingCommand.viewId) {
      setPendingCommand(undefined)
      return
    }
    const command = commands.current.get(pendingCommand.id)
    if (command) {
      setPendingCommand(undefined)
      command.run()
    }
  }, [pendingCommand, target.viewId, commandVersion])
  const api = useMemo<StudioHostApi>(
    () => ({
      navigate,
      goBack,
      goForward,
      recordClosedView,
      reopenClosedView,
      taskNavigationGuard,
      openThread,
      popOutThread,
      threadWindow: !!threadWindow,
      settingsWindow: !!settingsWindow,
      openSettingsWindow,
      registerCommand,
      fileDrag,
      repositoryOpener,
      pickDirectory,
      browser,
      browserFrames,
      defaultBrowser,
      browserExtensions,
      browserStorage,
      browserFolderSync,
      onBrowserContextAction,
      onBrowserWebMcpTools,
      onBrowserWorkspaceFocus,
      onBrowserPreviewInput,
      onBrowserMediaChange,
      browserWindowId,
      browserPageOnly,
      openBrowserWindow,
      openLink,
      getLinkActions,
      openBrowserLink: browserLink,
      accountStorage,
      openExternalLink,
      openPullLink,
      openPipelineLink,
      appInfo,
      updates,
      taskLauncher,
    }),
    [
      navigate,
      goBack,
      goForward,
      recordClosedView,
      reopenClosedView,
      taskNavigationGuard,
      openThread,
      popOutThread,
      threadWindow,
      settingsWindow,
      openSettingsWindow,
      registerCommand,
      fileDrag,
      repositoryOpener,
      pickDirectory,
      browser,
      browserFrames,
      defaultBrowser,
      browserExtensions,
      browserStorage,
      browserFolderSync,
      onBrowserContextAction,
      onBrowserWebMcpTools,
      onBrowserWorkspaceFocus,
      onBrowserPreviewInput,
      onBrowserMediaChange,
      browserWindowId,
      browserPageOnly,
      openBrowserWindow,
      openLink,
      getLinkActions,
      browserLink,
      accountStorage,
      openExternalLink,
      openPullLink,
      openPipelineLink,
      appInfo,
      updates,
      taskLauncher,
    ],
  )
  const catalog = useMemo(
    () => createExtensionCatalog([appSettingsExtension, ...extensions], api),
    [extensions, api],
  )
  const views = useMemo(
    () => new Map(catalog.views.map((view) => [view.id, loadView(view.load)])),
    [catalog],
  )
  // Delay disposal one microtask so StrictMode's setup/cleanup rehearsal does not kill a live host.
  const lifecycle = useRef(0)
  const currentCatalog = useRef(catalog)
  useEffect(() => {
    currentCatalog.current = catalog
    const generation = ++lifecycle.current
    return () => {
      queueMicrotask(() => {
        if (currentCatalog.current !== catalog || lifecycle.current === generation)
          void catalog.host.dispose().catch(console.error)
      })
    }
  }, [catalog])
  const railNavigation = useRef<{
    views: readonly StudioView[]
    navigateSection: (viewId: string) => void
  }>({ views: [], navigateSection })
  const standaloneWindow = Boolean(browserWindowId || threadWindow)
  const defaultUnifiedRuntimeId = useCallback(
    () => runtimeRegistry.activeId ?? workspaceRef.current.runtimes[0]?.profile.id ?? null,
    [runtimeRegistry.activeId, workspaceRef],
  )
  const clickMountedUnifiedButton = useCallback((selector: string) => {
    if (
      settingsNavigation.current.target.viewId !== 'workspace' ||
      settingsNavigation.current.settingsTarget
    )
      return false
    const button = main.current?.querySelector<HTMLButtonElement>(
      `section[aria-label="Unified workspace"] ${selector}`,
    )
    if (!button || button.disabled) return false
    button.click()
    return true
  }, [])
  const openWorkspaceHome = useCallback(() => {
    if (clickMountedUnifiedButton('button[aria-label="Workspace home"]')) return
    void navigate({ viewId: 'workspace' }, { unifiedHandoff: null })
  }, [clickMountedUnifiedButton, navigate])
  const openThreadCommand = useCallback(
    (id: string) => {
      const registered = commands.current.get(id)
      if (registered) {
        if (settingsNavigation.current.settingsTarget) {
          void closeSettings().then((closed) => {
            if (closed) commands.current.get(id)?.run()
          })
        } else {
          registered.run()
        }
        return
      }
      const activeUnified = readAppPreferences().unifiedWorkspaceEnabled && !standaloneWindow
      const selectedThread = threadSelections.current.get(runtimeRegistry.activeId)
      const destination = threadCommandDestination({
        commandId: id,
        newThreadId: threadCommands.newThread.id,
        unifiedWorkspaceEnabled: activeUnified,
        standaloneWindow,
        selectedThreadId: selectedThread,
        runtimeId: defaultUnifiedRuntimeId(),
      })
      if (destination.navigation.viewId === 'workspace') {
        const label = uiText('New thread')
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(label)
            : label.replace(/"/g, '\\"')
        if (clickMountedUnifiedButton(`button[aria-label="${escaped}"]`)) {
          if (id !== threadCommands.newThread.id) {
            setPendingCommand({ viewId: 'workspace', id })
          }
          return
        }
      }
      void (async () => {
        const navigated = await navigate(
          destination.navigation,
          destination.unifiedTab ? { unifiedHandoff: destination.unifiedTab } : undefined,
        )
        if (
          navigated &&
          (destination.navigation.viewId === 'tasks' || id !== threadCommands.newThread.id)
        ) {
          setPendingCommand({ viewId: destination.navigation.viewId, id })
        }
      })()
    },
    [
      closeSettings,
      standaloneWindow,
      runtimeRegistry.activeId,
      defaultUnifiedRuntimeId,
      uiText,
      clickMountedUnifiedButton,
      navigate,
    ],
  )
  const openThreadCommandRef = useRef(openThreadCommand)
  openThreadCommandRef.current = openThreadCommand
  const openPaletteThread = useCallback(
    (targetRuntimeId: string | null, threadId: string, title?: string) => {
      if (threadId) threadSelections.current.set(targetRuntimeId, threadId)
      const activeUnified = readAppPreferences().unifiedWorkspaceEnabled && !standaloneWindow
      const resolvedRuntimeId = targetRuntimeId ?? defaultUnifiedRuntimeId()
      const destination = paletteThreadDestination({
        unifiedWorkspaceEnabled: activeUnified,
        standaloneWindow,
        runtimeId: resolvedRuntimeId,
        threadId,
        title,
      })
      const go = () =>
        void navigate(
          destination.navigation,
          destination.unifiedTab ? { unifiedHandoff: destination.unifiedTab } : undefined,
        )
      if (targetRuntimeId && targetRuntimeId !== runtimeRegistry.activeId) {
        void switchRuntime(targetRuntimeId).then(go)
      } else {
        go()
      }
    },
    [standaloneWindow, defaultUnifiedRuntimeId, navigate, runtimeRegistry.activeId, switchRuntime],
  )
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const overrides = readAppPreferences().shortcutOverrides
      if (
        event.target instanceof Element &&
        event.target.closest('.xterm, [data-terminal], .cm-editor, .monaco-editor')
      )
        return
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.key === 'ArrowLeft' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !(
          event.target instanceof Element &&
          event.target.closest(
            'input, textarea, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"]',
          )
        )
      ) {
        if (!browserHistory.current && history.current.length) {
          event.preventDefault()
          void goBack()
        }
        return
      }
      if (
        matchesApplicationShortcut(event, 'palette', overrides) &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        (palette ||
          !(
            event.target instanceof Element &&
            event.target.closest(
              '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
            )
          ))
      ) {
        event.preventDefault()
        setPalette((v) => !v)
        return
      }
      if (
        matchesApplicationShortcut(event, 'settings', overrides) &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        !(
          event.target instanceof Element &&
          event.target.closest('[role="dialog"], [role="alertdialog"]')
        )
      ) {
        event.preventDefault()
        setPalette(false)
        void navigate({ viewId: 'general' })
        return
      }
      if (
        matchesApplicationShortcut(event, 'shortcuts', overrides) &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        !(
          event.target instanceof Element &&
          event.target.closest('[role="dialog"], [role="alertdialog"]')
        )
      ) {
        event.preventDefault()
        setPalette(false)
        setShortcutsCheatsheetOpen((open) => !open)
        return
      }
      if (
        matchesApplicationShortcut(event, 'needsYou', overrides) &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        !(
          event.target instanceof Element &&
          event.target.closest('[role="dialog"], [role="alertdialog"]')
        )
      ) {
        event.preventDefault()
        setPalette(false)
        void navigate({ viewId: 'activity-inbox', entityId: 'needs-you' })
        return
      }
      if (
        matchesApplicationShortcut(event, 'toggleSidebar', overrides) &&
        sidebarAvailableRef.current &&
        !settingsNavigation.current.settingsTarget &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        !(
          event.target instanceof Element &&
          event.target.closest(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
          )
        )
      ) {
        event.preventDefault()
        setSidebarCollapsed((collapsed) => !collapsed)
        return
      }
      if (
        readAppPreferences().unifiedWorkspaceEnabled &&
        !browserWindowId &&
        !threadWindow &&
        !settingsNavigation.current.settingsTarget &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        !(
          event.target instanceof Element &&
          event.target.closest(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
          )
        )
      ) {
        if (
          !commands.current.has(threadCommands.newThread.id) &&
          matchesApplicationShortcut(event, 'newThread', overrides)
        ) {
          event.preventDefault()
          setPalette(false)
          openThreadCommandRef.current(threadCommands.newThread.id)
          return
        }
        if (
          !commands.current.has(threadCommands.goToThread.id) &&
          matchesApplicationShortcut(event, 'goToThread', overrides)
        ) {
          event.preventDefault()
          setPalette(false)
          openThreadCommandRef.current(threadCommands.goToThread.id)
          return
        }
        if (
          !commands.current.has(threadCommands.searchConversations.id) &&
          matchesApplicationShortcut(event, 'searchAll', overrides)
        ) {
          event.preventDefault()
          setPalette(false)
          openThreadCommandRef.current(threadCommands.searchConversations.id)
          return
        }
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key >= '1' &&
        event.key <= '5' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.repeat &&
        !(
          event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"]',
          )
        )
      ) {
        const { views, navigateSection } = railNavigation.current
        const { settingsTarget, target } = settingsNavigation.current
        const chosen = visibleRailGroups(
          views,
          readAppPreferences(),
          settingsTarget?.viewId ?? target.viewId,
        ).flat()[Number(event.key) - 1]
        if (chosen) {
          event.preventDefault()
          setPalette(false)
          navigateSection(chosen.id)
        }
      }
    }
    window.addEventListener('keydown', key)
    const onMouseNav = (event: MouseEvent) => {
      if (event.button === 3) {
        event.preventDefault()
        void goBack()
      } else if (event.button === 4) {
        event.preventDefault()
        void goForward()
      }
    }
    const onBracketNav = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable="true"]'))
      )
        return
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 't'
      ) {
        if (closedViews.current.length > 0) {
          event.preventDefault()
          void reopenClosedView()
        }
        return
      }
      if (
        ((event.metaKey || event.ctrlKey) && event.key === '[') ||
        (event.altKey && event.key === 'ArrowLeft')
      ) {
        event.preventDefault()
        void goBack()
      } else if (
        ((event.metaKey || event.ctrlKey) && event.key === ']') ||
        (event.altKey && event.key === 'ArrowRight')
      ) {
        event.preventDefault()
        void goForward()
      }
    }
    window.addEventListener('mouseup', onMouseNav)
    window.addEventListener('keydown', onBracketNav)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('mouseup', onMouseNav)
      window.removeEventListener('keydown', onBracketNav)
    }
  }, [
    palette,
    navigate,
    goBack,
    goForward,
    reopenClosedView,
    setPalette,
    setSidebarCollapsed,
    browserWindowId,
    threadWindow,
  ])
  useEffect(() => {
    const onStartPrompt = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: string }>).detail?.prompt?.trim()
      if (!prompt) return
      queueAgentPrompt(prompt)
      setSettingsTarget(null)
      setPalette(false)
      if (readAppPreferences().unifiedWorkspaceEnabled && !browserWindowId && !threadWindow) {
        openThreadCommandRef.current(threadCommands.newThread.id)
      } else {
        void navigate({ viewId: 'tasks' })
      }
      queueMicrotask(() => {
        window.dispatchEvent(
          new CustomEvent('dovo:append-draft', { detail: { startup: true, text: prompt } }),
        )
      })
    }
    window.addEventListener('dovo:start-agent-prompt', onStartPrompt)
    return () => window.removeEventListener('dovo:start-agent-prompt', onStartPrompt)
  }, [navigate, setPalette, setSettingsTarget, browserWindowId, threadWindow])
  const settingsViews = catalog.views.filter(
    (view) =>
      view.navigationGroup === 'settings' &&
      (view.id !== 'studio-extensions' || studioExtensionsEnabled),
  )
  const activeSettingsTitle =
    settingsViews.find(
      (view) => view.id === (settingsTarget?.viewId || settingsWindow?.viewId || 'general'),
    )?.title ?? 'Settings'
  useEffect(() => {
    if (!settingsWindow || typeof document === 'undefined') return
    document.title = `Settings · ${uiText(activeSettingsTitle)}`
  }, [settingsWindow, activeSettingsTitle, uiText])
  const liveWorkspace = workspaceRef.current
  const currentTask =
    target.viewId === 'tasks' && targetTaskMeta
      ? liveWorkspace.workspace.tasks.find((task) => task.id === target.entityId)
      : undefined
  const parentThread =
    target.threadParent ??
    (currentTask
      ? taskParentReference(
          currentTask,
          runtimeRegistry.activeId,
          liveWorkspace.workspace.tasks,
          activeRuntimeIdentity,
          liveWorkspace.runtimes.map((source) => ({
            runtimeId: source.profile.id,
            runtimeIdentity: source.snapshot?.runtimeId,
            tasks: source.snapshot?.workspace.tasks ?? [],
          })),
        )
      : undefined)
  const SettingsView = settingsTarget && views.get(settingsTarget.viewId)
  const View = views.get(target.viewId)
  const navigationAvailability = useMemo(
    () => ({
      unifiedWorkspaceEnabled,
      botsOverviewEnabled,
      browserWorkspaceEnabled,
      artifactsEnabled,
      studioExtensionsEnabled,
      dashboardsEnabled,
      showIssues,
      showJira,
    }),
    [
      unifiedWorkspaceEnabled,
      botsOverviewEnabled,
      browserWorkspaceEnabled,
      artifactsEnabled,
      studioExtensionsEnabled,
      dashboardsEnabled,
      showIssues,
      showJira,
    ],
  )
  const railViews = useMemo(
    () => catalog.views.filter((view) => navigationViewVisible(view, navigationAvailability)),
    [catalog, navigationAvailability],
  )
  railNavigation.current = { views: railViews, navigateSection }
  const pageRuntimeId = runtimeRegistry.activeId
  const pinnedExtensionPages = useMemo(
    () =>
      pageRuntimeId
        ? (workspaceRef.current.snapshot?.studioExtensionPinnedPages ?? []).map((page) => ({
            ...studioExtensionPageTarget(pageRuntimeId, page.extensionId, page.pageId),
            title: page.title,
          }))
        : [],
    [pageRuntimeId, pinnedExtensionPagesKey, workspaceRef],
  )
  const pinnedApps = useMemo(
    () =>
      desktopPinnedApps(workspaceRef.current.snapshot).map((app) => ({
        viewId: 'sovereign-app-runner',
        entityId: app.id,
        title: app.name,
      })),
    [pageRuntimeId, pinnedAppsKey, workspaceRef],
  )
  const railPages = useMemo(
    () => [...pinnedExtensionPages, ...pinnedApps],
    [pinnedExtensionPages, pinnedApps],
  )
  const toolCommands = useMemo(
    () =>
      localToolCommands({
        views: catalog.views,
        pinnedApps,
        pendingDecisions: decisionDeckEnabled ? pendingDecisions : undefined,
        navigate,
        uiText,
      }),
    [catalog.views, pinnedApps, decisionDeckEnabled, pendingDecisions, navigate, uiText],
  )
  const extensionCommands = useMemo(
    () => [
      ...(studioExtensionMarketplaceSupported
        ? [
            {
              id: 'studio-extension-marketplace',
              title: 'Browse extension marketplace',
              run: () => navigate({ viewId: 'studio-extensions', entityId: 'marketplace' }),
            },
          ]
        : []),
      ...((palette || launcherOpen) && connected && studioExtensionsSupported
        ? extensionPalette.entries.flatMap((entry) =>
            entry.enabled
              ? (entry.installed?.contributions ?? []).map((contribution) => ({
                  id: `studio-extension.${entry.id}/${contribution.id}`,
                  title: `${entry.installed?.name}: ${contribution.title}`,
                  run: () =>
                    navigate(
                      pageRuntimeId &&
                        contribution.kind === 'view' &&
                        contribution.placement === 'page'
                        ? studioExtensionPageTarget(pageRuntimeId, entry.id, contribution.id)
                        : {
                            viewId: 'studio-extensions',
                            entityId: `${entry.id}/${contribution.id}`,
                          },
                    ),
                }))
              : [],
          )
        : []),
    ],
    [
      studioExtensionMarketplaceSupported,
      palette,
      launcherOpen,
      connected,
      studioExtensionsSupported,
      extensionPalette.entries,
      pageRuntimeId,
      navigate,
    ],
  )
  const searchKnowledge = useCallback(
    async (query: string) => {
      const { activeRuntimeId, snapshot, workspace } = workspaceRef.current
      const result = await searchKnowledgeGlobal({ request, snapshot, uiText }, query, { limit: 5 })
      return result.status === 'ready'
        ? knowledgeCommands(result.data.hits, {
            runtimeId: activeRuntimeId,
            threadIds: new Set(workspace.tasks.map((task) => task.id)),
            openThread: (entityId) => openPaletteThread(activeRuntimeId, entityId),
            copy: copyTextToClipboard,
            uiText,
          })
        : []
    },
    [request, uiText, openPaletteThread, workspaceRef],
  )
  const shortcutOverrides = readAppPreferences().shortcutOverrides
  const toggleSidebarPaletteCommand = useMemo(
    () =>
      sidebarAvailable
        ? {
            title: uiText('Toggle sidebar'),
            category: uiText('Layout'),
            shortcut: shortcutBinding('toggleSidebar', shortcutOverrides)
              ? applicationShortcutLabel('toggleSidebar', shortcutOverrides)
              : undefined,
            run: () => setSidebarCollapsed((collapsed) => !collapsed),
          }
        : undefined,
    [sidebarAvailable, uiText, shortcutOverrides, setSidebarCollapsed],
  )
  const launcherCommands = useMemo(
    () =>
      taskLauncher
        ? paletteCommands({
            views: catalog.views,
            availability: navigationAvailability,
            openSection: navigateSection,
            openWorkspaceHome,
            workspaceHomeTitle: uiText('Workspace home'),
            toggleSidebar: toggleSidebarPaletteCommand,
            threadCommands: [],
            openThreadCommand: () => {},
            extra: [
              ...toolCommands,
              ...extensionCommands,
              ...pinnedExtensionPages.map((page) => ({
                id: 'extension:' + page.entityId,
                title: page.title,
                category: 'Extension',
                run: () => navigate(page),
              })),
            ],
            registered: commands.current.values(),
          })
        : [],
    [
      taskLauncher,
      catalog.views,
      navigationAvailability,
      navigateSection,
      openWorkspaceHome,
      uiText,
      toggleSidebarPaletteCommand,
      toolCommands,
      extensionCommands,
      pinnedExtensionPages,
      navigate,
      commandVersion,
    ],
  )
  if (captureContent) return <StudioHostProvider api={api}>{captureContent}</StudioHostProvider>
  if (settingsWindow) {
    const activeSettings = settingsTarget ?? {
      viewId: settingsWindow.viewId || 'general',
      entityId: settingsWindow.entityId,
    }
    const settingsHeaderBrand = (
      <header className="studio-titlebar" data-platform={desktopPlatform} data-sidebar-brand="true">
        <span className="studio-titlebar-brand">{uiText('Settings')}</span>
      </header>
    )
    return (
      <StudioHostProvider api={api}>
        <SidebarHeaderLayout brand={settingsHeaderBrand} collapsible={false}>
          <div
            className="studio flex h-dvh w-screen flex-col overflow-hidden bg-background text-foreground"
            data-platform={desktopPlatform}
            data-settings-window="true"
          >
            <LazySkinOverlay />
            <HeaderFallback>
              <header className="studio-titlebar" data-platform={desktopPlatform}>
                <span className="studio-titlebar-brand">{uiText('Settings')}</span>
              </header>
            </HeaderFallback>
            <LockedUseIndicator />
            <PreferenceSaveNotice />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
              <SettingsNav
                showHeading={false}
                focusSearchOnFind
                views={settingsViews}
                activeId={activeSettings.viewId}
                initialField={
                  activeSettings.entityId?.startsWith('setting:')
                    ? activeSettings.entityId.slice(8)
                    : undefined
                }
                onSelect={(viewId) => navigate({ viewId })}
              />
              <div data-settings-content className="flex min-h-0 min-w-0 flex-1 flex-col">
                <ErrorBoundary
                  key={activeSettings.viewId}
                  diagnosticContext={{ viewId: activeSettings.viewId }}
                >
                  <Suspense
                    fallback={
                      <p className="p-6 text-xs text-muted-foreground">Loading settings…</p>
                    }
                  >
                    {SettingsView && (
                      <RailViewsContext.Provider value={railViews}>
                        <EmbeddedViewsContext.Provider value={views}>
                          <SettingsView
                            entityId={activeSettings.entityId}
                            threadConnection={activeSettings.threadConnection}
                            navigationKey={settingsNavigationKey}
                          />
                        </EmbeddedViewsContext.Provider>
                      </RailViewsContext.Provider>
                    )}
                  </Suspense>
                </ErrorBoundary>
              </div>
            </div>
          </div>
        </SidebarHeaderLayout>
      </StudioHostProvider>
    )
  }
  return (
    <StudioHostProvider api={api}>
      <RemoteDesktopSharing />
      <DictationNotice />
      <StudioToolsBridge />
      <StudioPairedComputersBridge />
      <SidebarHeaderLayout
        collapsible={[
          'tasks',
          'bots',
          'browser',
          'terminals',
          'workspace',
          'pulls',
          'jobs',
          'issues',
          'jira',
          'pipelines',
          'artifacts',
          'dashboards',
        ].includes(target.viewId)}
        collapsed={sidebarCollapsed}
        onCollapsedChange={setSidebarCollapsed}
        brand={
          !browserWindowId && (
            <TitleBar
              sidebar
              platform={desktopPlatform}
              online={0}
              devices={0}
              onDevices={() => navigate({ viewId: 'runtime' })}
              onSearch={() => setPalette(true)}
            />
          )
        }
      >
        <NavigationSidebarObserver onAvailableChange={setSidebarAvailable} />
        <div
          className="studio"
          data-platform={desktopPlatform}
          data-thread-window={!!threadWindow}
          data-browser-window={browserWindowId ? 'true' : undefined}
        >
          <LazySkinOverlay />
          <div className="studio-header-corner" aria-hidden="true" />
          <LockedUseIndicator />
          <TaskNotificationNotice
            notice={taskNotice.notice}
            pendingCount={taskNotice.pendingCount}
            onOpen={openNotification}
            onDismiss={taskNotice.dismiss}
          />
          {incomingHandoff && (
            <div
              role="status"
              className="mx-3 mt-2 flex items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs"
            >
              <span className="truncate">
                Handed off from {incomingHandoff.fromDevice}:{' '}
                <strong>{incomingHandoff.title}</strong>
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  onClick={() => {
                    const item = incomingHandoff
                    dismissedHandoffIds.current.add(item.id)
                    setIncomingHandoff(null)
                    openPaletteThread(runtimeRegistry.activeId, item.taskId, item.title)
                  }}
                >
                  {uiText('Open thread')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    dismissedHandoffIds.current.add(incomingHandoff.id)
                    setIncomingHandoff(null)
                  }}
                >
                  {uiText('Dismiss')}
                </Button>
              </div>
            </div>
          )}
          <HeaderFallback>
            {browserWindowId ? (
              <header className="studio-titlebar" data-platform={desktopPlatform}>
                <span className="studio-titlebar-brand">{uiText('Browser')}</span>
                <HeaderMainSlot />
              </header>
            ) : (
              <TitleBar
                platform={desktopPlatform}
                section={catalog.views.find((view) => view.id === target.viewId)?.title}
                online={onlineCount}
                devices={runtimeRegistry.profiles.length}
                pendingSavedActions={pendingSavedActions}
                degradedSyncCount={degradedSyncCount}
                localOffline={localOffline}
                onRecoverLocalRuntime={
                  typeof window !== 'undefined' &&
                  (
                    window as {
                      dovo?: {
                        localRuntimeRecovery?: {
                          restart: () => Promise<{ ok: boolean; error?: string }>
                        }
                      }
                    }
                  ).dovo?.localRuntimeRecovery
                    ? async () => {
                        const recovery = (
                          window as {
                            dovo?: {
                              localRuntimeRecovery?: {
                                restart: () => Promise<{ ok: boolean; error?: string }>
                              }
                            }
                          }
                        ).dovo?.localRuntimeRecovery
                        if (!recovery) return
                        await recovery.restart()
                        for (const profile of runtimeRegistry.profiles) {
                          if (
                            /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(
                              profile.connection.address,
                            )
                          ) {
                            void refreshRuntime(profile)
                          }
                        }
                      }
                    : undefined
                }
                onDevices={() =>
                  void navigate({
                    viewId: 'runtime',
                  })
                }
                onSearch={() => setPalette(true)}
              />
            )}
          </HeaderFallback>
          <PreferenceSaveNotice />
          <div className="studio-body">
            {!browserWindowId && (
              <ActivityBar
                indicators={sectionIndicators}
                onDetachBrowser={browser && openBrowserWindow ? detachBrowser : undefined}
                update={update}
                onUpdate={updates ? () => void updates.install() : undefined}
                onCheckUpdates={updates ? () => void updates.check() : undefined}
                views={railViews}
                activeId={settingsTarget?.viewId ?? target.viewId}
                extensionPages={railPages}
                activeExtensionPage={
                  settingsTarget
                    ? undefined
                    : target.viewId === 'studio-extension-page' ||
                        target.viewId === 'sovereign-app-runner'
                      ? target.entityId
                      : undefined
                }
                onOpenExtensionPage={(page) => void navigate(page)}
                onSelect={(viewId) => {
                  navigateSection(viewId)
                }}
              />
            )}
            <main
              ref={main}
              className="studio-main"
              tabIndex={-1}
              onClickCapture={(event) => {
                if (
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return
                const anchor =
                  event.target instanceof Element ? event.target.closest('a[href]') : null
                if (
                  !(anchor instanceof HTMLAnchorElement) ||
                  anchor.hasAttribute('data-dovo-external') ||
                  !/^https?:\/\//i.test(anchor.href) ||
                  !linkTargets(anchor.href, linkOrigin()).some(
                    (target) => target.kind === 'pipeline',
                  )
                )
                  return
                event.preventDefault()
                event.stopPropagation()
                openLink(anchor.href)
              }}
              onClick={(event) => {
                if (
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return
                const anchor =
                  event.target instanceof Element ? event.target.closest('a[href]') : null
                if (
                  !(anchor instanceof HTMLAnchorElement) ||
                  anchor.hasAttribute('data-dovo-external')
                )
                  return
                const internal = parseStudioLink(anchor.href)
                if (internal) {
                  event.preventDefault()
                  if (internal.kind === 'settings') {
                    void navigate({
                      viewId: internal.viewId,
                      entityId: internal.field ? `setting:${internal.field}` : undefined,
                    })
                    return
                  }
                  const findProfile = (targetRuntimeId: string) => {
                    const live = workspaceRef.current
                    if (
                      targetRuntimeId === 'local' ||
                      (live.snapshot?.runtimeId && live.snapshot.runtimeId === targetRuntimeId)
                    ) {
                      return runtimeRegistry.profiles.find(
                        (profile) => profile.id === runtimeRegistry.activeId,
                      )
                    }
                    const overview = live.runtimes.find(
                      (entry) =>
                        entry.profile.id === targetRuntimeId ||
                        entry.profile.connection.runtimeId === targetRuntimeId ||
                        entry.snapshot?.runtimeId === targetRuntimeId,
                    )
                    if (overview) return overview.profile
                    return runtimeRegistry.profiles.find(
                      (profile) =>
                        profile.id === targetRuntimeId ||
                        profile.connection.runtimeId === targetRuntimeId,
                    )
                  }
                  const profile = findProfile(internal.runtimeId)
                  if (internal.kind === 'runtime') {
                    if (profile) void switchRuntime(profile.id)
                    else setSwitchError('This computer is no longer paired.')
                    return
                  }
                  if (internal.kind === 'browser') {
                    if (!profile) {
                      setSwitchError('This browser tab’s computer is no longer paired.')
                      return
                    }
                    const browserTarget = {
                      runtimeId: profile.id,
                      browserId: internal.browserId,
                      title: anchor.textContent?.trim() || undefined,
                    }
                    void navigate(
                      browserWindowId || threadWindow
                        ? { viewId: 'browser', browserTarget }
                        : visibleWorkspaceTarget(
                            { viewId: 'browser', browserTarget },
                            workspaceModes,
                          ),
                    )
                    return
                  }
                  const threadId = internal.kind === 'thread' ? internal.threadId : internal.id
                  if (profile)
                    openPaletteThread(profile.id, threadId, anchor.textContent ?? 'Thread')
                  else setSwitchError('This thread’s computer is no longer paired.')
                  return
                }
                if (!/^https?:\/\//i.test(anchor.href)) return
                event.preventDefault()
                const url = anchor.href
                openLink(url)
              }}
            >
              {linkDialog}
              {pipelinePreview?.kind === 'pipeline' && (
                <Suspense
                  fallback={
                    <div
                      role="status"
                      aria-live="polite"
                      aria-label="Loading pipeline preview"
                      className="pointer-events-none fixed bottom-4 right-4 z-50 rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-muted-foreground shadow-md"
                    >
                      {uiText('Loading pipeline…')}
                    </div>
                  }
                >
                  <PipelineLinkDialog
                    key={JSON.stringify([
                      pipelinePreview.runtimeId,
                      pipelinePreview.repositoryId,
                      pipelinePreview.itemId,
                    ])}
                    target={pipelinePreview}
                    View={views.get('pipelines')}
                    onClose={() => setPipelinePreview(null)}
                    onDetails={() => {
                      setPipelinePreview(null)
                      navigateLinkTarget(pipelinePreview)
                    }}
                    onExternal={openExternalLink}
                  />
                </Suspense>
              )}
              {browser && onOpenLink && (
                <ExternalBrowserLinkChooser
                  subscribe={onOpenLink}
                  onOpen={(tabId) =>
                    navigate(
                      !browserWindowId && !threadWindow && unifiedWorkspaceEnabled
                        ? { viewId: 'workspace', entityId: tabId }
                        : { viewId: 'browser' },
                    )
                  }
                />
              )}
              {(browserWorkspaceEnabled || unifiedWorkspaceEnabled) && browser && (
                <BrowserMediaControls onIndicatorChange={setBrowserIndicator} />
              )}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <WorkspaceDraftScope>
                  <ErrorBoundary
                    key={
                      target.viewId === 'workspace'
                        ? `workspace:${workspaceSessionKey}`
                        : target.viewId
                    }
                    diagnosticContext={{ viewId: target.viewId }}
                  >
                    <Suspense
                      fallback={
                        <p className="p-6 text-xs text-muted-foreground">Loading extension…</p>
                      }
                    >
                      {ready && View ? (
                        <View
                          entityId={target.entityId}
                          projectKey={target.projectKey}
                          browserTarget={target.browserTarget}
                          nativeAgentKey={target.nativeAgentKey}
                          threadRequest={target.threadRequest}
                          threadParent={parentThread}
                          pullTarget={target.pullTarget}
                          automationTarget={target.automationTarget}
                          messageId={target.messageId}
                          threadConnection={target.threadConnection}
                          navigationKey={navigationKey}
                        />
                      ) : !ready ? (
                        <p className="p-6 text-xs text-muted-foreground">Opening workspace…</p>
                      ) : (
                        <div className="p-6 text-xs text-muted-foreground">
                          This view is unavailable. Select another view from the sidebar.
                        </div>
                      )}
                    </Suspense>
                  </ErrorBoundary>
                </WorkspaceDraftScope>
              </div>
              <Dialog
                open={settingsOpen}
                onOpenChange={(open) => {
                  if (!open) void closeSettings()
                }}
              >
                {settingsTarget && (
                  <DialogContent
                    aria-describedby={undefined}
                    className="studio-settings-dialog flex h-[min(88dvh,920px)] w-[calc(100%-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0"
                    finalFocus={() => {
                      const trigger = settingsTrigger.current
                      settingsTrigger.current = null
                      return trigger?.isConnected ? trigger : main.current
                    }}
                  >
                    <DialogTitle className="sr-only">{uiText('Settings')}</DialogTitle>
                    <SidebarHeaderLayout brand={null} collapsible={false}>
                      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
                        <SettingsNav
                          showHeading
                          views={settingsViews}
                          activeId={settingsTarget.viewId}
                          initialField={
                            settingsTarget.entityId?.startsWith('setting:')
                              ? settingsTarget.entityId.slice(8)
                              : undefined
                          }
                          onSelect={(viewId) => navigate({ viewId })}
                        />
                        <div data-settings-content className="flex min-h-0 min-w-0 flex-1 flex-col">
                          <ErrorBoundary
                            key={settingsTarget.viewId}
                            diagnosticContext={{ viewId: settingsTarget.viewId }}
                          >
                            <Suspense
                              fallback={
                                <p className="p-6 text-xs text-muted-foreground">
                                  Loading settings…
                                </p>
                              }
                            >
                              {SettingsView && (
                                <RailViewsContext.Provider value={railViews}>
                                  <EmbeddedViewsContext.Provider value={views}>
                                    <SettingsView
                                      entityId={settingsTarget.entityId}
                                      threadConnection={settingsTarget.threadConnection}
                                      navigationKey={settingsNavigationKey}
                                    />
                                  </EmbeddedViewsContext.Provider>
                                </RailViewsContext.Provider>
                              )}
                            </Suspense>
                          </ErrorBoundary>
                        </div>
                      </div>
                    </SidebarHeaderLayout>
                  </DialogContent>
                )}
              </Dialog>
              {!browserWindowId &&
                connected &&
                needsDefaultsSetup &&
                target.viewId !== 'agents' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 border-t bg-card px-4 py-2">
                    <p className="text-xs text-muted-foreground">
                      Make this workspace yours: choose default models for threads and titles.
                    </p>
                    <Button size="sm" onClick={() => navigate({ viewId: 'agents' })}>
                      Set up defaults
                    </Button>
                  </div>
                )}
              {(storageError || syncError || switchError) && (
                <p
                  role="alert"
                  className="flex items-center gap-3 shrink-0 border-t bg-destructive/10 px-4 py-2 text-xs text-destructive"
                >
                  <span className="min-w-0 flex-1">{storageError || switchError || syncError}</span>
                  {pendingSync && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={switching}
                        onClick={() => {
                          setSwitching(true)
                          setSwitchError('')
                          void retrySync()
                            .catch((error) =>
                              setSwitchError(
                                error instanceof Error ? error.message : String(error),
                              ),
                            )
                            .finally(() => setSwitching(false))
                        }}
                      >
                        Retry sync
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void navigate({
                            viewId: 'runtime',
                          })
                        }
                      >
                        Resolve edits
                      </Button>
                    </>
                  )}
                </p>
              )}
            </main>
          </div>
          {taskLauncher && (
            <Suspense
              fallback={
                <span role="status" aria-label="Loading quick launcher" className="sr-only" />
              }
            >
              <TaskLauncher bridge={taskLauncher} commands={launcherCommands} />
            </Suspense>
          )}
          <ReportProblem />
          {shortcutsCheatsheetOpen && (
            <Suspense fallback={null}>
              <ShortcutsCheatsheetDialog
                open={shortcutsCheatsheetOpen}
                onOpenChange={setShortcutsCheatsheetOpen}
                onOpenSettings={() => {
                  setShortcutsCheatsheetOpen(false)
                  void navigate({ viewId: 'shortcuts' })
                }}
              />
            </Suspense>
          )}
          {palette && (
            <Suspense
              fallback={
                <div
                  role="status"
                  aria-live="polite"
                  aria-label="Loading command palette"
                  className="pointer-events-none fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-muted-foreground shadow-md"
                >
                  Loading command palette…
                </div>
              }
            >
              <CommandPalette
                open={palette}
                onOpenChange={setPalette}
                searchKnowledge={knowledgeSearchEnabled ? searchKnowledge : undefined}
                commands={paletteCommands({
                  views: catalog.views,
                  availability: navigationAvailability,
                  openSection: navigateSection,
                  openWorkspaceHome,
                  workspaceHomeTitle: uiText('Workspace home'),
                  toggleSidebar: toggleSidebarPaletteCommand,
                  threadCommands: Object.values(threadCommands).map((command) => ({
                    ...command,
                    title: uiText(command.title),
                  })),
                  openThreadCommand,
                  extra: [
                    {
                      id: 'dovo.open.needs-you',
                      title: uiText('Needs you'),
                      category: uiText('Inbox'),
                      shortcut: applicationShortcutLabel(
                        'needsYou',
                        readAppPreferences().shortcutOverrides,
                      ),
                      aliases: ['inbox', 'triage', 'approvals', 'attention'],
                      run: () => navigate({ viewId: 'activity-inbox', entityId: 'needs-you' }),
                    },
                    ...toolCommands,
                    ...(closedViews.current.length > 0
                      ? [
                          {
                            id: 'dovo.navigation.reopen-closed',
                            title: uiText('Reopen closed view'),
                            category: uiText('Navigation'),
                            aliases: ['reopen', 'undo close', 'closed tab', 'restore'],
                            run: () => void reopenClosedView(),
                          },
                        ]
                      : []),
                    ...(
                      [
                        ['general', 'General settings', ['preferences', 'language']],
                        [
                          'appearance',
                          'Appearance settings',
                          ['theme', 'dark', 'light', 'sidebar', 'skin', 'winter'],
                        ],
                        ['notifications', 'Notification settings', ['alerts', 'push', 'sound']],
                        ['shortcuts', 'Keyboard shortcuts', ['hotkeys', 'keys']],
                      ] as const
                    ).map(([sectionId, label, aliases]) => ({
                      id: `dovo.settings.${sectionId}`,
                      title: uiText(label),
                      category: uiText('Settings'),
                      aliases,
                      run: () => navigate({ viewId: sectionId }),
                    })),
                    {
                      id: 'dovo.shortcuts.cheatsheet',
                      title: uiText('Keyboard shortcuts cheat sheet'),
                      category: uiText('Help'),
                      shortcut: applicationShortcutLabel(
                        'shortcuts',
                        readAppPreferences().shortcutOverrides,
                      ),
                      aliases: ['keys', 'hotkeys', 'cheatsheet', 'help', 'shortcuts'],
                      run: () => setShortcutsCheatsheetOpen(true),
                    },
                    {
                      id: 'dovo.open.pair-phone',
                      title: uiText('Pair phone (QR code)'),
                      category: uiText('Devices'),
                      aliases: ['mobile', 'phone', 'qr', 'pair', 'ios', 'android', 'connect'],
                      run: () => navigateSection('runtime'),
                    },
                    {
                      id: 'dovo.open.model-race',
                      title: uiText('Start Model Race…'),
                      category: uiText('Models'),
                      aliases: ['race', 'best of n', 'compare models', 'parallel', 'worktree'],
                      run: () => {
                        if (unifiedWorkspaceEnabled && !standaloneWindow) {
                          if (!commands.current.has(threadCommands.newThread.id)) {
                            openThreadCommand(threadCommands.newThread.id)
                          }
                        } else {
                          navigateSection('tasks')
                        }
                        queueMicrotask(() =>
                          window.dispatchEvent(new Event('dovo:open-model-race')),
                        )
                      },
                    },
                    {
                      id: 'dovo.open.spawn-subagent',
                      title: uiText('Spawn subagent…'),
                      category: uiText('Agents'),
                      aliases: ['subagent', 'delegate', 'worker', 'parallel', 'spawn'],
                      run: () => {
                        if (unifiedWorkspaceEnabled && !standaloneWindow) {
                          if (!commands.current.has(threadCommands.newThread.id)) {
                            openThreadCommand(threadCommands.newThread.id)
                          }
                        } else {
                          navigateSection('tasks')
                        }
                        queueMicrotask(() =>
                          window.dispatchEvent(new Event('dovo:open-spawn-subagent')),
                        )
                      },
                    },
                    ...(
                      [
                        [
                          'winter',
                          'Winter',
                          ['skin', 'skins', 'winter', 'snow', 'frost', 'aurora', 'seasonal'],
                        ],
                        [
                          'summer',
                          'Summer',
                          ['skin', 'skins', 'summer', 'sun', 'sunset', 'fireflies', 'seasonal'],
                        ],
                        [
                          'spring',
                          'Spring',
                          ['skin', 'skins', 'spring', 'blossom', 'sakura', 'seasonal'],
                        ],
                        [
                          'autumn',
                          'Autumn',
                          ['skin', 'skins', 'autumn', 'fall', 'amber', 'leaves', 'seasonal'],
                        ],
                        [
                          'terminal',
                          'Terminal',
                          ['skin', 'skins', 'terminal', 'crt', 'scanlines', 'matrix', 'phosphor'],
                        ],
                        [
                          'synthwave',
                          'Synthwave',
                          ['skin', 'skins', 'synthwave', 'neon', 'vaporwave', 'retro'],
                        ],
                        [
                          'blueprint',
                          'Blueprint',
                          ['skin', 'skins', 'blueprint', 'cad', 'architect', 'grid'],
                        ],
                        [
                          'paper',
                          'Paper Studio',
                          ['skin', 'skins', 'paper', 'editorial', 'linen', 'print'],
                        ],
                        [
                          'obsidian',
                          'Obsidian Gold',
                          ['skin', 'skins', 'obsidian', 'gold', 'luxury', 'dark'],
                        ],
                        [
                          'oceanic',
                          'Deep Sea',
                          ['skin', 'skins', 'oceanic', 'ocean', 'sea', 'bioluminescent'],
                        ],
                        [
                          'arcade',
                          'CRT Amber',
                          ['skin', 'skins', 'arcade', 'amber', 'retro', 'pixel'],
                        ],
                        [
                          'warcraft',
                          'Warcraft',
                          [
                            'skin',
                            'skins',
                            'warcraft',
                            'wow',
                            'azeroth',
                            'arcane',
                            'forge',
                            'gold',
                            'gaming',
                          ],
                        ],
                        [
                          'call-of-duty',
                          'Call of Duty',
                          [
                            'skin',
                            'skins',
                            'call of duty',
                            'cod',
                            'tactical',
                            'hud',
                            'radar',
                            'military',
                            'gaming',
                          ],
                        ],
                        [
                          'gta-6',
                          'GTA 6',
                          [
                            'skin',
                            'skins',
                            'gta',
                            'gta 6',
                            'vice city',
                            'leonida',
                            'miami',
                            'neon',
                            'gaming',
                          ],
                        ],
                        [
                          'star-trek-tng',
                          'Star Trek TNG',
                          [
                            'skin',
                            'skins',
                            'star trek',
                            'tng',
                            'lcars',
                            'enterprise',
                            'picard',
                            'federation',
                            'scifi',
                          ],
                        ],
                      ] as const
                    ).map(([id, name, aliases]) => ({
                      id: `dovo.skin.${id}`,
                      title:
                        skin === id
                          ? uiText(`Disable ${name} skin`)
                          : uiText(`Enable ${name} skin`),
                      category: uiText('Appearance'),
                      aliases,
                      run: () => updateAppPreferences({ skin: skin === id ? 'none' : id }),
                    })),
                    ...customSkins.map((custom) => ({
                      id: `dovo.skin.${custom.id}`,
                      title:
                        skin === custom.id
                          ? uiText(`Disable ${custom.name} skin`)
                          : uiText(`Enable ${custom.name} skin`),
                      category: uiText('Appearance'),
                      aliases: ['skin', 'skins', 'custom', custom.name.toLowerCase()],
                      run: () =>
                        updateAppPreferences({ skin: skin === custom.id ? 'none' : custom.id }),
                    })),
                    ...(
                      [
                        ['solid', 'Solid Matte', ['material', 'skin', 'solid', 'matte', 'opaque']],
                        [
                          'liquid-glass',
                          'Liquid Glass',
                          ['material', 'skin', 'glass', 'frosted', 'blur', 'translucent'],
                        ],
                        [
                          'machined',
                          'Tactile Machined',
                          ['material', 'skin', 'machined', 'bevel', 'aluminum', 'anodized'],
                        ],
                        [
                          'swiss-editorial',
                          'Swiss Editorial',
                          ['material', 'skin', 'swiss', 'editorial', 'sharp', 'grid'],
                        ],
                      ] as const
                    ).map(([id, name, aliases]) => ({
                      id: `dovo.material.${id}`,
                      title: uiText(`Material skin: ${name}`),
                      category: uiText('Appearance'),
                      aliases,
                      run: () => updateAppPreferences({ materialSkin: id }),
                    })),
                    ...(
                      [
                        ['compact', 'Compact', ['density', 'compact', 'tight', 'dense']],
                        ['comfortable', 'Comfortable', ['density', 'comfortable', 'default']],
                        ['spacious', 'Spacious', ['density', 'spacious', 'relaxed', 'roomy']],
                      ] as const
                    ).map(([id, name, aliases]) => ({
                      id: `dovo.density.${id}`,
                      title: uiText(`Spatial density: ${name}`),
                      category: uiText('Appearance'),
                      aliases,
                      run: () => updateAppPreferences({ density: id }),
                    })),
                    {
                      id: 'dovo.skin.audio-toggle',
                      title: skinAudio
                        ? uiText('Disable skin sound effects')
                        : uiText('Enable skin sound effects'),
                      category: uiText('Appearance'),
                      aliases: ['skin', 'skins', 'audio', 'sound', 'sfx', 'mute', 'effects'],
                      run: () => updateAppPreferences({ skinAudio: !skinAudio }),
                    },
                    {
                      id: 'dovo.skin.create-with-agent',
                      title: uiText('Create custom skin with an agent'),
                      category: uiText('Appearance'),
                      aliases: ['skin', 'skins', 'custom', 'agent', 'design', 'create'],
                      run: () =>
                        window.dispatchEvent(
                          new CustomEvent('dovo:start-agent-prompt', {
                            detail: { prompt: buildAgentSkinPrompt('') },
                          }),
                        ),
                    },
                    ...(liveWorkspace.runtimes.length
                      ? (() => {
                          const runtimes = liveWorkspace.runtimes
                          let recentIds: string[] = []
                          try {
                            const parsed = JSON.parse(
                              localStorage.getItem('dovo:palette-mru:v1') ?? '[]',
                            )
                            if (Array.isArray(parsed))
                              recentIds = parsed.filter(
                                (item): item is string => typeof item === 'string',
                              )
                          } catch {}
                          const rememberJump = (id: string) => {
                            try {
                              const next = [id, ...recentIds.filter((item) => item !== id)].slice(
                                0,
                                16,
                              )
                              localStorage.setItem('dovo:palette-mru:v1', JSON.stringify(next))
                            } catch {}
                          }
                          const recentRank = new Map(recentIds.map((id, idx) => [id, idx]))
                          return runtimes.flatMap((entry) => {
                            const computerLabel =
                              runtimes.length > 1 ? entry.profile.name : undefined
                            const runtimeId = entry.profile.id
                            const repos = (entry.snapshot?.workspace.repositories ?? []).filter(
                              (repo) => !repo.archived && repo.kind !== 'scratch',
                            )
                            const repoNameById = new Map(repos.map((repo) => [repo.id, repo.name]))
                            const tasks = (entry.snapshot?.workspace.tasks ?? [])
                              .filter((task) => !task.archivedAt && !task.replica)
                              .sort((a, b) => {
                                const aRank = recentRank.get(
                                  `dovo.federated.task.${runtimeId}.${a.id}`,
                                )
                                const bRank = recentRank.get(
                                  `dovo.federated.task.${runtimeId}.${b.id}`,
                                )
                                if (aRank !== undefined || bRank !== undefined)
                                  return (aRank ?? Infinity) - (bRank ?? Infinity)
                                return (b.updatedAt ?? b.createdAt ?? '').localeCompare(
                                  a.updatedAt ?? a.createdAt ?? '',
                                )
                              })
                              .slice(0, 40)
                            const terminals = (entry.snapshot?.terminals ?? []).slice(0, 20)
                            return [
                              ...tasks.map((task) => {
                                const commandId = `dovo.federated.task.${runtimeId}.${task.id}`
                                const projectName = repoNameById.get(task.repositoryId)
                                const statusLabel =
                                  task.status === 'running'
                                    ? uiText('Running')
                                    : task.status === 'failed'
                                      ? uiText('Failed')
                                      : undefined
                                return {
                                  id: commandId,
                                  kind: 'thread' as const,
                                  status:
                                    task.status === 'running'
                                      ? ('running' as const)
                                      : task.status === 'failed'
                                        ? ('failed' as const)
                                        : task.status === 'done'
                                          ? ('done' as const)
                                          : task.status === 'review'
                                            ? ('review' as const)
                                            : undefined,
                                  title: task.title,
                                  subtitle: [projectName, task.checkoutBranch, statusLabel]
                                    .filter(Boolean)
                                    .join(' · '),
                                  category: task.bot
                                    ? computerLabel
                                      ? `${uiText('Bot')} · ${computerLabel}`
                                      : uiText('Bot')
                                    : computerLabel
                                      ? `${uiText('Thread')} · ${computerLabel}`
                                      : uiText('Thread'),
                                  aliases: [
                                    task.bot ? 'bot' : 'thread',
                                    task.bot?.role ?? '',
                                    projectName ?? '',
                                    task.checkoutBranch ?? '',
                                    computerLabel ?? '',
                                  ].filter(Boolean),
                                  run: () => {
                                    rememberJump(commandId)
                                    openPaletteThread(runtimeId, task.id, task.title)
                                  },
                                  runSecondary: () => {
                                    rememberJump(commandId)
                                    const openSplit = () => {
                                      if (unifiedWorkspaceEnabled && !standaloneWindow) {
                                        if (!commands.current.has(threadCommands.newThread.id)) {
                                          openThreadCommand(threadCommands.newThread.id)
                                        }
                                      } else {
                                        void navigate({ viewId: 'tasks' })
                                      }
                                      queueMicrotask(() =>
                                        window.dispatchEvent(
                                          new CustomEvent('dovo:open-split-thread', {
                                            detail: { runtimeId, taskId: task.id },
                                          }),
                                        ),
                                      )
                                    }
                                    if (runtimeId !== runtimeRegistry.activeId) {
                                      void switchRuntime(runtimeId).then(openSplit)
                                    } else {
                                      openSplit()
                                    }
                                  },
                                  secondaryHint: uiText('Split'),
                                  ...(task.archived || task.archivedAt
                                    ? {}
                                    : {
                                        runSettle: () => {
                                          const patch = {
                                            collection: 'tasks' as const,
                                            id: task.id,
                                            changes: {
                                              archived: {
                                                before: task.archived ?? null,
                                                after: true,
                                              },
                                            },
                                          }
                                          const profile = runtimeRegistry.profiles.find(
                                            (entry) => entry.id === runtimeId,
                                          )
                                          const send =
                                            runtimeId === runtimeRegistry.activeId
                                              ? request(
                                                  '/api/workspace',
                                                  patch,
                                                  workspacePatchResultSchema,
                                                  'PATCH',
                                                )
                                              : profile
                                                ? readRuntime(
                                                    profile,
                                                    '/api/workspace',
                                                    patch,
                                                    workspacePatchResultSchema,
                                                    'PATCH',
                                                  )
                                                : null
                                          if (!send) return
                                          void send.then(() =>
                                            profile ? refreshRuntime(profile) : undefined,
                                          )
                                        },
                                      }),
                                }
                              }),
                              ...tasks.flatMap((task) => {
                                const pulls: Array<{
                                  number: number
                                  title: string
                                  subtitle?: string
                                }> = []
                                const seenNumbers = new Set<number>()
                                for (const linked of task.linkedPullRequests ?? []) {
                                  if (seenNumbers.has(linked.number)) continue
                                  seenNumbers.add(linked.number)
                                  pulls.push({
                                    number: linked.number,
                                    title: linked.title || task.title,
                                    subtitle: repoNameById.get(task.repositoryId),
                                  })
                                }
                                if (task.pullRequest && !seenNumbers.has(task.pullRequest.number)) {
                                  pulls.push({
                                    number: task.pullRequest.number,
                                    title: task.title,
                                    subtitle: [
                                      repoNameById.get(task.repositoryId),
                                      task.pullRequest.headBranch,
                                    ]
                                      .filter(Boolean)
                                      .join(' · '),
                                  })
                                }
                                return pulls.map((pr) => {
                                  const commandId = `dovo.federated.pr.${runtimeId}.${task.id}.${pr.number}`
                                  return {
                                    id: commandId,
                                    kind: 'pr' as const,
                                    title: `#${pr.number} ${pr.title}`,
                                    subtitle: pr.subtitle,
                                    category: computerLabel ? `PR · ${computerLabel}` : 'PR',
                                    aliases: [
                                      'pr',
                                      'pull',
                                      `#${pr.number}`,
                                      String(pr.number),
                                      task.title,
                                      computerLabel ?? '',
                                    ].filter(Boolean),
                                    run: () => {
                                      rememberJump(commandId)
                                      openPaletteThread(runtimeId, task.id, task.title)
                                    },
                                  }
                                })
                              }),
                              ...repos.map((repo) => {
                                const commandId = `dovo.federated.repo.${runtimeId}.${repo.id}`
                                return {
                                  id: commandId,
                                  kind: 'project' as const,
                                  title: repo.name,
                                  subtitle: repo.path,
                                  category: computerLabel
                                    ? `${uiText('Project')} · ${computerLabel}`
                                    : uiText('Project'),
                                  aliases: [
                                    'project',
                                    'repo',
                                    repo.path,
                                    computerLabel ?? '',
                                  ].filter(Boolean),
                                  run: () => {
                                    rememberJump(commandId)
                                    const targetView =
                                      unifiedWorkspaceEnabled && !standaloneWindow
                                        ? { viewId: 'workspace' }
                                        : { viewId: 'tasks' }
                                    if (runtimeId !== runtimeRegistry.activeId) {
                                      void switchRuntime(runtimeId).then(
                                        () => void navigate(targetView),
                                      )
                                    } else {
                                      void navigate(targetView)
                                    }
                                  },
                                }
                              }),
                              ...terminals.map((session) => {
                                const commandId = `dovo.federated.terminal.${runtimeId}.${session.id}`
                                const standalone = session.taskId === STUDIO_TERMINAL_SCOPE
                                const owningTask = standalone
                                  ? undefined
                                  : entry.snapshot?.workspace.tasks.find(
                                      (item) => item.id === session.taskId,
                                    )
                                return {
                                  id: commandId,
                                  kind: 'terminal' as const,
                                  title: session.customTitle || session.title || uiText('Terminal'),
                                  subtitle: [
                                    owningTask?.title,
                                    session.exited ? uiText('Exited') : undefined,
                                  ]
                                    .filter(Boolean)
                                    .join(' · '),
                                  category: computerLabel
                                    ? `${uiText('Terminal')} · ${computerLabel}`
                                    : uiText('Terminal'),
                                  aliases: [
                                    'terminal',
                                    'shell',
                                    owningTask?.title ?? '',
                                    computerLabel ?? '',
                                  ].filter(Boolean),
                                  run: () => {
                                    rememberJump(commandId)
                                    if (!standalone) {
                                      openPaletteThread(
                                        runtimeId,
                                        session.taskId,
                                        owningTask?.title,
                                      )
                                      return
                                    }
                                    if (unifiedWorkspaceEnabled && !standaloneWindow) {
                                      const openTerminalInUnified = () =>
                                        void navigate(
                                          { viewId: 'workspace' },
                                          {
                                            unifiedHandoff: {
                                              kind: 'terminal',
                                              runtimeId,
                                              id: session.id,
                                            },
                                          },
                                        )
                                      if (runtimeId !== runtimeRegistry.activeId) {
                                        void switchRuntime(runtimeId).then(openTerminalInUnified)
                                      } else {
                                        openTerminalInUnified()
                                      }
                                      return
                                    }
                                    const targetNav = {
                                      viewId: 'terminals',
                                      entityId: JSON.stringify({ runtimeId, id: session.id }),
                                    }
                                    if (runtimeId !== runtimeRegistry.activeId) {
                                      void switchRuntime(runtimeId).then(
                                        () => void navigate(targetNav),
                                      )
                                    } else {
                                      void navigate(targetNav)
                                    }
                                  },
                                }
                              }),
                            ]
                          })
                        })()
                      : (liveWorkspace.snapshot?.workspace.tasks ?? [])
                          .filter((task) => task.bot && !task.archivedAt && !task.replica)
                          .map((task) => ({
                            id: `dovo.bot.${task.id}`,
                            kind: 'thread' as const,
                            title: task.title,
                            category: uiText('Bot'),
                            aliases: [task.bot?.role ?? '', 'bot', 'assistant'].filter(Boolean),
                            run: () =>
                              openPaletteThread(runtimeRegistry.activeId, task.id, task.title),
                          }))),
                    ...readAppPreferences().savedFilterViews.map((view) => ({
                      id: `saved-view.${view.id}`,
                      title: `Open saved ${view.kind} view: ${view.name}`,
                      run: () => navigate({ viewId: view.kind, entityId: `saved-view:${view.id}` }),
                    })),
                    ...(liveWorkspace.snapshot?.harnessPluginsSupported
                      ? [
                          {
                            id: 'agent-plugin-marketplaces',
                            title: 'Browse agent plugin marketplaces',
                            run: () =>
                              navigate({ viewId: 'studio-extensions', entityId: 'agent-plugins' }),
                          },
                        ]
                      : []),
                    ...buildScopedPaletteCommands({
                      runtimes: liveWorkspace.runtimes,
                      settingsViews,
                      navigate,
                      onOpenOutbox: () => setOutboxOpen(true),
                    }),
                    ...extensionCommands,
                  ],
                  registered: commands.current.values(),
                })}
              />
            </Suspense>
          )}
          <OfflineOutboxDrawer
            open={outboxOpen}
            onOpenChange={setOutboxOpen}
            connection={connection}
            connected={connected}
          />
        </div>
      </SidebarHeaderLayout>
    </StudioHostProvider>
  )
}
