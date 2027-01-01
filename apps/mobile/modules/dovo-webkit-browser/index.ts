// Typed contract for the native DovoWebKitBrowser module on iOS and Android.
// iOS uses WKWebView with one persistent WKWebsiteDataStore per profile (iOS 17+).
// Android uses android.webkit.WebView with AndroidX WebKit MULTI_PROFILE when supported,
// and falls back to the shared react-native-webview session when unsupported.
import { requireNativeView, requireOptionalNativeModule } from 'expo'
import type { BrowserPageCertificate } from '@dovo/protocol'
import type { ComponentType } from 'react'
import type { ViewProps } from 'react-native'

/** `^[A-Za-z0-9_-]{1,64}$`. Profiles and tabs share this id shape. */
export type BrowserId = string

export type BrowserLoadState = 'idle' | 'loading' | 'loaded' | 'failed'

export type BrowserTabState = {
  tabId: BrowserId
  /**
   * Unique per native tab. Reopening a tabId (for example in another profile) gets a new
   * instanceId; ignore events whose instanceId is not the one you currently track.
   */
  instanceId: string
  /** Changes on each committed HTTPS document, including same-URL reloads. */
  certificateDocumentId?: string | null
  profileId: BrowserId
  /** Tab that opened this one through target=_blank or window.open. */
  openerTabId: BrowserId | null
  url: string | null
  title: string
  loadState: BrowserLoadState
  /** 0...1 */
  progress: number
  themeColor?: string | null
  scrollEventsSupported?: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** False for HTTP pages, including LAN/VPN runtimes. Informational only. */
  secure: boolean
  error: string | null
}

export type BrowserTabCreatedReason = 'api' | 'targetBlank' | 'windowOpen'

/**
 * api: closeTab(). page: window.close(), e.g. after OAuth.
 * profileRemoved: removeProfile(). setEnabled(false) closes tabs without events.
 */
export type BrowserTabClosedReason = 'api' | 'page' | 'profileRemoved'

export type BrowserSelection = { text: string; truncated: boolean }

export type BrowserFindMatch = { active: number; total: number }

export type BrowserProfile = { profileId: BrowserId; dataStoreIdentifier: string }

export type BrowserNativeEngine = 'ios-webkit' | 'android-webview'

export type BrowserStatus = {
  enabled: boolean
  /** True when native multi-profile browsing is supported (iOS 17+ WebKit or AndroidX WebKit MULTI_PROFILE). */
  browsingAvailable: boolean
  /** Optional platform engine tag. Omitted by older iOS binaries. */
  engine?: BrowserNativeEngine
  /**
   * Whether non-persistent private profiles are supported by this native engine.
   * Defaults to true when omitted (iOS WKWebsiteDataStore.nonPersistent()).
   * AndroidX WebKit MULTI_PROFILE only provides persistent profiles, so Android reports false.
   */
  privateProfilesAvailable?: boolean
  /** Optional explanation when `browsingAvailable` is false. */
  browsingUnavailableReason?: string | null
  /** Arbitrary website tab video/audio capture has no public mobile WebView API. */
  websiteTabCaptureAvailable: false
  websiteTabCaptureUnavailableReason: string
  systemVersion: string
  /** Live native tab cap across all profiles (100). openTab beyond it rejects with ERR_LIMIT. */
  maxTabs: number
  profiles: BrowserProfile[]
  tabs: BrowserTabState[]
}

export type DovoWebKitBrowserEvents = {
  onTabCreated: (event: BrowserTabState & { reason: BrowserTabCreatedReason }) => void
  onTabUpdated: (event: BrowserTabState) => void
  onTabScrolled?: (event: {
    tabId: BrowserId
    instanceId: string
    scrollY: number
    contentHeight: number
    viewportHeight: number
    velocityY: number
  }) => void
  /**
   * Events and promise results reach JS on separate paths, so this may arrive after closeTab()
   * resolves or after the same tabId was reopened. Match on instanceId.
   */
  onTabClosed: (event: {
    tabId: BrowserId
    instanceId: string
    profileId: BrowserId
    reason: BrowserTabClosedReason
  }) => void
  /** Non-web schemes (mailto:, tel:, app links) are blocked; JS may offer to open them. */
  onExternalUrlBlocked: (event: { tabId: BrowserId; url: string }) => void
}

