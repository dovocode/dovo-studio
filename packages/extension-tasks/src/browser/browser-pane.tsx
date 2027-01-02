import { WebApps } from './browser-web-apps'
import { ensureBrowserStylesheet } from '@dovo/studio-ui/browser-styles'
import { SearchField } from '@dovo/studio-ui/search-field'
import {
  clampBrowserSplitRatio,
  filterBrowserTabsByQuery,
  readPersistedSplitPair,
  readPersistedSplitRatio,
  savePersistedSplitPair,
  savePersistedSplitRatio,
} from './browser-split-helpers'
import { useSelectedWorkspace } from '../workspace-selector'
import { useBrowserPinSync } from '@dovo/studio-core/browser-pin-sync'
import { BrowserPinSharing } from './browser-pin-sharing'
import { BrowserFolderSyncPanel } from './browser-folder-sync-panel'
import { WorkspaceRowLayoutSettings } from '@dovo/studio-ui/workspace-row-layout'
import { DensityMenu } from '../unified/density-menu'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { BrowserLayout, BrowserOwner, BrowserTabGroup } from './browser-layout'
import { ActivePortForwards, BrowserPortForward } from './port-forward'
import { BrowserStarter } from './browser-starter'
import { BrowserAddressInput } from './browser-address-input'
import { BrowserAgentIndicator } from './browser-agent-indicator'
import { BrowserTakeoverButton } from './browser-takeover-button'
import { BrowserCopyUrlButton } from './browser-copy-url-button'
import { BrowserLoadProgress } from './browser-load-progress'
import { BrowserReloadButton } from './browser-reload-button'
import { remoteTabState, useRemotePages } from './browser-remote-pages'
import { WebMcpToolsBadge } from '../chat/competitive-workspace-ui'
import type { WebMcpTool } from '@dovo/protocol'
import { Schema } from 'effect'
import { BrowserErrorNotice } from './browser-error-notice'
import {
  BrowserActionBanners,
  BrowserClientCertDialog,
  BrowserLoadErrorPage,
} from './browser-native-overlays'
import { BrowserPdfAnnotator } from './browser-pdf-annotator'
import { openThreadPdf, type OpenPdf } from './pdf-source'
import { BrowserElementFeedback } from './browser-element-feedback'
import { browserTabOwner } from './browser-tab-owner'
import { BugCapsuleAction } from './bug-capsule-action'
import { ProtocolCaptureAction } from './protocol-capture-action'
import { browserElementCaptureSchema, browserElementResultSchema } from '@dovo/protocol'
import { BrowserDownloadsPanel } from './browser-downloads-panel'
import { browserPageFavicon } from '@dovo/protocol'
import { createPortal, flushSync } from 'react-dom'
import {
  batchNativeBrowserHoles,
  nativeBrowserBounds,
  observeNativeBrowserLayout,
  onNativeBrowserFrameLayout,
  nativeBrowserHole,
} from './native-browser-layout'
import { BrowserTabRow } from './browser-tab-row'
import { SnoozeDialog } from '../dialogs/snooze-dialog'
import { BrowserSiteControls } from './browser-site-controls'
import { BrowserHistoryButton } from './browser-history-button'
import type { BrowserNavigationHistory } from '@dovo/protocol'
import { BrowserExtensions } from './browser-extensions'
import {
  applySyncedBookmarks,
  applySyncedPins,
  mergeBrowserHistory,
  mergeBookmarks,
  restoredLinkTabs,
} from './bookmark-transfer'
import { BrowserGroups, GroupedTabs } from './browser-groups'
import { BrowserSectionsDialog } from './browser-sections-dialog'
import { BrowserPayment } from './browser-payment'
import { applyExtensionChanges } from './shared-browser-tabs'
import { BrowserContact } from './browser-contact'
import { browserContactOrigin } from '@dovo/protocol'
import { BrowserResources } from './browser-resources'
import { investigationDraft } from './browser-investigation'
import { useBookmarkSync } from './browser-bookmark-sync'
import { BrowserLibrary } from './browser-library'
import {
  readSharedBrowserTabs,
  bookmarkLimit,
  readSharedBrowserLibrary,
  updateSharedBrowserLibrary,
  SHARED_BROWSER_LIBRARY_KEY,
  saveSharedBrowserTabs,
  hydrateSharedBrowserStorage,
  recordSharedBrowserStorageVisit,
  flushSharedBrowserStorage,
  recentBrowserTabs,
  reorderBrowserTabs,
  browserTabDragGroup,
  browserAddress,
  browserAddressIntent,
  browserPageKey,
  extractDroppedBrowserFileUrls,
  rememberBrowserVisit,
  type BrowserTabs,
  type BrowserTab,
  type BrowserLibraryState,
} from './shared-browser-tabs'
import { SharedBrowserActions } from './shared-browser-actions'
import { BrowserThreadPanel } from './browser-thread-panel'
import { WebsiteCustomizationEditor } from './website-customization-editor'
import { websiteCustomizationPrompt } from '@dovo/protocol'
import { ResizableSidebar } from '../detail/resizable-sidebar'
import { PaneAddMenu } from '../detail/right-pane-tabs'
import {
  applyBrowserTabGroup,
  canNestBrowserTabUnder,
  collectBrowserTabDescendantIds,
  detachBrowserTabFromHierarchy,
  isGroupableBrowserTabItem,
  isNestableBrowserTab,
  listBrowserTabGroups,
  nestBrowserTab,
  randomUUID,
  reparentBrowserTabsOnClose,
  runtimeComputerName,
  unnestBrowserTab,
  browserLinkProfile,
  isPrivateBrowserProfile,
  browserOverviewItemKind,
  browserTabCategory,
  browserTabKeepsAwake,
  collectFieldFilterSuggestions,
  extractUrlHostname,
  groupBrowserOverviewItems,
  normalizeBrowserOverviewSections,
  type BrowserSectionFilterField,
  wakeBrowserTab,
  settleBrowserTab,
  snoozeBrowserTab,
  tomorrowBrowserTabWake,
  cleanBrowserTabs,
  STUDIO_BROWSER_SCOPE,
  STUDIO_TERMINAL_SCOPE,
  studioReference,
  browserTabActivitySchema,
  remoteBrowserCloseResultSchema,
  previewPresetSafeAreaInsets,
  normalizeBrowserThemeColor,
  stripOAuthSensitiveParams,
  browserThemeColorTone,
  externalAppHandoffUrl,
  isBrowserLocalFileUrl,
  localFilePathToBrowserUrl,
  type BrowserTabGroupColor,
  type BrowserTabState,
  type BrowserTabTreeRow,
  type BrowserWebsiteCustomization,
  type BrowserClientCertificateRequest,
  type BrowserCredentialSavePrompt,
  type BrowserLoadError,
  type BrowserProtocolHandlerRequest,
  type BrowserTranslationState,
} from '@dovo/protocol'
import { Effect } from 'effect'
import { useCommittedCallback } from '../detail/use-committed-callback'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  useState,
  type CSSProperties,
  type Dispatch,
  type DragEvent,
  type FormHTMLAttributes,
  type SetStateAction,
  type ReactNode,
} from 'react'
import {
  Globe2,
  Home,
  ChevronDown,
  ArrowLeft,
  RotateCw,
  Maximize2,
  Minimize2,
  Smartphone,
  PanelRight,
  PanelRightClose,
  Ellipsis,
  ArrowUpRight,
  Plus,
  MonitorUp,
  ArrowUpDown,
  Camera,
  Keyboard,
  X,
  Star,
  Pin,
  PinOff,
  MessageSquare,
  Paintbrush,
  Monitor,
  UserRound,
  Link,
  Search,
  CodeXml,
  ExternalLink,
  Rotate3D,
  Printer,
  FileDown,
  FolderOpen,
  Check,
  Clock,
  BookOpen,
  History,
  Activity,
  AppWindow,
  Columns2,
  Cpu,
  CreditCard,
  Download,
  Layers,
  Languages,
  Highlighter,
  FileCode2,
  Lock,
} from 'lucide-react'
import {
  useWorkspace,
  useStudioHost,
  startPolling,
  useAppPreferences,
  updateAppPreferences,
  useRemoteBrowserProfiles,
} from '@dovo/studio-core'
import {
  browserSelectionSchema,
  parseBrowserSearchBang,
  remoteBrowserFindResultSchema,
  previewUrl,
  previewPresets,
  isBrowserLoopbackAddress,
  previewDevicesSchema,
  previewResultSchema,
  responses,
  type PreviewDevice,
} from '@dovo/studio-core'
import {
  Button,
  IconButton,
  Input,
  DropdownMenu,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  HeaderContent,
  SidebarHeader,
  Toggle,
  cn,
  useCompactLayout,
  useSidebarKeyboard,
} from '@dovo/studio-ui'
import { copyBrowserSnapshot } from './browser-snapshot-clipboard'
import { useScreenshotAttachment } from './screenshot-attachment'
import { RemoteBrowser, type RemoteBrowserControls } from './remote-browser'
import { DeviceList } from './device-list'
import { PhysicalControls } from './physical-controls'
import { DeviceDeployment } from './device-deployment'
import { QuickUnlockDialog } from '@dovo/extension-runtime/quick-unlock'
import { BrowserFindBar } from './browser-find-bar'
import type { PreviewPlacement } from '../detail/floating-preview'
import { deviceHostSettingsResultSchema, type RuntimeProfile } from '@dovo/protocol'
// A popped-out thread has its own renderer and must never share main-window tabs.
const threadBrowserWindowId = randomUUID()
const addresses = new Map<string, string>()
/** The owning pane renders its real row here, including menus and owner-scoped actions. */
export type BrowserTabTarget = {
  key: string
  tabId: string
  element: HTMLDivElement
  singleLine: boolean
  active: boolean
  disabled: boolean
  nestDepth?: number
  hasChildren?: boolean
  childCount?: number
  childrenCollapsed?: boolean
  onToggleChildren?: () => void
}
export type BrowserWorkspaceControl = {
  tabTargets?: readonly BrowserTabTarget[]
  focusTabId?: string
  onSelect: (id: string) => void
  onTabsChange: (tabs: BrowserTab[], activeId: string) => void
  /** Live native activity indexed by Studio tab ID, shared with the unified sidebar. */
  onActivityChange?: (states: Record<string, BrowserTabState>) => void
  newTabRequest?: string
  /**
   * Optional owner of the authoritative tab list (including previews). Until `tabs` is set,
   * the pane keeps its own restored list and hands it to `onSetTabs` once to hydrate the owner.
   */
  tabs?: BrowserTab[]
  onSetTabs?: Dispatch<SetStateAction<BrowserTab[]>>
  /**
   * False while another workspace item is shown. The pane stays mounted so tab cleanup, native
   * sync and persistence keep running, but it releases the native view, header and shortcuts.
   */
  visible?: boolean
  /** Runs the pane's own Pin / Settle / Snooze / Wake path once per request ID. */
  lifecycleRequest?: BrowserLifecycleRequest
  /** Called once each request has been applied, ignored (unknown page) or failed. */
  onLifecycleHandled?: (requestId: string) => void
  /** Errors raised while `visible` is false, when the pane's own banner cannot be seen. */
  onError?: (message: string) => void
}
export type BrowserLifecycleRequest = { requestId: string; tabId: string } & (
  | { action: 'pin' | 'unpin' | 'settle' | 'wake' | 'toggle-mute' }
  | { action: 'snooze'; until: number }
)
export type BrowserOpenLink = {
  id: string
  url: string
  remote?: boolean
  runtimeId?: string | null
  profileId?: string
  browserTargetId?: string
  title?: string
  onResult?: (result: { tabId: string } | { error: string }) => void
}
const browserTabLimitError = 'Close a tab before opening more than 100 tabs.'
type BrowserPreviewBackground = {
  tabId: string
  url: string
  title: string
  image?: string
  input: string
  back: boolean
  forward: boolean
}
const savedTabs = new Map<string, BrowserTabs>()
// Extension-created pages already have a native view. Keep its identity for this renderer session.
const nativeTabKeys = new Map<string, string>()
const restorableTab = (tab: BrowserTab) =>
  !tab.previewOf &&
  !isPrivateBrowserProfile(tab.profileId) &&
  (!tab.url || /^https?:\/\//i.test(tab.url))
function inactivePreviews(tabs: readonly BrowserTab[], ...retainedIds: (string | undefined)[]) {
  const retained = new Set<string>()
  for (const id of retainedIds) {
    let tab = tabs.find((item) => item.id === id)
    while (tab && !retained.has(tab.id)) {
      retained.add(tab.id)
      const openerId = tab.previewOf
      tab = tabs.find((item) => item.id === openerId)
    }
  }
  return tabs.filter((tab) => tab.previewOf && !retained.has(tab.id))
}
const sharedBrowserScope = (windowId?: string) => `studio:browser:${windowId ?? 'main'}`
/** Storage window for shared tabs; pop-out threads never overwrite the main browser workspace. */
export function sharedBrowserWindowId(host: { browserWindowId?: string; threadWindow?: boolean }) {
  return host.browserWindowId ?? (host.threadWindow ? threadBrowserWindowId : undefined)
}
/** Latest shared tabs for this renderer session, exactly as a remounted BrowserPane restores them. */
export function restoredSharedBrowserTabs(windowId?: string): BrowserTab[] | undefined {
  return (
    savedTabs.get(sharedBrowserScope(windowId))?.tabs ?? readSharedBrowserTabs(windowId).state?.tabs
  )
}
function tabThreadOpen(tab: BrowserTab) {
  return tab.threadPanelOpen ?? !!tab.thread
}

const emptyBrowserTab: BrowserTab = {
  id: 'empty',
  url: '',
  title: '',
  kind: 'web',
  profileId: 'default',
}
/** Storage projection: an empty fallback replaces stale pages when nothing is restorable. */
function persistedBrowserTabs(
  tabs: BrowserTab[],
  active: string,
  closed: BrowserTab[],
  fallback: BrowserTab,
): BrowserTabs {
  const restorable = tabs.filter(restorableTab)
  const saved = restorable.length ? restorable : [fallback]
  return {
    tabs: saved,
    active: saved.some((tab) => tab.id === active) ? active : saved[0].id,
    closed: closed.filter(restorableTab),
  }
}
function BrowserToolbar({
  children,
  className,
  ...props
}: Omit<FormHTMLAttributes<HTMLFormElement>, 'children'> & {
  children: (compact: boolean) => ReactNode
}) {
  const form = useRef<HTMLFormElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const element = form.current
    if (!element) return
    const measure = () => {
      const width = element.clientWidth
      if (width > 0) setCompact(width <= 480)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return (
    <form
      {...props}
      ref={form}
      className={cn(
        'studio-browser-toolbar relative flex min-w-0 shrink-0 items-center',
        className,
      )}
      data-compact={compact}
      style={compact ? { paddingInline: 2, columnGap: 2 } : undefined}
    >
      {children(compact)}
    </form>
  )
}

type DevToolsRequest = { id: string; onHandled: () => void }

export function BrowserPane({
  taskId,
  onClose,
  openLink,
  onLinkOpened,
  shared = false,
  workspaceControl,
  devToolsRequest,
  paneScope,
  onSendToThread,
}: {
  taskId: string
  onClose?: () => void
  openLink?: BrowserOpenLink | null
  onLinkOpened?: () => void
  shared?: boolean
  workspaceControl?: BrowserWorkspaceControl
  devToolsRequest?: DevToolsRequest
  paneScope?: string
  onSendToThread?: (text: string) => void
}) {
  return (
    <PreviewPane
      taskId={taskId}
      onClose={onClose}
      mode="remote"
      openLink={openLink}
      onLinkOpened={onLinkOpened}
      shared={shared}
      workspaceControl={workspaceControl}
      devToolsRequest={devToolsRequest}
      paneScope={paneScope}
      onSendToThread={onSendToThread}
    />
  )
}
export function DevicesPane({ taskId, onClose }: { taskId: string; onClose?: () => void }) {
  return <PreviewPane taskId={taskId} onClose={onClose} mode="devices" />
}
function PreviewPane({
  taskId,
  onClose,
  mode,
  openLink,
  onLinkOpened,
  shared = false,
  workspaceControl,
  devToolsRequest,
  paneScope,
  onSendToThread,
}: {
  taskId: string
  onClose?: () => void
  mode: 'remote' | 'devices'
  openLink?: BrowserOpenLink | null
  onLinkOpened?: () => void
  shared?: boolean
  workspaceControl?: BrowserWorkspaceControl
  devToolsRequest?: DevToolsRequest
  paneScope?: string
  onSendToThread?: (text: string) => void
}) {
  const connectionAddress = useSelectedWorkspace((store) => store.connection?.address, Object.is)
  const { browserWindowId, threadWindow } = useStudioHost()
  // Pop-out threads must not overwrite the main browser workspace.
  const [storageWindowId] = useApplicationState(() =>
    sharedBrowserWindowId({ browserWindowId, threadWindow }),
  )
  const scope = shared
    ? sharedBrowserScope(storageWindowId)
    : `${connectionAddress ?? ''}:${taskId}${paneScope ? `:${paneScope}` : ''}`
  return (
    <BrowserContent
      key={`${scope}:${mode}`}
      scope={scope}
      storageWindowId={storageWindowId}
      taskId={taskId}
      onClose={onClose}
      initialMode={mode}
      openLink={openLink}
      onLinkOpened={onLinkOpened}
      shared={shared}
      workspaceControl={workspaceControl}
      devToolsRequest={devToolsRequest}
      paneScope={paneScope}
      onSendToThread={onSendToThread}
    />
  )
}
function BrowserContent({
  scope,
  storageWindowId,
  initialMode,
  taskId,
  onClose,
  openLink,
  onLinkOpened,
  shared = false,
  workspaceControl,
  devToolsRequest,
  paneScope,
  onSendToThread,
}: {
  scope: string
  storageWindowId?: string
  openLink?: BrowserOpenLink | null
  onLinkOpened?: () => void
  shared?: boolean
  workspaceControl?: BrowserWorkspaceControl
  devToolsRequest?: DevToolsRequest
  paneScope?: string
  initialMode: 'remote' | 'devices'
  taskId: string
  onClose?: () => void
  onSendToThread?: (text: string) => void
}) {
  const uiText = useInterfaceText()
  const compactLayout = useCompactLayout()
  const addressInPaneHeader = shared && !compactLayout

  const store = useWorkspace()
  const { connection, request, connected, snapshot, runtimes, activeRuntimeId } = store,
    {
      browser,
      browserStorage,
      browserFolderSync,
      browserWindowId,
      browserPageOnly,
      openBrowserWindow,
      onBrowserContextAction,
      onBrowserWebMcpTools,
      onBrowserWorkspaceFocus,
      navigate: navigateStudio,
      registerCommand,
    } = useStudioHost()
  const screenshots = useScreenshotAttachment(taskId)
  const threadPreview = !shared && !paneScope
  const standalone = shared && !workspaceControl && !browserPageOnly
  const { onKeyDown: onTabKeyDown } = useSidebarKeyboard({
    rows: 'button[data-browser-tab-select]',
  })
  const standaloneDevices = taskId === STUDIO_TERMINAL_SCOPE && initialMode === 'devices'
  const runtimesRef = useRef(runtimes)
  runtimesRef.current = runtimes
  const preferences = useAppPreferences()
  const sortByActivity = preferences.browserSortByActivity !== false
  const [draggingTab, setDraggingTab] = useState<string | null>(null)
  const [tabDrop, setTabDrop] = useState<{ id: string; edge: 'before' | 'after' } | null>(null)
  const profiles = preferences.browserProfiles.length
    ? preferences.browserProfiles
    : [{ id: 'default', name: 'Default' }]
  const agentAccess = preferences.browserAgentAccess[scope] ?? false
  // Shared workspace tabs join the desktop CDP host while Studio Browsers is on locally.
  const localOverview = runtimes.find((entry) => entry.profile.id === store.localRuntimeId)
  const isLocalRuntimeId = (runtimeId?: string) => {
    if (!runtimeId) return false
    if (runtimeId === store.localRuntimeId) return true
    if (localOverview?.snapshot?.runtimeId && runtimeId === localOverview.snapshot.runtimeId)
      return true
    if (
      localOverview?.profile.connection.runtimeId &&
      runtimeId === localOverview.profile.connection.runtimeId
    )
      return true
    return false
  }
  const remoteRuntimes = browser
    ? runtimes.filter((entry) => !isLocalRuntimeId(entry.profile.id))
    : runtimes
  const studioBrowsersLocal =
    (localOverview?.snapshot ?? (store.localRuntimeId === activeRuntimeId ? snapshot : null))
      ?.studioTools?.browsers ?? false
  /** Unified Studio reference for one sidebar tab. */
  const tabStudio = (tab: BrowserTab) => {
    if (isPrivateBrowserProfile(tab.profileId)) return {}
    const owner = runtimes.find((entry) => entry.profile.id === tab.runtimeId)
    const reachable = tab.kind === 'remote' || !!browser
    if (!reachable) return {}
    const runtime =
      owner?.snapshot?.runtimeId ?? owner?.profile.connection.runtimeId ?? tab.runtimeId ?? 'local'
    try {
      return {
        studioId: studioReference(
          runtime,
          'browser',
          tab.remoteTargetId ?? (tab.kind === 'web' ? `desktop:${tab.id}` : `workspace:${tab.id}`),
        ),
      }
    } catch {
      return {}
    }
  }
  const previewLinks = useRef(true)
  // A window without a tab list needs a preview so the opener remains reachable.
  previewLinks.current = !!browserPageOnly || preferences.browserLinkOpening !== 'tab'
  const [homeEditor, setHomeEditor] = useApplicationState<{ tabId: string; url: string } | null>(
    null,
  )
  const [homeError, setHomeError] = useApplicationState('')
  const [homeRequest, setHomeRequest] = useApplicationState<{ tabId: string; url: string } | null>(
    null,
  )
  const [restored] = useApplicationState(() =>
    shared ? readSharedBrowserTabs(storageWindowId) : {},
  )
  const saved = savedTabs.get(scope) ?? restored.state
  const [library, setLibrary] = useApplicationState(() =>
    shared ? readSharedBrowserLibrary() : { bookmarks: [], visits: [], error: undefined },
  )
  const initialUrl =
    saved?.tabs.find((tab) => tab.id === saved.active)?.url ?? addresses.get(scope) ?? ''
  const [input, setInput] = useApplicationState(initialUrl)
  const [addressDrafts, setAddressDrafts] = useApplicationState<Record<string, string>>({})
  const [url, setUrl] = useApplicationState(initialUrl)
  const [history, setHistory] = useApplicationState<{
    url: string
    title: string
    themeColor?: string | null
    cdp: string | undefined
    back: boolean
    forward: boolean
    navigationHistory?: BrowserNavigationHistory
  }>({
    url: '',
    title: '',
    cdp: undefined as string | undefined,
    back: false,
    forward: false,
  })
  const pageNavigation = useRef({ input, history })
  pageNavigation.current = { input, history }
  const restoredAddressDraft = useRef<{ tabId: string; url: string } | null>(null)
  const addressAtFocus = useRef(input)
  const onAddressEditing = (value: boolean) => {
    editing.current = value
    if (value) addressAtFocus.current = pageNavigation.current.input
    else if (
      pageNavigation.current.input === addressAtFocus.current &&
      pageNavigation.current.history.url
    )
      updatePageAddress(activeTab, pageNavigation.current.history.url)
  }
  const updatePageAddress = (tabId: string, address: string) => {
    const draft = restoredAddressDraft.current
    if (draft?.tabId === tabId && draft.url !== address) restoredAddressDraft.current = null
    if (!editing.current && restoredAddressDraft.current?.tabId !== tabId)
      setInput(address === 'about:blank' ? '' : address)
  }
  const [ownTabs, setOwnTabs] = useApplicationState<BrowserTab[]>(
    () =>
      saved?.tabs ?? [
        {
          id: randomUUID(),
          url: addresses.get(scope) ?? '',
          title: '',
          kind: browser ? 'web' : 'remote',
          runtimeId: (browser ? store.localRuntimeId : activeRuntimeId) ?? undefined,
          profileId:
            browser &&
            profiles.some((profile) => profile.id === preferences.browserProfileByThread[scope])
              ? (preferences.browserProfileByThread[scope] ?? 'default')
              : 'default',
        },
      ],
  )
  // A workspace owner may hold the authoritative list so it stays current while this pane is hidden.
  const tabsControl = useRef(workspaceControl)
  tabsControl.current = workspaceControl
  const tabs = (workspaceControl?.onSetTabs && workspaceControl.tabs) || ownTabs
  const setTabs = useCallback<Dispatch<SetStateAction<BrowserTab[]>>>(
    (action) => {
      const control = tabsControl.current
      if (control?.onSetTabs && control.tabs) control.onSetTabs(action)
      else setOwnTabs(action)
    },
    [setOwnTabs],
  )
  const tabsHydrated = !!workspaceControl?.tabs
  // Owners keep a hidden pane mounted as a background service; only presentation is gated.
  const paneVisible = workspaceControl?.visible !== false
  useEffect(() => {
    if (!tabsHydrated) tabsControl.current?.onSetTabs?.(ownTabs)
  }, [tabsHydrated, ownTabs])
  const [activeTab, setActiveTab, activeTabRef] = useApplicationState(
    () => saved?.active ?? tabs[0].id,
  )
  const [clock, setClock] = useApplicationState(() => Date.now())
  const [openTabSections, setOpenTabSections] = useApplicationState<Record<string, boolean>>({
    snoozed: false,
    settled: false,
  })
  const [sectionsOpen, setSectionsOpen] = useState(false)
  const [snoozingTab, setSnoozingTab] = useState<BrowserTab | null>(null)
  const { bookmarks, visits } = library
  const [groupsOpen, setGroupsOpen] = useState(false)
  const [groupsInitialName, setGroupsInitialName] = useState<string | undefined>(undefined)
  const tabGroupsEnabled = preferences.browserTabGroupsEnabled !== false
  const nestedTabsEnabled = preferences.browserNestedTabsEnabled !== false
  const nestedTabsEnabledRef = useRef(nestedTabsEnabled)
  nestedTabsEnabledRef.current = nestedTabsEnabled
  const collapsedTabGroups = new Set(preferences.collapsedBrowserTabGroupNames ?? [])
  const collapsedTabIds = new Set(preferences.collapsedBrowserTabIds ?? [])
  const toggleTabGroupCollapsed = (name: string) => {
    const current = preferences.collapsedBrowserTabGroupNames ?? []
    updateAppPreferences({
      collapsedBrowserTabGroupNames: current.includes(name)
        ? current.filter((entry) => entry !== name)
        : [...current, name],
    })
  }
  const toggleTabChildrenCollapsed = (tabId: string) => {
    const current = preferences.collapsedBrowserTabIds ?? []
    updateAppPreferences({
      collapsedBrowserTabIds: current.includes(tabId)
        ? current.filter((entry) => entry !== tabId)
        : [...current, tabId],
    })
  }
  const expandTabParent = (tabId: string) => {
    const current = preferences.collapsedBrowserTabIds ?? []
    if (!current.includes(tabId)) return
    updateAppPreferences({
      collapsedBrowserTabIds: current.filter((entry) => entry !== tabId),
    })
  }
  const [paymentPage, setPaymentPage] = useState<{ key: string; url: string; revision: number }>()
  const [contactPage, setContactPage] = useState<{ key: string; url: string; revision: number }>()
  const [appsOpen, setAppsOpen] = useState(false)
  const [resourcesOpen, setResourcesOpen] = useState(false)
  const [libraryView, setLibraryView] = useState<'bookmarks' | 'history' | null>(null)
  const [closed, setClosed] = useApplicationState<BrowserTab[]>(() => saved?.closed ?? [])
  const [openedTabs, setOpenedTabs] = useApplicationState(() => new Set([activeTab]))
  const currentTabs = useRef(tabs)
  const closingPreviews = useRef(new Map<string, { retained: boolean }>())
  const [waitingForPreviewClose, setWaitingForPreviewClose] = useState<ReadonlySet<string>>(
    new Set(),
  )
  currentTabs.current = tabs
  const selectedTab = tabs.find((tab) => tab.id === activeTab) ?? tabs[0]
  const [webMcpTools, setWebMcpTools] = useApplicationState<
    Array<WebMcpTool & { requiresApproval: boolean; risk: string }>
  >([])
  useEffect(() => {
    if (!connected || !snapshot?.browserWebMcpSupported || !selectedTab?.id) {
      setWebMcpTools([])
      return
    }
    let live = true
    void request('/api/previews/webmcp/list', { tabId: selectedTab.id }, Schema.Unknown)
      .then((res) => {
        if (!live) return
        const list = (
          res as { tools?: Array<WebMcpTool & { requiresApproval: boolean; risk: string }> }
        )?.tools
        setWebMcpTools(Array.isArray(list) ? list : [])
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, snapshot?.browserWebMcpSupported, selectedTab?.id, request])
  const tabRuntimeId =
    selectedTab.kind === 'web'
      ? (store.localRuntimeId ?? (paneScope ? activeRuntimeId : undefined))
      : selectedTab.runtimeId
  useEffect(() => {
    if (!shared || !browser || !store.localRuntimeId) return
    setTabs((previous) => {
      let changed = false
      const next = previous.map((tab) => {
        if (tab.kind === 'web' && tab.runtimeId !== store.localRuntimeId) {
          changed = true
          return { ...tab, runtimeId: store.localRuntimeId ?? undefined }
        }
        if (tab.kind === 'remote' && isLocalRuntimeId(tab.runtimeId)) {
          changed = true
          return { ...tab, kind: 'web' as const, runtimeId: store.localRuntimeId ?? undefined }
        }
        return tab
      })
      return changed ? next : previous
    })
  }, [shared, browser, store.localRuntimeId, localOverview?.snapshot?.runtimeId, tabs])
  const regularTabs = tabs.filter((tab) => !tab.previewOf)
  const setTabThreadOpen = (id: string, open: boolean) =>
    setTabs((previous) =>
      previous.map((tab) => (tab.id === id ? { ...tab, threadPanelOpen: open } : tab)),
    )
  const [customization, setCustomization] = useApplicationState<BrowserWebsiteCustomization | null>(
    null,
  )
  const [customizationInsert, setCustomizationInsert] = useApplicationState<{
    tabId: string
    id: string
    text: string
  } | null>(null)
  const [previewPlacement, setPreviewPlacement] = useApplicationState<PreviewPlacement>('floating')
  const [previewBackground, setPreviewBackground] =
    useApplicationState<BrowserPreviewBackground | null>(null)
  const previewSlot = useRef<HTMLButtonElement>(null)
  const previewRequest = useRef(0)
  const [pendingPreview, setPendingPreview, pendingPreviewRef] = useApplicationState<
    string | undefined
  >(undefined)
  useEffect(() => {
    if (!selectedTab.previewOf) setPreviewBackground(null)
    return () => {
      previewRequest.current++
    }
  }, [selectedTab.previewOf])
  const bookmarkSync = useBookmarkSync(
    shared,
    selectedTab,
    setLibrary,
    () => currentTabs.current,
    setTabs,
  )
  const pins = useBrowserPinSync<BrowserTab>({
    enabled: shared,
    owner: activeRuntimeId ?? undefined,
    runtimeId: snapshot?.browserPinnedTabsSyncSupported ? snapshot.runtimeId : undefined,
    connected,
    tabs,
    target: selectedTab,
    describe: (tab) => {
      if (tab.kind === 'web')
        return (
          'This computer · ' +
          (profiles.find((profile) => profile.id === tab.profileId)?.name ?? tab.profileId)
        )
      const owner = runtimes.find((entry) => entry.profile.id === tab.runtimeId)
      return (owner ? runtimeComputerName(owner) : 'Unavailable computer') + ' · ' + tab.profileId
    },
    create: (source, url) => ({
      kind: source.kind,
      runtimeId: source.runtimeId,
      profileId: source.profileId,
      id: randomUUID(),
      url,
      homeUrl: url,
      pinned: true,
      title: new URL(url).hostname,
      visitedAt: Date.now(),
    }),
    update: setTabs,
    check: (vault, schema) => request('/api/browser/transfer/check', { vault }, schema),
    exchange: (body, schema) => request('/api/browser/transfer', body, schema),
    autoSync: {
      supported:
        !storageWindowId &&
        (snapshot?.sharedPinnedTabsSupported === true ||
          runtimes.some((entry) => entry.snapshot?.sharedPinnedTabsSupported === true)),
      enabled: preferences.autoSyncPinnedTabs ?? true,
      localKind: 'web',
      shared: preferences.sharedPinnedTabs ?? { entries: [] },
      profileNameOf: (id) =>
        id === 'default' ? undefined : profiles.find((profile) => profile.id === id)?.name,
      create: (url, profileName) => {
        const matchedProfile = profileName
          ? profiles.find(
              (profile) =>
                !isPrivateBrowserProfile(profile.id) &&
                profile.name.trim().toLowerCase() === profileName.trim().toLowerCase(),
            )?.id
          : undefined
        const resolvedProfileId =
          matchedProfile ?? browserLinkProfile(url, routingProfiles.current, 'default') ?? 'default'
        return {
          kind: 'web',
          profileId: resolvedProfileId,
          id: randomUUID(),
          url,
          homeUrl: url,
          pinned: true,
          title: new URL(url).hostname,
          visitedAt: Date.now(),
        }
      },
      publish: (sharedPinnedTabs) => updateAppPreferences({ sharedPinnedTabs }),
      setEnabled: (autoSyncPinnedTabs) => updateAppPreferences({ autoSyncPinnedTabs }),
    },
  })
  const selectedRuntime = selectedTab.runtimeId
    ? runtimes.find((entry) => entry.profile.id === selectedTab.runtimeId)
    : undefined
  const remoteConnected = shared ? !!selectedRuntime?.connected : connected
  const remoteProfiles = useRemoteBrowserProfiles(
    shared ? selectedRuntime?.profile : undefined,
    initialMode !== 'devices' && (!shared || (!!selectedRuntime && selectedTab.kind === 'remote')),
  )
  const tabRequest: typeof request = (path, input, schema, method) =>
    shared && selectedTab.kind === 'remote'
      ? selectedRuntime?.connected
        ? store.readRuntime(selectedRuntime.profile, path, input, schema, method)
        : Promise.reject(new Error('This tab’s computer is offline or no longer paired.'))
      : request(path, input, schema, method)
  const profileId = selectedTab.profileId ?? 'default'
  const nativeKey = (id: string) => {
    const tab = currentTabs.current.find((tab) => tab.id === id)
    return (
      tab?.detached ?? tab?.nativeKey ?? nativeTabKeys.get(`${scope}:${id}`) ?? `${scope}:${id}`
    )
  }
  const routingProfiles = useRef(profiles)
  routingProfiles.current = profiles
  const awakeCommands = useRef(new Map<string, string>())
  const [tabStates, setTabStates] = useState<BrowserTabState[]>([])
  useEffect(() => {
    if (!shared || !browser) return
    for (const tab of tabs) {
      if (tab.detached || tab.kind !== 'web' || !/^https?:\/\//i.test(tab.url)) continue
      const key = nativeKey(tab.id)
      const sleeping = browserTabCategory(tab) !== 'active'
      if (!sleeping && !browserTabKeepsAwake(tab) && !awakeCommands.current.has(key)) continue
      const command = sleeping
        ? { action: 'sleep' as const, key }
        : {
            action: 'keep-awake' as const,
            key,
            enabled: tab.keepAwake,
            url: tab.url,
            profileId: tab.profileId,
          }
      const signature = JSON.stringify(command)
      if (awakeCommands.current.get(key) === signature) continue
      awakeCommands.current.set(key, signature)
      void browser(command).catch((cause) => {
        awakeCommands.current.delete(key)
        setError(`Could not update tab sleep: ${String(cause)}`)
      })
    }
  }, [browser, shared, tabs])
  const browserKey = nativeKey(activeTab)
  const [findOpen, setFindOpen] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [findRequest, setFindRequest] = useState(0)
  const [nativeLoadError, setNativeLoadError] = useState<BrowserLoadError | null>(null)
  const [clientCertRequests, setClientCertRequests] = useState<BrowserClientCertificateRequest[]>(
    [],
  )
  const [protocolHandlerRequests, setProtocolHandlerRequests] = useState<
    BrowserProtocolHandlerRequest[]
  >([])
  const [credentialSavePrompts, setCredentialSavePrompts] = useState<BrowserCredentialSavePrompt[]>(
    [],
  )
  const [translation, setTranslation] = useState<BrowserTranslationState | undefined>(undefined)
  const [translateOpen, setTranslateOpen] = useState(false)
  const [translateLanguage, setTranslateLanguage] = useState('en')
  const [translateBusy, setTranslateBusy] = useState(false)
  const [translateError, setTranslateError] = useState('')
  const [pdfAnnotator, setPdfAnnotator] = useState<
    { filename: string; dataBase64: string; openPdf: OpenPdf } | undefined
  >(undefined)
  const [tracking, setTracking] = useState<{ key: string; count: number }>()
  const trackedErrors = tracking?.key === browserKey ? tracking.count : undefined
  const [pageRevision, setPageRevision] = useState(0)
  const [zoomFactor, setZoomFactor] = useState(1)
  useEffect(
    () =>
      paneVisible
        ? onBrowserContextAction?.((action) => {
            if (action.action === 'close-find' && action.key === browserKey) setFindOpen(false)
            if (action.action === 'find' && action.key === browserKey) {
              setFindOpen(true)
              setFindRequest((value) => value + 1)
            }
            if (action.action === 'translate' && action.key === browserKey) {
              setTranslateOpen(true)
              setTranslateError('')
            }
            if (action.action === 'save-page' && action.key === browserKey && browser) {
              void act(() => browser({ action: 'save-page', key: browserKey }))
            }
            if (action.action === 'view-source' && action.key === browserKey && browser) {
              void act(() => browser({ action: 'view-source', key: browserKey }))
            }
          })
        : undefined,
    [onBrowserContextAction, browserKey, paneVisible],
  )
  useEffect(() => {
    if (!onBrowserWebMcpTools || !connected || !snapshot?.browserWebMcpSupported) return
    return onBrowserWebMcpTools((event) => {
      const matchedTab = currentTabs.current.find((tab) => nativeKey(tab.id) === event.key)
      const tabId = matchedTab?.id
      if (!tabId) return
      void request('/api/previews/webmcp/register', { tabId, tools: event.tools }, Schema.Unknown)
        .then((res) => {
          if (selectedTab?.id !== tabId) return
          const list = (
            res as { tools?: Array<WebMcpTool & { requiresApproval: boolean; risk: string }> }
          )?.tools
          setWebMcpTools(Array.isArray(list) ? list : event.tools)
        })
        .catch(() => {})
    })
  }, [onBrowserWebMcpTools, connected, snapshot?.browserWebMcpSupported, selectedTab?.id, request])
  useEffect(() => {
    if (!browser || !shared) return
    const sources = tabs.flatMap((tab) => {
      const owner = runtimes.find((entry) => entry.profile.id === tab.runtimeId)
      return !tab.detached &&
        tab.kind === 'remote' &&
        owner?.connected &&
        owner.profile.connection &&
        /^https?:\/\//i.test(tab.url)
        ? [
            {
              key: nativeKey(tab.id),
              tabId: tab.id,
              profileId: tab.profileId,
              // Picker metadata must fit the native command without changing the page.
              title: tab.title.slice(0, 200),
              url: tab.url.slice(0, 8192),
              connection: owner.profile.connection,
            },
          ]
        : []
    })
    void browser({ action: 'remote-media-sources', key: 'studio-media', sources }).catch((cause) =>
      setError(`Remote sharing sources could not be updated: ${String(cause)}`),
    )
  }, [browser, shared, tabs, runtimes])
  const openedWorkspaceTab = useRef('')
  useEffect(() => {
    const request = workspaceControl?.newTabRequest
    if (!request || openedWorkspaceTab.current === request) return
    openedWorkspaceTab.current = request
    if (!newTab()) workspaceControl?.onSelect(activeTab)
  }, [workspaceControl?.newTabRequest])
  const openedLink = useRef('')
  const controlsId = useId()
  const previewSource = tabs.find((tab) => tab.id === previewBackground?.tabId)
  const openerInput =
    previewBackground && previewBackground.input !== previewBackground.url
      ? previewBackground.input
      : previewSource?.url
  const splitSlot = useRef<HTMLDivElement>(null)
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const [split, setSplit] = useState<{ left: string; right: string } | undefined>(() =>
    readPersistedSplitPair(scope),
  )
  const [splitRatio, setSplitRatio] = useState<number>(() => readPersistedSplitRatio(scope))
  const [tabSearch, setTabSearch] = useState('')
  const [tabMemoryByKey, setTabMemoryByKey] = useState<ReadonlyMap<string, number>>(() => new Map())
  const appliedAutoMuteRef = useRef('')
  useEffect(() => {
    ensureBrowserStylesheet()
  }, [])
  useEffect(() => {
    setSplit(readPersistedSplitPair(scope))
    setSplitRatio(readPersistedSplitRatio(scope))
  }, [scope])
  useEffect(() => {
    savePersistedSplitPair(scope, split)
  }, [scope, split])
  useEffect(() => {
    savePersistedSplitRatio(scope, splitRatio)
  }, [scope, splitRatio])
  useEffect(() => {
    if (!paneVisible || !browser || !shared) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const result = await browser({
          action: 'browser-resources',
          key: 'studio-browser-resources',
        })
        if (disposed || !result?.resources) return
        setTabMemoryByKey((previous) => {
          const next = new Map<string, number>()
          for (const row of result.resources ?? []) {
            if (row.workingSetKiB > 0) next.set(row.key, row.workingSetKiB)
          }
          if (
            next.size === previous.size &&
            [...next.entries()].every(([key, value]) => previous.get(key) === value)
          ) {
            return previous
          }
          return next
        })
      } catch {
        // Older desktop hosts without browser-resources simply skip memory badges.
      } finally {
        if (!disposed) timer = setTimeout(poll, 15_000)
      }
    }
    void poll()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
    }
  }, [paneVisible, browser, shared])
  const remote = useRef<RemoteBrowserControls>(null)
  const adoptedRemoteTabs = useRef(new Set<string>())
  const [remoteOnline, setRemoteOnline] = useApplicationState(false)
  const [endedTab, setEndedTab] = useState<string>()
  const [streamDetails, setStreamDetails] = useApplicationState('')
  const remotePages = useRemotePages()
  const [nativeLoad, setNativeLoad] = useState<{
    key: string
    loading: boolean
    loadProgress?: number
  }>()
  const nativeLoading = useRef(false)
  const recordNativeLoad = useCallback(
    (
      key: string,
      { loading = false, loadProgress }: { loading?: boolean; loadProgress?: number },
    ) => {
      nativeLoading.current = loading
      setNativeLoad({ key, loading, loadProgress })
    },
    [],
  )
  useEffect(() => {
    savedTabs.set(scope, { tabs, active: activeTab, closed })
  }, [scope, tabs, activeTab, closed])
  const workspaceControlRef = useRef(workspaceControl)
  workspaceControlRef.current = workspaceControl
  const pendingWorkspaceFocus = useRef(false)
  const reportedActivity = useRef('')
  useEffect(() => {
    const report = workspaceControlRef.current?.onActivityChange
    if (!report) return
    const activity = Object.fromEntries(
      tabs.flatMap((tab) => {
        const state =
          tab.kind === 'web'
            ? tabStates.find((state) => state.key === nativeKey(tab.id))
            : undefined
        return state ? [[tab.id, state]] : []
      }),
    )
    // Native status polls return fresh objects even when nothing changed. Do not
    // rerender the entire unified workspace for an unchanged activity snapshot.
    const encoded = JSON.stringify(activity)
    if (encoded === reportedActivity.current) return
    reportedActivity.current = encoded
    report(activity)
  }, [tabs, tabStates])
  useEffect(() => {
    workspaceControlRef.current?.onTabsChange(
      tabs.filter((tab) => !tab.previewOf),
      activeTab,
    )
  }, [tabs, activeTab])
  useEffect(() => {
    const tab = tabs.find((tab) => tab.id === workspaceControl?.focusTabId)
    if (tab) selectTab(tab, false)
  }, [workspaceControl?.focusTabId])
  const selectTab = (tab: BrowserTab, notify = true) => {
    if (tab.detached && browser) {
      void browser({ action: 'focus-detached-browser', key: tab.detached }).catch((cause) =>
        setError(`Could not focus the detached tab: ${String(cause)}`),
      )
      return
    }
    const cleanup = closingPreviews.current.get(tab.id)
    if (cleanup) cleanup.retained = true
    // A hidden pane may follow native/agent focus, but never pulls the owner to the browser.
    if (notify && paneVisible) workspaceControl?.onSelect(tab.id)
    previewRequest.current++
    setPendingPreview(undefined)
    if (tab.id === activeTab) {
      // A page settled or snoozed elsewhere while selected wakes when it is chosen again.
      if (browserTabCategory(tab) !== 'active')
        setTabs((previous) =>
          previous.map((item) => (item.id === tab.id ? wakeBrowserTab(item) : item)),
        )
      return
    }
    setAddressDrafts((previous) => {
      const next = { ...previous }
      if (currentTabs.current.some((item) => item.id === activeTab) && input !== selectedTab.url)
        next[activeTab] = input
      else delete next[activeTab]
      delete next[tab.id]
      return next
    })
    const savedDraft = addressDrafts[tab.id]
    restoredAddressDraft.current = savedDraft !== undefined ? { tabId: tab.id, url: tab.url } : null
    const now = Date.now()
    setTabs((previous) =>
      previous.map((item) =>
        item.id === tab.id
          ? wakeBrowserTab(cleanup ? { ...item, previewOf: undefined } : item, now)
          : item.id === activeTab
            ? { ...item, lastActiveAt: now }
            : item,
      ),
    )
    setActiveTab(tab.id)
    setOpenedTabs((previous) => new Set([...previous, tab.id]))
    setRemoteOnline(false)
    setStreamDetails('')
    setUrl(tab.url)
    if (selectedTab.previewOf && previewBackground?.tabId === tab.id) {
      restoredAddressDraft.current =
        openerInput !== tab.url ? { tabId: tab.id, url: tab.url } : null
    }
    setInput(
      selectedTab.previewOf && previewBackground?.tabId === tab.id
        ? (openerInput ?? tab.url)
        : (savedDraft ?? tab.url),
    )
    setHistory({ url: '', title: '', cdp: undefined, back: false, forward: false })
  }
  const [windowNotice, setWindowNotice] = useApplicationState('')
  const pendingWindows = browserPageOnly ? tabs.filter((tab) => tab.pendingWindow) : []
  const pendingWindowId = pendingWindows[0]?.id
  const [windowMoving, setWindowMoving] = useApplicationState(false)
  const [windowMoveError, setWindowMoveError] = useApplicationState('')
  useEffect(() => {
    setWindowMoveError('')
    if (pendingWindowId) loadBrowserWindows()
  }, [pendingWindowId])
  const openCreatedWindow = async (tab: BrowserTab, destination: 'main' | 'new' | number) => {
    if (!browser) return
    setWindowMoving(true)
    setWindowMoveError('')
    const moving = { ...tab, pendingWindow: undefined, previewOf: undefined }
    try {
      await browser({
        action: 'move-tab',
        key: tab.nativeKey ?? nativeKey(tab.id),
        tab: moving,
        ...(destination === 'main'
          ? { targetMain: true }
          : destination === 'new'
            ? { pageOnly: true }
            : { targetWindowId: destination }),
      })
      if (!mount.current) return
      if (activeTabRef.current === tab.id) {
        const opener = currentTabs.current.find(
          (item) => item.id === (tab.previewOf ?? previewBackground?.tabId),
        )
        if (opener) selectTab(opener)
      }
      nativeTabKeys.delete(`${scope}:${tab.id}`)
      currentTabs.current = currentTabs.current.filter((item) => item.id !== tab.id)
      setTabs((previous) => previous.filter((item) => item.id !== tab.id))
      setWindowNotice('Link opened in another window. This page stays open.')
    } catch (cause) {
      if (!mount.current) return
      setWindowMoveError(`Could not open another window: ${String(cause)}`)
    } finally {
      if (mount.current) setWindowMoving(false)
    }
  }
  const cancelCreatedWindow = () => {
    if (windowMoving || !pendingWindows[0]) return
    const id = pendingWindows[0].id
    setTabs((previous) =>
      previous.map((tab) => (tab.id === id ? { ...tab, pendingWindow: undefined } : tab)),
    )
    setWindowMoveError('')
  }
  const showLinkPreview = async (tab: BrowserTab, source = selectedTab) => {
    if (!previewLinks.current) {
      selectTab(tab)
      return
    }
    const attempt = ++previewRequest.current
    setPendingPreview(tab.id)
    // Nested previews retain the original page, rather than replacing it with the last overlay.
    if (!source.previewOf || !previewBackground) {
      let image: string | undefined
      // Local previews keep the native opener alive. Only remote sessions need an image fallback.
      if (source.kind === 'remote') {
        let timeout: ReturnType<typeof setTimeout> | undefined
        try {
          image = await Promise.race([
            remote.current?.capture() ?? Promise.resolve(undefined),
            new Promise<undefined>((resolve) => {
              timeout = setTimeout(() => resolve(undefined), 500)
            }),
          ])
          if (image) {
            const decoded = new Image()
            decoded.src = image
            await decoded.decode()
          }
        } catch {
          // A loading or unavailable page must not block opening its link.
          image = undefined
        } finally {
          clearTimeout(timeout)
        }
      }
      if (attempt !== previewRequest.current) return
      setPreviewBackground({
        tabId: source.id,
        url: source.url,
        title: source.title,
        image,
        input: source.id === activeTabRef.current ? pageNavigation.current.input : source.url,
        back: source.id === activeTabRef.current && pageNavigation.current.history.back,
        forward: source.id === activeTabRef.current && pageNavigation.current.history.forward,
      })
    }
    if (attempt !== previewRequest.current) return
    setPreviewPlacement('floating')
    selectTab(tab)
  }
  const atTabLimit = () => shared && currentTabs.current.length >= 100
  const newTab = (
    target = '',
    kind: BrowserTab['kind'] = browser ? 'web' : 'remote',
    profileId = 'default',
    runtimeId = (kind === 'web' ? store.localRuntimeId : activeRuntimeId) ?? undefined,
    title = '',
    favicon?: string,
    remoteTargetId?: string,
    hierarchy?: {
      parentTabId?: string
      groupName?: string
      groupColor?: BrowserTabGroupColor
    },
  ) => {
    if (atTabLimit()) {
      setError(browserTabLimitError)
      return
    }
    if (isPrivateBrowserProfile(profileId)) profileId = `private-${randomUUID()}`
    const effectiveKind: BrowserTab['kind'] =
      !remoteTargetId && browser && kind === 'remote' && isLocalRuntimeId(runtimeId) ? 'web' : kind
    const parent =
      hierarchy?.parentTabId && nestedTabsEnabledRef.current
        ? currentTabs.current.find((item) => item.id === hierarchy.parentTabId)
        : undefined
    const validParent =
      parent &&
      isNestableBrowserTab(parent) &&
      isPrivateBrowserProfile(parent.profileId) === isPrivateBrowserProfile(profileId)
        ? parent
        : undefined
    const inheritedGroupName =
      hierarchy?.groupName ??
      (validParent && isGroupableBrowserTabItem(validParent) && !isPrivateBrowserProfile(profileId)
        ? validParent.groupName
        : undefined)
    const inheritedGroupColor = inheritedGroupName
      ? (hierarchy?.groupColor ?? validParent?.groupColor ?? 'blue')
      : undefined
    const tab: BrowserTab = {
      id: randomUUID(),
      url: target,
      title,
      favicon,
      kind: effectiveKind,
      profileId,
      runtimeId: effectiveKind === 'web' ? (store.localRuntimeId ?? undefined) : runtimeId,
      ...(remoteTargetId ? { remoteTargetId } : {}),
      ...(validParent ? { parentTabId: validParent.id } : {}),
      ...(inheritedGroupName
        ? { groupName: inheritedGroupName, groupColor: inheritedGroupColor }
        : {}),
      visitedAt: target || remoteTargetId ? Date.now() : 0,
      lastActiveAt: Date.now(),
    }
    if (validParent) expandTabParent(validParent.id)
    currentTabs.current = [...currentTabs.current, tab]
    setTabs((previous) => [...previous, tab])
    selectTab(tab)
    setOptionsOpen(false)
    return tab
  }
  const editing = useRef(false)
  const addressField = useRef<HTMLInputElement>(null)
  const openerAddressField = useRef<HTMLInputElement>(null)
  const siteInfoTrigger = useRef<HTMLButtonElement>(null)
  const openSiteInfoAfterOptions = useRef(false)
  const starterAddressField = useRef<HTMLInputElement>(null)
  const newTabMenuSource = useRef('')
  useEffect(() => {
    if (!paneVisible || url || initialMode === 'devices') return
    // Wait for the previous native page and menu to release focus.
    const frame = requestAnimationFrame(() =>
      starterAddressField.current?.focus({ preventScroll: true }),
    )
    return () => cancelAnimationFrame(frame)
  }, [activeTab, paneVisible, url, initialMode, remoteConnected])
  const mode =
    initialMode === 'devices'
      ? 'devices'
      : (tabs.find((tab) => tab.id === activeTab)?.kind ?? 'web')
  useEffect(() => setFindOpen(false), [browserKey, mode])
  const tabProfiles = mode === 'remote' ? (remoteProfiles.profiles ?? []) : profiles
  useEffect(() => setCustomization(null), [activeTab, profileId])
  const websiteProfile = tabProfiles.find((profile) => profile.id === profileId)
  const websiteOrigin = (() => {
    try {
      const target = new URL(history.url || url)
      return /^https?:$/.test(target.protocol) ? target.origin : undefined
    } catch {
      return undefined
    }
  })()
  useEffect(() => setCustomization(null), [websiteOrigin])
  useEffect(() => {
    if (!browser || mode !== 'web' || !websiteOrigin) return
    const key = `${browserKey}:${websiteOrigin}`
    if ((preferences.browserMutedOrigins ?? []).includes(websiteOrigin)) {
      if (appliedAutoMuteRef.current === key) return
      appliedAutoMuteRef.current = key
      void browser({ action: 'set-audio-muted', key: browserKey, muted: true }).catch(() => {})
    } else if (appliedAutoMuteRef.current === key) {
      appliedAutoMuteRef.current = ''
    }
  }, [browser, browserKey, mode, preferences.browserMutedOrigins, websiteOrigin])
  const customizeWebsite = () => {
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
  const customizeWithAgent = (website: BrowserWebsiteCustomization) => {
    setCustomization(null)
    setCustomizationInsert({
      tabId: activeTab,
      id: randomUUID(),
      text: websiteCustomizationPrompt(profileId, website, history.url || url),
    })
    setTabThreadOpen(activeTab, true)
  }
  const saveWebsiteCustomization = async (website: BrowserWebsiteCustomization | null) => {
    if (!customization || !websiteProfile) throw new Error('This browser profile is unavailable.')
    const websites = [
      ...(websiteProfile.websites ?? []).filter((site) => site.origin !== customization.origin),
      ...(website ? [website] : []),
    ]
    const next = tabProfiles.map((profile) =>
      profile.id === profileId ? { ...profile, websites } : profile,
    )
    if (mode === 'web') {
      updateAppPreferences({ browserProfiles: next })
      if (browser) await browser({ action: 'reload', key: browserKey })
    } else {
      await remoteProfiles.save(next)
      setTurnReload((previous) => previous + 1)
    }
  }
  useEffect(() => {
    if (!openLink || openedLink.current === openLink.id) return
    openedLink.current = openLink.id
    if (openLink.browserTargetId) {
      const targetId = openLink.browserTargetId
      const targetRuntimeId = openLink.runtimeId ?? activeRuntimeId ?? undefined
      const bareId = targetId.replace(/^(?:desktop|workspace):/i, '')
      const isLocalTarget = !!browser && isLocalRuntimeId(targetRuntimeId)
      const existing = currentTabs.current.find((item) => {
        if (item.remoteTargetId === targetId && item.runtimeId === targetRuntimeId) return true
        if (isLocalTarget && (item.id === bareId || item.id === targetId)) return true
        if (
          !isLocalTarget &&
          item.kind === 'remote' &&
          item.runtimeId === targetRuntimeId &&
          item.id === bareId
        )
          return true
        return false
      })
      if (existing) {
        selectTab(existing)
        openLink.onResult?.({ tabId: existing.id })
        onLinkOpened?.()
        return
      }
      if (isLocalTarget && targetId.startsWith('desktop:')) {
        const message = 'This desktop browser tab is no longer open.'
        if (openLink.onResult) openLink.onResult({ error: message })
        else setError(message)
        onLinkOpened?.()
        return
      }
      const owner = runtimesRef.current.find((entry) => entry.profile.id === targetRuntimeId)
      if (owner?.connected && !owner.snapshot?.studioBrowserStreamSupported) {
        const message = `Update Dovo on ${owner.profile.name} to stream this browser tab remotely.`
        if (openLink.onResult) openLink.onResult({ error: message })
        else setError(message)
        onLinkOpened?.()
        return
      }
      if (atTabLimit()) {
        if (openLink.onResult) openLink.onResult({ error: browserTabLimitError })
        else setError(browserTabLimitError)
        onLinkOpened?.()
        return
      }
      const tab = newTab(
        '',
        'remote',
        openLink.profileId ?? 'default',
        targetRuntimeId,
        openLink.title ?? '',
        undefined,
        targetId,
      )
      if (tab) openLink.onResult?.({ tabId: tab.id })
      onLinkOpened?.()
      return
    }
    if (atTabLimit()) {
      if (openLink.onResult) openLink.onResult({ error: browserTabLimitError })
      else setError(browserTabLimitError)
      onLinkOpened?.()
      return
    }
    const localTab =
      !!browser && (!openLink.runtimeId ? !openLink.remote : isLocalRuntimeId(openLink.runtimeId))
    const tab = newTab(
      isBrowserLocalFileUrl(openLink.url) ? openLink.url : previewUrl(openLink.url),
      localTab ? 'web' : 'remote',
      openLink.profileId ??
        (localTab ? browserLinkProfile(openLink.url, profiles) : undefined) ??
        'default',
      openLink.runtimeId ?? activeRuntimeId ?? undefined,
    )
    if (tab) openLink.onResult?.({ tabId: tab.id })
    onLinkOpened?.()
  }, [openLink?.id, browser, onLinkOpened, tabs.length])
  const [preset, setPreset] = useApplicationState('fill'),
    [landscape, setLandscape] = useApplicationState(false),
    [safeArea, setSafeArea] = useApplicationState(true)
  const [error, setError] = useApplicationState(restored.error ?? library.error ?? ''),
    [reload, setReload] = useApplicationState(0)
  const loadTarget = JSON.stringify([browserKey, profileId, url])
  const [lostNativeKeys, setLostNativeKeys] = useState<ReadonlySet<string>>(() => new Set())
  const nativePageLost = mode === 'web' && lostNativeKeys.has(browserKey)
  const canSplit = (tab: BrowserTab) =>
    tab.kind === 'web' &&
    !tab.detached &&
    !tab.previewOf &&
    !tab.pendingWindow &&
    tab.profileId === profileId &&
    /^https?:\/\//i.test(tab.url) &&
    !lostNativeKeys.has(nativeKey(tab.id))
  const splitCandidates =
    shared &&
    browser &&
    mode === 'web' &&
    !isPrivateBrowserProfile(profileId) &&
    canSplit(selectedTab)
      ? regularTabs.filter((tab) => tab.id !== selectedTab.id && canSplit(tab))
      : []
  const splitLeft =
    split?.right === selectedTab.id
      ? splitCandidates.find((tab) => tab.id === split.left && browserTabCategory(tab) === 'active')
      : undefined
  const splitPage = splitLeft && tabStates.find((state) => state.key === nativeKey(splitLeft.id))
  const splitAddress = splitPage?.url || splitLeft?.url
  useEffect(() => {
    if (
      !splitLeft ||
      !splitPage ||
      !/^https?:\/\//i.test(splitPage.url) ||
      (splitLeft.url === splitPage.url && splitLeft.title === splitPage.title)
    )
      return
    const visitedAt = Date.now()
    setTabs((previous) =>
      previous.map((tab) =>
        tab.id === splitLeft.id &&
        tab.url === splitLeft.url &&
        tab.profileId === splitLeft.profileId
          ? {
              ...tab,
              url: splitPage.url,
              title: splitPage.title,
              ...(tab.url === splitPage.url ? {} : { visitedAt, favicon: undefined }),
            }
          : tab,
      ),
    )
  }, [splitLeft, splitPage, setTabs])
  const previewSourceKey = splitLeft
    ? nativeKey(splitLeft.id)
    : previewSource?.kind === 'web'
      ? nativeKey(previewSource.id)
      : undefined
  useEffect(() => {
    if (split && !splitLeft) setSplit(undefined)
  }, [split, splitLeft])
  const splitWith = (right: BrowserTab) => {
    setSplit({ left: selectedTab.id, right: right.id })
    selectTab(right)
  }
  const [loadError, setLoadError] = useState<{
    target: string
    message: string
    dismissed?: boolean
  }>()
  const failedLoad =
    loadError?.target === loadTarget
      ? loadError
      : nativePageLost
        ? { target: loadTarget, message: 'This page stopped unexpectedly. Reload to try again.' }
        : undefined
  const retryLoad = useCommittedCallback(() => {
    if (nativePageLost)
      setLostNativeKeys((previous) => new Set([...previous].filter((key) => key !== browserKey)))
    setLoadError(undefined)
    setReload((value) => value + 1)
  })
  const adoptRecoveredPage = useCommittedCallback((pageUrl: string, revision?: number) => {
    if (!failedLoad || pageUrl === url || revision === undefined || revision === pageRevision)
      return
    // Back, Forward, and history can recover the native page without a new address submission.
    setLoadError(undefined)
    setUrl(pageUrl === 'about:blank' ? '' : pageUrl)
  })
  const reportedError = useRef('')
  /** Hidden panes hand failures to their owner; the banner still shows them once visible. */
  const reportHidden = (message: string) => {
    reportedError.current = message
    if (message && !paneVisible) workspaceControlRef.current?.onError?.(message)
  }
  useEffect(() => {
    if (error === reportedError.current) return
    reportHidden(error)
  }, [error])
  useEffect(() => {
    if (!shared) return
    let persisted = false
    try {
      // Extension pages require their existing native view; never restore stale extension URLs.
      let source = selectedTab
      const seen = new Set<string>()
      while (source.previewOf && !seen.has(source.id)) {
        seen.add(source.id)
        const parent = tabs.find((tab) => tab.id === source.previewOf)
        if (!parent) break
        source = parent
      }
      saveSharedBrowserTabs(
        persistedBrowserTabs(tabs, restorableTab(selectedTab) ? activeTab : source.id, closed, {
          ...emptyBrowserTab,
          kind: browser ? 'web' : 'remote',
          runtimeId: activeRuntimeId ?? undefined,
        }),
        storageWindowId,
        browserStorage,
      )
      persisted = true
    } catch {
      setError('Could not save browser tabs. They will remain in this session.')
    }
    if (browser)
      void browser({
        action: 'sync-tabs',
        key: scope,
        tabs: workspaceTabs(tabs),
        activeId: activeTab,
        persisted,
      }).catch((cause) => setError(`Could not sync browser tabs: ${String(cause)}`))
  }, [shared, tabs, activeTab, closed, storageWindowId, browser, activeRuntimeId, scope])
  const workspaceTabs = (snapshot = currentTabs.current) =>
    snapshot
      .filter((tab) => !tab.detached)
      .map((tab) => ({
        key: nativeKey(tab.id),
        tab: { ...tab, title: tab.title.slice(0, 4096) },
      }))
  const changeLibrary = (update: (state: BrowserLibraryState) => BrowserLibraryState) =>
    void updateSharedBrowserLibrary(update).then(setLibrary, (cause) =>
      setError(`Could not save bookmarks and history. ${String(cause)}`),
    )
  useEffect(() => {
    if (!shared) return
    const changed = (event: StorageEvent) => {
      if (event.key !== SHARED_BROWSER_LIBRARY_KEY) return
      const latest = readSharedBrowserLibrary()
      if (latest.error) {
        setError(latest.error)
        return
      }
      setLibrary(latest)
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [shared])
  useEffect(() => {
    if (!shared || !browserStorage) return
    let cancelled = false
    void hydrateSharedBrowserStorage(storageWindowId, browserStorage)
      .then((hydrated) => {
        if (cancelled) return
        if (
          hydrated.tabs &&
          hydrated.tabs.tabs.length > 0 &&
          !restored.state &&
          currentTabs.current.length <= 1 &&
          !currentTabs.current[0]?.url
        ) {
          currentTabs.current = hydrated.tabs.tabs
          setTabs(hydrated.tabs.tabs)
          setActiveTab(hydrated.tabs.active)
          const hydratedActive = hydrated.tabs.tabs.find((tab) => tab.id === hydrated.tabs!.active)
          if (hydratedActive?.url) {
            setUrl(hydratedActive.url)
            setInput(hydratedActive.url)
          }
        }
        if (hydrated.bookmarks && hydrated.bookmarks.length > 0) {
          setLibrary((current) =>
            current.bookmarks.length > 0 ? current : { ...current, bookmarks: hydrated.bookmarks! },
          )
        }
      })
      .catch(() => {})
    const onUnload = () => flushSharedBrowserStorage(browserStorage)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      cancelled = true
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [shared, browserStorage, storageWindowId])
  useEffect(() => {
    if (shared && selectedTab.url && restorableTab(selectedTab)) {
      recordSharedBrowserStorageVisit(selectedTab.url, selectedTab.title, browserStorage)
      changeLibrary((state) => ({
        ...state,
        visits: rememberBrowserVisit(state.visits, {
          ...selectedTab,
          visitedAt: selectedTab.visitedAt || Date.now(),
        }),
      }))
    }
  }, [
    shared,
    browserStorage,
    selectedTab.id,
    selectedTab.url,
    selectedTab.title,
    selectedTab.kind,
    selectedTab.profileId,
    selectedTab.runtimeId,
    selectedTab.previewOf,
  ])
  const [turnReload, setTurnReload] = useApplicationState(0)
  const latestTurn = snapshot?.workspace.tasks.find((task) => task.id === taskId)?.turns?.at(-1)
  const seenTurn = useRef(latestTurn?.status === 'completed' ? latestTurn.id : '')
  useEffect(() => {
    if (!latestTurn || latestTurn.status !== 'completed' || seenTurn.current === latestTurn.id)
      return
    seenTurn.current = latestTurn.id
    if (
      !latestTurn.checkpoint ||
      (!latestTurn.checkpoint.files.length && !latestTurn.checkpoint.omitted.length)
    )
      return
    if (mode === 'remote') setTurnReload((value) => value + 1)
    if (mode === 'web' && url) {
      if (failedLoad) retryLoad()
      else if (browser)
        void browser({ action: 'reload', key: browserKey }).catch((cause) =>
          setError(String(cause)),
        )
      else setReload((value) => value + 1)
    }
  }, [
    latestTurn?.id,
    latestTurn?.status,
    latestTurn?.checkpoint,
    mode,
    url,
    browser,
    scope,
    browserKey,
    failedLoad,
    retryLoad,
  ])
  const [devices, setDevices] = useApplicationState<PreviewDevice[]>([]),
    [diagnostics, setDiagnostics] = useApplicationState<string[]>([])
  const [deviceHost, setDeviceHost] = useApplicationState('all')
  const filteredDevices = devices.filter(
    (device) =>
      deviceHost === 'all' ||
      (deviceHost === 'local' ? !device.hostId : device.hostId === deviceHost),
  )
  const [deviceHosts, setDeviceHosts] = useApplicationState<
    typeof deviceHostSettingsResultSchema.Type.hosts
  >([])
  const [hubEnabled, setHubEnabled] = useApplicationState<boolean | null>(null)
  const initializedDeviceHost = useRef(false)
  const [liveDevice, setLiveDevice] = useApplicationState<PreviewDevice | undefined>(undefined)
  const [deploymentDevice, setDeploymentDevice] = useApplicationState<PreviewDevice | undefined>(
    undefined,
  )
  const [controlsDevice, setControlsDevice] = useApplicationState<PreviewDevice | undefined>(
    undefined,
  )
  const [unlockTarget, setUnlockTarget] = useApplicationState<{
    profile?: RuntimeProfile
    computerName: string
  } | null>(null)
  const findDeviceHostRuntime = (device: PreviewDevice) => {
    if (!device.hostId) {
      return runtimes.find((entry) => entry.profile.id === activeRuntimeId)
    }
    const configured = deviceHosts.find((host) => host.id === device.hostId)
    if (!configured) return undefined
    return runtimes.find((entry) => entry.profile.connection.address === configured.runtimeAddress)
  }
  const isDeviceHostLocked = (device: PreviewDevice) => {
    const entry = findDeviceHostRuntime(device)
    const state = entry?.snapshot?.desktopLockSummary?.state
    if (state === 'locked') return true
    if (!device.hostId && snapshot?.desktopLockSummary?.state === 'locked') return true
    return false
  }
  const openDeviceHostUnlock = (device: PreviewDevice) => {
    const entry = findDeviceHostRuntime(device)
    setUnlockTarget({
      profile: entry?.profile,
      computerName:
        device.hostName ??
        runtimeComputerName({
          profile: entry?.profile,
          snapshot: entry?.snapshot ?? snapshot,
        }),
    })
  }
  const [expanded, setExpanded] = useApplicationState(false)
  const [busy, setBusy] = useApplicationState(false),
    [image, setImage] = useApplicationState('')
  const pending = useRef(false),
    mount = useRef(true),
    slot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    mount.current = true
    return () => {
      mount.current = false
    }
  }, [])
  const act = async (operation: () => Promise<unknown>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (e) {
      if (mount.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      pending.current = false
      if (mount.current) setBusy(false)
    }
  }
  const annotatePdf = (pdf: { url: string; filename: string; dataBase64: string }) => {
    const owner = browserTabOwner(selectedTab, shared, store)
    const source = {
      documentUrl: pdf.url,
      taskId: threadPreview ? taskId : selectedTab.thread?.id,
      request: owner.request,
      connection: owner.active
        ? connection
        : runtimes.find((entry) => entry.profile.id === owner.runtimeId)?.profile.connection,
    }
    setPdfAnnotator({ ...pdf, openPdf: (data) => openThreadPdf(source, data) })
  }
  const reloadNativePage = (key: string, { hard = false } = {}) =>
    act(async () => {
      const page = await browser?.({ action: hard ? 'hard-reload' : 'reload', key })
      if (page) recordNativeLoad(key, page)
    })
  const stopNativePage = async () => {
    const page = await browser?.({ action: 'stop', key: browserKey })
    if (!page || activeTabRef.current !== activeTab) return
    recordNativeLoad(browserKey, page)
    // Stopping before the new page arrives leaves the previous one open. Without this, entering
    // the stopped address again would reload that previous page.
    setUrl(page.url === 'about:blank' ? '' : page.url)
  }
  const openDevTools = useCommittedCallback(() => {
    if (browser) void act(() => browser({ action: 'devtools', key: browserKey }))
  })
  const handledDevTools = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!devToolsRequest || handledDevTools.current === devToolsRequest.id || !paneVisible || busy)
      return
    const localPage = !!browser && mode === 'web' && !!url && !selectedTab.detached
    // Wait for the native browser's status before addressing its WebContents.
    if (localPage && !history.url && !error) return
    handledDevTools.current = devToolsRequest.id
    devToolsRequest.onHandled()
    if (localPage && history.url) openDevTools()
    else if (!localPage) setError(uiText('Open a local browser page to use DevTools.'))
  }, [
    browser,
    busy,
    devToolsRequest,
    error,
    history.url,
    mode,
    openDevTools,
    paneVisible,
    selectedTab.detached,
    setError,
    uiText,
    url,
  ])
  const detachBrowser = useCommittedCallback(() => {
    if (!browser) return
    void act(async () => {
      const moving = workspaceTabs()
      await browser({
        action: 'detach-tabs',
        key: scope,
        tabs: moving,
        activeId: activeTabRef.current,
      })
      const ids = new Set(moving.map(({ tab }) => tab.id))
      for (const id of ids) nativeTabKeys.delete(`${scope}:${id}`)
      const remaining = currentTabs.current.filter((tab) => !ids.has(tab.id))
      const fallback = remaining.find((tab) => !tab.detached) ?? {
        id: randomUUID(),
        url: '',
        title: '',
        kind: 'web' as const,
        profileId: 'default',
        runtimeId: store.localRuntimeId ?? undefined,
      }
      const next = remaining.includes(fallback) ? remaining : [...remaining, fallback]
      // Commit and persist the source workspace before navigation unmounts it.
      // Otherwise its saved tab list still contains pages owned by the new window.
      flushSync(() => {
        currentTabs.current = next
        setTabs(next)
        selectTab(fallback)
      })
      if (!browserWindowId) navigateStudio({ viewId: 'tasks' })
    })
  })
  useEffect(() => {
    if (!shared || !browser || !openBrowserWindow || !paneVisible) return
    return registerCommand({
      id: 'browser.detach',
      title: 'Detach browser',
      run: detachBrowser,
    })
  }, [shared, browser, openBrowserWindow, registerCommand, detachBrowser, paneVisible])
  const showSiteInformation = useCommittedCallback(() => {
    if (mode === 'remote') remote.current?.certificate()
    else {
      if (siteInfoTrigger.current) siteInfoTrigger.current.click()
      else {
        openSiteInfoAfterOptions.current = true
        setOptionsOpen(true)
      }
    }
  })
  const siteInfoAvailable =
    !!websiteOrigin && (mode === 'web' || (mode === 'remote' && remoteOnline))
  useEffect(() => {
    if (!shared || !paneVisible || !siteInfoAvailable) return
    return registerCommand({
      id: 'browser.site-information',
      title: 'View website information',
      aliases: ['Site information', 'Website certificate', 'TLS certificate', 'Site permissions'],
      run: showSiteInformation,
    })
  }, [shared, paneVisible, siteInfoAvailable, registerCommand, showSiteInformation])
  const loadDevices = async () => {
    const hosts = await request(
      '/api/device-hosts',
      undefined,
      deviceHostSettingsResultSchema,
      'GET',
    )
    if (!mount.current) return
    setHubEnabled(hosts.enabled ?? false)
    setDeviceHosts(hosts.hosts)
    if (!initializedDeviceHost.current) {
      initializedDeviceHost.current = true
      setDeviceHost(hosts.defaultHostId ?? 'all')
    }
    if (!hosts.enabled) {
      setDevices([])
      setDiagnostics([])
      return
    }
    const result = await request('/api/previews/devices', { taskId }, previewDevicesSchema)
    if (mount.current) {
      setDevices(result.devices)
      setDiagnostics(result.diagnostics)
    }
  }
  useEffect(() => {
    if (initialMode === 'devices' && connected) void act(loadDevices)
  }, [initialMode, connected])
  const changeProfile = (next: string) => {
    if (nativePageLost) retryLoad()
    const target = history.url || selectedTab.url || url
    setUrl(target)
    if (target) setInput(target)
    addresses.set(scope, target)
    setHistory({
      url: '',
      title: '',
      cdp: undefined,
      back: false,
      forward: false,
    })
    setTabs((previous) =>
      previous.map((tab) =>
        tab.id === activeTab ? { ...tab, url: target, profileId: next } : tab,
      ),
    )
    if (mode === 'remote')
      void act(() =>
        tabRequest(
          '/api/previews/browser/close',
          { taskId, tabId: activeTab, profileId },
          responses.ok,
        ),
      )
  }
  const [fileDropActive, setFileDropActive] = useState(false)
  const fileDropDepth = useRef(0)
  const openLocalFileUrls = (urls: readonly string[]) => {
    if (urls.length === 0) return
    setError('')
    const [first, ...rest] = urls
    if (first && !url && mode === 'web') {
      navigate(first)
    } else if (first) {
      newTab(first, 'web', profileId)
    }
    for (const fileUrl of rest) {
      newTab(fileUrl, 'web', profileId)
    }
  }
  const pickLocalFiles = () => {
    if (!browser) return
    void act(async () => {
      const result = await browser({ action: 'open-local-file', key: browserKey })
      if (result?.localFiles?.length) openLocalFileUrls(result.localFiles)
    })
  }
  const hasDraggedFiles = (event: DragEvent<HTMLElement>) => {
    const types = Array.from(event.dataTransfer?.types ?? [])
    return types.includes('Files') || types.includes('text/uri-list')
  }
  const handleFileDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!browser || initialMode === 'devices' || !hasDraggedFiles(event)) return
    event.preventDefault()
    fileDropDepth.current += 1
    setFileDropActive(true)
  }
  const handleFileDragOver = (event: DragEvent<HTMLElement>) => {
    if (!browser || initialMode === 'devices' || !hasDraggedFiles(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  const handleFileDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!browser || initialMode === 'devices' || !hasDraggedFiles(event)) return
    fileDropDepth.current = Math.max(0, fileDropDepth.current - 1)
    if (fileDropDepth.current === 0) setFileDropActive(false)
  }
  const handleFileDrop = (event: DragEvent<HTMLElement>) => {
    if (!browser || initialMode === 'devices' || !hasDraggedFiles(event)) return
    event.preventDefault()
    fileDropDepth.current = 0
    setFileDropActive(false)
    const droppedFiles = Array.from(event.dataTransfer?.files ?? [])
    const getPath = (window as unknown as { dovoTerminalFilePath?: (file: File) => string })
      .dovoTerminalFilePath
    const { urls, unsupportedNames } = extractDroppedBrowserFileUrls(droppedFiles, getPath)
    if (urls.length === 0) {
      const uriList = event.dataTransfer?.getData('text/uri-list') ?? ''
      for (const line of uriList.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const fileUrl = localFilePathToBrowserUrl(trimmed)
        if (fileUrl && !urls.includes(fileUrl)) urls.push(fileUrl)
      }
    }
    if (urls.length > 0) {
      openLocalFileUrls(urls)
    } else if (unsupportedNames.length > 0 || droppedFiles.length > 0) {
      setError('Only HTML, PDF, and image local files can be opened in Browser.')
    }
  }
  const navigate = (address = input, skipExtensionKeyword = false) => {
    try {
      if (shared && mode === 'remote' && !remoteProfiles.profiles)
        throw new Error(
          remoteProfiles.error || 'Browser profiles are still loading on this computer.',
        )
      const bang = shared
        ? parseBrowserSearchBang(address, preferences.browserSearchBangs)
        : undefined
      const keyword =
        !skipExtensionKeyword && !bang
          ? /^!([^\s]{1,100})\s+(.{1,2048})$/.exec(address.trim())
          : null
      if (keyword && shared && mode === 'web' && browser && !isPrivateBrowserProfile(profileId)) {
        void browser({
          action: 'extension-keyword',
          key: browserKey,
          profileId,
          keyword: keyword[1],
          text: keyword[2],
        }).catch((cause) => {
          const message = cause instanceof Error ? cause.message : String(cause)
          if (
            message.includes('No enabled extension has this keyword.') ||
            message.includes('Choose an active regular tab first.')
          ) {
            navigate(address, true)
            return
          }
          setError(String(cause))
        })
        return
      }
      const intent = shared
        ? browserAddressIntent(
            address,
            (websiteProfile ?? tabProfiles.find((profile) => profile.id === 'default'))?.search,
            preferences.browserSearchBangs,
          )
        : externalAppHandoffUrl(address)
          ? {
              kind: 'handoff' as const,
              url: externalAppHandoffUrl(address)!.url,
              scheme: externalAppHandoffUrl(address)!.scheme,
            }
          : {
              kind: 'navigate' as const,
              url:
                browser && localFilePathToBrowserUrl(address)
                  ? localFilePathToBrowserUrl(address)!
                  : previewUrl(address, mode === 'remote' ? undefined : connection?.address),
            }
      if (intent.kind === 'handoff') {
        restoredAddressDraft.current = null
        editing.current = false
        addressField.current?.blur()
        starterAddressField.current?.blur()
        setInput(url)
        setError('')
        if (browser) {
          void act(() =>
            browser({
              action: 'open-external-app',
              key: browserKey,
              url: intent.url,
            }),
          )
        } else {
          window.open(intent.url, '_blank', 'noopener,noreferrer')
        }
        return
      }
      const target = intent.url
      restoredAddressDraft.current = null
      editing.current = false
      addressField.current?.blur()
      starterAddressField.current?.blur()
      if (mode === 'remote') remote.current?.input({ type: 'navigate', url: target })
      else if (nativePageLost) retryLoad()
      else if (target === url) {
        if (failedLoad) retryLoad()
        else if (browser) void reloadNativePage(browserKey)
        else setReload((n) => n + 1)
      }
      setTabs((previous) =>
        previous.map((tab) =>
          tab.id === activeTab
            ? {
                ...tab,
                url: target,
                ...(tab.pinned && !tab.homeUrl ? { homeUrl: tab.url || target } : {}),
                title: '',
                ...(shared && tab.url !== target
                  ? {
                      visitedAt: Math.max(
                        Date.now(),
                        ...tabs.map((item) => (item.visitedAt ?? 0) + 1),
                      ),
                    }
                  : {}),
              }
            : tab,
        ),
      )
      setUrl(target)
      setInput(target)
      addresses.set(scope, target)
      setError('')
    } catch (e) {
      setError(String(e))
    }
  }
  useEffect(() => {
    if (
      !browser ||
      (!shared && ((!url && !nativeTabKeys.has(`${scope}:${activeTab}`)) || mode !== 'web'))
    )
      return
    let alive = true
    const poll = Effect.tryPromise({
      try: () =>
        browser({
          action: 'status',
          key: browserKey,
          ...(shared ? { tabCount: currentTabs.current.length } : {}),
        }),
      catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
    }).pipe(
      Effect.tap((state) =>
        Effect.sync(() => {
          if (!alive) return
          recordNativeLoad(browserKey, state ?? {})
          if (!state) return
          if (state.zoomFactor !== undefined) setZoomFactor(state.zoomFactor)
          setPageRevision(state.documentRevision ?? 0)
          setNativeLoadError(state.loadError ?? null)
          setClientCertRequests(state.clientCertRequests ?? [])
          setProtocolHandlerRequests(state.protocolHandlerRequests ?? [])
          setCredentialSavePrompts(state.credentialSavePrompts ?? [])
          setTranslation(state.translation)
          const count = state.trackedErrors
          setTracking((previous) =>
            count === undefined
              ? undefined
              : previous?.key === browserKey && previous.count === count
                ? previous
                : { key: browserKey, count },
          )
          if (shared) {
            if (state.tabStates) setTabStates(state.tabStates)
            if (state.faviconUpdates?.length) {
              setTabs((previous) =>
                previous.map((tab) => {
                  const update = state.faviconUpdates?.find(
                    (item) => item.key === nativeKey(tab.id) && item.url === tab.url,
                  )
                  return update && tab.favicon !== (update.favicon ?? undefined)
                    ? { ...tab, favicon: update.favicon ?? undefined }
                    : tab
                }),
              )
            }
            const previousSelected = currentTabs.current.find((tab) => tab.id === activeTab)
            const closedKeys = new Set(state.closedTabs ?? [])
            if (state.lostTabs?.length || closedKeys.size)
              setLostNativeKeys((previous) => {
                const current = new Set(currentTabs.current.map((tab) => nativeKey(tab.id)))
                return new Set(
                  [...previous, ...(state.lostTabs ?? [])].filter(
                    (key) => current.has(key) && !closedKeys.has(key),
                  ),
                )
              })
            const closedIds = new Set(
              currentTabs.current
                .filter((tab) => closedKeys.has(nativeKey(tab.id)))
                .map((tab) => tab.id),
            )
            const hasIncoming = !!state.movedTabs?.length
            const placeholder = (tab: BrowserTab) =>
              hasIncoming && !tab.url && !tab.pinned && !tab.previewOf && !tab.thread
            const remaining = currentTabs.current.filter(
              (tab) => !closedIds.has(tab.id) && !placeholder(tab),
            )
            const incoming = (state.movedTabs ?? []).map(({ key, tab }) => {
              nativeTabKeys.set(`${scope}:${tab.id}`, key)
              return { ...tab, nativeKey: key }
            })
            // A returned pinned page replaces its shortcut at the same position.
            const merge = (kept: BrowserTab[]) => {
              const next = kept.map((tab) => {
                const returned = incoming.find((item) => item.id === tab.id)
                if (returned) return { ...returned, detached: undefined }
                if (
                  tab.detached &&
                  state.detachedTabs &&
                  !state.detachedTabs.includes(tab.detached)
                )
                  return { ...tab, detached: undefined }
                return tab
              })
              return [
                ...next,
                ...incoming.filter((tab) => !next.some((item) => item.id === tab.id)),
              ]
            }
            const kept = merge(remaining)
            const knownKeys = new Set(kept.map((tab) => nativeKey(tab.id)))
            const created = (state.createdTabs ?? []).filter(({ key }) => {
              if (closedKeys.has(key) || knownKeys.has(key)) return false
              knownKeys.add(key)
              return true
            })
            const supported = ({ url }: (typeof created)[number]) =>
              !url ||
              /^https?:\/\//i.test(url) ||
              /^chrome-extension:\/\/[a-p]{32}(?:[/?#]|$)/i.test(url)
            const eligible = created.filter(supported)
            const capacity = Math.max(0, 100 - kept.length)
            const additions = eligible.slice(0, capacity)
            const asPreview = (tab: (typeof additions)[number]) =>
              (!tab.openAsTab && previewLinks.current && !!tab.openerKey) ||
              (browserPageOnly && tab.active !== false)
            const identities = new Map(additions.map((tab) => [tab.key, randomUUID()]))
            const adopted = additions.map((tab) => {
              const id = identities.get(tab.key)!
              nativeTabKeys.set(`${scope}:${id}`, tab.key)
              const openerId =
                (tab.openerKey ? identities.get(tab.openerKey) : undefined) ??
                currentTabs.current.find((item) => nativeKey(item.id) === tab.openerKey)?.id
              const opener = openerId
                ? currentTabs.current.find((item) => item.id === openerId)
                : undefined
              const preview = asPreview(tab)
              const nestUnder =
                !preview &&
                nestedTabsEnabledRef.current &&
                opener &&
                isNestableBrowserTab(opener) &&
                isPrivateBrowserProfile(opener.profileId) === isPrivateBrowserProfile(tab.profileId)
                  ? opener
                  : undefined
              const inheritedGroupName =
                nestUnder &&
                isGroupableBrowserTabItem(nestUnder) &&
                !isPrivateBrowserProfile(tab.profileId)
                  ? nestUnder.groupName
                  : undefined
              return {
                id,
                nativeKey: tab.key,
                url: tab.url,
                title: '',
                kind: 'web' as const,
                runtimeId: store.localRuntimeId ?? undefined,
                profileId: tab.profileId,
                visitedAt: 0,
                ...(nestUnder ? { parentTabId: nestUnder.id } : {}),
                ...(inheritedGroupName
                  ? {
                      groupName: inheritedGroupName,
                      groupColor: nestUnder?.groupColor ?? 'blue',
                    }
                  : {}),
                previewOf: preview ? (openerId ?? activeTab) : undefined,
              }
            })
            const rejected = created.filter((tab) => !identities.has(tab.key))
            for (const tab of rejected)
              void browser({ action: 'close', key: tab.key }).catch((cause) =>
                setError(`Could not close the tab opened by the browser: ${String(cause)}`),
              )
            if (eligible.length > capacity) setError(browserTabLimitError)
            else if (rejected.length) setError('The browser could not open a tab for this address.')
            if (
              closedKeys.size ||
              adopted.length ||
              incoming.length ||
              currentTabs.current.some(
                (tab) =>
                  tab.detached && state.detachedTabs && !state.detachedTabs.includes(tab.detached),
              )
            ) {
              const fallback: BrowserTab = {
                id: randomUUID(),
                url: '',
                title: '',
                kind: 'web',
                profileId: 'default',
              }
              const withLocalTab = (tabs: BrowserTab[]) =>
                tabs.some((tab) => !tab.detached) ? tabs : [...tabs, fallback]
              currentTabs.current = withLocalTab([...kept, ...adopted])
              setTabs((previous) => {
                const kept = previous.filter((tab) => !closedIds.has(tab.id) && !placeholder(tab))
                const next = [...merge(kept), ...adopted].slice(0, 100)
                return withLocalTab(next)
              })
              if (closedKeys.has(browserKey))
                selectTab(
                  currentTabs.current.find(
                    (tab) => tab.id === previousSelected?.previewOf && !tab.detached,
                  ) ?? currentTabs.current.find((tab) => !tab.detached)!,
                )
              let foreground = -1
              additions.forEach((tab, index) => {
                if (tab.active || asPreview(tab)) foreground = index
              })
              const foregroundTab = adopted[foreground]
              if (foregroundTab?.previewOf) void showLinkPreview(foregroundTab, previousSelected)
              else if (foregroundTab) selectTab(foregroundTab)
              for (const [key, value] of nativeTabKeys)
                if (closedKeys.has(value)) nativeTabKeys.delete(key)
              if (incoming.length) selectTab(incoming[incoming.length - 1])
            }
            const changes = state.extensionChanges
            if (changes?.length)
              setTabs((previous) => applyExtensionChanges(previous, changes, nativeKey))
            if (state.openedTabLinks?.length) {
              const activeOpener = currentTabs.current.find((item) => item.id === activeTab)
              const tabs = state.openedTabLinks
                .slice(0, Math.max(0, 100 - currentTabs.current.length))
                .map(({ url, profileId }): BrowserTab => {
                  const nestUnder =
                    !browserPageOnly &&
                    nestedTabsEnabledRef.current &&
                    activeOpener &&
                    isNestableBrowserTab(activeOpener) &&
                    isPrivateBrowserProfile(activeOpener.profileId) ===
                      isPrivateBrowserProfile(profileId)
                      ? activeOpener
                      : undefined
                  const inheritedGroupName =
                    nestUnder &&
                    isGroupableBrowserTabItem(nestUnder) &&
                    !isPrivateBrowserProfile(profileId)
                      ? nestUnder.groupName
                      : undefined
                  return {
                    id: randomUUID(),
                    url,
                    title: '',
                    kind: 'web',
                    profileId,
                    visitedAt: 0,
                    ...(nestUnder ? { parentTabId: nestUnder.id } : {}),
                    ...(inheritedGroupName
                      ? {
                          groupName: inheritedGroupName,
                          groupColor: nestUnder?.groupColor ?? 'blue',
                        }
                      : {}),
                    ...(browserPageOnly ? { previewOf: activeTab, pendingWindow: true } : {}),
                  }
                })
              if (tabs.length < state.openedTabLinks.length)
                setError('Close a tab before opening more browser tabs.')
              if (tabs.length) {
                setTabs((previous) => [...previous, ...tabs])
                const target = tabs[tabs.length - 1]
                if (browserPageOnly) void showLinkPreview(target)
                else selectTab(target)
                return
              }
            }
            if (state.focusedTabKey) {
              const target = currentTabs.current.find(
                (tab) => nativeKey(tab.id) === state.focusedTabKey,
              )
              const revealInWorkspace =
                pendingWorkspaceFocus.current &&
                !!workspaceControlRef.current &&
                !workspaceControlRef.current.visible
              if (revealInWorkspace) pendingWorkspaceFocus.current = false
              if (target && (target.id !== activeTab || revealInWorkspace)) {
                if (state.openedLinks?.length) {
                  const activeOpener = currentTabs.current.find((item) => item.id === activeTab)
                  const additions = state.openedLinks
                    .slice(0, Math.max(0, 100 - currentTabs.current.length))
                    .map((url) => {
                      const nextProfileId =
                        browserLinkProfile(url, routingProfiles.current, profileId) ?? profileId
                      const nestUnder =
                        !previewLinks.current &&
                        nestedTabsEnabledRef.current &&
                        activeOpener &&
                        isNestableBrowserTab(activeOpener) &&
                        isPrivateBrowserProfile(activeOpener.profileId) ===
                          isPrivateBrowserProfile(nextProfileId)
                          ? activeOpener
                          : undefined
                      const inheritedGroupName =
                        nestUnder &&
                        isGroupableBrowserTabItem(nestUnder) &&
                        !isPrivateBrowserProfile(nextProfileId)
                          ? nestUnder.groupName
                          : undefined
                      return {
                        id: randomUUID(),
                        url,
                        title: '',
                        kind: 'web' as const,
                        profileId: nextProfileId,
                        visitedAt: 0,
                        ...(nestUnder ? { parentTabId: nestUnder.id } : {}),
                        ...(inheritedGroupName
                          ? {
                              groupName: inheritedGroupName,
                              groupColor: nestUnder?.groupColor ?? 'blue',
                            }
                          : {}),
                        previewOf: previewLinks.current ? activeTab : undefined,
                      }
                    })
                  setTabs((previous) => [...previous, ...additions])
                }
                selectTab(target)
                if (revealInWorkspace) workspaceControlRef.current?.onSelect(target.id)
                return
              }
            }
            if (
              incoming.length ||
              closedKeys.has(browserKey) ||
              state.lostTabs?.includes(browserKey) ||
              additions.some((tab) => tab.active || asPreview(tab))
            )
              return
          }
          if (mode !== 'web') return
          if (
            !/^https?:\/\//i.test(state.url) &&
            state.url !== 'about:blank' &&
            !nativeTabKeys.has(`${scope}:${activeTab}`)
          )
            return
          if (shared && state.openedLinks?.length) {
            const links = state.openedLinks
            const activeOpener = currentTabs.current.find((item) => item.id === activeTab)
            const additions = links
              .slice(0, Math.max(0, 100 - currentTabs.current.length))
              .map((target) => {
                const nextProfileId =
                  browserLinkProfile(target, routingProfiles.current, profileId) ?? profileId
                const nestUnder =
                  !previewLinks.current &&
                  nestedTabsEnabledRef.current &&
                  activeOpener &&
                  isNestableBrowserTab(activeOpener) &&
                  isPrivateBrowserProfile(activeOpener.profileId) ===
                    isPrivateBrowserProfile(nextProfileId)
                    ? activeOpener
                    : undefined
                const inheritedGroupName =
                  nestUnder &&
                  isGroupableBrowserTabItem(nestUnder) &&
                  !isPrivateBrowserProfile(nextProfileId)
                    ? nestUnder.groupName
                    : undefined
                return {
                  id: randomUUID(),
                  url: target,
                  title: '',
                  kind: 'web' as const,
                  profileId: nextProfileId,
                  visitedAt: 0,
                  ...(nestUnder ? { parentTabId: nestUnder.id } : {}),
                  ...(inheritedGroupName
                    ? {
                        groupName: inheritedGroupName,
                        groupColor: nestUnder?.groupColor ?? 'blue',
                      }
                    : {}),
                  previewOf: previewLinks.current ? activeTab : undefined,
                }
              })
            if (additions.length) {
              setTabs((previous) => [...previous, ...additions])
              void showLinkPreview(additions[additions.length - 1])
              return
            }
          }
          adoptRecoveredPage(state.url, state.documentRevision)
          setHistory({ ...state, title: state.title ?? '', cdp: state.cdp })
          // window.open('', name) can navigate after the preview is adopted.
          if (!url && /^https?:\/\//i.test(state.url)) setUrl(state.url)
          updatePageAddress(activeTab, state.url)
          addresses.set(scope, state.url)
          setTabs((previous) =>
            !previous.some(
              (tab) =>
                tab.id === activeTab &&
                (tab.url !== state.url ||
                  tab.title !== (state.title ?? '') ||
                  tab.favicon !== browserPageFavicon(tab, state.url, state.favicon)),
            )
              ? previous
              : previous.map((tab) =>
                  tab.id === activeTab &&
                  (tab.url !== state.url ||
                    tab.title !== state.title ||
                    tab.favicon !== browserPageFavicon(tab, state.url, state.favicon))
                    ? {
                        ...tab,
                        url: state.url === 'about:blank' ? '' : state.url,
                        ...(tab.pinned && !tab.homeUrl && state.url !== 'about:blank'
                          ? { homeUrl: tab.url || state.url }
                          : {}),
                        title: state.title ?? '',
                        favicon: browserPageFavicon(tab, state.url, state.favicon),
                        ...(shared && tab.url !== state.url
                          ? {
                              visitedAt: Math.max(
                                Date.now(),
                                ...previous.map((item) => (item.visitedAt ?? 0) + 1),
                              ),
                            }
                          : {}),
                      }
                    : tab,
                ),
          )
        }),
      ),
      Effect.asVoid,
    )
    const polling = startPolling(poll, {
      // While a page loads, follow it closely enough that Stop does not outlive the load.
      interval: () => (nativeLoading.current ? 250 : 1000),
      onError: (error) => {
        if (alive) setError(error.message)
      },
    })
    // The destination already has a native view, but cannot display it until
    // its tab state is adopted. Do not leave that waiting for the next 1s tick.
    const stopHandoff = shared
      ? onBrowserWorkspaceFocus?.(() => {
          pendingWorkspaceFocus.current = true
          polling.refresh()
        })
      : undefined
    return () => {
      alive = false
      stopHandoff?.()
      void polling.stop()
    }
  }, [
    browser,
    url,
    mode,
    scope,
    browserKey,
    profileId,
    shared,
    browserPageOnly,
    adoptRecoveredPage,
    onBrowserWorkspaceFocus,
    recordNativeLoad,
  ])
  const size = previewPresets.find((p) => p.id === preset) ?? previewPresets[0]
  useEffect(() => {
    if (!browser || mode !== 'web') return
    return () => {
      // Leaving this tab/Studio section is distinct from reconfiguring its URL or viewport.
      void browser({ action: 'hide', key: browserKey }).catch(() => {})
    }
  }, [browser, browserKey, mode])
  useEffect(() => {
    if (
      !browser ||
      selectedTab.detached ||
      (!url && !nativeTabKeys.has(`${scope}:${activeTab}`)) ||
      mode !== 'web'
    )
      return
    let alive = true
    let frame: number | undefined
    let previousCommand = ''
    let failed = nativePageLost
    type LayoutCommand = Parameters<typeof browser>[0]
    let inFlight: { action: LayoutCommand['action']; id: number } | undefined
    let nextRequestId = 0
    let pending: { command: LayoutCommand; signature: string } | undefined
    const dispatch = (command: LayoutCommand, signature: string) => {
      if (inFlight && inFlight.action === command.action) {
        pending = { command, signature }
        return
      }
      pending = undefined
      const id = ++nextRequestId
      inFlight = { action: command.action, id }
      void browser(command).then(
        () => {
          if (inFlight?.id === id) inFlight = undefined
          if (alive && command.action === 'show' && signature === previousCommand)
            setLoadError((previous) => (previous?.target === loadTarget ? undefined : previous))
          if (alive && !inFlight && pending) {
            const next = pending
            pending = undefined
            dispatch(next.command, next.signature)
          }
        },
        (cause: unknown) => {
          if (inFlight?.id === id) inFlight = undefined
          if (!alive) return
          const isCurrentShow =
            command.action === 'show' &&
            (signature === previousCommand || pending?.command.action === 'show')
          if (isCurrentShow) {
            pending = undefined
            // Layout changes must not keep retrying a failed load. Hide the native view
            // and let the user retry the same address without disturbing this tab's history.
            failed = true
            const message = cause instanceof Error ? cause.message : String(cause)
            setLoadError({ target: loadTarget, message })
            schedule()
            return
          }
          if (!inFlight && pending) {
            const next = pending
            pending = undefined
            dispatch(next.command, next.signature)
            return
          }
          if (signature !== previousCommand) return
          const message = cause instanceof Error ? cause.message : String(cause)
          previousCommand = ''
          setError(message)
        },
      )
    }
    const hole = nativeBrowserHole(slot.current)
    const backgroundSlot = splitLeft ? splitSlot : previewSlot
    const backgroundHole = nativeBrowserHole(backgroundSlot.current)
    const update = () => {
      frame = undefined
      if (!alive) return
      let rect: DOMRect | undefined
      let occlusion: 'tooltip' | 'overlay' | undefined
      let backgroundRect: DOMRect | undefined
      batchNativeBrowserHoles(() => {
        rect =
          !failed &&
          !nativeLoadError &&
          !clientCertRequests.length &&
          !pdfAnnotator &&
          paneVisible &&
          slot.current
            ? nativeBrowserBounds(slot.current)
            : undefined
        occlusion = slot.current && rect ? hole.occlusion(rect) : undefined
        backgroundRect =
          paneVisible && previewSourceKey && backgroundSlot.current
            ? nativeBrowserBounds(backgroundSlot.current)
            : undefined
        if (splitLeft && backgroundRect) occlusion ??= backgroundHole.occlusion(backgroundRect)
        hole.update(occlusion ? rect : undefined)
        backgroundHole.update(!splitLeft || occlusion ? backgroundRect : undefined)
      })
      const obscured = !!occlusion
      const background =
        backgroundRect && previewSourceKey
          ? {
              key: previewSourceKey,
              ...(splitLeft ? { split: true } : {}),
              bounds: {
                x: Math.max(0, Math.round(backgroundRect.x)),
                y: Math.max(0, Math.round(backgroundRect.y)),
                width: Math.round(backgroundRect.width),
                height: Math.round(backgroundRect.height),
              },
            }
          : undefined
      const borderRadius = (() => {
        if (!slot.current) return 0
        const frame =
          slot.current.closest<HTMLElement>('[data-preview-overlay="true"]') ??
          slot.current.closest<HTMLElement>('.studio-browser-work-pane')
        if (!frame) return 0
        const parsed = Number.parseFloat(getComputedStyle(frame).borderTopLeftRadius)
        return Number.isFinite(parsed) && parsed > 0 ? Math.min(64, Math.round(parsed)) : 0
      })()
      const safeAreaInsets =
        preset === 'fill'
          ? undefined
          : safeArea
            ? previewPresetSafeAreaInsets(preset, landscape)
            : { top: 0, right: 0, bottom: 0, left: 0 }
      const command =
        rect && !obscured
          ? {
              action: 'show' as const,
              workspaceBrowser: shared,
              keepAwake: selectedTab.keepAwake,
              profileId,
              taskId: shared ? STUDIO_BROWSER_SCOPE : taskId,
              tabId: shared ? selectedTab.id : undefined,
              agentAccess: shared
                ? studioBrowsersLocal && !isPrivateBrowserProfile(profileId)
                : agentAccess,
              key: browserKey,
              url: url || 'about:blank',
              viewport:
                preset === 'fill'
                  ? undefined
                  : {
                      width: landscape ? size.height : size.width,
                      height: landscape ? size.width : size.height,
                    },
              ...(safeAreaInsets ? { safeAreaInsets } : {}),
              ...(borderRadius > 0 ? { borderRadius } : {}),
              bounds: {
                x: Math.max(0, Math.round(rect.x)),
                y: Math.max(0, Math.round(rect.y)),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
              background,
            }
          : {
              action: 'hide' as const,
              key: browserKey,
              background,
              ...(obscured
                ? {
                    occluded: true,
                    bounds: rect
                      ? {
                          x: Math.max(0, Math.round(rect.x)),
                          y: Math.max(0, Math.round(rect.y)),
                          width: Math.round(rect.width),
                          height: Math.round(rect.height),
                        }
                      : undefined,
                  }
                : {}),
              ...(occlusion === 'tooltip' ? { preserveFocus: true } : {}),
            }
      const signature = JSON.stringify(command)
      if (signature === previousCommand) return
      previousCommand = signature
      dispatch(command, signature)
    }
    const schedule = () => {
      frame ??= requestAnimationFrame(update)
    }
    const runFrame = () => {
      if (frame !== undefined) {
        cancelAnimationFrame(frame)
        frame = undefined
      }
      update()
    }
    const stopFrame = onNativeBrowserFrameLayout(runFrame)
    const slotRoot = slot.current?.closest('[data-native-browser-layout]') ?? slot.current
    const previewRoot =
      backgroundSlot.current?.closest('[data-native-browser-layout]') ?? backgroundSlot.current
    const stopLayout = slot.current ? observeNativeBrowserLayout(slot.current, schedule) : undefined
    const stopBackgroundLayout = backgroundSlot.current
      ? observeNativeBrowserLayout(backgroundSlot.current, schedule, {
          observeMutations: !slot.current || previewRoot !== slotRoot,
        })
      : undefined
    update()
    return () => {
      alive = false
      pending = undefined
      inFlight = undefined
      hole.dispose()
      backgroundHole.dispose()
      if (frame !== undefined) cancelAnimationFrame(frame)
      stopFrame()
      stopLayout?.()
      stopBackgroundLayout?.()
      void browser({
        action: 'hide',
        key: browserKey,
        occluded: true,
      }).catch(() => {})
    }
  }, [
    browser,
    url,
    mode,
    scope,
    browserKey,
    nativePageLost,
    preset,
    landscape,
    safeArea,
    size,
    profileId,
    taskId,
    agentAccess,
    studioBrowsersLocal,
    selectedTab.id,
    selectedTab.detached,
    selectedTab.keepAwake,
    paneVisible,
    splitLeft?.id,
    previewSourceKey,
    loadTarget,
    reload,
    nativeLoadError,
    clientCertRequests.length,
    pdfAnnotator,
  ])
  const deviceAction = (
    device: PreviewDevice,
    action: 'boot' | 'shutdown' | 'open' | 'screenshot' | 'devicehub',
  ) =>
    void act(async () => {
      const result = await request(
        '/api/previews/action',
        {
          taskId,
          id: device.id,
          hostId: device.hostId,
          action,
          url: input,
        },
        previewResultSchema,
      )
      if (action === 'screenshot' && !result.image)
        throw new Error('The device did not return a screenshot. Please try again.')
      if (mount.current && result.image) {
        setImage(result.image)
        if (action === 'screenshot' && !standaloneDevices) await screenshots.attach(result.image)
      }
      await loadDevices()
    })
  const stopDevices = (targets: PreviewDevice[]) =>
    void act(async () => {
      const results = await Promise.allSettled(
        targets.map((device) =>
          request(
            '/api/previews/action',
            { taskId, id: device.id, hostId: device.hostId, action: 'shutdown' },
            previewResultSchema,
          ),
        ),
      )
      await loadDevices()
      const failed = targets.filter((_, index) => results[index]?.status === 'rejected')
      if (failed.length)
        throw new Error(
          uiText('Could not stop {value0}', {
            value0: failed.map((device) => device.name).join(', '),
          }),
        )
    })
  const confirmingPreviewClose = useRef(new Set<string>())
  const disposeTab = async (tab: BrowserTab, whenIdle?: true) => {
    if (tab.kind === 'remote') {
      const owner = runtimesRef.current.find((entry) => entry.profile.id === tab.runtimeId)
      if (shared && !owner?.connected)
        throw new Error('This tab’s computer is offline. Its session will expire automatically.')
      const call: typeof request =
        shared && owner
          ? (path, input, schema, method) =>
              store.readRuntime(owner.profile, path, input, schema, method)
          : request
      return !(
        await call(
          '/api/previews/browser/close',
          {
            taskId,
            tabId: tab.id,
            ...(tab.remoteTargetId ? { targetId: tab.remoteTargetId } : {}),
            profileId: tab.profileId,
            whenIdle,
          },
          remoteBrowserCloseResultSchema,
        )
      ).kept
    } else if (browser) {
      const key = nativeKey(tab.id)
      nativeTabKeys.delete(`${scope}:${tab.id}`)
      await browser({ action: 'close', key })
    }
  }
  const dismissPreviewTab = async (tab: BrowserTab, returnToOpenerId?: string) => {
    if (!tab.previewOf || tab.kind !== 'web' || !browser) {
      const opener = returnToOpenerId
        ? currentTabs.current.find((item) => item.id === returnToOpenerId && !item.detached)
        : undefined
      if (opener) selectTab(opener)
      else removeTab(tab)
      return
    }
    if (confirmingPreviewClose.current.has(tab.id)) return
    confirmingPreviewClose.current.add(tab.id)
    try {
      const key = nativeKey(tab.id)
      const result = await browser({ action: 'close', key, confirmBeforeUnload: true })
      if (!mount.current) return
      // Keep the preview tab open and focused when the page's beforeunload prompt chose Stay.
      if (result?.closed === false) return
      nativeTabKeys.delete(`${scope}:${tab.id}`)
      removeTab(tab, false)
      if (returnToOpenerId && activeTabRef.current !== returnToOpenerId) {
        const opener = currentTabs.current.find(
          (item) => item.id === returnToOpenerId && !item.detached,
        )
        if (opener) selectTab(opener)
      }
    } catch (cause) {
      if (mount.current) setError(`Could not close preview: ${String(cause)}`)
    } finally {
      confirmingPreviewClose.current.delete(tab.id)
    }
  }
  const removeTab = (tab: BrowserTab, dispose = true) => {
    if (tab.pinned && dispose) return
    const key = nativeKey(tab.id)
    setLostNativeKeys((previous) =>
      previous.has(key) ? new Set([...previous].filter((entry) => entry !== key)) : previous,
    )
    setAddressDrafts((previous) => {
      const next = { ...previous }
      delete next[tab.id]
      return next
    })
    if (dispose && shared && restorableTab(tab))
      setClosed((previous) =>
        [{ ...tab, url: stripOAuthSensitiveParams(tab.url) }, ...previous].slice(0, 20),
      )
    const current = currentTabs.current
    const remaining = reparentBrowserTabsOnClose(current, tab.id).filter(
      (item) => item.id !== tab.id,
    )
    const next: BrowserTab[] = remaining.some((item) => !item.detached)
      ? remaining
      : [
          ...remaining,
          {
            id: randomUUID(),
            url: '',
            title: '',
            kind: browser ? 'web' : 'remote',
            runtimeId: activeRuntimeId ?? undefined,
            profileId: 'default',
          },
        ]
    currentTabs.current = next
    setTabs(next)
    if (activeTabRef.current === tab.id) {
      const replacement =
        next.find((item) => item.id === tab.previewOf && !item.detached) ??
        next.find((item) => item.id === tab.parentTabId && !item.detached) ??
        next[Math.max(0, Math.min(current.indexOf(tab), next.length - 1))]
      const local = replacement.detached ? next.find((item) => !item.detached) : replacement
      if (local) selectTab(local)
    }
    if (dispose)
      void disposeTab(tab).catch((cause) => setError(`Could not close tab: ${String(cause)}`))
  }
  const [recentlyClosedTabs, setRecentlyClosedTabs] = useState<BrowserTab[]>([])
  const closeTab = (tab: BrowserTab) => {
    if (tab.url && !isPrivateBrowserProfile(tab.profileId)) {
      setRecentlyClosedTabs((previous) =>
        [tab, ...previous.filter((item) => item.id !== tab.id)].slice(0, 20),
      )
    }
    removeTab(tab)
  }
  const closeTabWithChildren = (tab: BrowserTab) => {
    const descendantIds = collectBrowserTabDescendantIds(currentTabs.current, tab.id)
    for (let index = descendantIds.length - 1; index >= 0; index -= 1) {
      const child = currentTabs.current.find((item) => item.id === descendantIds[index])
      if (child && !child.pinned && !child.detached) closeTab(child)
    }
    if (!tab.pinned && !tab.detached) closeTab(tab)
  }
  const nestTabUnder = (tabId: string, parentTabId: string) => {
    setTabs((previous) => nestBrowserTab(previous, tabId, parentTabId))
    expandTabParent(parentTabId)
  }
  const unnestTab = (tabId: string) => {
    setTabs((previous) => unnestBrowserTab(previous, tabId, 'root'))
  }
  const assignTabsToGroup = (
    ids: ReadonlySet<string>,
    name: string,
    color: BrowserTabGroupColor,
  ) => {
    setTabs((previous) =>
      applyBrowserTabGroup(previous, ids, name, color, {
        includeDescendants: nestedTabsEnabledRef.current,
      }),
    )
  }
  const ungroupNamedGroup = (name: string) => {
    const ids = new Set(
      currentTabs.current
        .filter((item) => isGroupableBrowserTabItem(item) && item.groupName?.trim() === name)
        .map((item) => item.id),
    )
    if (ids.size) assignTabsToGroup(ids, '', 'blue')
  }
  const duplicateTab = (tab: BrowserTab) => {
    const state =
      tab.kind === 'web' ? tabStates.find((item) => item.key === nativeKey(tab.id)) : undefined
    return newTab(
      tab.url,
      tab.kind,
      tab.profileId,
      tab.runtimeId,
      state?.title || tab.title,
      tab.favicon,
    )
  }
  const closeOtherTabs = (tab: BrowserTab) => {
    const others = currentTabs.current.filter(
      (item) =>
        item.id !== tab.id &&
        !item.pinned &&
        !item.detached &&
        browserTabCategory(item) === 'active',
    )
    for (const candidate of others) closeTab(candidate)
  }
  const closeTabsToRight = (tab: BrowserTab) => {
    const ordered = recentBrowserTabs(currentTabs.current, false).filter(
      (item) => !item.pinned && !item.detached && browserTabCategory(item) === 'active',
    )
    const idx = ordered.findIndex((item) => item.id === tab.id)
    if (idx < 0) return
    for (const candidate of ordered.slice(idx + 1)) closeTab(candidate)
  }
  const reopenClosedTab = () => {
    const [last, ...rest] = recentlyClosedTabs
    if (!last) return
    setRecentlyClosedTabs(rest)
    newTab(last.url, last.kind, last.profileId, last.runtimeId, last.title, last.favicon)
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!paneVisible) return
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        (event.key.toLowerCase() === 't' || event.code === 'KeyT')
      ) {
        if (!recentlyClosedTabs.length) return
        event.preventDefault()
        reopenClosedTab()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paneVisible, recentlyClosedTabs])
  const protectedTabIds = async (candidates: readonly BrowserTab[]) => {
    const protectedIds = new Set<string>()
    // Unknown activity must preserve a page rather than risk ending a call.
    const activity = candidates.some((tab) => tab.kind === 'web')
      ? await browser?.({ action: 'tab-activity', key: 'studio-tab-cleanup' }).catch(
          () => undefined,
        )
      : undefined
    for (const tab of candidates)
      if (
        tab.keepAwake ||
        (tab.kind === 'web' && browserTabCategory(tab) === 'active' && browserTabKeepsAwake(tab)) ||
        (tab.kind === 'web' &&
          (!activity?.protectedKeys || activity.protectedKeys.includes(nativeKey(tab.id))))
      )
        protectedIds.add(tab.id)
    await Promise.all(
      candidates
        .filter((tab) => tab.kind === 'remote' && !protectedIds.has(tab.id))
        .map(async (tab) => {
          const owner = runtimesRef.current.find((entry) => entry.profile.id === tab.runtimeId)
          if (!owner?.connected) {
            protectedIds.add(tab.id)
            return
          }
          try {
            const status = await store.readRuntime(
              owner.profile,
              '/api/previews/browser/activity',
              { taskId, tabId: tab.id, profileId: tab.profileId },
              browserTabActivitySchema,
            )
            if (status.active) protectedIds.add(tab.id)
          } catch {
            protectedIds.add(tab.id)
          }
        }),
    )
    return protectedIds
  }
  // Unused previews close, but a call or shared page becomes a regular tab and stays alive.
  useEffect(() => {
    const legacy: BrowserTab[] = []
    const pending = closingPreviews.current.size
    for (const tab of inactivePreviews(
      currentTabs.current,
      activeTabRef.current,
      pendingPreviewRef.current,
    )) {
      const owner =
        tab.kind === 'remote' && !tab.keepAwake
          ? runtimesRef.current.find(
              (entry) => entry.profile.id === (tab.runtimeId ?? activeRuntimeId),
            )
          : undefined
      if (!owner?.connected || !owner.snapshot?.browserIdleCloseSupported) {
        legacy.push(tab)
        continue
      }
      if (closingPreviews.current.has(tab.id)) continue
      const cleanup = { retained: false }
      closingPreviews.current.set(tab.id, cleanup)
      void store
        .readRuntime(
          owner.profile,
          '/api/previews/browser/close',
          { taskId, tabId: tab.id, profileId: tab.profileId, whenIdle: true },
          remoteBrowserCloseResultSchema,
        )
        .then((result) => {
          setTabs((current) => {
            const live = current.find((item) => item.id === tab.id)
            if (
              live?.kind !== 'remote' ||
              !live.previewOf ||
              live.runtimeId !== tab.runtimeId ||
              live.profileId !== tab.profileId
            )
              return current
            const inactive = inactivePreviews(
              current,
              activeTabRef.current,
              pendingPreviewRef.current,
            )
            return result.kept || cleanup.retained || live.keepAwake || !inactive.includes(live)
              ? current.map((item) => (item === live ? { ...item, previewOf: undefined } : item))
              : current.filter((item) => item !== live)
          })
        })
        .catch((cause) => setError(`Could not close preview: ${String(cause)}`))
        .finally(() => {
          closingPreviews.current.delete(tab.id)
          setWaitingForPreviewClose(new Set(closingPreviews.current.keys()))
        })
    }
    if (closingPreviews.current.size !== pending)
      setWaitingForPreviewClose(new Set(closingPreviews.current.keys()))
    if (!legacy.length) return
    let cancelled = false
    void protectedTabIds(legacy).then((protectedIds) => {
      if (cancelled) return
      const current = currentTabs.current
      const candidates = inactivePreviews(
        current,
        activeTabRef.current,
        pendingPreviewRef.current,
      ).filter((tab) => legacy.includes(tab))
      if (!candidates.length) return
      const closing = candidates.filter((tab) => !protectedIds.has(tab.id))
      const webClosing = browser ? closing.filter((tab) => tab.kind === 'web') : []
      const directClosing = closing.filter((tab) => !webClosing.includes(tab))
      const webClosingSet = new Set(webClosing)
      const affected = new Set(candidates)
      const updated = current.flatMap((tab) =>
        !affected.has(tab)
          ? [tab]
          : protectedIds.has(tab.id)
            ? [{ ...tab, previewOf: undefined }]
            : webClosingSet.has(tab)
              ? [tab]
              : [],
      )
      currentTabs.current = updated
      setTabs(updated)
      for (const tab of directClosing)
        void disposeTab(tab).catch((cause) => setError(`Could not close preview: ${String(cause)}`))
      for (const tab of webClosing) {
        if (confirmingPreviewClose.current.has(tab.id)) continue
        confirmingPreviewClose.current.add(tab.id)
        void browser!({
          action: 'close',
          key: nativeKey(tab.id),
          confirmBeforeUnload: true,
        })
          .then((result) => {
            if (!mount.current) return
            if (result?.closed === false) {
              setTabs((live) =>
                live.map((item) => (item.id === tab.id ? { ...item, previewOf: undefined } : item)),
              )
              return
            }
            nativeTabKeys.delete(`${scope}:${tab.id}`)
            setTabs((live) => live.filter((item) => item.id !== tab.id))
          })
          .catch((cause) => {
            if (mount.current) setError(`Could not close preview: ${String(cause)}`)
          })
          .finally(() => {
            confirmingPreviewClose.current.delete(tab.id)
          })
      }
    })
    return () => {
      cancelled = true
    }
  }, [tabs, activeTab, pendingPreview])
  useEffect(() => {
    if (!shared) return
    let stopped = false,
      running = false
    const settings = {
      browserAutoSettleMinutes: preferences.browserAutoSettleMinutes ?? 0,
      browserCloseSettledMinutes: preferences.browserCloseSettledMinutes ?? 0,
    }
    const sweep = async () => {
      if (running) return
      running = true
      try {
        const now = Date.now()
        setClock(now)
        const before = currentTabs.current
        const planned = cleanBrowserTabs(before, settings, activeTabRef.current, now)
        const candidates = before.filter(
          (tab) =>
            planned.closeIds.includes(tab.id) ||
            planned.tabs.find((item) => item.id === tab.id)?.settledAt !== tab.settledAt,
        )
        const protectedIds = await protectedTabIds(
          candidates.filter((tab) => tab.kind !== 'remote' || !planned.closeIds.includes(tab.id)),
        )
        if (stopped) return
        const refreshedIds = new Set(
          candidates
            .filter(
              (tab) =>
                tab.settledAt === undefined &&
                !planned.closeIds.includes(tab.id) &&
                !tab.keepAwake &&
                !(tab.kind === 'web' && browserTabKeepsAwake(tab)) &&
                protectedIds.has(tab.id),
            )
            .map((tab) => tab.id),
        )
        const remoteClosures = currentTabs.current.filter(
          (tab) =>
            tab.kind === 'remote' &&
            tab.id !== activeTabRef.current &&
            candidates.includes(tab) &&
            planned.closeIds.includes(tab.id) &&
            !closingPreviews.current.has(tab.id) &&
            runtimesRef.current.some(
              (entry) =>
                entry.profile.id === tab.runtimeId &&
                entry.connected &&
                entry.snapshot?.browserIdleCloseSupported,
            ),
        )
        const confirmed = new Set<BrowserTab>()
        for (const tab of remoteClosures) closingPreviews.current.set(tab.id, { retained: false })
        if (remoteClosures.length) {
          setWaitingForPreviewClose(new Set(closingPreviews.current.keys()))
          await Promise.all(
            remoteClosures.map(async (tab) => {
              try {
                if ((await disposeTab(tab, true)) && !closingPreviews.current.get(tab.id)?.retained)
                  confirmed.add(tab)
              } catch (cause) {
                if (!stopped) setError(`Could not close settled tab: ${String(cause)}`)
              } finally {
                closingPreviews.current.delete(tab.id)
                setWaitingForPreviewClose(new Set(closingPreviews.current.keys()))
              }
            }),
          )
        }
        if (stopped) return
        const current = currentTabs.current
        for (const tab of current)
          if (
            (candidates.length && !candidates.includes(tab)) ||
            (tab.kind === 'remote' && tab.settledAt !== undefined && !confirmed.has(tab))
          )
            protectedIds.add(tab.id)
        const result = cleanBrowserTabs(current, settings, activeTabRef.current, now, protectedIds)
        const nextTabs = refreshedIds.size
          ? result.tabs.map((tab) =>
              refreshedIds.has(tab.id) && tab.settledAt === undefined
                ? { ...tab, lastActiveAt: now }
                : tab,
            )
          : result.tabs
        if (
          nextTabs.length === current.length &&
          nextTabs.every((tab, index) => tab === current[index])
        )
          return
        const closing = current.filter((tab) => result.closeIds.includes(tab.id))
        currentTabs.current = nextTabs
        setTabs(nextTabs)
        const restorable = closing.filter(restorableTab)
        if (restorable.length) setClosed((previous) => [...restorable, ...previous].slice(0, 20))
        for (const tab of closing.filter((item) => item.kind === 'web'))
          void disposeTab(tab).catch((cause) =>
            setError(`Could not close settled tab: ${String(cause)}`),
          )
      } catch (cause) {
        if (!stopped) setError(`Tab cleanup failed: ${String(cause)}`)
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
    shared,
    browser,
    preferences.browserAutoSettleMinutes,
    preferences.browserCloseSettledMinutes,
  ])
  const moveTab = (tab: BrowserTab, until?: number, notify = true) => {
    const now = Date.now()
    const next = currentTabs.current.map((item) =>
      item.id === tab.id
        ? until
          ? snoozeBrowserTab(item, until, now)
          : settleBrowserTab(item, now)
        : item,
    )
    currentTabs.current = next
    setTabs(next)
    if (tab.id !== activeTab) return
    const available = recentBrowserTabs(next, sortByActivity).filter((item) => item.id !== tab.id)
    const target =
      available.find((item) => browserTabCategory(item, now) === 'active') ?? available[0]
    if (target) selectTab(target, notify)
    // A hidden pane never opens a page in front of the user; the settled page stays selected.
    else if (notify)
      newTab(
        '',
        tab.kind,
        isPrivateBrowserProfile(tab.profileId) ? 'default' : tab.profileId,
        tab.runtimeId,
      )
  }
  const openSavedPage = (tab: BrowserTab) => {
    const existing = tabs.find((item) => browserPageKey(item) === browserPageKey(tab))
    if (existing) selectTab(existing)
    else newTab(tab.url, tab.kind, tab.profileId, tab.runtimeId, tab.title, tab.favicon)
  }
  const reopenTab = () => {
    const tab = closed[0]
    if (!tab) return
    if (newTab(tab.url, tab.kind, tab.profileId, tab.runtimeId, tab.title, tab.favicon))
      setClosed((previous) => previous.slice(1))
  }
  const bookmarked = bookmarks.some((tab) => browserPageKey(tab) === browserPageKey(selectedTab))
  const toggleBookmark = () => {
    if (!selectedTab.url || !restorableTab(selectedTab)) return
    changeLibrary((state) => {
      const others = state.bookmarks.filter(
        (tab) => browserPageKey(tab) !== browserPageKey(selectedTab),
      )
      if (!bookmarked && others.length >= bookmarkLimit)
        throw new Error(`Remove a bookmark before saving more than ${bookmarkLimit} pages.`)
      return {
        ...state,
        bookmarks: bookmarked
          ? others
          : [
              ...others,
              {
                ...selectedTab,
                id:
                  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? `bm-${crypto.randomUUID()}`
                    : `bm-${Date.now()}-${others.length}`,
              },
            ],
      }
    })
  }
  const tabShortcut = (key: 't' | 'w' | 'd', shift: boolean) => {
    if (key === 't') {
      if (shift) reopenTab()
      else newTab('', selectedTab.kind, selectedTab.profileId, selectedTab.runtimeId)
    }
    if (key === 'w') closeTab(selectedTab)
    if (key === 'd') toggleBookmark()
  }
  useEffect(() => {
    if (!shared || !paneVisible) return
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented) return
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
      )
        return
      const key = event.key.toLowerCase()
      if (mode === 'web' && browser && url && ['+', '=', '-', '0', 'p', 's', 'u'].includes(key)) {
        event.preventDefault()
        if (key === 'p') void act(() => browser({ action: 'print', key: browserKey }))
        else if (key === 's') void act(() => browser({ action: 'save-page', key: browserKey }))
        else if (key === 'u') void act(() => browser({ action: 'view-source', key: browserKey }))
        else
          void act(async () => {
            const result = await browser({
              action: 'zoom',
              key: browserKey,
              direction: key === '0' ? 'reset' : key === '-' ? 'out' : 'in',
            })
            if (result?.zoomFactor !== undefined) setZoomFactor(result.zoomFactor)
          })
        return
      }
      if (!['l', 't', 'w', 'd', 'r', 'n'].includes(key)) return
      if (key === 'n' && !openBrowserWindow) return
      event.preventDefault()
      if (key === 'l') {
        addressField.current?.focus()
        addressField.current?.select()
      }
      if (key === 't' || key === 'w' || key === 'd') tabShortcut(key, event.shiftKey)
      if (key === 'n' && openBrowserWindow) void act(openBrowserWindow)
      if (key === 'r') {
        if (mode === 'remote') remote.current?.input({ type: 'reload' })
        else if (failedLoad) retryLoad()
        else if (browser && url) void reloadNativePage(browserKey, { hard: event.shiftKey })
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  })
  const [browserWindows, setBrowserWindows] = useApplicationState<
    { id: number; title: string; main?: boolean }[]
  >([])
  const loadBrowserWindows = () => {
    if (browser && shared)
      void browser({ action: 'browser-windows', key: browserKey })
        .then((result) => setBrowserWindows(result?.windows ?? []))
        .catch((cause) => setError(String(cause)))
  }
  const togglePin = (tab: BrowserTab) => {
    setTabs((previous) => {
      const base = tab.pinned ? previous : detachBrowserTabFromHierarchy(previous, tab.id)
      return base.map((item) =>
        item.id === tab.id
          ? {
              ...wakeBrowserTab(item),
              pinned: !item.pinned,
              homeUrl: item.pinned ? undefined : item.url,
              previewOf: undefined,
            }
          : item,
      )
    })
  }
  const lifecycleRequest = workspaceControl?.lifecycleRequest
  const handledLifecycle = useRef('')
  useEffect(() => {
    if (!lifecycleRequest || handledLifecycle.current === lifecycleRequest.requestId) return
    handledLifecycle.current = lifecycleRequest.requestId
    const tab = currentTabs.current.find((item) => item.id === lifecycleRequest.tabId)
    try {
      if (!tab) return
      if (lifecycleRequest.action === 'toggle-mute') {
        if (browser && tab.kind === 'web')
          void act(async () => {
            const state = tabStates.find((state) => state.key === nativeKey(tab.id))
            const result = await browser({
              action: 'set-audio-muted',
              key: nativeKey(tab.id),
              muted: !state?.muted,
            })
            if (result?.tabStates) setTabStates(result.tabStates)
          })
      } else if (lifecycleRequest.action === 'pin' || lifecycleRequest.action === 'unpin') {
        if (!!tab.pinned !== (lifecycleRequest.action === 'pin')) togglePin(tab)
      } else if (lifecycleRequest.action === 'wake')
        setTabs((previous) =>
          previous.map((item) => (item.id === tab.id ? wakeBrowserTab(item) : item)),
        )
      // Same path as the pane's own menu: a selected page hands focus to the next active page,
      // but only notifies the owner while visible so a hidden pane never steals focus.
      else
        moveTab(
          tab,
          lifecycleRequest.action === 'snooze' ? lifecycleRequest.until : undefined,
          paneVisible,
        )
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      // Report every failed request, even when it repeats the current banner message.
      reportHidden(message)
      setError(message)
    } finally {
      workspaceControlRef.current?.onLifecycleHandled?.(lifecycleRequest.requestId)
    }
  }, [lifecycleRequest?.requestId])
  const returnHome = (tab: BrowserTab) => {
    if (!tab.homeUrl) return
    selectTab(tab)
    setHomeRequest({ tabId: tab.id, url: tab.homeUrl })
  }
  useEffect(() => {
    if (homeRequest?.tabId !== activeTab) return
    navigate(homeRequest.url)
    setHomeRequest(null)
  }, [homeRequest, activeTab])
  const editHome = (tab: BrowserTab) => {
    setHomeError('')
    setHomeEditor({ tabId: tab.id, url: tab.homeUrl ?? tab.url })
  }
  const clearTabDrag = () => {
    setDraggingTab(null)
    setTabDrop(null)
  }
  const tabDragGroup = (tab: BrowserTab) => browserTabDragGroup(tab, sortByActivity, clock)
  const acceptsTabDrop = (target: BrowserTab) => {
    const source = tabs.find((tab) => tab.id === draggingTab)
    return (
      !busy &&
      !!source &&
      source.id !== target.id &&
      !!tabDragGroup(source) &&
      tabDragGroup(source) === tabDragGroup(target)
    )
  }
  const tabDropEdge = (event: DragEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.currentTarget.dataset.pinned === 'tile'
      ? event.clientX < rect.left + rect.width / 2
        ? 'before'
        : 'after'
      : event.clientY < rect.top + rect.height / 2
        ? 'before'
        : 'after'
  }
  const tabStateById = new Map(
    tabs.flatMap((tab) => {
      const state =
        tab.kind === 'web'
          ? tabStates.find((item) => item.key === nativeKey(tab.id))
          : remoteTabState(tab, remotePages.pages[tab.id])
      return state ? [[tab.id, state] as const] : []
    }),
  )
  const sidebarTabs = filterBrowserTabsByQuery(
    recentBrowserTabs(tabs, sortByActivity),
    tabSearch,
    tabStateById,
  )
  const browserSectionsConfig = normalizeBrowserOverviewSections(
    preferences.browserOverviewSections,
  )
  const describeBrowserTabMeta = (tab: BrowserTab) => {
    const live = tabStateById.get(tab.id)
    const url = live?.url || tab.url
    const title = live?.title || tab.title
    const profile = profiles.find((entry) => entry.id === tab.profileId)?.name ?? tab.profileId
    const ownerRuntime = tab.runtimeId
      ? runtimes.find((entry) => entry.profile.id === tab.runtimeId)
      : undefined
    const computer = ownerRuntime ? runtimeComputerName(ownerRuntime) : undefined
    const linkedThreadRuntime = tab.thread
      ? runtimes.find(
          (entry) =>
            entry.profile.id === tab.thread?.runtimeId ||
            entry.snapshot?.runtimeId === tab.thread?.runtimeId,
        )
      : undefined
    const linkedTask = tab.thread
      ? linkedThreadRuntime?.snapshot?.workspace.tasks.find((t) => t.id === tab.thread?.id)
      : undefined
    const project = linkedTask
      ? linkedThreadRuntime?.snapshot?.workspace.repositories.find(
          (r) => r.id === linkedTask.repositoryId,
        )?.name
      : undefined
    return {
      kind: browserOverviewItemKind(tab),
      status: browserTabCategory(tab, clock),
      pinned: !!tab.pinned,
      url,
      domain: extractUrlHostname(url),
      title,
      profile,
      group: tab.groupName,
      computer,
      project,
      hasThread: Boolean(tab.thread),
      hasGroup: Boolean(tab.groupName?.trim()),
    }
  }
  const browserFilterSuggestions = collectFieldFilterSuggestions<
    BrowserSectionFilterField,
    ReturnType<typeof describeBrowserTabMeta>
  >(tabs.map(describeBrowserTabMeta), {
    domain: (meta) => meta.domain,
    profile: (meta) => meta.profile,
    group: (meta) => meta.group,
    computer: (meta) => meta.computer,
    project: (meta) => meta.project,
  })
  const tabDensity = preferences.threadDensity ?? 'compact'
  const tabSectionGroups = groupBrowserOverviewItems(
    sidebarTabs,
    browserSectionsConfig,
    describeBrowserTabMeta,
  )
  const pinnedSection = tabSectionGroups.find((group) => group.isPinnedSection)
  const nonPinnedSections = tabSectionGroups.filter((group) => !group.isPinnedSection)
  const isDeferredSection = (group: (typeof nonPinnedSections)[number]) =>
    group.status === 'snoozed' || group.status === 'settled'
  const firstDeferredIndex = nonPinnedSections.findIndex(isDeferredSection)
  const anchorDeferredAtBottom =
    firstDeferredIndex > 0 && nonPinnedSections.slice(firstDeferredIndex).every(isDeferredSection)
  const existingTabGroups = listBrowserTabGroups(tabs)
  const renderTab = (
    tab: BrowserTab,
    target?: BrowserTabTarget,
    pinnedRow = false,
    treeRow?: BrowserTabTreeRow<BrowserTab>,
  ) => {
    const nestDepth = target?.nestDepth ?? treeRow?.depth ?? 0
    const hasChildren = target?.hasChildren ?? treeRow?.hasChildren ?? false
    const childCount = target?.childCount ?? treeRow?.childCount ?? 0
    const childrenCollapsed = target?.childrenCollapsed ?? treeRow?.collapsed ?? false
    const onToggleChildren =
      target?.onToggleChildren ??
      (treeRow?.hasChildren ? () => toggleTabChildrenCollapsed(tab.id) : undefined)
    const nestTargets =
      nestedTabsEnabled && isNestableBrowserTab(tab)
        ? tabs
            .filter(
              (candidate) =>
                candidate.id !== tab.id &&
                candidate.id !== tab.parentTabId &&
                canNestBrowserTabUnder(tabs, tab.id, candidate.id),
            )
            .slice(0, 20)
            .map((candidate) => ({
              id: candidate.id,
              title:
                (candidate.kind === 'web'
                  ? tabStates.find((item) => item.key === nativeKey(candidate.id))?.title
                  : undefined) ||
                candidate.title ||
                candidate.url.replace(/^https?:\/\//, '') ||
                'New tab',
            }))
        : undefined
    return (
      <BrowserTabRow
        key={tab.id}
        onError={setError}
        tab={tab}
        density={tabDensity}
        singleLine={target ? target.singleLine : false}
        pinnedRow={pinnedRow}
        nestDepth={nestDepth}
        hasChildren={hasChildren}
        childCount={childCount}
        childrenCollapsed={childrenCollapsed}
        onToggleChildren={onToggleChildren}
        nestedTabsEnabled={nestedTabsEnabled}
        onNewNestedTab={
          nestedTabsEnabled && isNestableBrowserTab(tab)
            ? () =>
                void newTab('', tab.kind, tab.profileId, tab.runtimeId, '', undefined, undefined, {
                  parentTabId: tab.id,
                })
            : undefined
        }
        onNestUnder={nestedTabsEnabled ? (parentId) => nestTabUnder(tab.id, parentId) : undefined}
        onUnnest={nestedTabsEnabled && tab.parentTabId ? () => unnestTab(tab.id) : undefined}
        onCloseWithChildren={hasChildren ? () => closeTabWithChildren(tab) : undefined}
        nestTargets={nestTargets}
        tabGroupsEnabled={tabGroupsEnabled}
        existingGroups={existingTabGroups}
        onAssignGroup={
          tabGroupsEnabled && isGroupableBrowserTabItem(tab)
            ? (name, color) => assignTabsToGroup(new Set([tab.id]), name, color)
            : undefined
        }
        onUngroupTab={
          tabGroupsEnabled && tab.groupName
            ? () => assignTabsToGroup(new Set([tab.id]), '', 'blue')
            : undefined
        }
        onManageGroups={
          shared && tabGroupsEnabled
            ? () => {
                setGroupsInitialName(tab.groupName)
                setGroupsOpen(true)
              }
            : undefined
        }
        state={
          tab.kind === 'web'
            ? tabStates.find((state) => state.key === nativeKey(tab.id))
            : remoteTabState(tab, remotePages.pages[tab.id])
        }
        memoryKiB={tab.kind === 'web' ? tabMemoryByKey.get(nativeKey(tab.id)) : undefined}
        {...(shared ? tabStudio(tab) : {})}
        onMute={
          browser && tab.kind === 'web'
            ? () => {
                const state = tabStates.find((state) => state.key === nativeKey(tab.id))
                void act(async () => {
                  const result = await browser({
                    action: 'set-audio-muted',
                    key: nativeKey(tab.id),
                    muted: !state?.muted,
                  })
                  if (result?.tabStates) setTabStates(result.tabStates)
                })
              }
            : undefined
        }
        active={target ? target.active : !tab.detached && activeTab === tab.id}
        workspaceType={!!target}
        disabled={target?.disabled}
        busy={busy || !!tab.detached || !!target?.disabled}
        reorder={
          !busy && tabDragGroup(tab)
            ? {
                dragging: draggingTab === tab.id,
                edge: tabDrop?.id === tab.id ? tabDrop.edge : undefined,
                onDragStart: (event) => {
                  if (
                    event.target instanceof Element &&
                    event.target.closest('button') &&
                    !event.target.closest('[data-browser-tab-select]')
                  ) {
                    event.preventDefault()
                    return
                  }
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('application/x-dovo-browser-tab', tab.id)
                  event.dataTransfer.setDragImage(event.currentTarget, 16, 16)
                  setDraggingTab(tab.id)
                },
                onDragOver: (event) => {
                  if (!acceptsTabDrop(tab)) {
                    setTabDrop(null)
                    return
                  }
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setTabDrop({ id: tab.id, edge: tabDropEdge(event) })
                },
                onDrop: (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  if (draggingTab && acceptsTabDrop(tab)) {
                    const sourceId = draggingTab,
                      edge = tabDropEdge(event)
                    setTabs((previous) =>
                      reorderBrowserTabs(previous, sourceId, tab.id, edge, sortByActivity, clock),
                    )
                  }
                  clearTabDrag()
                },
                onDragEnd: clearTabDrag,
                onMove: (direction) => {
                  const group = recentBrowserTabs(tabs, false).filter(
                    (item) => tabDragGroup(item) === tabDragGroup(tab),
                  )
                  const target = group[group.indexOf(tab) + (direction === 'previous' ? -1 : 1)]
                  if (target)
                    setTabs((previous) =>
                      reorderBrowserTabs(
                        previous,
                        tab.id,
                        target.id,
                        direction === 'previous' ? 'before' : 'after',
                        sortByActivity,
                        clock,
                      ),
                    )
                },
              }
            : undefined
        }
        windows={browserWindows}
        onMenuOpen={loadBrowserWindows}
        onKeepAwake={
          browser && shared && tab.kind === 'web' && /^https?:\/\//i.test(tab.url)
            ? () =>
                setTabs((previous) =>
                  previous.map((item) =>
                    item.id === tab.id
                      ? {
                          ...wakeBrowserTab(item),
                          previewOf: undefined,
                          keepAwake: !(
                            browserTabCategory(item) === 'active' && browserTabKeepsAwake(item)
                          ),
                        }
                      : item,
                  ),
                )
            : undefined
        }
        onSelect={() => {
          selectTab(tab)
          if (target && !tab.detached && !paneVisible) workspaceControl?.onSelect(tab.id)
        }}
        onPin={() => togglePin(tab)}
        onHome={
          tab.pinned && tab.homeUrl
            ? () => {
                returnHome(tab)
                if (target && !tab.detached && !paneVisible) workspaceControl?.onSelect(tab.id)
              }
            : undefined
        }
        onEditHome={tab.pinned ? () => editHome(tab) : undefined}
        onSettle={() => moveTab(tab, undefined, target ? paneVisible : true)}
        onSnooze={() => moveTab(tab, tomorrowBrowserTabWake(), target ? paneVisible : true)}
        onCustomSnooze={() => setSnoozingTab(tab)}
        onClose={() => closeTab(tab)}
        onDuplicate={() => duplicateTab(tab)}
        onCloseOthers={
          tabs.some(
            (item) =>
              item.id !== tab.id &&
              !item.pinned &&
              !item.detached &&
              browserTabCategory(item) === 'active',
          )
            ? () => closeOtherTabs(tab)
            : undefined
        }
        onCloseToRight={
          !tab.pinned && browserTabCategory(tab) === 'active'
            ? () => closeTabsToRight(tab)
            : undefined
        }
        onReopenClosed={recentlyClosedTabs.length ? reopenClosedTab : undefined}
        onMove={
          browser && shared
            ? (targetWindowId, pageOnly) =>
                void act(async () => {
                  if (
                    tab.pinned &&
                    targetWindowId === undefined &&
                    currentTabs.current.length >= 100 &&
                    !currentTabs.current.some((item) => item.id !== tab.id && !item.detached)
                  )
                    throw new Error('Close a tab before detaching the last page.')
                  const key = nativeKey(tab.id)
                  const result = await browser({
                    action: 'move-tab',
                    key,
                    tab: { ...tab, title: tab.title.slice(0, 4096) },
                    targetWindowId,
                    ...(pageOnly ? { pageOnly: true } : {}),
                  })
                  if (result?.detachedTabs?.includes(key)) {
                    const next = currentTabs.current.map((item) =>
                      item.id === tab.id ? { ...item, detached: key } : item,
                    )
                    let fallback = next.find((item) => !item.detached)
                    if (!fallback) {
                      fallback = { ...emptyBrowserTab, id: randomUUID() }
                      next.push(fallback)
                    }
                    currentTabs.current = next
                    setTabs(next)
                    if (activeTabRef.current === tab.id) selectTab(fallback)
                  } else {
                    nativeTabKeys.delete(`${scope}:${tab.id}`)
                    removeTab(tab, false)
                  }
                })
            : undefined
        }
      />
    )
  }
  const newTabMenu = !browserPageOnly && (
    <div className="ml-auto flex shrink-0 items-center gap-0">
      <IconButton
        type="button"
        label="New browser tab"
        variant="ghost"
        className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
        onClick={() => newTab('', selectedTab.kind, selectedTab.profileId, selectedTab.runtimeId)}
      >
        <Plus size={14} />
      </IconButton>
      <DropdownMenu.Root
        onOpenChange={(open) => {
          if (open) newTabMenuSource.current = activeTabRef.current
        }}
      >
        <DropdownMenu.Trigger asChild>
          <IconButton
            type="button"
            label="New browser tab options"
            variant="ghost"
            className="h-7 w-6 rounded-md px-0 text-muted-foreground hover:text-foreground data-[open]:bg-accent/60"
          >
            <ChevronDown size={11} />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          align="end"
          collisionPadding={8}
          finalFocus={() =>
            activeTabRef.current !== newTabMenuSource.current ? starterAddressField.current : null
          }
          className="studio-menu-surface studio-row-menu studio-browser-tab-menu z-50 max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-sm"
        >
          <DropdownMenu.Label className="px-2 py-1 text-micro text-muted-foreground">
            New tab
          </DropdownMenu.Label>
          {browser ? (
            profiles.map((profile) => (
              <DropdownMenu.Item
                key={profile.id}
                aria-label={`New local tab · ${profile.name}`}
                className="cursor-pointer rounded px-2 py-1.5 outline-none focus:bg-accent"
                onSelect={() => newTab('', 'web', profile.id)}
              >
                {profile.name}
              </DropdownMenu.Item>
            ))
          ) : (
            <DropdownMenu.Item
              className="cursor-pointer rounded px-2 py-1.5 outline-none focus:bg-accent"
              onSelect={() => newTab()}
            >
              New tab
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item
            className="cursor-pointer rounded px-2 py-1.5 outline-none focus:bg-accent"
            onSelect={() =>
              newTab('', selectedTab.kind, `private-${randomUUID()}`, selectedTab.runtimeId)
            }
          >
            New private tab
          </DropdownMenu.Item>
          {(!shared || remoteRuntimes.length > 0) && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Label className="px-2 py-1 text-micro text-muted-foreground">
                New remote tab
              </DropdownMenu.Label>
            </>
          )}
          {shared
            ? remoteRuntimes.map((entry) => (
                <DropdownMenu.Item
                  key={entry.profile.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none focus:bg-accent data-[disabled]:opacity-50"
                  disabled={!entry.connected}
                  onSelect={() => newTab('', 'remote', 'default', entry.profile.id)}
                >
                  <MonitorUp size={14} /> {runtimeComputerName(entry)}
                  {!entry.connected ? ' · Offline' : ''}
                </DropdownMenu.Item>
              ))
            : remoteProfiles.profiles?.map((profile) => (
                <DropdownMenu.Item
                  key={profile.id}
                  aria-label={`New remote tab · ${profile.name}`}
                  disabled={!connected}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none focus:bg-accent data-[disabled]:opacity-50"
                  onSelect={() => newTab('', 'remote', profile.id)}
                >
                  <MonitorUp size={14} /> {profile.name}
                </DropdownMenu.Item>
              ))}
          {!shared && !remoteProfiles.profiles && (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              {remoteProfiles.error || 'Loading remote profiles…'}
            </p>
          )}
          {shared && openBrowserWindow && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                className="cursor-pointer rounded px-2 py-1.5 outline-none focus:bg-accent"
                onSelect={() => void act(openBrowserWindow)}
              >
                New browser window
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  )
  const takeScreenshot = () =>
    void act(async () => {
      if (mode === 'remote') {
        remote.current?.screenshot()
        return
      }
      if (!browser) return
      const result = await browser({ action: 'screenshot', key: browserKey })
      if (!result?.image)
        throw new Error('Could not capture the browser. Update the desktop app and try again.')
      await screenshots.attach(result.image)
    })
  const copySnapshot = () =>
    void act(() => {
      const source = { url: history.url || url, title: history.title }
      return copyBrowserSnapshot(async () => {
        const image =
          mode === 'remote'
            ? await remote.current?.capture()
            : (await browser?.({ action: 'screenshot', key: browserKey }))?.image
        if (!image) throw new Error('Could not capture the current browser tab.')
        const current = pageNavigation.current.history.url
        if (current && current !== source.url)
          throw new Error('The page changed during capture. Copy the snapshot again.')
        return image
      }, source)
    })
  useEffect(() => {
    if (mode === 'remote' && remoteOnline) remote.current?.viewport(preset, landscape, safeArea)
  }, [mode, activeTab, preset, landscape, safeArea, remoteOnline])
  const contactUrl =
    shared &&
    mode === 'web' &&
    browser &&
    !selectedTab.previewOf &&
    !isPrivateBrowserProfile(profileId) &&
    browserContactOrigin(history.url || url)
      ? history.url || url
      : undefined
  useEffect(() => {
    setContactPage(undefined)
    setPaymentPage(undefined)
  }, [browserKey, contactUrl, pageRevision, profileId])
  const canFindRemote =
    mode === 'remote' &&
    remoteOnline &&
    (shared ? selectedRuntime?.snapshot : snapshot)?.browserFindSupported &&
    !!url
  const browserOptions = (pageActions?: ReactNode, compactActions?: ReactNode) => (
    <Popover.Root
      open={optionsOpen}
      onOpenChange={setOptionsOpen}
      onOpenChangeComplete={(open) => {
        if (!openSiteInfoAfterOptions.current) return
        openSiteInfoAfterOptions.current = false
        if (open) siteInfoTrigger.current?.click()
      }}
    >
      <Popover.Trigger asChild>
        <IconButton
          type="button"
          label="Browser options"
          className="studio-browser-options shrink-0"
        >
          <Ellipsis size={18} className="rotate-90" />
        </IconButton>
      </Popover.Trigger>
      <Popover.Content
        align="end"
        sideOffset={10}
        collisionPadding={8}
        aria-label="Browser settings"
        finalFocus={findOpen ? 'none' : () => starterAddressField.current}
        className="studio-menu-surface studio-browser-settings z-50 flex max-h-[var(--available-height)] w-96 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-default bg-[var(--surface-overlay-effective)] p-0 shadow-[var(--skin-shadow-elevation-4)]"
      >
        <div className="studio-browser-settings-heading flex shrink-0 items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/60 px-3.5 py-2.5">
          <h2 className="text-xs font-semibold tracking-tight text-ink-primary">
            Browser settings
          </h2>
          {shared && (
            <Popover.Close asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-primary hover:bg-control-hover"
                onClick={() => setLibraryView('history')}
              >
                <History size={13} className="text-ink-secondary" />
                {uiText('History')}
              </Button>
            </Popover.Close>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          <ActivePortForwards />
          {compactActions && (
            <div className="flex flex-wrap items-center gap-1 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-2">
              {compactActions}
            </div>
          )}
          {(!shared || workspaceControl) && newTabMenu && (
            <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-2">
              {newTabMenu}
            </div>
          )}
          {mode === 'remote' && (
            <div className="space-y-1 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-2">
              <Popover.Close asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary"
                  disabled={!remoteOnline || !/^https?:\/\//i.test(url)}
                  onClick={() => remote.current?.certificate()}
                >
                  <Globe2 size={14} className="shrink-0 text-ink-secondary" />
                  Site information
                </Button>
              </Popover.Close>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary"
                onClick={() => remote.current?.performance()}
              >
                <Activity size={14} className="shrink-0 text-ink-secondary" />
                Connection details
              </Button>
              {streamDetails && (
                <p role="status" className="px-2 pb-1 text-micro text-ink-tertiary">
                  {streamDetails}
                </p>
              )}
            </div>
          )}

          {(mode === 'web' || mode === 'remote') && (
            <div className="space-y-1.5">
              <p className="px-1 text-xs font-medium text-ink-tertiary">Page</p>
              <div className="grid grid-cols-2 gap-1.5">
                {(canFindRemote || (mode === 'web' && browser && url)) && (
                  <Popover.Close asChild>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                      onClick={() => setFindOpen(true)}
                    >
                      <Search size={14} className="shrink-0 text-ink-secondary" />
                      <span className="truncate">Find on page</span>
                    </Button>
                  </Popover.Close>
                )}
                {mode === 'web' && browser && url && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                    onClick={() => {
                      if (failedLoad) retryLoad()
                      else void reloadNativePage(browserKey, { hard: true })
                    }}
                  >
                    <RotateCw size={14} className="shrink-0 text-ink-secondary" />
                    <span className="truncate">Hard reload</span>
                  </Button>
                )}
                {!!(history.url || url) && (mode === 'remote' ? remoteOnline : !!browser) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                    disabled={busy}
                    onClick={copySnapshot}
                  >
                    <Camera size={14} className="shrink-0 text-ink-secondary" />
                    <span className="truncate">Copy snapshot</span>
                  </Button>
                )}
                {mode === 'web' && browser && url && (
                  <Popover.Close asChild>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                      onClick={openDevTools}
                    >
                      <CodeXml size={14} className="shrink-0 text-ink-secondary" />
                      <span className="truncate">Open DevTools</span>
                    </Button>
                  </Popover.Close>
                )}
                {mode === 'web' && browser && url && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                      disabled={busy}
                      onClick={() => void act(() => browser({ action: 'print', key: browserKey }))}
                    >
                      <Printer size={14} className="shrink-0 text-ink-secondary" />
                      <span className="truncate">Print…</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                      disabled={busy}
                      onClick={() =>
                        void act(() => browser({ action: 'save-page', key: browserKey }))
                      }
                    >
                      <FileDown size={14} className="shrink-0 text-ink-secondary" />
                      <span className="truncate">Save page as…</span>
                    </Button>
                    {/^https?:\/\//i.test(url) && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                          disabled={busy}
                          onClick={() =>
                            void act(() => browser({ action: 'view-source', key: browserKey }))
                          }
                        >
                          <FileCode2 size={14} className="shrink-0 text-ink-secondary" />
                          <span className="truncate">View page source</span>
                        </Button>
                        <Popover.Close asChild>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                            disabled={busy}
                            onClick={() => {
                              setTranslateOpen(true)
                              setTranslateError('')
                            }}
                          >
                            <Languages size={14} className="shrink-0 text-ink-secondary" />
                            <span className="truncate">Translate page…</span>
                          </Button>
                        </Popover.Close>
                      </>
                    )}
                    {(/\.pdf(?:[?#]|$)/i.test(url) || url.startsWith('file://')) && (
                      <Popover.Close asChild>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                          disabled={busy}
                          onClick={() =>
                            void act(async () => {
                              const res = await browser({ action: 'pdf-read', key: browserKey })
                              if (res?.pdfDocument) annotatePdf(res.pdfDocument)
                            })
                          }
                        >
                          <Highlighter size={14} className="shrink-0 text-ink-secondary" />
                          <span className="truncate">Annotate PDF…</span>
                        </Button>
                      </Popover.Close>
                    )}
                  </>
                )}
                {threadPreview &&
                  ((mode === 'remote' && true) || (mode === 'web' && browser && url)) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 justify-start gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l2/60 px-2.5 text-xs font-medium text-ink-primary hover:border-border-default hover:bg-control-hover"
                      disabled={
                        mode === 'remote'
                          ? !remoteOnline || screenshots.busy || shared
                          : busy || screenshots.busy || !connected
                      }
                      onClick={takeScreenshot}
                    >
                      <Camera size={14} className="shrink-0 text-ink-secondary" />
                      <span className="truncate">Take screenshot</span>
                    </Button>
                  )}
              </div>
            </div>
          )}

          {(mode === 'web' || mode === 'remote') && (
            <div className="space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
              <p className="text-xs font-medium text-ink-tertiary">View & Display</p>
              {mode === 'web' && browser && url && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-primary">Zoom</span>
                  <div className="inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l1 p-0.5">
                    {(['out', 'reset', 'in'] as const).map((direction) => (
                      <Button
                        key={direction}
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={
                          direction === 'reset'
                            ? 'h-6 min-w-12 rounded-[var(--radius-inner)] px-2 font-mono text-micro font-medium text-ink-primary'
                            : 'h-6 w-6 rounded-[var(--radius-inner)] px-0 text-sm text-ink-secondary hover:text-ink-primary'
                        }
                        aria-label={
                          direction === 'out'
                            ? 'Zoom out'
                            : direction === 'in'
                              ? 'Zoom in'
                              : 'Reset zoom'
                        }
                        disabled={
                          busy ||
                          (direction === 'out' && zoomFactor <= 0.25) ||
                          (direction === 'in' && zoomFactor >= 5)
                        }
                        onClick={() =>
                          void act(async () => {
                            const result = await browser({
                              action: 'zoom',
                              key: browserKey,
                              direction,
                            })
                            if (result?.zoomFactor !== undefined) setZoomFactor(result.zoomFactor)
                          })
                        }
                      >
                        {direction === 'out'
                          ? '−'
                          : direction === 'in'
                            ? '+'
                            : `${Math.round(zoomFactor * 100)}%`}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <label
                  className="block text-micro font-medium text-ink-secondary"
                  htmlFor={`${controlsId}-viewport`}
                >
                  Viewport
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="studio-browser-select min-w-0 flex-1">
                    <Select
                      value={preset}
                      onValueChange={(value) => {
                        setPreset(value)
                        setOptionsOpen(false)
                      }}
                    >
                      <SelectTrigger id={`${controlsId}-viewport`} aria-label="Viewport">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="z-[80]">
                        {previewPresets.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0 gap-1.5 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-secondary hover:text-ink-primary"
                    disabled={preset === 'fill'}
                    onClick={() => {
                      setLandscape((v) => !v)
                      setOptionsOpen(false)
                    }}
                  >
                    <Rotate3D size={14} /> Rotate
                  </Button>
                </div>
                {(preset === 'phone' || preset === 'tablet') && (
                  <div className="flex items-center justify-between gap-2 pt-1 text-xs text-ink-primary">
                    <span>Device safe area</span>
                    <Toggle
                      label="Simulate device safe area"
                      checked={safeArea}
                      onChange={setSafeArea}
                    />
                  </div>
                )}
              </div>
              {!!splitCandidates.length && (
                <details className="studio-browser-disclosure border-t border-border-hairline pt-2">
                  <summary className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-inner)] px-1 py-1 text-xs font-medium text-ink-primary hover:bg-control-hover">
                    <Columns2 size={14} className="shrink-0 text-ink-secondary" />
                    <span className="flex-1">Split view</span>
                    <ChevronDown
                      size={13}
                      className="studio-browser-disclosure-chevron shrink-0 text-ink-tertiary"
                      aria-hidden="true"
                    />
                  </summary>
                  <p className="px-1 pt-1 text-micro text-ink-tertiary">
                    Keep this page on the left. Choose a tab for the right.
                  </p>
                  <div className="mt-1.5 space-y-0.5">
                    {splitCandidates.map((tab) => (
                      <Popover.Close asChild key={tab.id}>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="flex h-7 w-full justify-start rounded-[var(--radius-inner)] px-2 text-xs text-ink-secondary hover:text-ink-primary"
                          title={tab.url}
                          aria-label={'Split with ' + tab.url}
                          onClick={() => splitWith(tab)}
                        >
                          <span className="truncate">{tab.title || tab.url}</span>
                        </Button>
                      </Popover.Close>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {(shared || mode === 'remote' || browser) && (
            <div className="space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-3">
              <p className="text-xs font-medium text-ink-tertiary">Browser & Tabs</p>
              {shared && (
                <div
                  className="flex items-center gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1/70 px-2.5 py-1.5 text-xs text-ink-secondary"
                  title="Location stays with this tab. Open another tab to use a different computer."
                >
                  <Monitor size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
                  <span className="truncate">
                    {mode === 'web'
                      ? 'Local · this computer'
                      : `Remote · ${selectedRuntime ? runtimeComputerName(selectedRuntime) : 'Unavailable computer'}`}
                  </span>
                </div>
              )}
              {(mode === 'remote' || browser) && (
                <div className="space-y-1.5 text-xs">
                  <label
                    htmlFor={`${controlsId}-profile`}
                    className="block text-micro font-medium text-ink-secondary"
                  >
                    Browser profile
                  </label>
                  <div className="flex items-center gap-2">
                    <span
                      className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary"
                      aria-hidden="true"
                    >
                      {isPrivateBrowserProfile(profileId)
                        ? '🔒'
                        : tabProfiles.find(({ id }) => id === profileId)?.emoji || (
                            <UserRound size={15} />
                          )}
                    </span>
                    <div className="studio-browser-select min-w-0 flex-1">
                      <Select
                        value={profileId}
                        disabled={
                          busy ||
                          isPrivateBrowserProfile(profileId) ||
                          (mode === 'remote' && (!remoteProfiles.profiles || !remoteConnected))
                        }
                        onValueChange={changeProfile}
                      >
                        <SelectTrigger
                          id={`${controlsId}-profile`}
                          aria-label="Profile for this tab"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="z-[80]">
                          {!tabProfiles.some((profile) => profile.id === profileId) &&
                            profileId && (
                              <SelectItem value={profileId} disabled>
                                {isPrivateBrowserProfile(profileId)
                                  ? 'Private · temporary'
                                  : mode === 'remote' && !remoteProfiles.profiles
                                    ? 'Loading remote profiles…'
                                    : 'Unavailable profile'}
                              </SelectItem>
                            )}
                          {tabProfiles.map((profile) => (
                            <SelectItem key={profile.id} value={profile.id}>
                              {profile.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {threadPreview && browser && mode === 'web' && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button
                        type="button"
                        variant={agentAccess ? 'secondary' : 'outline'}
                        size="sm"
                        className="h-7 px-2 text-xs"
                        aria-pressed={agentAccess}
                        onClick={() =>
                          updateAppPreferences({
                            browserAgentAccess: {
                              ...preferences.browserAgentAccess,
                              [scope]: !agentAccess,
                            },
                          })
                        }
                      >
                        Agent browser access
                      </Button>
                      {agentAccess && history.cdp && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          title={
                            (localOverview?.snapshot?.desktopBrowserConsoleDeltaSupported ||
                              snapshot?.desktopBrowserConsoleDeltaSupported) &&
                            (localOverview?.snapshot?.desktopBrowserFocusOriginSupported ||
                              snapshot?.desktopBrowserFocusOriginSupported)
                              ? 'CDP bridge with console deltas and focused-frame origin fencing'
                              : 'Legacy CDP bridge (update runtime for console deltas and origin fencing)'
                          }
                          onClick={() =>
                            void copyTextToClipboard(history.cdp ?? '').catch((cause) =>
                              setError(String(cause)),
                            )
                          }
                        >
                          Copy CDP
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {shared && (
                <>
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${controlsId}-links`}
                      className="block text-micro font-medium text-ink-secondary"
                    >
                      Open links in
                    </label>
                    <div className="studio-browser-select studio-browser-select-leading">
                      <Link size={14} aria-hidden="true" />
                      <Select
                        value={preferences.browserLinkOpening ?? 'preview'}
                        onValueChange={(value) =>
                          updateAppPreferences({
                            browserLinkOpening: value === 'tab' ? 'tab' : 'preview',
                          })
                        }
                      >
                        <SelectTrigger id={`${controlsId}-links`} aria-label="Open links in">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="z-[80]">
                          <SelectItem value="preview">Link preview</SelectItem>
                          <SelectItem value="tab">New tab</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-1 border-t border-border-hairline pt-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-primary">
                      <span>Order tabs by activity</span>
                      <Toggle
                        label="Order tabs by activity"
                        checked={sortByActivity}
                        onChange={(checked) =>
                          updateAppPreferences({ browserSortByActivity: checked })
                        }
                      />
                    </div>
                    <p className="text-micro leading-snug text-ink-tertiary">
                      Pinned tabs always keep their manual order. Turn this off to drag other tabs
                      into order.
                    </p>
                  </div>
                  <div className="space-y-2 border-t border-border-hairline pt-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-primary">
                      <span>{uiText('Nested tabs')}</span>
                      <Toggle
                        label={uiText('Nested tabs')}
                        checked={nestedTabsEnabled}
                        onChange={(checked) =>
                          updateAppPreferences({ browserNestedTabsEnabled: checked })
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-primary">
                      <span>{uiText('Tab groups')}</span>
                      <Toggle
                        label={uiText('Tab groups')}
                        checked={tabGroupsEnabled}
                        onChange={(checked) =>
                          updateAppPreferences({ browserTabGroupsEnabled: checked })
                        }
                      />
                    </div>
                  </div>
                  {tabGroupsEnabled && (
                    <Popover.Close asChild>
                      <Button
                        type="button"
                        className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setGroupsInitialName(undefined)
                          setGroupsOpen(true)
                        }}
                      >
                        <Layers size={14} className="shrink-0 text-ink-secondary" />
                        Organize tabs
                      </Button>
                    </Popover.Close>
                  )}
                  {standalone && (
                    <Popover.Close asChild>
                      <Button
                        type="button"
                        className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSectionsOpen(true)}
                      >
                        <ArrowUpDown size={14} className="shrink-0 text-ink-secondary" />
                        {uiText('Organize sections')}
                      </Button>
                    </Popover.Close>
                  )}
                </>
              )}
            </div>
          )}

          {((mode === 'web' && browser && url) || (!browser && url)) && (
            <div className="space-y-0.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-1.5">
              <p className="px-2 pb-1 pt-1 text-xs font-medium text-ink-tertiary">
                Open Externally
              </p>
              {mode === 'web' && browser && url && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                    onClick={() =>
                      void act(() =>
                        browser({ action: 'external', key: browserKey, url: history.url || url }),
                      )
                    }
                  >
                    <ExternalLink size={14} className="shrink-0 text-ink-secondary" />
                    <span className="truncate">Open in default browser</span>
                  </Button>
                  {shared &&
                    !isPrivateBrowserProfile(profileId) &&
                    websiteOrigin &&
                    (['browser', 'app'] as const).map((launchMode) => (
                      <Button
                        key={launchMode}
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                        onClick={() =>
                          void act(async () => {
                            await browser({
                              action: 'open-chrome',
                              key: browserKey,
                              mode: launchMode,
                            })
                            setOptionsOpen(false)
                          })
                        }
                      >
                        <ExternalLink size={14} className="shrink-0 text-ink-secondary" />
                        <span className="truncate">
                          {launchMode === 'app'
                            ? 'Open as Chrome app window'
                            : 'Open in separate Chrome profile'}
                        </span>
                      </Button>
                    ))}
                </>
              )}
              {!browser && url && (
                <a
                  aria-label="Open preview externally"
                  href={history.url || url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-8 items-center gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                >
                  <ExternalLink size={14} className="shrink-0 text-ink-secondary" />
                  Open in default browser
                </a>
              )}
            </div>
          )}

          {(contactUrl || (shared && browser)) && (
            <div className="space-y-0.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 p-1.5">
              <p className="px-2 pb-1 pt-1 text-xs font-medium text-ink-tertiary">
                Tools & Autofill
              </p>
              {shared &&
                browser &&
                mode === 'web' &&
                websiteOrigin &&
                !isPrivateBrowserProfile(profileId) && (
                  <Popover.Close asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                      onClick={() => setAppsOpen(true)}
                    >
                      <AppWindow size={14} className="shrink-0 text-ink-secondary" />
                      Web apps
                    </Button>
                  </Popover.Close>
                )}
              {contactUrl?.startsWith('https://') && (
                <Popover.Close asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                    onClick={() =>
                      setPaymentPage({
                        key: browserKey,
                        url: contactUrl,
                        revision: pageRevision,
                      })
                    }
                  >
                    <CreditCard size={14} className="shrink-0 text-ink-secondary" />
                    Fill payment details once
                  </Button>
                </Popover.Close>
              )}
              {contactUrl && (
                <Popover.Close asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                    onClick={() =>
                      setContactPage({
                        key: browserKey,
                        url: contactUrl,
                        revision: pageRevision,
                      })
                    }
                  >
                    <UserRound size={14} className="shrink-0 text-ink-secondary" />
                    Fill contact details
                  </Button>
                </Popover.Close>
              )}
              {shared &&
                browser &&
                websiteOrigin &&
                mode === 'web' &&
                !isPrivateBrowserProfile(profileId) && (
                  <div className="space-y-0.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const result = await browser({
                            action:
                              trackedErrors === undefined
                                ? 'start-error-tracking'
                                : 'clear-error-tracking',
                            key: browserKey,
                          })
                          if (activeTabRef.current === activeTab)
                            setTracking(
                              result?.trackedErrors === undefined
                                ? undefined
                                : { key: browserKey, count: result.trackedErrors },
                            )
                        })
                      }
                    >
                      <Activity size={14} className="shrink-0 text-ink-secondary" />
                      {trackedErrors === undefined
                        ? 'Track page errors'
                        : 'Stop and clear error timeline'}
                    </Button>
                    <p className="px-2 pb-1 text-micro leading-snug text-ink-tertiary">
                      {trackedErrors === undefined
                        ? 'Count errors by second until the next document loads.'
                        : trackedErrors +
                          ' errors tracked. Open Investigate page to review the last 20 seconds with errors.'}
                    </p>
                  </div>
                )}
              {shared && browser && (
                <Popover.Close asChild>
                  <Button
                    type="button"
                    className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                    size="sm"
                    variant="ghost"
                    onClick={() => setResourcesOpen(true)}
                  >
                    <Cpu size={14} className="shrink-0 text-ink-secondary" />
                    Browser task manager
                  </Button>
                </Popover.Close>
              )}
              {shared && browser && !browserWindowId && !browserPageOnly && (
                <Popover.Close asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 rounded-[var(--radius-inner)] px-2 text-xs font-medium text-ink-primary hover:bg-control-hover"
                    onClick={() => navigateStudio({ viewId: 'updates-settings' })}
                  >
                    <Download size={14} className="shrink-0 text-ink-secondary" />
                    Studio and browser engine updates
                  </Button>
                </Popover.Close>
              )}
            </div>
          )}
          <details className="studio-browser-more-actions rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/40 px-2.5 py-2">
            <summary>
              <ChevronDown size={14} aria-hidden="true" />
              Tab & page actions
            </summary>
            <div className="studio-browser-secondary-actions">
              {mode === 'web' && browser && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start text-xs"
                  disabled={busy}
                  onClick={pickLocalFiles}
                >
                  <FolderOpen size={16} /> Open local file…
                </Button>
              )}
              {mode === 'web' && browser && url && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-full justify-start text-xs"
                  disabled={busy}
                  onClick={() => void act(() => browser({ action: 'save-pdf', key: browserKey }))}
                >
                  <FileDown size={16} /> Save as PDF…
                </Button>
              )}
              {pageActions}
              {shared && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="justify-start text-xs"
                    disabled={busy}
                    onClick={() => moveTab(selectedTab)}
                  >
                    <Check size={16} /> Settle tab
                  </Button>
                  <details className="text-xs">
                    <summary className="flex cursor-pointer items-center gap-2 rounded px-3 py-2">
                      <Clock size={16} /> Snooze tab
                    </summary>
                    {(
                      [
                        [60, 'Snooze for 1 hour'],
                        [240, 'Snooze for 4 hours'],
                        [0, 'Snooze until tomorrow'],
                      ] as const
                    ).map(([minutes, label]) => (
                      <Button
                        key={label}
                        size="sm"
                        variant="ghost"
                        className="w-full justify-start text-xs"
                        disabled={busy}
                        onClick={() =>
                          moveTab(
                            selectedTab,
                            minutes ? Date.now() + minutes * 60000 : tomorrowBrowserTabWake(),
                          )
                        }
                      >
                        {label}
                      </Button>
                    ))}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="w-full justify-start text-xs"
                      disabled={busy || selectedTab.pinned}
                      onClick={() => {
                        setOptionsOpen(false)
                        setSnoozingTab(selectedTab)
                      }}
                    >
                      Choose date and time…
                    </Button>
                  </details>
                </>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="justify-start gap-2 text-xs"
                onClick={() => {
                  togglePin(selectedTab)
                  setOptionsOpen(false)
                }}
              >
                {selectedTab.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                {selectedTab.pinned ? 'Unpin tab' : 'Pin tab'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="justify-start text-xs"
                disabled={busy || selectedTab.pinned}
                onClick={() => closeTab(selectedTab)}
              >
                <X size={16} /> Close current tab
              </Button>
              {onClose && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="justify-start text-xs"
                  onClick={onClose}
                >
                  Hide preview sidebar
                </Button>
              )}
            </div>
          </details>
        </div>
      </Popover.Content>
    </Popover.Root>
  )
  const navigationState = {
    history,
    input,
    url,
    mode,
    tabProfiles,
    websiteProfile,
    remoteOnline,
    page:
      mode === 'web'
        ? {
            ...(nativeLoad?.key === browserKey ? nativeLoad : undefined),
            agent: tabStates.find((state) => state.key === browserKey)?.agent,
          }
        : remoteTabState(selectedTab, remotePages.pages[activeTab]),
  }
  const browserOwner =
    mode === 'remote'
      ? ((shared ? selectedRuntime : runtimes.find((entry) => entry.profile.id === activeRuntimeId))
          ?.profile.name ?? 'Unavailable computer')
      : 'This device'
  const forwardOwnerId = shared ? selectedRuntime?.profile.id : activeRuntimeId
  const forwardConnection = shared ? selectedRuntime?.profile.connection : connection
  const forwardSnapshot = shared ? selectedRuntime?.snapshot : snapshot
  const remoteLoopback = mode === 'remote' && isBrowserLoopbackAddress(history.url || url)
  const browserLocation = remoteLoopback
    ? uiText('Local address on {value0}', { value0: browserOwner })
    : browserOwner
  const browserProfile = isPrivateBrowserProfile(profileId)
    ? 'Private session'
    : (websiteProfile?.name ??
      (profileId === 'default' ? 'Default profile' : 'Unavailable profile'))
  const restorePreviewOpener = () => {
    if (!selectedTab.previewOf || !previewSource) return
    // A pointer or keyboard focus on the retained toolbar returns to its page before
    // the later click, change or submit event can run a page action.
    flushSync(() => selectTab(previewSource))
  }
  const renderNavigation = (pageActions?: ReactNode, opener?: BrowserTab) => {
    const tab = opener ?? selectedTab
    const profileId = tab.profileId ?? 'default'
    const browserKey = nativeKey(tab.id)
    const mode = opener ? (opener.kind === 'web' ? 'web' : 'remote') : navigationState.mode
    const url = opener ? opener.url : navigationState.url
    const input = opener ? (openerInput ?? opener.url) : navigationState.input
    const history = opener
      ? {
          url: opener.url,
          back: previewBackground?.back ?? false,
          forward: previewBackground?.forward ?? false,
        }
      : navigationState.history
    const tabProfiles = opener?.kind === 'web' ? profiles : navigationState.tabProfiles
    const websiteProfile = opener
      ? tabProfiles.find((profile) => profile.id === profileId)
      : navigationState.websiteProfile
    const remoteOnline = opener
      ? !shared || !!runtimes.find((entry) => entry.profile.id === opener.runtimeId)?.connected
      : navigationState.remoteOnline
    const bookmarked = bookmarks.some((saved) => browserPageKey(saved) === browserPageKey(tab))
    const owner = browserTabOwner(tab, shared, store)
    // A tab outside a thread uses an internal scope as its task ID.
    const linkedThread = tab.thread?.runtimeId === owner.runtimeId ? tab.thread?.id : undefined
    const pageTaskId = threadPreview ? taskId : linkedThread
    const historyButton = (action: 'back' | 'forward') => (
      <BrowserHistoryButton
        key={`${browserKey}:${mode}:${action}`}
        direction={action}
        disabled={
          busy || !history[action] || (mode === 'remote' ? !remoteOnline : !browser || !url)
        }
        navigate={() => {
          if (mode === 'remote') remote.current?.input({ type: action })
          else if (browser) void act(() => browser({ action, key: browserKey }))
        }}
        loadHistory={async () =>
          mode === 'remote'
            ? navigationState.history.navigationHistory
            : (await browser?.({ action: 'navigation-history', key: browserKey }))
                ?.navigationHistory
        }
        jump={async (entry) => {
          if (mode === 'remote')
            remote.current?.input({ type: 'navigate-history', id: entry.id, url: entry.url })
          else
            await browser?.({
              action: 'navigate-history',
              key: browserKey,
              id: entry.id,
              url: entry.url,
            })
        }}
      />
    )
    const homeControl = tab.pinned && tab.homeUrl && (
      <IconButton
        label="Return to tab home"
        type="button"
        className="shrink-0"
        disabled={busy}
        onClick={() => returnHome(tab)}
      >
        <Home size={15} />
      </IconButton>
    )
    const siteInformation = /^https?:/.test(history.url || url) ? (
      mode === 'web' ? (
        <BrowserSiteControls
          triggerRef={opener ? undefined : siteInfoTrigger}
          key={`${browserKey}:${history.url || url}`}
          documentRevision={opener ? 0 : pageRevision}
          tabKey={browserKey}
          url={history.url || url}
          zoomFactor={zoomFactor}
          onResetZoom={() =>
            void act(async () => {
              if (!browser) return
              const result = await browser({ action: 'zoom', key: browserKey, direction: 'reset' })
              if (result?.zoomFactor !== undefined) setZoomFactor(result.zoomFactor)
            })
          }
          onHardReload={() => void reloadNativePage(browserKey, { hard: true })}
          onToggleAlwaysMute={(_origin, muted) =>
            void browser?.({ action: 'set-audio-muted', key: browserKey, muted }).catch(() => {})
          }
          profileName={
            profiles.find((profile) => profile.id === profileId)?.name ??
            (isPrivateBrowserProfile(profileId) ? 'Private' : 'Unavailable profile')
          }
        />
      ) : !opener && mode === 'remote' ? (
        <IconButton
          type="button"
          label="Website certificate"
          disabled={!remoteOnline}
          className="size-8 shrink-0"
          onClick={() => remote.current?.certificate()}
        >
          <Globe2 size={15} />
        </IconButton>
      ) : undefined
    ) : undefined
    const secondaryControls = (
      <>
        {mode === 'web' && browser && url && Math.round(zoomFactor * 100) !== 100 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Zoom ${Math.round(zoomFactor * 100)}%, click to reset to 100%`}
            title={`Zoom ${Math.round(zoomFactor * 100)}% · Click to reset to 100%`}
            disabled={busy}
            className="h-6 shrink-0 rounded-full border border-border-hairline bg-surface-l2 px-2 font-mono text-micro tabular-nums text-ink-secondary hover:bg-surface-l3 hover:text-ink-primary"
            onClick={() =>
              void act(async () => {
                const result = await browser({
                  action: 'zoom',
                  key: browserKey,
                  direction: 'reset',
                })
                if (result?.zoomFactor !== undefined) setZoomFactor(result.zoomFactor)
              })
            }
          >
            {Math.round(zoomFactor * 100)}%
          </Button>
        )}
        {mode === 'remote' && (
          <IconButton
            type="button"
            label="Keyboard"
            className="shrink-0"
            disabled={!remoteOnline}
            onClick={() => remote.current?.keyboard()}
          >
            <Keyboard size={16} />
          </IconButton>
        )}
        {shared && (
          <IconButton
            type="button"
            label={bookmarked ? 'Remove bookmark' : 'Bookmark page'}
            className="shrink-0"
            disabled={!tab.url || !restorableTab(tab)}
            aria-pressed={bookmarked}
            onClick={toggleBookmark}
          >
            <Star size={15} fill={bookmarked ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {shared && mode === 'web' && browser && (
          <BrowserDownloadsPanel key={profileId} profileId={profileId} tabKey={browserKey} />
        )}
        {mode === 'web' && !isPrivateBrowserProfile(profileId) && (
          <BrowserExtensions
            key={`${profileId}:${browserKey}`}
            profileId={profileId}
            tabKey={browserKey}
            hasPage={!!url}
            profileName={
              profiles.find((profile) => profile.id === profileId)?.name ?? 'Unavailable profile'
            }
            pageUrl={history.url || url}
            onBrowseStore={() => newTab('https://chromewebstore.google.com/', 'web', profileId)}
          />
        )}
        {(shared || paneScope) && !browserPageOnly && (
          <>
            <IconButton
              type="button"
              label="Thread for this tab"
              aria-pressed={tabThreadOpen(tab)}
              onClick={() => setTabThreadOpen(tab.id, !tabThreadOpen(tab))}
            >
              <MessageSquare size={15} />
            </IconButton>
            {shared && (
              <IconButton
                type="button"
                label="Customize website"
                disabled={!websiteOrigin || !websiteProfile || isPrivateBrowserProfile(profileId)}
                onClick={customizeWebsite}
              >
                <Paintbrush size={15} />
              </IconButton>
            )}
          </>
        )}
        {threadPreview && mode !== 'devices' && (
          <BrowserElementFeedback
            key={`${activeRuntimeId}:${taskId}:${browserKey}:${mode}`}
            taskId={taskId}
            enabled={!!url && connected && (mode === 'web' ? !!browser : remoteOnline)}
            capture={async () => {
              if (mode === 'web' && browser) {
                const result = await browser({ action: 'element-snapshot', key: browserKey })
                if (!result?.elementCapture)
                  throw new Error(
                    'Element selection is unavailable. Update the desktop app and try again.',
                  )
                return result.elementCapture
              }
              return tabRequest(
                '/api/previews/browser/element-snapshot',
                { taskId, tabId: activeTab, profileId },
                browserElementCaptureSchema,
              )
            }}
            inspect={async (point) => {
              if (mode === 'web' && browser) {
                const result = await browser({
                  action: 'element-inspect',
                  key: browserKey,
                  ...point,
                })
                if (!result?.element)
                  throw new Error('The selected element is unavailable. Capture the page again.')
                return result.element
              }
              return (
                await tabRequest(
                  '/api/previews/browser/element-inspect',
                  { taskId, tabId: activeTab, profileId, ...point },
                  browserElementResultSchema,
                )
              ).element
            }}
          />
        )}
        {mode !== 'devices' && (
          <>
            <BugCapsuleAction
              key={`capsule:${owner.runtimeId}:${taskId}:${browserKey}`}
              owner={owner}
              taskId={pageTaskId}
              url={history.url || url}
              enabled={!!url && owner.connected}
              describePage={
                browser &&
                mode === 'web' &&
                /^https?:/.test(history.url || url) &&
                !isPrivateBrowserProfile(profileId)
                  ? async () => {
                      const report = await browser({
                        action: 'browser-investigation',
                        key: browserKey,
                      })
                      if (!report?.health)
                        throw new Error('The page changed or is unavailable. Try again.')
                      return investigationDraft(report.url, report.health)
                    }
                  : undefined
              }
              onChooseThread={
                threadPreview || browserPageOnly ? undefined : () => setTabThreadOpen(tab.id, true)
              }
            />
            <ProtocolCaptureAction
              key={`proto:${owner.runtimeId}:${taskId}:${browserKey}`}
              owner={owner}
              taskId={pageTaskId}
              url={history.url || url}
              enabled={!!url && owner.connected}
            />
          </>
        )}
      </>
    )
    const page = opener ? undefined : navigationState.page
    const canStopRemotePage = (shared ? selectedRuntime?.snapshot : snapshot)
      ?.browserLivelinessSupported
    const reloadControl = (
      <BrowserReloadButton
        label={
          mode !== 'remote' || remoteOnline
            ? uiText('Reload')
            : endedTab === tab.id
              ? uiText('Open URL in a new session')
              : uiText('Reconnect')
        }
        loading={page?.loading === true}
        disabled={busy || (mode !== 'remote' && !url)}
        hardReload={mode === 'web' && !!browser}
        onReload={(options) => {
          if (mode === 'remote') {
            if (remoteOnline) remote.current?.input({ type: 'reload' })
            else remote.current?.reconnect()
          } else if (!opener && failedLoad) retryLoad()
          else if (browser) void reloadNativePage(browserKey, options)
          else setReload((value) => value + 1)
        }}
        onStop={
          mode === 'web'
            ? () => void stopNativePage().catch((cause) => setError(String(cause)))
            : canStopRemotePage
              ? () => remote.current?.input({ type: 'stop' })
              : undefined
        }
      />
    )
    return (
      <BrowserToolbar
        className={addressInPaneHeader ? 'studio-pane-header' : undefined}
        aria-label={
          !opener && selectedTab.previewOf ? 'Link preview navigation' : 'Browser navigation'
        }
        onPointerDownCapture={opener ? restorePreviewOpener : undefined}
        data-browser-opener-toolbar={opener ? nativeKey(selectedTab.id) : undefined}
        onFocusCapture={opener ? restorePreviewOpener : undefined}
        onSubmit={(event) => {
          event.preventDefault()
          navigate()
        }}
      >
        {(compact) => (
          <>
            {addressInPaneHeader && !compact && homeControl}
            {historyButton('back')}
            {!compact && historyButton('forward')}
            {!addressInPaneHeader && reloadControl}
            {!addressInPaneHeader && !compact && homeControl}
            <div className="studio-browser-address relative z-20 flex min-w-0 items-center">
              <BrowserAddressInput
                value={input}
                siteInfo={!compact && siteInformation ? siteInformation : undefined}
                search={
                  (websiteProfile ?? tabProfiles.find((profile) => profile.id === 'default'))
                    ?.search
                }
                customBangs={preferences.browserSearchBangs}
                onManageBangs={() => navigateStudio({ viewId: 'browser-settings' })}
                onNavigate={(target, openInNewTab) => {
                  if (openInNewTab && !externalAppHandoffUrl(target))
                    newTab(target, selectedTab.kind, selectedTab.profileId, selectedTab.runtimeId)
                  else navigate(target)
                }}
                onChange={setInput}
                inputRef={opener ? openerAddressField : addressField}
                label={!opener && selectedTab.previewOf ? 'Link preview URL' : 'Preview URL'}
                disabled={mode === 'remote' && !remoteOnline}
                shared={shared}
                tabs={tabs}
                bookmarks={bookmarks}
                visits={visits}
                profileId={profileId}
                onChoose={(tab, openInNewTab) => {
                  if (openInNewTab)
                    newTab(tab.url, selectedTab.kind, selectedTab.profileId, selectedTab.runtimeId)
                  else navigate(tab.url)
                }}
                onEditing={onAddressEditing}
                copyUrl={
                  <BrowserCopyUrlButton
                    url={input}
                    title={selectedTab.title || ('title' in history ? history.title : '')}
                    onError={setError}
                  />
                }
              />
              {!compact && (
                <IconButton
                  label="Go to address"
                  type="submit"
                  className="size-8 shrink-0 rounded-full [@media(pointer:coarse)]:size-11"
                  disabled={!input.trim() || busy || (mode === 'remote' && !remoteOnline)}
                >
                  <ArrowUpRight size={14} />
                </IconButton>
              )}
              {!compact && (mode === 'remote' || browser) && (
                <Select
                  value={profileId}
                  disabled={
                    busy ||
                    isPrivateBrowserProfile(profileId) ||
                    (mode === 'remote' && (!remoteProfiles.profiles || !remoteConnected))
                  }
                  onValueChange={changeProfile}
                >
                  <SelectTrigger
                    aria-label="Switch browser profile"
                    title={`Browser profile: ${isPrivateBrowserProfile(profileId) ? 'Private · temporary' : (websiteProfile?.name ?? 'Unavailable profile')}`}
                    className="studio-browser-address-profile aspect-square h-[calc(100%-4px)] w-auto shrink-0 justify-center rounded-full border-0 p-0 text-xs leading-none text-foreground shadow-none [&>svg:last-child]:hidden"
                  >
                    <span aria-hidden="true">
                      {isPrivateBrowserProfile(profileId)
                        ? '🔒'
                        : websiteProfile?.emoji || <UserRound size={13} />}
                    </span>
                  </SelectTrigger>
                  <SelectContent className="z-[80]">
                    {!tabProfiles.some((profile) => profile.id === profileId) && profileId && (
                      <SelectItem value={profileId} disabled>
                        {isPrivateBrowserProfile(profileId)
                          ? 'Private · temporary'
                          : 'Unavailable profile'}
                      </SelectItem>
                    )}
                    {tabProfiles.map((profile) => (
                      <SelectItem key={profile.id} value={profile.id}>
                        {profile.emoji ? `${profile.emoji} ` : ''}
                        {profile.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            {addressInPaneHeader && (
              <>
                <span className="studio-pane-shoulder" aria-hidden="true" />
                {reloadControl}
              </>
            )}
            {!compact && page?.agent && <BrowserAgentIndicator />}
            {!compact &&
              Boolean(snapshot?.browserTakeoverSupported) &&
              (() => {
                const takeoverResourceId = taskId ?? selectedTab?.id
                if (!takeoverResourceId) return null
                const isTakenOver = Boolean(
                  snapshot?.browserTakeovers?.some(
                    (entry) =>
                      entry.resourceId === takeoverResourceId ||
                      (selectedTab?.id && entry.resourceId === selectedTab.id),
                  ),
                )
                if (!page?.agent && !isTakenOver) return null
                return (
                  <BrowserTakeoverButton
                    resourceId={takeoverResourceId}
                    supported={Boolean(snapshot?.browserTakeoverSupported)}
                    active={isTakenOver}
                    request={request}
                  />
                )
              })()}
            {!compact && webMcpTools.length > 0 && (
              <WebMcpToolsBadge
                supported={Boolean(snapshot?.browserWebMcpSupported)}
                tools={webMcpTools}
              />
            )}
            {!compact && secondaryControls}
            {browserOptions(
              pageActions,
              compact && (
                <>
                  {historyButton('forward')}
                  {homeControl}
                  {mode === 'web' && siteInformation}
                  {secondaryControls}
                </>
              ),
            )}
            {shared && !browserPageOnly && (
              <span className="hidden shrink-0 md:inline-flex">
                <PaneAddMenu
                  label="Workspace tools"
                  icon={<PanelRight size={15} />}
                  addable={[]}
                  actions={[
                    {
                      label: 'Thread for this tab',
                      onSelect: () => setTabThreadOpen(tab.id, true),
                    },
                  ]}
                  onDevTools={browser && mode === 'web' && url ? openDevTools : undefined}
                />
              </span>
            )}
            <BrowserLoadProgress
              key={browserKey}
              loading={page?.loading === true}
              progress={page?.loadProgress}
            />
          </>
        )}
      </BrowserToolbar>
    )
  }
  const navigation = (opener?: BrowserTab) =>
    shared ? (
      <SharedBrowserActions
        comparisonProfile={
          mode === 'web' && !opener && !isPrivateBrowserProfile(profileId) ? profileId : undefined
        }
        tabKey={opener ? nativeKey(opener.id) : browserKey}
        url={opener?.url ?? (history.url || url)}
        title={opener?.title ?? history.title}
        investigate={
          !opener &&
          mode === 'web' &&
          browser &&
          websiteOrigin &&
          !isPrivateBrowserProfile(profileId)
            ? async () => {
                const report = await browser({ action: 'browser-investigation', key: browserKey })
                if (
                  activeTabRef.current !== activeTab ||
                  !report?.health ||
                  !report.image ||
                  (report.url !== pageNavigation.current.history.url &&
                    report.url !== selectedTab.url)
                )
                  throw new Error('The page changed or is unavailable. Try again.')
                const draft = investigationDraft(report.url, report.health)
                return {
                  url: new URL(report.url).origin,
                  title: 'Browser investigation',
                  investigation: true,
                  text: draft,
                  draft,
                  image: report.image,
                }
              }
            : undefined
        }
        enabled={!opener && !!url && (mode === 'web' ? !!browser : remoteOnline)}
        capture={async () => {
          if (mode === 'web' && browser) {
            const value = await browser({ action: 'selection', key: browserKey })
            if (!value)
              throw new Error('Browser tab is unavailable. Update the desktop app if needed.')
            return { text: value.selection ?? '', url: value.url, title: value.title ?? '' }
          }
          return tabRequest(
            '/api/previews/browser/selection',
            { taskId, tabId: activeTab, profileId },
            browserSelectionSchema,
          )
        }}
      >
        {(actions) => renderNavigation(browserPageOnly ? undefined : actions, opener)}
      </SharedBrowserActions>
    ) : (
      renderNavigation(undefined, opener)
    )
  if (mode === 'devices' && liveDevice)
    return (
      <section
        className={
          expanded
            ? 'fixed inset-0 z-50 flex flex-col bg-background'
            : 'flex h-full min-h-0 flex-col'
        }
      >
        <header className="relative z-10 flex shrink-0 items-center gap-2 border-b px-2 py-1.5">
          <IconButton
            label="Back to devices"
            className="size-7"
            onClick={() => {
              setLiveDevice(undefined)
              setExpanded(false)
            }}
          >
            <ArrowLeft size={15} />
          </IconButton>
          <Smartphone size={14} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-xs font-medium">{liveDevice.name}</span>
          {!standaloneDevices && (
            <DeviceDeployment key={liveDevice.id} taskId={taskId} device={liveDevice} />
          )}
          <PhysicalControls taskId={taskId} device={liveDevice} />
          <IconButton
            label={expanded ? 'Exit expanded view' : 'Expand preview'}
            className="size-7"
            aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </IconButton>
          {onClose && (
            <IconButton label="Hide preview sidebar" className="size-7 shrink-0" onClick={onClose}>
              <PanelRightClose size={15} />
            </IconButton>
          )}
        </header>
        <RemoteBrowser
          key={`${scope}:${liveDevice.id}`}
          taskId={taskId}
          deviceId={liveDevice.id}
          onScreenshot={
            standaloneDevices
              ? (image) => {
                  if (!image.startsWith('data:image/png;base64,')) return
                  const anchor = document.createElement('a')
                  anchor.href = image
                  anchor.download = 'device-screenshot.png'
                  anchor.click()
                }
              : undefined
          }
        />
      </section>
    )
  const hasPage =
    mode !== 'devices' && (!!url || !!selectedTab?.remoteTargetId) && !selectedTab.detached
  const activeThemeColor =
    hasPage && paneVisible ? normalizeBrowserThemeColor(history.themeColor) : null
  const activeThemeTone = activeThemeColor ? browserThemeColorTone(activeThemeColor) : undefined
  const activeHeaderThemeStyle = activeThemeColor
    ? ({ '--studio-browser-theme-color': activeThemeColor } as CSSProperties)
    : undefined
  return (
    <BrowserLayout
      standalone={standalone}
      devices={initialMode === 'devices'}
      hasPage={hasPage}
      themeColor={activeThemeColor}
      themeTone={activeThemeTone}
      fileDrop={
        browser && initialMode !== 'devices'
          ? {
              active: fileDropActive,
              onDragEnter: handleFileDragEnter,
              onDragOver: handleFileDragOver,
              onDragLeave: handleFileDragLeave,
              onDrop: handleFileDrop,
            }
          : undefined
      }
      header={
        <>
          {!shared && !workspaceControl && initialMode !== 'devices' && regularTabs.length > 1 && (
            <div
              role="tablist"
              aria-label="Browser tabs"
              className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-sidebar/60 px-2 pt-2 pb-1"
            >
              {regularTabs.map((tab) => (
                <div
                  key={tab.id}
                  className={`flex min-w-0 shrink-0 items-center rounded-lg border ${activeTab === tab.id ? 'border-border/60 bg-background shadow-sm' : 'border-transparent'}`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    tabIndex={activeTab === tab.id ? 0 : -1}
                    className={`max-w-44 truncate rounded-lg px-2.5 py-2 text-xs ${activeTab === tab.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                    onKeyDown={(event) => {
                      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                      event.preventDefault()
                      const index =
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? regularTabs.length - 1
                            : (regularTabs.indexOf(tab) +
                                (event.key === 'ArrowRight' ? 1 : -1) +
                                regularTabs.length) %
                              regularTabs.length
                      selectTab(regularTabs[index])
                      const target = event.currentTarget
                        .closest('[role="tablist"]')
                        ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]
                      target?.focus({ preventScroll: true })
                      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                    }}
                    title={`${tab.kind === 'remote' ? 'Remote · ' : ''}${tab.url || 'New tab'}`}
                    onClick={() => selectTab(tab)}
                  >
                    {tab.pinned && (
                      <Pin size={12} aria-label="Pinned tab" className="mr-1 inline-block" />
                    )}
                    {tab.kind === 'remote' && (
                      <MonitorUp
                        size={12}
                        aria-label="Remote tab"
                        className="mr-1.5 inline-block shrink-0 text-muted-foreground"
                      />
                    )}
                    {tab.title ||
                      tab.url.replace(/^https?:\/\//, '') ||
                      (tab.kind === 'remote' ? 'Remote tab' : 'New tab')}
                  </button>
                  {!tab.pinned && (
                    <IconButton
                      label={`Close tab ${tab.title || tab.url || 'New tab'}`}
                      className="size-6"
                      disabled={busy}
                      onClick={() => closeTab(tab)}
                    >
                      <X size={12} />
                    </IconButton>
                  )}
                </div>
              ))}
            </div>
          )}
          {initialMode === 'devices' && onClose && (
            <div className="studio-thread-tools-header flex h-12 shrink-0 items-center gap-2 border-b border-border-hairline px-3 text-xs">
              <span className="inline-flex flex-1 items-center gap-2 font-medium">
                <Smartphone size={16} className="text-muted-foreground" aria-hidden /> Devices
              </span>
              <IconButton
                label="Hide preview sidebar"
                className="size-7 shrink-0"
                onClick={onClose}
              >
                <X size={14} />
              </IconButton>
            </div>
          )}
          {(mode === 'web' || mode === 'remote') &&
            (shared
              ? paneVisible && (
                  <HeaderContent>
                    <header
                      className="studio-browser-header @container/browser"
                      data-window-edge
                      data-window-right-edge
                      data-browser-theme-tone={activeThemeTone}
                      style={activeHeaderThemeStyle}
                    >
                      {navigation(selectedTab.previewOf ? previewSource : undefined)}
                    </header>
                  </HeaderContent>
                )
              : navigation(selectedTab.previewOf ? previewSource : undefined))}
        </>
      }
      threadPanel={
        (shared || paneScope) &&
        !browserPageOnly &&
        mode !== 'devices' &&
        tabThreadOpen(selectedTab) ? (
          <BrowserThreadPanel
            key={selectedTab.id}
            runtimeId={tabRuntimeId}
            thread={selectedTab.thread}
            onThread={(thread) => {
              if (!tabRuntimeId || thread.runtimeId !== tabRuntimeId) {
                setError('Choose a thread on this tab’s computer.')
                return
              }
              setTabs((previous) =>
                previous.map((tab) => (tab.id === activeTab ? { ...tab, thread } : tab)),
              )
            }}
            onClose={() => setTabThreadOpen(selectedTab.id, false)}
            onBrowser={(target) =>
              newTab(target, selectedTab.kind, profileId, selectedTab.runtimeId)
            }
            insert={customizationInsert?.tabId === activeTab ? customizationInsert : null}
            onInserted={() => setCustomizationInsert(null)}
            websiteOrigin={
              websiteProfile && !isPrivateBrowserProfile(profileId) ? websiteOrigin : undefined
            }
            onProposal={(proposal) => setCustomization(proposal)}
          />
        ) : undefined
      }
      editor={
        !browserPageOnly &&
        customization && (
          <WebsiteCustomizationEditor
            key={`${activeTab}:${profileId}:${customization.origin}:${customization.css}:${customization.script}`}
            website={customization}
            profileName={websiteProfile?.name ?? profileId}
            onClose={() => setCustomization(null)}
            onSave={saveWebsiteCustomization}
            onAgent={customizeWithAgent}
          />
        )
      }
      preview={
        selectedTab.previewOf
          ? {
              key: browserKey,
              title: selectedTab.url.replace(/^https?:\/\//, '').split('/')[0] || 'Link',
              placement: previewPlacement,
              background: previewBackground,
              backgroundRef: previewSlot,
              onPlacementChange: (placement) =>
                placement === 'inline'
                  ? void dismissPreviewTab(selectedTab)
                  : setPreviewPlacement(placement),
              onClose: () => void dismissPreviewTab(selectedTab),
              promoteLabel: browserPageOnly ? 'Open in another window' : 'Open in new tab',
              onReturnToOpener: () => void dismissPreviewTab(selectedTab, previewBackground?.tabId),
              onPromote: () =>
                setTabs((previous) =>
                  previous.map((tab) => {
                    if (tab.id !== activeTab) return tab
                    if (browserPageOnly) return { ...tab, pendingWindow: true }
                    const opener = nestedTabsEnabledRef.current
                      ? previous.find((item) => item.id === tab.previewOf)
                      : undefined
                    const canNest =
                      !!opener &&
                      isNestableBrowserTab(opener) &&
                      isPrivateBrowserProfile(opener.profileId) ===
                        isPrivateBrowserProfile(tab.profileId)
                    const inheritedGroupName =
                      canNest &&
                      opener &&
                      isGroupableBrowserTabItem(opener) &&
                      !isPrivateBrowserProfile(tab.profileId)
                        ? opener.groupName
                        : undefined
                    return {
                      ...tab,
                      previewOf: undefined,
                      ...(canNest && opener ? { parentTabId: opener.id } : {}),
                      ...(inheritedGroupName
                        ? {
                            groupName: inheritedGroupName,
                            groupColor: opener?.groupColor ?? 'blue',
                          }
                        : {}),
                    }
                  }),
                ),
            }
          : undefined
      }
      sidebar={
        standalone ? (
          <ResizableSidebar
            preference="browserSidebarWidth"
            side="left"
            label="Browser tabs"
            maxFraction={0.36}
            maxWidth={480}
            aria-label="Recent browser tabs"
            className="studio-navigation-sidebar flex min-h-0 shrink-0 flex-col"
          >
            <SidebarHeader enabled={!browserWindowId} />
            <div
              className="studio-browser-sidebar studio-overview-pane flex min-h-0 flex-1 flex-col overflow-hidden"
              onKeyDown={onTabKeyDown}
              data-tab-density={tabDensity}
            >
              <div className="studio-browser-sidebar-library studio-sidebar-controls shrink-0 p-2">
                <div className="studio-browser-library flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Bookmarks"
                    title="Bookmarks"
                    className="studio-browser-library-button h-7 min-w-0 gap-1 rounded-lg text-xs text-foreground/80 hover:bg-accent hover:text-foreground"
                    onClick={() => setLibraryView('bookmarks')}
                  >
                    <BookOpen size={13} className="shrink-0" />
                    <span className="studio-browser-library-label min-w-0 truncate">Bookmarks</span>
                  </Button>
                  {newTabMenu}
                  <div className="studio-thread-toolbar flex shrink-0 items-center gap-0.5 [&_button]:size-7 [&_button]:text-muted-foreground [&_button:hover]:text-foreground">
                    <BrowserSectionsDialog
                      open={sectionsOpen}
                      onOpenChange={setSectionsOpen}
                      suggestions={browserFilterSuggestions}
                    />
                    <DensityMenu label={uiText('Tab density')} />
                    <WorkspaceRowLayoutSettings
                      initialKind="website"
                      compact
                      tabs={tabs}
                      activeTabId={activeTab}
                    />
                  </div>
                </div>
                {tabs.length > 3 && (
                  <div className="mt-1.5">
                    <SearchField
                      aria-label="Filter browser tabs"
                      placeholder="Filter tabs…"
                      value={tabSearch}
                      onValueChange={setTabSearch}
                      className="h-7 rounded-[var(--radius-control)] border-border-hairline bg-surface-inset text-xs md:text-xs"
                    />
                  </div>
                )}
              </div>
              <div className="studio-sidebar-list flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5">
                {!!pinnedSection?.items.length && (
                  <section
                    aria-label="Pinned browser tabs"
                    className="studio-browser-pins shrink-0 pt-1"
                  >
                    <div className="studio-browser-group-heading">
                      <Pin size={11} aria-hidden="true" />
                      <span>{uiText('Pinned')}</span>
                      <span className="studio-browser-group-count">
                        {pinnedSection.items.length}
                      </span>
                    </div>
                    <div className="studio-browser-pin-card">
                      <div className="studio-browser-pin-grid">
                        {pinnedSection.items.map((tab) => renderTab(tab))}
                      </div>
                    </div>
                  </section>
                )}
                {nonPinnedSections.map((group, index) => {
                  const defaultOpen = !isDeferredSection(group)
                  const open = openTabSections[group.id] ?? defaultOpen
                  const useGroups =
                    tabGroupsEnabled && (group.status === 'active' || group.status === 'all')
                  const renderRow = (row: BrowserTabTreeRow<BrowserTab>) =>
                    renderTab(
                      row.tab,
                      undefined,
                      !browserSectionsConfig.pinAllOnTop && !!row.tab.pinned,
                      row,
                    )
                  return (
                    <BrowserTabGroup
                      key={group.id}
                      sectionId={group.id}
                      label={uiText(group.name)}
                      status={group.status}
                      count={group.items.length}
                      open={open}
                      bottom={anchorDeferredAtBottom && index === firstDeferredIndex}
                      onToggle={() =>
                        setOpenTabSections((previous) => ({
                          ...previous,
                          [group.id]: !(previous[group.id] ?? defaultOpen),
                        }))
                      }
                    >
                      <div className="studio-browser-section-card">
                        <GroupedTabs
                          tabs={group.items}
                          tabGroupsEnabled={useGroups}
                          nestedTabsEnabled={nestedTabsEnabled}
                          collapsedGroups={collapsedTabGroups}
                          onToggleGroup={toggleTabGroupCollapsed}
                          onUngroup={ungroupNamedGroup}
                          onOrganizeGroup={
                            shared
                              ? (name) => {
                                  setGroupsInitialName(name)
                                  setGroupsOpen(true)
                                }
                              : undefined
                          }
                          collapsedTabs={collapsedTabIds}
                          expandAll={tabSearch.trim().length > 0}
                          revealTabId={activeTab}
                          render={renderRow}
                        />
                      </div>
                    </BrowserTabGroup>
                  )
                })}
              </div>
            </div>
          </ResizableSidebar>
        ) : null
      }
    >
      {workspaceControl?.tabTargets?.map((target) => {
        const tab = tabs.find((tab) => tab.id === target.tabId)
        return tab ? createPortal(renderTab(tab, target), target.element, target.key) : null
      })}
      {snoozingTab && (
        <SnoozeDialog
          key={snoozingTab.id}
          name={snoozingTab.title || 'tab'}
          until={snoozingTab.snoozedUntil}
          onClose={() => setSnoozingTab(null)}
          onSnooze={(until) => {
            const tab = currentTabs.current.find((item) => item.id === snoozingTab.id)
            if (!tab) throw new Error('This tab is no longer open.')
            if (tab.pinned) throw new Error('Unpin this tab before snoozing it.')
            moveTab(tab, until, !workspaceControl || paneVisible)
          }}
        />
      )}
      {shared && groupsOpen && (
        <BrowserGroups
          tabs={tabs}
          active={activeTab}
          initialGroupName={groupsInitialName}
          onClose={() => {
            setGroupsOpen(false)
            setGroupsInitialName(undefined)
          }}
          onApply={(ids, name, color) => assignTabsToGroup(ids, name, color)}
        />
      )}
      {browser &&
        contactUrl?.startsWith('https://') &&
        paymentPage?.key === browserKey &&
        paymentPage.url === contactUrl &&
        paymentPage.revision === pageRevision && (
          <BrowserPayment
            key={JSON.stringify([browserKey, contactUrl, pageRevision, profileId])}
            browser={browser}
            tabKey={browserKey}
            profileId={profileId}
            url={contactUrl}
            revision={pageRevision}
            open
            onClose={() => setPaymentPage(undefined)}
          />
        )}
      {browser && contactUrl && (
        <BrowserContact
          key={JSON.stringify([browserKey, profileId, websiteOrigin])}
          browser={browser}
          tabKey={browserKey}
          url={contactUrl}
          profileId={profileId}
          revision={pageRevision}
          open={
            contactPage?.key === browserKey &&
            contactPage.url === contactUrl &&
            contactPage.revision === pageRevision
          }
          onClose={() => setContactPage(undefined)}
        />
      )}
      {appsOpen && browser && mode === 'web' && !isPrivateBrowserProfile(profileId) && (
        <WebApps
          key={browserKey + profileId}
          browser={browser}
          tabKey={browserKey}
          profileId={profileId}
          onClose={() => setAppsOpen(false)}
        />
      )}
      {shared && browser && resourcesOpen && (
        <BrowserResources
          browser={browser}
          tabs={tabs}
          active={activeTab}
          nativeKey={nativeKey}
          onClose={() => setResourcesOpen(false)}
          onSelect={(tab) => selectTab(tab)}
          onSettle={async (tab) => {
            const protectedIds = await protectedTabIds([tab])
            const live = currentTabs.current.find((item) => item.id === tab.id)
            if (
              !live ||
              live.pinned ||
              live.id === activeTabRef.current ||
              live.url !== tab.url ||
              protectedIds.has(tab.id)
            )
              throw new Error('The tab changed or is still in use. It was kept active.')
            moveTab(live)
          }}
        />
      )}
      {shared && libraryView && (
        <BrowserLibrary
          bookmarkSync={
            <>
              {bookmarkSync}
              <BrowserPinSharing
                key={activeRuntimeId}
                pins={pins}
                computer={snapshot?.runtimeHost ?? 'the active computer'}
              />
              <BrowserFolderSyncPanel
                bridge={browserFolderSync}
                bookmarks={bookmarks}
                pins={tabs.filter((tab) => tab.pinned)}
                onMergeBookmarks={(incoming) =>
                  changeLibrary((state) => ({
                    ...state,
                    bookmarks: applySyncedBookmarks(state.bookmarks, incoming, [], selectedTab),
                  }))
                }
                onApplySync={({
                  bookmarks: incomingBookmarks,
                  removedBookmarkIds,
                  pins: incomingPins,
                  removedPinIds,
                }) => {
                  if (incomingBookmarks.length || removedBookmarkIds.length) {
                    changeLibrary((state) => ({
                      ...state,
                      bookmarks: applySyncedBookmarks(
                        state.bookmarks,
                        incomingBookmarks,
                        removedBookmarkIds,
                        selectedTab,
                      ),
                    }))
                  }
                  if (incomingPins.length || removedPinIds.length) {
                    setTabs((previous) => {
                      const next = applySyncedPins(
                        previous,
                        incomingPins,
                        removedPinIds,
                        selectedTab,
                      )
                      currentTabs.current = next
                      return next
                    })
                  }
                }}
              />
            </>
          }
          view={libraryView}
          onClose={() => setLibraryView(null)}
          bookmarks={bookmarks}
          closed={closed}
          visits={visits}
          onOpen={openSavedPage}
          onReopen={reopenTab}
          target={selectedTab}
          openTabs={tabs}
          onOpenLinks={(links) => {
            if (activeTabRef.current !== selectedTab.id)
              throw new Error('Choose a destination tab again.')
            const added = restoredLinkTabs(currentTabs.current, links, selectedTab, Date.now())
            if (added.length) {
              currentTabs.current = [...currentTabs.current, ...added]
              setTabs((previous) => [...previous, ...added])
            }
            return added.length
          }}
          onImportHistory={async (entries) => {
            let count = 0
            const updated = await updateSharedBrowserLibrary((state) => {
              if (activeTabRef.current !== selectedTab.id)
                throw new Error('Choose a destination profile again.')
              const merged = mergeBrowserHistory(state.visits, entries, selectedTab)
              if (merged.truncated)
                throw new Error(
                  'History is full. Choose a smaller import or clear old visits first.',
                )
              count = merged.added
              return { ...state, visits: merged.visits }
            })
            setLibrary(updated)
            return count
          }}
          onImport={async (links) => {
            let count = 0
            const next = await updateSharedBrowserLibrary((state) => {
              const bookmarks = mergeBookmarks(state.bookmarks, links, selectedTab)
              count = bookmarks.length - state.bookmarks.length
              return { ...state, bookmarks }
            })
            setLibrary(next)
            return count
          }}
          onMove={(tab, folder) =>
            changeLibrary((state) => ({
              ...state,
              bookmarks: state.bookmarks.map((item) =>
                browserPageKey(item) === browserPageKey(tab)
                  ? { ...item, folder: folder || undefined }
                  : item,
              ),
            }))
          }
          onEditBookmark={(tab, patch) =>
            changeLibrary((state) => ({
              ...state,
              bookmarks: state.bookmarks.map((item) =>
                browserPageKey(item) === browserPageKey(tab)
                  ? {
                      ...item,
                      title: patch.title || item.title,
                      url: patch.url || item.url,
                      folder: patch.folder || undefined,
                    }
                  : item,
              ),
            }))
          }
          onRemoveBookmark={(tab) =>
            changeLibrary((state) => ({
              ...state,
              bookmarks: state.bookmarks.filter(
                (item) => browserPageKey(item) !== browserPageKey(tab),
              ),
            }))
          }
          localProfileHistory={!!browser}
          onClearHistory={async (since) => {
            await browser?.({ action: 'clear-history', key: browserKey, since })
            setLibrary(
              await updateSharedBrowserLibrary((state) => ({
                ...state,
                visits:
                  since === undefined
                    ? []
                    : state.visits.filter((tab) => (tab.visitedAt ?? 0) < since),
              })),
            )
          }}
        />
      )}
      {!!pendingWindows.length &&
        (() => {
          const pendingUrl = pendingWindows[0].url || ''
          let pendingHost = ''
          let pendingSecure = false
          let pendingProtocol = ''
          if (pendingUrl) {
            try {
              const parsed = new URL(pendingUrl)
              pendingHost = parsed.host
              pendingSecure = parsed.protocol === 'https:'
              pendingProtocol = parsed.protocol.replace(/:$/, '').toUpperCase()
            } catch {
              pendingHost = ''
            }
          }
          const extraWindows = browserWindows.filter((window) => !window.main)
          return (
            <Dialog
              open
              onOpenChange={(open) => {
                if (!open) cancelCreatedWindow()
              }}
            >
              <DialogContent className="studio-menu-surface flex max-h-[85dvh] max-w-md min-w-0 flex-col gap-0 overflow-hidden rounded-[var(--radius-overlay)] border-border-default bg-[var(--surface-overlay-effective)] p-0 shadow-[var(--skin-shadow-elevation-4)]">
                <header className="flex shrink-0 items-center gap-3 border-b border-border-hairline bg-surface-l2/60 px-5 py-4 pr-16">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-accent">
                    <AppWindow size={15} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="pr-0 text-sm font-semibold tracking-tight text-ink-primary">
                      Open link in another window
                    </DialogTitle>
                    <DialogDescription className="truncate text-xs text-ink-tertiary">
                      This page stays open. Choose where to open the link.
                    </DialogDescription>
                  </div>
                </header>

                <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto overflow-x-hidden p-4 [&>*]:min-w-0">
                  <div className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50 px-3.5 py-2.5">
                    <span
                      aria-hidden="true"
                      className={
                        pendingSecure
                          ? 'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-status-success-border bg-status-success-soft text-status-success'
                          : 'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l3 text-ink-secondary'
                      }
                    >
                      {pendingSecure ? <Lock size={14} /> : <Globe2 size={14} />}
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {pendingHost && (
                        <div className="flex min-w-0 items-center gap-1.5">
                          <p className="min-w-0 truncate text-xs font-medium text-ink-primary">
                            {pendingHost}
                          </p>
                          {pendingProtocol && (
                            <span className="shrink-0 rounded-md border border-border-hairline bg-surface-l3 px-1.5 py-0.5 text-micro font-medium leading-none tracking-wide text-ink-tertiary">
                              {pendingProtocol}
                            </span>
                          )}
                        </div>
                      )}
                      <p className="font-mono text-micro leading-4 text-ink-tertiary [overflow-wrap:anywhere]">
                        {pendingUrl || 'New page'}
                      </p>
                    </div>
                  </div>

                  <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/30">
                    <button
                      type="button"
                      aria-label="Main window"
                      disabled={windowMoving}
                      onClick={() => void openCreatedWindow(pendingWindows[0], 'main')}
                      className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[calc(var(--radius-card)-1px)] last:rounded-b-[calc(var(--radius-card)-1px)] hover:bg-surface-l2/80 focus-visible:bg-surface-l2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-default bg-surface-l3 text-ink-accent transition-colors group-hover:bg-surface-l1"
                      >
                        <AppWindow size={14} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-control font-medium text-ink-primary">
                          Main window
                        </span>
                        <span
                          aria-hidden="true"
                          className="block truncate text-micro text-ink-tertiary"
                        >
                          Open as a tab in your primary Studio window
                        </span>
                      </span>
                      <ArrowUpRight
                        aria-hidden="true"
                        size={14}
                        className="shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
                      />
                    </button>

                    <button
                      type="button"
                      aria-label="New window"
                      disabled={windowMoving}
                      onClick={() => void openCreatedWindow(pendingWindows[0], 'new')}
                      className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[calc(var(--radius-card)-1px)] last:rounded-b-[calc(var(--radius-card)-1px)] hover:bg-surface-l2/80 focus-visible:bg-surface-l2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary transition-colors group-hover:border-border-default group-hover:text-ink-primary"
                      >
                        <Plus size={14} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-control font-medium text-ink-primary">
                          New window
                        </span>
                        <span
                          aria-hidden="true"
                          className="block truncate text-micro text-ink-tertiary"
                        >
                          Launch a separate browser window
                        </span>
                      </span>
                      <ArrowUpRight
                        aria-hidden="true"
                        size={14}
                        className="shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
                      />
                    </button>

                    {extraWindows.map((window) => (
                      <button
                        key={window.id}
                        type="button"
                        aria-label={window.title}
                        disabled={windowMoving}
                        onClick={() => void openCreatedWindow(pendingWindows[0], window.id)}
                        className="group flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors first:rounded-t-[calc(var(--radius-card)-1px)] last:rounded-b-[calc(var(--radius-card)-1px)] hover:bg-surface-l2/80 focus-visible:bg-surface-l2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus disabled:pointer-events-none disabled:opacity-50"
                      >
                        <span
                          aria-hidden="true"
                          className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] border border-border-hairline bg-surface-l1 text-ink-secondary transition-colors group-hover:border-border-default group-hover:text-ink-primary"
                        >
                          <Monitor size={14} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-control font-medium text-ink-primary">
                          {window.title}
                        </span>
                        <ArrowUpRight
                          aria-hidden="true"
                          size={14}
                          className="shrink-0 text-ink-tertiary/70 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary"
                        />
                      </button>
                    ))}
                  </div>

                  {!!windowMoveError && (
                    <p
                      role="alert"
                      className="rounded-[var(--radius-inner)] border border-status-danger-border bg-status-danger-soft px-3 py-2 text-xs text-status-danger"
                    >
                      {windowMoveError}
                    </p>
                  )}
                </div>

                <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border-hairline bg-surface-l1/60 px-5 py-3">
                  <Button
                    disabled={windowMoving}
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-xs text-ink-secondary hover:text-ink-primary"
                    onClick={loadBrowserWindows}
                  >
                    <RotateCw size={12} aria-hidden="true" />
                    Refresh windows
                  </Button>
                  <Button
                    disabled={windowMoving}
                    size="sm"
                    variant="outline"
                    className="h-7 rounded-[var(--radius-control)] px-2.5 text-xs"
                    onClick={cancelCreatedWindow}
                  >
                    {uiText('Cancel')}
                  </Button>
                </footer>
              </DialogContent>
            </Dialog>
          )
        })()}
      {homeEditor && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setHomeEditor(null)
          }}
        >
          <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Edit pinned tab home</DialogTitle>
            <DialogDescription className="shrink-0">
              Return to this address whenever you want to start fresh in this pinned tab.
            </DialogDescription>
            <form
              className="mt-4 flex min-h-0 flex-1 flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                try {
                  const homeUrl = browserAddress(
                    homeEditor.url,
                    (websiteProfile ?? tabProfiles.find((profile) => profile.id === 'default'))
                      ?.search,
                  )
                  if (!homeUrl) throw new Error('Enter a home URL.')
                  setTabs((previous) =>
                    previous.map((tab) =>
                      tab.id === homeEditor.tabId ? { ...tab, homeUrl } : tab,
                    ),
                  )
                  setHomeEditor(null)
                } catch (cause) {
                  setHomeError(cause instanceof Error ? cause.message : String(cause))
                }
              }}
            >
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1">
                <label className="flex flex-col gap-2 text-xs">
                  Home URL
                  <Input
                    autoFocus
                    value={homeEditor.url}
                    onChange={(event) => {
                      setHomeEditor({ ...homeEditor, url: event.target.value })
                      setHomeError('')
                    }}
                  />
                </label>
                {homeError && (
                  <p role="alert" className="text-xs text-destructive">
                    {homeError}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setHomeEditor(null)}>
                  {uiText('Cancel')}
                </Button>
                <Button type="submit">Save home</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {screenshots.editor}
      {screenshots.error && (
        <p role="alert" className="p-2 text-xs text-destructive">
          {screenshots.error}
        </p>
      )}
      {deploymentDevice && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDeploymentDevice(undefined)
          }}
        >
          <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Run app · {deploymentDevice.name}</DialogTitle>
            <DialogDescription className="shrink-0">
              {deploymentDevice.hostName ?? 'This computer'} · Install a build or connect its
              development server.
            </DialogDescription>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              <DeviceDeployment
                key={deploymentDevice.id}
                taskId={taskId}
                device={deploymentDevice}
                inline
              />
            </div>
          </DialogContent>
        </Dialog>
      )}
      {controlsDevice && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setControlsDevice(undefined)
          }}
        >
          <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Controls · {controlsDevice.name}</DialogTitle>
            <DialogDescription className="shrink-0">
              {controlsDevice.hostName ?? 'This computer'} · Manage apps, hardware controls, and
              device logs.
            </DialogDescription>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              <PhysicalControls
                key={controlsDevice.id}
                taskId={taskId}
                device={controlsDevice}
                inline
              />
            </div>
          </DialogContent>
        </Dialog>
      )}
      {unlockTarget && (
        <QuickUnlockDialog
          open
          onOpenChange={(open) => {
            if (!open) setUnlockTarget(null)
          }}
          profile={unlockTarget.profile}
          computerName={unlockTarget.computerName}
        />
      )}

      {selectedTab.previewOf && <div className="@container/browser shrink-0">{navigation()}</div>}
      {!browserPageOnly &&
        !selectedTab.previewOf &&
        ((threadPreview && mode !== 'devices' && !!url) || remoteLoopback) && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 break-words border-b border-border-hairline bg-surface-l2/40 px-3 py-1 text-micro text-ink-tertiary">
            <span>
              {threadPreview
                ? `Thread preview · ${browserLocation} · ${browserProfile}`
                : browserLocation}
            </span>
            {remoteLoopback &&
              remoteConnected &&
              forwardOwnerId &&
              forwardOwnerId !== store.localRuntimeId &&
              forwardConnection &&
              forwardSnapshot?.previewTunnelSupported && (
                <BrowserPortForward
                  page={history.url || url}
                  runtimeId={forwardOwnerId}
                  connection={forwardConnection}
                  dualStack={forwardSnapshot.previewTunnelLocalhostSupported ?? false}
                  owner={browserOwner}
                />
              )}
          </div>
        )}
      {(canFindRemote || (mode === 'web' && browser && url)) && (
        <BrowserFindBar
          key={
            canFindRemote
              ? JSON.stringify([browserKey, selectedTab.runtimeId, profileId, url])
              : browserKey
          }
          browser={canFindRemote ? undefined : browser}
          remote={
            canFindRemote
              ? (text, index, matchCase, regex) =>
                  tabRequest(
                    '/api/previews/browser/find',
                    { taskId, tabId: activeTab, profileId, url, text, index, matchCase, regex },
                    remoteBrowserFindResultSchema,
                  )
              : undefined
          }
          browserKey={browserKey}
          url={url}
          open={findOpen}
          onOpenChange={setFindOpen}
          globalShortcut={shared && paneVisible}
          focusRequest={findRequest}
          pageRevision={pageRevision}
        />
      )}
      {mode === 'remote' && remoteProfiles.error && (
        <p role="alert" className="p-3 text-xs text-destructive">
          {remoteProfiles.error}
        </p>
      )}
      {!!windowNotice && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-xs"
        >
          <span>{windowNotice}</span>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Dismiss new window notice"
            onClick={() => setWindowNotice('')}
          >
            {uiText('Dismiss')}
          </Button>
        </div>
      )}
      {error && (
        <BrowserErrorNotice
          message={error}
          onDismiss={() => setError('')}
          onAskAgent={
            onSendToThread
              ? () => {
                  const pageUrl = url
                  onSendToThread(
                    `Browser error${pageUrl ? ` on ${pageUrl}` : ''}. Please help diagnose and fix this:\n\n\`\`\`text\n${error}\n\`\`\``,
                  )
                }
              : undefined
          }
        />
      )}
      {mode === 'web' && browser && (
        <BrowserActionBanners
          credentialPrompt={credentialSavePrompts.find((item) => item.key === browserKey)}
          onRespondCredential={(id, decision) =>
            void act(async () => {
              const res = await browser({ action: 'passwords-save-respond', id, decision })
              setCredentialSavePrompts(res?.credentialSavePrompts ?? [])
            })
          }
          protocolRequest={protocolHandlerRequests.find((item) => item.key === browserKey)}
          onRespondProtocol={(id, allow) =>
            void act(async () => {
              const res = await browser({ action: 'protocol-handler-respond', id, allow })
              setProtocolHandlerRequests(res?.protocolHandlerRequests ?? [])
            })
          }
          translateOpen={translateOpen}
          translation={translation}
          translateBusy={translateBusy}
          translateError={translateError}
          targetLanguage={translateLanguage}
          onTargetLanguageChange={setTranslateLanguage}
          onTranslate={() => {
            if (!browser) return
            setTranslateBusy(true)
            setTranslateError('')
            void (async () => {
              try {
                const extracted = await browser({ action: 'translate-extract', key: browserKey })
                const segments = extracted?.translateSegments ?? []
                if (!segments.length) throw new Error('No translatable text found on this page.')
                if (!connected) throw new Error('Connect a Studio runtime to translate pages.')
                if (!store.snapshot?.browserNativeFeaturesSupported)
                  throw new Error('Update this computer’s Studio runtime to translate pages.')
                const translated = (await request(
                  '/api/previews/browser/translate',
                  { targetLanguage: translateLanguage, segments },
                  Schema.Unknown,
                )) as { translations?: { id: number; text: string }[] }
                const applied = await browser({
                  action: 'translate-apply',
                  key: browserKey,
                  targetLanguage: translateLanguage,
                  translations: translated.translations ?? [],
                })
                if (applied?.translation) setTranslation(applied.translation)
              } catch (cause) {
                setTranslateError(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setTranslateBusy(false)
              }
            })()
          }}
          onRestoreTranslation={() => {
            if (!browser) return
            setTranslateBusy(true)
            setTranslateError('')
            void browser({ action: 'translate-restore', key: browserKey })
              .then((res) => {
                setTranslation(res?.translation)
                setTranslateOpen(false)
              })
              .catch((cause) =>
                setTranslateError(cause instanceof Error ? cause.message : String(cause)),
              )
              .finally(() => setTranslateBusy(false))
          }}
          onCloseTranslate={() => setTranslateOpen(false)}
        />
      )}
      {mode === 'web' && failedLoad && !failedLoad.dismissed && !nativeLoadError && (
        <BrowserErrorNotice
          message={failedLoad.message}
          recovery={nativePageLost}
          onRetry={retryLoad}
          onAskAgent={
            onSendToThread
              ? () => {
                  const pageUrl = url
                  onSendToThread(
                    `Browser failed to load${pageUrl ? ` ${pageUrl}` : ''}. Please help diagnose and fix this:\n\n\`\`\`text\n${failedLoad.message}\n\`\`\``,
                  )
                }
              : undefined
          }
          onDismiss={() => setLoadError({ ...failedLoad, dismissed: true })}
        />
      )}
      {mode === 'remote' && waitingForPreviewClose.has(activeTab) && (
        <p role="status" className="p-3 text-sm text-muted-foreground">
          Opening tab…
        </p>
      )}
      {tabs
        .filter(
          (tab) =>
            !tab.detached &&
            tab.kind === 'remote' &&
            !waitingForPreviewClose.has(tab.id) &&
            (!shared || openedTabs.has(tab.id)),
        )
        .map((tab) => (
          <div
            key={tab.id}
            className={
              mode === 'remote' && activeTab === tab.id && (!!url || !!tab.remoteTargetId)
                ? 'flex min-h-0 flex-1 flex-col'
                : 'hidden'
            }
          >
            <BrowserOwner shared={shared} runtimeId={tab.runtimeId}>
              <RemoteBrowser
                key={`${tab.id}:${tab.profileId}:${tab.remoteTargetId ?? ''}`}
                taskId={taskId}
                ref={activeTab === tab.id ? remote : undefined}
                externalNavigation
                onShortcut={
                  shared
                    ? (key, shift) => {
                        if (activeTab === tab.id) tabShortcut(key, shift)
                      }
                    : undefined
                }
                onFocusAddress={() => {
                  addressField.current?.focus()
                  addressField.current?.select()
                }}
                onPerformance={setStreamDetails}
                onConnection={(online, ended) => {
                  if (!online) remotePages.forget(tab.id)
                  if (activeTab === tab.id) {
                    setRemoteOnline(online)
                    setEndedTab(ended ? tab.id : undefined)
                    if (!online) setStreamDetails('')
                  }
                }}
                profileId={tab.profileId}
                initialUrl={tab.url}
                tabId={tab.id}
                targetId={tab.remoteTargetId}
                // A background pane pauses the remote stream and input; tab state still updates.
                active={
                  paneVisible &&
                  mode === 'remote' &&
                  activeTab === tab.id &&
                  (!!url || !!tab.remoteTargetId)
                }
                reloadToken={activeTab === tab.id ? turnReload : undefined}
                onClosed={() => closeTab(tab)}
                onState={(state) => {
                  remotePages.record(tab.id, state)
                  const additions = (state.createdTabs ?? []).filter((child) => {
                    const key = JSON.stringify([tab.runtimeId, child.id])
                    if (adoptedRemoteTabs.current.has(key)) return false
                    adoptedRemoteTabs.current.add(key)
                    return !currentTabs.current.some((item) => item.id === child.id)
                  })
                  if (shared && additions.length) {
                    const capacity = Math.max(0, 100 - currentTabs.current.length)
                    const source = runtimes.find((runtime) => runtime.profile.id === tab.runtimeId)
                    for (const child of additions.slice(capacity)) {
                      if (source?.connected)
                        void store
                          .readRuntime(
                            source.profile,
                            '/api/previews/browser/close',
                            { taskId, tabId: child.id, profileId: tab.profileId },
                            responses.ok,
                          )
                          .catch((error) => setError(String(error)))
                    }
                    if (additions.length > capacity)
                      setError('Close a tab before opening more browser tabs.')
                    const adopted = additions.slice(0, capacity).map((child) => ({
                      ...tab,
                      id: child.id,
                      nativeKey: undefined,
                      detached: undefined,
                      url: child.url,
                      title: '',
                      favicon: undefined,
                      pinned: false,
                      homeUrl: undefined,
                      previewOf: tab.id,
                    }))
                    currentTabs.current = [...currentTabs.current, ...adopted]
                    setTabs((previous) => [
                      ...previous,
                      ...adopted.filter((child) => !previous.some((item) => item.id === child.id)),
                    ])
                    if (adopted.length) {
                      void showLinkPreview(adopted[adopted.length - 1], tab)
                    }
                  }
                  if (activeTab === tab.id && !additions.length) {
                    setHistory({ ...state, cdp: undefined })
                    setUrl(state.url === 'about:blank' ? '' : state.url)
                    updatePageAddress(tab.id, state.url)
                  }
                  setTabs((previous) => {
                    const url = state.url === 'about:blank' ? '' : state.url
                    if (
                      !previous.some(
                        (item) =>
                          item.id === tab.id &&
                          (item.url !== url ||
                            item.title !== state.title ||
                            item.favicon !== browserPageFavicon(item, url, state.favicon)),
                      )
                    )
                      return previous
                    return previous.map((item) =>
                      item.id === tab.id
                        ? {
                            ...item,
                            url,
                            ...(item.pinned && !item.homeUrl ? { homeUrl: item.url || url } : {}),
                            title: state.title,
                            favicon: browserPageFavicon(item, url, state.favicon),
                            ...(shared && item.url !== url
                              ? {
                                  visitedAt: Math.max(
                                    Date.now(),
                                    ...previous.map((entry) => (entry.visitedAt ?? 0) + 1),
                                  ),
                                }
                              : {}),
                          }
                        : item,
                    )
                  })
                }}
              />
            </BrowserOwner>
          </div>
        ))}
      {!url && !selectedTab?.remoteTargetId && mode !== 'devices' && (
        <BrowserStarter
          busy={busy}
          canDropLocalFiles={Boolean(browser && mode === 'web')}
          address={{
            value: input,
            onChange: setInput,
            inputRef: starterAddressField,
            label: 'New browser address',
            disabled: mode === 'remote' && !remoteConnected,
            shared,
            tabs,
            bookmarks,
            visits,
            profileId,
            search: (websiteProfile ?? tabProfiles.find((profile) => profile.id === 'default'))
              ?.search,
            customBangs: preferences.browserSearchBangs,
            onNavigate: (target, openInNewTab) =>
              openInNewTab && !externalAppHandoffUrl(target)
                ? newTab(target, selectedTab.kind, selectedTab.profileId, selectedTab.runtimeId)
                : navigate(target),
            onChoose: (tab, openInNewTab) =>
              openInNewTab
                ? newTab(tab.url, selectedTab.kind, selectedTab.profileId, selectedTab.runtimeId)
                : navigate(tab.url),
            onEditing: onAddressEditing,
          }}
          controls={
            <>
              {shared && (
                <ChoicePicker
                  aria-label="Browser computer"
                  className="h-7 w-auto max-w-full border-0 bg-transparent bg-none text-xs shadow-none"
                  value={
                    selectedTab.kind === 'web'
                      ? 'web'
                      : `remote:${selectedTab.runtimeId ?? activeRuntimeId}`
                  }
                  disabled={busy}
                  onValueChange={(value) => {
                    setRemoteOnline(false)
                    const targetRuntimeId = value.startsWith('remote:') ? value.slice(7) : undefined
                    const chooseLocal =
                      value === 'web' || (!!browser && isLocalRuntimeId(targetRuntimeId))
                    setTabs((previous) =>
                      previous.map((tab) =>
                        tab.id === activeTab
                          ? {
                              ...tab,
                              kind: chooseLocal ? 'web' : 'remote',
                              runtimeId: chooseLocal
                                ? (store.localRuntimeId ?? undefined)
                                : targetRuntimeId,
                              profileId: 'default',
                            }
                          : tab,
                      ),
                    )
                  }}
                >
                  {browser && <option value="web">This computer</option>}
                  {remoteRuntimes.map((entry) => (
                    <option key={entry.profile.id} value={`remote:${entry.profile.id}`}>
                      {runtimeComputerName(entry)}
                      {entry.connected ? '' : ' · offline'}
                    </option>
                  ))}
                </ChoicePicker>
              )}
              <ChoicePicker
                aria-label="Browser starter profile"
                className="h-7 w-auto max-w-full border-0 bg-transparent bg-none text-xs shadow-none"
                value={profileId}
                disabled={
                  busy ||
                  isPrivateBrowserProfile(profileId) ||
                  (mode === 'remote' && !remoteProfiles.profiles)
                }
                onValueChange={changeProfile}
              >
                {!tabProfiles.some((profile) => profile.id === profileId) && (
                  <option value={profileId}>
                    {isPrivateBrowserProfile(profileId) ? 'Private · temporary' : uiText('Default')}
                  </option>
                )}
                {tabProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.emoji ? `${profile.emoji} ` : ''}
                    {profile.name}
                  </option>
                ))}
              </ChoicePicker>
            </>
          }
        />
      )}
      {mode === 'web' ? (
        <div
          className={
            splitLeft || nativeLoadError || clientCertRequests.length > 0 || pdfAnnotator
              ? 'flex min-h-0 flex-1 flex-col'
              : 'min-h-0 flex-1 overflow-auto'
          }
          hidden={!url}
        >
          {!url ? null : clientCertRequests[0] && browser ? (
            <BrowserClientCertDialog
              request={clientCertRequests[0]}
              onRespond={(id, fingerprint, remember) =>
                void act(async () => {
                  const res = await browser({
                    action: 'client-cert-respond',
                    id,
                    ...(fingerprint ? { fingerprint } : {}),
                    ...(remember !== undefined ? { remember } : {}),
                  })
                  setClientCertRequests(res?.clientCertRequests ?? [])
                })
              }
            />
          ) : pdfAnnotator && browser ? (
            <BrowserPdfAnnotator
              filename={pdfAnnotator.filename}
              dataBase64={pdfAnnotator.dataBase64}
              openPdf={pdfAnnotator.openPdf}
              onSave={async (annotatedBase64, suggestedName) => {
                await browser({
                  action: 'pdf-save',
                  key: browserKey,
                  dataBase64: annotatedBase64,
                  suggestedName,
                })
              }}
              onClose={() => setPdfAnnotator(undefined)}
            />
          ) : nativeLoadError && browser ? (
            <BrowserLoadErrorPage
              loadError={nativeLoadError}
              canGoBack={history.back}
              onGoBack={() => {
                setNativeLoadError(null)
                void act(() => browser({ action: 'back', key: browserKey }))
              }}
              onRetry={() => {
                setNativeLoadError(null)
                retryLoad()
              }}
              onProceedCertBypass={
                nativeLoadError.certificate
                  ? (host, fingerprint) =>
                      void act(async () => {
                        setNativeLoadError(null)
                        await browser({
                          action: 'cert-bypass',
                          key: browserKey,
                          host,
                          fingerprint,
                          allow: true,
                        })
                      })
                  : undefined
              }
              onAskAgent={
                onSendToThread
                  ? () => {
                      onSendToThread(
                        `Browser failed to load ${nativeLoadError.url} (${nativeLoadError.errorDescription}, code ${nativeLoadError.errorCode}). Please help diagnose and fix this.`,
                      )
                    }
                  : undefined
              }
            />
          ) : (
            <>
              {!browser && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  Some sites block embedded previews. Use Open externally if the page is blank.
                </p>
              )}
              {splitLeft && (
                <div className="flex items-center gap-1.5 border-b px-2 py-1 text-xs">
                  {browser && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <IconButton
                        type="button"
                        size="sm"
                        label="Left pane back"
                        className="size-6"
                        onClick={() =>
                          void browser({ action: 'back', key: nativeKey(splitLeft.id) }).catch(
                            () => {},
                          )
                        }
                      >
                        <ArrowLeft size={13} aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        type="button"
                        size="sm"
                        label="Reload left pane"
                        className="size-6"
                        onClick={() => void reloadNativePage(nativeKey(splitLeft.id))}
                      >
                        <RotateCw size={12} aria-hidden="true" />
                      </IconButton>
                    </div>
                  )}
                  <span className="min-w-0 flex-1 truncate" title={splitAddress}>
                    Left · {splitAddress}
                  </span>
                  <span className="hidden text-muted-foreground sm:inline">
                    Toolbar controls right tab
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-micro"
                    onClick={() => splitWith({ ...splitLeft, url: splitAddress || splitLeft.url })}
                  >
                    Control left / Swap
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-micro"
                    onClick={() => setSplit(undefined)}
                  >
                    Exit split
                  </Button>
                </div>
              )}
              <div
                ref={splitContainerRef}
                className={splitLeft ? 'flex min-h-0 flex-1' : 'contents'}
              >
                {splitLeft && (
                  <>
                    <div
                      ref={splitSlot}
                      style={{ flexBasis: `${splitRatio * 100}%` }}
                      className="relative min-h-0 min-w-0 shrink-0 grow-0 overflow-hidden bg-background"
                    />
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize split browser panes"
                      aria-valuemin={20}
                      aria-valuemax={80}
                      aria-valuenow={Math.round(splitRatio * 100)}
                      title="Drag to resize split · Double-click to reset 50/50"
                      onDoubleClick={() => setSplitRatio(0.5)}
                      onPointerDown={(event) => {
                        const container = splitContainerRef.current
                        if (!container) return
                        event.preventDefault()
                        const rect = container.getBoundingClientRect()
                        if (rect.width <= 0) return
                        const onMove = (moveEvent: PointerEvent) => {
                          setSplitRatio(
                            clampBrowserSplitRatio((moveEvent.clientX - rect.left) / rect.width),
                          )
                        }
                        const onUp = () => {
                          window.removeEventListener('pointermove', onMove)
                          window.removeEventListener('pointerup', onUp)
                        }
                        window.addEventListener('pointermove', onMove)
                        window.addEventListener('pointerup', onUp)
                      }}
                      className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-border-hairline/70 transition-colors hover:bg-primary/40"
                    >
                      <span className="h-8 w-0.5 rounded-full bg-muted-foreground/40 group-hover:bg-primary" />
                    </div>
                  </>
                )}
                <div
                  ref={slot}
                  className={
                    splitLeft
                      ? 'relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background'
                      : 'relative mx-auto overflow-hidden bg-background'
                  }
                  style={
                    !browser && size.width
                      ? {
                          width: landscape ? size.height : size.width,
                          height: landscape ? size.width : size.height,
                        }
                      : {
                          width: '100%',
                          height: '100%',
                          minHeight: splitLeft ? 0 : 200,
                        }
                  }
                >
                  {!browser && (
                    <iframe
                      key={reload}
                      title="Thread browser"
                      src={url}
                      className="h-full w-full border-0"
                      sandbox="allow-scripts allow-forms allow-same-origin"
                      referrerPolicy="no-referrer"
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      ) : mode === 'devices' ? (
        <div className="min-h-0 flex-1 overflow-auto p-4 text-control">
          {hubEnabled !== false && (
            <div className="mb-1 flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Choose a device</p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || !connected}
                onClick={() => void act(loadDevices)}
              >
                {uiText('Refresh')}
              </Button>
            </div>
          )}
          {diagnostics.map((d) => (
            <p className="mb-3 text-xs text-muted-foreground" key={d}>
              {d}
            </p>
          ))}
          {hubEnabled && deviceHosts.length > 0 && (
            <label className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
              Device host
              <ChoicePicker
                aria-label="Device host"
                value={deviceHost}
                disabled={busy}
                onValueChange={setDeviceHost}
                className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1.5 text-foreground"
              >
                <option value="all">All computers</option>
                <option value="local">This computer</option>
                {deviceHosts.map((host) => (
                  <option key={host.id} value={host.id}>
                    {host.name}
                  </option>
                ))}
              </ChoicePicker>
            </label>
          )}
          {hubEnabled === false && (
            <div className="studio-panel-empty">
              <Smartphone className="studio-panel-empty-icon" aria-hidden="true" />
              <h3 className="text-sm font-medium">Device Hub is off</h3>
              <p className="text-xs text-muted-foreground">
                Enable device previews to connect a phone or simulator.
              </p>
              <Button size="sm" onClick={() => navigateStudio({ viewId: 'device-previews' })}>
                Open device settings
              </Button>
            </div>
          )}
          {hubEnabled && !filteredDevices.length && !busy && !error && (
            <p className="text-control text-muted-foreground">
              No devices found. Connect a phone to the host or create a simulator.
            </p>
          )}
          <DeviceList
            devices={filteredDevices}
            host={runtimeComputerName({
              profile: runtimes.find((entry) => entry.profile.id === activeRuntimeId)?.profile,
              snapshot,
            })}
            busy={busy}
            connected={connected}
            onOpen={setLiveDevice}
            onAction={deviceAction}
            onStopAll={stopDevices}
            onDeploy={standaloneDevices ? undefined : setDeploymentDevice}
            onControls={setControlsDevice}
            isHostLocked={isDeviceHostLocked}
            onUnlockHost={openDeviceHostUnlock}
          />
          {busy && (
            <p role="status" className="py-2 text-xs">
              Working…
            </p>
          )}
          {image && (
            <figure className="mt-4">
              <figcaption className="mb-2 text-xs text-muted-foreground">
                Captured screenshot · use Screenshot to refresh
              </figcaption>
              <img
                src={image}
                alt="Simulator screenshot"
                className="max-h-[650px] max-w-full rounded-lg border"
              />
            </figure>
          )}
        </div>
      ) : null}
    </BrowserLayout>
  )
}
