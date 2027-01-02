import { useBrowserPinSync } from '@dovo/studio-core/browser-pin-sync'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { BrowserPinSharing } from './browser-pin-sharing'
import { useMobileBookmarkSync } from './browser-bookmark-sync'
import { MobileBrowserTransfer } from './browser-link-transfer'
import { BrowserTimezoneSettings } from './browser-timezone-settings'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useBrowserWorkspace } from './browser-workspace'
import { BrowserCertificateSheet } from './browser-certificate-sheet'
import { BrowserBarSurface } from './browser-bar-surface'
import {
  browserHostLabel,
  useBrowserAgentActive,
  useWebViewLoad,
  type BrowserActivity,
} from './browser-liveliness'
import { useWebViewRecovery } from '../ui/content/use-webview-recovery'
import { BrowserLoadProgress } from './browser-load-progress'
import { browserCopy } from './browser-copy'
import { BrowserFindBar } from './browser-find-bar'
import {
  BrowserNavigation,
  BrowserTabsGlyph,
  TAB_BAR_GAP,
  TAB_BAR_HORIZONTAL_INSET,
  TAB_BAR_PILL_HEIGHT,
} from './browser-navigation'
import {
  BROWSER_FIND_CHANNEL,
  browserPageCapabilities,
  buildFindInPageScript,
  parseBrowserFindMessage,
  shareBrowserPage,
  webViewDesktopSiteProps,
} from './browser-page-tools'
import { useSoftwareKeyboard } from '../shell/use-software-keyboard'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SafeAreaView as NativeSafeAreaView } from 'react-native-screens/experimental'
import { WorkspaceRowLayoutSheet } from '../workspace/row-layout-settings'
import { WorkspaceRowContent } from '../workspace/row-content'
import { websiteRowValues } from '../workspace/website-row-values'
import * as Clipboard from 'expo-clipboard'
import { randomUUID } from 'expo-crypto'
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import {
  Alert,
  BackHandler,
  type GestureResponderEvent,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  Share,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { useBrowserBar } from './use-browser-bar'
import { BrowserDraftThreadPicker } from './browser-draft-thread-picker'
import { WebView } from 'react-native-webview'
import { BrowserSearchSettings } from './browser-search-settings'
import { WebsiteCustomizationEditor } from './website-customization-editor'
import { BrowserThreadPanel } from './browser-thread-panel'
import { BrowserSnoozeSheet } from './browser-snooze-sheet'
import { BrowserLocalProfileSection } from './browser-local-profile-section'
import {
  canRemoveLocalProfile,
  isValidLocalProfileId,
  localProfileCopy,
  mergeLocalProfileIds,
  resolveLocalBrowserProfileCapability,
} from './browser-profiles-support'
import { BrowserGroupsSheet } from './browser-groups-sheet'
import { BrowserSectionsSheet } from './browser-sections-sheet'
import {
  browserProfilesResultSchema,
  browserSelectionSchema,
  remoteBrowserFindResultSchema,
  remoteFindIndex,
  decodeResult,
  responses,
  selectedBrowserText,
  STUDIO_BROWSER_SCOPE,
  studioReference,
  deviceSyncKeySchema,
  isPrivateBrowserProfile,
  browserOverviewItemKind,
  browserTabCategory,
  canNestBrowserTabUnder,
  collectBrowserTabDescendantIds,
  collectFieldFilterSuggestions,
  extractUrlHostname,
  groupBrowserOverviewItems,
  isNestableBrowserTab,
  normalizeBrowserOverviewSections,
  partitionBrowserTabGroups,
  runtimeComputerName,
  tomorrowBrowserTabWake,
  cleanBrowserTabs,
  browserTabActivitySchema,
  remoteBrowserCloseResultSchema,
  type BrowserSectionFilterField,
  type BrowserTabCategory,
  type BrowserTabGroupColor,
  type BrowserTabTreeRow,
  type BrowserProfile,
  type BrowserSearchEngine,
  type BrowserWebsiteCustomization,
  browserWebsiteCustomizationScript,
  websiteCustomizationPrompt,
} from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { RuntimeScope } from '../runtime/connection/provider'
import {
  sameArrayBy,
  sameBrowserOverview,
  useRuntimeLiveRef,
  useSelectedRuntime,
} from '../runtime/connection/selector'
import {
  useBrowserTabProfilesWithRuntime,
  type BrowserProfileTab,
} from './use-browser-tab-profiles'
import { useNavigation } from '../shell/navigation'
import {
  useMobilePreferences,
  useWorkspaceRowLayout,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { appendRuntimeDraft } from '../tasks/draft/use-draft'
import { usePreviewActive } from '../tasks/preview/use-preview-active'
import { useScreenActive } from '../runtime/state/app-active'
import { usePowerConstrained } from '../runtime/state/power'
import { RemoteBrowser } from '../tasks/preview/remote-browser'
import { BrowserActivityPill } from '../tasks/preview/browser-toolbar'
import {
  DovoWebKitBrowser,
  DovoWebKitBrowserView,
  useNativeBrowser,
  useNativeBrowserScroll,
  type BrowserTabState,
} from './native-browser'
import { prepareNativeTab, closeNativeTab } from './native-session'
import { Action } from '../ui/controls/action'
import { Icon } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { Choice } from '../ui/controls/choice'
import { Field, SearchField } from '../ui/controls/field'
import { designTokens } from '@dovo/design'
import { Text } from '../ui/content/text'
import { triggerNotificationHaptic, triggerSelectionHaptic } from '../ui/haptics'
import { AppScrollView } from '../ui/layout/scroll'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { ScreenHeader } from '../ui/layout/screen-header'
import {
  adjacentActiveBrowserTab,
  promoteTab,
  remotePreviewTab,
  tabFromSavedPage,
  inactivePreviews,
  moveBrowserTab,
  browserAddress,
  browserTabSite,
  browserTabProjectName,
  browserTabThreadContext,
  recordPage,
  recentBrowserTargetThreads,
  recentTabs,
  visitTab,
  addTab,
  adoptNativeTab,
  closeTab,
  closeTabWithDescendants,
  nestBrowserTabInState,
  openNestedTabInState,
  unnestBrowserTabInState,
  toggleBookmark,
  toggleDesktopSite,
  togglePinnedTab,
  pageKey,
  appendBrowserDraft,
  BROWSER_HISTORY_RANGE_HOURS,
  BROWSER_TAB_GROUP_COLOR_HEX,
  applyTabGroup,
  ungroupBrowserTabs,
  removeTabGroup,
  restoreRemovedTabGroup,
  moveBookmarkFolder,
  sameBrowserProfileSource,
  saveProfileTabsAsBookmarks,
  clearBrowserHistory,
  type BrowserHistoryRangeHours,
  type BrowserTargetThread,
  type RemovedTabGroupSnapshot,
  type BrowserSelection,
  type BrowserTab,
} from './browser-state'

/** Parent owns the experimental route/menu gate. The native provider reports whether local profiles are isolated. */
export function BrowserScreen({ unified = false }: { unified?: boolean }) {
  const uiText = useInterfaceText()

  const { styles, colors, mode, highContrast, reduceMotion } = useTheme()
  const insets = useSafeAreaInsets()
  const keyboard = useSoftwareKeyboard()
  const { width } = useWindowDimensions()
  const compactLocalNavigation = width < 420
  const runtime = useSelectedRuntime(
    runtimeProvider,
    (value) => ({
      profiles: value.profiles,
      profile: value.profile,
      connected: value.connected,
      snapshot: value.snapshot,
      overviews: value.overviews,
      readRuntime: value.readRuntime,
      refreshRuntime: value.refreshRuntime,
    }),
    (a, b) =>
      a.profiles === b.profiles &&
      a.profile === b.profile &&
      a.connected === b.connected &&
      a.readRuntime === b.readRuntime &&
      a.refreshRuntime === b.refreshRuntime &&
      a.snapshot?.runtimeId === b.snapshot?.runtimeId &&
      a.snapshot?.browserPinnedTabsSyncSupported === b.snapshot?.browserPinnedTabsSyncSupported &&
      a.snapshot?.sharedPinnedTabsSupported === b.snapshot?.sharedPinnedTabsSupported &&
      a.snapshot?.sharedBrowserProfilesSupported === b.snapshot?.sharedBrowserProfilesSupported &&
      a.snapshot?.browserTransferSupported === b.snapshot?.browserTransferSupported &&
      a.snapshot?.deviceSyncKeySupported === b.snapshot?.deviceSyncKeySupported &&
      sameArrayBy(a.overviews, b.overviews, sameBrowserOverview),
  )
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const preferences = useMobilePreferences()
  const rowLayout = useWorkspaceRowLayout('website')
  const native = useNativeBrowser()
  const nativeAvailable = !!(
    native.status?.enabled &&
    native.status.browsingAvailable &&
    DovoWebKitBrowserView
  )
  const localProfileCapability = resolveLocalBrowserProfileCapability({
    status: native.status,
    platform: Platform.OS,
    hasNativeModule: !!DovoWebKitBrowser,
    hasNativeView: !!DovoWebKitBrowserView,
  })
  const nativePrivateAvailable = localProfileCapability.supportsPrivateProfiles
  const [nativeReady, setNativeReady] = useState('')
  const [nativeOpenError, setNativeOpenError] = useState('')
  const [nativeAttempt, setNativeAttempt] = useState(0)
  const [nativeProfileId, setNativeProfileId] = useState('')
  const [profileStores, setProfileStores] = useState<Record<string, string | null>>({})
  const localProfiles = Object.keys(profileStores).filter((id) => profileStores[id])
  const switchingProfiles = useRef(new Set<string>())
  const nativeInstances = useRef(new Map<string, { instanceId: string; profileId: string }>())
  const adoptedRemoteTabs = useRef(new Set<string>())
  const closingPreviews = useRef(new Set<string>())
  const [waitingForPreviewClose, setWaitingForPreviewClose] = useState<ReadonlySet<string>>(
    new Set(),
  )
  const { navigate } = useNavigation()
  const focused = usePreviewActive()
  const screenActive = useScreenActive()
  const powerConstrained = usePowerConstrained()
  const { state, current, loaded, writable, storageError, change, resetStorage } =
    useBrowserWorkspace()
  const [pageError, setError] = useState('')
  const [localPageError, setLocalPageError] = useState('')
  const [floatingBarHeight, setFloatingBarHeight] = useState<{
    keyboard: boolean
    height: number
  } | null>(null)
  const error = pageError || storageError
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const [address, setAddress] = useState('')
  const [addressEditing, setAddressEditing] = useState(false)
  const editing = useRef(false)
  const addressField = useRef<ComponentRef<typeof TextInput>>(null)
  const addressAtFocus = useRef(address)
  const onAddressEditing = (value: boolean) => {
    editing.current = value
    setAddressEditing(value)
    if (value) addressAtFocus.current = address
    else if (address === addressAtFocus.current) {
      const tab = current.current.tabs.find((tab) => tab.id === current.current.active)
      if (tab) setAddress(tab.url === 'about:blank' ? '' : tab.url)
    }
  }
  const [navigation, setNavigation] = useState({ back: false, forward: false })
  const [source, setSource] = useState('device')
  const [clock, setClock] = useState(() => Date.now())
  const [tabCategory, setTabCategory] = useState<BrowserTabCategory | 'all'>('active')
  const [snoozingTab, setSnoozingTab] = useState<BrowserTab | null>(null)
  const [profiles, setProfiles] = useState<BrowserProfile[]>([
    { id: 'default', name: uiText('Default') },
  ])
  const [profilesOwner, setProfilesOwner] = useState<string | null>(null)
  const [profileApply, setProfileApply] = useState<{ scope: string; error: string }>()
  const [customization, setCustomization] = useState<BrowserWebsiteCustomization | null>(null)
  const [threadOpen, setThreadOpen] = useState(false)
  const [customizationRequest, setCustomizationRequest] = useState<{
    tabId: string
    text: string
  } | null>(null)
  const [websiteReload, setWebsiteReload] = useState(0)
  const [rowLayoutOpen, setRowLayoutOpen] = useState(false)
  const [groupsOpen, setGroupsOpen] = useState(false)
  const [sectionsOpen, setSectionsOpen] = useState(false)
  const [nestingTabId, setNestingTabId] = useState<string | null>(null)
  const tabGroupsEnabled = preferences.browserTabGroupsEnabled !== false
  const nestedTabsEnabled = preferences.browserNestedTabsEnabled !== false
  const collapsedGroups = useMemo(
    () => new Set(preferences.collapsedBrowserTabGroupNames ?? []),
    [preferences.collapsedBrowserTabGroupNames],
  )
  const collapsedTabs = useMemo(
    () => new Set(preferences.collapsedBrowserTabIds ?? []),
    [preferences.collapsedBrowserTabIds],
  )
  const [removedGroupUndo, setRemovedGroupUndo] = useState<RemovedTabGroupSnapshot | null>(null)
  const [historyRangeHours, setHistoryRangeHours] = useState<BrowserHistoryRangeHours>(0)
  const [historyClearNotice, setHistoryClearNotice] = useState('')
  const [bookmarkFolderFilter, setBookmarkFolderFilter] = useState('__all__')
  const [editingBookmarkKey, setEditingBookmarkKey] = useState<string | null>(null)
  const [editingBookmarkFolder, setEditingBookmarkFolder] = useState('')
  const [saveOpenTabsOpen, setSaveOpenTabsOpen] = useState(false)
  const [saveOpenTabsFolder, setSaveOpenTabsFolder] = useState('')
  const [bookmarkNotice, setBookmarkNotice] = useState('')
  const [library, setLibrary] = useState<'tabs' | 'bookmarks' | 'history' | null>(null)
  const [certificateFor, setCertificateFor] = useState('')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [pageActionsOpen, setPageActionsOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findResult, setFindResult] = useState({
    active: 0,
    total: 0,
    truncated: false,
    pending: false,
    error: '',
  })
  const findOpenRef = useRef(false)
  findOpenRef.current = findOpen
  const findQueryRef = useRef('')
  findQueryRef.current = findQuery
  const findTokenRef = useRef('')
  const findTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const findDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<BrowserSelection | null>(null)
  const consumedSelection = useRef<BrowserSelection | null>(null)
  const draftSheet = useRef<SheetHandle>(null)
  const pageActionsSheet = useRef<SheetHandle>(null)
  const librarySheet = useRef<SheetHandle>(null)
  const optionsSheet = useRef<SheetHandle>(null)
  const web = useRef<WebView>(null)
  const pending = useRef<{
    id: string
    resolve: (value: BrowserSelection) => void
    reject: (cause: Error) => void
    timer: ReturnType<typeof setTimeout>
  } | null>(null)
  const active = state.tabs.find((tab) => tab.id === state.active) ?? state.tabs[0]
  const hasSnoozedTabs = state.tabs.some((tab) => browserTabCategory(tab, clock) === 'snoozed')
  const hasSettledTabs = state.tabs.some((tab) => browserTabCategory(tab, clock) === 'settled')
  const visibleTabCategory =
    tabCategory === 'snoozed' && !hasSnoozedTabs
      ? 'active'
      : tabCategory === 'all' && !hasSnoozedTabs && !hasSettledTabs
        ? 'active'
        : tabCategory
  const nativeOpening =
    nativeAvailable && active.kind === 'local' && nativeReady !== `${active.id}:${active.profileId}`
  const owner =
    active.kind === 'remote'
      ? runtime.overviews.find((entry) => entry.profile.id === active.runtimeId)
      : undefined
  const remoteFind = !!(owner?.connected && owner.snapshot?.browserFindSupported)
  const searchRemote = async (text: string, index: number) => {
    if (!owner?.connected || !remoteFind) throw new Error(browserCopy.findUnavailableRemote)
    return runtime.readRuntime(
      owner.profile,
      '/api/previews/browser/find',
      {
        taskId: STUDIO_BROWSER_SCOPE,
        tabId: active.id,
        profileId: active.profileId,
        url: active.url,
        text,
        index,
        matchCase: false,
      },
      remoteBrowserFindResultSchema,
    )
  }
  const capabilities = browserPageCapabilities({
    remoteFind,
    kind: active.kind,
    profileId: active.profileId,
    url: active.url,
    nativeAvailable,
    nativeOpening,
    nativeOpenFailed: !!nativeOpenError,
    nativeFind: !!(DovoWebKitBrowser?.showFindNavigator || DovoWebKitBrowser?.findInPage),
    nativeDesktop: !!DovoWebKitBrowser?.setDesktopSite,
    platform: Platform.OS,
  })
  const desktopSiteProps = webViewDesktopSiteProps(!!active.desktopSite, Platform.OS)
  const clearFindTimers = () => {
    if (findTimerRef.current) {
      clearTimeout(findTimerRef.current)
      findTimerRef.current = null
    }
    if (findDebounceRef.current) {
      clearTimeout(findDebounceRef.current)
      findDebounceRef.current = null
    }
  }
  const resetFindResult = () =>
    setFindResult({ active: 0, total: 0, truncated: false, pending: false, error: '' })
  const dispatchFind = (
    command:
      | { action: 'find'; query: string }
      | { action: 'step'; direction: 'next' | 'previous' }
      | { action: 'clear' },
    expectReply = true,
  ) => {
    clearFindTimers()
    const nativeAndroidFind =
      active.kind === 'local' && nativeAvailable && !!DovoWebKitBrowser?.findInPage
    if (active.kind === 'local' && !nativeAndroidFind && !web.current) {
      if (expectReply) resetFindResult()
      return
    }
    const token = randomUUID()
    findTokenRef.current = token
    if (expectReply) {
      setFindResult((previous) => ({ ...previous, pending: true, error: '' }))
      findTimerRef.current = setTimeout(() => {
        if (findTokenRef.current !== token) return
        findTokenRef.current = ''
        findTimerRef.current = null
        setFindResult({
          active: 0,
          total: 0,
          truncated: false,
          pending: false,
          error: browserCopy.findTimedOut,
        })
      }, 4000)
    }
    const finish = (activeMatch: number, total: number, truncated: boolean, findError = '') => {
      if (token !== findTokenRef.current) return
      clearFindTimers()
      findTokenRef.current = ''
      setFindResult({ active: activeMatch, total, truncated, pending: false, error: findError })
    }
    if (active.kind === 'remote' && remoteFind) {
      const text =
        command.action === 'find'
          ? command.query
          : command.action === 'step'
            ? findQueryRef.current.trim()
            : ''
      const index = remoteFindIndex(
        findResult.active,
        command.action === 'step' ? command.direction : undefined,
      )
      void searchRemote(text, index).then(
        (result) => finish(result.active, result.total, result.limited),
        () => finish(0, 0, false, browserCopy.findTimedOut),
      )
    } else if (nativeAndroidFind && DovoWebKitBrowser) {
      if (command.action === 'clear') {
        void DovoWebKitBrowser.clearFindInPage?.(active.id).then(
          () => {
            if (expectReply) finish(0, 0, false)
          },
          () => {
            if (expectReply) finish(0, 0, false, browserCopy.findTimedOut)
          },
        )
      } else if (command.action === 'find') {
        void DovoWebKitBrowser.findInPage?.(active.id, command.query).then(
          (result) => finish(result.active, result.total, false),
          () => finish(0, 0, false, browserCopy.findTimedOut),
        )
      } else {
        void DovoWebKitBrowser.stepFindInPage?.(active.id, command.direction).then(
          (result) => finish(result.active, result.total, false),
          () => finish(0, 0, false, browserCopy.findTimedOut),
        )
      }
    } else web.current?.injectJavaScript(buildFindInPageScript({ ...command, token }))
  }
  const closeFindInPage = (clearPage = true) => {
    clearFindTimers()
    findTokenRef.current = ''
    setFindOpen(false)
    setFindQuery('')
    resetFindResult()
    if (clearPage && capabilities.findInPage.supported) {
      if (active.kind === 'local' && nativeAvailable && DovoWebKitBrowser?.clearFindInPage) {
        void DovoWebKitBrowser.clearFindInPage(active.id).catch(() => {})
      } else if (web.current) {
        web.current.injectJavaScript(
          buildFindInPageScript({ action: 'clear', token: randomUUID() }),
        )
      }
    }
  }
  const handleFindQueryChange = (value: string) => {
    setFindQuery(value)
    findTokenRef.current = ''
    clearFindTimers()
    const trimmed = value.trim()
    if (!trimmed) {
      findTokenRef.current = ''
      resetFindResult()
      dispatchFind({ action: 'clear' }, false)
      return
    }
    setFindResult((previous) => ({ ...previous, pending: true, error: '' }))
    findDebounceRef.current = setTimeout(() => {
      findDebounceRef.current = null
      dispatchFind({ action: 'find', query: trimmed })
    }, 80)
  }
  const stepFindMatch = (direction: 'next' | 'previous') => {
    const trimmed = findQuery.trim()
    if (!trimmed) return
    if (findDebounceRef.current) {
      dispatchFind({ action: 'find', query: trimmed })
      return
    }
    if (findResult.total > 0) dispatchFind({ action: 'step', direction })
    else dispatchFind({ action: 'find', query: trimmed })
  }
  const shareCurrentPage = (target: { url: string; title: string }) =>
    void act(async () => {
      const outcome = await shareBrowserPage({
        url: target.url,
        title: target.title,
        platform: Platform.OS,
        share: (content, options) => Share.share(content, options),
        copyToClipboard: (value) => Clipboard.setStringAsync(value),
      })
      if (outcome.outcome === 'copied-fallback') setNotice(browserCopy.shareCopiedFallback)
    })
  const openFind = () => {
    if (active.kind === 'local' && nativeAvailable && DovoWebKitBrowser?.showFindNavigator) {
      const module = DovoWebKitBrowser
      void act(async () => {
        await module.showFindNavigator?.(active.id)
      })
    } else setFindOpen(true)
  }
  const toggleCurrentDesktopSite = () =>
    void act(async () => {
      if (!capabilities.desktopSite.supported) {
        setNotice(capabilities.desktopSite.reason)
        return
      }
      const nextDesktop = !active.desktopSite
      if (nativeAvailable) await DovoWebKitBrowser?.setDesktopSite?.(active.id, nextDesktop)
      closeFindInPage(false)
      setLocalPageError('')
      if (!nativeAvailable) setNavigation({ back: false, forward: false })
      change((state) => toggleDesktopSite(state, active.id))
      setNotice(
        nextDesktop ? browserCopy.desktopSiteEnabledNotice : browserCopy.mobileSiteEnabledNotice,
      )
    })
  const browserOwner =
    active.kind === 'local'
      ? uiText('This device')
      : (owner?.profile.name ?? uiText('Unavailable computer'))
  const profileScope = JSON.stringify([
    owner?.profile.id,
    owner?.profile.connection.address,
    owner?.profile.connection.token,
    owner?.profile.connection.runtimeId,
  ])
  const currentProfileScope = useRef(profileScope)
  currentProfileScope.current = profileScope
  const profileApplyError = profileApply?.scope === profileScope ? profileApply.error : ''
  const otherTabProfile = useBrowserTabProfilesWithRuntime(
    state.tabs,
    focused && (!!rowLayout || !!library || rowLayoutOpen),
    owner?.profile.id,
    runtime.overviews,
    runtime.readRuntime,
  )
  const tabProfile = (tab: BrowserProfileTab) =>
    tab.kind === 'remote' && tab.runtimeId === profilesOwner && profileApply?.scope === profileScope
      ? profiles.find(({ id }) => id === tab.profileId)
      : otherTabProfile(tab)
  const acceptRemoteProfiles = (result: typeof browserProfilesResultSchema.Type) => {
    if (currentProfileScope.current !== profileScope) return
    setProfiles(result.profiles)
    setProfilesOwner(owner?.profile.id ?? null)
    setProfileApply({ scope: profileScope, error: result.applyError ?? '' })
  }
  useEffect(() => {
    setCustomization(null)
    setThreadOpen(false)
  }, [active.id, active.profileId])
  const websiteOrigin = (() => {
    try {
      const url = new URL(active.url)
      return /^https?:$/.test(url.protocol) ? url.origin : undefined
    } catch {
      return undefined
    }
  })()
  const nativePageFor = (tab: BrowserTab) =>
    native.status?.tabs.find((page) => page.tabId === tab.id && page.profileId === tab.profileId)
  const nativePage = nativePageFor(active)
  const localWebRecovery = useWebViewRecovery(`${active.id}:${active.profileId}:${active.url}`, {
    onAutoReload: () => setLocalPageError(''),
    onGiveUp: () =>
      setLocalPageError(uiText('This page stopped unexpectedly. Reload to try again.')),
  })
  const resetLocalWebRecovery = localWebRecovery.reset
  useEffect(() => {
    if (websiteReload > 0) resetLocalWebRecovery()
  }, [websiteReload, resetLocalWebRecovery])
  const webKey = `${active.id}:${active.profileId}:${websiteReload}:${localWebRecovery.generation}:${active.desktopSite ? 'desktop' : 'mobile'}`
  const webLoad = useWebViewLoad(!nativeAvailable && active.kind === 'local' ? webKey : undefined)
  const [remoteActivity, setRemoteActivity] = useState<BrowserActivity>()
  const agentActive = useBrowserAgentActive(
    library === 'tabs' ? remoteActivity?.agentActiveAt : undefined,
  )
  const localLoading = nativeAvailable ? nativePage?.loadState === 'loading' : webLoad.loading
  const localProgress = nativeAvailable ? nativePage?.progress : webLoad.loadProgress
  const bar = useBrowserBar(nativePage?.instanceId ?? webKey, active.url, localLoading, {
    editing: addressEditing,
    findOpen,
    loadFailed: !!(localPageError || nativeOpenError || nativePage?.loadState === 'failed'),
    drawerOpen: !!(
      library ||
      optionsOpen ||
      pageActionsOpen ||
      rowLayoutOpen ||
      groupsOpen ||
      sectionsOpen ||
      threadOpen ||
      selection ||
      snoozingTab ||
      customization ||
      certificateFor
    ),
  })
  useNativeBrowserScroll(focused && active.kind === 'local' ? nativePage : undefined, bar.onScroll)
  const certificateKey = JSON.stringify([
    active.kind,
    active.id,
    active.profileId,
    active.url,
    nativePage?.certificateDocumentId,
    nativePage?.loadState,
  ])
  useEffect(() => setCertificateFor(''), [certificateKey])
  useEffect(() => setCustomization(null), [websiteOrigin])
  const websiteProfiles = active.kind === 'local' ? preferences.browserProfiles : profiles
  const websiteProfile = websiteProfiles.find((profile) => profile.id === active.profileId)
  const searchProfile =
    websiteProfile ?? websiteProfiles.find((profile) => profile.id === 'default')
  const saveProfileSettings = async (patch: {
    search?: BrowserSearchEngine
    timezone?: string
  }) => {
    // Read the destination before saving so loading or switching computers cannot replace its profiles.
    const existing =
      active.kind === 'remote'
        ? owner?.connected
          ? (
              await runtime.readRuntime(
                owner.profile,
                '/api/previews/browser/profiles/read',
                {},
                browserProfilesResultSchema,
              )
            ).profiles
          : undefined
        : preferences.browserProfiles
    if (!existing) throw new Error('This computer is offline.')
    const target =
      existing.find((profile) => profile.id === active.profileId) ??
      (active.kind === 'local' ? existing.find((profile) => profile.id === 'default') : undefined)
    if (!target) throw new Error('This browser profile is unavailable.')
    const next = existing.map((profile) =>
      profile.id === target.id ? { ...profile, ...patch } : profile,
    )
    if (active.kind === 'remote') {
      if (!owner?.connected) throw new Error('This computer is offline.')
      const result = await runtime.readRuntime(
        owner.profile,
        '/api/previews/browser/profiles/save',
        { profiles: next, expected: existing },
        browserProfilesResultSchema,
      )
      acceptRemoteProfiles(result)
    } else updateMobilePreferences({ browserProfiles: next })
  }
  const saveSearchEngine = (search: BrowserSearchEngine) => saveProfileSettings({ search })
  const websiteScripts = useMemo(
    () => (websiteProfile?.websites ?? []).map((site) => browserWebsiteCustomizationScript([site])),
    [websiteProfile?.websites],
  )
  const customizationSupported =
    active.kind === 'remote'
      ? !!owner?.connected
      : !nativeAvailable || !!DovoWebKitBrowser?.setWebsiteCustomizationScripts
  const openWebsiteEditor = () => {
    if (!websiteOrigin) return
    setCustomization(
      websiteProfile?.websites?.find((site) => site.origin === websiteOrigin) ?? {
        origin: websiteOrigin,
        enabled: true,
        css: '',
        script: '',
      },
    )
  }
  const saveWebsite = async (website: BrowserWebsiteCustomization | null) => {
    if (!customization) return
    const profile = websiteProfile ?? { id: active.profileId, name: active.profileId }
    const websites = [
      ...(profile.websites ?? []).filter((site) => site.origin !== customization.origin),
      ...(website ? [website] : []),
    ]
    const next = websiteProfiles.some((item) => item.id === profile.id)
      ? websiteProfiles.map((item) => (item.id === profile.id ? { ...item, websites } : item))
      : [...websiteProfiles, { ...profile, websites }]
    if (active.kind === 'remote') {
      if (!owner?.connected) throw new Error('This computer is offline.')
      const result = await runtime.readRuntime(
        owner.profile,
        '/api/previews/browser/profiles/save',
        { profiles: next, expected: websiteProfiles },
        browserProfilesResultSchema,
      )
      acceptRemoteProfiles(result)
      setWebsiteReload((previous) => previous + 1)
    } else {
      if (nativeAvailable) {
        if (!DovoWebKitBrowser?.setWebsiteCustomizationScripts)
          throw new Error('Update the iPhone app to use website customizations.')
        await DovoWebKitBrowser.setWebsiteCustomizationScripts(
          active.profileId,
          websites.map((site) => browserWebsiteCustomizationScript([site])),
        )
      }
      updateMobilePreferences({ browserProfiles: next })
      if (nativeAvailable && DovoWebKitBrowser) await DovoWebKitBrowser.reload(active.id)
      else setWebsiteReload((previous) => previous + 1)
    }
  }
  useEffect(() => {
    setAddress(active.url)
    editing.current = false
    setAddressEditing(false)
    setRemoteActivity(undefined)
    setLocalPageError('')
    setNavigation({ back: false, forward: false })
    clearFindTimers()
    findTokenRef.current = ''
    setFindOpen(false)
    setFindQuery('')
    resetFindResult()
    return () => {
      clearFindTimers()
      const request = pending.current
      if (request) {
        clearTimeout(request.timer)
        request.reject(new Error('Browser tab changed. Select text again.'))
        pending.current = null
      }
    }
  }, [active.id, active.profileId])
  useEffect(() => {
    if (!findOpen || !remoteFind) return
    return () => {
      void searchRemote('', 0).catch(() => {})
    }
  }, [active.id, active.profileId, active.url, owner?.profile.id, remoteFind, findOpen])
  useEffect(() => {
    if (findOpen && !capabilities.findInPage.supported) {
      clearFindTimers()
      findTokenRef.current = ''
      setFindOpen(false)
      setFindQuery('')
      resetFindResult()
    }
  }, [findOpen, capabilities.findInPage.supported])
  useEffect(() => {
    if (!findOpen) return
    clearFindTimers()
    findTokenRef.current = ''
    resetFindResult()
  }, [active.url])
  useEffect(() => {
    let alive = true
    setProfiles([{ id: 'default', name: uiText('Default') }])
    setProfilesOwner(null)
    if (owner?.connected)
      void runtime
        .readRuntime(
          owner.profile,
          '/api/previews/browser/profiles/read',
          {},
          browserProfilesResultSchema,
        )
        .then(
          (result) => {
            if (alive) {
              acceptRemoteProfiles(result)
            }
          },
          (cause) => {
            if (alive)
              setError(
                uiText('Could not load browser profiles: {value0}', { value0: String(cause) }),
              )
          },
        )
    return () => {
      alive = false
    }
  }, [profileScope, owner?.connected, runtime.readRuntime])
  useEffect(() => {
    const module = DovoWebKitBrowser
    if (!nativeAvailable || !module || !loaded) return
    let alive = true
    const updated = (page: BrowserTabState) => {
      if (!alive) return
      const instance = nativeInstances.current.get(page.tabId)
      if (instance && instance.instanceId !== page.instanceId) return
      const tab = current.current.tabs.find((tab) => tab.id === page.tabId)
      if (!tab || tab.kind !== 'local' || tab.profileId !== page.profileId) return
      nativeInstances.current.set(page.tabId, {
        instanceId: page.instanceId,
        profileId: page.profileId,
      })
      if (page.url)
        pageState(page.tabId, {
          url: page.url,
          title: page.title,
          back: page.canGoBack,
          forward: page.canGoForward,
        })
      if (page.tabId === current.current.active) setLocalPageError(page.error ?? '')
    }
    const created = (page: BrowserTabState) => {
      if (!alive) return
      const existing = nativeInstances.current.get(page.tabId)
      if (
        existing &&
        existing.profileId === page.profileId &&
        existing.instanceId !== page.instanceId
      )
        return
      nativeInstances.current.set(page.tabId, {
        instanceId: page.instanceId,
        profileId: page.profileId,
      })
      try {
        change((state) => adoptNativeTab(state, page))
        updated(page)
      } catch (cause) {
        setError(String(cause))
        void module
          .closeTab(page.tabId)
          .catch((error) =>
            setError(
              uiText('Could not close rejected native tab: {value0}', { value0: String(error) }),
            ),
          )
      }
    }
    const subscriptions = [
      module.addListener('onTabCreated', created),
      module.addListener('onTabUpdated', updated),
      module.addListener('onTabClosed', (page) => {
        if (!alive) return
        if (switchingProfiles.current.delete(page.instanceId)) return
        const instance = nativeInstances.current.get(page.tabId)
        if (instance && instance.instanceId !== page.instanceId) return
        nativeInstances.current.delete(page.tabId)
        const tab = current.current.tabs.find((tab) => tab.id === page.tabId)
        if (tab?.kind === 'local' && tab.profileId === page.profileId) {
          change((state) => closeTab(state, page.tabId, randomUUID()))
          if (tab.pinned && current.current.active === tab.id)
            setNativeAttempt((value) => value + 1)
        }
      }),
      module.addListener('onExternalUrlBlocked', (page) => {
        if (alive)
          setError(
            uiText('This page requested an unsupported external address: {value0}', {
              value0: page.url,
            }),
          )
      }),
    ]
    for (const closed of native.closedTabs) {
      const tab = current.current.tabs.find((tab) => tab.id === closed.tabId)
      const live = native.status?.tabs.some(
        (tab) => tab.tabId === closed.tabId && tab.profileId === closed.profileId,
      )
      if (!live && tab?.kind === 'local' && tab.profileId === closed.profileId)
        change((state) => closeTab(state, closed.tabId, randomUUID()))
    }
    for (const page of native.status?.tabs ?? []) created(page)
    return () => {
      alive = false
      subscriptions.forEach((subscription) => subscription.remove())
    }
  }, [nativeAvailable, loaded])
  useEffect(() => {
    const module = DovoWebKitBrowser
    setNativeReady('')
    setNativeOpenError('')
    if (!module || !nativeAvailable || !loaded || !focused || active.kind !== 'local') return
    let alive = true
    const key = `${active.id}:${active.profileId}`
    void (async () => {
      if (module.setWebsiteCustomizationScripts)
        await module.setWebsiteCustomizationScripts(active.profileId, websiteScripts)
      else if (websiteScripts.length)
        throw new Error('Update the iPhone app to use website customizations.')
      const page = await prepareNativeTab(module, {
        tabId: active.id,
        profileId: active.profileId,
        url: active.url || 'about:blank',
        ...(active.desktopSite && module.setDesktopSite ? { desktopSite: true } : {}),
      })
      if (!alive) return
      nativeInstances.current.set(active.id, {
        instanceId: page.instanceId,
        profileId: page.profileId,
      })
      await module.activateTab(active.id)
      if (!alive) return
      if (page.url)
        pageState(active.id, {
          url: page.url,
          title: page.title,
          back: page.canGoBack,
          forward: page.canGoForward,
        })
      setNativeReady(key)
    })().catch((cause) => {
      if (alive) {
        const message = `Could not open native tab: ${String(cause)}`
        setError(message)
        setNativeOpenError(message)
      }
    })
    return () => {
      alive = false
    }
  }, [
    nativeAvailable,
    loaded,
    focused,
    active.id,
    active.profileId,
    active.kind,
    nativeAttempt,
    JSON.stringify(websiteScripts),
  ])
  const localProfile = async (id: string) => {
    const module = DovoWebKitBrowser
    if (!module || !nativeAvailable || active.kind !== 'local')
      throw new Error(localProfileCapability.separateProfilesUnavailableError)
    if (!isValidLocalProfileId(id)) throw new Error(localProfileCopy.invalidProfileId)
    if (isPrivateBrowserProfile(active.profileId) || isPrivateBrowserProfile(id))
      throw new Error(localProfileCopy.privateProfileImmutable)
    if (id === active.profileId) return
    const profile = await module.ensureProfile(id)
    const closingInstance = nativeInstances.current.get(active.id)?.instanceId
    if (closingInstance) switchingProfiles.current.add(closingInstance)
    try {
      const closed = await closeNativeTab(module, active.id)
      if (!closed && closingInstance) switchingProfiles.current.delete(closingInstance)
    } catch (cause) {
      if (closingInstance) switchingProfiles.current.delete(closingInstance)
      throw cause
    }
    change((state) => ({
      ...state,
      tabs: state.tabs.map((tab) => (tab.id === active.id ? { ...tab, profileId: id } : tab)),
    }))
    setProfileStores((items) => ({ ...items, [id]: profile.dataStoreIdentifier }))
    setNativeProfileId('')
  }
  const removeLocalProfile = async (id: string) => {
    const module = DovoWebKitBrowser
    if (!module || !nativeAvailable || active.kind !== 'local')
      throw new Error(localProfileCapability.separateProfilesUnavailableError)
    if (!canRemoveLocalProfile(id)) throw new Error(localProfileCopy.cannotRemoveDefaultProfile)
    if (
      current.current.tabs.some((tab) => tab.kind === 'local' && tab.profileId === id && tab.pinned)
    )
      throw new Error(localProfileCopy.unpinBeforeRemovingProfile(id))
    const affectedTabs = current.current.tabs.filter(
      (tab) => tab.kind === 'local' && tab.profileId === id,
    )
    const trackedInstances: string[] = []
    for (const tab of affectedTabs) {
      const instanceId = nativeInstances.current.get(tab.id)?.instanceId
      if (instanceId) {
        switchingProfiles.current.add(instanceId)
        trackedInstances.push(instanceId)
      }
    }
    try {
      await module.removeProfile(id)
    } catch (cause) {
      for (const instanceId of trackedInstances) switchingProfiles.current.delete(instanceId)
      throw cause
    }
    for (const tab of affectedTabs) nativeInstances.current.delete(tab.id)
    change((state) => {
      let next = state
      for (const tab of state.tabs) {
        if (tab.kind === 'local' && tab.profileId === id) {
          next = closeTab(next, tab.id, randomUUID())
        }
      }
      const keep = (tab: BrowserTab) => tab.kind !== 'local' || tab.profileId !== id
      return {
        ...next,
        bookmarks: state.bookmarks.filter(keep),
        history: next.history.filter(keep),
        closed: state.closed.filter(keep),
      }
    })
    setProfileStores((items) => ({ ...items, [id]: null }))
    setNotice(localProfileCopy.profileRemovedNotice(id))
  }
  const act = async (work: () => Promise<void>) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const open = (tab: BrowserTab) => {
    change((state) =>
      visitTab(closingPreviews.current.has(tab.id) ? promoteTab(state, tab.id) : state, tab.id),
    )
    librarySheet.current?.dismiss()
  }
  const newTab = (saved?: BrowserTab, incognito = false) => {
    const tab: BrowserTab = saved
      ? {
          ...tabFromSavedPage(saved, randomUUID()),
          ...(incognito
            ? { groupName: undefined, groupColor: undefined, previewOf: undefined }
            : {}),
        }
      : source === 'device'
        ? {
            id: randomUUID(),
            kind: 'local',
            profileId: 'device',
            url: '',
            title: '',
            visitedAt: Date.now(),
          }
        : {
            id: randomUUID(),
            kind: 'remote',
            profileId: 'default',
            runtimeId: source,
            url: '',
            title: '',
            visitedAt: Date.now(),
          }
    if (incognito) tab.profileId = `private-${randomUUID()}`
    change((state) => addTab(state, tab))
    librarySheet.current?.dismiss()
  }
  const disposeTab = async (tab: BrowserTab, whenIdle?: true) => {
    if (tab.kind === 'local' && nativeAvailable && DovoWebKitBrowser)
      await closeNativeTab(DovoWebKitBrowser, tab.id)
    if (tab.kind === 'remote') {
      const runtime = runtimeRef.current
      const profile = runtime.profiles.find((profile) => profile.id === tab.runtimeId)
      const online = runtime.overviews.some(
        (entry) => entry.profile.id === tab.runtimeId && entry.connected,
      )
      if (profile && online)
        return !(
          await runtime.readRuntime(
            profile,
            '/api/previews/browser/close',
            {
              taskId: STUDIO_BROWSER_SCOPE,
              tabId: tab.id,
              ...(tab.remoteTargetId ? { targetId: tab.remoteTargetId } : {}),
              profileId: tab.profileId,
              whenIdle,
            },
            remoteBrowserCloseResultSchema,
          )
        ).kept
    }
  }
  const close = async (tab: BrowserTab) => {
    if (tab.pinned) return
    await disposeTab(tab)
    change((state) => closeTab(state, tab.id, randomUUID()))
  }
  const closeWithChildren = async (tab: BrowserTab) => {
    if (tab.pinned) return
    const descendantIds = collectBrowserTabDescendantIds(state.tabs, tab.id)
    for (let index = descendantIds.length - 1; index >= 0; index -= 1) {
      const child = state.tabs.find((item) => item.id === descendantIds[index])
      if (child && !child.pinned) await disposeTab(child)
    }
    await disposeTab(tab)
    change((state) => closeTabWithDescendants(state, tab.id, randomUUID()))
  }
  const protectedTabIds = async (candidates: readonly BrowserTab[]) => {
    const ids = new Set<string>()
    const local = candidates.filter((tab) => tab.kind === 'local')
    if (nativeAvailable && local.length) {
      try {
        const activeIds = await DovoWebKitBrowser?.getActiveMediaTabIds?.()
        for (const id of activeIds ?? local.map((tab) => tab.id)) ids.add(id)
      } catch {
        for (const tab of local) ids.add(tab.id)
      }
    }
    await Promise.all(
      candidates.map(async (tab) => {
        if (tab.kind !== 'remote') return
        const runtime = runtimeRef.current
        const owner = runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
        if (!owner?.connected) {
          ids.add(tab.id)
          return
        }
        try {
          const status = await runtime.readRuntime(
            owner.profile,
            '/api/previews/browser/activity',
            { taskId: STUDIO_BROWSER_SCOPE, tabId: tab.id, profileId: tab.profileId },
            browserTabActivitySchema,
          )
          if (status.active) ids.add(tab.id)
        } catch {
          ids.add(tab.id)
        }
      }),
    )
    return ids
  }
  useEffect(() => {
    const runtime = runtimeRef.current
    const legacy: BrowserTab[] = []
    const pending = closingPreviews.current.size
    for (const tab of inactivePreviews(current.current)) {
      if (tab.kind !== 'remote') {
        legacy.push(tab)
        continue
      }
      const owner = runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
      if (!owner?.connected || !owner.snapshot?.browserIdleCloseSupported) {
        legacy.push(tab)
        continue
      }
      if (closingPreviews.current.has(tab.id)) continue
      closingPreviews.current.add(tab.id)
      void runtime
        .readRuntime(
          owner.profile,
          '/api/previews/browser/close',
          { taskId: STUDIO_BROWSER_SCOPE, tabId: tab.id, profileId: tab.profileId, whenIdle: true },
          remoteBrowserCloseResultSchema,
        )
        .then((result) => {
          change((state) => {
            const live = state.tabs.find((item) => item.id === tab.id)
            if (
              live?.kind !== 'remote' ||
              !live.previewOf ||
              live.runtimeId !== tab.runtimeId ||
              live.profileId !== tab.profileId
            )
              return state
            return result.kept || !inactivePreviews(state).includes(live)
              ? promoteTab(state, tab.id)
              : closeTab(state, tab.id, randomUUID())
          })
        })
        .catch((cause) =>
          setError(uiText('Could not close preview: {value0}', { value0: String(cause) })),
        )
        .finally(() => {
          closingPreviews.current.delete(tab.id)
          setWaitingForPreviewClose(new Set(closingPreviews.current))
        })
    }
    if (closingPreviews.current.size !== pending)
      setWaitingForPreviewClose(new Set(closingPreviews.current))
    if (!legacy.length) return
    let stopped = false
    void protectedTabIds(legacy).then((protectedIds) => {
      if (stopped) return
      const candidates = inactivePreviews(current.current).filter((tab) => legacy.includes(tab))
      const closing = candidates.filter((tab) => !protectedIds.has(tab.id))
      const closingIds = new Set(closing.map((tab) => tab.id))
      change((state) => {
        let next = state
        for (const tab of candidates) {
          if (protectedIds.has(tab.id)) next = promoteTab(next, tab.id)
        }
        return closing.length
          ? { ...next, tabs: next.tabs.filter((tab) => !closingIds.has(tab.id)) }
          : next
      })
      for (const tab of closing)
        void disposeTab(tab).catch((cause) =>
          setError(uiText('Could not close preview: {value0}', { value0: String(cause) })),
        )
    })
    return () => {
      stopped = true
    }
  }, [state.tabs, state.active, nativeAvailable])
  useEffect(() => {
    if (!loaded || !focused) return
    let stopped = false,
      running = false
    const configuredSettle = preferences.browserAutoSettleMinutes ?? 0
    const settings = {
      browserAutoSettleMinutes:
        powerConstrained && configuredSettle > 0
          ? Math.max(5, Math.floor(configuredSettle / 2))
          : configuredSettle,
      browserCloseSettledMinutes: preferences.browserCloseSettledMinutes ?? 0,
    }
    const sweep = async () => {
      if (running) return
      running = true
      try {
        const now = Date.now()
        setClock(now)
        const before = current.current
        const plan = cleanBrowserTabs(before.tabs, settings, before.active, now)
        const candidates = before.tabs.filter(
          (tab) =>
            plan.closeIds.includes(tab.id) ||
            plan.tabs.find((item) => item.id === tab.id)?.settledAt !== tab.settledAt,
        )
        const protectedIds = await protectedTabIds(
          candidates.filter((tab) => tab.kind !== 'remote' || !plan.closeIds.includes(tab.id)),
        )
        if (stopped) return
        const refreshedIds = new Set(
          candidates
            .filter(
              (tab) =>
                tab.settledAt === undefined &&
                !plan.closeIds.includes(tab.id) &&
                !tab.keepAwake &&
                protectedIds.has(tab.id),
            )
            .map((tab) => tab.id),
        )
        const remoteClosures = current.current.tabs.filter(
          (tab) =>
            tab.kind === 'remote' &&
            tab.id !== current.current.active &&
            candidates.includes(tab) &&
            plan.closeIds.includes(tab.id) &&
            !closingPreviews.current.has(tab.id) &&
            runtimeRef.current.overviews.some(
              (entry) =>
                entry.profile.id === tab.runtimeId &&
                entry.connected &&
                entry.snapshot?.browserIdleCloseSupported,
            ),
        )
        const confirmed = new Set<BrowserTab>()
        for (const tab of remoteClosures) closingPreviews.current.add(tab.id)
        if (remoteClosures.length) {
          setWaitingForPreviewClose(new Set(closingPreviews.current))
          await Promise.all(
            remoteClosures.map(async (tab) => {
              try {
                if (await disposeTab(tab, true)) confirmed.add(tab)
              } catch (cause) {
                if (!stopped)
                  setError(
                    uiText('Could not close settled tab: {value0}', { value0: String(cause) }),
                  )
              } finally {
                closingPreviews.current.delete(tab.id)
                setWaitingForPreviewClose(new Set(closingPreviews.current))
              }
            }),
          )
        }
        if (stopped) return
        const currentState = current.current
        for (const tab of currentState.tabs)
          if (
            (candidates.length && !candidates.includes(tab)) ||
            (tab.kind === 'remote' && tab.settledAt !== undefined && !confirmed.has(tab))
          )
            protectedIds.add(tab.id)
        const result = cleanBrowserTabs(
          currentState.tabs,
          settings,
          currentState.active,
          now,
          protectedIds,
        )
        const nextTabs = refreshedIds.size
          ? result.tabs.map((tab) =>
              refreshedIds.has(tab.id) && tab.settledAt === undefined
                ? { ...tab, lastActiveAt: now }
                : tab,
            )
          : result.tabs
        if (
          nextTabs.length === currentState.tabs.length &&
          nextTabs.every((tab, index) => tab === currentState.tabs[index])
        )
          return
        const closing = currentState.tabs.filter((tab) => result.closeIds.includes(tab.id))
        const restorable = closing.filter((tab) => !isPrivateBrowserProfile(tab.profileId))
        change((state) => ({
          ...state,
          tabs: nextTabs,
          closed: [...restorable, ...state.closed].slice(0, 20),
        }))
        for (const tab of closing.filter((item) => item.kind === 'local'))
          void disposeTab(tab).catch((cause) =>
            setError(uiText('Could not close settled tab: {value0}', { value0: String(cause) })),
          )
      } catch (cause) {
        if (!stopped) setError(uiText('Tab cleanup failed: {value0}', { value0: String(cause) }))
      } finally {
        running = false
      }
    }
    void sweep()
    const timer = setInterval(() => void sweep(), 30000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [
    loaded,
    focused,
    nativeAvailable,
    preferences.browserAutoSettleMinutes,
    preferences.browserCloseSettledMinutes,
  ])
  const move = (until?: number) =>
    optionsSheet.current?.dismiss(() =>
      change((state) => moveBrowserTab(state, active.id, randomUUID(), until)),
    )
  const pageState = (
    id: string,
    page: { url: string; title?: string; back?: boolean; forward?: boolean },
  ) => {
    try {
      change((state) => recordPage(state, id, { url: page.url, title: page.title ?? '' }))
      if (current.current.active === id) {
        if (!editing.current) setAddress(page.url === 'about:blank' ? '' : page.url)
        setNavigation({ back: page.back ?? false, forward: page.forward ?? false })
      }
    } catch (cause) {
      setError(String(cause))
    }
  }
  const navigateLocal = () =>
    void act(async () => {
      if (active.kind === 'local' && !nativeAvailable && active.profileId !== 'device')
        throw new Error(localProfileCapability.blockedNavigateError)
      if (DovoWebKitBrowser && !native.status)
        throw new Error(native.error || 'Native browser is still starting.')
      const url = browserAddress(address, searchProfile?.search, preferences.browserSearchBangs)
      setLocalPageError('')
      editing.current = false
      addressField.current?.blur()
      setAddress(url)
      Keyboard.dismiss()
      if (nativeAvailable && DovoWebKitBrowser) {
        if (url === active.url) await DovoWebKitBrowser.reload(active.id)
        else await DovoWebKitBrowser.navigate(active.id, url)
        // Native navigation can already have reported a redirect before its promise resolves.
        if (current.current.tabs.find((tab) => tab.id === active.id)?.url === active.url)
          change((state) => recordPage(state, active.id, { url, title: '' }))
      } else if (url === active.url) web.current?.reload()
      else change((state) => recordPage(state, active.id, { url, title: '' }))
    })
  const moveHistory = (direction: 'back' | 'forward') =>
    void act(async () => {
      setLocalPageError('')
      if (nativeAvailable && DovoWebKitBrowser) {
        if (direction === 'back') await DovoWebKitBrowser.goBack(active.id)
        else await DovoWebKitBrowser.goForward(active.id)
      } else if (direction === 'back') web.current?.goBack()
      else web.current?.goForward()
    })
  const androidBackState = useRef({
    focused,
    certificateFor,
    customization,
    snoozingTab,
    selection,
    groupsOpen,
    sectionsOpen,
    rowLayoutOpen,
    threadOpen,
    pageActionsOpen,
    optionsOpen,
    library,
    findOpen,
    addressEditing,
    activeKind: active.kind,
    canGoBack: nativeAvailable ? Boolean(nativePage?.canGoBack) : navigation.back,
    moveBack: () => moveHistory('back'),
    closeFind: () => closeFindInPage(true),
    stopAddressEdit: () => {
      addressField.current?.blur()
      onAddressEditing(false)
    },
  })
  androidBackState.current = {
    focused,
    certificateFor,
    customization,
    snoozingTab,
    selection,
    groupsOpen,
    sectionsOpen,
    rowLayoutOpen,
    threadOpen,
    pageActionsOpen,
    optionsOpen,
    library,
    findOpen,
    addressEditing,
    activeKind: active.kind,
    canGoBack: nativeAvailable ? Boolean(nativePage?.canGoBack) : navigation.back,
    moveBack: () => moveHistory('back'),
    closeFind: () => closeFindInPage(true),
    stopAddressEdit: () => {
      addressField.current?.blur()
      onAddressEditing(false)
    },
  }
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const state = androidBackState.current
      if (!state.focused) return false
      if (state.certificateFor) {
        setCertificateFor('')
        return true
      }
      if (state.customization) {
        setCustomization(null)
        return true
      }
      if (state.snoozingTab) {
        setSnoozingTab(null)
        return true
      }
      if (state.selection) {
        setSelection(null)
        return true
      }
      if (state.groupsOpen) {
        setGroupsOpen(false)
        return true
      }
      if (state.sectionsOpen) {
        setSectionsOpen(false)
        return true
      }
      if (state.rowLayoutOpen) {
        setRowLayoutOpen(false)
        return true
      }
      if (state.threadOpen) {
        setThreadOpen(false)
        return true
      }
      if (state.pageActionsOpen) {
        setPageActionsOpen(false)
        return true
      }
      if (state.optionsOpen) {
        setOptionsOpen(false)
        return true
      }
      if (state.library) {
        setLibrary(null)
        return true
      }
      if (state.findOpen) {
        state.closeFind()
        return true
      }
      if (state.addressEditing) {
        state.stopAddressEdit()
        return true
      }
      if (state.activeKind === 'local' && state.canGoBack) {
        state.moveBack()
        return true
      }
      return false
    })
    return () => subscription.remove()
  }, [])
  const reloadLocal = () =>
    void act(async () => {
      setLocalPageError('')
      if (nativeAvailable && DovoWebKitBrowser) await DovoWebKitBrowser.reload(active.id)
      else web.current?.reload()
    })
  const capture = async (): Promise<BrowserSelection> => {
    if (active.kind === 'remote') {
      if (!owner?.connected) throw new Error('This tab’s computer is offline or no longer paired.')
      return runtime.readRuntime(
        owner.profile,
        '/api/previews/browser/selection',
        { taskId: STUDIO_BROWSER_SCOPE, tabId: active.id, profileId: active.profileId },
        browserSelectionSchema,
      )
    }
    if (nativeAvailable && DovoWebKitBrowser) {
      const result = await DovoWebKitBrowser.getSelection(active.id)
      return { text: result.text.slice(0, 32000), url: active.url, title: active.title }
    }
    if (!web.current || !active.url) throw new Error('Open a page first.')
    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const timer = setTimeout(() => {
        pending.current = null
        reject(new Error('Could not read selection. Select text on the page and try again.'))
      }, 5000)
      pending.current = { id, resolve, reject, timer }
      web.current?.injectJavaScript(
        `(()=>{const text=(${selectedBrowserText.toString()})();window.ReactNativeWebView.postMessage(JSON.stringify({channel:'dovo-browser-selection',id:${JSON.stringify(id)},text,url:location.href,title:document.title}));})();true;`,
      )
    })
  }
  const selected = async () => {
    const value = await capture()
    if (!value.text.trim()) throw new Error('Select text on the page first.')
    return { ...value, text: value.text.slice(0, 32000) }
  }
  const saveDraft = async (runtimeId: string, taskId: string) => {
    if (!selection || consumedSelection.current === selection) return
    const entry = runtime.overviews.find((entry) => entry.profile.id === runtimeId)
    const task = entry?.snapshot?.workspace.tasks.find((task) => task.id === taskId)
    if (!entry?.connected || !task)
      throw new Error('This thread’s computer is offline or the thread is unavailable.')
    const captured = selection
    consumedSelection.current = captured
    const sheet = draftSheet.current
    let dismissed = !sheet
    let saved = false
    let navigated = false
    const openSavedDraft = () => {
      if (!saved || !dismissed || navigated) return
      navigated = true
      navigate('tasks', task.id, entry.profile.id)
    }
    // Consume before appending: the composer can receive text even when disk persistence fails.
    if (sheet)
      sheet.dismiss(() => {
        dismissed = true
        openSavedDraft()
      })
    else setSelection(null)
    try {
      await appendRuntimeDraft(
        entry.profile.id,
        task.id,
        appendBrowserDraft('', captured),
        task.draft,
      )
    } catch (cause) {
      setError(
        uiText(
          'The phone draft could not be saved: {value0}. The quote may already be in the composer. Open the thread to review it before adding again.',
          { value0: String(cause) },
        ),
      )
      return
    }
    setNotice(uiText('Added to the thread draft. Review before sending.'))
    saved = true
    openSavedDraft()
  }
  const describe = (tab: BrowserTab) =>
    isPrivateBrowserProfile(tab.profileId)
      ? 'Private · temporary profile'
      : tab.kind === 'local'
        ? localProfileCapability.describeLocalTab(tab.profileId)
        : `${runtime.profiles.find((profile) => profile.id === tab.runtimeId)?.name ?? 'Unavailable computer'} · ${tab.profileId}`
  const profileStore = Object.hasOwn(profileStores, active.profileId)
    ? profileStores[active.profileId]
    : native.status?.profiles.find((item) => item.profileId === active.profileId)
        ?.dataStoreIdentifier
  const bookmarkSync = useMobileBookmarkSync(
    focused && loaded && writable && !storageError,
    active,
    current,
    change,
    profileStore,
  )
  const pins = useBrowserPinSync<BrowserTab>({
    enabled: focused && loaded && writable && !storageError,
    active: screenActive,
    intervalMs: powerConstrained ? 60_000 : 15_000,
    owner: runtime.profile?.id,
    runtimeId:
      runtime.profile && runtime.snapshot?.browserPinnedTabsSyncSupported
        ? runtime.snapshot.runtimeId
        : undefined,
    connected: runtime.connected,
    tabs: state.tabs,
    target: active,
    describe,
    create: (source, url) => ({
      ...(source.kind === 'remote'
        ? { kind: 'remote', runtimeId: source.runtimeId }
        : { kind: 'local' }),
      profileId: source.profileId,
      id: randomUUID(),
      url,
      homeUrl: url,
      pinned: true,
      title: new URL(url).hostname,
      visitedAt: Date.now(),
    }),
    update: (apply) => change((state) => ({ ...state, tabs: apply(state.tabs) })),
    check: (vault, schema) =>
      runtime.readRuntime(runtime.profile!, '/api/browser/transfer/check', { vault }, schema),
    exchange: (body, schema) =>
      runtime.readRuntime(runtime.profile!, '/api/browser/transfer', body, schema),
    autoSync: {
      supported:
        runtime.snapshot?.sharedPinnedTabsSupported === true ||
        runtime.overviews.some((entry) => entry.snapshot?.sharedPinnedTabsSupported === true),
      enabled: preferences.autoSyncPinnedTabs ?? true,
      localKind: 'local',
      shared: preferences.sharedPinnedTabs ?? { entries: [] },
      profileNameOf: (id) =>
        id === 'device' || id === 'default'
          ? undefined
          : preferences.browserProfiles.find((profile) => profile.id === id)?.name,
      create: (url, profileName) => {
        const matchedProfile =
          profileName && localProfileCapability.supportsSeparateProfiles
            ? preferences.browserProfiles.find(
                (profile) =>
                  !isPrivateBrowserProfile(profile.id) &&
                  profile.name.trim().toLowerCase() === profileName.trim().toLowerCase(),
              )?.id
            : undefined
        return {
          kind: 'local',
          profileId: matchedProfile ?? 'device',
          id: randomUUID(),
          url,
          homeUrl: url,
          pinned: true,
          title: new URL(url).hostname,
          visitedAt: Date.now(),
        }
      },
      publish: (sharedPinnedTabs) => updateMobilePreferences({ sharedPinnedTabs }),
      setEnabled: (autoSyncPinnedTabs) => updateMobilePreferences({ autoSyncPinnedTabs }),
    },
  })
  const matches = (tab: BrowserTab) =>
    `${tab.title} ${tab.url} ${describe(tab)} ${tab.groupName ?? ''} ${tab.folder ?? ''}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  const toggleGroupCollapsed = (name: string) => {
    const current = preferences.collapsedBrowserTabGroupNames ?? []
    updateMobilePreferences({
      collapsedBrowserTabGroupNames: current.includes(name)
        ? current.filter((entry) => entry !== name)
        : [...current, name],
    })
  }
  const toggleTabChildrenCollapsed = (tabId: string) => {
    const current = preferences.collapsedBrowserTabIds ?? []
    updateMobilePreferences({
      collapsedBrowserTabIds: current.includes(tabId)
        ? current.filter((entry) => entry !== tabId)
        : [...current, tabId],
    })
  }
  const expandTabParent = (tabId: string) => {
    const current = preferences.collapsedBrowserTabIds ?? []
    if (!current.includes(tabId)) return
    updateMobilePreferences({
      collapsedBrowserTabIds: current.filter((entry) => entry !== tabId),
    })
  }
  const handleApplyGroup = (
    ids: ReadonlySet<string>,
    name: string,
    color: BrowserTabGroupColor,
  ) => {
    change((state) =>
      applyTabGroup(state, ids, name, color, { includeDescendants: nestedTabsEnabled }),
    )
    setRemovedGroupUndo(null)
    const current = preferences.collapsedBrowserTabGroupNames ?? []
    if (current.includes(name)) {
      updateMobilePreferences({
        collapsedBrowserTabGroupNames: current.filter((entry) => entry !== name),
      })
    }
  }
  const handleUngroupIds = (ids: ReadonlySet<string>) => {
    let snapshot: RemovedTabGroupSnapshot | null = null
    change((state) => {
      const result = ungroupBrowserTabs(state, ids)
      snapshot = result.undo
      return result.state
    })
    if (snapshot) setRemovedGroupUndo(snapshot)
  }
  const handleRemoveGroup = (name: string) => {
    let snapshot: RemovedTabGroupSnapshot | null = null
    change((state) => {
      const result = removeTabGroup(state, name)
      snapshot = result.undo
      return result.state
    })
    if (snapshot) {
      setRemovedGroupUndo(snapshot)
      const current = preferences.collapsedBrowserTabGroupNames ?? []
      if (current.includes(name)) {
        updateMobilePreferences({
          collapsedBrowserTabGroupNames: current.filter((entry) => entry !== name),
        })
      }
    }
  }
  const tabMetadata = (tab: BrowserTab) =>
    [
      browserHostLabel(tab.url),
      browserTabProjectName(tab, runtime.overviews) ||
        (tab.profileId === 'device' || tab.profileId === 'default' ? '' : tab.profileId),
    ]
      .filter(Boolean)
      .join(' · ')
  const describeBrowserTabSectionMeta = (tab: BrowserTab) => {
    const remoteOwner =
      tab.kind === 'remote'
        ? runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
        : undefined
    const computer =
      tab.kind === 'remote'
        ? remoteOwner
          ? runtimeComputerName(remoteOwner)
          : runtime.profiles.find((profile) => profile.id === tab.runtimeId)?.name
        : undefined
    const project = browserTabProjectName(tab, runtime.overviews) || undefined
    return {
      kind: browserOverviewItemKind(tab),
      status: browserTabCategory(tab, clock),
      pinned: !!tab.pinned,
      url: tab.url,
      domain: extractUrlHostname(tab.url),
      title: tab.title,
      profile: tab.profileId,
      group: tab.groupName,
      computer,
      project,
      hasThread: Boolean(tab.thread),
      hasGroup: Boolean(tab.groupName?.trim()),
    }
  }
  const customTabRow = (tab: BrowserTab) => {
    if (!rowLayout) return null
    const owner =
      tab.kind === 'remote'
        ? runtime.overviews.find((entry) => entry.profile.id === tab.runtimeId)
        : undefined
    const context = browserTabThreadContext(tab, runtime.overviews)
    const category = browserTabCategory(tab, clock)
    return (
      <WorkspaceRowContent
        layout={rowLayout}
        values={websiteRowValues(tab, {
          ...context,
          title: tab.title || tab.url || uiText('New tab'),
          status:
            category === 'settled'
              ? uiText('Settled')
              : category === 'snoozed'
                ? uiText('Snoozed')
                : tab.kind === 'remote' && !owner?.connected
                  ? uiText('Offline')
                  : tab.id === active.id
                    ? uiText('Active')
                    : uiText('Open'),
          computer: owner
            ? runtimeComputerName(owner)
            : tab.kind === 'local'
              ? uiText('This device')
              : uiText('Unavailable computer'),
          profile: tabProfile(tab),
          color: colors.muted,
        })}
      />
    )
  }
  const openSaved = (tab: BrowserTab) =>
    void act(async () => {
      const existing = current.current.tabs.find(
        (item) => !item.previewOf && pageKey(item) === pageKey(tab),
      )
      if (existing) open(existing)
      else newTab(tab)
    })
  const list = (tabs: BrowserTab[], kind: 'tabs' | 'saved' | 'bookmarks') =>
    tabs.filter(matches).map((tab) => {
      const key = pageKey(tab)
      const editingBookmark = kind === 'bookmarks' && editingBookmarkKey === key
      const subtitle =
        kind === 'bookmarks' && tab.folder ? `${tab.folder} · ${describe(tab)}` : describe(tab)
      return (
        <View
          key={tab.id + key}
          style={{
            gap: 6,
            borderBottomWidth: highContrast ? 1 : 0.5,
            borderColor: colors.border,
            paddingVertical: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Open {value0}', {
              value0: tab.title || tab.url || 'New tab',
            })}
            onPress={() => (kind === 'tabs' ? open(tab) : openSaved(tab))}
            style={({ pressed }) => ({
              minHeight: designTokens.touchTarget,
              justifyContent: 'center',
              borderRadius: designTokens.radius.control,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            {rowLayout ? (
              customTabRow(tab)
            ) : (
              <>
                <Text style={styles.text}>{tab.title || tab.url || uiText('New tab')}</Text>
                <Text style={styles.muted}>{subtitle}</Text>
                {!!tab.title && (
                  <Text numberOfLines={1} style={styles.muted}>
                    {tab.url}
                  </Text>
                )}
              </>
            )}
          </Pressable>
          {kind === 'tabs' ? (
            <Action
              secondary
              label={`${tab.pinned ? uiText('Unpin') : uiText('Close')} ${tab.title || uiText('tab')}`}
              onPress={() =>
                tab.pinned
                  ? change((state) => togglePinnedTab(state, tab.id))
                  : void act(() => close(tab))
              }
            />
          ) : kind === 'bookmarks' ? (
            editingBookmark ? (
              <View style={{ gap: 6 }}>
                <Field
                  label={browserCopy.bookmarkFolder}
                  placeholder={browserCopy.bookmarkFolderPlaceholder}
                  maxLength={256}
                  value={editingBookmarkFolder}
                  onChangeText={setEditingBookmarkFolder}
                  onSubmitEditing={() => {
                    change((state) => moveBookmarkFolder(state, tab, editingBookmarkFolder))
                    setEditingBookmarkKey(null)
                    setEditingBookmarkFolder('')
                  }}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Action
                    compact
                    label={uiText('Save')}
                    onPress={() => {
                      change((state) => moveBookmarkFolder(state, tab, editingBookmarkFolder))
                      setEditingBookmarkKey(null)
                      setEditingBookmarkFolder('')
                    }}
                  />
                  <Action
                    secondary
                    compact
                    label={uiText('Cancel')}
                    onPress={() => {
                      setEditingBookmarkKey(null)
                      setEditingBookmarkFolder('')
                    }}
                  />
                </View>
              </View>
            ) : (
              <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={browserCopy.moveBookmarkLabel(tab.title || tab.url)}
                  onPress={() => {
                    setEditingBookmarkKey(key)
                    setEditingBookmarkFolder(tab.folder ?? '')
                  }}
                  style={{ minHeight: 44, justifyContent: 'center' }}
                >
                  <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 14 }}>
                    {browserCopy.moveBookmark}
                  </Text>
                </Pressable>
                <Action
                  destructive
                  secondary
                  label={uiText('Remove bookmark')}
                  onPress={() => {
                    if (editingBookmarkKey === key) setEditingBookmarkKey(null)
                    change((state) => ({
                      ...state,
                      bookmarks: state.bookmarks.filter((item) => pageKey(item) !== key),
                    }))
                  }}
                />
              </View>
            )
          ) : null}
        </View>
      )
    })
  const recentTargetThreads = useMemo(
    () => recentBrowserTargetThreads(runtime.overviews, 3),
    [runtime.overviews],
  )
  const remoteBarSwipeStart = useRef<{ x: number; y: number } | null>(null)
  const iosTabCanvas = Platform.OS === 'ios' && !unified
  if (!loaded)
    return (
      <View
        style={[
          styles.content,
          iosTabCanvas ? { paddingTop: Math.max(16, insets.top + 8) } : undefined,
        ]}
      >
        <Text style={styles.muted}>
          <InterfaceText>{'Restoring browser…'}</InterfaceText>
        </Text>
      </View>
    )
  const fullBleed = iosTabCanvas && !active.previewOf
  const hasStatusBanner = !!(
    native.error ||
    (active.kind === 'local' && localPageError) ||
    error ||
    notice ||
    (active.kind === 'remote' && profileApplyError) ||
    !writable
  )
  const localWebSurface =
    active.kind === 'local' &&
    !waitingForPreviewClose.has(active.id) &&
    (nativeAvailable && DovoWebKitBrowserView
      ? nativeReady === `${active.id}:${active.profileId}`
      : active.profileId === 'device' && !!active.url)
  const floatingLocalBar = fullBleed && active.kind === 'local'
  const tabBarBottomMargin = keyboard
    ? 6
    : insets.bottom > 21
      ? -(insets.bottom - 21)
      : insets.bottom > 0
        ? 0
        : 12
  const floatingBarInset =
    floatingBarHeight?.keyboard === keyboard ? floatingBarHeight.height : TAB_BAR_PILL_HEIGHT + 8
  const swipeAdjacentTab = (direction: 'prev' | 'next') => {
    const target = adjacentActiveBrowserTab(current.current.tabs, active.id, direction, clock)
    if (!target || target.id === active.id) return
    triggerSelectionHaptic()
    change((state) => visitTab(state, target.id))
  }
  const sendPageToRecentThread = (target: BrowserTargetThread) =>
    void act(async () => {
      const entry = runtime.overviews.find((item) => item.profile.id === target.runtimeId)
      const task = entry?.snapshot?.workspace.tasks.find((item) => item.id === target.taskId)
      if (!entry?.connected || !task) {
        throw new Error('This thread’s computer is offline or the thread is unavailable.')
      }
      await appendRuntimeDraft(
        entry.profile.id,
        task.id,
        appendBrowserDraft('', { text: '', url: active.url, title: active.title }),
        task.draft,
      )
      triggerNotificationHaptic('success')
      setNotice(
        uiText('Added page to “{value0}” draft. Review before sending.', {
          value0: target.title,
        }),
      )
      pageActionsSheet.current?.dismiss()
    })
  const openNewTabFromBar = () => {
    newTab()
    if (source === 'device') {
      requestAnimationFrame(() => addressField.current?.focus())
    }
  }
  const localNavigationBar = (
    <BrowserNavigation
      key={active.id}
      addressRef={addressField}
      address={bar.collapsed ? active.url : address}
      onAddress={setAddress}
      onEditing={onAddressEditing}
      onNavigate={navigateLocal}
      changed={address !== active.url || !active.url}
      loading={focused && localLoading}
      loadProgress={localProgress}
      onStop={() =>
        void act(async () => {
          if (nativeAvailable && DovoWebKitBrowser) await DovoWebKitBrowser.stopLoading(active.id)
          else {
            web.current?.stopLoading()
            webLoad.finish()
          }
        })
      }
      collapsed={bar.collapsed}
      onExpandCollapsed={bar.expand}
      back={navigation.back}
      forward={navigation.forward}
      disabled={busy || nativeOpening}
      compact={compactLocalNavigation}
      tabBarStyle={fullBleed}
      onBack={() => moveHistory('back')}
      onForward={() => moveHistory('forward')}
      tabs={recentTabs(state.tabs).length}
      onTabs={() => {
        setQuery('')
        setLibrary('tabs')
      }}
      onOptions={() => setOptionsOpen(true)}
      onThreads={fullBleed ? () => navigate('tasks') : undefined}
      onNewTab={fullBleed && !library ? openNewTabFromBar : undefined}
      onSwipeTab={swipeAdjacentTab}
      customBangs={preferences.browserSearchBangs}
    />
  )
  const findBar = findOpen && capabilities.findInPage.supported && (
    <BrowserFindBar
      query={findQuery}
      activeMatch={findResult.active}
      totalMatches={findResult.total}
      truncated={findResult.truncated}
      pending={findResult.pending}
      error={findResult.error}
      onQueryChange={handleFindQueryChange}
      onNext={() => stepFindMatch('next')}
      onPrevious={() => stepFindMatch('previous')}
      onClose={() => closeFindInPage(true)}
    />
  )
  const localChrome = (
    <>
      {findBar}
      {localNavigationBar}
    </>
  )
  const remoteNavigationBar = (
    <View
      style={{
        paddingHorizontal: fullBleed ? TAB_BAR_HORIZONTAL_INSET : width >= 380 ? 14 : 10,
        paddingTop: fullBleed ? 0 : 6,
        paddingBottom: fullBleed ? Math.max(0, tabBarBottomMargin) : 6,
        marginBottom: fullBleed && tabBarBottomMargin < 0 ? tabBarBottomMargin : 0,
        gap: 6,
      }}
    >
      {findBar}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: TAB_BAR_GAP }}>
        {fullBleed && (
          <BrowserBarSurface
            style={{
              borderRadius: 999,
              width: TAB_BAR_PILL_HEIGHT,
              height: TAB_BAR_PILL_HEIGHT,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IconButton
              label={uiText('Threads')}
              icon="tasks"
              color={colors.text}
              onPress={() => navigate('tasks')}
            />
          </BrowserBarSurface>
        )}
        <BrowserBarSurface
          onTouchStart={(event: GestureResponderEvent) => {
            remoteBarSwipeStart.current = {
              x: event.nativeEvent.pageX,
              y: event.nativeEvent.pageY,
            }
          }}
          onTouchEnd={(event: GestureResponderEvent) => {
            const start = remoteBarSwipeStart.current
            remoteBarSwipeStart.current = null
            if (!start) return
            const dx = event.nativeEvent.pageX - start.x
            const dy = event.nativeEvent.pageY - start.y
            if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
              swipeAdjacentTab(dx < 0 ? 'next' : 'prev')
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: 999,
            paddingHorizontal: fullBleed ? 8 : 6,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-around',
            minHeight: fullBleed ? TAB_BAR_PILL_HEIGHT : 44,
            height: fullBleed ? TAB_BAR_PILL_HEIGHT : undefined,
          }}
        >
          <IconButton
            label={uiText('Browser options')}
            icon="filters"
            color={colors.text}
            onPress={() => setOptionsOpen(true)}
          />
          <IconButton
            label={uiText('Page actions')}
            icon="share"
            disabled={!active.url || nativeOpening}
            onPress={() => setPageActionsOpen(true)}
          />
          <IconButton
            label={uiText('Bookmarks')}
            icon="history"
            onPress={() => {
              setQuery('')
              setLibrary('bookmarks')
            }}
          />
        </BrowserBarSurface>
        <BrowserBarSurface
          style={{
            borderRadius: 999,
            width: fullBleed ? TAB_BAR_PILL_HEIGHT : 44,
            height: fullBleed ? TAB_BAR_PILL_HEIGHT : 44,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Tabs ({value0})', {
              value0: recentTabs(state.tabs).length,
            })}
            onPress={() => {
              setQuery('')
              setLibrary('tabs')
            }}
            style={({ pressed }) => ({
              width: fullBleed ? TAB_BAR_PILL_HEIGHT : 44,
              height: fullBleed ? TAB_BAR_PILL_HEIGHT : 44,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 22,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <BrowserTabsGlyph count={recentTabs(state.tabs).length} color={colors.text} />
          </Pressable>
        </BrowserBarSurface>
        {fullBleed && !library && (
          <BrowserBarSurface
            style={{
              borderRadius: 999,
              width: TAB_BAR_PILL_HEIGHT,
              height: TAB_BAR_PILL_HEIGHT,
              flexShrink: 0,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <IconButton
              label={uiText('New tab')}
              icon="add"
              size={48}
              color={colors.text}
              disabled={busy || nativeOpening}
              onPress={openNewTabFromBar}
            />
          </BrowserBarSurface>
        )}
      </View>
    </View>
  )
  return (
    <KeyboardAvoidingView
      style={[
        styles.screen,
        active.previewOf
          ? {
              margin: 10,
              marginTop: iosTabCanvas ? Math.max(10, insets.top + 4) : 10,
              marginLeft: iosTabCanvas ? Math.max(10, insets.left + 4) : 10,
              marginRight: iosTabCanvas ? Math.max(10, insets.right + 4) : 10,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: colors.border,
              overflow: 'hidden',
            }
          : undefined,
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader
        hidden={Platform.OS === 'ios'}
        title={
          active.previewOf
            ? uiText('Link preview')
            : unified
              ? active.title || uiText('Page')
              : uiText('Browser')
        }
        onBack={() => (active.previewOf ? void act(() => close(active)) : navigate('tasks'))}
      />
      {active.previewOf && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 12,
            paddingTop: 6,
            paddingBottom: 8,
          }}
        >
          <Action
            secondary
            label={uiText('Return to {value0}', {
              value0:
                current.current.tabs.find((tab) => tab.id === active.previewOf)?.title ||
                uiText('original tab'),
            })}
            disabled={busy}
            onPress={() => void act(() => close(active))}
          />
          <Action
            label={uiText('Keep as tab')}
            onPress={() =>
              change((state) =>
                promoteTab(state, active.id, { nestUnderOpener: nestedTabsEnabled }),
              )
            }
          />
        </View>
      )}
      {hasStatusBanner && (
        <View
          style={{
            paddingLeft: Math.max(12, insets.left + 8),
            paddingRight: Math.max(12, insets.right + 8),
            paddingTop: fullBleed ? insets.top + 6 : 4,
            paddingBottom: 4,
          }}
        >
          {native.error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {native.error}
            </Text>
          ) : null}
          {active.kind === 'local' && !!localPageError && (
            <View style={{ backgroundColor: colors.surface, paddingVertical: 8, gap: 4 }}>
              <Text accessibilityRole="alert" style={styles.error}>
                {localPageError}
              </Text>
              <Action
                secondary
                label={uiText('Reload page')}
                disabled={busy || nativeOpening}
                onPress={reloadLocal}
              />
            </View>
          )}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          {notice ? <Text style={styles.muted}>{notice}</Text> : null}
          {active.kind === 'remote' && !!profileApplyError && (
            <View>
              <Text accessibilityRole="alert" style={styles.muted}>
                <InterfaceText values={{ value0: profileApplyError }}>
                  {'Profiles are saved. Some open browser settings could not apply: {value0}'}
                </InterfaceText>
              </Text>
              <Action
                secondary
                label={uiText('Retry browser settings')}
                disabled={busy || !owner?.connected}
                onPress={() =>
                  void act(async () => {
                    if (!owner?.connected) throw new Error('This computer is offline.')
                    acceptRemoteProfiles(
                      await runtime.readRuntime(
                        owner.profile,
                        '/api/previews/browser/profiles/apply',
                        {},
                        browserProfilesResultSchema,
                      ),
                    )
                  })
                }
              />
            </View>
          )}
          {!writable && (
            <Action
              label={uiText('Reset saved browser data')}
              onPress={() =>
                void act(async () => {
                  await resetStorage()
                })
              }
            />
          )}
        </View>
      )}
      <View
        onLayout={active.kind === 'local' ? bar.onLayout : undefined}
        style={{
          flex: 1,
          paddingTop: fullBleed && !hasStatusBanner && !localWebSurface ? insets.top : 0,
          paddingBottom: floatingLocalBar && !localWebSurface ? floatingBarInset : 0,
        }}
      >
        {waitingForPreviewClose.has(active.id) ? (
          <View style={styles.content}>
            <Text accessibilityRole="progressbar" style={styles.muted}>
              {uiText('Loading…')}
            </Text>
          </View>
        ) : !focused && nativeAvailable && active.kind === 'local' ? null : active.kind ===
          'remote' ? (
          owner?.connected ? (
            active.remoteTargetId && !owner.snapshot?.studioBrowserStreamSupported ? (
              <View style={[styles.content, { backgroundColor: colors.surface, gap: 8 }]}>
                <Text accessibilityRole="alert" style={styles.text}>
                  {uiText('Update Dovo on {value0} to stream this browser tab remotely.', {
                    value0: browserOwner,
                  })}
                </Text>
              </View>
            ) : (
              <RuntimeScope runtimeId={active.runtimeId}>
                <RemoteBrowser
                  key={`${active.id}:${active.profileId}:${active.remoteTargetId ?? ''}`}
                  taskId={STUDIO_BROWSER_SCOPE}
                  tabId={active.id}
                  targetId={active.remoteTargetId}
                  profileId={active.profileId}
                  searchEngine={searchProfile?.search}
                  customBangs={preferences.browserSearchBangs}
                  searchReady={profilesOwner === active.runtimeId}
                  initialUrl={active.url}
                  reloadToken={websiteReload}
                  onActivity={setRemoteActivity}
                  onClosed={() => change((state) => closeTab(state, active.id, randomUUID()))}
                  onState={(page) => {
                    pageState(active.id, page)
                    const additions = (page.createdTabs ?? []).filter((child) => {
                      const key = JSON.stringify([active.runtimeId, child.id])
                      if (adoptedRemoteTabs.current.has(key)) return false
                      adoptedRemoteTabs.current.add(key)
                      return !current.current.tabs.some((tab) => tab.id === child.id)
                    })
                    const capacity = Math.max(0, 100 - current.current.tabs.length)
                    for (const child of additions.slice(capacity)) {
                      if (owner?.connected)
                        void runtime
                          .readRuntime(
                            owner.profile,
                            '/api/previews/browser/close',
                            {
                              taskId: STUDIO_BROWSER_SCOPE,
                              tabId: child.id,
                              ...(active.remoteTargetId
                                ? { targetId: `workspace:${child.id}` }
                                : {}),
                              profileId: active.profileId,
                            },
                            responses.ok,
                          )
                          .catch((error) => setError(String(error)))
                    }
                    if (additions.length > capacity)
                      setError(uiText('Close a tab before opening more browser tabs.'))
                    if (additions.length)
                      change((state) => {
                        const tabs = additions
                          .slice(0, capacity)
                          .filter((child) => !state.tabs.some((tab) => tab.id === child.id))
                          .map((child) => remotePreviewTab(active, child))
                        return {
                          ...state,
                          tabs: [...state.tabs, ...tabs],
                          active: tabs[tabs.length - 1]?.id ?? state.active,
                        }
                      })
                  }}
                />
              </RuntimeScope>
            )
          ) : (
            <View style={[styles.content, { backgroundColor: colors.surface, gap: 8 }]}>
              <Text accessibilityRole="alert" style={styles.text}>
                {owner
                  ? uiText('{value0} · Offline', { value0: browserOwner })
                  : uiText('Unavailable computer')}
              </Text>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'This tab’s computer is offline or no longer paired. Its computer and profile are retained.'
                  }
                </InterfaceText>
              </Text>
              {owner && (
                <Action
                  secondary
                  label={uiText('Retry')}
                  disabled={busy}
                  onPress={() => void act(() => runtime.refreshRuntime(owner.profile))}
                />
              )}
            </View>
          )
        ) : nativeAvailable && DovoWebKitBrowserView ? (
          nativeReady === `${active.id}:${active.profileId}` ? (
            <DovoWebKitBrowserView
              key={nativeReady}
              tabId={active.id}
              bottomInset={floatingLocalBar ? floatingBarInset : 0}
              darkChrome={mode === 'dark'}
              style={{ flex: 1 }}
            />
          ) : (
            <View style={styles.content}>
              <Text style={styles.muted}>
                {nativeOpenError || uiText('Opening native browser…')}
              </Text>
              {!!nativeOpenError && (
                <Action
                  label={uiText('Retry native tab')}
                  onPress={() => setNativeAttempt((attempt) => attempt + 1)}
                />
              )}
            </View>
          )
        ) : DovoWebKitBrowser && !native.status ? (
          <Text style={styles.muted}>
            {native.error
              ? uiText('Native browser could not start.')
              : uiText('Native browser is starting.')}
          </Text>
        ) : active.profileId !== 'device' ? (
          <Text style={styles.error}>
            {localProfileCapability.blockedProfileMessage(active.profileId)}
          </Text>
        ) : active.url ? (
          <WebView
            key={webKey}
            ref={web}
            {...webLoad.events}
            onScroll={({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) =>
              bar.onScroll({
                scrollY: nativeEvent.contentOffset.y,
                contentHeight: nativeEvent.contentSize.height,
                viewportHeight: nativeEvent.layoutMeasurement.height,
                velocityY: nativeEvent.velocity?.y,
              })
            }
            contentMode={desktopSiteProps.contentMode}
            userAgent={desktopSiteProps.userAgent}
            injectedJavaScript={websiteScripts.join(';\n') + ';true;'}
            style={{ flex: 1 }}
            contentInsetAdjustmentBehavior={floatingLocalBar ? 'automatic' : undefined}
            automaticallyAdjustsScrollIndicatorInsets={floatingLocalBar ? true : undefined}
            contentInset={floatingLocalBar ? { bottom: floatingBarInset } : undefined}
            source={{ uri: active.url }}
            originWhitelist={['http://*', 'https://*']}
            mixedContentMode="always"
            allowFileAccess={false}
            sharedCookiesEnabled
            allowsBackForwardNavigationGestures
            setSupportMultipleWindows
            onOpenWindow={(event) =>
              void act(async () =>
                newTab({
                  ...active,
                  pinned: false,
                  homeUrl: undefined,
                  previewOf: active.id,
                  url: browserAddress(event.nativeEvent.targetUrl),
                }),
              )
            }
            onShouldStartLoadWithRequest={(request) => {
              try {
                return (
                  request.url === 'about:blank' ||
                  (!!browserAddress(request.url) && /^https?:\/\//i.test(request.url))
                )
              } catch {
                return false
              }
            }}
            onNavigationStateChange={(page) =>
              pageState(active.id, {
                url: page.url,
                title: page.title,
                back: page.canGoBack,
                forward: page.canGoForward,
              })
            }
            onError={(event) => setLocalPageError(event.nativeEvent.description)}
            {...localWebRecovery.webViewProps}
            onLoad={() => {
              setLocalPageError('')
              if (findOpenRef.current && findQueryRef.current.trim()) {
                dispatchFind({ action: 'find', query: findQueryRef.current.trim() })
              }
            }}
            onMessage={(event) => {
              const found = parseBrowserFindMessage(event.nativeEvent.data, findTokenRef.current)
              if (found) {
                if (findTimerRef.current) {
                  clearTimeout(findTimerRef.current)
                  findTimerRef.current = null
                }
                setFindResult({
                  active: found.active,
                  total: found.total,
                  truncated: found.truncated,
                  pending: false,
                  error: '',
                })
                return
              }
              try {
                const value: unknown = JSON.parse(event.nativeEvent.data)
                if (
                  !value ||
                  typeof value !== 'object' ||
                  !('channel' in value) ||
                  value.channel === BROWSER_FIND_CHANNEL ||
                  value.channel !== 'dovo-browser-selection' ||
                  !('id' in value) ||
                  value.id !== pending.current?.id
                )
                  return
                const decoded = decodeResult(browserSelectionSchema, value)
                if (!decoded.success) return
                const request = pending.current
                if (request) {
                  clearTimeout(request.timer)
                  pending.current = null
                  request.resolve({
                    ...decoded.data,
                    text: decoded.data.text.slice(0, 32000),
                    title: decoded.data.title.slice(0, 500),
                  })
                }
              } catch {
                setError(uiText('Could not read browser selection.'))
              }
            }}
          />
        ) : (
          <View style={styles.content}>
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  'Enter an address or search below. Localhost refers to this phone; choose a paired computer to browse its services.'
                }
              </InterfaceText>
            </Text>
          </View>
        )}
      </View>
      {floatingLocalBar ? (
        <NativeSafeAreaView
          pointerEvents="box-none"
          edges={{ bottom: !keyboard, left: true, right: true }}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            flex: 0,
          }}
        >
          <View
            pointerEvents="box-none"
            onLayout={(event) => {
              const next = Math.max(0, Math.min(180, Math.round(event.nativeEvent.layout.height)))
              if (next > 0)
                setFloatingBarHeight((current) =>
                  current?.keyboard === keyboard && current.height === next
                    ? current
                    : { keyboard, height: next },
                )
            }}
            style={{
              paddingBottom: Math.max(0, tabBarBottomMargin),
              marginBottom: tabBarBottomMargin < 0 ? tabBarBottomMargin : 0,
            }}
          >
            {localChrome}
          </View>
        </NativeSafeAreaView>
      ) : iosTabCanvas ? (
        <NativeSafeAreaView
          edges={{ bottom: !keyboard, left: true, right: true }}
          style={{ flex: 0 }}
        >
          {active.kind === 'local' ? localChrome : remoteNavigationBar}
        </NativeSafeAreaView>
      ) : active.kind === 'local' ? (
        localChrome
      ) : (
        remoteNavigationBar
      )}
      {customization && (
        <WebsiteCustomizationEditor
          key={`${active.id}:${active.profileId}:${customization.origin}:${customization.css}:${customization.script}`}
          website={customization}
          profileName={websiteProfile?.name ?? active.profileId}
          onClose={() => setCustomization(null)}
          onSave={saveWebsite}
          onAgent={
            active.kind === 'remote'
              ? (website) => {
                  setCustomization(null)
                  setCustomizationRequest({
                    tabId: active.id,
                    text: websiteCustomizationPrompt(active.profileId, website, active.url),
                  })
                  setThreadOpen(true)
                }
              : undefined
          }
        />
      )}
      {threadOpen && (
        <BrowserThreadPanel
          runtimeId={active.kind === 'remote' ? active.runtimeId : undefined}
          thread={customizationRequest?.tabId === active.id ? undefined : active.thread}
          origin={
            !isPrivateBrowserProfile(active.profileId) && customizationSupported
              ? websiteOrigin
              : undefined
          }
          onClose={() => setThreadOpen(false)}
          onThread={async (thread) => {
            if (active.kind !== 'remote' || thread.runtimeId !== active.runtimeId)
              throw new Error('Choose a thread on this tab’s computer.')
            if (customizationRequest?.tabId === active.id) {
              const entry = runtime.overviews.find((item) => item.profile.id === thread.runtimeId)
              const task = entry?.snapshot?.workspace.tasks.find((item) => item.id === thread.id)
              if (!entry?.connected || !task) throw new Error('This thread is unavailable.')
              const request = customizationRequest
              // Consume before appending: a disk failure can still leave the draft in the composer.
              setCustomizationRequest(null)
              await appendRuntimeDraft(thread.runtimeId, thread.id, request.text, task.draft)
            }
            change((state) => ({
              ...state,
              tabs: state.tabs.map((tab) => (tab.id === active.id ? { ...tab, thread } : tab)),
            }))
          }}
          onProposal={(proposal) => {
            setThreadOpen(false)
            setCustomization(proposal)
          }}
        />
      )}
      {pageActionsOpen && (
        <Sheet
          ref={pageActionsSheet}
          size="half"
          title={uiText('Page actions')}
          onClose={() => setPageActionsOpen(false)}
        >
          <Text numberOfLines={2} style={styles.title}>
            {active.title || active.url}
          </Text>
          <Action
            secondary
            label={uiText('Thread for this tab')}
            onPress={() => pageActionsSheet.current?.dismiss(() => setThreadOpen(true))}
          />
          <Action
            secondary
            label={uiText('Customize website')}
            disabled={
              !websiteOrigin || !customizationSupported || isPrivateBrowserProfile(active.profileId)
            }
            onPress={() => pageActionsSheet.current?.dismiss(openWebsiteEditor)}
          />
          <Action
            secondary
            label={uiText('Share page')}
            disabled={busy || !capabilities.canShare}
            onPress={() => {
              const target = { url: active.url, title: active.title }
              pageActionsSheet.current?.dismiss(() => shareCurrentPage(target))
            }}
          />
          <Action
            secondary
            label={browserCopy.findInPage}
            disabled={busy || !capabilities.findInPage.supported}
            onPress={() => pageActionsSheet.current?.dismiss(openFind)}
          />
          {!capabilities.findInPage.supported && (
            <Text style={styles.muted}>{capabilities.findInPage.reason}</Text>
          )}
          {active.kind === 'local' && (
            <>
              <Action
                secondary
                label={
                  active.desktopSite ? browserCopy.useMobileSite : browserCopy.requestDesktopSite
                }
                disabled={busy || !capabilities.desktopSite.supported}
                onPress={() => pageActionsSheet.current?.dismiss(toggleCurrentDesktopSite)}
              />
              {capabilities.desktopSite.supported ? (
                active.desktopSite ? (
                  <Text style={styles.muted}>{browserCopy.desktopSiteActive}</Text>
                ) : null
              ) : (
                <Text style={styles.muted}>{capabilities.desktopSite.reason}</Text>
              )}
            </>
          )}
          <Action
            secondary
            label={uiText('Copy page address')}
            onPress={() =>
              void act(async () => {
                await Clipboard.setStringAsync(active.url)
                setNotice(uiText('Page address copied.'))
              })
            }
          />
          {active.kind === 'remote' && !isPrivateBrowserProfile(active.profileId) && (
            <Action
              secondary
              label={uiText('Copy Studio ID (for agents)')}
              onPress={() =>
                void act(async () => {
                  await Clipboard.setStringAsync(
                    studioReference(
                      owner?.profile.connection.runtimeId ?? active.runtimeId,
                      'browser',
                      active.remoteTargetId ?? `workspace:${active.id}`,
                    ),
                  )
                  setNotice(uiText('Studio ID copied.'))
                })
              }
            />
          )}
          <Action
            destructive={
              state.bookmarks.some((tab) => pageKey(tab) === pageKey(active)) ? true : false
            }
            secondary
            label={
              state.bookmarks.some((tab) => pageKey(tab) === pageKey(active))
                ? uiText('Remove bookmark')
                : uiText('Bookmark page')
            }
            disabled={busy || !!active.previewOf || isPrivateBrowserProfile(active.profileId)}
            onPress={() => change((state) => toggleBookmark(state, active))}
          />
          <Action
            secondary
            label={uiText('Copy selection')}
            disabled={busy || !active.url || nativeOpening}
            onPress={() =>
              void act(async () => {
                const value = await selected()
                await Clipboard.setStringAsync(value.text)
                setNotice(uiText('Selection copied.'))
              })
            }
          />
          <Action
            secondary
            label={uiText('Add selection to thread')}
            disabled={busy || !active.url || nativeOpening}
            onPress={() =>
              void act(async () => {
                const value = await selected()
                pageActionsSheet.current?.dismiss(() => setSelection(value))
                setQuery('')
              })
            }
          />
          <Action
            secondary
            label={uiText('Add page to thread')}
            disabled={busy || !active.url || nativeOpening}
            onPress={() => {
              pageActionsSheet.current?.dismiss(() =>
                setSelection({ text: '', url: active.url, title: active.title }),
              )
              setQuery('')
            }}
          />
          {recentTargetThreads.length > 0 && !!active.url && !nativeOpening && (
            <View style={{ gap: 6, paddingTop: 4 }}>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {uiText('Send to recent thread')}
              </Text>
              {recentTargetThreads.map((target) => (
                <Action
                  key={`${target.runtimeId}:${target.taskId}`}
                  compact
                  secondary
                  label={`${target.title} · ${target.runtimeName}`}
                  disabled={busy}
                  onPress={() => sendPageToRecentThread(target)}
                />
              ))}
            </View>
          )}
        </Sheet>
      )}
      {certificateFor === certificateKey && active.kind === 'local' && websiteOrigin && (
        <BrowserCertificateSheet
          tabId={active.id}
          documentId={nativePage?.certificateDocumentId ?? undefined}
          origin={websiteOrigin}
          nativeAvailable={nativeAvailable}
          onClose={() => setCertificateFor('')}
        />
      )}
      {optionsOpen && (
        <Sheet
          ref={optionsSheet}
          size="half"
          title={uiText('Browser options')}
          onClose={() => setOptionsOpen(false)}
        >
          <Text style={styles.muted}>
            {uiText('Computer')} · {browserOwner}
          </Text>
          {active.kind === 'local' &&
            (compactLocalNavigation || fullBleed) &&
            navigation.forward && (
              <Action
                secondary
                label={uiText('Forward')}
                disabled={busy || nativeOpening}
                onPress={() => optionsSheet.current?.dismiss(() => moveHistory('forward'))}
              />
            )}
          {active.kind === 'local' && fullBleed && !!active.url && (
            <Action
              secondary
              label={uiText('Reload')}
              disabled={busy || nativeOpening}
              onPress={() => optionsSheet.current?.dismiss(reloadLocal)}
            />
          )}
          {active.kind === 'local' && (
            <>
              <Action
                secondary
                label={uiText('Page actions')}
                disabled={!active.url || nativeOpening}
                onPress={() => optionsSheet.current?.dismiss(() => setPageActionsOpen(true))}
              />
              <Action
                secondary
                label={uiText('Share page')}
                disabled={busy || !capabilities.canShare}
                onPress={() => {
                  const target = { url: active.url, title: active.title }
                  optionsSheet.current?.dismiss(() => shareCurrentPage(target))
                }}
              />
              <Action
                secondary
                label={browserCopy.findInPage}
                disabled={busy || !capabilities.findInPage.supported}
                onPress={() => optionsSheet.current?.dismiss(openFind)}
              />
              {!capabilities.findInPage.supported && (
                <Text style={styles.muted}>{capabilities.findInPage.reason}</Text>
              )}
              <Action
                secondary
                label={
                  active.desktopSite ? browserCopy.useMobileSite : browserCopy.requestDesktopSite
                }
                disabled={busy || !capabilities.desktopSite.supported}
                onPress={() => optionsSheet.current?.dismiss(toggleCurrentDesktopSite)}
              />
              {capabilities.desktopSite.supported ? (
                active.desktopSite ? (
                  <Text style={styles.muted}>{browserCopy.desktopSiteActive}</Text>
                ) : null
              ) : (
                <Text style={styles.muted}>{capabilities.desktopSite.reason}</Text>
              )}
              {websiteOrigin && (
                <Action
                  secondary
                  label={uiText('Site information')}
                  onPress={() =>
                    optionsSheet.current?.dismiss(() => setCertificateFor(certificateKey))
                  }
                />
              )}
              <Action
                secondary
                label={uiText('Bookmarks')}
                onPress={() =>
                  optionsSheet.current?.dismiss(() => {
                    setQuery('')
                    setLibrary('bookmarks')
                  })
                }
              />
            </>
          )}
          <Action secondary label={uiText('Settle tab')} disabled={busy} onPress={() => move()} />
          <Action
            secondary
            label={uiText('Snooze for 1 hour')}
            disabled={busy}
            onPress={() => move(Date.now() + 3600000)}
          />
          <Action
            secondary
            label={uiText('Snooze for 4 hours')}
            disabled={busy}
            onPress={() => move(Date.now() + 14400000)}
          />
          <Action
            secondary
            label={uiText('Snooze until tomorrow')}
            disabled={busy}
            onPress={() => move(tomorrowBrowserTabWake())}
          />
          <Action
            secondary
            label={uiText('Choose date and time…')}
            disabled={busy || active.pinned}
            onPress={() => {
              const tab = active
              optionsSheet.current?.dismiss(() => setSnoozingTab(tab))
            }}
          />
          <Action
            secondary
            label={active.pinned ? uiText('Unpin tab') : uiText('Pin tab')}
            onPress={() => change((state) => togglePinnedTab(state, active.id))}
          />
          {nestedTabsEnabled && isNestableBrowserTab(active) && (
            <Action
              secondary
              label={uiText('New nested tab')}
              onPress={() => {
                expandTabParent(active.id)
                change((state) => openNestedTabInState(state, active.id, randomUUID()))
                optionsSheet.current?.dismiss()
              }}
            />
          )}
          {nestedTabsEnabled && active.parentTabId && (
            <Action
              secondary
              label={uiText('Move to top level')}
              onPress={() => {
                change((state) => unnestBrowserTabInState(state, active.id))
                optionsSheet.current?.dismiss()
              }}
            />
          )}
          {tabGroupsEnabled && (
            <Action
              secondary
              label={browserCopy.organizeTabs}
              onPress={() => optionsSheet.current?.dismiss(() => setGroupsOpen(true))}
            />
          )}
          <Action
            secondary
            label={uiText('History')}
            onPress={() => {
              optionsSheet.current?.dismiss(() => {
                setQuery('')
                setHistoryClearNotice('')
                setLibrary('history')
              })
            }}
          />
          {!isPrivateBrowserProfile(active.profileId) && (
            <BrowserSearchSettings
              key={JSON.stringify([
                active.kind === 'remote' ? active.runtimeId : 'local',
                active.profileId,
                searchProfile?.search,
              ])}
              value={searchProfile?.search}
              disabled={
                busy ||
                (active.kind === 'remote' &&
                  (!owner?.connected || profilesOwner !== active.runtimeId))
              }
              onSave={saveSearchEngine}
              customBangs={preferences.browserSearchBangs}
              onSaveCustomBangs={(browserSearchBangs) =>
                updateMobilePreferences({ browserSearchBangs })
              }
            />
          )}
          {active.kind === 'remote' && !isPrivateBrowserProfile(active.profileId) && (
            <BrowserTimezoneSettings
              key={`${active.runtimeId}:${active.profileId}:${searchProfile?.timezone ?? ''}`}
              value={searchProfile?.timezone}
              supported={!!owner?.snapshot?.browserTimezoneSupported}
              disabled={busy || !owner?.connected || profilesOwner !== active.runtimeId}
              onSave={(timezone) => saveProfileSettings({ timezone })}
            />
          )}
          <Text style={styles.title}>
            <InterfaceText>{'Tab profile'}</InterfaceText>
          </Text>
          {isPrivateBrowserProfile(active.profileId) ? (
            <Text style={styles.muted}>
              <InterfaceText>
                {'Private · temporary profile. Website data is discarded when this tab closes.'}
              </InterfaceText>
            </Text>
          ) : active.kind === 'local' ? (
            <BrowserLocalProfileSection
              key={active.profileId}
              activeProfileId={active.profileId}
              profileItems={mergeLocalProfileIds({
                localProfiles,
                savedProfileIds: [
                  ...state.tabs,
                  ...state.bookmarks,
                  ...state.history,
                  ...state.closed,
                ]
                  .filter((tab) => tab.kind === 'local')
                  .map((tab) => tab.profileId),
                activeProfileId: active.profileId,
                nativeProfileIds:
                  native.status?.profiles
                    .map((profile) => profile.profileId)
                    .filter((id) => profileStores[id] !== null) ?? [],
              })}
              capability={localProfileCapability}
              newProfileId={nativeProfileId}
              onNewProfileIdChange={setNativeProfileId}
              disabled={busy || nativeOpening}
              onSelectProfile={(id) => void act(() => localProfile(id))}
              onCreateProfile={(id) => void act(() => localProfile(id))}
              onRemoveProfile={(id) => void act(() => removeLocalProfile(id))}
            />
          ) : (
            <Choice
              label={uiText('Profile for this tab')}
              value={active.profileId}
              items={profiles}
              disabled={busy || !owner?.connected}
              onChange={(id) =>
                void act(async () => {
                  if (!owner?.connected) throw new Error('This computer is offline.')
                  await runtime.readRuntime(
                    owner.profile,
                    '/api/previews/browser/close',
                    { taskId: STUDIO_BROWSER_SCOPE, tabId: active.id, profileId: active.profileId },
                    responses.ok,
                  )
                  change((state) => ({
                    ...state,
                    tabs: state.tabs.map((tab) =>
                      tab.id === active.id && tab.kind === 'remote'
                        ? { ...tab, profileId: id }
                        : tab,
                    ),
                  }))
                })
              }
            />
          )}
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Text style={styles.title}>
            <InterfaceText>{'Engine limitations'}</InterfaceText>
          </Text>
          {active.kind === 'remote' ? (
            <Text style={styles.muted}>
              <InterfaceText>
                {
                  "Website camera, microphone and screen sharing depend on the paired browser engine. Dovo's remote stream is separate from a website call's media access."
                }
              </InterfaceText>
            </Text>
          ) : (
            <>
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Website calls can request camera and microphone access with separate approval. Sharing another browser tab and its audio is unavailable in this mobile browser.'
                  }
                </InterfaceText>
              </Text>
              {native.status &&
                'websiteTabCaptureAvailable' in native.status &&
                native.status.websiteTabCaptureAvailable === false &&
                'websiteTabCaptureUnavailableReason' in native.status &&
                typeof native.status.websiteTabCaptureUnavailableReason === 'string' && (
                  <Text style={styles.muted}>
                    {native.status.websiteTabCaptureUnavailableReason}
                  </Text>
                )}
            </>
          )}
        </Sheet>
      )}
      {rowLayoutOpen && (
        <WorkspaceRowLayoutSheet
          initialKind="website"
          onClose={() => setRowLayoutOpen(false)}
          profile={tabProfile}
        />
      )}
      {groupsOpen && (
        <BrowserGroupsSheet
          tabs={state.tabs}
          activeId={active.id}
          describe={describe}
          onApply={handleApplyGroup}
          onUngroup={handleUngroupIds}
          onClose={() => setGroupsOpen(false)}
        />
      )}
      {sectionsOpen && (
        <BrowserSectionsSheet
          onClose={() => setSectionsOpen(false)}
          suggestions={collectFieldFilterSuggestions<
            BrowserSectionFilterField,
            ReturnType<typeof describeBrowserTabSectionMeta>
          >(recentTabs(state.tabs).map(describeBrowserTabSectionMeta), {
            domain: (meta) => meta.domain,
            profile: (meta) => meta.profile,
            group: (meta) => meta.group,
            computer: (meta) => meta.computer,
            project: (meta) => meta.project,
          })}
        />
      )}
      {nestingTabId &&
        (() => {
          const sourceTab = state.tabs.find((item) => item.id === nestingTabId)
          const targets = sourceTab
            ? state.tabs.filter(
                (candidate) =>
                  candidate.id !== sourceTab.id &&
                  candidate.id !== sourceTab.parentTabId &&
                  canNestBrowserTabUnder(state.tabs, sourceTab.id, candidate.id),
              )
            : []
          return (
            <Sheet
              size="half"
              title={uiText('Nest under tab')}
              onClose={() => setNestingTabId(null)}
            >
              <View style={{ gap: 8 }}>
                {targets.length === 0 ? (
                  <Text style={styles.muted}>{uiText('No eligible parent tabs available.')}</Text>
                ) : (
                  targets.map((target) => (
                    <Action
                      key={target.id}
                      secondary
                      label={target.title || browserTabSite(target) || uiText('New tab')}
                      onPress={() => {
                        if (sourceTab) {
                          expandTabParent(target.id)
                          change((previous) =>
                            nestBrowserTabInState(previous, sourceTab.id, target.id),
                          )
                        }
                        setNestingTabId(null)
                      }}
                    />
                  ))
                )}
              </View>
            </Sheet>
          )
        })()}
      {library && (
        <Sheet
          ref={librarySheet}
          title={
            library === 'tabs'
              ? uiText('Browser tabs')
              : library === 'bookmarks'
                ? uiText('Bookmarks')
                : uiText('History')
          }
          onClose={() => {
            setLibrary(null)
            setEditingBookmarkKey(null)
            setSaveOpenTabsOpen(false)
            setBookmarkNotice('')
            setHistoryClearNotice('')
          }}
        >
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Choice
            label={uiText('Computer for new tab')}
            value={source}
            items={[
              { id: 'device', name: uiText('This device') },
              ...runtime.overviews.map((entry) => ({
                id: entry.profile.id,
                name: entry.profile.name,
                icon: runtimeIconName(entry.snapshot?.runtimeIcon),
                disabled: !entry.connected,
              })),
            ]}
            onChange={setSource}
          />
          <Action
            label={uiText('New tab')}
            disabled={busy || state.tabs.length >= 100}
            onPress={() => void act(async () => newTab())}
          />
          <Action
            secondary
            label={uiText('New private tab')}
            disabled={
              busy || state.tabs.length >= 100 || (source === 'device' && !nativePrivateAvailable)
            }
            onPress={() => void act(async () => newTab(undefined, true))}
          />
          {(library === 'tabs' || library === 'bookmarks') && focused && (
            <BrowserPinSharing
              key={runtime.profile?.id}
              pins={pins}
              computer={runtime.profile?.name ?? 'the active computer'}
              supportsAuto={runtime.snapshot?.deviceSyncKeySupported === true && !!runtime.profile}
              fetchKey={
                runtime.profile
                  ? () =>
                      runtime
                        .readRuntime(
                          runtime.profile!,
                          '/api/device-sync-key',
                          undefined,
                          deviceSyncKeySchema,
                          'GET',
                        )
                        .then((res) => res.key)
                  : undefined
              }
            />
          )}
          {library === 'bookmarks' && bookmarkSync}
          {library === 'bookmarks' &&
            focused &&
            writable &&
            active.kind === 'local' &&
            !active.previewOf &&
            !isPrivateBrowserProfile(active.profileId) &&
            runtime.connected &&
            runtime.profile &&
            runtime.snapshot?.browserTransferSupported &&
            runtime.snapshot.runtimeId && (
              <MobileBrowserTransfer
                key={JSON.stringify([
                  runtime.profile.id,
                  runtime.snapshot.runtimeId,
                  active.id,
                  active.profileId,
                ])}
                runtimeId={runtime.snapshot.runtimeId}
                computer={runtime.profile.name}
                page={{ url: active.url, title: active.title }}
                supportsAuto={runtime.snapshot.deviceSyncKeySupported === true}
                fetchKey={() =>
                  runtime
                    .readRuntime(
                      runtime.profile!,
                      '/api/device-sync-key',
                      undefined,
                      deviceSyncKeySchema,
                      'GET',
                    )
                    .then((res) => res.key)
                }
                exchange={(body, schema) =>
                  runtime.readRuntime(runtime.profile!, '/api/browser/transfer', body, schema)
                }
                onOpen={(link) =>
                  openSaved({
                    kind: 'local',
                    id: '',
                    profileId: active.profileId,
                    url: link.url,
                    title: link.title,
                    visitedAt: 0,
                  })
                }
              />
            )}
          {library === 'tabs' && (
            <>
              {tabGroupsEnabled && (
                <Action
                  secondary
                  label={browserCopy.organizeTabs}
                  onPress={() => librarySheet.current?.dismiss(() => setGroupsOpen(true))}
                />
              )}
              <Action
                secondary
                label={uiText('Organize sections')}
                disabled={!preferences.ready}
                onPress={() => librarySheet.current?.dismiss(() => setSectionsOpen(true))}
              />
              <Action
                secondary
                label={uiText('Customize workspace rows')}
                disabled={!preferences.ready}
                onPress={() => librarySheet.current?.dismiss(() => setRowLayoutOpen(true))}
              />
              {removedGroupUndo && (
                <View
                  style={{
                    gap: 6,
                    padding: 12,
                    borderRadius: designTokens.radius.card,
                    borderWidth: highContrast ? 1 : 0,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                  }}
                >
                  <Text style={styles.muted}>
                    {browserCopy.groupRemovedNotice(removedGroupUndo.label)}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Action
                      compact
                      label={browserCopy.undoRemoveGroup}
                      onPress={() => {
                        const snapshot = removedGroupUndo
                        change((state) => restoreRemovedTabGroup(state, snapshot))
                        setRemovedGroupUndo(null)
                      }}
                    />
                    <Action
                      secondary
                      compact
                      label={browserCopy.dismissUndo}
                      onPress={() => setRemovedGroupUndo(null)}
                    />
                  </View>
                </View>
              )}
            </>
          )}
          <SearchField
            label={uiText('Search browser pages')}
            value={query}
            onChangeText={setQuery}
          />
          {library === 'tabs' ? (
            <>
              <Choice
                label={uiText('Tab category')}
                value={visibleTabCategory}
                items={[
                  ...(['active', 'snoozed', 'settled'] as const)
                    .filter((id) => id !== 'snoozed' || hasSnoozedTabs)
                    .map((id) => ({
                      id,
                      name: `${id === 'active' ? 'Active' : id === 'snoozed' ? 'Snoozed' : 'Settled'} (${recentTabs(state.tabs).filter((tab) => browserTabCategory(tab, clock) === id).length})`,
                    })),
                  ...(hasSnoozedTabs || hasSettledTabs
                    ? [{ id: 'all', name: `All (${recentTabs(state.tabs).length})` }]
                    : []),
                ]}
                onChange={(value) => {
                  if (
                    value === 'active' ||
                    value === 'snoozed' ||
                    value === 'settled' ||
                    value === 'all'
                  )
                    setTabCategory(value)
                }}
              />
              <Choice
                label={uiText('Tab density')}
                value={preferences.threadDensity}
                items={[
                  { id: 'minimal', name: uiText('Minimal') },
                  { id: 'compact', name: uiText('Compact') },
                  { id: 'comfortable', name: uiText('Comfortable') },
                ]}
                onChange={(value) => {
                  if (value === 'minimal' || value === 'compact' || value === 'comfortable')
                    updateMobilePreferences({ threadDensity: value })
                }}
              />
              {(() => {
                const density = preferences.threadDensity ?? 'compact'
                const minimal = density === 'minimal'
                const comfortable = density === 'comfortable'
                const browserSectionsConfig = normalizeBrowserOverviewSections(
                  preferences.browserOverviewSections,
                )
                const filteredTabs = recentTabs(state.tabs)
                  .filter(
                    (tab) =>
                      visibleTabCategory === 'all' ||
                      browserTabCategory(tab, clock) === visibleTabCategory,
                  )
                  .filter(matches)
                const sectionGroups = groupBrowserOverviewItems(
                  filteredTabs,
                  browserSectionsConfig,
                  describeBrowserTabSectionMeta,
                )
                const sectionDot = (section: (typeof sectionGroups)[number]) => {
                  if (section.isPinnedSection) return colors.accent
                  if (section.status === 'snoozed') return colors.warning
                  if (section.status === 'settled') return colors.success
                  if (section.id === 'remote') return colors.accent
                  if (section.id === 'thread') return colors.done
                  return colors.muted
                }
                const badgeSize = minimal ? 20 : comfortable ? 28 : 26
                const renderTabRowsCard = (rows: BrowserTabTreeRow<BrowserTab>[]) => (
                  <View
                    style={{
                      borderRadius: designTokens.radius.card,
                      borderWidth: highContrast ? 1 : 0,
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                      overflow: 'hidden',
                    }}
                  >
                    {rows.map((row, index) => {
                      const tab = row.tab
                      const selected = tab.id === active.id
                      const meta = tabMetadata(tab) || uiText('Search or enter address')
                      const page =
                        tab.kind === 'local' && nativeAvailable ? nativePageFor(tab) : undefined
                      const remote =
                        tab.kind === 'remote' && selected && owner?.connected
                          ? remoteActivity
                          : undefined
                      const loading = page
                        ? page.loadState === 'loading'
                        : selected && (tab.kind === 'local' ? webLoad.loading : remote?.loading)
                      const openTabActions = () => {
                        if (busy) return
                        const buttons: Array<{
                          text: string
                          style?: 'cancel' | 'destructive'
                          onPress?: () => void
                        }> = []
                        if (nestedTabsEnabled && isNestableBrowserTab(tab)) {
                          buttons.push({
                            text: uiText('New nested tab'),
                            onPress: () => {
                              expandTabParent(tab.id)
                              change((previous) =>
                                openNestedTabInState(previous, tab.id, randomUUID()),
                              )
                              librarySheet.current?.dismiss()
                            },
                          })
                          if (
                            state.tabs.some(
                              (candidate) =>
                                candidate.id !== tab.id &&
                                candidate.id !== tab.parentTabId &&
                                canNestBrowserTabUnder(state.tabs, tab.id, candidate.id),
                            )
                          ) {
                            buttons.push({
                              text: uiText('Nest under tab'),
                              onPress: () =>
                                librarySheet.current?.dismiss(() => setNestingTabId(tab.id)),
                            })
                          }
                          if (tab.parentTabId) {
                            buttons.push({
                              text: uiText('Move to top level'),
                              onPress: () =>
                                change((previous) => unnestBrowserTabInState(previous, tab.id)),
                            })
                          }
                        }
                        if (tabGroupsEnabled && tab.groupName) {
                          buttons.push({
                            text: uiText('Remove from group'),
                            onPress: () => handleUngroupIds(new Set([tab.id])),
                          })
                        }
                        if (row.hasChildren && !tab.pinned) {
                          buttons.push({
                            text: uiText('Close with nested tabs ({value0})', {
                              value0: row.childCount + 1,
                            }),
                            style: 'destructive',
                            onPress: () => void act(() => closeWithChildren(tab)),
                          })
                        }
                        if (!buttons.length) return
                        buttons.push({ text: uiText('Cancel'), style: 'cancel' })
                        Alert.alert(tab.title || uiText('New tab'), meta, buttons)
                      }
                      return (
                        <View
                          key={tab.id}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            marginLeft: row.depth > 0 ? row.depth * 16 : 0,
                            borderLeftWidth: row.depth > 0 ? 2 : 0,
                            borderLeftColor: colors.border,
                            borderTopWidth: index > 0 ? (highContrast ? 1 : 0.5) : 0,
                            borderTopColor: colors.border,
                            backgroundColor: selected ? colors.selection : colors.surface,
                          }}
                        >
                          {loading && (
                            <BrowserLoadProgress
                              loading
                              loadProgress={
                                page?.progress ?? remote?.loadProgress ?? webLoad.loadProgress
                              }
                              color={colors.accent}
                              reducedMotion={reduceMotion}
                              inset={12}
                            />
                          )}
                          {row.hasChildren && (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={
                                row.collapsed
                                  ? uiText('Expand nested tabs under {value0}', {
                                      value0: tab.title || uiText('New tab'),
                                    })
                                  : uiText('Collapse nested tabs under {value0}', {
                                      value0: tab.title || uiText('New tab'),
                                    })
                              }
                              accessibilityState={{ expanded: !row.collapsed }}
                              onPress={() => toggleTabChildrenCollapsed(tab.id)}
                              style={({ pressed }) => ({
                                width: 32,
                                minHeight: minimal ? 44 : comfortable ? 62 : 52,
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: pressed ? colors.selection : 'transparent',
                              })}
                            >
                              <Icon
                                name={row.collapsed ? 'next' : 'down'}
                                size={13}
                                color={colors.muted}
                              />
                            </Pressable>
                          )}
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={uiText('Open {value0}', {
                              value0: tab.title || tab.url || 'New tab',
                            })}
                            accessibilityHint={[describe(tab), tab.url].filter(Boolean).join(' · ')}
                            accessibilityState={{ selected }}
                            onPress={() => open(tab)}
                            onLongPress={openTabActions}
                            style={({ pressed }) => ({
                              backgroundColor: pressed ? colors.selection : 'transparent',
                              flex: 1,
                              minWidth: 0,
                              minHeight: minimal ? 44 : comfortable ? 62 : 52,
                              flexDirection: 'row',
                              gap: minimal ? 9 : comfortable ? 11 : 10,
                              alignItems: comfortable ? 'flex-start' : 'center',
                              paddingLeft: row.hasChildren ? 2 : comfortable ? 13 : 12,
                              paddingRight: 12,
                              paddingVertical: minimal ? 7 : comfortable ? 10 : 8,
                            })}
                          >
                            {rowLayout ? (
                              customTabRow(tab)
                            ) : (
                              <>
                                <View
                                  style={{
                                    width: badgeSize,
                                    height: badgeSize,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    marginTop: comfortable ? 1 : 0,
                                  }}
                                >
                                  <Icon
                                    name={tab.pinned ? 'pin' : 'web'}
                                    size={minimal ? 14 : 16}
                                    color={tab.pinned || selected ? colors.accent : colors.muted}
                                  />
                                </View>
                                {minimal ? (
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      flexDirection: 'row',
                                      alignItems: 'center',
                                      gap: 6,
                                    }}
                                  >
                                    <Text
                                      numberOfLines={1}
                                      style={{
                                        flex: 1,
                                        fontSize: 14,
                                        lineHeight: 18,
                                        fontWeight: selected ? '600' : '500',
                                        color: selected ? colors.text : colors.text,
                                      }}
                                    >
                                      {tab.title || uiText('New tab')}
                                    </Text>
                                    {row.hasChildren && row.collapsed && row.childCount > 0 && (
                                      <Text
                                        style={{
                                          fontSize: 12,
                                          fontWeight: '600',
                                          color: colors.muted,
                                          paddingHorizontal: 5,
                                          paddingVertical: 1,
                                          borderRadius: 6,
                                          backgroundColor: colors.elevated,
                                        }}
                                      >
                                        +{row.childCount}
                                      </Text>
                                    )}
                                    {tab.kind === 'remote' && (
                                      <Icon name="device" size={12} color={colors.muted} />
                                    )}
                                  </View>
                                ) : (
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      gap: comfortable ? 4 : 2,
                                    }}
                                  >
                                    <View
                                      style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 6,
                                      }}
                                    >
                                      <Text
                                        numberOfLines={comfortable ? 2 : 1}
                                        style={{
                                          flex: 1,
                                          fontSize: comfortable ? 16 : 15,
                                          lineHeight: comfortable ? 20 : 18,
                                          letterSpacing: comfortable ? -0.2 : 0,
                                          fontWeight: selected ? '600' : '500',
                                          color: colors.text,
                                        }}
                                      >
                                        {tab.title || uiText('New tab')}
                                      </Text>
                                      {row.hasChildren && row.collapsed && row.childCount > 0 && (
                                        <Text
                                          style={{
                                            fontSize: 12,
                                            fontWeight: '600',
                                            color: colors.muted,
                                            paddingHorizontal: 5,
                                            paddingVertical: 1,
                                            borderRadius: 6,
                                            backgroundColor: colors.elevated,
                                          }}
                                        >
                                          +{row.childCount}
                                        </Text>
                                      )}
                                    </View>
                                    <View
                                      style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 5,
                                      }}
                                    >
                                      <Text
                                        numberOfLines={1}
                                        style={[
                                          styles.muted,
                                          {
                                            fontSize: 12,
                                            lineHeight: comfortable ? 16 : 14,
                                            flex: 1,
                                          },
                                        ]}
                                      >
                                        {meta}
                                      </Text>
                                      {tab.kind === 'remote' && (
                                        <Icon name="device" size={12} color={colors.muted} />
                                      )}
                                    </View>
                                  </View>
                                )}
                              </>
                            )}
                          </Pressable>
                          {remote && (
                            <BrowserActivityPill
                              agentActive={agentActive}
                              audible={remote.audible}
                            />
                          )}
                          <IconButton
                            label={`${tab.pinned ? uiText('Unpin') : uiText('Close')} ${tab.title || uiText('tab')}`}
                            icon={tab.pinned ? 'unpin' : 'close'}
                            disabled={busy}
                            onPress={() =>
                              tab.pinned
                                ? change((state) => togglePinnedTab(state, tab.id))
                                : void act(() => close(tab))
                            }
                          />
                        </View>
                      )
                    })}
                  </View>
                )
                return (
                  <View style={{ gap: 12 }}>
                    {sectionGroups.map((section) => {
                      const sectionLabel = section.isPinnedSection
                        ? uiText('Pinned')
                        : uiText(section.name)
                      const partition = section.isPinnedSection
                        ? { namedGroups: [], ungrouped: section.items, ungroupedRows: [] }
                        : partitionBrowserTabGroups(section.items, {
                            tabGroupsEnabled:
                              tabGroupsEnabled &&
                              (section.status === 'active' || section.status === 'all'),
                            nestedTabsEnabled,
                            collapsedTabIds: collapsedTabs,
                            expandAll: query.trim().length > 0,
                            revealTabId: active.id,
                          })
                      const { namedGroups, ungroupedRows } = partition
                      return (
                        <View key={section.id} style={{ gap: 6 }}>
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 6,
                              paddingHorizontal: 4,
                            }}
                          >
                            <View
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 3,
                                backgroundColor: sectionDot(section),
                              }}
                            />
                            <Text
                              style={[
                                styles.muted,
                                {
                                  flex: 1,
                                  fontSize: 12,
                                  lineHeight: 16,
                                  fontWeight: '600',
                                },
                              ]}
                            >
                              {sectionLabel}
                            </Text>
                            <Text
                              style={[
                                styles.muted,
                                {
                                  fontSize: 12,
                                  fontWeight: '600',
                                  fontVariant: ['tabular-nums'],
                                },
                              ]}
                            >
                              {section.items.length}
                            </Text>
                          </View>
                          {section.isPinnedSection ? (
                            <AppScrollView
                              horizontal
                              testID="Browser pinned tabs strip"
                              accessibilityLabel={uiText('Pinned')}
                              contentContainerStyle={{
                                flexDirection: 'row',
                                alignItems: 'flex-start',
                                gap: 10,
                                paddingHorizontal: 4,
                                paddingTop: 4,
                                paddingBottom: 6,
                              }}
                            >
                              {section.items.map((tab) => {
                                const selected = tab.id === active.id
                                const site = browserTabSite(tab)
                                const label = tab.title || site || uiText('New tab')
                                const icon =
                                  'favicon' in tab && typeof tab.favicon === 'string'
                                    ? tab.favicon
                                    : undefined
                                return (
                                  <Pressable
                                    key={tab.id}
                                    accessibilityRole="button"
                                    accessibilityLabel={uiText('Open {value0}', {
                                      value0: label,
                                    })}
                                    accessibilityHint={[describe(tab), tab.url]
                                      .filter(Boolean)
                                      .join(' · ')}
                                    accessibilityState={{ selected }}
                                    accessibilityActions={[
                                      { name: 'unpin', label: uiText('Unpin') },
                                    ]}
                                    onAccessibilityAction={(event) => {
                                      if (event.nativeEvent.actionName === 'unpin' && !busy)
                                        change((state) => togglePinnedTab(state, tab.id))
                                    }}
                                    onPress={() => open(tab)}
                                    onLongPress={() => {
                                      if (busy) return
                                      Alert.alert(label, site || tab.url, [
                                        { text: uiText('Cancel'), style: 'cancel' },
                                        {
                                          text: uiText('Unpin'),
                                          onPress: () =>
                                            change((state) => togglePinnedTab(state, tab.id)),
                                        },
                                      ])
                                    }}
                                    style={({ pressed }) => ({
                                      width: 58,
                                      alignItems: 'center',
                                      gap: 5,
                                      paddingVertical: 4,
                                      paddingHorizontal: 2,
                                      borderRadius: 12,
                                      backgroundColor:
                                        pressed || selected ? colors.selection : 'transparent',
                                    })}
                                  >
                                    <View style={{ position: 'relative', width: 44, height: 44 }}>
                                      <View
                                        style={{
                                          flex: 1,
                                          borderRadius: 12,
                                          overflow: 'hidden',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          borderWidth: selected ? 1.5 : 1,
                                          borderColor: selected ? colors.accent : colors.border,
                                          backgroundColor: colors.elevated,
                                        }}
                                      >
                                        {icon ? (
                                          <Image
                                            accessible={false}
                                            source={{ uri: icon }}
                                            style={{ width: 24, height: 24, borderRadius: 4 }}
                                          />
                                        ) : (
                                          <Text
                                            style={[
                                              styles.text,
                                              { fontSize: 14, fontWeight: '700' },
                                            ]}
                                          >
                                            {(site || label).slice(0, 2).toUpperCase()}
                                          </Text>
                                        )}
                                      </View>
                                      {tab.kind === 'remote' && (
                                        <View
                                          style={{
                                            position: 'absolute',
                                            right: -2,
                                            bottom: -2,
                                            width: 16,
                                            height: 16,
                                            borderRadius: 8,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            backgroundColor: colors.surface,
                                            borderWidth: 1,
                                            borderColor: colors.border,
                                          }}
                                        >
                                          <Icon name="device" size={10} color={colors.muted} />
                                        </View>
                                      )}
                                    </View>
                                    <Text
                                      numberOfLines={1}
                                      style={[
                                        styles.text,
                                        {
                                          width: '100%',
                                          fontSize: 12,
                                          lineHeight: 15,
                                          letterSpacing: -0.1,
                                          textAlign: 'center',
                                          color: selected ? colors.text : colors.muted,
                                          fontWeight: selected ? '600' : '500',
                                        },
                                      ]}
                                    >
                                      {label}
                                    </Text>
                                  </Pressable>
                                )
                              })}
                            </AppScrollView>
                          ) : (
                            <View style={{ gap: 8 }}>
                              {namedGroups.map((named) => {
                                const collapsed = !query.trim() && collapsedGroups.has(named.name)
                                return (
                                  <View
                                    key={`${section.id}:group:${named.name}`}
                                    style={{ gap: 6 }}
                                  >
                                    <View
                                      style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 6,
                                        paddingHorizontal: 4,
                                      }}
                                    >
                                      <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={browserCopy.toggleGroupLabel(
                                          named.name,
                                          collapsed,
                                        )}
                                        accessibilityState={{ expanded: !collapsed }}
                                        onPress={() => toggleGroupCollapsed(named.name)}
                                        style={({ pressed }) => ({
                                          flex: 1,
                                          flexDirection: 'row',
                                          alignItems: 'center',
                                          gap: 6,
                                          minHeight: designTokens.touchTarget,
                                          borderRadius: designTokens.radius.control,
                                          backgroundColor: pressed
                                            ? colors.selection
                                            : 'transparent',
                                        })}
                                      >
                                        <Icon
                                          name={collapsed ? 'next' : 'down'}
                                          size={13}
                                          color={colors.muted}
                                        />
                                        <View
                                          style={{
                                            width: 8,
                                            height: 8,
                                            borderRadius: 4,
                                            backgroundColor:
                                              BROWSER_TAB_GROUP_COLOR_HEX[named.color],
                                          }}
                                        />
                                        <Text
                                          style={[
                                            styles.muted,
                                            {
                                              flex: 1,
                                              fontSize: 12,
                                              fontWeight: '600',
                                            },
                                          ]}
                                        >
                                          {named.name}
                                        </Text>
                                        <Text
                                          style={[
                                            styles.muted,
                                            {
                                              fontSize: 12,
                                              fontWeight: '600',
                                              fontVariant: ['tabular-nums'],
                                            },
                                          ]}
                                        >
                                          {named.tabs.length}
                                        </Text>
                                      </Pressable>
                                      <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={browserCopy.ungroupGroupLabel(
                                          named.name,
                                        )}
                                        onPress={() => handleRemoveGroup(named.name)}
                                        style={({ pressed }) => ({
                                          minWidth: designTokens.touchTarget,
                                          minHeight: designTokens.touchTarget,
                                          paddingHorizontal: 6,
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          borderRadius: designTokens.radius.control,
                                          backgroundColor: pressed
                                            ? colors.selection
                                            : 'transparent',
                                        })}
                                      >
                                        <Text
                                          style={{
                                            color: colors.accent,
                                            fontSize: 12,
                                            fontWeight: '600',
                                          }}
                                        >
                                          {browserCopy.ungroup}
                                        </Text>
                                      </Pressable>
                                    </View>
                                    {!collapsed && renderTabRowsCard(named.rows)}
                                  </View>
                                )
                              })}
                              {ungroupedRows.length > 0 && renderTabRowsCard(ungroupedRows)}
                            </View>
                          )}
                        </View>
                      )
                    })}
                  </View>
                )
              })()}
            </>
          ) : library === 'bookmarks' ? (
            (() => {
              const folders = [
                ...new Set(
                  state.bookmarks
                    .map((item) => item.folder?.trim() ?? '')
                    .filter((folder) => folder.length > 0),
                ),
              ].sort((a, b) => a.localeCompare(b))
              const activeFolderFilter =
                bookmarkFolderFilter === '__all__' ||
                bookmarkFolderFilter === '__root__' ||
                folders.includes(bookmarkFolderFilter)
                  ? bookmarkFolderFilter
                  : '__all__'
              const filteredBookmarks = state.bookmarks.filter((item) => {
                if (activeFolderFilter === '__all__') return true
                if (activeFolderFilter === '__root__') return !item.folder?.trim()
                return item.folder?.trim() === activeFolderFilter
              })
              const canSaveProfileTabs =
                !active.previewOf && !isPrivateBrowserProfile(active.profileId)
              const profileOpenTabCount = canSaveProfileTabs
                ? state.tabs.filter(
                    (tab) =>
                      !tab.previewOf &&
                      !isPrivateBrowserProfile(tab.profileId) &&
                      !!tab.url &&
                      sameBrowserProfileSource(tab, active),
                  ).length
                : 0
              const bookmarkRows = list(filteredBookmarks, 'bookmarks')
              return (
                <>
                  <Text style={styles.title}>
                    <InterfaceText>{'Bookmarks'}</InterfaceText>
                  </Text>
                  {canSaveProfileTabs && (
                    <View style={{ gap: 8 }}>
                      {!saveOpenTabsOpen ? (
                        <Action
                          secondary
                          label={browserCopy.saveOpenTabs}
                          disabled={busy || !profileOpenTabCount}
                          onPress={() => {
                            setSaveOpenTabsOpen(true)
                            setBookmarkNotice('')
                          }}
                        />
                      ) : (
                        <View
                          style={{
                            gap: 8,
                            padding: 12,
                            borderRadius: designTokens.radius.card,
                            borderWidth: highContrast ? 1 : 0,
                            borderColor: colors.border,
                            backgroundColor: colors.surface,
                          }}
                        >
                          <Text style={styles.muted}>
                            {browserCopy.saveOpenTabsDescription(describe(active))}
                          </Text>
                          <Field
                            label={browserCopy.destinationFolder}
                            placeholder={browserCopy.destinationFolderPlaceholder}
                            maxLength={256}
                            value={saveOpenTabsFolder}
                            onChangeText={setSaveOpenTabsFolder}
                          />
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            <Action
                              compact
                              label={browserCopy.saveBookmarksConfirm}
                              disabled={busy || !profileOpenTabCount}
                              onPress={() =>
                                void act(async () => {
                                  let added = 0
                                  change((previous) => {
                                    const result = saveProfileTabsAsBookmarks(
                                      previous,
                                      active,
                                      saveOpenTabsFolder,
                                    )
                                    added = result.added
                                    return result.state
                                  })
                                  setBookmarkNotice(browserCopy.savedBookmarksNotice(added))
                                  setSaveOpenTabsOpen(false)
                                  setSaveOpenTabsFolder('')
                                })
                              }
                            />
                            <Action
                              secondary
                              compact
                              label={uiText('Cancel')}
                              onPress={() => {
                                setSaveOpenTabsOpen(false)
                                setSaveOpenTabsFolder('')
                              }}
                            />
                          </View>
                        </View>
                      )}
                      {!!bookmarkNotice && <Text style={styles.muted}>{bookmarkNotice}</Text>}
                    </View>
                  )}
                  {!!folders.length && (
                    <Choice
                      label={browserCopy.bookmarkFolderFilter}
                      value={activeFolderFilter}
                      items={[
                        { id: '__all__', name: browserCopy.allFolders },
                        { id: '__root__', name: browserCopy.unfiledBookmarks },
                        ...folders.map((folder) => ({ id: folder, name: folder })),
                      ]}
                      onChange={setBookmarkFolderFilter}
                    />
                  )}
                  {bookmarkRows}
                  {!state.bookmarks.length ? (
                    <Text style={styles.muted}>
                      <InterfaceText>{'No bookmarks yet.'}</InterfaceText>
                    </Text>
                  ) : (
                    !bookmarkRows.length && (
                      <Text style={styles.muted}>{browserCopy.noMatchingBookmarks}</Text>
                    )
                  )}
                </>
              )
            })()
          ) : (
            <>
              <Action
                secondary
                label={uiText('Reopen last closed tab')}
                disabled={!state.closed.length || state.tabs.length >= 100}
                onPress={() =>
                  void act(async () => {
                    const tab = current.current.closed[0]
                    if (tab) {
                      newTab(tab)
                      change((state) => ({ ...state, closed: state.closed.slice(1) }))
                    }
                  })
                }
              />
              <Text style={styles.title}>{uiText('History')}</Text>
              <Choice
                label={browserCopy.historyTimeRange}
                value={String(historyRangeHours)}
                items={BROWSER_HISTORY_RANGE_HOURS.map((hours) => ({
                  id: String(hours),
                  name: browserCopy.historyRangeLabel(hours),
                }))}
                onChange={(value) => {
                  const parsed = Number(value)
                  if (
                    parsed === 0 ||
                    parsed === 1 ||
                    parsed === 24 ||
                    parsed === 168 ||
                    parsed === 672
                  ) {
                    setHistoryRangeHours(parsed)
                    setHistoryClearNotice('')
                  }
                }}
              />
              <Action
                secondary
                label={uiText('Clear history')}
                disabled={!state.history.length}
                onPress={() => {
                  const since =
                    historyRangeHours > 0 ? Date.now() - historyRangeHours * 3600000 : undefined
                  change((state) => clearBrowserHistory(state, since))
                  setHistoryClearNotice(browserCopy.historyClearedNotice)
                }}
              />
              <Text style={styles.muted}>{browserCopy.historyClearNote}</Text>
              {!!historyClearNotice && <Text style={styles.muted}>{historyClearNotice}</Text>}
              {list(state.history, 'saved')}
              {!state.history.length && (
                <Text style={styles.muted}>{browserCopy.noHistoryYet}</Text>
              )}
              <Text style={styles.title}>
                <InterfaceText>{'Recently closed'}</InterfaceText>
              </Text>
              {list(state.closed, 'saved')}
            </>
          )}
        </Sheet>
      )}
      {snoozingTab && (
        <BrowserSnoozeSheet
          key={snoozingTab.id}
          title={snoozingTab.title || uiText('tab')}
          until={snoozingTab.snoozedUntil}
          onClose={() => setSnoozingTab(null)}
          onSnooze={(until) => {
            const tab = current.current.tabs.find((item) => item.id === snoozingTab.id)
            if (!tab) throw new Error('This tab is no longer open.')
            if (tab.pinned) throw new Error('Unpin this tab before snoozing it.')
            change((state) => moveBrowserTab(state, tab.id, randomUUID(), until))
          }}
        />
      )}
      {selection && (
        <Sheet
          ref={draftSheet}
          title={uiText('Add to a thread draft')}
          busy={busy}
          onClose={() => setSelection(null)}
        >
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Append the page source and selected text to this phone’s draft. Review before sending.'
              }
            </InterfaceText>
          </Text>
          <SearchField label={uiText('Find a thread')} value={query} onChangeText={setQuery} />
          {error ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <BrowserDraftThreadPicker
            query={query}
            busy={busy}
            onPick={(runtimeId, taskId) => void act(() => saveDraft(runtimeId, taskId))}
          />
        </Sheet>
      )}
    </KeyboardAvoidingView>
  )
}
