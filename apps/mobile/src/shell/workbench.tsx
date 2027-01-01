import { MobileDictationProvider } from '../tasks/composer/dictation-provider'
import { recordClientAction } from '@dovo/protocol'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSoftwareKeyboard } from './use-software-keyboard'
import { PreferenceStorageNotice } from '../runtime/preferences/storage-notice'
import { LinkBrowser } from '../ui/content/open-link'
import { openQuickOpen, QuickOpenSheet } from './quick-open'
import { iconAssets } from '../ui/controls/icon-assets'
import { nativeEffect, mobileWorkflow } from '../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../runtime/state/application-state'
import { ConnectionPill, FloatingPills } from '../runtime/connection/connection-status'
import { NativeTabs } from 'expo-router/unstable-native-tabs'
import { Stack, router, useGlobalSearchParams, useIsFocused, usePathname } from 'expo-router'
import { taskHref } from './task-route'
import { issueHref, jiraIssueHref, pipelineHref } from './source-route'
import {
  collectionPath,
  hiddenWorkbenchTab,
  workbenchRoute,
  type WorkbenchTab as Tab,
} from './route-paths'
import { useCompanionDeepLinks } from './companion-deep-links'
import { useKeyboardBridge } from '../keyboard/keyboard-bridge'
import { BiometricLockGate } from '../ui/security/biometric-lock'
import { useShortcuts } from './shortcuts'
import { launchRouteClaimed } from './launch-route'
import { KeyboardCommands, type KeyboardCommand } from './keyboard-commands'
import { threadJump } from './thread-jump'
import { dispatchKeyboardSearch, useKeyboardSearchAvailable } from './keyboard-search'
import {
  preferencesReady,
  readMobilePreferences,
  useMobilePreferences,
  useMobilePreferenceStorage,
  useCarMode,
} from '../runtime/preferences/app-preferences'
import { NewTask } from '../tasks/creation/new-task'
import { ShareInboxSheet } from '../tasks/creation/share-inbox-sheet'
import { parseOpenThreadRoute, type OpenThreadRef } from '../tasks/creation/share-to-thread'
import { CreationTarget } from '../runtime/connection/creation-target'
import { TaskListViewProvider } from '../tasks/list/task-list-view'
import { responses, prepareRuntimeTask, runtimeSyncOnline } from '@dovo/protocol'
import { NavigationContext, type StudioNavigation, type WorkTarget } from './navigation'
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ComponentType,
  type ReactNode,
} from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  View as NativeView,
} from 'react-native'
import { IconButton } from '../ui/controls/icon-button'
import { Text } from '../ui/content/text'
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { SafeAreaView as NativeSafeAreaView } from 'react-native-screens/experimental'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/provider'
import {
  sameRuntimeSlice,
  useRuntimeLiveRef,
  useSelectedRuntime,
} from '../runtime/connection/selector'
import { createMobileExtensions } from './extensions'
import { useTheme } from '../ui/theme'
import { ChromeInsetsContext } from '../ui/layout/chrome-insets'
import { iosMajor, useFloatingChrome } from '../ui/layout/floating-chrome'
const SceneContext = createContext<{
  scenes: Record<string, ReactNode>
  navigations: Record<Tab, StudioNavigation>
  shortcutSaved: boolean
  /** New thread is off: no computer is online and none has saved its projects on this phone. */
  neverLoadedOffline: boolean
  error: string
  tabBar: {
    hidden: boolean
    active: Tab
    car: boolean
    hasProfiles: boolean
    canStartThread: boolean
    newThread: () => void
  }
} | null>(null)
/** Only actual bottom tabs live in this navigator; menu destinations use the parent stack. */
export function WorkbenchTabs() {
  const uiText = useInterfaceText()

  const context = useContext(SceneContext)
  const { colors } = useTheme()
  const floating = useFloatingChrome()
  const { browserWorkspaceEnabled, terminalWorkspaceEnabled } = useMobilePreferences()
  if (!context) return null
  const { hidden, active, car, hasProfiles, canStartThread, newThread } = context.tabBar
  return (
    <NativeTabs
      hidden={hidden}
      tintColor={colors.accent}
      {...(floating ? undefined : { backgroundColor: colors.surface, blurEffect: 'none' })}
      // Before iOS 26 the bar turns clear when UIKit cannot find a scroll view beneath it.
      disableTransparentOnScrollEdge={!floating || iosMajor < 26}
      backBehavior="history"
      unstable_nativeProps={{ ios: { prominentScreenKey: 'compose' } }}
    >
      <NativeTabs.Trigger
        name="(tasks)"
        disableAutomaticContentInsets={Platform.OS === 'ios'}
        testID="Tab Tasks"
        listeners={{
          tabPress: () => {
            if (active === 'tasks') router.dismissTo('/')
          },
        }}
      >
        <NativeTabs.Trigger.Icon src={iconAssets.tasks} renderingMode="template" />
        <NativeTabs.Trigger.Label>{uiText('Threads')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="pulls"
        hidden={car}
        disableAutomaticContentInsets={Platform.OS === 'ios'}
        testID="Tab PRs"
        disabled={!hasProfiles}
        listeners={{
          tabPress: () => active === 'pulls' && router.dismissTo('/pulls'),
        }}
      >
        <NativeTabs.Trigger.Icon src={iconAssets.pulls} renderingMode="template" />
        <NativeTabs.Trigger.Label>{uiText('PRs')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="browser"
        hidden={car || !browserWorkspaceEnabled}
        disableAutomaticContentInsets={Platform.OS === 'ios'}
        testID="Tab Browser"
        listeners={{
          tabPress: () => active === 'browser' && router.dismissTo('/browser'),
        }}
      >
        <NativeTabs.Trigger.Icon src={iconAssets.web} renderingMode="template" />
        <NativeTabs.Trigger.Label>{uiText('Browser')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="terminal"
        hidden={car || !terminalWorkspaceEnabled}
        disableAutomaticContentInsets={Platform.OS === 'ios'}
        testID="Tab Terminal"
        listeners={{
          tabPress: () => active === 'terminal' && router.dismissTo('/terminal'),
        }}
      >
        <NativeTabs.Trigger.Icon src={iconAssets.terminal} renderingMode="template" />
        <NativeTabs.Trigger.Label>{uiText('Terminal')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="compose"
        role="search"
        hidden={Platform.OS !== 'ios'}
        accessibilityLabel={uiText('New thread')}
        testID="New thread"
        disabled={!canStartThread}
        // This is an action: preserve the current tab and its navigation history.
        unstable_nativeProps={{
          preventNativeSelection: true,
          // Expo's role sets systemItem; newer iOS versions need the native search role
          // as well to keep this action detached from the collection tabs.
          ios: { role: 'search', automaticallyActivatesSearch: true },
        }}
        listeners={{
          tabPress: newThread,
        }}
      >
        <NativeTabs.Trigger.Icon src={iconAssets.add} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>{uiText('New thread')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
function WorkbenchNotices({ topInset }: { topInset: number }) {
  const { styles } = useTheme()
  const context = useContext(SceneContext)
  return (
    <NativeView style={{ paddingTop: topInset }}>
      <PreferenceStorageNotice />
      {context?.shortcutSaved && (
        <Text style={[styles.muted, { paddingHorizontal: 16, paddingVertical: 8 }]}>
          <InterfaceText>
            {'Shared input saved on this phone. Pair or reconnect to review it.'}
          </InterfaceText>
        </Text>
      )}
      {context?.neverLoadedOffline && (
        <Text style={[styles.muted, { paddingHorizontal: 16, paddingVertical: 8 }]}>
          <InterfaceText>
            {
              'Connect once to load a computer’s projects and settings. You can then draft and save messages offline.'
            }
          </InterfaceText>
        </Text>
      )}
      {!!context?.error && (
        <Text
          accessibilityRole="alert"
          style={[styles.error, { paddingHorizontal: 16, paddingVertical: 8 }]}
        >
          {context.error}
        </Text>
      )}
    </NativeView>
  )
}
/** Notices take the space under a floating header, so the screen below them starts clear of it. */
function WorkbenchBody({
  children,
  top,
  bottom,
}: {
  children: ReactNode
  top: 'header' | 'screen' | 'none'
  bottom: boolean
}) {
  const context = useContext(SceneContext)
  const storage = useMobilePreferenceStorage()
  const insets = useSafeAreaInsets()
  const floating = useFloatingChrome()
  const notices =
    !!storage.error || !!context?.shortcutSaved || !!context?.neverLoadedOffline || !!context?.error
  const covered = Platform.OS === 'ios' && (top === 'screen' || (top === 'header' && floating))
  const coveredTop = covered ? insets.top : 0
  const chrome = useMemo(
    () => ({
      top: notices || top !== 'header' ? 0 : coveredTop,
      bottom: floating && !bottom ? insets.bottom : 0,
    }),
    [notices, top, coveredTop, floating, bottom, insets.bottom],
  )
  return (
    <>
      {notices && <WorkbenchNotices topInset={coveredTop} />}
      <ChromeInsetsContext.Provider value={chrome}>{children}</ChromeInsetsContext.Provider>
    </>
  )
}
// Solid iOS bars push the route clear of them. Floating bars cover it, so the route
// spans the display and each scroll view insets its own content.
function WorkbenchSafeArea({
  children,
  top = 'header',
  bottom = false,
}: {
  children: ReactNode
  /** The browser places its own controls under the status bar, and a sidebar is already inset. */
  top?: 'header' | 'screen' | 'none'
  bottom?: boolean
}) {
  const floating = useFloatingChrome()
  const body = (
    <WorkbenchBody top={top} bottom={bottom}>
      {children}
    </WorkbenchBody>
  )
  if (Platform.OS === 'ios')
    return (
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1 }} edges={top === 'header' && !floating ? ['top'] : []}>
          <NativeSafeAreaView edges={{ left: true, right: true, bottom }}>
            {body}
          </NativeSafeAreaView>
        </SafeAreaView>
      </SafeAreaProvider>
    )
  return (
    <NativeSafeAreaView edges={{ top: top === 'header', left: true, right: true, bottom }}>
      {body}
    </NativeSafeAreaView>
  )
}

export function WorkbenchScene({ tab, sidebar = false }: { tab: Tab | 'scm'; sidebar?: boolean }) {
  const context = useContext(SceneContext)
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const focused = useIsFocused()
  const pathname = usePathname()
  const navigation = context?.navigations[tab === 'scm' ? 'tasks' : tab]
  const navValue = useMemo(
    () =>
      navigation
        ? {
            ...navigation,
            focused: navigation.focused && focused,
            navigate: (view: string, id?: string, runtimeId?: string) => {
              if (sidebar && pathname !== '/' && view === 'tasks' && id && runtimeId) {
                Keyboard.dismiss()
                const live = runtimeRef.current
                const profile = live.profiles.find((entry) => entry.id === runtimeId)
                if (profile) {
                  prepareRuntimeTask(profile.connection, id)
                  if (
                    !live.recovering &&
                    runtimeId !== live.activeId &&
                    !runtimeSyncOnline(profile.connection)
                  )
                    void live.refreshRuntime(profile).catch(() => undefined)
                }
                router.replace(taskHref(runtimeId, id))
              } else navigation.navigate(view, id, runtimeId)
            },
          }
        : null,
    [navigation, focused, sidebar, pathname, runtimeRef],
  )
  if (!context || !navValue) return null
  return (
    <NavigationContext.Provider value={navValue}>
      <WorkbenchSafeArea top={sidebar ? 'none' : tab === 'browser' ? 'screen' : 'header'}>
        {context.scenes[tab] ?? null}
      </WorkbenchSafeArea>
    </NavigationContext.Provider>
  )
}
export function WorkbenchTaskRoute({ children }: { children: ReactNode }) {
  return <WorkbenchDetailRoute tab="tasks">{children}</WorkbenchDetailRoute>
}
export function WorkbenchDetailRoute({
  tab,
  children,
  bottomInset,
}: {
  tab: Tab
  children: ReactNode
  /** `scroll` content runs to the bottom edge under floating bars. `fixed` content never does. */
  bottomInset?: 'scroll' | 'fixed'
}) {
  const floating = useFloatingChrome()
  const context = useContext(SceneContext)
  const focused = useIsFocused()
  const navigation = context?.navigations[tab]
  const navValue = useMemo(
    () =>
      navigation
        ? {
            ...navigation,
            focused: navigation.focused && focused,
          }
        : null,
    [navigation, focused],
  )
  if (!context || !navValue) return null
  return (
    <NavigationContext.Provider value={navValue}>
      <WorkbenchSafeArea
        bottom={bottomInset === 'fixed' || (bottomInset === 'scroll' && !floating)}
      >
        {children}
      </WorkbenchSafeArea>
    </NavigationContext.Provider>
  )
}
const isTransientPeerSyncError = (message: string) =>
  /Internet connection failed|Could not reach Dovo Connect|Computer is offline|Setup timed out while/i.test(
    message,
  )

const selectWorkbenchRuntime = (runtime: Runtime) => {
  const activeOverviewError = runtime.overviews.find(
    (entry) => entry.profile.id === runtime.activeId,
  )?.error
  const filteredError =
    runtime.error && runtime.error !== activeOverviewError
      ? runtime.error
          .split('\n')
          .filter((line) => line.trim() && !isTransientPeerSyncError(line))
          .join('\n')
      : ''
  return {
    ready: runtime.ready,
    activeId: runtime.activeId,
    profiles: runtime.profiles,
    readRuntime: runtime.readRuntime,
    hasOnlineComputer: runtime.overviews.some((entry) => entry.connected),
    // A saved workspace is enough to write a draft. It is sent when the computer reconnects.
    canStartThread: runtime.overviews.some((entry) => entry.connected || !!entry.snapshot),
    neverLoadedOffline:
      runtime.overviews.length > 0 &&
      runtime.overviews.every((entry) => !entry.connected && !entry.snapshot && !!entry.error),
    artifactsEnabled: runtime.overviews.some((entry) => entry.snapshot?.artifactsEnabled),
    dashboardsEnabled: runtime.overviews.some((entry) => entry.snapshot?.dashboardsSupported),
    workbenchError: filteredError,
  }
}
export function Workbench() {
  const uiText = useInterfaceText()

  const { colors, styles, mode } = useTheme()

  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const runtime = useSelectedRuntime(runtimeProvider, selectWorkbenchRuntime, sameRuntimeSlice),
    [extensions] = useApplicationState(createMobileExtensions)
  const [work, setWork] = useApplicationState<{
    target: WorkTarget
    runtimeId: string | null
  } | null>(null)
  const pathname = usePathname()
  const routeParams = useGlobalSearchParams<{
    runtimeId?: string
    repositoryId?: string
    itemId?: string
    taskId?: string
    url?: string
  }>()
  // Cold source links must prepare the correct retained collection underneath the detail.
  useEffect(() => {
    const { runtimeId, repositoryId, itemId, url } = routeParams
    const kind = pathname.startsWith('/issues/item/')
      ? 'issue'
      : pathname.startsWith('/pulls/pipeline/')
        ? 'pipeline'
        : undefined
    if (!kind || !runtimeId || runtimeId !== runtime.activeId || !repositoryId || !itemId) return
    setWork((previous) =>
      previous?.runtimeId === runtimeId &&
      previous.target.kind === kind &&
      previous.target.repositoryId === repositoryId &&
      previous.target.id === itemId &&
      previous.target.url === url
        ? previous
        : {
            runtimeId,
            target: {
              kind,
              repositoryId,
              id: itemId,
              url,
            },
          },
    )
  }, [
    pathname,
    routeParams.runtimeId,
    routeParams.repositoryId,
    routeParams.itemId,
    routeParams.url,
    runtime.activeId,
  ])
  const { tab: active, detail: routeDetail } = workbenchRoute(pathname)
  const car = useCarMode()
  const {
    browserWorkspaceEnabled,
    terminalWorkspaceEnabled,
    ready: workspacePreferencesReady,
  } = useMobilePreferences()
  const { artifactsEnabled, dashboardsEnabled, hasOnlineComputer, canStartThread } = runtime
  useEffect(() => {
    if (runtime.ready && active === 'dashboards' && (!dashboardsEnabled || car)) router.replace('/')
  }, [runtime.ready, active, dashboardsEnabled, car])
  useEffect(() => {
    if (runtime.ready && active === 'artifacts' && (!artifactsEnabled || car)) router.replace('/')
  }, [runtime.ready, active, artifactsEnabled, car])
  useEffect(() => {
    if (!workspacePreferencesReady) return
    if (hiddenWorkbenchTab(active, { browserWorkspaceEnabled, terminalWorkspaceEnabled, car }))
      router.replace('/')
  }, [active, car, browserWorkspaceEnabled, terminalWorkspaceEnabled, workspacePreferencesReady])
  const [screens, setScreens] = useApplicationState<Record<string, ComponentType>>({}),
    [loadError, setLoadError] = useApplicationState('')
  useEffect(() => {
    // Tasks greets a first-run user with pairing; other collections have nothing to show yet.
    if (
      runtime.ready &&
      !runtime.profiles.length &&
      active !== 'settings' &&
      active !== 'tasks' &&
      active !== 'browser' &&
      active !== 'terminal' &&
      active !== 'workspace'
    )
      router.replace('/')
  }, [runtime.ready, runtime.profiles.length, active])
  // Settings → General → Open on launch: once per cold start, and only from the default Tasks
  // tab, so deep links and notification taps still open where they point. Saved preferences can
  // load after a notification tap opens a thread, so check the current route when they arrive.
  const launched = useRef(false)
  const currentPath = useRef(pathname)
  currentPath.current = pathname
  useEffect(() => {
    if (launched.current || !runtime.ready || !runtime.profiles.length) return
    launched.current = true
    void preferencesReady.then(() => {
      const { launchTab, carMode } = readMobilePreferences()
      // Car mode only has Tasks and Settings, so it always opens on Tasks.
      const tab = carMode ? 'tasks' : launchTab
      if (
        currentPath.current === '/' &&
        !launchRouteClaimed() &&
        tab !== 'tasks' &&
        tab !== 'inbox'
      )
        router.replace(tab === 'jobs' ? '/settings/automations' : `/${tab}`)
    })
  }, [runtime.ready, runtime.profiles.length])
  // Car mode: Tasks and Settings only.
  useCompanionDeepLinks()
  useKeyboardBridge()
  const shortcuts = useShortcuts()
  const routedShortcut = useRef('')
  const [lastOpenThread, setLastOpenThread] = useApplicationState<OpenThreadRef | null>(null)
  useEffect(() => {
    const parsed = parseOpenThreadRoute(pathname)
    if (parsed) setLastOpenThread(parsed)
  }, [pathname])
  const newThread = useCallback(() => {
    if (canStartThread) router.push('/new', { withAnchor: true })
  }, [canStartThread])
  const searchAvailable = useKeyboardSearchAvailable()
  const keyboardCommands = useMemo<KeyboardCommand[]>(() => {
    const commands: KeyboardCommand[] = []
    if (!car && ((pathname === '/' && searchAvailable) || pathname !== '/')) commands.push('search')
    if (canStartThread && pathname !== '/new') commands.push('newThread')
    if (router.canGoBack()) commands.push('back')
    if (!car) commands.push('jump')
    return commands
  }, [pathname, car, searchAvailable, canStartThread])
  const onKeyboardCommand = useCallback(
    (command: KeyboardCommand) => {
      if (command === 'search' && !car) {
        if (pathname === '/' && searchAvailable) dispatchKeyboardSearch()
        else openQuickOpen()
      }
      if (command === 'newThread' && pathname !== '/new') newThread()
      if (command === 'back' && router.canGoBack()) router.back()
    },
    [pathname, car, searchAvailable, newThread],
  )
  useEffect(() => {
    if (
      !shortcuts.input ||
      (!hasOnlineComputer && shortcuts.input.source !== 'share') ||
      routedShortcut.current === shortcuts.input.id
    )
      return
    routedShortcut.current = shortcuts.input.id
    // A shortcut can arrive while a native thread or Projects screen covers the list.
    // Bring its draft creation scene into view before consuming the inbox item.
    router.navigate('/')
  }, [hasOnlineComputer, shortcuts.input])
  const keyboard = useSoftwareKeyboard()
  const floating = useFloatingChrome()
  const detail = active === 'settings' ? pathname.startsWith('/settings/automations/') : routeDetail
  const finishShortcut = (runtimeId?: string, taskId?: string) => {
    return runClientEffect(
      mobileWorkflow(function* () {
        const input = shortcuts.input
        if (!input) return
        return yield* mobileWorkflow(function* () {
          if (runtimeId && input.source !== 'share') {
            const owner = runtimeRef.current.profiles.find((entry) => entry.id === runtimeId)
            if (!owner) return yield* Effect.fail(new Error('This computer is no longer saved'))
            yield* nativeEffect(() =>
              runtimeRef.current.readRuntime(owner, '/api/shortcuts/received', input, responses.ok),
            )
          }
          yield* nativeEffect(() => shortcuts.consume(input.id))
          if (runtimeId && taskId)
            router.navigate(taskHref(runtimeId, taskId), {
              withAnchor: true,
            })
        }).pipe(
          Effect.catch((e) =>
            nativeEffect(() => {
              setLoadError(String(e))
            }),
          ),
        )
      }),
    )
  }
  // Without a computer only Threads (first-run welcome) and Settings have anything to show.
  const selected =
    active === 'workspace'
      ? 'tasks'
      : ['browser', 'terminal'].includes(active)
        ? active
        : !runtime.profiles.length
          ? active === 'tasks' && pathname !== '/projects'
            ? 'tasks'
            : 'settings'
          : active === 'tasks' && pathname === '/projects'
            ? 'scm'
            : active
  useEffect(() => {
    let stopped = false
    setLoadError('')
    void runClientEffect(
      nativeEffect(() => extensions.view(selected))
        .pipe(
          Effect.flatMap((View) =>
            nativeEffect(() => {
              if (!stopped)
                setScreens((current) =>
                  current[selected] === View
                    ? current
                    : {
                        ...current,
                        [selected]: View,
                      },
                )
            }),
          ),
        )
        .pipe(
          Effect.catch((error) =>
            nativeEffect(() => {
              if (!stopped) setLoadError(String(error))
            }),
          ),
        ),
    )
    return () => {
      stopped = true
    }
  }, [selected, extensions])
  useEffect(
    () => () => {
      void runClientEffect(
        nativeEffect(() => extensions.host.dispose()).pipe(
          Effect.catch((error) =>
            nativeEffect(() => console.error('Mobile extension shutdown failed', error)),
          ),
        ),
      )
    },
    [extensions],
  )
  const navigate = useCallback(
    (view: string, id?: string, runtimeId?: string) => {
      recordClientAction('navigation', 'app')
      Keyboard.dismiss()
      if (view === 'tasks' && id) {
        const host = runtimeId
        const live = runtimeRef.current
        const profile = live.profiles.find((profile) => profile.id === host)
        if (profile) {
          prepareRuntimeTask(profile.connection, id)
          if (
            !live.recovering &&
            host &&
            host !== live.activeId &&
            !runtimeSyncOnline(profile.connection)
          )
            void live.refreshRuntime(profile).catch(() => undefined)
        }
        if (host)
          router.navigate(taskHref(host, id), {
            withAnchor: true,
          })
        return
      }
      if (view === 'scm') {
        router.push('/projects', {
          withAnchor: true,
        })
        return
      }
      if (view === 'jobs') {
        router.navigate('/settings/automations')
        return
      }
      router.navigate(collectionPath(view))
    },
    [runtimeRef],
  )
  const navigations = useMemo(() => {
    const value = (tab: Tab) => ({
      workTarget:
        work?.runtimeId === runtime.activeId &&
        ((tab === 'issues' && work.target.kind === 'issue') ||
          (tab === 'pulls' && work.target.kind === 'pipeline'))
          ? work.target
          : undefined,
      openWork: (target: WorkTarget) => {
        Keyboard.dismiss()
        setWork({
          target,
          runtimeId: runtime.activeId,
        })
        if (target.id && runtime.activeId) {
          const href = target.kind === 'issue' ? issueHref : pipelineHref
          router.navigate(
            target.kind === 'issue' && target.jiraSourceId
              ? jiraIssueHref(runtime.activeId, target.jiraSourceId, target.id, target.url)
              : href(runtime.activeId, target.repositoryId, target.id, target.url),
            {
              withAnchor: true,
            },
          )
        } else router.navigate(target.kind === 'issue' ? '/issues' : '/pulls')
      },
      focused: active === tab,
      navigate,
    })
    return {
      tasks: value('tasks'),
      bots: value('bots'),
      issues: value('issues'),
      pulls: value('pulls'),
      artifacts: value('artifacts'),
      dashboards: value('dashboards'),
      browser: value('browser'),
      terminal: value('terminal'),
      workspace: value('workspace'),
      settings: value('settings'),
    }
  }, [active, navigate, work, runtime.activeId])
  // Native tabs keep their visited screens mounted, preserving filters and scroll position.
  // Unified collections retain their filters and position when opening work on another computer.
  const scenes = useMemo(() => {
    const content: Record<string, ReactNode> = {}
    for (const tab of [
      'tasks',
      'bots',
      'issues',
      'pulls',
      'artifacts',
      'dashboards',
      'browser',
      'terminal',
      'workspace',
      'settings',
      'scm',
    ] as const) {
      const View = screens[tab]
      content[tab] =
        !runtime.ready || !View ? (
          <ActivityIndicator
            style={{
              flex: 1,
            }}
            color={colors.accent}
          />
        ) : (
          // A solid tab bar pushes the scene above it. A floating one covers the scene.
          <NativeSafeAreaView
            edges={{
              bottom: Platform.OS === 'ios' && !floating && !keyboard && tab !== 'browser',
            }}
          >
            <View key={tab} />
            {tab !== 'settings' && tab !== 'browser' && (
              <FloatingPills>
                <ConnectionPill />
              </FloatingPills>
            )}
            {Platform.OS !== 'ios' && tab !== 'browser' && (
              <FloatingPills>
                <NativeView style={{ alignSelf: 'flex-end', paddingRight: 16 }}>
                  <IconButton
                    label={uiText('New thread')}
                    icon="add"
                    variant="filled"
                    size={48}
                    disabled={!canStartThread}
                    onPress={newThread}
                  />
                </NativeView>
              </FloatingPills>
            )}
          </NativeSafeAreaView>
        )
    }
    return content
  }, [
    screens,
    runtime.ready,
    runtime.activeId,
    keyboard,
    floating,
    canStartThread,
    newThread,
    uiText,
  ])
  const content =
    shortcuts.input && (hasOnlineComputer || shortcuts.input.source === 'share')
      ? {
          ...scenes,
          tasks:
            shortcuts.input.source === 'share' ? (
              <>
                {scenes.tasks}
                <ShareInboxSheet
                  key={shortcuts.input.id}
                  initial={shortcuts.input}
                  saveShare={shortcuts.saveShare}
                  preferredThread={lastOpenThread}
                  onRetryShare={() => {
                    if (shortcuts.input) shortcuts.retryShare(shortcuts.input.id)
                  }}
                  onDone={(runtimeId, id) => {
                    void finishShortcut(runtimeId, id)
                  }}
                  onCancel={() => {
                    void finishShortcut()
                  }}
                />
              </>
            ) : (
              <CreationTarget
                alwaysChoose
                key={shortcuts.input.id}
                title={uiText('New thread from Shortcut')}
                onClose={() => {
                  void finishShortcut()
                }}
              >
                {(runtimeId) => (
                  <NewTask
                    initial={shortcuts.input}
                    onRetryShare={() => {
                      if (shortcuts.input) shortcuts.retryShare(shortcuts.input.id)
                    }}
                    onCreated={(id) => {
                      void finishShortcut(runtimeId, id)
                    }}
                    onCancel={() => {
                      void finishShortcut()
                    }}
                  />
                )}
              </CreationTarget>
            ),
        }
      : scenes
  const shortcutSaved =
    !!shortcuts.input && shortcuts.input.source !== 'share' && !hasOnlineComputer
  const error = loadError || shortcuts.error || runtime.workbenchError
  const sceneContext = useMemo(
    () => ({
      scenes: content,
      navigations,
      shortcutSaved,
      neverLoadedOffline: runtime.neverLoadedOffline,
      error,
      tabBar: {
        hidden: keyboard || detail || active === 'browser',
        active,
        car,
        hasProfiles: !!runtime.profiles.length,
        canStartThread,
        newThread,
      },
    }),
    [
      content,
      navigations,
      shortcutSaved,
      runtime.neverLoadedOffline,
      error,
      keyboard,
      detail,
      active,
      car,
      runtime.profiles.length,
      canStartThread,
      newThread,
    ],
  )
  return (
    <KeyboardCommands
      enabledCommands={keyboardCommands}
      onCommand={onKeyboardCommand}
      onJump={threadJump.select}
      onJumpHold={threadJump.hold}
    >
      <SafeAreaView style={styles.screen} edges={Platform.OS === 'ios' ? [] : ['top']}>
        <KeyboardAvoidingView
          style={styles.screen}
          enabled={keyboard}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <MobileDictationProvider
            draftKey={
              routeParams.taskId && routeParams.runtimeId
                ? `dovo.draft.${encodeURIComponent(routeParams.runtimeId)}.${routeParams.taskId}`
                : undefined
            }
          >
            <TaskListViewProvider>
              <SceneContext.Provider value={sceneContext}>
                <Stack
                  screenOptions={{
                    headerShown: false,
                    statusBarStyle: mode === 'dark' ? 'light' : 'dark',
                  }}
                >
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen name="(more)" />
                  <Stack.Screen name="jobs" />
                </Stack>
                {/* Link previews can open from any tab and need its navigation host. */}
                <NavigationContext.Provider value={navigations[active]}>
                  <LinkBrowser />
                  <QuickOpenSheet />
                </NavigationContext.Provider>
                <BiometricLockGate />
              </SceneContext.Provider>
            </TaskListViewProvider>
          </MobileDictationProvider>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </KeyboardCommands>
  )
}
