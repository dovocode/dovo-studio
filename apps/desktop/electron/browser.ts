import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { freemem, totalmem } from 'node:os'
import { getSharedBrowserPolicyController } from './browser-policy.js'
import { pickAndImportChromeProfileFiles } from './browser-profile-import.js'
import { executeBrowserPaymentFill } from './browser-payment.js'
import { changeWebApp, inspectWebApp, webApps } from './browser-web-apps.js'
import { manageSystemApp } from './browser-system-app.js'
import { replayBrowser } from './browser-replay.js'
import { dismissNativeTooltip } from './native-tooltip.js'
import {
  browserViewBounds,
  isAborted,
  openableLocalFileUrl,
  openableUrl,
  openableViewSourceUrl,
  postNavigation,
} from './browser-navigation.js'
import {
  classifyBrowserLoadError,
  createBrowserTlsController,
  extractElectronCertSummary,
  normalizeHost,
} from './browser-tls.js'
import { createBrowserProxyStore } from './browser-proxy.js'
import {
  buildSpellcheckContextMenuItems,
  createBrowserSpellcheckStore,
} from './browser-spellcheck.js'
import { createBrowserProtocolHandlerStore } from './browser-protocol-handlers.js'
import { createBrowserPasswordStore, fillBrowserCredential } from './browser-passwords.js'
import {
  extractOtpCandidatesFromPage,
  extractOtpCode,
  fillBrowserOtp,
  findRecentOtpCodes,
  locateImageRectAtPoint,
  readPageTextForOtp,
  shouldAutoScanTabForOtp,
} from './browser-otp.js'
import {
  applyTranslatedSegments,
  extractTranslatableSegments,
  restoreTranslatedPage,
} from './browser-translate.js'
import { ExternalAppHandoffController } from './browser-external-handoff.js'
import { normalizeDiscoveredWebMcpTools } from './browser-webmcp.js'
import { openBrowserPageInChrome } from './browser-chrome.js'
import { studioContents, raiseStudioOverlay } from './studio-window.js'
import { configureBrowserIdentity, dovoBrowserUserAgent } from './browser-user-agent.js'
import {
  createBrowserSessionCookies,
  clearSavedBrowserSessionCookies,
  sessionCookieOptOuts,
} from './browser-session-cookies.js'
import { documentPipDisallowsReturn, isTeamsBrowserUrl } from './browser-document-pip-policy.js'
import { createBrowserZoom, nextBrowserZoom } from './browser-zoom.js'
import { browserDownloads, disposeBrowserDownloads } from './browser-downloads.js'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createBrowserVisibility } from './browser-visibility.js'
import { createBrowserTabActivity } from './browser-tab-activity.js'
import { fillBrowserContact } from './browser-contact.js'
import { browserResourceRows, pageHealth } from './browser-health.js'
import { readArticle } from './browser-reader.js'
import { createBrowserFind } from './browser-find.js'
import { renderBrowserJson } from './browser-json.js'
import {
  DOCUMENT_PIP_NAME,
  authorizeDocumentPip,
  createDocumentPipWindow,
  dismissDocumentPipWindow,
} from './browser-document-pip.js'
import { loadBrowserFaviconModule } from './browser-favicon.js'
import { createNativeFaviconObserver } from './browser-favicon-observer.js'
import {
  selectedBrowserText,
  readBrowserElementSnapshot,
  inspectBrowserElement,
  browserElementSnapshotSchema,
  browserElementSchema,
  browserDefaultKeepAwake,
  browserTabBadge,
  browserContactOrigin,
  isPrivateBrowserProfile,
  BROWSER_THEME_COLOR_SAMPLER_SCRIPT,
  hasNonZeroSafeAreaInsets,
  normalizeBrowserThemeColor,
  type BrowserSafeAreaInsets,
  type BrowserExtensionTabChange,
  type BrowserWorkspaceTab,
  type BrowserWorkspaceState,
  type BrowserTabState,
  type BrowserLoadError,
  type BrowserTranslationState,
} from '@dovo/protocol'
import { observeBrowserCertificate } from './browser-certificate.js'
import { createBrowserCdp, retainBrowserDebugger } from './browser-cdp.js'
import { observeSourceLens } from './browser-source-lens.js'
import { decode, decodeResult } from '@dovo/protocol'
import {
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  shell,
  Menu,
  clipboard,
  dialog,
  safeStorage,
  session,
} from 'electron'
import { trustedRendererUrl } from './renderer-trust.js'
import { createBrowserExtensions, workspacePartition } from './browser-extensions.js'
import { clearLocalBrowserHistory } from './browser-extension-browser-apis.js'
import { createBrowserMedia, type MediaTab } from './browser-media.js'
import { browserPermissions, forgetPrivateBrowserPermissions } from './browser-permissions.js'
import {
  configureBrowserLanguage,
  keepBrowserSessionCookies,
  websiteCustomization,
  websiteLinkProfile,
  websiteSearchUrl,
} from './browser-language.js'
import { openThreadMedia } from './browser-thread-media.js'
import { randomUUID } from 'node:crypto'
import {
  browserCommandSchema,
  externalAppHandoffUrl,
  localFilePathToBrowserUrl,
  previewUrl,
} from '@dovo/protocol'
const { createBrowserFaviconLoader, observeBrowserFavicons } = loadBrowserFaviconModule(
  app.isPackaged ? process.resourcesPath : undefined,
)

type Entry = {
  windowId: number
  window: BrowserWindow
  inactiveAt?: number
  key: string
  profileId: string
  agentAccess: boolean
  /** Shared Browser activity view; thread-side previews keep denying popups and shortcuts. */
  workspace: boolean
  /** Selected page, including temporary menu underlays; independent of frame subscribers. */
  foreground: boolean
  /** Studio UI is already raised above this live view while an overlay or preview drag is active. */
  overlayRaised?: boolean
  /** Existing live opener retained beneath this preview and Studio's controls. */
  previewBackgroundKey?: string
  splitView?: boolean
  openedLinks: string[]
  openedTabLinks: { url: string; profileId: string }[]
  favicon?: string | null
  /** Active page theme color (canonical `#rrggbb`) from `<meta name="theme-color">` or top surface. */
  themeColor?: string | null
  /** Explicit `<meta name="theme-color">` reported by Chromium's `did-change-theme-color`. */
  metaThemeColor?: string | null
  /** Reported once by the next `status`; native POST loads have no other channel to the UI. */
  navigationError?: string
  rendererLost?: boolean
  navigationRevision?: number
  documentRevision?: number
  /** Trusted edit in this page or one of its frames, until a new top-level document commits. */
  formEdited?: boolean
  certificate?: ReturnType<typeof observeBrowserCertificate>
  findOpen?: boolean
  popups: Set<BrowserWindow>
  documentPip?: BrowserWindow
  documentPipContents?: Electron.WebContents
  activity?: ReturnType<typeof createBrowserTabActivity>
  find?: ReturnType<typeof createBrowserFind>
  pipActivity?: ReturnType<typeof createBrowserTabActivity>
  taskId?: string
  cdp?: string
  view: WebContentsView
  contents: Electron.WebContents
  browserSession: Electron.Session
  nativeUserAgent: string
  prepareNavigation: (url: string) => void
  /** Restores saved session cookies. Call it again to retry after a failed restore. */
  cookiesReady?: () => Promise<void> | undefined
  url: string
  failedLoadUrl?: string
  /** Created by Chromium itself, retaining target names, opener and deferred navigation. */
  pageCreated?: boolean
  /** Navigation readiness, without waiting for page subresources. */
  loading?: Promise<void>
  /** Latest milestone the current load reached, in [0, 1]. */
  loadProgress?: number
  /** The user stopped the current load. Electron rejects its `loadURL` as a failure. */
  loadStopped?: boolean
  lastActivityAt?: number
  stopFrames?: () => void
  /** Applied device metrics; ordinary layout changes must not reset Chromium's input viewport. */
  emulation?: string
  /** Applied CDP safe-area inset override; re-applied across cross-origin navigations. */
  safeAreaInsets?: BrowserSafeAreaInsets
  safeAreaSignature?: string
  /** Requested and applied corner radius on the native WebContentsView (`0` in HTML fullscreen). */
  borderRadius?: number
  appliedBorderRadius?: number
  /** Restore page focus after a passive tooltip, unless Studio receives deliberate input. */
  restoreFocus?: boolean
  keepAwake?: boolean
  sleeping?: boolean
  mediaActive?: boolean
  mediaEndedAt?: number
  connectionsActive?: boolean
  connectionsEndedAt?: number
  videoPictureInPicture?: boolean
  fullscreenBounds?: Electron.Rectangle
  fullscreenWindowWasFullscreen?: boolean
  /** Page-initiated navigation awaiting its method-aware request check. */
  routeNavigation?: string
  /** Latest hovered link target reported by Chromium's `update-target-url`. */
  targetUrl?: string
  /** Structured main-frame load or TLS certificate failure. */
  loadError?: BrowserLoadError
  /** Most recent TLS certificate error details for this tab before `did-fail-load`. */
  lastCertError?: NonNullable<BrowserLoadError['certificate']>
  /** Active DOM translation state for the current document. */
  translation?: BrowserTranslationState
}
const LOAD_MILESTONES = { started: 0.15, committed: 0.55, ready: 0.85, settled: 1 } as const
function reachLoadMilestone(entry: Entry, milestone: keyof typeof LOAD_MILESTONES) {
  const progress = LOAD_MILESTONES[milestone]
  entry.loadProgress =
    milestone === 'started' ? progress : Math.max(entry.loadProgress ?? 0, progress)
  entry.lastActivityAt = Date.now()
}
function pageLoad({ contents, loadProgress }: Entry) {
  const loading = contents.isLoadingMainFrame()
  return {
    loading,
    loadProgress: loading ? (loadProgress ?? LOAD_MILESTONES.started) : LOAD_MILESTONES.settled,
  }
}
const MAX_OPENED_LINKS = 20
const MAX_POPUPS = 2
const MAX_EXTENSION_TAB_EVENTS = 20
const SELECTION_TIMEOUT = 3000
/** Short grace period after media stops so track switches and buffering do not evict the page. */
const MEDIA_EVICTION_GRACE_MS = 15_000
const CONNECTION_EVICTION_GRACE_MS = 15_000
function setBoundsIfChanged(view: WebContentsView, bounds: Electron.Rectangle) {
  const previous = view.getBounds()
  if (
    previous.x !== bounds.x ||
    previous.y !== bounds.y ||
    previous.width !== bounds.width ||
    previous.height !== bounds.height
  )
    view.setBounds(bounds)
}
function setBorderRadiusIfChanged(entry: Entry, radius: number) {
  const next = Math.max(0, Math.min(64, Math.round(radius)))
  if (entry.appliedBorderRadius === next) return
  entry.appliedBorderRadius = next
  if (typeof entry.view.setBorderRadius === 'function') entry.view.setBorderRadius(next)
}
async function applySafeAreaInsets(entry: Entry, insets: BrowserSafeAreaInsets | undefined) {
  if (entry.contents.isDestroyed()) return
  const debuggerApi = entry.contents.debugger
  if (!debuggerApi || typeof debuggerApi.sendCommand !== 'function') return
  let release: (() => void) | undefined
  try {
    release = retainBrowserDebugger(debuggerApi)
    await debuggerApi.sendCommand('Emulation.setSafeAreaInsetsOverride', {
      insets: hasNonZeroSafeAreaInsets(insets)
        ? {
            top: insets.top,
            topMax: insets.top,
            right: insets.right,
            rightMax: insets.right,
            bottom: insets.bottom,
            bottomMax: insets.bottom,
            left: insets.left,
            leftMax: insets.left,
          }
        : {},
    })
  } catch {
    // Ignore transient detach/destruction races or test stubs without CDP support.
  } finally {
    release?.()
  }
}
function samplePageThemeColor(
  entry: Entry,
  expectedRevision: number,
  currentRevision: () => number,
) {
  if (
    entry.contents.isDestroyed() ||
    entry.metaThemeColor ||
    typeof entry.contents.executeJavaScriptInIsolatedWorld !== 'function' ||
    !/^https?:\/\//i.test(entry.contents.getURL())
  )
    return
  void entry.contents
    .executeJavaScriptInIsolatedWorld(1002, [{ code: BROWSER_THEME_COLOR_SAMPLER_SCRIPT }])
    .then((raw: unknown) => {
      if (
        entry.contents.isDestroyed() ||
        currentRevision() !== expectedRevision ||
        entry.metaThemeColor
      )
        return
      entry.themeColor = normalizeBrowserThemeColor(raw)
    })
    .catch(() => {})
}
/** A live renderer can be shown while images or other subresources are still loading. */
async function loadUntilReady(entry: Entry, url: string) {
  if (entry.workspace)
    getSharedBrowserPolicyController().assertMainFrameNavigationAllowed(url, {
      profileId: entry.profileId,
      source: 'show',
      isExtensionUrl: url.startsWith('chrome-extension://'),
    })
  const cookiesReady = entry.cookiesReady?.()
  if (cookiesReady) await cookiesReady
  entry.routeNavigation = undefined
  const contents = entry.view.webContents
  let domReady = false
  let onReady = () => {}
  let onDestroyed = () => {}
  const ready = new Promise<void>((resolve, reject) => {
    onReady = () => {
      domReady = true
      resolve()
    }
    onDestroyed = () => reject(new Error('The browser page was closed.'))
    contents.on('dom-ready', onReady)
    contents.on('destroyed', onDestroyed)
  })
  try {
    entry.prepareNavigation(url)
    await Promise.race([
      ready,
      contents.loadURL(url).catch((error: unknown) => {
        if (entry.loadStopped) return
        // The show request may already have finished at DOM readiness. Surface later
        // navigation failures through status instead of losing them with the race.
        if (domReady && !isAborted(error) && entry.url === url && !contents.isDestroyed())
          entry.navigationError = error instanceof Error ? error.message : String(error)
        throw error
      }),
    ])
  } finally {
    contents.removeListener('dom-ready', onReady)
    contents.removeListener('destroyed', onDestroyed)
  }
}
const POST_REFUSED =
  'This form could not be opened. Only small text form submissions are supported.'
const POST_FAILED = 'The form submission could not be loaded.'
const queueLink = (entry: Entry, input: string) => {
  const url = openableUrl(input)
  if (url && entry.openedLinks.length < MAX_OPENED_LINKS) entry.openedLinks.push(url)
}
const httpOnly = (
  contents: Electron.WebContents,
  allow?: (url: string, kind: 'navigate' | 'redirect') => boolean,
  onExternalHandoff?: (url: string) => void,
) => {
  const guard =
    (kind: 'navigate' | 'redirect') => (event: { preventDefault: () => void }, url: string) => {
      if (openableUrl(url) || allow?.(url, kind)) return
      event.preventDefault()
      if (externalAppHandoffUrl(url)) onExternalHandoff?.(url)
    }
  contents.on('will-navigate', guard('navigate'))
  contents.on('will-redirect', guard('redirect'))
}
/** Script popups with window features (OAuth, payment) keep their opener; tabs go to Studio. */
const popupRequest = (details: Electron.HandlerDetails) =>
  details.disposition === 'new-window' &&
  details.features.trim() !== '' &&
  !/(?:^|[\s,])noopener(?:[\s,=]|$)/i.test(details.features)
const primaryModifier = (input: Electron.Input) =>
  !input.alt &&
  (process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta)
const tabShortcut = (input: Electron.Input) => {
  if (input.type !== 'keyDown' || !primaryModifier(input)) return
  const key = input.key.toLowerCase()
  if (key === 't' || (!input.shift && ['l', 'w', 'd', 'r', 'n', 'f'].includes(key))) return key
}
/** App-menu accelerators would act on the Studio window; pages keep only editing and Quit. */
const syncMenuShortcuts = (contents: Electron.WebContents, input: Electron.Input) => {
  if (input.type !== 'keyDown') return
  const menu =
    primaryModifier(input) && ['a', 'c', 'v', 'x', 'z', 'y', 'q'].includes(input.key.toLowerCase())
  contents.setIgnoreMenuShortcuts(!menu)
}
type SystemMemoryInfoLike = {
  total: number
  free: number
  available?: number
  fileBacked?: number
  purgeable?: number
}

/**
 * Resolve host total and reclaimable-available memory in bytes without spawning subprocesses.
 * Uses Electron's `process.getSystemMemoryInfo()` when available (Linux `MemAvailable`,
 * macOS `free + fileBacked + purgeable`, Windows `free`), then falls back to Linux
 * `/proc/meminfo`. On macOS outside Electron, raw `os.freemem()` excludes file cache and
 * purgeable pages and routinely reports <5% on healthy machines, so host pressure stays
 * unconstrained and eviction relies on renderer working-set size.
 */
export function readHostMemoryHeadroom(options?: {
  platform?: NodeJS.Platform
  getSystemMemoryInfo?: () => SystemMemoryInfoLike
  readLinuxMeminfo?: () => string
  totalMem?: () => number
  freeMem?: () => number
}): { totalBytes: number; availableBytes: number } {
  const platform = options?.platform ?? process.platform
  const getSystemMemoryInfo =
    options?.getSystemMemoryInfo ??
    (typeof process.getSystemMemoryInfo === 'function'
      ? () => process.getSystemMemoryInfo()
      : undefined)

  if (getSystemMemoryInfo) {
    try {
      const info = getSystemMemoryInfo()
      if (info && info.total > 0) {
        const totalBytes = info.total * 1024
        let availableKiB: number
        if (platform === 'linux' && typeof info.available === 'number' && info.available > 0) {
          availableKiB = info.available
        } else if (platform === 'darwin') {
          const reclaimable =
            (typeof info.fileBacked === 'number' ? info.fileBacked : 0) +
            (typeof info.purgeable === 'number' ? info.purgeable : 0)
          availableKiB = Math.min(info.total, Math.max(0, info.free) + Math.max(0, reclaimable))
        } else {
          availableKiB = Math.max(0, info.free)
        }
        return {
          totalBytes,
          availableBytes: Math.min(totalBytes, availableKiB * 1024),
        }
      }
    } catch {
      // Fall through to OS fallback when process.getSystemMemoryInfo() is unavailable.
    }
  }

  const totalBytes = Math.max(0, (options?.totalMem ?? totalmem)())
  if (platform === 'linux') {
    try {
      const meminfo = (options?.readLinuxMeminfo ?? (() => readFileSync('/proc/meminfo', 'utf8')))()
      const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo)
      if (match) {
        const availableBytes = Number(match[1]) * 1024
        if (Number.isFinite(availableBytes) && availableBytes >= 0) {
          return { totalBytes, availableBytes: Math.min(totalBytes, availableBytes) }
        }
      }
    } catch {
      // Fall back to os.freemem() when /proc/meminfo cannot be read.
    }
  }
  if (platform === 'darwin') {
    return { totalBytes, availableBytes: totalBytes }
  }
  const freeBytes = Math.max(0, (options?.freeMem ?? freemem)())
  return { totalBytes, availableBytes: Math.min(totalBytes, freeBytes) }
}

/** Adaptive tab eviction thresholds driven by host memory headroom and renderer working set. */
export function adaptiveBrowserTabEvictionLimits(
  totalMemBytes: number,
  freeMemBytes: number,
  rendererWorkingSetKiB: number,
): { maxPerWindow: number; maxGlobal: number; idleMs: number } {
  const freeRatio = totalMemBytes > 0 ? freeMemBytes / totalMemBytes : 1
  const rendererGiB = rendererWorkingSetKiB / (1024 * 1024)
  if (freeRatio < 0.08 || rendererGiB >= 4) {
    return { maxPerWindow: 1, maxGlobal: 2, idleMs: 30_000 }
  }
  if (freeRatio < 0.15 || rendererGiB >= 2) {
    return { maxPerWindow: 2, maxGlobal: 6, idleMs: 90_000 }
  }
  return { maxPerWindow: 4, maxGlobal: 12, idleMs: 5 * 60_000 }
}