export type DovoWebKitBrowserModule = {
  /** Default off. Disabling closes all tabs and cancels native dialogs. */
  setEnabled(enabled: boolean): Promise<BrowserStatus>
  getStatus(): Promise<BrowserStatus>
  /** Older app binaries omit this; cleanup must keep their native tabs. */
  getActiveMediaTabIds?(): Promise<BrowserId[]>

  ensureProfile(profileId: BrowserId): Promise<BrowserProfile>
  /** Replaces this profile's DOM-ready website customizations for future loads. */
  setWebsiteCustomizationScripts?(profileId: BrowserId, scripts: string[]): Promise<void>
  /** Closes the profile's tabs and deletes its website data store. */
  removeProfile(profileId: BrowserId): Promise<void>

  /**
   * Idempotent for the same tabId and profileId: returns the existing tab unchanged (no
   * onTabCreated, `url` ignored; call navigate). Rejects with ERR_TAB_EXISTS when the tabId is
   * open in another profile; close it first. A new tab emits onTabCreated with reason 'api'.
   */
  openTab(options: {
    tabId: BrowserId
    profileId: BrowserId
    desktopSite?: boolean
    /** http, https or about:blank. */
    url?: string
  }): Promise<BrowserTabState>
  /** Idempotent: an unknown tabId resolves without an event. Emits onTabClosed reason 'api'. */
  closeTab(tabId: BrowserId): Promise<void>
  /** Marks the tab active in its profile. */
  activateTab(tabId: BrowserId): Promise<void>
  navigate(tabId: BrowserId, url: string): Promise<void>
  goBack(tabId: BrowserId): Promise<void>
  goForward(tabId: BrowserId): Promise<void>
  reload(tabId: BrowserId): Promise<void>
  showFindNavigator?(tabId: BrowserId): Promise<void>
  findInPage?(tabId: BrowserId, query: string): Promise<BrowserFindMatch>
  stepFindInPage?(tabId: BrowserId, direction: 'next' | 'previous'): Promise<BrowserFindMatch>
  clearFindInPage?(tabId: BrowserId): Promise<void>
  setDesktopSite?(tabId: BrowserId, enabled: boolean): Promise<void>
  stopLoading(tabId: BrowserId): Promise<void>
  getTab(tabId: BrowserId): Promise<BrowserTabState>
  /** Available in builds with the certificate viewer. Uses the loaded tab's main-frame trust. */
  getPageCertificate?(
    tabId: BrowserId,
    documentId: string,
    origin: string,
  ): Promise<BrowserPageCertificate>
  /** Exact `getSelection().toString()` from an isolated world, clamped to 32000 UTF-16 units, 3 s timeout. */
  getSelection(tabId: BrowserId): Promise<BrowserSelection>
  /** Captures a scaled JPEG thumbnail (`data:image/jpeg;base64,...`) of the tab when supported natively. */
  captureThumbnail?(tabId: BrowserId, maxWidth?: number, quality?: number): Promise<string | null>

  addListener<K extends keyof DovoWebKitBrowserEvents>(
    name: K,
    listener: NonNullable<DovoWebKitBrowserEvents[K]>,
  ): { remove(): void }
}

export type DovoWebKitBrowserViewProps = ViewProps & {
  /** Hosts the native WebView of an open tab. One mounted view per tab. */
  tabId: BrowserId
  /** Extra bottom inset (viewport, scroll, indicators, scrim) so page content clears floating browser controls. */
  bottomInset?: number
  /** Fallback blur material for top/bottom safe-area scrims when the page reports no theme or background color. */
  darkChrome?: boolean
}

export const DovoWebKitBrowser =
  requireOptionalNativeModule<DovoWebKitBrowserModule>('DovoWebKitBrowser')

export const DovoWebKitBrowserView: ComponentType<DovoWebKitBrowserViewProps> | null =
  DovoWebKitBrowser ? requireNativeView('DovoWebKitBrowser') : null