export function registerBrowser(
  indexPath: string,
  directory?: string,
  preload?: string,
  browserWindows?: {
    create: (pageOnly?: boolean, transient?: boolean) => Promise<BrowserWindow>
    pageOnly?: (window: BrowserWindow) => boolean
    isMain?: (window: BrowserWindow) => boolean
    list: () => BrowserWindow[]
    main?: () => Promise<BrowserWindow>
    recentClipboardTexts?: () => Array<{ text: string; label?: string }>
  },
) {
  let cdp: Awaited<ReturnType<typeof createBrowserCdp>> | undefined
  let cdpPending: Promise<Awaited<ReturnType<typeof createBrowserCdp>>> | undefined
  const recentTabOtps = new Map<string, { code: string; label: string; capturedAt: number }>()
  const OTP_TAB_TTL_MS = 5 * 60 * 1000
  const recordTabOtp = (code: string, label: string) => {
    const now = Date.now()
    for (const [k, v] of recentTabOtps) {
      if (now - v.capturedAt > OTP_TAB_TTL_MS) recentTabOtps.delete(k)
    }
    recentTabOtps.delete(code)
    recentTabOtps.set(code, { code, label, capturedAt: now })
    while (recentTabOtps.size > 5) {
      const oldest = recentTabOtps.keys().next().value
      if (oldest) recentTabOtps.delete(oldest)
      else break
    }
  }
  const activeTabOtpSources = (): Array<{ text: string; label: string }> => {
    const now = Date.now()
    const items: Array<{ code: string; label: string; capturedAt: number }> = []
    for (const [k, v] of recentTabOtps) {
      if (now - v.capturedAt > OTP_TAB_TTL_MS) recentTabOtps.delete(k)
      else items.push(v)
    }
    return items
      .sort((a, b) => b.capturedAt - a.capturedAt)
      .map((item) => ({ text: item.code, label: item.label }))
  }
  // Identity distinguishes overlapping shows of the same tab after resize or a menu closes.
  const activeViews = new Map<number, { key: string }>()
  const registered = new WeakSet<BrowserWindow>()
  const workspaces = new Set<BrowserWindow>()
  const tabCounts = new Map<number, number>()
  // Renderer-owned metadata also covers unloaded and remote tabs during a window handoff.
  const workspaceStates = new Map<number, BrowserWorkspaceState>()
  const detachedWindows = new Map<number, BrowserWindow>()
  // A detached workspace returns even if its source window was closed or reloaded.
  const detachedWorkspaces = new WeakSet<BrowserWindow>()
  const activeDetachedBrowser = (window: BrowserWindow): BrowserWindow | undefined => {
    const direct = detachedWindows.get(window.id)
    if (direct) {
      if (!direct.isDestroyed()) return direct
      detachedWindows.delete(window.id)
    }
    if (detachedWorkspaces.has(window) || browserWindows?.list().includes(window)) return undefined
    for (const [sourceId, target] of detachedWindows) {
      if (target.isDestroyed()) {
        detachedWindows.delete(sourceId)
        continue
      }
      return target
    }
    return undefined
  }
  const externalHandoff = new ExternalAppHandoffController()
  const detachedPinnedTabs = new Map<string, { source: BrowserWindow; target: BrowserWindow }>()
  const detachedTabKeys = (windowId: number) =>
    [...detachedPinnedTabs].flatMap(([key, owner]) => (owner.source.id === windowId ? [key] : []))
  const workspaceWaiters = new Map<number, Set<() => void>>()
  const adoptionWaiters = new Map<number, Set<{ keys: Set<string>; done: () => void }>>()
  const persistedKeys = new Map<number, Set<string>>()
  const pendingReturns = new Map<number, { target: BrowserWindow; keys: Set<string> }>()
  const returnOperations = new Map<number, Promise<void>>()
  const views = new Map<string, Entry>()
  const healthByPage = new WeakMap<Electron.WebContents, ReturnType<typeof pageHealth>>()
  // Keep the original URL authorization when an inactive extension page loses its native view.
  const extensionPages = new Map<string, { profileId: string; url: string }>()
  const entriesByContents = new WeakMap<Electron.WebContents, Entry>()
  const zoom = createBrowserZoom()
  const downloadSessions = new Set<Electron.Session>()
  const downloadsFor = (browserSession: Electron.Session, profileId: string) => {
    downloadSessions.add(browserSession)
    return browserDownloads(browserSession, profileId)
  }
  const applyZoom = (entry: Entry) => {
    entry.contents.setZoomFactor(zoom.get(entry.profileId, entry.contents.getURL()))
  }
  const changeZoom = (entry: Entry, direction: 'in' | 'out' | 'reset') => {
    const url = entry.contents.getURL()
    const factor = nextBrowserZoom(entry.contents.getZoomFactor(), direction)
    zoom.set(entry.profileId, url, factor)
    const origin = new URL(url).origin
    for (const tab of views.values()) {
      if (
        !tab.contents.isDestroyed() &&
        tab.profileId === entry.profileId &&
        /^https?:\/\//i.test(tab.contents.getURL()) &&
        new URL(tab.contents.getURL()).origin === origin
      )
        tab.contents.setZoomFactor(factor)
    }
    return factor
  }
  const printPage = (entry: Entry) =>
    new Promise<void>((resolve, reject) => {
      entry.contents.print({ printBackground: true }, (success, reason) => {
        if (success || /cancel/i.test(reason)) resolve()
        else reject(new Error(reason || 'Printing failed.'))
      })
    })
  const tls = createBrowserTlsController()
  const proxyStore = createBrowserProxyStore(join(app.getPath('userData'), 'browser-proxy'))
  const spellcheckStore = createBrowserSpellcheckStore(
    join(app.getPath('userData'), 'browser-spellcheck'),
  )
  const protocolHandlers = createBrowserProtocolHandlerStore(
    join(app.getPath('userData'), 'browser-protocol-handlers'),
  )
  const passwordStore = createBrowserPasswordStore(
    join(app.getPath('userData'), 'browser-passwords'),
    {
      isEncryptionAvailable: () => safeStorage?.isEncryptionAvailable?.() ?? false,
      encryptString: (plain) => safeStorage.encryptString(plain),
      decryptString: (encrypted) => safeStorage.decryptString(encrypted),
    },
  )
  const savePageAs = async (entry: Entry): Promise<string | undefined> => {
    if (typeof dialog.showSaveDialog !== 'function')
      throw new Error('Save Page As is unavailable in this environment.')
    const rawTitle = (entry.contents.getTitle() || 'page')
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
      .trim()
      .slice(0, 80)
    const defaultName = rawTitle || 'page'
    const result = await dialog.showSaveDialog(entry.window, {
      title: 'Save Page As',
      defaultPath: `${defaultName}.html`,
      filters: [
        { name: 'Webpage, Complete', extensions: ['html', 'htm'] },
        { name: 'Webpage, Single File', extensions: ['mhtml'] },
        { name: 'Webpage, HTML Only', extensions: ['html'] },
      ],
    })
    if (result.canceled || !result.filePath) return undefined
    const lower = result.filePath.toLowerCase()
    const saveType = lower.endsWith('.mhtml')
      ? 'MHTML'
      : lower.endsWith('.htm')
        ? 'HTMLOnly'
        : 'HTMLComplete'
    await entry.contents.savePage(result.filePath, saveType)
    return result.filePath
  }
  const viewPageSource = (entry: Entry) => {
    const current = openableUrl(entry.contents.getURL())
    if (!current) throw new Error('Page source is available for HTTP(S) pages only.')
    const sourceUrl = `view-source:${current}`
    openContextTab(entry, sourceUrl)
    return sourceUrl
  }
  const updateHoverLinkOverlay = (contents: Electron.WebContents, url: string) => {
    if (contents.isDestroyed() || typeof contents.executeJavaScriptInIsolatedWorld !== 'function')
      return
    const display = url.trim().slice(0, 2048)
    const code = `(() => {
      const id = '__dovo_hover_link_preview';
      let host = document.getElementById(id);
      const url = ${JSON.stringify(display)};
      if (!url) { if (host) host.remove(); return; }
      if (!host) {
        host = document.createElement('div');
        host.id = id;
        host.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;pointer-events:none;max-width:min(70vw,540px);';
        const shadow = host.attachShadow({ mode: 'closed' });
        const pill = document.createElement('div');
        pill.style.cssText = 'background:rgba(20,20,24,0.92);color:#f4f4f6;font:500 11px/1.35 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;padding:4px 8px;border-radius:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 2px 8px rgba(0,0,0,0.28);border:1px solid rgba(255,255,255,0.12);';
        shadow.appendChild(pill);
        host.__pill = pill;
        (document.documentElement || document.body)?.appendChild(host);
      }
      if (host.__pill) host.__pill.textContent = url;
    })()`
    void contents.executeJavaScriptInIsolatedWorld(1004, [{ code }]).catch(() => {})
  }
  const sessionCookies = createBrowserSessionCookies()
  const faviconObserver = createNativeFaviconObserver(observeBrowserFavicons)
  const routingSessions = new Set<Electron.Session>()
  const focusedTabs = new Map<number, string>()
  const awaitingPreviewInput = new WeakSet<BrowserWindow>()
  const awakeRequests = new Map<string, object>()
  let disposed = false
  const pageVisible = (entry: Entry) =>
    // Child WebContents can outlive their native window during update shutdown.
    // Undefined also retires the visibility watchdog for this page.
    entry.window.isDestroyed()
      ? undefined
      : entry.foreground && !entry.window.isMinimized() && entry.window.isVisible()
  const choosingAccount = new WeakSet<BrowserWindow>()
  const chooseAuthenticator = async (
    event: Electron.Event<Electron.SessionSelectWebauthnAuthenticatorEventParams>,
    reply: (name?: string | null) => void,
  ) => {
    let choice: string | undefined
    try {
      const { frame, relyingPartyId, authenticators } = event
      const current = [...views.values()].find(
        (tab) => !tab.contents.isDestroyed() && tab.contents.mainFrame === frame,
      )
      if (
        !frame ||
        !current?.workspace ||
        isPrivateBrowserProfile(current.profileId) ||
        choosingAccount.has(current.window)
      )
        return
      const site = new URL(frame.url)
      if (
        site.protocol !== 'https:' ||
        (site.hostname !== relyingPartyId && !site.hostname.endsWith('.' + relyingPartyId))
      )
        return
      const version = current.navigationRevision
      const valid = () =>
        !disposed &&
        !current.contents.isDestroyed() &&
        current.foreground &&
        pageVisible(current) &&
        current.view.getVisible() &&
        current.window.isFocused() &&
        current.navigationRevision === version &&
        current.contents.mainFrame === frame &&
        current.contents.getURL() === site.href
      if (!valid()) return
      choosingAccount.add(current.window)
      try {
        const available = authenticators.filter(
          (id) => id === 'platformPasskeys' || id === 'touchID',
        )
        if (!available.length) return
        const { response } = await dialog.showMessageBox(current.window, {
          type: 'question',
          message: 'Choose a passkey for ' + site.origin,
          buttons: [
            'Cancel',
            ...available.map((id) =>
              id === 'platformPasskeys' ? 'Apple Passwords or provider' : 'Touch ID on this Mac',
            ),
          ],
          defaultId: 0,
          cancelId: 0,
        })
        const method = available[response - 1]
        if (method && authenticators.includes(method) && valid()) choice = method
      } finally {
        choosingAccount.delete(current.window)
      }
    } catch {
      /* Navigation or closing the window cancels the prompt. */
    } finally {
      reply(choice)
    }
  }
  const chooseAccount = async (
    _event: Electron.Event,
    details: Electron.SelectWebauthnAccountDetails,
    reply: (credentialId?: string | null) => void,
  ) => {
    let selected: string | undefined
    try {
      const { frame, accounts, relyingPartyId } = details
      if (!frame || !accounts.length) return
      const current = [...views.values()].find(
        (entry) =>
          entry.workspace &&
          !isPrivateBrowserProfile(entry.profileId) &&
          !entry.contents.isDestroyed() &&
          entry.contents.mainFrame === frame,
      )
      if (!current || choosingAccount.has(current.window)) return
      const site = new URL(frame.url)
      if (
        site.protocol !== 'https:' &&
        !(site.protocol === 'http:' && site.hostname === 'localhost')
      )
        return
      if (site.hostname !== relyingPartyId && !site.hostname.endsWith('.' + relyingPartyId)) return
      const page = healthByPage.get(current.contents)
      if (!page) return
      const version = page.version
      const active = () =>
        !disposed &&
        !current.contents.isDestroyed() &&
        pageVisible(current) &&
        current.view.getVisible() &&
        current.window.isFocused() &&
        page.version === version &&
        current.contents.mainFrame === frame &&
        details.frame === frame &&
        current.contents.getURL() === site.href
      choosingAccount.add(current.window)
      try {
        let index = 0
        while (active()) {
          const account = accounts[index]!
          const label = (account.name || account.displayName || 'Unnamed account')
            .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
            .slice(0, 160)
          const { response } = await dialog.showMessageBox(current.window, {
            type: 'question',
            message: 'Sign in to ' + site.origin + ' with a passkey?',
            detail: 'Account ' + (index + 1) + ' of ' + accounts.length + ' · ' + label,
            buttons:
              accounts.length > 1
                ? ['Cancel', 'Use this account', 'Next account']
                : ['Cancel', 'Use this account'],
            defaultId: 0,
            cancelId: 0,
          })
          if (response === 2 && accounts.length > 1) {
            index = (index + 1) % accounts.length
            continue
          }
          if (response === 1 && active()) selected = account.credentialId
          break
        }
      } finally {
        choosingAccount.delete(current.window)
      }
    } catch {
      // The page or native prompt can disappear mid-request. Electron still needs a reply.
    } finally {
      reply(selected)
    }
  }
  const visibility = createBrowserVisibility(
    (contents) => {
      const entry = entriesByContents.get(contents)
      return entry ? pageVisible(entry) : undefined
    },
    { shouldWatch: (contents) => !!entriesByContents.get(contents)?.foreground },
  )
  const reportVisibility = (entry: Entry) => visibility.report(entry.contents)
  const keepsAwake = (entry: Entry) =>
    entry.workspace &&
    !entry.sleeping &&
    (entry.keepAwake ?? browserDefaultKeepAwake(entry.contents.getURL() || entry.url))
  const audioContents = (entry: Entry) =>
    [entry.contents, entry.documentPipContents].filter(
      (contents): contents is Electron.WebContents => !!contents && !contents.isDestroyed(),
    )
  const hasActiveMedia = (entry: Entry) => {
    if (!entry.workspace || entry.contents.isDestroyed()) return false
    const state = entry.activity?.()
    const pip =
      entry.documentPipContents && !entry.documentPipContents.isDestroyed()
        ? entry.pipActivity?.()
        : undefined
    return (
      !!state?.mediaPlaying ||
      !!state?.camera ||
      !!state?.microphone ||
      !!state?.screenSharing ||
      !!pip?.mediaPlaying ||
      !!pip?.camera ||
      !!pip?.microphone ||
      !!pip?.screenSharing ||
      audioContents(entry).some((contents) => media.keepAlive(contents))
    )
  }
  const hasActiveConnections = (entry: Entry) => {
    if (!entry.workspace || entry.contents.isDestroyed()) return false
    const state = entry.activity?.()
    const pip =
      entry.documentPipContents && !entry.documentPipContents.isDestroyed()
        ? entry.pipActivity?.()
        : undefined
    return !!state?.activeConnections || !!pip?.activeConnections
  }
  const agentConnected = (entry: Entry) =>
    !!cdp?.connected(JSON.stringify([entry.windowId, entry.key]))
  const syncBackgroundThrottling = (entry: Entry) => {
    if (!entry.contents.isDestroyed())
      entry.contents.setBackgroundThrottling(
        !(
          keepsAwake(entry) ||
          agentConnected(entry) ||
          entry.videoPictureInPicture ||
          entry.documentPip ||
          entry.stopFrames ||
          hasActiveMedia(entry)
        ),
      )
  }
  const syncMediaActivity = (entry: Entry) => {
    const active = hasActiveMedia(entry)
    if (active) entry.mediaEndedAt = undefined
    else if (entry.mediaActive && !entry.foreground && !entry.sleeping)
      entry.mediaEndedAt = Date.now()
    entry.mediaActive = active
    const connected = hasActiveConnections(entry)
    if (connected) entry.connectionsEndedAt = undefined
    else if (entry.connectionsActive && !entry.foreground && !entry.sleeping)
      entry.connectionsEndedAt = Date.now()
    entry.connectionsActive = connected
    syncBackgroundThrottling(entry)
  }
  const setVisible = (entry: Entry, visible: boolean, occluded = false) => {
    const changed = entry.view.getVisible() !== visible
    const foreground = visible || (occluded && entry.foreground)
    const selectionChanged = entry.foreground !== foreground
    entry.foreground = foreground
    if (!visible) entry.overlayRaised = false
    syncBackgroundThrottling(entry)
    if (!entry.workspace && !entry.contents.isDestroyed()) {
      entry.contents.setAudioMuted(!visible && !occluded)
    }
    if (changed) entry.view.setVisible(visible)
    if (changed || selectionChanged) reportVisibility(entry)
  }
  const focusTab = (entry: Entry) => {
    if (
      entry.window.isDestroyed() ||
      entry.contents.isDestroyed() ||
      views.get(JSON.stringify([entry.windowId, entry.key])) !== entry
    )
      return
    focusedTabs.set(entry.windowId, entry.key)
    if (entry.window.isMinimized()) entry.window.restore()
    studioContents(entry.window).send('browser:focus-workspace')
    entry.window.show()
    entry.window.focus()
  }
  const returnFromPip = async (entry: Entry) => {
    focusTab(entry)
    activeViews.set(entry.windowId, { key: JSON.stringify([entry.windowId, entry.key]) })
    for (const other of views.values())
      if (other.windowId === entry.windowId && other !== entry) setVisible(other, false)
    // Restore the native view too: changing document.visibilityState alone leaves
    // the live call in a hidden view until the renderer catches up with tab selection.
    if (entry.window.contentView.children.at(-1) !== entry.view)
      entry.window.contentView.addChildView(entry.view)
    entry.overlayRaised = false
    entry.inactiveAt = undefined
    entry.restoreFocus = false
    setVisible(entry, true)
    // Teams restores its call on pagehide only when the owner is already visible.
    const visible: unknown = await entry.contents.executeJavaScript(
      'document.visibilityState === "visible"',
    )
    if (visible !== true) throw new Error('The picture-in-picture tab could not be restored.')
    if (!entry.contents.isDestroyed() && entry.foreground && entry.view.getVisible())
      entry.contents.focus()
  }
  const callTabs = (windowId: number) => {
    const captures = media.snapshot(windowId).captures ?? []
    return [...views.values()].flatMap((entry) => {
      if (entry.windowId !== windowId || !entry.workspace || entry.contents.isDestroyed()) return []
      const url = openableUrl(entry.contents.getURL())
      const teams = url ? isTeamsBrowserUrl(new URL(url)) : false
      const pictureInPicture = !!(entry.videoPictureInPicture || entry.documentPip)
      return teams || pictureInPicture || captures.some((capture) => capture.key === entry.key)
        ? [
            {
              key: entry.key,
              title: entry.contents.getTitle().slice(0, 500),
              url: url ?? '',
              profileId: entry.profileId,
              teams,
              pictureInPicture,
            },
          ]
        : []
    })
  }
  const tabStates = (windowId: number): BrowserTabState[] =>
    [...views.values()].flatMap((entry) => {
      if (
        (entry.windowId !== windowId &&
          detachedPinnedTabs.get(entry.key)?.source.id !== windowId) ||
        !entry.workspace ||
        entry.contents.isDestroyed()
      )
        return []
      const state = entry.activity?.()
      const pip =
        entry.documentPipContents && !entry.documentPipContents.isDestroyed()
          ? entry.pipActivity?.()
          : undefined
      return [
        {
          key: entry.key,
          url: entry.contents.getURL(),
          title: entry.contents.getTitle(),
          badge: state?.badge,
          audible: audioContents(entry).some((contents) => contents.isCurrentlyAudible()),
          muted: entry.contents.isAudioMuted(),
          camera: !!(state?.camera || pip?.camera),
          microphone: !!(state?.microphone || pip?.microphone),
          screenSharing: !!(state?.screenSharing || pip?.screenSharing),
          agent: !!cdp?.connected(JSON.stringify([entry.windowId, entry.key])),
          ...pageLoad(entry),
          lastActivityAt: entry.lastActivityAt,
        },
      ]
    })
  const focusStudio = (entry: Entry) => {
    if (
      !entry.contents.isDestroyed() &&
      (entry.contents.isFocused() || entry.contents.devToolsWebContents?.isFocused()) &&
      !studioContents(entry.window).isDestroyed()
    )
      studioContents(entry.window).focus()
  }
  const fitFullscreen = (entry: Entry) => {
    if (!entry.fullscreenBounds || entry.window.isDestroyed()) return
    const { width, height } = entry.window.contentView.getBounds()
    setBorderRadiusIfChanged(entry, 0)
    if (hasNonZeroSafeAreaInsets(entry.safeAreaInsets)) void applySafeAreaInsets(entry, undefined)
    entry.view.setBounds({ x: 0, y: 0, width, height })
  }
  const exitFullscreen = (entry: Entry, closing = false) => {
    if (!entry.fullscreenBounds) return
    if (closing) {
      if (!entry.fullscreenWindowWasFullscreen && !entry.window.isDestroyed())
        entry.window.setFullScreen(false)
      entry.fullscreenBounds = undefined
      entry.fullscreenWindowWasFullscreen = undefined
      return
    }
    if (!entry.contents.isDestroyed())
      void entry.contents
        .executeJavaScript('document.fullscreenElement && document.exitFullscreen()')
        .catch((error: unknown) => {
          console.error('Could not exit browser fullscreen.', error)
        })
  }
  const closePopups = (entry: Entry) => {
    for (const popup of entry.popups) dismissDocumentPipWindow(popup)
    entry.popups.clear()
  }
  /** Tab events, drained by the shared Browser in that window. */
  const windowTabs = new Map<
    number,
    {
      created: {
        key: string
        url: string
        profileId: string
        active?: boolean
        openerKey?: string
        openAsTab?: boolean
      }[]
      changes: BrowserExtensionTabChange[]
      closed: string[]
      lost: string[]
      moved: { key: string; tab: BrowserWorkspaceTab }[]
      favicons: { key: string; url: string; favicon: string | null }[]
    }
  >()
  const tabEvents = (windowId: number) => {
    let events = windowTabs.get(windowId)
    if (!events)
      windowTabs.set(
        windowId,
        (events = { changes: [], created: [], closed: [], lost: [], moved: [], favicons: [] }),
      )
    return events
  }
  const drainTabEvents = (windowId: number, workspace: boolean) => {
    // Thread previews can poll in the same window as the shared Browser.
    if (!workspace) return {}
    const events = windowTabs.get(windowId)
    const extensionChanges = events?.changes.splice(0) ?? []
    const createdTabs = events?.created.splice(0) ?? []
    const closedTabs = events?.closed.splice(0) ?? []
    const lostTabs = events?.lost.splice(0) ?? []
    const movedTabs = events?.moved.splice(0) ?? []
    const faviconUpdates = events?.favicons.splice(0) ?? []
    if (movedTabs.length && !workspaceStates.has(windowId))
      tabCounts.set(windowId, (tabCounts.get(windowId) ?? 1) + movedTabs.length)
    return {
      detachedTabs: detachedTabKeys(windowId),
      ...(extensionChanges.length ? { extensionChanges } : {}),
      ...(createdTabs.length ? { createdTabs } : {}),
      ...(closedTabs.length ? { closedTabs } : {}),
      ...(lostTabs.length ? { lostTabs } : {}),
      ...(movedTabs.length ? { movedTabs } : {}),
      ...(faviconUpdates.length ? { faviconUpdates } : {}),
    }
  }
  /** The Studio window that last showed each shared-browser profile hosts its extension tabs. */
  const profileWindows = new Map<string, { window: BrowserWindow; key: string }>()
  const mediaTab = (entry: Entry): MediaTab => ({
    key: entry.key,
    windowId: entry.windowId,
    profileId: entry.profileId,
    contents: entry.view.webContents,
  })
  const mediaUpdates = new Set<number>()
  const media = createBrowserMedia({
    changed: (windowId) => {
      if (mediaUpdates.has(windowId)) return
      mediaUpdates.add(windowId)
      queueMicrotask(() => {
        mediaUpdates.delete(windowId)
        const window = [...workspaces].find((entry) => entry.id === windowId)
        if (window && !window.isDestroyed() && !studioContents(window).isDestroyed())
          studioContents(window).send('browser:media-changed')
      })
    },
    activityChanged: (contents) => {
      const entry = [...views.values()].find(
        (item) => item.contents.id === contents.id || item.documentPipContents?.id === contents.id,
      )
      if (entry) syncMediaActivity(entry)
    },
    notificationInView: (contents) => {
      const entry = [...views.values()].find((item) => item.contents.id === contents.id)
      // Toolbar focus still counts as viewing the page. A background Studio window does not.
      return !!entry && pageVisible(entry) === true && entry.window.isFocused()
    },
    openThread: preload ? (target) => openThreadMedia(target, indexPath, preload) : undefined,
    tabFor: (contents) => {
      for (const entry of views.values())
        // Handlers can receive a different wrapper object for the same page; compare by ID.
        if (entry.workspace && entry.view.webContents.id === contents.id) return mediaTab(entry)
    },
    canFullscreen: (contents) =>
      [...views.values()].some(
        (entry) =>
          entry.workspace &&
          entry.contents.id === contents.id &&
          entry.view.getVisible() &&
          activeViews.get(entry.windowId)?.key === JSON.stringify([entry.windowId, entry.key]),
      ),
    prepareFullscreen: (contents) => {
      const entry = [...views.values()].find((item) => item.contents.id === contents.id)
      if (entry && !entry.fullscreenBounds)
        entry.fullscreenWindowWasFullscreen = entry.window.isFullScreen()
    },
    tabs: () => [...views.values()].filter((e) => e.workspace).map(mediaTab),
  })
  const extensionGroup = new WeakMap<Entry, { name: string; color: string }>()
  const extensions = createBrowserExtensions({
    moveTab(profileId, contents, { windowId, index }) {
      const entry = entriesByContents.get(contents)
      if (!entry?.workspace || profileId !== entry.profileId || windowId !== entry.windowId)
        throw new Error('Move tabs within their current browser window.')
      const queue = tabEvents(windowId).changes
      if (queue.length >= MAX_EXTENSION_TAB_EVENTS) throw new Error('Too many pending changes.')
      queue.push({ action: 'move', key: entry.key, profileId, index })
    },
    discardTab(profileId, contents) {
      const entry = entriesByContents.get(contents)
      if (
        !entry?.workspace ||
        profileId !== entry.profileId ||
        entry.foreground ||
        entry.formEdited ||
        entry.inactiveAt === undefined ||
        keepsAwake(entry) ||
        entry.videoPictureInPicture ||
        entry.documentPip ||
        hasActiveMedia(entry) ||
        cdp?.connected(JSON.stringify([entry.windowId, entry.key]))
      )
        throw new Error('This tab is in use.')
      entry.sleeping = true
      syncBackgroundThrottling(entry)
      setImmediate(prune)
    },
    onTabGroupsChanged(profileId, groups) {
      for (const entry of views.values()) {
        if (!entry.workspace || entry.profileId !== profileId || entry.contents.isDestroyed())
          continue
        const queue = tabEvents(entry.windowId).changes
        if (queue.length >= MAX_EXTENSION_TAB_EVENTS) continue
        const group = groups.find((g) => g.tabIds.includes(entry.contents.id))
        const previous = extensionGroup.get(entry)
        if (group) {
          const name = group.title.trim().slice(0, 60) || 'Group ' + group.id
          const color =
            group.color === 'green' || group.color === 'orange' || group.color === 'purple'
              ? group.color
              : 'blue'
          if (name !== previous?.name || color !== previous.color)
            queue.push({ action: 'group', profileId, key: entry.key, name, color })
          extensionGroup.set(entry, { name, color })
        } else if (previous) {
          queue.push({ action: 'ungroup', profileId, key: entry.key, name: previous.name })
          extensionGroup.delete(entry)
        }
      }
    },
    create: async (profileId, details) => {
      const url =
        details.url &&
        (openableUrl(details.url) ??
          (extensions.ownsUrl(profileId, details.url) ? details.url : undefined))
      if (!url) throw new Error('Dovo extensions can open web pages and their own pages only.')
      const requested =
        details.windowId === undefined ? undefined : BrowserWindow.fromId(details.windowId)
      const window =
        requested && registered.has(requested) && !requested.isDestroyed()
          ? requested
          : profileWindows.get(profileId)?.window
      if (!window || window.isDestroyed())
        throw new Error('Open this browser profile in Dovo first.')
      const events = tabEvents(window.id)
      if (events.created.length >= MAX_EXTENSION_TAB_EVENTS)
        throw new Error('Too many tabs are waiting to open.')
      // Renderer keys are `${scope}:${tabId}`; reuse the profile's scope so the pane adopts the
      // key as an ordinary tab ID. Scopes may contain colons, tab IDs never do.
      const last = profileWindows.get(profileId)
      const scope =
        last?.window === window && last.key.lastIndexOf(':') > 0
          ? last.key.slice(0, last.key.lastIndexOf(':'))
          : 'extension-tab'
      const key = `${scope}:${randomUUID()}`
      const viewKey = JSON.stringify([window.id, key])
      const entry = createEntry(window, viewKey, key, profileId, true)
      entry.inactiveAt = Date.now()
      entry.url = url
      if (!openableUrl(url)) extensionPages.set(viewKey, { profileId, url })
      entry.loading = loadUntilReady(entry, url).catch((error: unknown) => {
        if (!isAborted(error))
          entry.navigationError = 'The page an extension opened could not be loaded.'
      })
      events.created.push({ key, url, profileId, active: details.active !== false })
      return [entry.view.webContents, window]
    },
    select: (profileId, contents) => {
      const entry = entriesByContents.get(contents)
      if (!entry?.workspace || entry.profileId !== profileId) return
      if (activeViews.get(entry.windowId)?.key !== JSON.stringify([entry.windowId, entry.key]))
        focusedTabs.set(entry.windowId, entry.key)
    },
    close: (contents) => {
      for (const [key, entry] of views) {
        if (entry.view.webContents !== contents) continue
        if (activeViews.get(entry.windowId)?.key === key) activeViews.delete(entry.windowId)
        releaseView(key)
        const events = tabEvents(entry.windowId)
        if (events.closed.length < MAX_EXTENSION_TAB_EVENTS) events.closed.push(entry.key)
        return
      }
    },
    window: (profileId) => {
      const window = profileWindows.get(profileId)?.window
      return window && !window.isDestroyed() ? window : undefined
    },
    find: (window, key, profileId) => {
      const entry = views.get(JSON.stringify([window.id, key]))
      return entry?.workspace &&
        entry.profileId === profileId &&
        !entry.view.webContents.isDestroyed()
        ? entry.view.webContents
        : undefined
    },
  })
  const clearPrivateProfile = (profileId: string, browserSession: Electron.Session) => {
    if (
      !isPrivateBrowserProfile(profileId) ||
      [...views.values()].some((entry) => entry.profileId === profileId)
    )
      return
    forgetPrivateBrowserPermissions(profileId)
    zoom.forget(profileId)
    disposeBrowserDownloads(browserSession)
    downloadSessions.delete(browserSession)
    void Promise.all([
      browserSession.clearStorageData(),
      browserSession.clearCache(),
      browserSession.closeAllConnections(),
    ]).catch((error: unknown) => console.error('Could not clear private browser data.', error))
  }
  const releaseView = (key: string, evicted = false) => {
    if (!evicted) extensionPages.delete(key)
    const entry = views.get(key)
    if (!entry) return
    entry.stopFrames?.()
    exitFullscreen(entry, true)
    focusStudio(entry)
    views.delete(key)
    entriesByContents.delete(entry.contents)
    awakeRequests.delete(key)
    if (activeViews.get(entry.windowId)?.key === key) activeViews.delete(entry.windowId)
    cdp?.remove(key)
    if (entry.workspace) {
      extensions.removeTab(entry.profileId, entry.contents)
      media.releaseTab(entry.contents)
    }
    tls.cancelForTab(entry.windowId, entry.key)
    protocolHandlers.clearForTab(entry.windowId, entry.key)
    passwordStore.clearForTab(entry.windowId, entry.key)
    closePopups(entry)
    entry.window.contentView.removeChildView(entry.view)
    if (!entry.contents.isDestroyed()) entry.contents.close()
    clearPrivateProfile(entry.profileId, entry.browserSession)
  }
  const prune = () => {
    const now = Date.now()
    const inactive = [...views].filter(
      ([key, entry]) =>
        entry.inactiveAt !== undefined &&
        !entry.foreground &&
        !isPrivateBrowserProfile(entry.profileId) &&
        !cdp?.connected(key) &&
        !keepsAwake(entry) &&
        (!entry.formEdited || entry.sleeping) &&
        (!hasActiveConnections(entry) || entry.sleeping) &&
        (entry.sleeping ||
          entry.connectionsEndedAt === undefined ||
          now - entry.connectionsEndedAt >= CONNECTION_EVICTION_GRACE_MS) &&
        !entry.videoPictureInPicture &&
        !entry.documentPip &&
        !hasActiveMedia(entry) &&
        (entry.sleeping ||
          entry.mediaEndedAt === undefined ||
          now - entry.mediaEndedAt >= MEDIA_EVICTION_GRACE_MS),
    )
    inactive.sort((a, b) => a[1].inactiveAt! - b[1].inactiveAt!)
    const rendererWorkingSetKiB =
      typeof app.getAppMetrics === 'function'
        ? app
            .getAppMetrics()
            .filter((metric) => metric.type === 'Tab')
            .reduce((sum, metric) => sum + (metric.memory?.workingSetSize ?? 0), 0)
        : 0
    const { totalBytes, availableBytes } = readHostMemoryHeadroom()
    const limits = adaptiveBrowserTabEvictionLimits(
      totalBytes,
      availableBytes,
      rendererWorkingSetKiB,
    )
    const counts = new Map<number, number>()
    let remainingGlobal = inactive.length
    for (const [, entry] of inactive)
      counts.set(entry.windowId, (counts.get(entry.windowId) ?? 0) + 1)
    for (const [key, entry] of inactive) {
      if (
        !entry.sleeping &&
        (counts.get(entry.windowId) ?? 0) <= limits.maxPerWindow &&
        remainingGlobal <= limits.maxGlobal &&
        now - entry.inactiveAt! < limits.idleMs
      )
        continue
      releaseView(key, true)
      counts.set(entry.windowId, counts.get(entry.windowId)! - 1)
      remainingGlobal--
    }
  }
  const reap = setInterval(prune, 30_000)
  reap.unref()
  const releaseWindow = (window: BrowserWindow, detach: boolean) => {
    if (!detach)
      for (const [key, owner] of detachedPinnedTabs)
        if (owner.target === window) detachedPinnedTabs.delete(key)
    workspaces.delete(window)
    detachedWindows.delete(window.id)
    for (const [source, target] of detachedWindows)
      if (target === window) detachedWindows.delete(source)
    tabCounts.delete(window.id)
    workspaceStates.delete(window.id)
    persistedKeys.delete(window.id)
    tls.cancelForWindow(window.id)
    protocolHandlers.clearForWindow(window.id)
    passwordStore.clearForWindow(window.id)
    pendingReturns.delete(window.id)
    activeViews.delete(window.id)
    windowTabs.delete(window.id)
    focusedTabs.delete(window.id)
    for (const key of extensionPages.keys())
      if (key.startsWith(`[${window.id},`)) extensionPages.delete(key)
    for (const key of awakeRequests.keys())
      if (key.startsWith(`[${window.id},`)) awakeRequests.delete(key)
    media.releaseWindow(window.id)
    for (const [profileId, owner] of profileWindows)
      if (owner.window === window) profileWindows.delete(profileId)
    for (const [key, current] of views) {
      if (current.windowId !== window.id) continue
      current.stopFrames?.()
      exitFullscreen(current, true)
      views.delete(key)
      entriesByContents.delete(current.contents)
      awakeRequests.delete(key)
      cdp?.remove(key)
      if (current.workspace) {
        extensions.removeTab(current.profileId, current.contents)
        media.releaseTab(current.contents)
      }
      closePopups(current)
      if (detach) window.contentView.removeChildView(current.view)
      if (!current.contents.isDestroyed()) current.contents.close()
      clearPrivateProfile(current.profileId, current.browserSession)
    }
  }
  const registerWindow = (window: BrowserWindow) => {
    if (!registered.has(window)) {
      registered.add(window)
      const resizeFullscreen = () => {
        for (const entry of views.values()) if (entry.window === window) fitFullscreen(entry)
      }
      const visibilityChanged = () => {
        for (const entry of views.values()) if (entry.window === window) reportVisibility(entry)
      }
      window.on('minimize', visibilityChanged)
      window.on('restore', visibilityChanged)
      window.on('blur', () => {
        const ui = studioContents(window)
        if (ui.isDestroyed()) return
        awaitingPreviewInput.add(window)
        ui.send('browser:preview-input', { type: 'window-blur' })
      })
      window.on('hide', visibilityChanged)
      window.on('show', visibilityChanged)
      window.on('resize', resizeFullscreen)
      window.on('enter-full-screen', resizeFullscreen)
      window.contentView.on('bounds-changed', resizeFullscreen)
      window.once('closed', () => releaseWindow(window, false))
      // A renderer reload loses its tab IDs. Release their main-process owners too.
      studioContents(window).on('did-start-navigation', (event) => {
        if (event.isMainFrame && !event.isSameDocument) releaseWindow(window, true)
      })
      studioContents(window).on('render-process-gone', () => releaseWindow(window, true))
      const cancelFocusRestore = () => {
        for (const entry of views.values())
          if (entry.windowId === window.id) entry.restoreFocus = false
      }
      studioContents(window).on('before-mouse-event', (_event, input) => {
        if (input.type === 'mouseDown') cancelFocusRestore()
      })
      studioContents(window).on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown' && input.key !== 'Escape') cancelFocusRestore()
      })
    }
  }
  /** One native page per renderer tab key; extension-opened tabs use the same construction. */
  const openProfileLink = async (
    window: BrowserWindow,
    url: string,
    profileId: string,
    source?: Entry,
    disposition?: 'background-tab',
  ) => {
    await extensions.prepare(profileId)
    if (
      disposed ||
      window.isDestroyed() ||
      (source &&
        (source.contents.isDestroyed() ||
          views.get(JSON.stringify([source.windowId, source.key])) !== source))
    )
      return
    const events = tabEvents(window.id)
    if (
      events.created.length >= MAX_EXTENSION_TAB_EVENTS ||
      [...views.values()].filter((entry) => entry.windowId === window.id).length >= 100
    )
      throw new Error('Close a tab before opening more links.')
    const key = `routed:${randomUUID()}`
    const child = createEntry(window, JSON.stringify([window.id, key]), key, profileId, true)
    child.inactiveAt = Date.now()
    setVisible(child, false)
    child.url = url
    child.loading = loadUntilReady(child, url).catch((cause: unknown) => {
      if (!isAborted(cause))
        child.navigationError = cause instanceof Error ? cause.message : String(cause)
    })
    events.created.push({
      key,
      url,
      profileId,
      active: disposition !== 'background-tab',
      ...(disposition ? { openAsTab: true } : {}),
      ...(source ? { openerKey: source.key } : {}),
    })
    return true
  }
  const routeProfileLink = (source: Entry, url: string, disposition?: 'background-tab') => {
    const profileId = websiteLinkProfile(source.profileId, url)
    if (!profileId || profileId === source.profileId) return false
    void openProfileLink(source.window, url, profileId, source, disposition).catch(
      (cause: unknown) => {
        source.navigationError = `Could not open the link in its browser profile: ${String(cause)}`
      },
    )
    return true
  }
  const openContextTab = (source: Entry, input: string) => {
    const httpUrl = openableUrl(input)
    const viewSourceUrl = httpUrl ? undefined : openableViewSourceUrl(input)
    const url = httpUrl ?? viewSourceUrl
    if (!url || source.openedTabLinks.length >= MAX_OPENED_LINKS) return
    const profileId = httpUrl
      ? (websiteLinkProfile(source.profileId, httpUrl) ?? source.profileId)
      : source.profileId
    source.openedTabLinks.push({ url, profileId })
  }
  const createEntry = (
    window: BrowserWindow,
    viewKey: string,
    key: string,
    profileId: string,
    workspace: boolean,
    options?: Electron.WebContentsViewConstructorOptions,
  ) => {
    const view = new WebContentsView({
      ...options,
      webPreferences: {
        ...options?.webPreferences,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Navigation must not take focus from another tab or the Studio editor.
        // Selection and deliberate page clicks manage native focus instead.
        focusOnNavigation: false,
        // Run sandboxed lifecycle preloads in subframes, without exposing Node to websites.
        nodeIntegrationInSubFrames: true,
        // The session preload supplies Document PiP through a same-origin native popup.
        // Keep Electron's broken native implementation disabled (electron#39633).
        disableBlinkFeatures: 'DocumentPictureInPictureAPI',
        partition: workspace
          ? workspacePartition(profileId)
          : `${isPrivateBrowserProfile(profileId) ? '' : 'persist:'}dovo-preview:${profileId}`,
      },
    })
    view.setVisible(false)
    const nativeUserAgent = dovoBrowserUserAgent(view.webContents.getUserAgent())
    const prepareNavigation = configureBrowserIdentity(view.webContents, nativeUserAgent)
    prepareNavigation('about:blank')
    const created: Entry = {
      windowId: window.id,
      window,
      key,
      profileId,
      agentAccess: false,
      workspace,
      foreground: false,
      openedLinks: [],
      openedTabLinks: [],
      popups: new Set(),
      view,
      contents: view.webContents,
      browserSession: view.webContents.session,
      nativeUserAgent,
      prepareNavigation,
      cookiesReady: () =>
        sessionCookies(view.webContents.session, () => keepBrowserSessionCookies(profileId)),
      url: '',
    }
    if (workspace) {
      if (!isPrivateBrowserProfile(profileId))
        healthByPage.set(created.contents, pageHealth(created.contents))
      created.activity = createBrowserTabActivity(view.webContents, () =>
        syncMediaActivity(created),
      )
      created.certificate = observeBrowserCertificate(view.webContents)
    }
    created.find = createBrowserFind(view.webContents)
    if (workspace) downloadsFor(created.browserSession, profileId)
    if (workspace && !routingSessions.has(created.browserSession)) {
      const browserSession = created.browserSession
      routingSessions.add(browserSession)
      browserSession.on('select-webauthn-account', chooseAccount)
      if (process.platform === 'darwin')
        browserSession.on('select-webauthn-authenticator', chooseAuthenticator)
      browserSession.webRequest.onCompleted(({ webContents, statusCode }) => {
        if (webContents && statusCode >= 400) healthByPage.get(webContents)?.response(statusCode)
      })
      browserSession.webRequest.onErrorOccurred(({ webContents, error }) => {
        if (webContents && error !== 'net::ERR_ABORTED') healthByPage.get(webContents)?.failed()
      })
      // webRequest is unavailable to installed extensions. Keep one listener per
      // owned session, and only consider navigations marked by will-navigate.
      browserSession.webRequest.onBeforeRequest((details, respond) => {
        if (details.resourceType !== 'mainFrame' || details.webContentsId === undefined) {
          respond({})
          return
        }
        const source = [...views.values()].find(
          (entry) => entry.contents.id === details.webContentsId,
        )
        const decision = getSharedBrowserPolicyController().evaluateMainFrameUrl(details.url, {
          profileId,
          source: 'request',
          isExtensionUrl:
            details.url.startsWith('chrome-extension://') &&
            extensions.ownsUrl(profileId, details.url),
        })
        if (!decision.allowed) {
          if (source) {
            source.routeNavigation = undefined
            source.navigationError = decision.message
          }
          respond({ cancel: true })
          return
        }
        const navigation = source?.routeNavigation
        if (source) source.routeNavigation = undefined
        const routed =
          !!source &&
          source.workspace &&
          !source.contents.isDestroyed() &&
          navigation !== undefined &&
          navigation.split('#')[0] === details.url.split('#')[0] &&
          details.method === 'GET' &&
          routeProfileLink(source, navigation)
        // Stop the navigation before cancelling its request so Chromium keeps
        // the opener document instead of committing a blocked-request page.
        if (routed) source.contents.stop()
        respond({ cancel: routed })
      })
    }
    view.webContents.once('destroyed', () => {
      const currentKey = JSON.stringify([created.windowId, created.key])
      if (views.get(currentKey) !== created) return
      if (
        activeViews.get(created.windowId)?.key === currentKey &&
        !studioContents(created.window).isDestroyed()
      )
        studioContents(created.window).focus()
      releaseView(currentKey)
      if (created.workspace) {
        const events = tabEvents(created.windowId)
        const targets = !created.pageCreated || created.rendererLost ? events.lost : events.closed
        if (targets.length < MAX_EXTENSION_TAB_EVENTS) targets.push(created.key)
      }
    })
    view.webContents.on('render-process-gone', (_event, details) => {
      if (details.reason !== 'clean-exit') {
        created.rendererLost = true
        created.navigationError = 'This page stopped unexpectedly. Reload to try again.'
      }
    })
    view.webContents.ipc.on('browser:notification-click', (event) => {
      if (created.workspace && event.senderFrame === view.webContents.mainFrame) focusTab(created)
    })
    view.webContents.ipc.on('browser:form-edited', (event) => {
      const frame = event.senderFrame
      if (
        created.workspace &&
        frame &&
        !frame.detached &&
        (frame === created.contents.mainFrame ||
          created.contents.mainFrame.framesInSubtree.includes(frame))
      )
        created.formEdited = true
    })
    view.webContents.ipc.on('browser:video-pip', (event, active: unknown) => {
      if (!created.workspace || !event.senderFrame || typeof active !== 'boolean') return
      created.videoPictureInPicture = active
      syncBackgroundThrottling(created)
    })
    view.webContents.ipc.on('browser:video-pip-return', (event) => {
      if (
        !created.workspace ||
        !event.senderFrame ||
        (event.senderFrame !== view.webContents.mainFrame &&
          !view.webContents.mainFrame.framesInSubtree.includes(event.senderFrame))
      )
        return
      void returnFromPip(created).catch((error: unknown) =>
        console.error('Could not return the video to its tab.', error),
      )
    })
    view.webContents.on('enter-html-full-screen', () => {
      if (
        !created.workspace ||
        activeViews.get(created.windowId)?.key !==
          JSON.stringify([created.windowId, created.key]) ||
        !view.getVisible()
      ) {
        void view.webContents
          .executeJavaScript('document.fullscreenElement && document.exitFullscreen()')
          .catch((error: unknown) => console.error('Could not exit browser fullscreen.', error))
        return
      }
      created.fullscreenBounds ??= view.getBounds()
      fitFullscreen(created)
    })
    view.webContents.on('leave-html-full-screen', () => {
      if (!created.fullscreenBounds) return
      view.setBounds(created.fullscreenBounds)
      created.fullscreenBounds = undefined
      created.fullscreenWindowWasFullscreen = undefined
      setBorderRadiusIfChanged(created, created.borderRadius ?? 0)
      if (hasNonZeroSafeAreaInsets(created.safeAreaInsets))
        void applySafeAreaInsets(created, created.safeAreaInsets)
    })
    view.webContents.on('audio-state-changed', () => syncMediaActivity(created))
    view.webContents.on('did-start-loading', () => {
      created.loadStopped = false
      reachLoadMilestone(created, 'started')
    })
    view.webContents.on('did-navigate', () => {
      reachLoadMilestone(created, 'committed')
      created.formEdited = false
      created.rendererLost = false
      created.loadError = undefined
      created.lastCertError = undefined
      created.translation = undefined
      created.targetUrl = ''
      try {
        applyZoom(created)
      } catch (error) {
        created.navigationError = error instanceof Error ? error.message : String(error)
      }
      if (created.documentPip) dismissDocumentPipWindow(created.documentPip)
      created.videoPictureInPicture = false
      syncBackgroundThrottling(created)
      if (hasNonZeroSafeAreaInsets(created.safeAreaInsets) && !created.fullscreenBounds)
        void applySafeAreaInsets(created, created.safeAreaInsets)
    })
    view.webContents.on('did-navigate-in-page', () => syncBackgroundThrottling(created))
    // Service-worker clients.focus() and Chromium's native notification focus follow this path.
    view.webContents.on('focus', () => {
      if (
        created.workspace &&
        !agentConnected(created) &&
        !view.getVisible() &&
        openableUrl(created.contents.getURL()) &&
        !windowTabs.get(created.windowId)?.created.some((tab) => tab.key === created.key)
      )
        focusTab(created)
    })
    // Profile language belongs to the session; site compatibility belongs to each view.
    configureBrowserLanguage(view.webContents.session, profileId, nativeUserAgent)
    spellcheckStore.applyToSession(view.webContents.session, profileId)
    void proxyStore.applyToSession(view.webContents.session, profileId).catch(() => {})
    view.webContents.on('certificate-error', (event, url, error, certificate, callback) => {
      const summary = extractElectronCertSummary(url, error, certificate)
      if (tls.isBypassed(created.profileId, url, summary.fingerprint)) {
        event.preventDefault()
        callback(true)
        return
      }
      created.lastCertError = summary
      callback(false)
    })
    view.webContents.on('select-client-certificate', (event, url, certificateList, callback) => {
      event.preventDefault()
      tls.requestClientCertificate(
        created.windowId,
        created.key,
        created.profileId,
        url,
        certificateList,
        (certificate) => callback(certificate as Electron.Certificate),
      )
    })
    view.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame) return
        reachLoadMilestone(created, 'settled')
        if (errorCode === -3) return
        const matchedCert =
          created.lastCertError && normalizeHost(validatedURL) === created.lastCertError.host
            ? created.lastCertError
            : undefined
        created.loadError = classifyBrowserLoadError(
          errorCode,
          errorDescription,
          validatedURL || created.url,
          matchedCert,
        )
      },
    )
    view.webContents.on('will-prevent-unload', (event) => {
      if (!created.workspace || typeof dialog.showMessageBoxSync !== 'function') return
      // Never block an invisible/headless window with a native modal dialog; permit unload.
      if (
        created.window.isDestroyed() ||
        (typeof created.window.isVisible === 'function' && !created.window.isVisible())
      ) {
        event.preventDefault()
        return
      }
      const response = dialog.showMessageBoxSync(created.window, {
        type: 'warning',
        message: 'Leave site?',
        detail: 'Changes you made may not be saved.',
        buttons: ['Stay', 'Leave'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (response === 1) event.preventDefault()
    })
    view.webContents.on('update-target-url', (_event, url) => {
      created.targetUrl = url
      if (created.workspace) updateHoverLinkOverlay(view.webContents, url)
    })
    view.webContents.ipc.on('browser:protocol-handler-register', (event, payload: unknown) => {
      if (!created.workspace || event.senderFrame !== view.webContents.mainFrame) return
      if (!payload || typeof payload !== 'object') return
      const { scheme, urlTemplate, title } = payload as Record<string, unknown>
      if (typeof scheme !== 'string' || typeof urlTemplate !== 'string') return
      protocolHandlers.requestRegistration({
        windowId: created.windowId,
        key: created.key,
        profileId: created.profileId,
        pageUrl: view.webContents.getURL(),
        scheme,
        urlTemplate,
        title: typeof title === 'string' ? title : undefined,
      })
    })
    view.webContents.ipc.on('browser:protocol-handler-unregister', (event, payload: unknown) => {
      if (!created.workspace || event.senderFrame !== view.webContents.mainFrame) return
      if (!payload || typeof payload !== 'object') return
      const { scheme } = payload as Record<string, unknown>
      if (typeof scheme !== 'string') return
      protocolHandlers.remove(created.profileId, scheme)
    })
    view.webContents.ipc.on('browser:credential-submit', (event, payload: unknown) => {
      if (!created.workspace || event.senderFrame !== view.webContents.mainFrame) return
      if (isPrivateBrowserProfile(created.profileId)) return
      if (!payload || typeof payload !== 'object') return
      const { username, password } = payload as Record<string, unknown>
      if (typeof username !== 'string' || typeof password !== 'string') return
      passwordStore.queueSavePrompt({
        windowId: created.windowId,
        key: created.key,
        profileId: created.profileId,
        pageUrl: view.webContents.getURL(),
        username,
        password,
      })
    })
    view.webContents.ipc.on('browser:webmcp-tools', (event, payload: unknown) => {
      if (!created.workspace || event.senderFrame !== view.webContents.mainFrame) return
      if (!payload || typeof payload !== 'object') return
      const { origin, tools } = payload as Record<string, unknown>
      if (typeof origin !== 'string' || !origin) return
      const normalized = normalizeDiscoveredWebMcpTools(origin, tools)
      if (!created.window.isDestroyed()) {
        studioContents(created.window).send('browser:webmcp-tools', {
          key: created.key,
          origin,
          tools: normalized,
        })
      }
    })
    view.webContents.on('dom-ready', () => {
      reachLoadMilestone(created, 'ready')
      // A new document's preload has no memory of its predecessor's selection state.
      reportVisibility(created)
      const contents = view.webContents
      // Sites such as Teams define Electron drag regions before redirecting to sign-in.
      // Electron retains those regions across navigation, swallowing clicks on the next page.
      // Embedded pages must never define Studio's window chrome; user-origin CSS also wins
      // over a site's !important rules while leaving Studio's own draggable header intact.
      void contents
        .insertCSS('* { -webkit-app-region: no-drag !important; }', { cssOrigin: 'user' })
        .catch((error: unknown) => {
          if (!contents.isDestroyed())
            console.error('Could not disable website drag regions', error)
        })
      if (!/^https?:\/\//i.test(contents.getURL())) return
      if (hasNonZeroSafeAreaInsets(created.safeAreaInsets) && !created.fullscreenBounds)
        void applySafeAreaInsets(created, created.safeAreaInsets)
      samplePageThemeColor(created, navigationRevision, () => navigationRevision)
      void contents
        .executeJavaScriptInIsolatedWorld(1001, [
          { code: websiteCustomization(profileId, contents.getURL()) },
        ])
        .catch((error: unknown) => console.error('Could not apply website customization', error))
    })
    let faviconCandidates: string[] = []
    let declaredFavicons: readonly string[] | undefined
    let navigationRevision = 0
    view.webContents.on('did-change-theme-color', (_event, color) => {
      const normalized = normalizeBrowserThemeColor(color)
      created.metaThemeColor = normalized
      if (normalized) created.themeColor = normalized
      else {
        created.themeColor = null
        samplePageThemeColor(created, navigationRevision, () => navigationRevision)
      }
    })
    const faviconLoader = createBrowserFaviconLoader(
      (url, signal) => view.webContents.session.fetch(url, { signal, credentials: 'include' }),
      (favicon) => {
        if (view.webContents.isDestroyed()) return
        created.favicon = favicon
        if (!created.workspace) return
        const events = tabEvents(created.windowId)
        events.favicons = events.favicons.filter((item) => item.key !== created.key)
        events.favicons.push({ key: created.key, url: view.webContents.getURL(), favicon })
      },
    )
    let otpScanTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleWebmailOtpScan = () => {
      if (isPrivateBrowserProfile(profileId)) return
      if (otpScanTimer) clearTimeout(otpScanTimer)
      otpScanTimer = setTimeout(() => {
        otpScanTimer = undefined
        if (created.contents.isDestroyed()) return
        const currentUrl = created.contents.getURL()
        const currentTitle = created.contents.getTitle()
        if (!shouldAutoScanTabForOtp(currentUrl, currentTitle)) return
        void created.contents
          .executeJavaScriptInIsolatedWorld(1005, [
            { code: `(${readPageTextForOtp.toString()})(12000)` },
          ])
          .then((result: unknown) => {
            if (!result || typeof result !== 'object') return
            const { title, text } = result as { title?: unknown; text?: unknown }
            const codes = extractOtpCandidatesFromPage(
              typeof title === 'string' ? title : currentTitle,
              typeof text === 'string' ? text : '',
            )
            if (!codes.length) return
            let hostLabel = 'Browser tab'
            try {
              const host = new URL(currentUrl).hostname.replace(/^www\./, '')
              if (host) hostLabel = `From ${host}`
            } catch {
              // keep default
            }
            for (const code of codes.slice(0, 2).reverse()) {
              recordTabOtp(code, hostLabel)
            }
          })
          .catch(() => {})
      }, 800)
      otpScanTimer.unref?.()
    }
    view.webContents.once('destroyed', () => {
      if (otpScanTimer) clearTimeout(otpScanTimer)
      otpScanTimer = undefined
      faviconLoader.reset()
    })
    view.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
      if (!isMainFrame || inPlace) return
      reachLoadMilestone(created, 'started')
      created.navigationRevision = ++navigationRevision
      created.loadError = undefined
      created.lastCertError = undefined
      created.translation = undefined
      created.targetUrl = ''
      faviconLoader.reset()
      faviconCandidates = []
      declaredFavicons = undefined
      created.favicon = undefined
      created.metaThemeColor = undefined
      created.themeColor = undefined
    })
    view.webContents.on('page-favicon-updated', (_event, icons) => {
      faviconCandidates = icons
      void faviconLoader.load(view.webContents.getURL(), declaredFavicons ?? icons)
    })
    faviconObserver.attach(view.webContents, (url, icons) => {
      declaredFavicons = icons
      void faviconLoader.load(url, icons)
    })
    created.contents.on('did-finish-load', () => {
      reachLoadMilestone(created, 'settled')
      void faviconLoader.load(created.contents.getURL(), declaredFavicons ?? faviconCandidates)
      samplePageThemeColor(created, navigationRevision, () => navigationRevision)
      scheduleWebmailOtpScan()
      void renderBrowserJson(created.contents)
        .catch((error: unknown) => {
          if (!created.contents.isDestroyed()) console.error('Could not format browser JSON', error)
        })
        .finally(() => {
          created.documentRevision = (created.documentRevision ?? 0) + 1
        })
    })
    created.contents.on('page-title-updated', () => {
      scheduleWebmailOtpScan()
    })
    view.webContents.on('will-navigate', (_event, url) => {
      if (created.workspace) created.routeNavigation = openableUrl(url)
    })
    view.webContents.on('did-stop-loading', () => {
      reachLoadMilestone(created, 'settled')
      created.routeNavigation = undefined
    })
    view.webContents.on('context-menu', async (_event, params) => {
      if (
        !created.workspace ||
        views.get(JSON.stringify([created.windowId, created.key])) !== created
      )
        return
      const navigation = view.webContents.navigationHistory
      const revision = navigationRevision
      const live = () =>
        !view.webContents.isDestroyed() &&
        views.get(JSON.stringify([created.windowId, created.key])) === created &&
        navigationRevision === revision
      const items: Electron.MenuItemConstructorOptions[] = []
      if (
        params.mediaType === 'video' &&
        (params.mediaFlags.canShowPictureInPicture ||
          params.mediaFlags.isShowingPictureInPicture) &&
        params.frame &&
        params.frame === view.webContents.mainFrame
      ) {
        const frame = params.frame
        const frameUrl = frame.url
        const revision = navigationRevision
        const { x, y } = params
        items.push(
          {
            label: params.mediaFlags.isShowingPictureInPicture
              ? 'Exit Picture-in-Picture'
              : 'Picture-in-Picture',
            click: () => {
              if (
                view.webContents.isDestroyed() ||
                view.webContents.mainFrame !== frame ||
                frame.url !== frameUrl ||
                navigationRevision !== revision
              )
                return
              const script = `(async () => {
              const videos = Array.from(document.querySelectorAll('video')).filter((video) => {
                const rect = video.getBoundingClientRect()
                return rect.width > 0 && rect.height > 0 && ${x} >= rect.left && ${x} < rect.right && ${y} >= rect.top && ${y} < rect.bottom
              })
              if (videos.length !== 1) throw new Error('Could not identify the selected video.')
              if (document.pictureInPictureElement === videos[0]) await document.exitPictureInPicture()
              else await videos[0].requestPictureInPicture()
              return true
            })()`
              void frame.executeJavaScript(script, true).catch((error: unknown) => {
                console.error('Could not change picture-in-picture.', error)
              })
            },
          },
          { type: 'separator' },
        )
      }
      items.push(
        { label: 'Back', enabled: navigation.canGoBack(), click: () => navigation.goBack() },
        {
          label: 'Forward',
          enabled: navigation.canGoForward(),
          click: () => navigation.goForward(),
        },
        {
          label: 'Reload',
          click: () => {
            if (live()) view.webContents.reload()
          },
        },
        {
          label: 'Reload without cache',
          click: () => {
            if (live()) view.webContents.reloadIgnoringCache()
          },
        },
        { type: 'separator' },
      )
      if (params.linkURL && openableUrl(params.linkURL))
        items.push(
          {
            label: 'Open link in new tab',
            click: () => {
              if (!live()) return
              openContextTab(created, params.linkURL)
            },
          },
          {
            label: 'Open link in default browser',
            click: () => {
              if (live())
                void shell.openExternal(params.linkURL).catch((error: unknown) => {
                  console.error('Could not open link in default browser.', error)
                })
            },
          },
          {
            label: 'Download linked file',
            click: () => {
              if (live()) view.webContents.downloadURL(params.linkURL)
            },
          },
          { label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) },
          {
            label: 'Send link to thread…',
            click: () => {
              if (!live()) return
              const linkTitle = (params.linkText || view.webContents.getTitle() || params.linkURL)
                .trim()
                .slice(0, 500)
              studioContents(created.window).send('browser:context-action', {
                key,
                action: 'link',
                text: (params.linkText || '').slice(0, 1000),
                url: params.linkURL.slice(0, 4096),
                title: linkTitle,
              })
            },
          },
          { type: 'separator' },
        )
      if (params.mediaType === 'image' || params.mediaType === 'canvas') {
        const { srcURL, x, y, hasImageContents } = params
        const imageUrl = URL.canParse(srcURL) ? new URL(srcURL) : undefined
        if (openableUrl(srcURL))
          items.push({
            label: 'Open image in new tab',
            click: () => {
              if (live()) openContextTab(created, srcURL)
            },
          })
        if (
          imageUrl &&
          ['http:', 'https:', 'data:', 'blob:'].includes(imageUrl.protocol) &&
          !imageUrl.username &&
          !imageUrl.password
        )
          items.push({
            label: 'Download image',
            click: () => {
              if (live()) view.webContents.downloadURL(srcURL)
            },
          })
        items.push({
          label: 'Copy image',
          enabled: hasImageContents,
          click: () => {
            if (hasImageContents && live()) view.webContents.copyImageAt(x, y)
          },
        })
        if (srcURL)
          items.push({ label: 'Copy image address', click: () => clipboard.writeText(srcURL) })
        items.push({
          label: 'Send image to thread…',
          click: () => {
            if (!live()) return
            const targetUrl = (srcURL || view.webContents.getURL()).slice(0, 4096)
            const targetTitle = view.webContents.getTitle().slice(0, 500)
            const dispatch = (image?: string) => {
              if (created.window.isDestroyed()) return
              studioContents(created.window).send('browser:context-action', {
                key,
                action: 'image',
                text: '',
                url: targetUrl,
                title: targetTitle,
                ...(image ? { image } : {}),
              })
            }
            void (async () => {
              try {
                const rect = (await view.webContents.executeJavaScriptInIsolatedWorld(1005, [
                  { code: `(${locateImageRectAtPoint.toString()})(${Number(x)}, ${Number(y)})` },
                ])) as { x: number; y: number; width: number; height: number } | undefined
                if (!live()) return
                if (rect && typeof view.webContents.capturePage === 'function') {
                  const captured = await view.webContents.capturePage(rect)
                  const size = captured.getSize()
                  if (size.width > 0 && size.height > 0) {
                    const maxDim = Math.max(size.width, size.height)
                    const resized =
                      maxDim > 1400
                        ? captured.resize(
                            size.width >= size.height ? { width: 1400 } : { height: 1400 },
                          )
                        : captured
                    const png = resized.toPNG()
                    if (png.length > 0 && png.length <= 4 * 1024 * 1024) {
                      dispatch(`data:image/png;base64,${png.toString('base64')}`)
                      return
                    }
                  }
                }
              } catch {
                // Fall back to sending the image URL without inline image data.
              }
              dispatch()
            })()
          },
        })
        items.push({ type: 'separator' })
      }
      const text =
        params.formControlType === 'input-password' ? '' : params.selectionText.slice(0, 32000)
      const selectedOtp = text ? extractOtpCode(text) : undefined
      if (text)
        items.push(
          { label: 'Copy', click: () => clipboard.writeText(params.selectionText) },
          ...(selectedOtp
            ? [
                {
                  label: `Copy OTP · ${selectedOtp} (sync to phone)`,
                  click: () => {
                    void Promise.resolve(clipboard.writeText(selectedOtp)).catch(() => {})
                    recordTabOtp(selectedOtp, 'Selected OTP')
                  },
                },
              ]
            : []),
          {
            label: 'Search selection in new tab',
            click: () => {
              if (!live()) return
              try {
                openContextTab(created, websiteSearchUrl(profileId, text))
              } catch (error) {
                console.error('Could not search selected text.', error)
              }
            },
          },
          {
            label: 'Add selection to thread…',
            click: () =>
              studioContents(created.window).send('browser:context-action', {
                key,
                action: 'selection',
                text,
                url: view.webContents.getURL().slice(0, 4096),
                title: view.webContents.getTitle().slice(0, 500),
              }),
          },
        )
      if (params.isEditable) {
        const spellItems = buildSpellcheckContextMenuItems({
          misspelledWord: params.misspelledWord,
          dictionarySuggestions: params.dictionarySuggestions,
          live,
          replaceMisspelling: (suggestion) => view.webContents.replaceMisspelling(suggestion),
          addWord: (word) => view.webContents.session.addWordToSpellCheckerDictionary?.(word),
        })
        if (spellItems.length) items.unshift(...spellItems)
        items.push({ role: 'cut', enabled: !!text }, { role: 'paste' }, { role: 'selectAll' })
        const pageUrl = openableUrl(view.webContents.getURL())
        if (pageUrl && !isPrivateBrowserProfile(profileId)) {
          const matchingCreds = passwordStore.listSummaries(profileId, pageUrl)
          if (matchingCreds.length) {
            items.push({
              label: 'Fill saved login',
              submenu: matchingCreds.slice(0, 10).map((cred) => ({
                label: cred.username,
                click: () => {
                  if (!live()) return
                  const secret = passwordStore.decryptCredential(profileId, cred.id)
                  if (!secret) return
                  void view.webContents
                    .executeJavaScriptInIsolatedWorld(1005, [
                      {
                        code: `(${fillBrowserCredential.toString()})(${JSON.stringify(secret.origin)}, ${JSON.stringify(secret.username)}, ${JSON.stringify(secret.password)})`,
                      },
                    ])
                    .catch(() => {})
                },
              })),
            })
          }
        }
        if (pageUrl && params.formControlType !== 'input-password') {
          let pageOrigin = ''
          try {
            pageOrigin = new URL(pageUrl).origin
          } catch {
            pageOrigin = ''
          }
          if (pageOrigin) {
            const rawClip = clipboard.readText()
            const clipText = typeof rawClip === 'string' ? rawClip : await rawClip.catch(() => '')
            if (!live()) return
            const otpCandidates = findRecentOtpCodes([
              ...(clipText ? [{ text: clipText, label: 'Clipboard' }] : []),
              ...(browserWindows?.recentClipboardTexts?.() ?? []),
              ...activeTabOtpSources(),
            ])
            const fillOtp = (code: string) => {
              if (!live()) return
              void view.webContents
                .executeJavaScriptInIsolatedWorld(1005, [
                  {
                    code: `(${fillBrowserOtp.toString()})(${JSON.stringify(pageOrigin)}, ${JSON.stringify(code)})`,
                  },
                ])
                .catch(() => {})
            }
            if (otpCandidates.length === 1) {
              const single = otpCandidates[0]!
              items.push({
                label: `Fill OTP · ${single.code}${single.label !== 'Clipboard' ? ` (${single.label})` : ''}`,
                click: () => fillOtp(single.code),
              })
            } else if (otpCandidates.length > 1) {
              items.push({
                label: 'Fill OTP',
                submenu: otpCandidates.map((candidate) => ({
                  label: `${candidate.code} · ${candidate.label}`,
                  click: () => fillOtp(candidate.code),
                })),
              })
            }
          }
        }
      }
      items.push(
        { type: 'separator' },
        { label: 'Copy page address', click: () => clipboard.writeText(view.webContents.getURL()) },
        {
          label: 'Add page to thread…',
          click: () =>
            studioContents(created.window).send('browser:context-action', {
              key,
              action: 'page',
              text: '',
              url: view.webContents.getURL().slice(0, 4096),
              title: view.webContents.getTitle().slice(0, 500),
            }),
        },
        ...(!isPrivateBrowserProfile(profileId) && openableUrl(view.webContents.getURL())
          ? [
              {
                label: 'Copy OTP from page (sync to phone)',
                click: () => {
                  if (!live()) return
                  const currentUrl = view.webContents.getURL()
                  const currentTitle = view.webContents.getTitle()
                  void view.webContents
                    .executeJavaScriptInIsolatedWorld(1005, [
                      { code: `(${readPageTextForOtp.toString()})(12000)` },
                    ])
                    .then((result: unknown) => {
                      if (!live() || !result || typeof result !== 'object') return
                      const { title, text } = result as { title?: unknown; text?: unknown }
                      const codes = extractOtpCandidatesFromPage(
                        typeof title === 'string' ? title : currentTitle,
                        typeof text === 'string' ? text : '',
                      )
                      const code = codes[0]
                      if (!code) return
                      void Promise.resolve(clipboard.writeText(code)).catch(() => {})
                      let hostLabel = 'Browser tab'
                      try {
                        const host = new URL(currentUrl).hostname.replace(/^www\./, '')
                        if (host) hostLabel = `From ${host}`
                      } catch {
                        // keep default
                      }
                      recordTabOtp(code, hostLabel)
                    })
                    .catch(() => {})
                },
              },
            ]
          : []),
      )
      const page = openableUrl(view.webContents.getURL())
      if (page) {
        items.push({
          label: 'Open page in default browser',
          click: () => {
            if (live())
              void shell.openExternal(page).catch((error: unknown) => {
                console.error('Could not open page in default browser.', error)
              })
          },
        })
        const origin = new URL(page).origin
        const permissions = browserPermissions(profileId)
        items.push(
          { type: 'separator' },
          {
            label: `Allow notifications from ${origin}`,
            type: 'checkbox',
            checked: permissions.notification(origin) === true,
            click: (item) => permissions.setNotification(origin, item.checked),
          },
        )
      }
      items.push(
        { type: 'separator' },
        {
          label: 'Save page as…',
          click: () => {
            if (live())
              void savePageAs(created).catch((error: unknown) => {
                console.error('Could not save page.', error)
              })
          },
        },
        ...(page
          ? [
              {
                label: 'View page source',
                click: () => {
                  if (live()) {
                    try {
                      viewPageSource(created)
                    } catch (error) {
                      console.error('Could not open page source.', error)
                    }
                  }
                },
              },
              {
                label: 'Translate page…',
                click: () =>
                  studioContents(created.window).send('browser:context-action', {
                    key,
                    action: 'translate',
                    text: '',
                    url: page,
                    title: view.webContents.getTitle().slice(0, 500),
                  }),
              },
            ]
          : []),
        {
          label: 'Print…',
          click: () => {
            if (live())
              void printPage(created).catch((error: unknown) => {
                console.error('Could not print page.', error)
              })
          },
        },
        {
          label: 'Inspect element',
          click: () => {
            if (live()) view.webContents.inspectElement(params.x, params.y)
          },
        },
      )
      Menu.buildFromTemplate(items).popup({ window: created.window })
    })
    view.webContents.setIgnoreMenuShortcuts(workspace)
    const pipWindowOptions = workspace
      ? authorizeDocumentPip(
          view.webContents,
          () =>
            !pageVisible(created) &&
            browserPermissions(profileId).site(new URL(view.webContents.getURL()).origin)
              .permissions['automatic-pip'] === 'allow',
        )
      : () => undefined
    const trackPopup = (
      popup: BrowserWindow,
      contents: Electron.WebContents,
      documentPip = false,
      disallowReturn = false,
    ) => {
      if (
        views.get(JSON.stringify([created.windowId, created.key])) !== created ||
        !created.workspace
      ) {
        popup.close()
        return
      }
      if (documentPip) {
        created.documentPip = popup
        created.documentPipContents = contents
        created.pipActivity = createBrowserTabActivity(contents, () => syncMediaActivity(created))
        contents.on('audio-state-changed', () => syncMediaActivity(created))
        contents.setAudioMuted(view.webContents.isAudioMuted())
        const keepOnTop = () => {
          if (popup.isDestroyed()) return
          popup.setAlwaysOnTop(true, 'floating')
          if (process.platform === 'darwin')
            popup.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
          else if (process.platform === 'linux') popup.setVisibleOnAllWorkspaces(true)
        }
        keepOnTop()
        popup.on('show', keepOnTop)
        popup.on('restore', keepOnTop)
        if (process.platform !== 'linux' && !popup.isDestroyed()) popup.showInactive()
        view.webContents.setBackgroundThrottling(false)
        // A PiP document must never navigate away from its inherited origin.
        contents.on('will-navigate', (event) => event.preventDefault())
        contents.on('will-redirect', (event) => event.preventDefault())
        if (!disallowReturn)
          contents.on('context-menu', () => {
            Menu.buildFromTemplate([
              {
                label: 'Return to tab',
                click: () => {
                  void returnFromPip(created)
                    .then(() => {
                      dismissDocumentPipWindow(popup)
                    })
                    .catch((error) => console.error('Could not return the call to its tab.', error))
                },
              },
            ]).popup({ window: popup })
          })
      } else {
        // Auth windows have no tab controls, but remain browser pages in the opener's
        // profile. Extensions need a tab/window identity for their scripts and APIs.
        extensions.addTab(profileId, contents, popup)
        popup.on('focus', () => extensions.selectTab(profileId, contents))
      }
      created.popups.add(popup)
      popup.once('closed', () => {
        created.popups.delete(popup)
        if (!documentPip) extensions.removeTab(profileId, contents)
        if (created.documentPip === popup) {
          created.documentPip = undefined
          created.documentPipContents = undefined
          created.pipActivity = undefined
          if (!view.webContents.isDestroyed()) syncMediaActivity(created)
        }
      })
      httpOnly(contents, undefined, (targetUrl) => {
        void externalHandoff
          .handle({
            window: created.window,
            url: targetUrl,
            sourceUrl: contents.isDestroyed() ? undefined : contents.getURL(),
          })
          .catch((error: unknown) => {
            console.error('Could not open external app handoff.', error)
          })
      })
      contents.setIgnoreMenuShortcuts(true)
      contents.on('before-input-event', (_event, input) => syncMenuShortcuts(contents, input))
      contents.setWindowOpenHandler((details) => {
        if (externalAppHandoffUrl(details.url)) {
          void externalHandoff
            .handle({
              window: created.window,
              url: details.url,
              sourceUrl: contents.isDestroyed() ? undefined : contents.getURL(),
            })
            .catch((error: unknown) => {
              console.error('Could not open external app handoff.', error)
            })
          return { action: 'deny' }
        }
        if (details.postBody) created.navigationError = POST_REFUSED
        else queueLink(created, details.url)
        return { action: 'deny' }
      })
    }
    let openingPopups = 0
    view.webContents.setWindowOpenHandler((details) => {
      if (
        !created.workspace ||
        views.get(JSON.stringify([created.windowId, created.key])) !== created
      )
        return { action: 'deny' }
      const allowed = getSharedBrowserPolicyController().evaluateWindowOpenUrl(
        details.url || 'about:blank',
        { profileId },
      )
      if (!allowed.allowed) {
        created.navigationError = allowed.message
        return { action: 'deny' }
      }
      const pipOptions = pipWindowOptions(details)
      if (pipOptions) {
        for (const entry of views.values())
          if (entry.documentPip) dismissDocumentPipWindow(entry.documentPip)
        return {
          action: 'allow',
          overrideBrowserWindowOptions: pipOptions,
          createWindow: (options) => {
            const disallowReturn = documentPipDisallowsReturn(
              details.features,
              new URL(view.webContents.getURL()),
            )
            const pip = createDocumentPipWindow(
              options,
              view.webContents.getURL(),
              () => returnFromPip(created),
              !disallowReturn,
            )
            trackPopup(pip.window, pip.contents, true, disallowReturn)
            if (!disallowReturn) {
              const header = pip.window.webContents
              header.once('did-finish-load', () => {
                if (created.documentPip !== pip.window || view.webContents.isDestroyed()) return
                const stop = observeSourceLens(view.webContents, profileId, (lens) => {
                  if (!header.isDestroyed()) header.send('browser:source-lens', lens)
                })
                if (stop) pip.window.once('closed', stop)
              })
            }
            return pip.contents
          },
        }
      }
      if (details.frameName?.startsWith(DOCUMENT_PIP_NAME)) return { action: 'deny' }
      if (externalAppHandoffUrl(details.url)) {
        void externalHandoff
          .handle({
            window: created.window,
            url: details.url,
            sourceUrl: view.webContents.isDestroyed() ? undefined : view.webContents.getURL(),
          })
          .catch((error: unknown) => {
            console.error('Could not open external app handoff.', error)
          })
        return { action: 'deny' }
      }
      const popupUrl =
        openableUrl(details.url) ??
        (details.url === '' || details.url === 'about:blank' ? 'about:blank' : undefined)
      if (browserWindows && popupRequest(details) && popupUrl) {
        if (created.popups.size + openingPopups >= MAX_POPUPS) return { action: 'deny' }
        return {
          action: 'allow',
          createWindow: (options) => {
            // Adopt Electron's pending guest once. Loading the URL again would lose
            // the real opener, POST body and the site's window.close/postMessage flow.
            const id = randomUUID()
            const key = `popup:${id}`
            const child = createEntry(
              created.window,
              JSON.stringify([created.windowId, key]),
              key,
              profileId,
              true,
              options,
            )
            child.prepareNavigation(popupUrl)
            child.pageCreated = true
            child.url = popupUrl
            openingPopups++
            void browserWindows
              .create(true, true)
              .then((target) => {
                if (
                  views.get(JSON.stringify([created.windowId, created.key])) !== created ||
                  created.contents.isDestroyed() ||
                  child.contents.isDestroyed() ||
                  target.isDestroyed()
                ) {
                  if (!target.isDestroyed()) target.destroy()
                  releaseView(JSON.stringify([child.windowId, key]))
                  return
                }
                registerWindow(target)
                target.setParentWindow(created.window)
                moveEntry(child, target)
                created.popups.add(target)
                target.once('closed', () => created.popups.delete(target))
                child.contents.once('destroyed', () => {
                  if (!target.isDestroyed()) target.close()
                })
                const tab: BrowserWorkspaceTab = {
                  id,
                  kind: 'web',
                  profileId,
                  url: popupUrl,
                  title: '',
                }
                tabEvents(target.id).moved.push(movedTab(key, tab, child))
                workspaceStates.set(target.id, { tabs: [{ key, tab }], activeId: id })
                studioContents(target).send('browser:focus-workspace')
              })
              .catch((error: unknown) => {
                releaseView(JSON.stringify([child.windowId, key]))
                created.navigationError = `Could not open website popup: ${String(error)}`
              })
              .finally(() => {
                openingPopups--
              })
            return child.contents
          },
        }
      }
      const pageOnly = browserWindows?.pageOnly?.(created.window) ?? false
      if (details.postBody && !pageOnly) {
        // Never replay a form POST as a GET tab; load it here, or refuse it visibly.
        const url = openableUrl(details.url)
        const options = url && postNavigation(details)
        if (!url || !options) created.navigationError = POST_REFUSED
        else {
          created.prepareNavigation(url)
          created.view.webContents.loadURL(url, options).catch((error: unknown) => {
            // A newer navigation or a stop by the user ends this one; that is not a failure.
            if (!isAborted(error) && !created.loadStopped) created.navigationError = POST_FAILED
          })
        }
        return { action: 'deny' }
      }
      // Explicit link-domain preferences also apply to window.open popup requests.
      const background = details.disposition === 'background-tab'
      if (
        !details.postBody &&
        openableUrl(details.url) &&
        routeProfileLink(created, details.url, background ? 'background-tab' : undefined)
      )
        return { action: 'deny' }
      if (!pageOnly && popupRequest(details) && openableUrl(details.url)) {
        if (created.popups.size >= MAX_POPUPS) return { action: 'deny' }
        // The popup keeps the opener's session (profile) and sandbox; it never gets Node.
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: created.window,
            autoHideMenuBar: true,
            webPreferences: {
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              disableBlinkFeatures: 'DocumentPictureInPictureAPI',
              // Session extension preloads also run in cross-origin auth frames.
              nodeIntegrationInSubFrames: true,
              webviewTag: false,
            },
          },
        }
      }
      if (
        details.disposition !== 'other' &&
        (openableUrl(details.url) || details.url === 'about:blank' || details.url === '')
      ) {
        const events = tabEvents(created.windowId)
        if (
          events.created.length >= MAX_EXTENSION_TAB_EVENTS ||
          [...views.values()].filter((entry) => entry.windowId === created.windowId).length >= 100
        )
          return { action: 'deny' }
        return {
          action: 'allow',
          // Studio owns preview cleanup. Electron must not destroy a promoted tab
          // when its opener closes or its inactive renderer is evicted.
          outlivesOpener: true,
          createWindow: (options) => {
            const childKey = `${created.key.slice(0, created.key.lastIndexOf(':') + 1)}${randomUUID()}`
            const child = createEntry(
              created.window,
              JSON.stringify([created.windowId, childKey]),
              childKey,
              profileId,
              true,
              options,
            )
            child.prepareNavigation(details.url)
            child.pageCreated = true
            child.inactiveAt = Date.now()
            child.url = openableUrl(details.url) ?? 'about:blank'
            events.created.push({
              key: childKey,
              url: child.url === 'about:blank' ? '' : child.url,
              profileId,
              active: !background,
              ...(background ? { openAsTab: true } : {}),
              openerKey: created.key,
            })
            return child.view.webContents
          },
        }
      }
      return { action: 'deny' }
    })
    view.webContents.on('did-create-window', (popup, details) => {
      configureBrowserIdentity(popup.webContents, nativeUserAgent)(details.url)
      trackPopup(popup, popup.webContents)
    })
    const containingPreview = () =>
      created.workspace &&
      [...views.values()].find(
        (entry) =>
          entry.windowId === created.windowId &&
          entry.view.getVisible() &&
          !entry.splitView &&
          entry.previewBackgroundKey &&
          (entry === created || entry.previewBackgroundKey === created.key),
      )
    let pressedOpener: string | undefined
    view.webContents.on('before-mouse-event', (event, input) => {
      if ((input.type === 'mouseDown' || input.type === 'mouseUp') && input.button === 'left') {
        const preview = containingPreview()
        if (preview && preview !== created) {
          // The visible opener is a return target. Never forward this press to the website.
          event.preventDefault()
          if (input.type === 'mouseDown') pressedOpener = preview.key
          else if (pressedOpener === preview.key) {
            pressedOpener = undefined
            studioContents(created.window).send('browser:preview-input', {
              type: 'opener-click',
              key: preview.key,
            })
          }
          return
        }
        pressedOpener = undefined
        if (preview && input.type === 'mouseDown' && awaitingPreviewInput.delete(created.window))
          studioContents(created.window).send('browser:preview-input', {
            type: 'page-input',
            key: preview.key,
          })
      }
      // A site-isolated redirect or extension popup may leave keyboard focus in another
      // renderer. Give the page focus on deliberate clicks, never on polling or resizing.
      if (
        input.type === 'mouseDown' &&
        activeViews.get(created.windowId)?.key === JSON.stringify([created.windowId, created.key])
      )
        view.webContents.focus()
    })
    view.webContents.on('before-input-event', (event, input) => {
      if (
        !created.splitView &&
        created.previewBackgroundKey &&
        input.type === 'keyDown' &&
        !['Alt', 'Meta', 'Control', 'Shift'].includes(input.key) &&
        awaitingPreviewInput.delete(created.window)
      )
        studioContents(created.window).send('browser:preview-input', {
          type: 'page-input',
          key: created.key,
        })
      if (input.type === 'keyDown' && input.key === 'Escape') dismissNativeTooltip(created.window)
      if (input.type === 'keyDown' && input.key === 'Escape' && created.findOpen) {
        event.preventDefault()
        created.findOpen = false
        created.find?.clear()
        studioContents(created.window).send('browser:context-action', {
          key: created.key,
          action: 'close-find',
          text: '',
          url: '',
          title: '',
        })
        return
      }
      if (created.workspace && input.type === 'keyDown' && primaryModifier(input)) {
        const key = input.key.toLowerCase()
        if (['+', '=', '-', '0', 'p', 's', 'u'].includes(key)) {
          event.preventDefault()
          syncMenuShortcuts(view.webContents, input)
          if (key === 'p') {
            if (!input.isAutoRepeat)
              void printPage(created).catch((error: unknown) =>
                console.error('Could not print browser page.', error),
              )
          } else if (key === 's') {
            if (!input.isAutoRepeat)
              void savePageAs(created).catch((error: unknown) =>
                console.error('Could not save browser page.', error),
              )
          } else if (key === 'u') {
            if (!input.isAutoRepeat) {
              try {
                viewPageSource(created)
              } catch (error) {
                console.error('Could not open page source.', error)
              }
            }
          } else {
            try {
              changeZoom(created, key === '0' ? 'reset' : key === '-' ? 'out' : 'in')
            } catch (error) {
              created.navigationError = error instanceof Error ? error.message : String(error)
            }
          }
          return
        }
      }
      if (!created.workspace && !(primaryModifier(input) && input.key.toLowerCase() === 'f')) return
      syncMenuShortcuts(view.webContents, input)
      const key = tabShortcut(input)
      if (!key) return
      // Native views take keyboard focus from the Studio DOM; replay tab shortcuts there.
      event.preventDefault()
      const main = studioContents(created.window)
      if (input.isAutoRepeat || main.isDestroyed()) return
      if (key === 'f') {
        created.findOpen = true
        main.focus()
        main.send('browser:context-action', {
          key: created.key,
          action: 'find',
          text: '',
          url: '',
          title: '',
        })
        return
      }
      const modifiers: Array<'meta' | 'control' | 'shift'> = [
        process.platform === 'darwin' ? 'meta' : 'control',
        ...(input.shift ? (['shift'] as const) : []),
      ]
      const keyCode = input.shift ? key.toUpperCase() : key
      main.focus()
      main.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
      main.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    })
    visibility.attachSession(view.webContents.session)
    if (workspace) {
      // Shared-browser pages may ask to share a tab or use the camera/microphone, never silently.
      media.attachSession(view.webContents.session, profileId)
      media.attachTab(view.webContents)
    } else {
      view.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) =>
        callback(false),
      )
      view.webContents.session.setPermissionCheckHandler(() => false)
    }
    httpOnly(
      view.webContents,
      workspace
        ? (url, kind) =>
            (created.pageCreated && url === 'about:blank') ||
            extensions.ownsUrl(profileId, url) ||
            (kind === 'navigate' && (!!openableLocalFileUrl(url) || !!openableViewSourceUrl(url)))
        : undefined,
      workspace
        ? (targetUrl) => {
            const handledUrl = protocolHandlers.resolveUrl(created.profileId, targetUrl)
            if (handledUrl) {
              openContextTab(created, handledUrl)
              return
            }
            void externalHandoff
              .handle({
                window: created.window,
                url: targetUrl,
                sourceUrl: view.webContents.isDestroyed() ? undefined : view.webContents.getURL(),
              })
              .catch((error: unknown) => {
                console.error('Could not open external app handoff.', error)
              })
          }
        : undefined,
    )
    window.contentView.addChildView(view)
    views.set(viewKey, created)
    entriesByContents.set(created.contents, created)
    if (workspace) extensions.addTab(profileId, view.webContents, window)
    registerWindow(window)
    return created
  }
  const trustedWindow = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    // Studio windows differ only by hash (#thread=…, #browser-window=…); paths, queries and
    // foreign origins stay untrusted.
    if (
      !window ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedRendererUrl(
        event.senderFrame.url,
        indexPath,
        process.env.VITE_DEV_SERVER_URL || undefined,
      )
    )
      throw new Error('Untrusted browser request')
    if (!workspaces.has(window) && !new URL(event.senderFrame.url).hash.startsWith('#thread=')) {
      workspaces.add(window)
    }
    registerWindow(window)
    return window
  }
  ipcMain.handle('browser:extensions', async (event, raw: unknown) =>
    extensions.handle(trustedWindow(event), raw),
  )
  /**
   * Turning experimental Browser off must stop extensions now, not when hidden tabs expire.
   * Connection storage owns this channel's reply; this listener only re-reads the saved setting.
   */
  const syncExtensions = async () => {
    const configured = new Set<Electron.Session>()
    for (const entry of views.values()) {
      if (entry.view.webContents.isDestroyed() || configured.has(entry.browserSession)) continue
      configured.add(entry.browserSession)
      configureBrowserLanguage(entry.browserSession, entry.profileId, entry.nativeUserAgent)
    }
    if (await extensions.sync()) return
    extensionPages.clear()
    awakeRequests.clear()
    media.reset()
    // Content scripts outlive their extension in already-open pages, so close those pages too.
    for (const [key, entry] of views) {
      if (!entry.workspace) continue
      if (activeViews.get(entry.windowId)?.key === key) activeViews.delete(entry.windowId)
      releaseView(key)
    }
    windowTabs.clear()
  }
  ipcMain.on('app:settings-write', (event) => {
    try {
      trustedWindow(event)
    } catch {
      return
    }
    setImmediate(() => {
      syncExtensions().catch((error: unknown) => {
        console.error('Browser extensions could not apply the Browser setting.', error)
      })
    })
  })
  const validateWorkspaceState = (state: BrowserWorkspaceState) => {
    if (
      new Set(state.tabs.map(({ key }) => key)).size !== state.tabs.length ||
      new Set(state.tabs.map(({ tab }) => tab.id)).size !== state.tabs.length ||
      !state.tabs.some(({ tab }) => tab.id === state.activeId)
    )
      throw new Error('The browser workspace contains invalid tab identities.')
  }
  const emptyPlaceholder = (tab: BrowserWorkspaceTab) =>
    !tab.url && !tab.pinned && !tab.previewOf && !tab.thread
  const waitForWorkspace = async (window: BrowserWindow) => {
    if (workspaceStates.has(window.id)) return
    studioContents(window).send('browser:focus-workspace')
    let done = () => {}
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await new Promise<void>((resolve, reject) => {
        done = resolve
        let waiters = workspaceWaiters.get(window.id)
        if (!waiters) workspaceWaiters.set(window.id, (waiters = new Set()))
        waiters.add(done)
        timer = setTimeout(
          () =>
            reject(
              new Error('The destination browser is not ready. Tabs were kept in their window.'),
            ),
          10000,
        )
      })
    } finally {
      clearTimeout(timer)
      workspaceWaiters.get(window.id)?.delete(done)
      if (!workspaceWaiters.get(window.id)?.size) workspaceWaiters.delete(window.id)
    }
  }
  /** A renderer sync follows its localStorage save; receipt makes closing the source safe. */
  const waitForAdoption = (window: BrowserWindow, keys: Set<string>) => {
    if ([...keys].every((key) => persistedKeys.get(window.id)?.has(key))) return Promise.resolve()
    let timer: ReturnType<typeof setTimeout> | undefined
    const waiters = adoptionWaiters.get(window.id) ?? new Set()
    adoptionWaiters.set(window.id, waiters)
    const entry = { keys, done: () => {} }
    const pending = new Promise<void>((resolve, reject) => {
      entry.done = resolve
      waiters.add(entry)
      timer = setTimeout(
        () =>
          reject(
            new Error('The main window has not saved the returned tabs yet. Try closing again.'),
          ),
        10000,
      )
    })
    return pending.finally(() => {
      clearTimeout(timer)
      waiters.delete(entry)
      if (!waiters.size) adoptionWaiters.delete(window.id)
    })
  }
  /** Include pages opened/moved since the renderer's last update, before a window can close. */
  const workspaceState = (window: BrowserWindow): BrowserWorkspaceState => {
    const saved = workspaceStates.get(window.id)
    const events = windowTabs.get(window.id)
    const closed = new Set(events?.closed)
    const tabs = new Map(
      (saved?.tabs ?? []).filter(({ key }) => !closed.has(key)).map((item) => [item.key, item]),
    )
    for (const item of events?.moved ?? []) tabs.set(item.key, item)
    for (const item of events?.created ?? [])
      if (!tabs.has(item.key))
        tabs.set(item.key, {
          key: item.key,
          tab: {
            id: randomUUID(),
            url: item.url,
            title: '',
            kind: 'web',
            profileId: item.profileId,
          },
        })
    for (const entry of views.values())
      if (entry.workspace && entry.windowId === window.id && !tabs.has(entry.key))
        tabs.set(entry.key, {
          key: entry.key,
          tab: {
            id: randomUUID(),
            url: entry.contents.getURL() || entry.url,
            title: entry.contents.getTitle().slice(0, 4096),
            kind: 'web',
            profileId: entry.profileId,
            keepAwake: entry.keepAwake,
          },
        })
    const result = [...tabs.values()]
    return { tabs: result, activeId: saved?.activeId ?? result[0]?.tab.id ?? '' }
  }
  /** Move the existing WebContentsView, retaining documents, sign-in, history and live calls. */
  const moveEntry = (entry: Entry, target: BrowserWindow) => {
    const source = entry.window
    const viewKey = JSON.stringify([entry.windowId, entry.key])
    entry.stopFrames?.()
    exitFullscreen(entry, true)
    for (const popup of entry.popups)
      if (!popup.isDestroyed() && popup.getParentWindow() === source) popup.setParentWindow(target)
    if (activeViews.get(source.id)?.key === viewKey) activeViews.delete(source.id)
    setVisible(entry, false)
    source.contentView.removeChildView(entry.view)
    views.delete(viewKey)
    awakeRequests.delete(viewKey)
    extensions.removeTab(entry.profileId, entry.contents)
    entry.windowId = target.id
    entry.window = target
    media.moveTab(entry.contents, target.id)
    entry.inactiveAt = Date.now()
    entry.restoreFocus = false
    views.set(JSON.stringify([target.id, entry.key]), entry)
    target.contentView.addChildView(entry.view)
    extensions.addTab(entry.profileId, entry.contents, target)
    profileWindows.set(entry.profileId, { window: target, key: entry.key })
  }
  const movedTab = (key: string, tab: BrowserWorkspaceTab, entry?: Entry) => ({
    key,
    tab: entry
      ? {
          ...tab,
          url:
            entry.contents.getURL() === 'about:blank'
              ? tab.url
              : entry.contents.getURL() || tab.url,
          title: entry.contents.getTitle().slice(0, 4096) || tab.title,
          favicon: entry.favicon ?? tab.favicon,
        }
      : tab,
  })
  const moveExtensionPage = (sourceKey: string, target: BrowserWindow, key: string) => {
    const page = extensionPages.get(sourceKey)
    if (!page) return
    extensionPages.delete(sourceKey)
    extensionPages.set(JSON.stringify([target.id, key]), page)
  }
  const moveWorkspace = (
    source: BrowserWindow,
    target: BrowserWindow,
    state: BrowserWorkspaceState,
  ) => {
    if (source === target || source.isDestroyed() || target.isDestroyed())
      throw new Error('The destination browser window is unavailable.')
    const existing = workspaceState(target).tabs.filter(({ tab }) => !emptyPlaceholder(tab))
    const incoming = state.tabs
    if (existing.length + incoming.length > 100)
      throw new Error('Close some tabs in the main window before returning these tabs (limit 100).')
    const ids = new Set(existing.map(({ tab }) => tab.id))
    for (const { key, tab } of incoming) {
      const sourceKey = JSON.stringify([source.id, key])
      const targetKey = JSON.stringify([target.id, key])
      const entry = views.get(sourceKey)
      const extensionPage = extensionPages.get(sourceKey)
      if (
        ids.has(tab.id) ||
        views.has(targetKey) ||
        extensionPages.has(targetKey) ||
        (extensionPage && (extensionPage.profileId !== tab.profileId || tab.kind !== 'web')) ||
        (entry && (!entry.workspace || entry.profileId !== tab.profileId || tab.kind !== 'web'))
      )
        throw new Error('The browser tabs changed before they could be moved.')
    }
    registerWindow(target)
    const transferred: BrowserWorkspaceState['tabs'] = []
    for (const { key, tab } of incoming) {
      persistedKeys.get(target.id)?.delete(key)
      const viewKey = JSON.stringify([source.id, key])
      awakeRequests.delete(viewKey)
      if (activeViews.get(source.id)?.key === viewKey) activeViews.delete(source.id)
      const entry = views.get(viewKey)
      if (entry) moveEntry(entry, target)
      moveExtensionPage(viewKey, target, key)
      const item = movedTab(key, tab, entry)
      const owner = detachedPinnedTabs.get(key)
      if (owner) {
        if (owner.source === target) detachedPinnedTabs.delete(key)
        else owner.target = target
      }
      transferred.push(item)
      tabEvents(target.id).moved.push(item)
    }
    const selected = incoming.find(({ tab }) => tab.id === state.activeId)
    if (selected) focusedTabs.set(target.id, selected.key)
    workspaceStates.set(target.id, {
      tabs: [...existing, ...transferred],
      activeId:
        selected?.tab.id ?? workspaceStates.get(target.id)?.activeId ?? incoming[0]?.tab.id ?? '',
    })
    tabCounts.set(target.id, existing.length + transferred.length)
    const movedKeys = new Set(incoming.map(({ key }) => key))
    tabEvents(target.id).closed = tabEvents(target.id).closed.filter((key) => !movedKeys.has(key))
    const sourceState = workspaceStates.get(source.id)
    if (sourceState) sourceState.tabs = sourceState.tabs.filter(({ key }) => !movedKeys.has(key))
    const pending = windowTabs.get(source.id)
    if (pending) {
      pending.moved = pending.moved.filter(({ key }) => !movedKeys.has(key))
      pending.created = pending.created.filter(({ key }) => !movedKeys.has(key))
    }
    tabEvents(source.id).closed.push(...movedKeys)
    studioContents(target).send('browser:focus-workspace')
    if (target.isMinimized()) target.restore()
    target.show()
    target.focus()
  }
  /** Retain external links until the workspace can adopt their native or remote destination. */
  const openWorkspaceTab = async (
    window: BrowserWindow,
    key: string,
    input: BrowserWorkspaceTab,
  ) => {
    const tab = { ...input, url: previewUrl(input.url) }
    if (tab.kind === 'remote' && !tab.runtimeId)
      throw new Error('Choose a computer for this remote browser tab.')
    const events = tabEvents(window.id)
    const checkCapacity = () => {
      if ((tabCounts.get(window.id) ?? 1) + events.moved.length + events.created.length >= 100)
        throw new Error('Close a tab before opening more links.')
    }
    checkCapacity()
    if (tab.kind === 'web') await extensions.prepare(tab.profileId)
    if (disposed || window.isDestroyed()) throw new Error('The browser window has closed.')
    checkCapacity()
    registerWindow(window)
    workspaces.add(window)
    if (tab.kind === 'web') {
      const viewKey = JSON.stringify([window.id, key])
      if (views.has(viewKey)) throw new Error('This browser tab is already open.')
      const page = createEntry(window, viewKey, key, tab.profileId, true)
      page.inactiveAt = Date.now()
      setVisible(page, false)
      page.url = tab.url
      page.keepAwake = tab.keepAwake
      syncBackgroundThrottling(page)
      page.loading = loadUntilReady(page, tab.url).catch((cause: unknown) => {
        if (!isAborted(cause))
          page.navigationError = cause instanceof Error ? cause.message : String(cause)
      })
    }
    // Reuse the workspace's retained handoff queue for both native and remote
    // tabs. Thread previews cannot consume it before Browser mounts.
    events.moved.push({ key, tab })
  }
  ipcMain.handle('preview:browser', async (event, raw: unknown) => {
    const window = trustedWindow(event)
    const parsed = decodeResult(browserCommandSchema, raw)
    // Electron logs rejected IPC errors, including any form values in the schema error's cause.
    if (!parsed.success)
      throw new Error('Invalid browser request. Review the fields and try again.')
    const command = parsed.data
    if (command.action === 'browser-resources') {
      return {
        url: '',
        back: false,
        forward: false,
        resources: browserResourceRows(views.values(), window.id, app.getAppMetrics()),
      }
    }
    if (command.action === 'clear-history') {
      clearLocalBrowserHistory(command.since)
      return
    }
    if (command.action === 'client-cert-respond') {
      tls.respondClientCertificate(command.id, command.fingerprint, command.remember)
      return {
        url: '',
        back: false,
        forward: false,
        clientCertRequests: tls.listClientCertRequests(window.id),
      }
    }
    if (command.action === 'protocol-handler-respond') {
      const updated = protocolHandlers.respondRegistration(command.id, command.allow)
      return {
        url: '',
        back: false,
        forward: false,
        protocolHandlerRequests: protocolHandlers.listPending(window.id),
        ...(updated ? { protocolHandlers: updated } : {}),
      }
    }
    if (command.action === 'passwords-save-respond') {
      passwordStore.respondSavePrompt(command.id, command.decision)
      return {
        url: '',
        back: false,
        forward: false,
        credentialSavePrompts: passwordStore.listPrompts(window.id),
      }
    }
    if (command.action === 'sync-tabs' || command.action === 'detach-tabs') {
      validateWorkspaceState(command)
      // In-flight renderer saves must not reclaim a page that just moved to another window.
      const owned = command.tabs.filter(({ key }) => detachedPinnedTabs.get(key)?.source !== window)
      const keys = new Set(owned.map(({ key }) => key))
      if (command.persisted) {
        persistedKeys.set(window.id, keys)
        for (const waiter of adoptionWaiters.get(window.id) ?? [])
          if ([...waiter.keys].every((key) => keys.has(key))) waiter.done()
      }
      const pending = (windowTabs.get(window.id)?.moved ?? []).filter(({ key }) => !keys.has(key))
      workspaceStates.set(window.id, {
        tabs: [...owned, ...pending],
        activeId: owned.some(({ tab }) => tab.id === command.activeId)
          ? command.activeId
          : (owned[0]?.tab.id ?? ''),
      })
      for (const ready of workspaceWaiters.get(window.id) ?? []) ready()
      workspaces.add(window)
      tabCounts.set(window.id, owned.length)
      if (command.action === 'detach-tabs') {
        const target = await browserWindows?.create()
        if (!target) throw new Error('A separate browser window is unavailable.')
        await waitForWorkspace(target)
        if (window.isDestroyed()) return
        moveWorkspace(window, target, { tabs: owned, activeId: command.activeId })
        detachedWindows.set(window.id, target)
        detachedWorkspaces.add(target)
      }
      return
    }
    if (command.action === 'downloads') {
      const downloads = downloadsFor(
        session.fromPartition(workspacePartition(command.profileId)),
        command.profileId,
      )
      const { operation, id } = command
      if (operation === 'require-scan' || operation === 'disable-scan')
        downloads.setMalwareScanSettings({ enabled: operation === 'require-scan' })
      else if (operation === 'folder') await downloads.showFolder()
      else if (operation !== 'list') {
        if (id === undefined) throw new Error('Choose a download.')
        if (operation === 'pause') downloads.pause(id)
        if (operation === 'resume') downloads.resume(id)
        if (operation === 'cancel') downloads.cancel(id)
        if (operation === 'scan') await downloads.scan(id)
        if (operation === 'open') await downloads.open(id)
        if (operation === 'reveal') downloads.show(id)
        if (operation === 'retry') {
          const previous = downloads.search({ id })[0]
          if (!previous || previous.state !== 'interrupted')
            throw new Error('Download cannot be retried.')
          if (!/^https?:\/\//i.test(previous.url))
            throw new Error('Return to the website to download this file again.')
          await downloads.download({ url: previous.url, saveAs: true })
        }
      }
      let requireDownloadScan: boolean | null
      try {
        requireDownloadScan = downloads.malwareScanSettings().enabled
      } catch {
        // Users must still be able to see downloads and repair an unreadable preference.
        requireDownloadScan = null
      }
      return {
        url: '',
        back: false,
        forward: false,
        requireDownloadScan,
        managedDownloadScan: getSharedBrowserPolicyController().isDownloadMalwareScanRequired(),
        downloads: downloads.search({ limit: 100 }),
      }
    }
    if (command.action === 'save-chrome-helper') {
      if (isPrivateBrowserProfile(command.profileId))
        throw new Error('Choose a regular profile to import.')
      const { filePaths, canceled } = await dialog.showOpenDialog(window, {
        title: 'Save the Chrome tab export helper in a new folder',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (canceled || !filePaths[0] || window.isDestroyed()) return
      const root =
        process.env.VITE_DEV_SERVER_URL && !app.isPackaged
          ? join(app.getAppPath(), '../../tools/chrome-tab-export')
          : join(dirname(indexPath), 'chrome-tab-export')
      const files = await Promise.all(
        ['manifest.json', 'popup.html', 'popup.css', 'popup.js', 'exporter.js'].map(
          async (name) => ({ name, data: await readFile(join(root, name)) }),
        ),
      )
      const folder = await mkdtemp(join(filePaths[0], 'Dovo Chrome Tab Export-'))
      for (const { name, data } of files) await writeFile(join(folder, name), data, { flag: 'wx' })
      return { url: '', back: false, forward: false, chromeHelperFolder: folder }
    }
    if (command.action === 'import-chrome') {
      if (isPrivateBrowserProfile(command.profileId))
        throw new Error('Choose a regular profile to import.')
      const picked = await pickAndImportChromeProfileFiles(window)
      if (!picked.canceled && !window.isDestroyed())
        return { url: '', back: false, forward: false, importedChrome: picked }
      return
    }
    if (command.action === 'open-tab') {
      const target = activeDetachedBrowser(window) ?? window
      await openWorkspaceTab(target, command.key, command.tab)
      if (target !== window) {
        focusedTabs.set(target.id, command.key)
        studioContents(target).send('browser:focus-workspace')
        if (target.isMinimized()) target.restore()
        target.show()
        target.focus()
        return { url: '', back: false, forward: false, focusedWindowId: target.id }
      }
      return
    }
    if (command.action === 'external') {
      getSharedBrowserPolicyController().assertMainFrameNavigationAllowed(previewUrl(command.url))
      await shell.openExternal(previewUrl(command.url))
      return
    }
    const viewKey = JSON.stringify([window.id, command.key])
    let entry = views.get(viewKey)
    const detachedPin = detachedPinnedTabs.get(command.key)
    if (command.action === 'open-chrome' || command.action === 'web-apps') {
      const validateActiveWorkspaceView = (expected?: {
        entry: Entry
        profileId: string
        url: string
      }) => {
        if (window.isDestroyed()) throw new Error('The browser window is no longer open.')
        if (detachedPinnedTabs.get(command.key)?.source === window)
          throw new Error(
            'Open this tab in its detached browser window to launch it in Google Chrome.',
          )
        const current = views.get(viewKey)
        if (
          !current ||
          current.key !== command.key ||
          current.window !== window ||
          current.windowId !== window.id ||
          !current.workspace ||
          current.sleeping ||
          current.contents.isDestroyed()
        )
          throw new Error('Open an active Browser tab before opening it in Google Chrome.')
        const activeKey = activeViews.get(window.id)?.key
        const behindPreview = [...views.values()].some(
          (other) =>
            other !== current &&
            other.windowId === window.id &&
            other.foreground &&
            !other.contents.isDestroyed() &&
            other.previewBackgroundKey === current.key,
        )
        if (
          !current.foreground ||
          behindPreview ||
          (activeKey !== undefined && activeKey !== viewKey)
        )
          throw new Error('Only the active Browser tab can be opened in Google Chrome.')
        const currentUrl = current.contents.getURL()
        if (
          expected &&
          (current !== expected.entry ||
            current.profileId !== expected.profileId ||
            currentUrl !== expected.url)
        )
          throw new Error('The Browser tab changed before Google Chrome could open it.')
        return { entry: current, profileId: current.profileId, url: currentUrl }
      }
      const target = validateActiveWorkspaceView()
      if (command.action === 'web-apps') {
        const { operation, profileId, app: reviewed } = command
        if (profileId !== target.profileId || isPrivateBrowserProfile(profileId))
          throw new Error('Choose an active regular browser profile.')
        const result = { url: target.url, back: false, forward: false, webApps: webApps(profileId) }
        if (operation === 'list') return result
        if (operation === 'inspect' || operation === 'install' || operation === 'install-system') {
          const candidate = await inspectWebApp(target.entry.contents)
          getSharedBrowserPolicyController().assertChromeLaunchAllowed({
            profileId,
            url: candidate.url,
            mode: 'app',
          })
          validateActiveWorkspaceView(target)
          if (operation === 'inspect') return { ...result, candidate }
          if (
            reviewed?.name !== candidate.name ||
            reviewed.url !== candidate.url ||
            reviewed.manifestId !== candidate.manifestId
          )
            throw new Error('The app changed. Review it again.')
          if (operation === 'install-system') {
            const { manifestId, url } = candidate
            if (!manifestId) throw new Error('Check the web app identity again.')
            const answer = await dialog.showMessageBox(window, {
              type: 'question',
              buttons: ['Cancel', 'Install on computer'],
              defaultId: 0,
              cancelId: 0,
              message: 'Install ' + candidate.name + ' with Google Chrome?',
              detail:
                'Chrome will open this page in a separate app profile and add the app to your computer.\n\nPage: ' +
                target.url +
                '\nStart URL: ' +
                url,
            })
            if (answer.response !== 1) return { ...result, webAppCanceled: true }
            const saved = await changeWebApp(profileId, 'install', candidate, () =>
              manageSystemApp(
                { operation, profileId, url, manifestId, page: target.url },
                { assertStillValid: () => validateActiveWorkspaceView(target) },
              ),
            )
            return { ...result, webApps: saved }
          }
          const { name, url } = candidate
          return { ...result, webApps: await changeWebApp(profileId, 'install', { name, url }) }
        }
        const installed = result.webApps.find(
          (row) =>
            row.url === reviewed?.url &&
            row.name === reviewed.name &&
            row.manifestId === reviewed.manifestId,
        )
        if (!installed) throw new Error('The app is no longer installed.')
        if (installed.manifestId) {
          if (operation !== 'uninstall-system')
            throw new Error('Use the computer’s app launcher to open this app.')
          const answer = await dialog.showMessageBox(window, {
            type: 'question',
            buttons: ['Cancel', 'Uninstall'],
            defaultId: 0,
            cancelId: 0,
            message: 'Uninstall ' + installed.name + ' from this computer?',
            detail:
              'Chrome will remove the installed app and its shortcuts. Close the app and save your work first.\n\n' +
              installed.url,
          })
          if (answer.response !== 1) return { ...result, webAppCanceled: true }
          const manifestId = installed.manifestId
          const saved = await changeWebApp(profileId, 'remove', installed, () =>
            manageSystemApp(
              { operation, profileId, url: installed.url, manifestId },
              { assertStillValid: () => validateActiveWorkspaceView(target) },
            ),
          )
          return { ...result, webApps: saved }
        }
        if (operation === 'uninstall-system') throw new Error('This app is saved only in Dovo.')
        if (operation === 'remove')
          return { ...result, webApps: await changeWebApp(profileId, 'remove', installed) }
        await openBrowserPageInChrome(
          { profileId, url: installed.url, mode: 'app' },
          {
            assertStillValid: () => {
              validateActiveWorkspaceView(target)
              if (!webApps(profileId).some((row) => !row.manifestId && row.url === installed.url))
                throw new Error('The app was removed.')
            },
          },
        )
        return result
      }
      await openBrowserPageInChrome(
        {
          profileId: target.profileId,
          url: target.url,
          ...(command.mode ? { mode: command.mode } : {}),
        },
        {
          assertStillValid: () => {
            validateActiveWorkspaceView(target)
          },
        },
      )
      return
    }
    if (detachedPin?.source === window && command.action === 'set-audio-muted')
      entry = views.get(JSON.stringify([detachedPin.target.id, command.key]))
    if (
      detachedPin?.source === window &&
      command.action !== 'status' &&
      command.action !== 'set-audio-muted' &&
      command.action !== 'focus-detached-browser'
    )
      return
    if (command.action === 'keep-awake') {
      const request = {}
      awakeRequests.set(viewKey, request)
      if (!entry && (command.enabled ?? browserDefaultKeepAwake(command.url))) {
        const url = previewUrl(command.url)
        await extensions.prepare(command.profileId)
        if (awakeRequests.get(viewKey) !== request || window.isDestroyed()) return
        entry = views.get(viewKey)
        if (!entry) {
          entry = createEntry(window, viewKey, command.key, command.profileId, true)
          entry.inactiveAt = Date.now()
          setVisible(entry, false)
          entry.url = url
          entry.loading = loadUntilReady(entry, url)
        }
      }
      if (!entry) return
      if (!entry.workspace || entry.profileId !== command.profileId)
        throw new Error('The tab changed before Keep awake could be updated.')
      entry.keepAwake = command.enabled
      entry.sleeping = false
      syncBackgroundThrottling(entry)
      await entry.loading
      return
    }
    if (command.action === 'sleep') {
      awakeRequests.delete(viewKey)
      if (entry?.workspace) {
        entry.sleeping = true
        syncBackgroundThrottling(entry)
        // Media/PiP remain protected. The regular sweep releases them once activity ends.
        prune()
      }
      return
    }
    if (command.action === 'status' && command.tabCount !== undefined)
      tabCounts.set(window.id, command.tabCount)
    if (command.action === 'focus-detached-browser') {
      const target =
        detachedPin?.source === window ? detachedPin.target : activeDetachedBrowser(window)
      if (!target || target.isDestroyed()) {
        detachedWindows.delete(window.id)
        return { url: '', back: false, forward: false }
      }
      if (command.url) {
        const url = previewUrl(command.url)
        const profileId =
          command.profileId ?? websiteLinkProfile('default', url, 'external') ?? 'default'
        const id = randomUUID()
        const tabKey = `external:${id}`
        await openWorkspaceTab(target, tabKey, {
          id,
          url,
          title: '',
          kind: command.runtimeId ? 'remote' : 'web',
          profileId,
          ...(command.runtimeId ? { runtimeId: command.runtimeId } : {}),
          visitedAt: Date.now(),
        })
        focusedTabs.set(target.id, tabKey)
        studioContents(target).send('browser:focus-workspace')
      } else if (detachedPin?.source === window) {
        focusedTabs.set(target.id, command.key)
        studioContents(target).send('browser:focus-workspace')
      }
      if (target.isMinimized()) target.restore()
      target.show()
      target.focus()
      return { url: '', back: false, forward: false, focusedWindowId: target.id }
    }
    if (command.action === 'browser-windows') {
      const windows = [...new Set([...workspaces, ...(browserWindows?.list() ?? [])])]
        .filter((other) => other !== window && !other.isDestroyed())
        .map((other) => {
          const page = views.get(activeViews.get(other.id)?.key ?? '')
          const title = page?.view.webContents.getTitle() || other.getTitle() || 'Dovo Browser'
          return {
            id: other.id,
            title: `${title} · Window ${other.id}`,
            ...(browserWindows?.isMain?.(other) ? { main: true } : {}),
          }
        })
      return { url: '', back: false, forward: false, windows }
    }
    if (command.action === 'move-tab') {
      if (
        (command.pageOnly && (command.targetWindowId !== undefined || command.targetMain)) ||
        (command.targetMain && command.targetWindowId !== undefined)
      )
        throw new Error('Choose one destination for this browser tab.')
      const extensionPage = extensionPages.get(viewKey)
      const validateSource = () => {
        if (
          window.isDestroyed() ||
          views.get(viewKey) !== entry ||
          extensionPages.get(viewKey) !== extensionPage ||
          (extensionPage &&
            (extensionPage.profileId !== command.tab.profileId || command.tab.kind !== 'web')) ||
          (entry &&
            (!entry.workspace ||
              entry.profileId !== command.tab.profileId ||
              command.tab.kind !== 'web' ||
              entry.view.webContents.isDestroyed()))
        )
          throw new Error('The browser tab changed before it could be moved.')
        if (entry?.fullscreenBounds)
          throw new Error('Exit website fullscreen before moving this tab to another window.')
      }
      // Reject a stale or fullscreen source before creating an otherwise empty destination.
      validateSource()
      const target = command.targetMain
        ? await browserWindows?.main?.()
        : command.targetWindowId === undefined
          ? await browserWindows?.create(command.pageOnly)
          : [...workspaces, ...(browserWindows?.list() ?? [])].find(
              (other) => other.id === command.targetWindowId,
            )
      if (!target || target === window || target.isDestroyed())
        throw new Error('The destination browser window is unavailable.')
      // Loading a new window yields; the source may have closed or entered fullscreen meanwhile.
      validateSource()
      const targetKey = JSON.stringify([target.id, command.key])
      if (views.has(targetKey) || extensionPages.has(targetKey))
        throw new Error('The destination already has this browser tab.')
      if ((tabCounts.get(target.id) ?? 1) + tabEvents(target.id).moved.length >= 100)
        throw new Error('The destination browser window has reached its 100-tab limit.')
      registerWindow(target)
      awakeRequests.delete(viewKey)
      if (activeViews.get(window.id)?.key === viewKey) activeViews.delete(window.id)
      if (entry) moveEntry(entry, target)
      moveExtensionPage(viewKey, target, command.key)
      tabEvents(target.id).moved.push(movedTab(command.key, command.tab, entry))
      const destination = workspaceState(target)
      workspaceStates.set(target.id, {
        tabs: destination.tabs.filter(({ tab }) => !emptyPlaceholder(tab)),
        activeId: command.tab.id,
      })
      const owner = detachedPinnedTabs.get(command.key)
      if (owner) {
        if (owner.source === target) detachedPinnedTabs.delete(command.key)
        else owner.target = target
      } else if (command.targetWindowId === undefined && command.tab.pinned)
        detachedPinnedTabs.set(command.key, { source: window, target })
      const sourceState = workspaceStates.get(window.id)
      if (sourceState) sourceState.tabs = sourceState.tabs.filter(({ key }) => key !== command.key)
      if (target.isMinimized()) target.restore()
      studioContents(target).send('browser:focus-workspace')
      target.show()
      target.focus()
      return { url: '', back: false, forward: false, detachedTabs: detachedTabKeys(window.id) }
    }
    if (command.action === 'close') {
      if (command.confirmBeforeUnload && entry && !entry.contents.isDestroyed()) {
        const targetEntry = entry
        const closed = await new Promise<boolean>((resolve) => {
          let settled = false
          const finish = (didClose: boolean) => {
            if (settled) return
            settled = true
            clearTimeout(fallbackTimer)
            targetEntry.contents.removeListener('destroyed', onDestroyed)
            targetEntry.contents.removeListener('will-prevent-unload', onPrevented)
            resolve(didClose)
          }
          const onDestroyed = () => finish(true)
          const onPrevented = (unloadEvent: Electron.Event) => {
            if (!unloadEvent.defaultPrevented) finish(false)
          }
          // Safety bound in case a renderer hangs without dispatching beforeunload or destroyed.
          const fallbackTimer = setTimeout(() => finish(true), 2000)
          targetEntry.contents.once('destroyed', onDestroyed)
          targetEntry.contents.on('will-prevent-unload', onPrevented)
          targetEntry.contents.close({ waitForBeforeUnload: true })
          if (targetEntry.contents.isDestroyed()) finish(true)
        })
        if (!closed) {
          return {
            url: targetEntry.url,
            back: targetEntry.contents.navigationHistory.canGoBack(),
            forward: targetEntry.contents.navigationHistory.canGoForward(),
            closed: false,
          }
        }
      }
      if (detachedPinnedTabs.get(command.key)?.target === window)
        detachedPinnedTabs.delete(command.key)
      awakeRequests.delete(viewKey)
      if (activeViews.get(window.id)?.key === viewKey) activeViews.delete(window.id)
      if (entry) {
        if (entry.view.getVisible() && entry.previewBackgroundKey) {
          const background = views.get(JSON.stringify([window.id, entry.previewBackgroundKey]))
          if (background) setVisible(background, false)
        }
      }
      releaseView(viewKey)
      if (command.confirmBeforeUnload) {
        return { url: '', back: false, forward: false, closed: true }
      }
      return
    }
    if (command.action === 'hide') {
      if (activeViews.get(window.id)?.key === viewKey) activeViews.delete(window.id)
      if (entry?.key === command.key) {
        if (!command.occluded && entry.previewBackgroundKey) {
          const background = views.get(JSON.stringify([window.id, entry.previewBackgroundKey]))
          if (background) setVisible(background, false)
          entry.previewBackgroundKey = undefined
          entry.splitView = false
        }
        const wasOverlay = !!entry.overlayRaised
        const wasVisible = entry.view.getVisible()
        const wasForeground = entry.foreground
        const wasFullscreen = !!entry.fullscreenBounds
        exitFullscreen(entry)
        entry.restoreFocus = !!(
          command.preserveFocus &&
          (entry.restoreFocus || entry.view.webContents.isFocused())
        )
        // Studio must receive Escape while the native page is hidden. Remember page
        // focus and return it only if the user has not interacted with Studio meanwhile.
        // Raise the real Studio controls over the still-running page. Plain auxiliary
        // windows retain the old hide behavior; Studio windows have sibling UI views.
        const overlay = command.occluded && wasVisible && raiseStudioOverlay(window)
        entry.overlayRaised = !!overlay
        if (!overlay || !command.preserveFocus) focusStudio(entry)
        if (overlay && command.bounds) {
          const bounds = browserViewBounds(window, command.bounds)
          if (bounds) setBoundsIfChanged(entry.view, bounds)
        }
        if (
          overlay &&
          command.background &&
          command.background.key === entry.previewBackgroundKey
        ) {
          const background = views.get(JSON.stringify([window.id, entry.previewBackgroundKey]))
          const bounds = browserViewBounds(window, command.background.bounds)
          if (background && bounds) setBoundsIfChanged(background.view, bounds)
        }
        if (wasOverlay && overlay && wasForeground && !wasFullscreen && !command.preserveFocus)
          return
        setVisible(entry, !!overlay, command.occluded)
        if (!entry.foreground) {
          entry.inactiveAt ??= Date.now()
          entry.mediaActive = hasActiveMedia(entry)
          if (entry.mediaActive) entry.mediaEndedAt = undefined
          entry.connectionsActive = hasActiveConnections(entry)
          if (entry.connectionsActive) entry.connectionsEndedAt = undefined
        }
        prune()
      }
      return
    }
    if (command.action === 'show') {
      const profileId = command.profileId ?? 'default'
      const workspace = !!command.workspaceBrowser
      const extensionPage = workspace ? extensionPages.get(viewKey) : undefined
      const extensionUrl =
        extensionPage?.profileId === profileId &&
        extensionPage.url === command.url &&
        extensions.ownsUrl(profileId, command.url)
      const localFileUrl = workspace ? openableLocalFileUrl(command.url) : undefined
      const viewSourceUrl = workspace ? openableViewSourceUrl(command.url) : undefined
      const url =
        extensionUrl ||
        (entry?.pageCreated &&
          entry.workspace === workspace &&
          entry.profileId === profileId &&
          command.url === 'about:blank')
          ? command.url
          : (localFileUrl ?? viewSourceUrl ?? previewUrl(command.url))
      const showing = { key: viewKey }
      activeViews.set(window.id, showing)
      const background = command.background
        ? views.get(JSON.stringify([window.id, command.background.key]))
        : undefined
      const retained =
        background &&
        background !== entry &&
        background.workspace === workspace &&
        background.taskId === command.taskId &&
        !background.contents.isDestroyed() &&
        (!command.background?.split ||
          (workspace &&
            background.profileId === profileId &&
            !isPrivateBrowserProfile(profileId) &&
            !background.sleeping &&
            /^https?:/.test(background.contents.getURL())))
          ? background
          : undefined
      if (retained && command.background) {
        const backgroundBounds = browserViewBounds(window, command.background.bounds)
        if (backgroundBounds) {
          retained.inactiveAt = undefined
          setBoundsIfChanged(retained.view, backgroundBounds)
          // Paint the live opener immediately, including while the child loads.
          setVisible(retained, true)
          if (command.background.split) {
            retained.previewBackgroundKey = undefined
            retained.splitView = false
            retained.overlayRaised = false
            if (
              window.contentView.children.at(-2) !== retained.view ||
              window.contentView.children.at(-1) !== entry?.view
            )
              window.contentView.addChildView(retained.view)
          } else raiseStudioOverlay(window)
        }
      }
      if (workspace) {
        profileWindows.set(profileId, { window, key: command.key })
        // Extensions load before the profile's first page so content scripts see it.
        await extensions.prepare(profileId).catch((error: unknown) => {
          console.error('Browser extensions could not load for this profile.', error)
        })
        if (activeViews.get(window.id) !== showing) return
        if (
          extensionUrl &&
          (extensionPages.get(viewKey) !== extensionPage || !extensions.ownsUrl(profileId, url))
        ) {
          activeViews.delete(window.id)
          throw new Error('This browser extension is no longer loaded.')
        }
        entry = views.get(viewKey)
      }
      if (entry) {
        entry.inactiveAt = undefined
        entry.mediaEndedAt = undefined
        entry.connectionsEndedAt = undefined
      }
      for (const [key, other] of views) {
        if (other.windowId !== window.id || other === entry || other === retained) continue
        exitFullscreen(other)
        other.restoreFocus = false
        setVisible(other, false)
        other.inactiveAt ??= Date.now()
        other.mediaActive = hasActiveMedia(other)
        if (other.mediaActive) other.mediaEndedAt = undefined
        other.connectionsActive = hasActiveConnections(other)
        if (other.connectionsActive) other.connectionsEndedAt = undefined
        if (other.taskId === command.taskId && !command.agentAccess && !workspace) {
          const hadCdp = !!other.cdp
          other.agentAccess = false
          if (hadCdp) cdp?.revokeConsent(key)
          cdp?.remove(key)
          other.cdp = undefined
        }
      }
      // Shared-browser and thread-preview storage never mix, so a mode change needs a new view.
      if (entry && (entry.profileId !== profileId || entry.workspace !== workspace)) {
        releaseView(viewKey)
        // Releasing the old profile clears this key; this show still owns the replacement.
        activeViews.set(window.id, showing)
        entry = undefined
      }
      const authorizedPage = extensionPages.get(viewKey)
      if (authorizedPage && (!workspace || authorizedPage.profileId !== profileId))
        extensionPages.delete(viewKey)
      entry ??= createEntry(window, viewKey, command.key, profileId, workspace)
      entry.previewBackgroundKey = retained?.key
      entry.splitView = !!retained && !!command.background?.split
      entry.keepAwake = command.keepAwake
      entry.sleeping = false
      // Selection precedes loading/painting. A selected page must not auto-pop out
      // merely because its new renderer is not ready to be displayed yet.
      entry.foreground = true
      reportVisibility(entry)
      prune()
      if (entry.workspace) extensions.selectTab(profileId, entry.view.webContents)
      entry.agentAccess = !!(command.agentAccess && command.taskId && directory)
      entry.taskId = command.taskId
      if (command.agentAccess && command.taskId && directory) {
        cdpPending ??= createBrowserCdp(directory, (key) => {
          const current = views.get(key)
          if (!current) return
          // Keep active agent work alive without selecting, showing or focusing the page.
          if (current.inactiveAt !== undefined) current.inactiveAt = Date.now()
          syncBackgroundThrottling(current)
        }).catch((error) => {
          cdpPending = undefined
          throw error
        })
        cdp = await cdpPending
        if (
          views.get(viewKey) !== entry ||
          activeViews.get(window.id) !== showing ||
          !entry.agentAccess ||
          entry.taskId !== command.taskId ||
          entry.view.webContents.isDestroyed()
        )
          return
        entry.cdp = cdp.register(
          viewKey,
          command.taskId,
          profileId,
          entry.view.webContents,
          command.tabId,
          entry.certificate,
        )
      } else if (entry.cdp) {
        cdp?.revokeConsent(viewKey)
        cdp?.remove(viewKey)
        entry.cdp = undefined
        const anyAgentAccess = [...views.values()].some((candidate) => candidate.agentAccess)
        if (!anyAgentAccess) cdp?.revokeConsent()
      }
      if (activeViews.get(window.id) !== showing) return
      const bounds = browserViewBounds(window, command.bounds)
      if (!bounds) {
        entry.inactiveAt ??= Date.now()
        setVisible(entry, false)
        return
      }
      entry.borderRadius = command.borderRadius ?? 0
      if (entry.fullscreenBounds) entry.fullscreenBounds = bounds
      else {
        setBoundsIfChanged(entry.view, bounds)
        setBorderRadiusIfChanged(entry, entry.borderRadius)
      }
      const retrying = entry.failedLoadUrl === url
      if (entry.url !== url || retrying) {
        entry.failedLoadUrl = undefined
        entry.url = url
        entry.loading =
          retrying || entry.view.webContents.getURL() !== url
            ? loadUntilReady(entry, url)
            : undefined
      }
      syncBackgroundThrottling(entry)
      const loading = entry.loading
      if (loading) {
        try {
          await loading
        } catch (error) {
          if (entry.loading === loading) {
            entry.loading = undefined
            if (!isAborted(error)) entry.failedLoadUrl = url
          }
          // Redirects and a user reload abort loadURL without making the live page unusable.
          if (!isAborted(error)) throw error
        }
        if (entry.loading === loading) entry.loading = undefined
      }
      if (
        views.get(viewKey) !== entry ||
        activeViews.get(window.id) !== showing ||
        entry.url !== url ||
        entry.view.webContents.isDestroyed()
      )
        return
      // Electron requires a live renderer before either device-emulation call.
      // Every concurrent show waits for DOM readiness, including resize commands.
      if (command.viewport) {
        const { width: vw, height: vh } = command.viewport
        const emulation = {
          screenPosition: 'mobile' as const,
          screenSize: {
            width: vw,
            height: vh,
          },
          viewSize: {
            width: vw,
            height: vh,
          },
          deviceScaleFactor: 1,
          scale: Math.min(bounds.width / vw, bounds.height / vh),
          viewPosition: {
            x: 0,
            y: 0,
          },
        }
        const signature = JSON.stringify(emulation)
        if (entry.emulation !== signature) {
          entry.view.webContents.enableDeviceEmulation(emulation)
          entry.emulation = signature
        }
      } else if (entry.emulation !== undefined) {
        entry.view.webContents.disableDeviceEmulation()
        entry.emulation = undefined
      }
      const nextInsets = hasNonZeroSafeAreaInsets(command.safeAreaInsets)
        ? command.safeAreaInsets
        : undefined
      const safeAreaSignature = nextInsets ? JSON.stringify(nextInsets) : ''
      if ((entry.safeAreaSignature ?? '') !== safeAreaSignature) {
        entry.safeAreaInsets = nextInsets
        entry.safeAreaSignature = safeAreaSignature
        if (!entry.fullscreenBounds) await applySafeAreaInsets(entry, nextInsets)
      }
      // Keep the selected page above retained siblings without reattaching it on every resize.
      entry.overlayRaised = false
      if (window.contentView.children.at(-1) !== entry.view)
        window.contentView.addChildView(entry.view)
      setVisible(entry, true)
      if (entry.restoreFocus) {
        entry.restoreFocus = false
        entry.view.webContents.focus()
      }
      return
    }
    if (command.action === 'thread-media-sources')
      return media.setThreadSources(window.id, command.sources)
    if (command.action === 'remote-media-sources')
      return media.setRemoteSources(window.id, command.sources)
    if (command.action === 'media') return media.decide(window.id, command)
    if (command.action === 'media-status') {
      const snapshot = media.snapshot(window.id)
      const states = tabStates(window.id)
      const titles = workspaceState(window).tabs.map(({ tab }) => tab.title)
      for (const [key, owner] of detachedPinnedTabs)
        if (owner.source === window) {
          titles.push(
            ...workspaceState(owner.target)
              .tabs.filter((item) => item.key === key)
              .map(({ tab }) => tab.title),
          )
        }
      const unread =
        states.some((tab) => tab.badge || browserTabBadge(tab.title)) ||
        titles.some((title) => browserTabBadge(title))
      return {
        url: '',
        back: false,
        forward: false,
        ...snapshot,
        callTabs: callTabs(window.id),
        ...(snapshot.mediaRequests?.length
          ? { browserIndicator: 'attention' as const }
          : unread
            ? { browserIndicator: 'unread' as const }
            : {}),
      }
    }
    if (command.action === 'tab-activity') {
      const snapshot = media.snapshot(window.id)
      const now = Date.now()
      const protectedKeys = [...views.values()]
        .filter(
          (entry) =>
            entry.windowId === window.id &&
            entry.workspace &&
            (hasActiveMedia(entry) ||
              (!entry.sleeping &&
                entry.mediaEndedAt !== undefined &&
                now - entry.mediaEndedAt < MEDIA_EVICTION_GRACE_MS) ||
              (!entry.sleeping &&
                (hasActiveConnections(entry) ||
                  (entry.connectionsEndedAt !== undefined &&
                    now - entry.connectionsEndedAt < CONNECTION_EVICTION_GRACE_MS))) ||
              keepsAwake(entry) ||
              (entry.formEdited && !entry.sleeping) ||
              entry.videoPictureInPicture ||
              entry.documentPip),
        )
        .map((entry) => entry.key)
      for (const entry of views.values())
        if (
          entry.windowId === window.id &&
          entry.foreground &&
          entry.splitView &&
          entry.previewBackgroundKey
        )
          protectedKeys.push(entry.previewBackgroundKey)
      for (const capture of snapshot.captures ?? [])
        protectedKeys.push(capture.key, capture.sourceKey)
      return { url: '', back: false, forward: false, protectedKeys }
    }
    if (command.action === 'stop-capture') return media.stop(window.id, command)
    if (command.action === 'open-local-file') {
      const result = await dialog.showOpenDialog(window, {
        title: 'Open local file in Browser',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: 'HTML, PDF & Images',
            extensions: [
              'html',
              'htm',
              'xhtml',
              'pdf',
              'png',
              'jpg',
              'jpeg',
              'gif',
              'webp',
              'svg',
              'avif',
              'bmp',
              'ico',
            ],
          },
          { name: 'HTML documents', extensions: ['html', 'htm', 'xhtml'] },
          { name: 'PDF documents', extensions: ['pdf'] },
          {
            name: 'Images',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp', 'ico'],
          },
        ],
      })
      if (result.canceled || result.filePaths.length === 0) {
        return { url: '', back: false, forward: false, localFiles: [] }
      }
      const localFiles = result.filePaths
        .map((filePath) => localFilePathToBrowserUrl(filePath))
        .filter((value): value is string => !!value)
      return { url: '', back: false, forward: false, localFiles }
    }
    if (command.action === 'open-external-app') {
      const handoff = externalAppHandoffUrl(command.url)
      if (!handoff) throw new Error('This link scheme cannot be opened in an external app.')
      await externalHandoff.handle({
        window,
        url: handoff.url,
        userInitiated: true,
      })
      return { url: '', back: false, forward: false }
    }
    if (entry?.key !== command.key) {
      // An extension may have closed this very tab; its window still needs to hear about it.
      if (command.action !== 'status') return
      const events = {
        ...drainTabEvents(window.id, command.tabCount !== undefined),
        ...(command.tabCount !== undefined ? { tabStates: tabStates(window.id) } : {}),
        ...media.snapshot(window.id),
        ...(command.tabCount !== undefined && focusedTabs.has(window.id)
          ? { focusedTabKey: focusedTabs.get(window.id) }
          : {}),
      }
      if (command.tabCount !== undefined) focusedTabs.delete(window.id)
      return Object.keys(events).length
        ? { url: '', back: false, forward: false, ...events }
        : undefined
    }
    if (command.action === 'zoom') {
      const zoomFactor = changeZoom(entry, command.direction)
      return { url: entry.contents.getURL(), back: false, forward: false, zoomFactor }
    }
    if (command.action === 'print') {
      await printPage(entry)
      return
    }
    if (command.action === 'save-pdf') {
      const name = (entry.contents.getTitle() || 'Page')
        .replace(/[<>:"/\\|?*]/g, '_')
        .split('')
        .map((character) => (character.charCodeAt(0) < 32 ? '_' : character))
        .join('')
        .slice(0, 160)
      const result = await dialog.showSaveDialog(window, {
        title: 'Save page as PDF',
        defaultPath: `${name}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      })
      if (result.canceled || !result.filePath) return
      const pdf = await entry.contents.printToPDF({
        printBackground: true,
        preferCSSPageSize: true,
      })
      await writeFile(result.filePath, pdf)
      return
    }
    if (command.action === 'stop-find') {
      entry.findOpen = false
      entry.find?.clear()
      if (command.focus && entry.view.getVisible()) entry.contents.focus()
      return
    }
    if (command.action === 'find') {
      entry.findOpen = true
      const find = await entry.find?.search(command, command.direction)
      return { url: entry.contents.getURL(), back: false, forward: false, find }
    }
    if (command.action === 'watch-frames') {
      const source = entry
      if (!command.enabled) {
        source.stopFrames?.()
        return
      }
      if (source.stopFrames) return
      const contents = source.contents
      let last = -Infinity
      source.stopFrames = () => {
        source.stopFrames = undefined
        if (!contents.isDestroyed()) contents.endFrameSubscription()
        syncBackgroundThrottling(source)
        reportVisibility(source)
      }
      syncBackgroundThrottling(source)
      reportVisibility(source)
      try {
        contents.beginFrameSubscription(false, (image) => {
          if (
            !source.stopFrames ||
            contents.isDestroyed() ||
            window.isDestroyed() ||
            studioContents(window).isDestroyed() ||
            window.isMinimized() ||
            !window.isVisible()
          )
            return
          const now = performance.now()
          if (now - last < 1000 / 30 || image.isEmpty()) return
          last = now
          studioContents(window).send('browser:frame', {
            key: source.key,
            url: contents.getURL() || source.url,
            image: `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`,
          })
        })
      } catch (error) {
        source.stopFrames()
        throw error
      }
      return
    }
    if (command.action === 'focus-tab') {
      if (!entry.workspace) throw new Error('Only Browser workspace tabs can be focused.')
      return focusTab(entry)
    }
    if (command.action === 'set-audio-muted') {
      if (!entry.workspace) throw new Error('Only Browser workspace tabs can be muted.')
      for (const contents of audioContents(entry)) contents.setAudioMuted(command.muted)
      syncMediaActivity(entry)
      return { url: '', back: false, forward: false, tabStates: tabStates(window.id) }
    }
    const navigation = entry.view.webContents.navigationHistory
    if (command.action === 'extension-keyword') {
      if (
        !entry.workspace ||
        entry.profileId !== command.profileId ||
        !entry.foreground ||
        entry.sleeping ||
        isPrivateBrowserProfile(entry.profileId)
      )
        throw new Error('Choose an active regular tab first.')
      const api = extensions.omnibox(entry.profileId)
      const match = api?.keywords().find((item) => item.keyword === command.keyword)
      if (!api || !match) throw new Error('No enabled extension has this keyword.')
      const original = entry
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        message: 'Send this search to ' + match.name + '?',
        detail: command.text,
        buttons: ['Cancel', 'Send'],
        cancelId: 0,
        defaultId: 0,
      })
      if (
        response === 1 &&
        views.get(viewKey) === original &&
        original.foreground &&
        extensions.omnibox(original.profileId) === api &&
        api
          .keywords()
          .some((item) => item.extensionId === match.extensionId && item.keyword === match.keyword)
      ) {
        api.startInput(match.keyword)
        api.enterInput(match.keyword, command.text)
      }
      return
    }
    if (command.action === 'replay-browser') {
      const current = entry
      const valid = () =>
        views.get(viewKey) === current &&
        current.workspace &&
        current.foreground &&
        !current.sleeping &&
        current.profileId === command.profileId &&
        !isPrivateBrowserProfile(current.profileId) &&
        !current.contents.isDestroyed() &&
        /^https?:/.test(current.contents.getURL()) &&
        new URL(current.contents.getURL()).origin === command.origin
      if (!valid()) throw new Error('Choose the active regular tab on this site to replay.')
      return replayBrowser(current.contents.getURL(), command.paths, command.expected, valid)
    }
    if (command.action === 'fill-payment')
      return executeBrowserPaymentFill({
        entry,
        viewKey,
        activeViewKey: activeViews.get(window.id)?.key,
        command,
      })
    if (command.action === 'fill-contact') {
      const { contents } = entry
      const url = contents.getURL()
      const active = activeViews.get(window.id)?.key
      if (
        !entry.workspace ||
        !entry.foreground ||
        entry.sleeping ||
        (active && active !== viewKey) ||
        entry.profileId !== command.profileId ||
        isPrivateBrowserProfile(entry.profileId) ||
        contents.isLoadingMainFrame() ||
        (entry.documentRevision ?? 0) !== command.revision ||
        url !== command.url ||
        !browserContactOrigin(url)
      )
        throw new Error(
          'Choose the active regular HTTPS page and review the contact details again.',
        )
      const filledFields: unknown = await contents.executeJavaScriptInIsolatedWorld(1003, [
        {
          code:
            '(' +
            fillBrowserContact.toString() +
            ')(' +
            JSON.stringify(url) +
            ',' +
            JSON.stringify(command.fields) +
            ')',
        },
      ])
      if (typeof filledFields !== 'number' || filledFields < 0)
        throw new Error('The page changed before filling. Review the site and try again.')
      return { url, back: navigation.canGoBack(), forward: navigation.canGoForward(), filledFields }
    }
    if (command.action === 'navigation-history') {
      const entries = navigation.getAllEntries()
      const active = navigation.getActiveIndex()
      const start = Math.max(0, active - 50)
      return {
        url: entry.view.webContents.getURL(),
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        navigationHistory: {
          currentIndex: active - start,
          entries: entries.slice(start, active + 51).map((item, index) => ({
            id: start + index,
            url: item.url,
            title: item.title,
          })),
        },
      }
    }
    if (command.action === 'navigate-history') {
      if (navigation.getEntryAtIndex(command.id)?.url !== command.url)
        throw new Error('Browser history changed. Open the history menu again.')
      navigation.goToIndex(command.id)
      return
    }
    if (command.action === 'site-certificate') {
      if (!entry.certificate) throw new Error('Open a local Browser tab to view its certificate.')
      const page = new URL(entry.contents.getURL())
      if (page.origin !== command.origin)
        throw new Error('The page changed. Open its certificate again.')
      if (page.protocol !== 'https:') throw new Error('HTTP pages do not use a TLS certificate.')
      return { url: page.href, certificate: await entry.certificate(page.origin) }
    }
    if (
      [
        'site-permissions',
        'set-site-permission',
        'request-site-permission',
        'clear-site-data',
      ].includes(command.action)
    ) {
      if (!entry.workspace)
        throw new Error('Website controls are available in the browser workspace.')
      const page = new URL(entry.view.webContents.getURL())
      if (!['http:', 'https:'].includes(page.protocol))
        throw new Error('Open a website to manage its permissions.')
      const origin = page.origin
      if (command.action !== 'site-permissions' && 'origin' in command && command.origin !== origin)
        throw new Error('The website changed. Open its controls again before changing permissions.')
      const permissions = browserPermissions(entry.profileId)
      if (command.action === 'set-site-permission') {
        permissions.setSite(origin, command.permission, command.setting)
        media.revokeSite(entry.profileId, origin)
      }
      if (command.action === 'clear-site-data')
        await entry.view.webContents.session.clearStorageData({ origin })
      if (command.action === 'request-site-permission') {
        permissions.setSite(origin, command.permission, 'ask')
        media.revokeSite(entry.profileId, origin)
        const script =
          command.permission === 'notifications'
            ? 'Notification.requestPermission()'
            : `navigator.mediaDevices.getUserMedia({${command.permission === 'camera' ? 'video' : 'audio'}:true}).then(stream => {stream.getTracks().forEach(track => track.stop()); return true})`
        await entry.view.webContents.executeJavaScript(script, true)
        if (
          entry.view.webContents.isDestroyed() ||
          new URL(entry.view.webContents.getURL()).origin !== origin
        )
          throw new Error('The website changed while requesting permission.')
      }
      return {
        url: page.href,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        sitePermissions: permissions.site(origin),
      }
    }
    if (command.action === 'element-snapshot' || command.action === 'element-inspect') {
      const contents = entry.view.webContents
      let timer: ReturnType<typeof setTimeout> | undefined
      const operation = async () => {
        if (command.action === 'element-inspect') {
          const point = { snapshot: command.snapshot, x: command.x, y: command.y }
          const value: unknown = await contents.executeJavaScript(
            `(${inspectBrowserElement.toString()})(${JSON.stringify(point)})`,
          )
          if (value == null) throw new Error('No element at that point. Pick another spot.')
          const element = decode(browserElementSchema, value)
          return { url: contents.getURL(), element }
        }
        const snapshot = decode(
          browserElementSnapshotSchema,
          await contents.executeJavaScript(`(${readBrowserElementSnapshot.toString()})()`),
        )
        if (snapshot.width * snapshot.height > 16000000)
          throw new Error('The browser viewport is too large to capture. Resize it and try again.')
        const image = await contents.capturePage(undefined, { stayHidden: true })
        if (image.isEmpty()) throw new Error('The browser has no image to capture yet.')
        const current = decode(
          browserElementSnapshotSchema,
          await contents.executeJavaScript(`(${readBrowserElementSnapshot.toString()})()`),
        )
        if (JSON.stringify(current) !== JSON.stringify(snapshot))
          throw new Error('The page moved or changed. Capture it again.')
        const data = image.toDataURL()
        if (data.length > 24000000)
          throw new Error('The captured image is too large. Resize the browser and try again.')
        return { url: contents.getURL(), elementCapture: { snapshot, image: data } }
      }
      return Promise.race([
        operation(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('Reading the browser element timed out.')),
            10000,
          )
        }),
      ]).finally(() => clearTimeout(timer))
    }
    if (command.action === 'selection') {
      // A busy or hung page must not hold the request open; one attempt, then a clear error.
      const reading: Promise<unknown> = entry.view.webContents.executeJavaScript(
        `(${selectedBrowserText.toString()})()`,
      )
      let timer: ReturnType<typeof setTimeout> | undefined
      const selection = await Promise.race([
        reading,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('The page did not return its selection within 3 seconds.')),
            SELECTION_TIMEOUT,
          )
        }),
      ]).finally(() => clearTimeout(timer))
      return {
        url: entry.view.webContents.getURL(),
        title: entry.view.webContents.getTitle(),
        selection: typeof selection === 'string' ? selection.slice(0, 32000) : '',
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
      }
    }
    if (
      command.action === 'browser-reader' ||
      command.action === 'browser-investigation' ||
      command.action === 'start-error-tracking' ||
      command.action === 'clear-error-tracking'
    ) {
      const current = entry
      const { contents } = current
      const counts = healthByPage.get(contents)
      const url = contents.getURL()
      if (!current.workspace || !counts || !current.foreground || !/^https?:\/\//i.test(url))
        throw new Error('Choose an active, regular website tab.')
      if (command.action === 'start-error-tracking' || command.action === 'clear-error-tracking') {
        const trackedErrors = counts.track(command.action === 'start-error-tracking')
        return {
          url,
          back: navigation.canGoBack(),
          forward: navigation.canGoForward(),
          trackedErrors,
        }
      }
      const version = counts.version
      async function capture<T>(reading: Promise<T>) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const value = await Promise.race([
          reading,
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Reading the page timed out.')), 10000)
          }),
        ]).finally(() => clearTimeout(timer))
        if (
          views.get(viewKey) !== current ||
          contents.isDestroyed() ||
          !current.foreground ||
          contents.getURL() !== url ||
          counts?.version !== version
        )
          throw new Error('The page changed during capture. Try again.')
        return value
      }
      const page = { url, back: navigation.canGoBack(), forward: navigation.canGoForward() }
      if (command.action === 'browser-reader') {
        const article: unknown = await capture(
          contents.executeJavaScriptInIsolatedWorld(1003, [
            { code: '(' + readArticle.toString() + ')()' },
          ]),
        )
        if (typeof article !== 'string' || !article.trim())
          throw new Error('No readable article found. Select a passage instead.')
        return { ...page, title: contents.getTitle(), article }
      }
      const { width, height } = current.view.getBounds()
      if (width * height > 16000000)
        throw new Error('The browser viewport is too large to capture. Resize it and try again.')
      const image = await capture(contents.capturePage(undefined, { stayHidden: true }))
      if (image.isEmpty()) throw new Error('The browser has no image to capture yet.')
      const data = image.toDataURL()
      if (data.length > 24000000)
        throw new Error('The captured image is too large. Resize the browser and try again.')
      return {
        ...page,
        image: data,
        health: { ...counts.report(), width, height, chromium: process.versions.chrome },
      }
    }
    if (command.action === 'screenshot') {
      const image = await entry.view.webContents.capturePage(undefined, { stayHidden: true })
      if (image.isEmpty()) throw new Error('The browser has no image to capture yet.')
      return {
        url: entry.view.webContents.getURL(),
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        image: image.toDataURL(),
      }
    }
    if (command.action === 'status') {
      const failure = entry.navigationError
      if (failure) {
        entry.navigationError = undefined
        throw new Error(failure)
      }
      const openedLinks = entry.openedLinks.splice(0)
      const openedTabLinks = entry.openedTabLinks.splice(0)
      const focusedTabKey = command.tabCount !== undefined ? focusedTabs.get(window.id) : undefined
      if (command.tabCount !== undefined) focusedTabs.delete(window.id)
      const currentPageUrl = entry.view.webContents.getURL() || entry.url
      const clientCertRequests = tls.listClientCertRequests(window.id)
      const protocolHandlerRequests = protocolHandlers.listPending(window.id)
      const credentialSavePrompts = passwordStore.listPrompts(window.id)
      const certBypasses = tls.listBypasses(entry.profileId)
      const savedCredentialsCount =
        entry.workspace && !isPrivateBrowserProfile(entry.profileId) && openableUrl(currentPageUrl)
          ? passwordStore.listSummaries(entry.profileId, currentPageUrl).length
          : 0
      return {
        // A replacement profile's renderer can be polled before its first URL commits.
        url: currentPageUrl,
        title: entry.view.webContents.getTitle(),
        favicon: entry.favicon,
        ...(entry.themeColor !== undefined ? { themeColor: entry.themeColor } : {}),
        ...(entry.targetUrl ? { targetUrl: entry.targetUrl } : {}),
        loadError: entry.loadError ?? null,
        ...(certBypasses.length ? { certBypasses } : {}),
        ...(clientCertRequests.length ? { clientCertRequests } : {}),
        ...(protocolHandlerRequests.length ? { protocolHandlerRequests } : {}),
        ...(credentialSavePrompts.length ? { credentialSavePrompts } : {}),
        ...(savedCredentialsCount > 0 ? { savedCredentialsCount } : {}),
        ...(entry.translation ? { translation: entry.translation } : {}),
        documentRevision: entry.documentRevision,
        ...pageLoad(entry),
        zoomFactor: entry.contents.getZoomFactor(),
        trackedErrors: healthByPage.get(entry.contents)?.trackedErrors,
        cdp: entry.cdp,
        ...(focusedTabKey ? { focusedTabKey } : {}),
        ...(command.tabCount !== undefined ? { tabStates: tabStates(window.id) } : {}),
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        ...(openedLinks.length ? { openedLinks } : {}),
        ...(openedTabLinks.length ? { openedTabLinks } : {}),
        ...drainTabEvents(window.id, entry.workspace || command.tabCount !== undefined),
        ...media.snapshot(window.id),
      }
    }
    if (command.action === 'cert-bypass') {
      const subjectName = entry.lastCertError?.subjectName ?? command.host
      const certBypasses = tls.setBypass(
        entry.profileId,
        command.host,
        command.fingerprint,
        subjectName,
        command.allow,
      )
      if (command.allow) {
        const retryUrl = entry.loadError?.url || entry.url
        entry.loadError = undefined
        if (openableUrl(retryUrl)) void entry.contents.loadURL(retryUrl).catch(() => {})
      }
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        certBypasses,
      }
    }
    if (command.action === 'cert-bypasses') {
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        certBypasses: tls.listBypasses(entry.profileId),
      }
    }
    if (command.action === 'save-page') {
      const savedPath = await savePageAs(entry)
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        ...(savedPath ? { savedPath } : {}),
      }
    }
    if (command.action === 'view-source') {
      viewPageSource(entry)
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        openedTabLinks: entry.openedTabLinks.splice(0),
      }
    }
    if (command.action === 'spellcheck-info') {
      const spellcheck = spellcheckStore.applyToSession(entry.browserSession, entry.profileId)
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        spellcheck,
      }
    }
    if (command.action === 'spellcheck-set') {
      const spellcheck = spellcheckStore.set(
        entry.browserSession,
        entry.profileId,
        command.enabled,
        command.languages,
      )
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        spellcheck,
      }
    }
    if (command.action === 'proxy-get') {
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        proxy: proxyStore.get(entry.profileId),
      }
    }
    if (command.action === 'proxy-set') {
      const proxy = proxyStore.set(entry.profileId, command.proxy)
      await proxyStore.applyToSession(entry.browserSession, entry.profileId)
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        proxy,
      }
    }
    if (command.action === 'protocol-handlers-list') {
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        protocolHandlers: protocolHandlers.list(entry.profileId),
      }
    }
    if (command.action === 'protocol-handler-remove') {
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        protocolHandlers: protocolHandlers.remove(entry.profileId, command.scheme),
      }
    }
    if (command.action === 'passwords-list') {
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        passwordsEncryptionAvailable: passwordStore.isEncryptionAvailable(),
        savedCredentials: passwordStore.listSummaries(entry.profileId, command.origin),
      }
    }
    if (command.action === 'passwords-fill') {
      const secret = passwordStore.decryptCredential(entry.profileId, command.id)
      if (!secret) throw new Error('Saved login not found.')
      const filledFields: unknown = await entry.contents.executeJavaScriptInIsolatedWorld(1005, [
        {
          code: `(${fillBrowserCredential.toString()})(${JSON.stringify(secret.origin)}, ${JSON.stringify(secret.username)}, ${JSON.stringify(secret.password)})`,
        },
      ])
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        filledFields: typeof filledFields === 'number' ? filledFields : 0,
      }
    }
    if (command.action === 'passwords-save-manual') {
      passwordStore.saveCredential(
        entry.profileId,
        command.origin,
        command.username,
        command.password,
      )
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        passwordsEncryptionAvailable: passwordStore.isEncryptionAvailable(),
        savedCredentials: passwordStore.listSummaries(entry.profileId),
      }
    }
    if (command.action === 'passwords-delete') {
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        passwordsEncryptionAvailable: passwordStore.isEncryptionAvailable(),
        savedCredentials: passwordStore.deleteCredential(entry.profileId, command.id),
      }
    }
    if (command.action === 'translate-extract') {
      const rawSegments: unknown = await entry.contents.executeJavaScriptInIsolatedWorld(1006, [
        { code: `(${extractTranslatableSegments.toString()})()` },
      ])
      const translateSegments = Array.isArray(rawSegments)
        ? rawSegments.filter(
            (item): item is { id: number; text: string } =>
              !!item &&
              typeof item === 'object' &&
              typeof (item as { id?: unknown }).id === 'number' &&
              typeof (item as { text?: unknown }).text === 'string',
          )
        : []
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        translateSegments,
      }
    }
    if (command.action === 'translate-apply') {
      const applied: unknown = await entry.contents.executeJavaScriptInIsolatedWorld(1006, [
        {
          code: `(${applyTranslatedSegments.toString()})(${JSON.stringify(command.translations)})`,
        },
      ])
      const translatedNodes = typeof applied === 'number' ? applied : 0
      entry.translation = {
        active: translatedNodes > 0,
        targetLanguage: command.targetLanguage,
        translatedNodes,
      }
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        translation: entry.translation,
      }
    }
    if (command.action === 'translate-restore') {
      await entry.contents.executeJavaScriptInIsolatedWorld(1006, [
        { code: `(${restoreTranslatedPage.toString()})()` },
      ])
      entry.translation = undefined
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        translation: { active: false, targetLanguage: '', translatedNodes: 0 },
      }
    }
    if (command.action === 'pdf-read') {
      const pageUrl = entry.contents.getURL()
      let data: Buffer
      let filename = 'document.pdf'
      if (openableLocalFileUrl(pageUrl)) {
        const localPath = fileURLToPath(pageUrl)
        data = await readFile(localPath)
        filename = basename(localPath) || filename
      } else if (openableUrl(pageUrl)) {
        const res = await entry.browserSession.fetch(pageUrl)
        if (!res.ok) throw new Error(`Could not read PDF (HTTP ${res.status}).`)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length > 25 * 1024 * 1024)
          throw new Error('PDF is larger than 25 MB and cannot be annotated inline.')
        data = buf
        const pathName = new URL(pageUrl).pathname.split('/').pop()
        if (pathName && /\.pdf$/i.test(pathName)) filename = pathName
      } else {
        throw new Error('Open an HTTP(S) or local PDF file to annotate it.')
      }
      if (!data.subarray(0, 5).equals(Buffer.from('%PDF-')))
        throw new Error('The current page is not a PDF document.')
      return {
        url: pageUrl,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        pdfDocument: {
          url: pageUrl,
          filename,
          dataBase64: data.toString('base64'),
        },
      }
    }
    if (command.action === 'pdf-save') {
      if (typeof dialog.showSaveDialog !== 'function')
        throw new Error('Saving annotated PDFs is unavailable in this environment.')
      const suggested = (command.suggestedName || 'annotated.pdf')
        .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
        .trim()
      const result = await dialog.showSaveDialog(entry.window, {
        title: 'Save Annotated PDF',
        defaultPath: suggested.endsWith('.pdf') ? suggested : `${suggested}.pdf`,
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      })
      if (result.canceled || !result.filePath)
        return {
          url: entry.contents.getURL() || entry.url,
          back: navigation.canGoBack(),
          forward: navigation.canGoForward(),
        }
      await writeFile(result.filePath, Buffer.from(command.dataBase64, 'base64'))
      return {
        url: entry.contents.getURL() || entry.url,
        back: navigation.canGoBack(),
        forward: navigation.canGoForward(),
        savedPath: result.filePath,
      }
    }
    if (command.action === 'back' && navigation.canGoBack()) navigation.goBack()
    if (command.action === 'forward' && navigation.canGoForward()) navigation.goForward()
    if (command.action === 'devtools') entry.contents.openDevTools({ mode: 'bottom' })
    if (command.action === 'reload') entry.contents.reload()
    else if (command.action === 'hard-reload') entry.contents.reloadIgnoringCache()
    else if (command.action === 'stop') {
      entry.loadStopped = true
      entry.contents.stop()
      reachLoadMilestone(entry, 'settled')
    } else return
    // The toolbar switches between Reload and Stop now, not at its next status poll.
    return {
      url: entry.contents.getURL() || entry.url,
      back: navigation.canGoBack(),
      forward: navigation.canGoForward(),
      ...pageLoad(entry),
    }
  })
  return {
    /** Detached workspaces return all tabs; pinned-tab windows return only their original tab. */
    returnWindowTabs: (window: BrowserWindow) => {
      const pinned = [...detachedPinnedTabs].filter(([, owner]) => owner.target === window)
      if (!detachedWorkspaces.has(window) && !pinned.length && !pendingReturns.has(window.id))
        return Promise.resolve()
      const existing = returnOperations.get(window.id)
      if (existing) return existing
      const operation = (async () => {
        const pending = pendingReturns.get(window.id)
        if (pending) {
          await waitForAdoption(pending.target, pending.keys)
          pendingReturns.delete(window.id)
        }
        const returningState = () => {
          const state = workspaceState(window)
          return !detachedWorkspaces.has(window)
            ? {
                tabs: state.tabs.filter(({ key }) => pinned.some(([pin]) => pin === key)),
                activeId: state.activeId,
              }
            : state
        }
        if (!returningState().tabs.some(({ tab }) => !emptyPlaceholder(tab))) return
        const groups = new Map<BrowserWindow, BrowserWorkspaceState['tabs']>()
        for (const item of returningState().tabs) {
          const source = detachedPinnedTabs.get(item.key)?.source
          const target = source && !source.isDestroyed() ? source : await browserWindows?.main?.()
          if (!target)
            throw new Error('The main window is unavailable. Browser tabs were kept here.')
          const tabs = groups.get(target) ?? []
          tabs.push(item)
          groups.set(target, tabs)
        }
        for (const [target, tabs] of groups) {
          await waitForWorkspace(target)
          const state = returningState()
          const keys = new Set(tabs.map(({ key }) => key))
          const incoming = state.tabs.filter(({ key }) => keys.has(key))
          if (!incoming.length) continue
          moveWorkspace(window, target, { tabs: incoming, activeId: state.activeId })
          if (detachedWindows.get(target.id) === window) detachedWindows.delete(target.id)
          pendingReturns.set(window.id, { target, keys })
          await waitForAdoption(target, keys)
          pendingReturns.delete(window.id)
        }
      })().finally(() => returnOperations.delete(window.id))
      returnOperations.set(window.id, operation)
      return operation
    },
    /** Native external links become independent tabs, so bursts never overwrite navigation. */
    openRoutedLink: async (window: BrowserWindow, raw: string) => {
      const url = previewUrl(raw)
      const profileId = websiteLinkProfile('default', url, 'external')
      if (!profileId) return false
      const target = activeDetachedBrowser(window) ?? window
      const id = randomUUID()
      const tabKey = `external:${id}`
      await openWorkspaceTab(target, tabKey, {
        id,
        url,
        title: '',
        kind: 'web',
        profileId,
        visitedAt: Date.now(),
      })
      focusedTabs.set(target.id, tabKey)
      studioContents(target).send('browser:focus-workspace')
      if (target.isMinimized()) target.restore()
      target.show()
      target.focus()
      return true
    },
    refreshSessionCookies: (settings: unknown) => {
      // Also covers profiles without an open tab, whose sessions are not attached yet.
      for (const profileId of sessionCookieOptOuts(settings))
        for (const partition of [
          workspacePartition(profileId),
          `persist:dovo-preview:${profileId}`,
        ])
          clearSavedBrowserSessionCookies(session.fromPartition(partition))
      sessionCookies.refresh()
    },
    dispose: async () => {
      disposed = true
      for (const browserSession of downloadSessions) disposeBrowserDownloads(browserSession)
      downloadSessions.clear()
      visibility.dispose()
      faviconObserver.dispose()
      for (const browserSession of routingSessions) {
        browserSession.off('select-webauthn-account', chooseAccount)
        if (process.platform === 'darwin')
          browserSession.off('select-webauthn-authenticator', chooseAuthenticator)
        browserSession.webRequest.onBeforeRequest(null)
        browserSession.webRequest.onCompleted(null)
        browserSession.webRequest.onErrorOccurred(null)
      }
      routingSessions.clear()
      awakeRequests.clear()
      focusedTabs.clear()
      clearInterval(reap)
      media.reset()
      for (const [key, entry] of views) {
        entriesByContents.delete(entry.contents)
        cdp?.remove(key)
        closePopups(entry)
        if (!entry.contents.isDestroyed()) entry.contents.close()
      }
      views.clear()
      activeViews.clear()
      windowTabs.clear()
      extensionPages.clear()
      workspaceStates.clear()
      detachedWindows.clear()
      detachedPinnedTabs.clear()
      persistedKeys.clear()
      pendingReturns.clear()
      profileWindows.clear()
      await extensions.dispose()
      const bridge = cdp ?? (await cdpPending)
      await bridge?.close()
    },
  }
}
