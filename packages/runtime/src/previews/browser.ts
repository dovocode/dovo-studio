import { setTimeout as delay } from 'node:timers/promises'
import {
  restoreBrowserSessionCookies,
  clearBrowserSessionCookies,
  saveBrowserSessionCookies,
} from './browser-session-cookies.js'
import { toPlaywrightCookies, type ImportedCookieRecord } from './browser-cookie-import.js'
import {
  createBrowserFaviconLoader,
  fetchRemoteFavicon,
  observeBrowserFavicons,
} from './browser-favicon.js'
import {
  selectedBrowserText,
  isBrowserLoopbackAddress,
  readBrowserElementSnapshot,
  inspectBrowserElement,
  browserElementSnapshotSchema,
  browserElementSchema,
  browserNavigationHistorySchema,
  browserFaviconUpdateSchema,
  type BrowserElementPoint,
  STUDIO_BROWSER_SCOPE,
  isPrivateBrowserProfile,
  hasNonZeroSafeAreaInsets,
  normalizeBrowserThemeColor,
  BROWSER_THEME_COLOR_SAMPLER_SCRIPT,
  type BrowserProfile,
  type BrowserSafeAreaInsets,
  browserWebsiteCustomizationScript,
} from '@dovo/protocol'
import { redact } from '../storage/activity.js'
import type { RemoteBrowserFind } from '@dovo/protocol'
import { findRemoteText } from './browser-find.js'
import { browserScript } from './browser-script.js'
import { browserObservationSchema, readBrowserObservation } from './browser-observation.js'
import { browserTree, browserLocator } from './browser-targets.js'
import { browserInteraction } from './browser-interaction.js'
import { BrowserUploads } from './browser-uploads.js'
import { BrowserDownloads } from './browser-downloads.js'
import { readBrowserCertificate } from './browser-certificate.js'
import { BrowserTransferStorage } from './browser-transfer-storage.js'
import type { BrowserLiveTools } from './browser-live-tools.js'
import { decode, decodeResult } from '@dovo/protocol'
import { join } from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import type {
  AgentBrowserCommand,
  AgentBrowserUpload,
  BrowserAgentEvent,
  BrowserNetworkEntry,
} from './agent-browser.js'
import type { Browser, BrowserContext, Dialog, Page, CDPSession } from 'playwright'
import {
  previewUrl,
  remoteBrowserDialogSchema,
  artifactPreviewHtml,
  artifactPrintDocument,
  artifactPdfDefaults,
  ARTIFACT_PNG_DEFAULT_WIDTH,
  type ArtifactPdfOptions,
  type Artifact,
  remoteBrowserInputSchema,
  remoteBrowserInteractionSchema,
  type RemoteBrowserInput,
  type RemoteBrowserMessage,
  type RemoteBrowserUpload,
  type BrowserSessionEnd,
  type BrowserEndReason,
} from '@dovo/protocol'
import { ChromiumInstallation } from './chromium-installation.js'
import { HttpError, errorMessage } from '../errors.js'
import { processEnvironment } from '../process.js'
// Keep Playwright out of the synchronous startup module graph; browser preparation
// and browser requests load it asynchronously.
let chromiumModule: typeof import('playwright').chromium | undefined
async function loadChromium() {
  chromiumModule ??= (await import('playwright')).chromium
  return chromiumModule
}
export type BrowserFrame = {
  type: 'frame'
  data: Uint8Array
  width: number
  height: number
  detail?: boolean
}
import { viewerControl } from './viewer-control.js'
export type BrowserOutput =
  | Exclude<
      RemoteBrowserMessage,
      {
        type: 'frame'
      }
    >
  | BrowserFrame
type Listener = (message: BrowserOutput) => void
const dialogMessage = (dialog: Dialog) =>
  decode(remoteBrowserDialogSchema, {
    type: 'dialog',
    kind: dialog.type(),
    message: dialog.message(),
    defaultValue: dialog.defaultValue(),
  })
const unrestrictedInput = () => {}
type QueuedInput = {
  input: RemoteBrowserInput
  authorize: () => void
  operation?: Promise<void>
}
type Session = {
  id: string
  resourceId?: string
  profileId?: string
  uploads: BrowserUploads
  downloads?: BrowserDownloads
  certificateDocumentId?: string
  certificate?: ReturnType<typeof readBrowserCertificate>
  logs: { time: string; kind: string; message: string }[]
  release: () => Promise<void>
  page: Page
  closing?: boolean
  closeReason?: BrowserEndReason
  cdp: CDPSession
  safeAreaInsets?: BrowserSafeAreaInsets
  pendingInput?: QueuedInput
  statePending?: Promise<boolean>
  favicon?: string | null
  themeColor?: string | null
  state: Extract<
    RemoteBrowserMessage,
    {
      type: 'state'
    }
  >
  touching: boolean
  sharpTimer?: ReturnType<typeof setTimeout>
  sharpVersion: number
  capturingSharpFrame?: boolean
  interaction?: Extract<RemoteBrowserMessage, { type: 'interaction' }>
  interactionTimer?: ReturnType<typeof setTimeout>
  mouseButtons: number
  stateTimer?: ReturnType<typeof setTimeout>
  listeners: Set<Listener>
  visibleListeners: Set<Listener>
  queue: Promise<void>
  queued: number
  loading: boolean
  loadProgress: number
  audible?: boolean
  streaming: boolean
  streamFps?: number
  captureActiveUntil?: number
  captureIdle?: ReturnType<typeof setTimeout>
  stream: Promise<void>
  idle?: ReturnType<typeof setTimeout>
  frame?: BrowserFrame
  liveFrame?: Uint8Array
  dialog?: Dialog
  pendingDialogAction?: { accept: boolean; text?: string }
  authChallenge?: {
    id: string
    requestId: string
    attemptKey: string
    message: Extract<RemoteBrowserMessage, { type: 'authChallenge' }>
  }
  authAttempts?: Map<string, { count: number; updatedAt: number }>
  failedNavigation?: string
  downloadErrors?: Array<{ message: string; at: string }>
  agentEvents?: BrowserAgentEvent[]
  agentEventCursor?: number
  agentPointerSequence?: number
  network?: BrowserNetworkEntry[]
  /** Epoch milliseconds of the last agent command; mirrored into recent state updates. */
  agentActiveAt?: number
  zoomFactor?: number
  muted?: boolean
  colorScheme?: 'no-preference' | 'light' | 'dark'
  userAgent?: string
  serviceWorkers?: 'allow' | 'block'
  certError?: { url: string; host: string; error: string } | null
  bypassedHosts?: Set<string>
}
// Dots cannot appear in a legacy profile ID, keeping daily-browsing cookies separate.
const WORKSPACE_PROFILES = 'browser-workspace.profiles'
export type StudioBrowserKind = 'workspace' | 'thread' | 'agent' | 'studio'
export type StudioSessionIdentity = {
  kind: StudioBrowserKind
  tabId?: string
  profileId?: string
  /** Agent-facing ID when it differs from the internal session key. */
  alias?: string
  private: boolean
}
/** Classify a browser session key for Studio Tools listing and agent addressing. */
export function studioSessionIdentity(
  resourceId: string,
  owner: string | undefined,
): StudioSessionIdentity {
  if (resourceId.startsWith('[')) {
    try {
      const parts: unknown = JSON.parse(resourceId)
      if (Array.isArray(parts)) {
        const tabId = typeof parts[1] === 'string' ? parts[1] : undefined
        const profileId = typeof parts[2] === 'string' ? parts[2] : undefined
        const workspace = owner === STUDIO_BROWSER_SCOPE || parts[0] === STUDIO_BROWSER_SCOPE
        return {
          kind: workspace ? 'workspace' : 'thread',
          ...(tabId ? { tabId } : {}),
          ...(profileId ? { profileId } : {}),
          ...(workspace && tabId ? { alias: `workspace:${tabId}` } : {}),
          private: !!profileId && isPrivateBrowserProfile(profileId),
        }
      }
    } catch {
      /* Not a composite session key. */
    }
  }
  if (resourceId.startsWith('agent-browser:')) return { kind: 'agent', private: false }
  if (resourceId.startsWith('studio-browser:')) return { kind: 'studio', private: false }
  return { kind: 'thread', private: false }
}
const idleMs = 5 * 60 * 1000
/** Runs before page scripts in every remote browser frame to track detached/Shadow DOM `.play()` media. */
function observeRemoteBrowserMedia() {
  if (typeof HTMLMediaElement === 'undefined') return
  const key = Symbol.for('dovo.browser.playingMedia')
  if (Reflect.get(window, key) instanceof Set) return
  const mediaProto = HTMLMediaElement.prototype
  const pausedGetter = Object.getOwnPropertyDescriptor(mediaProto, 'paused')?.get
  const endedGetter = Object.getOwnPropertyDescriptor(mediaProto, 'ended')?.get
  const nativePlay = mediaProto.play
  if (!pausedGetter || !endedGetter) return
  const apply = Reflect.apply
  const then = Promise.prototype.then
  const playing = new Set<HTMLMediaElement>()
  const watched = new WeakSet<HTMLMediaElement>()
  Object.defineProperty(window, key, { value: playing, configurable: true })
  const active = (element: HTMLMediaElement) => {
    try {
      return !apply(pausedGetter, element, []) && !apply(endedGetter, element, [])
    } catch {
      return false
    }
  }
  const prune = () => {
    for (const element of playing) if (!active(element)) playing.delete(element)
  }
  const track = (element: HTMLMediaElement) => {
    if (!watched.has(element)) {
      watched.add(element)
      for (const type of ['pause', 'ended', 'emptied', 'abort'] as const)
        element.addEventListener(type, prune)
    }
    if (active(element)) playing.add(element)
    else playing.delete(element)
  }
  if (typeof nativePlay === 'function') {
    Object.defineProperty(mediaProto, 'play', {
      configurable: true,
      writable: true,
      value: function (this: HTMLMediaElement, ...args: unknown[]) {
        const result = apply(nativePlay, this, args)
        if (this instanceof HTMLMediaElement) {
          track(this)
          if (result && typeof (result as Promise<unknown>).then === 'function') {
            void apply(then, result as Promise<unknown>, [() => track(this), prune])
          }
        }
        return result
      },
    })
  }
  window.addEventListener('pagehide', () => playing.clear())
}
export class RemoteBrowsers {
  async activeMedia(resourceId: string) {
    const pending = this.sessions.get(resourceId)
    if (!pending) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        pending.then(async (session) => {
          const playing = await Promise.all(
            session.page.frames().map((frame) =>
              frame
                .evaluate(() => {
                  const tracked = Reflect.get(window, Symbol.for('dovo.browser.playingMedia'))
                  if (tracked instanceof Set) {
                    for (const element of tracked) {
                      if (element instanceof HTMLMediaElement && !element.paused && !element.ended)
                        return true
                      tracked.delete(element)
                    }
                  }
                  const roots: Array<Document | ShadowRoot> = [document]
                  while (roots.length) {
                    const root = roots.pop()!
                    for (const element of root.querySelectorAll('audio,video')) {
                      if (element instanceof HTMLMediaElement && !element.paused && !element.ended)
                        return true
                    }
                    for (const node of root.querySelectorAll('*')) {
                      if (node.shadowRoot) roots.push(node.shadowRoot)
                    }
                  }
                  return false
                })
                .catch(() => true),
            ),
          )
          return playing.some(Boolean)
        }),
        new Promise<true>((resolve) => {
          timer = setTimeout(() => resolve(true), 2000)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  private artifactQueue: Promise<unknown> = Promise.resolve()
  private pendingArtifactRenders = 0
  private browser?: Promise<Browser>
  private browserUsers = 0
  private browserIdle?: ReturnType<typeof setTimeout>
  private closingBrowser?: Promise<void>
  private sessions = new Map<string, Promise<Session>>()
  private owners = new Map<string, string>()
  private profiles = new Map<
    string,
    { context: Promise<BrowserContext>; users: number; profileId: string }
  >()
  private cookieDirectories = new WeakMap<BrowserContext, string>()
  private closingProfiles = new Map<string, Promise<void>>()
  private sessionEnds: BrowserSessionEnd[]
  private disposed = false
  private importedCookiesProvider?: (profileId: string) => readonly ImportedCookieRecord[]
  private installation = new ChromiumInstallation()
  private downloadDirectories = new WeakMap<BrowserContext, Promise<string>>()
  private sessionDesktopProfile?: (taskId: string) =>
    | {
        profileId: string
        profileDir: string
        env?: Record<string, string>
        headed: boolean
      }
    | undefined
  constructor(
    private profileDirectory?: string,
    private browserProfiles: () => readonly BrowserProfile[] = () => [],
    private transfers = new BrowserTransferStorage(),
    private sessionHistory?: {
      read(): BrowserSessionEnd[]
      save(history: BrowserSessionEnd[]): void
    },
    importedCookiesProvider?: (profileId: string) => readonly ImportedCookieRecord[],
    private liveTools?: BrowserLiveTools,
    sessionDesktopProfile?: (taskId: string) =>
      | {
          profileId: string
          profileDir: string
          env?: Record<string, string>
          headed: boolean
        }
      | undefined,
  ) {
    this.sessionEnds = sessionHistory?.read().slice(-32) ?? []
    this.importedCookiesProvider = importedCookiesProvider
    this.sessionDesktopProfile = sessionDesktopProfile
  }
  private rewindTabIds(session: Session): string[] {
    if (!this.liveTools) return []
    const ids: string[] = []
    if (session.resourceId && this.liveTools.isRewindEnabled(session.resourceId)) {
      ids.push(session.resourceId)
    }
    if (session.id !== session.resourceId && this.liveTools.isRewindEnabled(session.id)) {
      ids.push(session.id)
    }
    return ids
  }
  private recordRewindFrame(session: Session, data: Uint8Array | Buffer, drawnByViewer: boolean) {
    if (!this.liveTools) return
    const url = session.page.url() || session.state.url
    for (const tabId of this.rewindTabIds(session)) {
      this.liveTools.captureRewindFrame(tabId, data, url, drawnByViewer)
    }
  }
  private recordRewindEvent(
    session: Session,
    kind: 'input' | 'network' | 'console' | 'error',
    summary: string,
    status?: number,
  ) {
    if (!this.liveTools) return
    const at = Date.now()
    for (const tabId of this.rewindTabIds(session)) {
      this.liveTools.recordRewindEvent(tabId, {
        at,
        kind,
        summary: String(redact(summary)).slice(0, 500),
        ...(status !== undefined ? { status } : {}),
      })
    }
  }
  async captureRewindNow(tabId: string): Promise<boolean> {
    if (!this.liveTools?.isRewindEnabled(tabId)) return false
    const pending = this.sessions.get(tabId)
    if (!pending) return false
    const session = await pending.catch(() => undefined)
    if (!session || session.closing || session.page.isClosed()) return false
    try {
      const data = await this.sharpFrame(session)
      return this.liveTools.captureRewindFrame(
        tabId,
        data,
        session.page.url() || session.state.url,
        session.visibleListeners.size > 0,
      )
    } catch {
      return false
    }
  }
  private async sampleSessionRegions(session: Session): Promise<void> {
    if (!this.liveTools || session.closing || session.page.isClosed()) return
    const url = session.page.url() || session.state.url
    const bindings = this.liveTools.matchingRegionBindings(url, session.profileId)
    if (!bindings.length) return
    for (const binding of bindings) {
      try {
        const observed = await session.page.evaluate((selector) => {
          const el = document.querySelector(selector)
          return el ? (el.textContent ?? '').trim() : null
        }, binding.selector)
        this.liveTools.recordRegionReading(binding.id, observed)
      } catch {
        // Ignore transient navigation/execution context errors.
      }
    }
  }
  async sampleRegionBindings(): Promise<void> {
    if (!this.liveTools) return
    for (const pending of this.sessions.values()) {
      const session = await pending.catch(() => undefined)
      if (session) await this.sampleSessionRegions(session)
    }
  }
  setImportedCookiesProvider(provider: (profileId: string) => readonly ImportedCookieRecord[]) {
    this.importedCookiesProvider = provider
  }
  private async applyCookiesToContext(
    context: BrowserContext,
    records: readonly ImportedCookieRecord[],
  ): Promise<number> {
    const cookies = toPlaywrightCookies(records)
    if (!cookies.length || context.isClosed()) return 0
    await context.addCookies(cookies)
    return cookies.length
  }
  /** Apply newly imported cookies to all open non-private, non-isolated contexts for this profile. */
  async applyImportedCookies(
    profileId: string,
    records: readonly ImportedCookieRecord[],
  ): Promise<number> {
    if (
      !records.length ||
      isPrivateBrowserProfile(profileId) ||
      profileId.toLowerCase().includes('private')
    )
      return 0
    const cookies = toPlaywrightCookies(records)
    if (!cookies.length) return 0
    let applied = 0
    for (const [key, entry] of this.profiles) {
      if (key.startsWith('isolated:') || entry.profileId !== profileId) continue
      try {
        const context = await entry.context
        if (context.isClosed()) continue
        await context.addCookies(cookies)
        applied++
      } catch {
        // Ignore contexts that closed while applying cookies.
      }
    }
    return applied
  }
  /** Evict cleared imported cookies from all open non-private, non-isolated contexts for this profile. */
  async removeImportedCookies(
    profileId: string,
    records: readonly ImportedCookieRecord[],
  ): Promise<number> {
    if (
      !records.length ||
      isPrivateBrowserProfile(profileId) ||
      profileId.toLowerCase().includes('private')
    )
      return 0
    let updated = 0
    for (const [key, entry] of this.profiles) {
      if (key.startsWith('isolated:') || entry.profileId !== profileId) continue
      try {
        const context = await entry.context
        if (context.isClosed()) continue
        for (const record of records) {
          await context.clearCookies({
            name: record.name,
            domain: record.domain,
            path: record.path || '/',
          })
        }
        updated++
      } catch {
        // Ignore contexts that closed while clearing cookies.
      }
    }
    return updated
  }
  prepare() {
    void this.installation.ensure().catch((error) => {
      if (!this.disposed) console.error('Could not install Playwright Chromium', error)
    })
  }
  private async executable() {
    const chromium = await loadChromium()
    let executablePath: string
    try {
      executablePath = await this.installation.ensure()
    } catch (error) {
      throw new HttpError(
        503,
        `Chromium installation failed: ${errorMessage(error)}. Check the runtime logs and reconnect to retry.`,
      )
    }
    return { chromium, executablePath }
  }
  private launch(): Promise<Browser> {
    if (this.disposed) return Promise.reject(new HttpError(503, 'Runtime is shutting down'))
    if (!this.browser) {
      const pending = this.executable()
        .then(({ chromium, executablePath }) => {
          if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
          return chromium.launch({
            executablePath,
            headless: true,
            chromiumSandbox: true,
          })
        })
        .then(async (browser) => {
          if (this.disposed) {
            await browser.close()
            throw new HttpError(503, 'Runtime is shutting down')
          }
          browser.once('disconnected', () => {
            if (this.browser === pending) this.browser = undefined
          })
          return browser
        })
        .catch((error) => {
          if (this.browser === pending) this.browser = undefined
          throw error
        })
      this.browser = pending
    }
    return this.browser
  }
  private scheduleBrowserClose() {
    clearTimeout(this.browserIdle)
    this.browserIdle = undefined
    if (
      this.disposed ||
      this.browserUsers ||
      this.pendingArtifactRenders ||
      this.closingBrowser ||
      !this.browser
    )
      return
    const browser = this.browser
    this.browserIdle = setTimeout(() => {
      this.browserIdle = undefined
      if (
        this.disposed ||
        this.browserUsers ||
        this.pendingArtifactRenders ||
        this.browser !== browser
      )
        return
      // Keep acquisitions behind shutdown so they cannot attach a new context to
      // the browser being retired. A late disconnect never clears its replacement.
      const closing = browser
        .then((instance) => instance.close())
        .then(() => {
          if (this.browser === browser) this.browser = undefined
        })
        .catch((error: unknown) => console.error('Could not close idle Chromium', error))
      this.closingBrowser = closing
      void closing.then(() => {
        if (this.closingBrowser === closing) this.closingBrowser = undefined
        this.scheduleBrowserClose()
      })
    }, 60_000)
    this.browserIdle.unref()
  }
  private async sharedContext(options: Parameters<Browser['newContext']>[0]) {
    // Include acquisitions: newContext itself can be pending at the idle deadline.
    this.browserUsers++
    clearTimeout(this.browserIdle)
    this.browserIdle = undefined
    let released = false
    const release = () => {
      if (released) return
      released = true
      this.browserUsers--
      this.scheduleBrowserClose()
    }
    try {
      await this.closingBrowser
      const context = await (await this.launch()).newContext(options)
      context.once('close', release)
      if (this.disposed) {
        await context.close()
        throw new HttpError(503, 'Runtime is shutting down')
      }
      return context
    } catch (error) {
      release()
      throw error
    }
  }
  /** Exports and snapshots share a bounded queue and never use a signed-in profile. */
  private async renderArtifact<T>(render: (page: Page) => Promise<T>): Promise<T> {
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    if (this.pendingArtifactRenders >= 32)
      throw new HttpError(503, 'Artifact previews are busy. Try again.')
    this.pendingArtifactRenders++
    const pending = this.artifactQueue.then(async () => {
      if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
      const context = await this.sharedContext({
        viewport: { width: 640, height: 360 },
        serviceWorkers: 'block',
      })
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await context.route('**/*', (route) => route.abort())
        const page = await context.newPage()
        page.setDefaultTimeout(10_000)
        return await Promise.race([
          render(page),
          new Promise<never>((_, reject) => {
            timeout = setTimeout(
              () =>
                reject(new HttpError(504, 'Artifact rendering timed out. Try a smaller artifact.')),
              30_000,
            )
          }),
        ])
      } finally {
        clearTimeout(timeout)
        await context.close()
      }
    })
    this.artifactQueue = pending.catch(() => {})
    try {
      return await pending
    } finally {
      this.pendingArtifactRenders--
      this.scheduleBrowserClose()
    }
  }
  /** Rasterize in a fresh, networkless guest; never use a signed-in browser profile. */
  artifactSnapshot(content: string) {
    return this.renderArtifact(async (page) => {
      await page.setContent(artifactPreviewHtml(content), { waitUntil: 'load', timeout: 5000 })
      const image = await page.screenshot({
        type: 'jpeg',
        quality: 65,
        timeout: 5000,
        animations: 'disabled',
      })
      return `data:image/jpeg;base64,${image.toString('base64')}`
    })
  }
  /** Standalone exports retain the preview's opaque origin and network restrictions. */
  private async loadArtifact(
    page: Page,
    artifact: Artifact,
    media: 'print' | 'screen',
    width: number,
    height: number,
  ) {
    const { artifactPrintContent } = await import('../artifacts/artifact-print.js')
    const exportDocument = artifactPrintDocument(artifactPrintContent(artifact))
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ media, colorScheme: 'light', reducedMotion: 'reduce' })
    const url = 'http://artifact.dovo.invalid/export'
    await page.route(
      url,
      (route) =>
        route.fulfill({
          contentType: 'text/html; charset=utf-8',
          headers: { 'Content-Security-Policy': exportDocument.policy },
          body: exportDocument.html,
        }),
      { times: 1 },
    )
    await page.goto(url, { waitUntil: 'load', timeout: 10_000 })
    await page.evaluate(async (title) => {
      if (!document.title) document.title = title
      await document.fonts.ready
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    }, artifact.title)
  }
  /** Freeze the rendered initial state so guest scripts cannot interfere with editing. */
  artifactExportPreview(artifact: Artifact) {
    return this.renderArtifact(async (page) => {
      await this.loadArtifact(page, artifact, 'screen', 1280, 800)
      return page.evaluate(() => {
        const clone = document.documentElement.cloneNode(true)
        if (!(clone instanceof HTMLElement)) throw new Error('Export document is unavailable')
        const canvases = document.querySelectorAll('canvas')
        clone.querySelectorAll('canvas').forEach((node, index) => {
          const canvas = canvases[index]
          const image = document.createElement('img')
          for (const attribute of [...node.attributes])
            image.setAttribute(attribute.name, attribute.value)
          image.src = canvas.toDataURL('image/png')
          image.width = canvas.width
          image.height = canvas.height
          image.style.maxWidth = '100%'
          image.style.height = 'auto'
          node.replaceWith(image)
        })
        clone
          .querySelectorAll('script,iframe,object,embed,base,meta[http-equiv="refresh"]')
          .forEach((node) => node.remove())
        for (const node of [clone, ...clone.querySelectorAll('*')]) {
          for (const attribute of [...node.attributes]) {
            if (/^on/i.test(attribute.name) || attribute.name === 'contenteditable')
              node.removeAttribute(attribute.name)
          }
        }
        return '<!doctype html>' + clone.outerHTML
      })
    })
  }
  private async omitNonPrintable(page: Page) {
    await page.evaluate(() =>
      document.querySelectorAll('.no-print,[data-no-print]').forEach((node) => node.remove()),
    )
    // Covers elements that are later recreated by beforeprint handlers or reactive scripts.
    await page.addStyleTag({ content: '.no-print,[data-no-print]{display:none!important}' })
  }
  artifactPdf(artifact: Artifact, options?: ArtifactPdfOptions) {
    const settings = { ...artifactPdfDefaults, ...options }
    return this.renderArtifact(async (page) => {
      const sizes = {
        auto: [794, 1123],
        A4: [794, 1123],
        A3: [1123, 1587],
        Letter: [816, 1056],
        Legal: [816, 1344],
      }
      const [width, height] = sizes[settings.paperSize]
      await this.loadArtifact(
        page,
        artifact,
        'print',
        settings.landscape ? height : width,
        settings.landscape ? width : height,
      )
      await this.omitNonPrintable(page)
      const margin = `${settings.marginMm}mm`
      // User-selected paper and margins must win over authored @page rules.
      if (options?.marginMm !== undefined || settings.paperSize !== 'auto') {
        const size =
          settings.paperSize === 'auto'
            ? ''
            : `size:${settings.paperSize} ${settings.landscape ? 'landscape' : 'portrait'};`
        await page.addStyleTag({
          content: `@page{${size}${options?.marginMm !== undefined ? `margin:${margin};` : ''}}`,
        })
      }
      return page.pdf({
        format: settings.paperSize === 'auto' ? 'A4' : settings.paperSize,
        landscape: settings.landscape,
        scale: settings.scale / 100,
        printBackground: settings.background,
        preferCSSPageSize: settings.paperSize === 'auto',
        margin: { top: margin, right: margin, bottom: margin, left: margin },
        tagged: true,
      })
    })
  }
  /** Export the entire page at exactly the requested viewport width, at one pixel per CSS pixel. */
  artifactPng(artifact: Artifact, width = ARTIFACT_PNG_DEFAULT_WIDTH) {
    return this.renderArtifact(async (page) => {
      await this.loadArtifact(page, artifact, 'screen', width, 800)
      const height = await page.evaluate(() =>
        Math.ceil(
          Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
        ),
      )
      // Bound decoded image memory and Chromium's screenshot dimensions; never silently crop a tall page.
      if (height > 32_768 || width * height > 64_000_000)
        throw new HttpError(
          400,
          'This page is too tall for PNG export. Use a smaller width or export PDF instead.',
        )
      return page.screenshot({
        type: 'png',
        fullPage: true,
        clip: { x: 0, y: 0, width, height },
        animations: 'disabled',
        timeout: 10_000,
      })
    })
  }
  /** MHTML is a rendered offline snapshot. Chromium deliberately removes executable scripts. */
  artifactMhtml(artifact: Artifact) {
    return this.renderArtifact(async (page) => {
      await this.loadArtifact(page, artifact, 'screen', 1280, 800)
      await this.omitNonPrintable(page)
      const cdp = await page.context().newCDPSession(page)
      try {
        const { data } = await cdp.send('Page.captureSnapshot', { format: 'mhtml' })
        return Buffer.from(data, 'utf8')
      } finally {
        await cdp.detach()
      }
    })
  }
  async open(
    taskId: string,
    owner = taskId,
    profileId = 'default',
    initialUrl?: string,
    isolated = false,
  ) {
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    let pending = this.sessions.get(taskId)
    const opened = !pending
    if (!pending) {
      if (this.sessions.size >= 8)
        throw new HttpError(409, 'Close an unused host browser before opening another (maximum 8).')
      const sessionDesktop =
        owner !== STUDIO_BROWSER_SCOPE && !isolated
          ? this.sessionDesktopProfile?.(owner)
          : undefined
      const effectiveProfileId = sessionDesktop?.profileId ?? profileId
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(effectiveProfileId))
        throw new HttpError(400, 'Invalid browser profile')
      const target = initialUrl ? previewUrl(initialUrl) : undefined
      pending = sessionDesktop
        ? this.create(
            taskId,
            effectiveProfileId,
            target,
            isolated,
            owner === STUDIO_BROWSER_SCOPE,
            undefined,
            sessionDesktop,
          )
        : this.create(taskId, effectiveProfileId, target, isolated, owner === STUDIO_BROWSER_SCOPE)
      this.sessions.set(taskId, pending)
      this.owners.set(taskId, owner)
      void pending.catch(() => {
        if (this.sessions.get(taskId) === pending) {
          this.sessions.delete(taskId)
          this.owners.delete(taskId)
        }
      })
    }
    const session = await pending
    if (!session.listeners.size) this.scheduleClose(taskId, session)
    return opened
  }
  private async profile(
    profileId: string,
    isolated = false,
    workspace = false,
    sessionDesktop?: {
      profileId: string
      profileDir: string
      env?: Record<string, string>
      headed: boolean
    },
  ) {
    const key = sessionDesktop
      ? `session-desktop:${sessionDesktop.profileId}`
      : isolated
        ? `isolated:${profileId}`
        : workspace
          ? `workspace:${profileId}`
          : profileId
    await this.closingProfiles.get(key)
    let entry = this.profiles.get(key)
    if (!entry) {
      const create = async () => {
        const profile = this.browserProfiles().find((profile) => profile.id === profileId)
        const extraHTTPHeaders: Record<string, string> =
          profile?.doNotTrack === true ? { DNT: '1' } : {}
        const proxyConfig =
          profile?.proxy?.mode === 'fixed_servers' && profile.proxy.proxyRules?.trim()
            ? {
                server: profile.proxy.proxyRules.trim(),
                ...(profile.proxy.proxyBypassRules?.trim()
                  ? { bypass: profile.proxy.proxyBypassRules.trim() }
                  : {}),
              }
            : undefined
        const options = {
          locale: profile?.language ?? 'en-US',
          extraHTTPHeaders,
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: 2,
          acceptDownloads: true,
          serviceWorkers: 'block' as const,
          hasTouch: true,
          ...(proxyConfig ? { proxy: proxyConfig } : {}),
        }
        const directory = sessionDesktop
          ? sessionDesktop.profileDir
          : this.profileDirectory && !isolated && !isPrivateBrowserProfile(profileId)
            ? workspace
              ? join(this.profileDirectory, WORKSPACE_PROFILES, profileId)
              : join(this.profileDirectory, profileId)
            : undefined
        let context: BrowserContext
        if (directory) {
          const { chromium, executablePath } = await this.executable()
          const headed = Boolean(sessionDesktop?.headed && sessionDesktop.env?.DISPLAY)
          const launchEnv = sessionDesktop?.env
            ? Object.fromEntries(
                Object.entries({ ...processEnvironment(), ...sessionDesktop.env }).filter(
                  (entry): entry is [string, string] => typeof entry[1] === 'string',
                ),
              )
            : undefined
          context = await chromium.launchPersistentContext(directory, {
            ...options,
            executablePath,
            headless: !headed,
            chromiumSandbox: true,
            ...(headed ? { args: ['--no-first-run', '--no-default-browser-check'] } : {}),
            ...(launchEnv ? { env: launchEnv } : {}),
          })
        } else context = await this.sharedContext(options)
        try {
          // Chromium drops session cookies with its last window. Keep an internal blank tab
          // until release saves the profile, including when the last user tab closes itself.
          const keeper = directory ? await context.newPage() : undefined
          if (this.profileDirectory && !isolated)
            for (const page of context.pages()) if (page !== keeper) await page.close()
          if (directory) {
            if (
              this.browserProfiles().find((profile) => profile.id === profileId)
                ?.keepSessionCookies === true
            )
              await restoreBrowserSessionCookies(context, directory)
            else await clearBrowserSessionCookies(directory)
            this.cookieDirectories.set(context, directory)
          }
          if (!isolated && !isPrivateBrowserProfile(profileId) && this.importedCookiesProvider) {
            const imported = this.importedCookiesProvider(profileId)
            if (imported.length) await this.applyCookiesToContext(context, imported)
          }
          // No runtime credentials, personal browser profile, file access or native permissions
          // are exposed to the preview. Local HTTP services are intentionally reachable.
          await context.route('**/*', (route) => {
            if (!/^https?:\/\//i.test(route.request().url())) return route.abort('blockedbyclient')
            return route.continue()
          })
          return context
        } catch (error) {
          await context.close()
          throw error
        }
      }
      entry = { context: create(), users: 0, profileId }
      this.profiles.set(key, entry)
    }
    const current = entry
    current.users++
    let released: Promise<void> | undefined
    const release = () =>
      (released ??= (async () => {
        if (--current.users) return
        if (this.profiles.get(key) === current) this.profiles.delete(key)
        const closing = current.context.then(async (context) => {
          const directory = this.cookieDirectories.get(context)
          const close = async () => {
            try {
              await context.close()
            } catch (error) {
              // Renderer loss can finish closing the context before Playwright replies.
              if (!context.isClosed()) throw error
            }
          }
          try {
            if (directory && !context.isClosed()) {
              if (
                this.browserProfiles().find((profile) => profile.id === profileId)
                  ?.keepSessionCookies === true
              )
                await saveBrowserSessionCookies(context, directory)
              else await clearBrowserSessionCookies(directory)
            }
          } finally {
            await close()
          }
        })
        this.closingProfiles.set(key, closing)
        try {
          await closing
        } finally {
          if (this.closingProfiles.get(key) === closing) this.closingProfiles.delete(key)
        }
      })())
    try {
      return { context: await current.context, release }
    } catch (error) {
      if (!--current.users && this.profiles.get(key) === current) this.profiles.delete(key)
      throw error
    }
  }
  private async create(
    taskId: string,
    profileId: string,
    initialUrl?: string,
    isolated = false,
    workspace = false,
    existingPage?: Page,
    sessionDesktop?: {
      profileId: string
      profileDir: string
      env?: Record<string, string>
      headed: boolean
    },
  ) {
    const { context, release } = await this.profile(profileId, isolated, workspace, sessionDesktop)
    let createdPage: Page | undefined
    try {
      const page = existingPage ?? (await context.newPage())
      createdPage = page
      const id = randomUUID()
      page.setDefaultTimeout(10000)
      page.setDefaultNavigationTimeout(20000)
      const session: Session = {
        id,
        resourceId: taskId,
        profileId,
        uploads: new BrowserUploads(
          (message) => this.emit(session, message),
          (error) => this.report(session, error),
          () => this.transfers.allocate('upload'),
        ),
        logs: [],
        release,
        page,
        cdp: await context.newCDPSession(page),
        state: {
          type: 'state',
          sessionId: id,
          url: 'about:blank',
          title: '',
          editable: false,
          back: false,
          forward: false,
          loading: false,
          touch: true,
          primaryModifier: process.platform === 'darwin' ? 'Meta' : 'Control',
        },
        touching: false,
        sharpVersion: 0,
        mouseButtons: 0,
        listeners: new Set(),
        visibleListeners: new Set(),
        queue: Promise.resolve(),
        queued: 0,
        loading: false,
        loadProgress: 0,
        streaming: false,
        stream: Promise.resolve(),
      }
      const timezone = this.browserProfiles().find((profile) => profile.id === profileId)?.timezone
      await session.cdp.send('Emulation.setTimezoneOverride', { timezoneId: timezone ?? '' })
      let directory = this.downloadDirectories.get(context)
      if (!directory) {
        directory = this.transfers.allocate('download')
        this.downloadDirectories.set(context, directory)
      }
      const faviconLoader = createBrowserFaviconLoader(
        (url, signal) => fetchRemoteFavicon(session.cdp, url, signal),
        (favicon) => {
          session.favicon = favicon
          this.scheduleState(session)
        },
      )
      let faviconDocument = ''
      const frameIds = new Set<string>()
      let mainFrameId = ''
      session.cdp.on('Page.frameAttached', ({ frameId }) => frameIds.add(frameId))
      session.cdp.on('Page.frameDetached', ({ frameId }) => frameIds.delete(frameId))
      session.cdp.on('Page.frameStartedLoading', ({ frameId }) => {
        if (mainFrameId && frameId !== mainFrameId) return
        session.loading = true
        session.loadProgress = Math.max(
          0.15,
          session.loadProgress < 1 ? session.loadProgress : 0.15,
        )
        this.scheduleState(session)
      })
      session.cdp.on('Page.frameStoppedLoading', ({ frameId }) => {
        if (mainFrameId && frameId !== mainFrameId) return
        session.loading = false
        session.loadProgress = 1
        this.scheduleState(session)
      })
      session.cdp.on('Page.domContentEventFired', () => {
        if (session.loading) {
          session.loadProgress = Math.max(session.loadProgress, 0.85)
          this.scheduleState(session)
        }
      })
      session.cdp.on('Page.frameNavigated', ({ frame }) => {
        frameIds.add(frame.id)
        if (!frame.parentId) mainFrameId = frame.id
        if (frame.parentId || frame.loaderId === session.certificateDocumentId) return
        session.certificateDocumentId = frame.loaderId
        session.certificate = undefined
        session.loadProgress = Math.max(session.loadProgress, 0.55)
        faviconLoader.reset()
        faviconDocument = ''
        session.favicon = undefined
        this.scheduleState(session)
      })
      await session.cdp.send('Page.enable')
      const { frameTree } = await session.cdp.send('Page.getFrameTree')
      mainFrameId = frameTree.frame.id
      const addFrame = (tree: typeof frameTree) => {
        frameIds.add(tree.frame.id)
        tree.childFrames?.forEach(addFrame)
      }
      // A frame-tree reply sampled before a navigation belongs to the old document.
      if (
        !session.certificateDocumentId ||
        session.certificateDocumentId === frameTree.frame.loaderId
      )
        addFrame(frameTree)
      session.certificateDocumentId ??= frameTree.frame.loaderId
      session.state.certificateDocumentId = session.certificateDocumentId
      session.downloads = new BrowserDownloads(
        session.cdp,
        await directory,
        (message) => this.emit(session, message),
        (message) => {
          session.downloadErrors = [
            ...(session.downloadErrors ?? []),
            { message: message.slice(0, 2000), at: new Date().toISOString() },
          ].slice(-5)
          this.emit(session, { type: 'error', message })
        },
        (error) => this.report(session, error),
        (frameId) => frameIds.has(frameId),
      )
      await session.downloads.start()
      session.cdp.on('Fetch.requestPaused', ({ requestId }) => {
        void session.cdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
      })
      session.cdp.on('Fetch.authRequired', (event) => {
        if (!session.listeners.size || session.closing) {
          void session.cdp
            .send('Fetch.continueWithAuth', {
              requestId: event.requestId,
              authChallengeResponse: { response: 'CancelAuth' },
            })
            .catch(() => {})
          return
        }
        this.cancelAuthChallenge(session)
        const challenge = event.authChallenge
        const rawUrl = event.request?.url || challenge.origin || ''
        let host = ''
        let port: number | undefined
        try {
          const parsed = new URL(challenge.origin || rawUrl)
          host = parsed.hostname
          if (parsed.port) {
            const parsedPort = Number.parseInt(parsed.port, 10)
            if (Number.isSafeInteger(parsedPort) && parsedPort > 0) port = parsedPort
          }
        } catch {
          host = challenge.origin || 'unknown host'
        }
        const isProxy = challenge.source === 'Proxy'
        const realm = (challenge.realm || '').slice(0, 512)
        const scheme = (challenge.scheme || 'basic').slice(0, 64)
        const origin = (challenge.origin || '').slice(0, 512)
        const attemptKey = JSON.stringify([isProxy, origin || host, port ?? 0, realm])
        const attempts = (session.authAttempts ??= new Map())
        const now = Date.now()
        const prev = attempts.get(attemptKey)
        const attempt = prev && now - prev.updatedAt <= 60_000 ? prev.count + 1 : 1
        attempts.set(attemptKey, { count: attempt, updatedAt: now })
        const id = randomUUID()
        const message: Extract<RemoteBrowserMessage, { type: 'authChallenge' }> = {
          type: 'authChallenge',
          id,
          url: rawUrl.slice(0, 4096),
          origin,
          host: (host || 'unknown host').slice(0, 512),
          ...(port !== undefined ? { port } : {}),
          scheme,
          realm,
          isProxy,
          attempt,
        }
        session.authChallenge = { id, requestId: event.requestId, attemptKey, message }
        this.emit(session, message)
      })
      await session.cdp.send('Fetch.enable', {
        handleAuthRequests: true,
        patterns: [{ urlPattern: '*' }],
      })
      await page.exposeBinding('__dovoBrowserFavicon', (source, value: unknown) => {
        if (source.frame !== page.mainFrame()) return
        const parsed = decodeResult(browserFaviconUpdateSchema, value)
        if (!parsed.success || parsed.data.url !== page.url()) return
        if (faviconDocument !== parsed.data.documentId) {
          faviconDocument = parsed.data.documentId
          faviconLoader.reset()
          session.favicon = undefined
        }
        void faviconLoader.load(parsed.data.url, parsed.data.icons)
      })
      page.once('close', () => faviconLoader.reset())
      await page.addInitScript(observeRemoteBrowserMedia)
      if (existingPage) {
        try {
          await page.evaluate(observeRemoteBrowserMedia)
        } catch (error) {
          if (!errorMessage(error).includes('Execution context was destroyed')) throw error
        }
      }
      await page.addInitScript(observeBrowserFavicons)
      if (existingPage) {
        try {
          await page.evaluate(observeBrowserFavicons)
        } catch (error) {
          // A popup can navigate while it is being adopted. The init script is
          // already installed for the replacement document; its old context is gone.
          if (!errorMessage(error).includes('Execution context was destroyed')) throw error
        }
      }
      await page.exposeBinding('__dovoBrowserInteraction', (_source, value: unknown) => {
        const result = decodeResult(remoteBrowserInteractionSchema, value)
        if (!result.success) return
        if (JSON.stringify(result.data) === JSON.stringify(session.interaction)) return
        session.interaction = result.data
        if (!session.interactionTimer)
          session.interactionTimer = setTimeout(() => {
            session.interactionTimer = undefined
            if (session.interaction) this.emit(session, session.interaction)
          }, 16)
      })
      await page.addInitScript(browserInteraction)
      if (!existingPage) await page.evaluate(browserInteraction)
      let customizationReady = Promise.resolve()
      const applyWebsiteCustomization = async () => {
        if (!/^https?:\/\//i.test(page.url()) || isolated) return
        const origin = new URL(page.url()).origin
        const sites =
          this.browserProfiles()
            .find((profile) => profile.id === profileId)
            ?.websites?.filter((site) => site.origin === origin) ?? []
        if (sites.length) {
          const { frameTree } = await session.cdp.send('Page.getFrameTree')
          const { executionContextId } = await session.cdp.send('Page.createIsolatedWorld', {
            frameId: frameTree.frame.id,
            worldName: 'dovo-website-customization',
          })
          await session.cdp.send('Runtime.evaluate', {
            contextId: executionContextId,
            timeout: 10000,
            expression: browserWebsiteCustomizationScript(sites),
          })
        }
      }
      page.on('domcontentloaded', () => {
        customizationReady = applyWebsiteCustomization().catch((error: unknown) =>
          this.report(session, error),
        )
      })
      if (existingPage) await applyWebsiteCustomization()
      const log = (kind: string, message: string) => {
        session.logs.push({
          time: new Date().toISOString(),
          kind,
          message: String(redact(message)).slice(0, 2000),
        })
        if (session.logs.length > 100) session.logs.shift()
      }
      page.on('console', (message) => {
        log('console:' + message.type(), message.text())
        this.recordRewindEvent(
          session,
          message.type() === 'error' ? 'error' : 'console',
          `${message.type()}: ${message.text()}`,
        )
      })
      page.on('pageerror', (error) => {
        log('pageerror', error.message)
        this.recordRewindEvent(session, 'error', error.message)
      })
      page.on('requestfailed', (request) => {
        const detail = request.method() + ' ' + request.url() + ' ' + request.failure()?.errorText
        log('network', detail)
        this.recordRewindEvent(session, 'network', detail)
      })
      page.on('response', (response) => {
        const request = response.request()
        if (request.isNavigationRequest() && request.frame() === page.mainFrame())
          session.failedNavigation = undefined
        if (response.status() >= 400) {
          log('http', response.status() + ' ' + response.url())
          this.recordRewindEvent(
            session,
            'network',
            `${request.method()} ${response.url()}`,
            response.status(),
          )
        }
      })

      const SENSITIVE_KEY_PATTERN =
        /(?:auth|cookie|token|secret|password|passwd|apikey|api_key|session|bearer|private)/i
      const extractJsonTopLevelKeys = async (
        response: import('playwright').Response | null,
      ): Promise<string[] | undefined> => {
        if (!response) return undefined
        const contentType = response.headers()['content-type'] ?? ''
        if (!contentType.toLowerCase().includes('json')) return undefined
        try {
          const text = await response.text()
          if (!text || text.length > 64 * 1024) return undefined
          const parsed: unknown = JSON.parse(text)
          const sample = Array.isArray(parsed) ? parsed[0] : parsed
          if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return undefined
          const keys = Object.keys(sample as Record<string, unknown>)
            .map((key) => key.trim())
            .filter((key) => key.length > 0 && key.length <= 80 && !SENSITIVE_KEY_PATTERN.test(key))
            .slice(0, 32)
          return keys.length ? keys : undefined
        } catch {
          return undefined
        }
      }
      const recordNetwork = (
        request: import('playwright').Request,
        status?: number,
        error?: string,
        responseKeys?: string[],
      ) => {
        const address = new URL(request.url())
        if (address.protocol !== 'https:' && address.protocol !== 'http:') return
        const duration = request.timing().responseEnd
        const entries = (session.network ??= [])
        entries.push({
          url: String(redact(`${address.origin}${address.pathname}`)).slice(0, 512),
          method: request.method(),
          ...(status !== undefined ? { status } : {}),
          ...(duration >= 0 ? { elapsedMs: Math.round(duration) } : {}),
          ...(error ? { error: error.slice(0, 100) } : {}),
          ...(responseKeys?.length ? { responseKeys } : {}),
        })
        if (entries.length > 50) entries.shift()
      }
      page.on('requestfinished', (request) => {
        void request
          .response()
          .then(async (response) => {
            const responseKeys = await extractJsonTopLevelKeys(response)
            recordNetwork(request, response?.status(), undefined, responseKeys)
          })
          .catch(() => {})
      })
      page.on('requestfailed', (request) =>
        recordNetwork(request, undefined, request.failure()?.errorText),
      )
      page.on('dialog', (dialog) => {
        const pendingAction = session.pendingDialogAction
        if (pendingAction) {
          session.pendingDialogAction = undefined
          const outcome = pendingAction.accept ? 'accepted' : 'dismissed'
          this.recordAgentEvent(session, {
            kind: 'dialog',
            message: `${dialog.type()}: ${dialog.message().slice(0, 800)} (${outcome})`,
          })
          void (pendingAction.accept ? dialog.accept(pendingAction.text) : dialog.dismiss()).catch(
            (error) => this.report(session, error),
          )
          return
        }
        session.dialog = dialog
        this.emit(session, dialogMessage(dialog))
        if (!session.listeners.size) {
          session.dialog = undefined
          void dialog.dismiss().catch((error) => this.report(session, error))
        }
      })
      page.on('filechooser', (chooser) => {
        void session.uploads.offer(chooser).catch((error) => this.report(session, error))
      })
      const children = new Map<string, Page>()
      page.on('popup', (popup) => {
        if (!workspace) {
          const target = popup.url()
          void popup
            .close()
            .then(async () => {
              if (/^https?:\/\//i.test(target)) {
                await this.input(taskId, { type: 'navigate', url: target })
                this.recordAgentEvent(session, { kind: 'popup' })
              } else
                this.emit(session, {
                  type: 'error',
                  message: 'This popup cannot be opened in the preview.',
                })
            })
            .catch((error) => this.report(session, error))
          return
        }
        if (this.sessions.size >= 8) {
          void popup.close().catch((error) => this.report(session, error))
          this.emit(session, {
            type: 'error',
            message: 'Close an unused browser tab before opening another window.',
          })
          return
        }
        const id = randomUUID()
        const resource = JSON.stringify(
          profileId === 'default'
            ? [STUDIO_BROWSER_SCOPE, id]
            : [STUDIO_BROWSER_SCOPE, id, profileId],
        )
        const pending = this.create(resource, profileId, undefined, isolated, workspace, popup)
        this.sessions.set(resource, pending)
        this.owners.set(resource, STUDIO_BROWSER_SCOPE)
        const forgetPopup = viewerControl(this).popup(taskId, resource)
        popup.once('close', forgetPopup)
        children.set(id, popup)
        const publish = () => {
          session.state.createdTabs = [...children].map(([id, child]) => ({
            id,
            url: /^https?:\/\//i.test(child.url()) ? child.url() : '',
          }))
          this.scheduleState(session)
        }
        popup.once('close', () => {
          children.delete(id)
          publish()
        })
        void pending
          .then(() => {
            popup.on('framenavigated', (frame) => {
              if (frame === popup.mainFrame()) publish()
            })
            publish()
            this.recordAgentEvent(session, { kind: 'popup', id: `workspace:${id}` })
          })
          .catch((error) => {
            this.sessions.delete(resource)
            this.owners.delete(resource)
            children.delete(id)
            this.report(session, error)
          })
      })
      const sampleThemeColor = () => {
        if (session.closing || session.page.isClosed()) return
        const sampledUrl = session.page.url()
        if (!/^https?:\/\//i.test(sampledUrl)) return
        void session.page
          .evaluate(BROWSER_THEME_COLOR_SAMPLER_SCRIPT)
          .then((raw: unknown) => {
            if (session.closing || session.page.isClosed() || session.page.url() !== sampledUrl)
              return
            const next = normalizeBrowserThemeColor(raw)
            if (next !== session.themeColor) {
              session.themeColor = next
              this.scheduleState(session)
            }
          })
          .catch(() => {})
      }
      page.on('framenavigated', (frame) => {
        void session.uploads
          .navigation(frame === page.mainFrame())
          .catch((error) => this.report(session, error))
        if (frame === page.mainFrame()) {
          session.themeColor = undefined
          if (hasNonZeroSafeAreaInsets(session.safeAreaInsets))
            void this.applySafeAreaInsets(session, session.safeAreaInsets)
          this.scheduleState(session)
        }
      })
      page.on('framedetached', () => {
        void session.uploads.navigation().catch((error) => this.report(session, error))
      })
      page.on('domcontentloaded', () => {
        this.scheduleSharpFrame(session)
        session.loading = false
        session.loadProgress = 1
        sampleThemeColor()
        this.scheduleState(session)
        void this.sampleSessionRegions(session)
      })
      page.on('load', () => {
        this.scheduleSharpFrame(session)
        session.loading = false
        session.loadProgress = 1
        sampleThemeColor()
        this.scheduleState(session)
        void this.sampleSessionRegions(session)
      })
      page.on('crash', () => {
        session.closeReason = 'crashed'
        this.emit(session, {
          type: 'error',
          message: 'The host browser crashed. Reconnect to start again.',
        })
        void this.close(taskId, 'crashed').catch((error) => this.report(session, error))
      })
      page.once('close', () => {
        void session.uploads.release().catch((error) => this.report(session, error))
        void session.downloads?.release().catch((error) => this.report(session, error))
        void release().catch((error) => this.report(session, error))
        clearTimeout(session.sharpTimer)
        clearTimeout(session.idle)
        clearTimeout(session.stateTimer)
        clearTimeout(session.interactionTimer)
        this.sessions.delete(taskId)
        this.owners.delete(taskId)
        const finish = () => {
          const reason =
            session.closeReason ??
            (existingPage && !context.isClosed() && context.browser()?.isConnected()
              ? 'page'
              : 'context-lost')
          if (!isolated && !isPrivateBrowserProfile(profileId)) {
            this.sessionEnds.push({ tabKey: taskId, at: Date.now(), reason })
            if (this.sessionEnds.length > 32) this.sessionEnds.shift()
            try {
              this.sessionHistory?.save(this.sessionEnds)
            } catch (error) {
              console.error('Could not save browser session history', error)
            }
          }
          this.emit(session, {
            type: 'closed',
            sessionId: session.id,
            reason,
            byPage: reason === 'page',
            message:
              reason === 'expired'
                ? 'Host browser session expired. Reconnect to start again.'
                : 'Host browser session closed. Reconnect to start again.',
          })
          session.listeners.clear()
        }
        // Chromium reports page closures before the enclosing context or browser disconnect.
        if (existingPage && !session.closeReason) setImmediate(finish)
        else finish()
      })
      if (initialUrl) {
        session.state.url = initialUrl
        const started = Date.now()
        try {
          await page.goto(initialUrl, { waitUntil: 'domcontentloaded' })
          await customizationReady
        } catch (error) {
          if (page.isClosed()) throw error
          session.loading = false
          if (!session.downloads.isNavigationDownload(error, started)) {
            session.failedNavigation = initialUrl
            log('navigation:error', errorMessage(error))
          }
        }
      }
      this.scheduleClose(taskId, session)
      return session
    } catch (error) {
      try {
        await createdPage?.close()
      } finally {
        await release()
      }
      throw error
    }
  }
  private recordAgentEvent(session: Session, event: Omit<BrowserAgentEvent, 'sequence'>) {
    const sequence = (session.agentEventCursor ?? 0) + 1
    session.agentEventCursor = sequence
    const events = (session.agentEvents ??= [])
    events.push({ ...event, sequence })
    if (events.length > 16) events.shift()
  }
  private emit(session: Session, message: BrowserOutput) {
    if (message.type === 'dialog')
      this.recordAgentEvent(session, { kind: 'dialog', message: message.message.slice(0, 1000) })
    else if (message.type === 'fileChooser')
      this.recordAgentEvent(session, { kind: 'file_chooser', id: message.id })
    else if (message.type === 'download' && message.status === 'ready')
      this.recordAgentEvent(session, { kind: 'download', id: message.id })
    for (const listener of session.listeners) {
      if (message.type === 'frame' && !session.visibleListeners.has(listener)) continue
      try {
        listener(message)
      } catch (error) {
        // One disconnected controller must not stop capture or the other controllers.
        console.error('Browser client failed', error)
      }
    }
  }
  private cancelAuthChallenge(session: Session) {
    const pendingAuth = session.authChallenge
    if (!pendingAuth) return
    session.authChallenge = undefined
    this.emit(session, { type: 'authChallengeClosed', id: pendingAuth.id })
    void session.cdp
      .send('Fetch.continueWithAuth', {
        requestId: pendingAuth.requestId,
        authChallengeResponse: { response: 'CancelAuth' },
      })
      .catch(() => {})
  }
  private report(session: Session, error: unknown) {
    if (!session.page.isClosed())
      this.emit(session, {
        type: 'error',
        message: errorMessage(error),
      })
  }
  private scheduleClose(taskId: string, session: Session) {
    clearTimeout(session.idle)
    const timer = setTimeout(() => {
      void this.expire(taskId, session, timer).catch((error) =>
        console.error('Could not close idle browser', error),
      )
    }, idleMs)
    session.idle = timer
    timer.unref()
  }
  private async expire(taskId: string, session: Session, timer: ReturnType<typeof setTimeout>) {
    const canExpire = () =>
      session.idle === timer &&
      !session.listeners.size &&
      !session.closing &&
      !session.page.isClosed()
    if (!canExpire()) return
    const playing =
      this.owners.get(taskId) === STUDIO_BROWSER_SCOPE &&
      (await this.activeMedia(taskId).catch(() => false))
    if (!canExpire()) return
    // Mobile unmounts inactive viewers. Keep a playing workspace page even when it has no viewer.
    if (playing) this.scheduleClose(taskId, session)
    else await this.closeSession(session, 'expired')
  }
  private async state(session: Session): Promise<boolean> {
    if (session.page.isClosed()) return false
    if (session.dialog || session.authChallenge) {
      this.emit(session, session.state)
      return true
    }
    if (session.statePending) {
      this.scheduleState(session)
      return await session.statePending
    }
    let settled = false
    const run = (async (): Promise<boolean> => {
      try {
        const documentId = session.certificateDocumentId
        const url = session.page.url()
        const history = decode(
          browserNavigationHistorySchema,
          await session.cdp.send('Page.getNavigationHistory'),
        )
        const historyStart = Math.max(0, history.currentIndex - 50)
        const info = await session.page.evaluate(() => {
          let active: Element | null = document.activeElement
          while (active && 'shadowRoot' in active && active.shadowRoot?.activeElement) {
            active = active.shadowRoot.activeElement
          }
          const inIframe = active instanceof HTMLIFrameElement
          const editable =
            (active instanceof HTMLInputElement &&
              !active.disabled &&
              !active.readOnly &&
              ['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(
                active.type,
              )) ||
            (active instanceof HTMLTextAreaElement && !active.disabled && !active.readOnly) ||
            (active instanceof HTMLElement && active.isContentEditable)
          const playingSet = Reflect.get(window, Symbol.for('dovo.browser.playingMedia'))
          const candidates = new Set<HTMLMediaElement>()
          for (const el of document.querySelectorAll('audio,video')) {
            if (el instanceof HTMLMediaElement) candidates.add(el)
          }
          if (playingSet instanceof Set) {
            for (const el of playingSet) {
              if (el instanceof HTMLMediaElement) candidates.add(el)
            }
          }
          let audible = false
          for (const el of candidates) {
            if (!el.paused && !el.ended && !el.muted && el.volume > 0) {
              audible = true
              break
            }
          }
          return { title: document.title, editable, inIframe, audible }
        })
        if (documentId !== session.certificateDocumentId || url !== session.page.url()) {
          this.scheduleState(session)
          return false
        }
        session.state = {
          type: 'state',
          sessionId: session.id,
          certificateDocumentId: documentId,
          createdTabs: session.state.createdTabs,
          url:
            session.failedNavigation ?? (url.startsWith('chrome-error:') ? session.state.url : url),
          title: info.title,
          favicon: session.favicon,
          ...(session.themeColor !== undefined ? { themeColor: session.themeColor } : {}),
          editable: info.editable || (info.inIframe && session.interaction?.editable === true),
          back: history.currentIndex > 0,
          navigationHistory: {
            currentIndex: history.currentIndex - historyStart,
            entries: history.entries.slice(historyStart, history.currentIndex + 51),
          },
          forward: history.currentIndex < history.entries.length - 1,
          loading: session.loading,
          loadProgress: session.loading ? session.loadProgress : 1,
          touch: true,
          primaryModifier: process.platform === 'darwin' ? 'Meta' : 'Control',
          ...(session.agentActiveAt && Date.now() - session.agentActiveAt < 60000
            ? { agentActiveAt: session.agentActiveAt }
            : {}),
          ...(session.zoomFactor !== undefined ? { zoomFactor: session.zoomFactor } : {}),
          audible: session.muted ? false : info.audible,
          ...(session.muted !== undefined ? { muted: session.muted } : {}),
          ...(session.colorScheme ? { colorScheme: session.colorScheme } : {}),
          ...(session.userAgent !== undefined ? { userAgent: session.userAgent } : {}),
          ...(session.serviceWorkers ? { serviceWorkers: session.serviceWorkers } : {}),
          ...(session.certError !== undefined ? { certError: session.certError } : {}),
          ...(session.bypassedHosts?.size ? { bypassedHosts: [...session.bypassedHosts] } : {}),
        }
        this.emit(session, session.state)
        return true
      } catch (error) {
        // Chromium temporarily has no active page while committing/replacing a document.
        // Keep the stream and its last known controls alive; DOMContentLoaded/load will
        // publish the new history. This is not a broken socket or a failed user command.
        const message = errorMessage(error)
        if (
          !message.includes('Not attached to an active page') &&
          !message.includes('Execution context was destroyed')
        )
          throw error
        this.emit(session, {
          ...session.state,
          loading: session.loading,
          loadProgress: session.loading ? session.loadProgress : 1,
        })
        return true
      } finally {
        settled = true
        session.statePending = undefined
      }
    })()
    if (!settled) session.statePending = run
    return await run
  }
  private async sharpFrame(session: Session) {
    // Capture the current surface without Playwright's screenshot emulation /
    // viewport restoration, so live frames continue throughout detail capture.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        (async () => {
          const { cssVisualViewport } = await session.cdp.send('Page.getLayoutMetrics')
          return session.cdp.send('Page.captureScreenshot', {
            format: 'jpeg',
            quality: 90,
            fromSurface: true,
            captureBeyondViewport: false,
            clip: {
              x: cssVisualViewport.pageX,
              y: cssVisualViewport.pageY,
              width: cssVisualViewport.clientWidth,
              height: cssVisualViewport.clientHeight,
              scale: 2,
            },
          })
        })(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Browser detail capture timed out')), 3000)
        }),
      ])
      return Buffer.from(result.data, 'base64')
    } finally {
      clearTimeout(timer)
    }
  }
  private scheduleSharpFrame(session: Session, delay = 150) {
    clearTimeout(session.sharpTimer)
    const version = ++session.sharpVersion
    const needsRewind = this.rewindTabIds(session).length > 0
    if ((!session.visibleListeners.size && !needsRewind) || session.page.isClosed()) return
    session.sharpTimer = setTimeout(() => {
      session.sharpTimer = undefined
      const size = session.page.viewportSize()
      const stillNeedsRewind = this.rewindTabIds(session).length > 0
      if (
        !size ||
        session.queued ||
        (!session.visibleListeners.size && !stillNeedsRewind) ||
        session.capturingSharpFrame
      )
        return
      session.capturingSharpFrame = true
      void this.sharpFrame(session)
        .then((data) => {
          const current = session.page.viewportSize()
          if (
            version !== session.sharpVersion ||
            (!session.visibleListeners.size && !this.rewindTabIds(session).length) ||
            current?.width !== size.width ||
            current.height !== size.height
          )
            return
          this.recordRewindFrame(session, data, session.visibleListeners.size > 0)
          if (session.visibleListeners.size) {
            session.frame = { type: 'frame', data, ...size, detail: true }
            this.emit(session, session.frame)
          }
        })
        .catch((error) => {
          // The live stream remains usable if an optional detail capture times out.
          session.logs.push({
            time: new Date().toISOString(),
            kind: 'capture:warning',
            message: String(redact(errorMessage(error))).slice(0, 2000),
          })
          if (session.logs.length > 100) session.logs.shift()
        })
        .finally(() => {
          session.capturingSharpFrame = false
          if (version !== session.sharpVersion) this.scheduleSharpFrame(session)
        })
    }, delay)
  }
  private scheduleState(session: Session) {
    if (session.stateTimer) return
    session.stateTimer = setTimeout(() => {
      session.stateTimer = undefined
      void this.state(session).catch((error) => this.report(session, error))
    }, 50)
  }
  async attach(taskId: string, listener: Listener) {
    const pending = this.sessions.get(taskId)
    if (!pending)
      throw new HttpError(404, 'Host browser session expired. Reconnect to start again.')
    const session = await pending
    if (session.closing || session.page.isClosed())
      throw new HttpError(404, 'Host browser session expired. Reconnect to start again.')
    clearTimeout(session.idle)
    session.idle = undefined
    session.listeners.add(listener)
    session.visibleListeners.add(listener)
    this.activateStream(session)
    if (session.frame) listener(session.frame)
    if (session.interaction) listener(session.interaction)
    const chooser = session.uploads.message()
    if (chooser) listener(chooser)
    for (const download of session.downloads?.messages() ?? []) listener(download)
    try {
      // Activate the host tab when a human viewer opens it, including retained
      // Chromium pages whose compositor was inactive after switching away.
      if (session.dialog) {
        listener(session.state)
        listener(dialogMessage(session.dialog))
      } else if (session.authChallenge) {
        listener(session.state)
        listener(session.authChallenge.message)
      } else {
        await session.page.bringToFront()
        await this.syncStream(session)
        this.scheduleSharpFrame(session)
        if (!(await this.state(session)) && !session.page.isClosed()) listener(session.state)
      }
      if (session.failedNavigation)
        listener({
          type: 'error',
          message: 'Could not load this page.',
          operation: 'navigation',
        })
    } catch (error) {
      session.listeners.delete(listener)
      session.visibleListeners.delete(listener)
      if (!session.listeners.size) this.scheduleClose(taskId, session)
      throw error
    }
    return () => {
      session.listeners.delete(listener)
      session.visibleListeners.delete(listener)
      void this.syncStream(session).catch((error) => this.report(session, error))
      if (!session.listeners.size) {
        // Keep the page and its login state briefly for reconnects, but stop streaming.
        session.queue = session.queue
          .then(async () => {
            if (session.mouseButtons && !session.page.isClosed()) {
              session.mouseButtons = 0
              for (const button of ['left', 'middle', 'right'] as const)
                await session.cdp.send('Input.dispatchMouseEvent', {
                  type: 'mouseReleased',
                  x: 0,
                  y: 0,
                  button,
                  buttons: 0,
                })
            }
            if (!session.touching || session.page.isClosed()) return
            session.touching = false
            await session.cdp.send('Input.dispatchTouchEvent', {
              type: 'touchCancel',
              touchPoints: [],
            })
          })
          .catch((error) => this.report(session, error))
        const dialog = session.dialog
        session.dialog = undefined
        if (dialog) void dialog.dismiss().catch((error) => this.report(session, error))
        this.cancelAuthChallenge(session)
        this.scheduleClose(taskId, session)
      }
    }
  }
  async visibility(taskId: string, listener: Listener, visible: boolean) {
    const session = await this.sessions.get(taskId)
    if (!session || !session.listeners.has(listener)) return
    if (visible) {
      session.visibleListeners.add(listener)
      this.activateStream(session)
      await session.page.bringToFront()
    } else session.visibleListeners.delete(listener)
    await this.syncStream(session)
    this.scheduleSharpFrame(session)
    if (visible && session.frame) listener(session.frame)
  }
  private activateStream(session: Session) {
    session.captureActiveUntil = Date.now() + 2000
    clearTimeout(session.captureIdle)
    if (!session.visibleListeners.size || session.closing) return
    const idle = () => {
      // Node timers can wake just before the wall-clock deadline. Keep the
      // deadline armed until capture can actually switch to its idle rate.
      const remaining = (session.captureActiveUntil ?? 0) - Date.now()
      if (remaining > 0) {
        session.captureIdle = setTimeout(idle, remaining)
        session.captureIdle.unref()
        return
      }
      session.captureIdle = undefined
      void this.syncStream(session).catch((error) => this.report(session, error))
    }
    session.captureIdle = setTimeout(idle, 2000)
    session.captureIdle.unref()
  }
  private syncStream(session: Session, restart = false) {
    const operation = session.stream.then(async () => {
      if (session.page.isClosed() || session.closing) return
      // Keep motion responsive during interaction, and reduce capture/decode work for viewing.
      const fps = (session.captureActiveUntil ?? 0) > Date.now() ? 30 : 15
      if (!session.visibleListeners.size) clearTimeout(session.captureIdle)
      if (
        session.streaming &&
        (restart || !session.visibleListeners.size || session.streamFps !== fps)
      ) {
        await session.page.screencast.stop()
        session.streaming = false
        session.liveFrame = undefined
      }
      if (session.visibleListeners.size && !session.streaming) {
        await session.page.screencast.start({
          // Use lighter frames during motion, then restore device-resolution
          // detail with a quality-90 still when input settles.
          quality: 70,
          fps,
          size: {
            width: Math.min(session.page.viewportSize()?.width ?? 1920, fps === 30 ? 1920 : 1280),
            height: Math.min(session.page.viewportSize()?.height ?? 1920, fps === 30 ? 1920 : 1280),
          },
          onFrame: (frame) => {
            const viewport = session.page.viewportSize()
            if (
              !viewport ||
              frame.viewportWidth !== viewport.width ||
              frame.viewportHeight !== viewport.height
            )
              return
            const previous = session.liveFrame
            if (
              previous &&
              Buffer.from(previous.buffer, previous.byteOffset, previous.byteLength).equals(
                Buffer.from(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength),
              )
            )
              return
            session.liveFrame = frame.data
            session.frame = {
              type: 'frame',
              data: frame.data,
              width: viewport.width,
              height: viewport.height,
            }
            this.recordRewindFrame(session, frame.data, true)
            this.emit(session, session.frame)
            if (!session.capturingSharpFrame) this.scheduleSharpFrame(session)
          },
        })
        session.streaming = true
        session.streamFps = fps
      }
    })
    session.stream = operation.catch((error) => this.report(session, error))
    return operation
  }
  async element(resourceId: string, point?: BrowserElementPoint) {
    const session = await this.sessions.get(resourceId)
    if (!session || session.page.isClosed()) throw new HttpError(404, 'Browser tab is unavailable.')
    const page = session.page
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      if (point) {
        const value: unknown = await page.evaluate(inspectBrowserElement, point)
        if (value == null) throw new HttpError(404, 'No element at that point. Pick another spot.')
        return { element: decode(browserElementSchema, value) }
      }
      const snapshot = decode(
        browserElementSnapshotSchema,
        await page.evaluate(readBrowserElementSnapshot),
      )
      if (snapshot.width * snapshot.height > 16000000)
        throw new HttpError(
          413,
          'The browser viewport is too large to capture. Resize it and try again.',
        )
      const image = await page.screenshot({ type: 'png', scale: 'css', timeout: 5000 })
      const current = decode(
        browserElementSnapshotSchema,
        await page.evaluate(readBrowserElementSnapshot),
      )
      if (JSON.stringify(current) !== JSON.stringify(snapshot))
        throw new HttpError(409, 'The page moved or changed. Capture it again.')
      const data = image.toString('base64')
      if (data.length > 24000000)
        throw new HttpError(
          413,
          'The captured image is too large. Resize the browser and try again.',
        )
      return { snapshot, image: `data:image/png;base64,${data}` }
    }
    try {
      return await Promise.race([
        read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new HttpError(504, 'Reading the browser element timed out.')),
            10000,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  async localPreviewOrigin(resourceId: string) {
    const session = await this.sessions.get(resourceId)
    const current =
      session && !session.closing && !session.page.isClosed() ? session.page.url() : ''
    if (!isBrowserLoopbackAddress(current))
      throw new HttpError(409, 'Open a localhost development page in this browser tab first.')
    const url = new URL(current)
    if (url.protocol !== 'http:' || url.username || url.password)
      throw new HttpError(400, 'Local previews require an HTTP page without credentials.')
    return url.origin
  }
  async findText(resourceId: string, request: RemoteBrowserFind) {
    const session = await this.sessions.get(resourceId)
    if (!session || session.closing || session.page.isClosed())
      throw new HttpError(404, 'Browser tab is unavailable.')
    if (session.page.url() !== request.url)
      throw new HttpError(409, 'The page changed. Search again.')
    return findRemoteText(session.cdp, request)
  }
  async diagnostics(resourceId: string) {
    const pending = this.sessions.get(resourceId)
    if (!pending) return { logs: [], failedRequests: [] }
    const session = await pending
    const failedRequests = (session.network ?? [])
      .filter(
        (entry) => Boolean(entry.error) || (entry.status !== undefined && entry.status >= 400),
      )
      .slice(-30)
    return {
      logs: session.logs.slice(-50),
      failedRequests,
    }
  }

  async selection(resourceId: string) {
    const session = await this.sessions.get(resourceId)
    if (!session || session.page.isClosed()) throw new HttpError(404, 'Browser tab is unavailable.')
    // Page scripts can stall evaluations or forge their return values. Bound the whole read,
    // including the title, and keep literal selection data separate from executable code.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const read = async () => {
        const frames = session.page.frames()
        const focused: typeof frames = []
        for (const frame of frames)
          if (await frame.evaluate(() => document.hasFocus()).catch(() => false))
            focused.push(frame)
        let text = ''
        for (const frame of focused.length ? focused : [session.page.mainFrame()]) {
          const value: unknown = await frame.evaluate(selectedBrowserText).catch((error) => {
            // Navigating child frames can detach between the focus probe and the read.
            if (frame.isDetached()) return ''
            throw error
          })
          text = typeof value === 'string' ? value.slice(0, 32000) : ''
          if (text) break
        }
        const title: unknown = await session.page.title()
        return {
          text,
          url: session.page.url(),
          title: typeof title === 'string' ? title.slice(0, 2000) : '',
        }
      }
      return await Promise.race([
        read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new HttpError(504, 'Reading the page selection timed out.')),
            3000,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  async upload(resourceId: string, command: RemoteBrowserUpload, authorize: () => void) {
    const session = await this.sessions.get(resourceId)
    if (!session || session.closing) throw new HttpError(409, 'This browser tab closed.')
    await session.uploads.execute(command, authorize)
  }
  async disconnectUploads(resourceId: string, authorize: () => void) {
    const session = await this.sessions.get(resourceId)
    await session?.uploads.disconnect(authorize)
  }
  async download(resourceId: string, id: string) {
    const session = await this.sessions.get(resourceId)
    if (!session || session.closing || !session.downloads)
      throw new HttpError(404, 'This browser tab closed.')
    return session.downloads.read(id)
  }
  async cancelDownload(resourceId: string, id: string, authorize: () => void) {
    const session = await this.sessions.get(resourceId)
    authorize()
    await session?.downloads?.remove(id)
  }
  async certificate(resourceId: string, documentId: string, authorize: () => void) {
    const session = await this.sessions.get(resourceId)
    authorize()
    if (!session || session.closing || session.loading || session.failedNavigation)
      throw new HttpError(409, 'No loaded page certificate is available.')
    if (documentId !== session.certificateDocumentId)
      throw new HttpError(409, 'The page changed. Open site information again.')
    const cached = (session.certificate ??= readBrowserCertificate(session.page, documentId))
    try {
      const result = await cached
      authorize()
      if (session.certificate !== cached || session.closing)
        throw new HttpError(409, 'The page changed. Open site information again.')
      return result
    } catch (error) {
      if (session.certificate === cached) session.certificate = undefined
      throw error
    }
  }
  private async applySafeAreaInsets(session: Session, insets: BrowserSafeAreaInsets) {
    if (session.closing || session.page.isClosed()) return
    await session.cdp
      .send('Emulation.setSafeAreaInsetsOverride', {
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
      .catch(() => {})
  }
  async input(
    taskId: string,
    input: RemoteBrowserInput,
    authorize: () => void = unrestrictedInput,
  ) {
    const pending = this.sessions.get(taskId)
    if (!pending)
      throw new HttpError(404, 'Host browser session expired. Reconnect to start again.')
    const session = await pending
    this.recordRewindEvent(session, 'input', input.type)
    // Dialog and HTTP auth responses must bypass the navigation queue: navigation may be waiting on them.
    if (input.type === 'dialog') {
      authorize()
      const dialog = session.dialog
      session.dialog = undefined
      if (dialog) await (input.accept ? dialog.accept(input.text) : dialog.dismiss())
      await this.syncStream(session)
      this.scheduleState(session)
      this.scheduleSharpFrame(session)
      return
    }
    if (input.type === 'auth') {
      authorize()
      const pendingAuth = session.authChallenge
      if (!pendingAuth || pendingAuth.id !== input.id) return
      session.authChallenge = undefined
      if (!input.accept) session.authAttempts?.delete(pendingAuth.attemptKey)
      this.emit(session, { type: 'authChallengeClosed', id: pendingAuth.id })
      await session.cdp
        .send('Fetch.continueWithAuth', {
          requestId: pendingAuth.requestId,
          authChallengeResponse: input.accept
            ? {
                response: 'ProvideCredentials',
                username: input.username ?? '',
                password: input.password ?? '',
              }
            : { response: 'CancelAuth' },
        })
        .catch((error) => this.report(session, error))
      await this.syncStream(session)
      this.scheduleState(session)
      this.scheduleSharpFrame(session)
      return
    }
    clearTimeout(session.sharpTimer)
    session.sharpVersion++
    const previous = session.pendingInput
    if (previous && previous.authorize === authorize) {
      if (input.type === 'scroll' && previous.input.type === 'scroll') {
        previous.input = {
          ...input,
          deltaX: Math.max(-4000, Math.min(4000, previous.input.deltaX + input.deltaX)),
          deltaY: Math.max(-4000, Math.min(4000, previous.input.deltaY + input.deltaY)),
        }
        return previous.operation
      }
      if (input.type === 'resize' && previous.input.type === 'resize') {
        previous.input = {
          ...input,
          ...(input.safeAreaInsets || previous.input.safeAreaInsets
            ? { safeAreaInsets: input.safeAreaInsets ?? previous.input.safeAreaInsets }
            : {}),
        }
        return previous.operation
      }
      if (
        input.type === 'pointer' &&
        input.phase === 'move' &&
        previous.input.type === 'pointer' &&
        previous.input.phase === 'move'
      ) {
        previous.input = input
        return previous.operation
      }
    }
    const command: QueuedInput = {
      input,
      authorize,
    }
    if (session.queued >= 100)
      throw new HttpError(
        429,
        'Browser input is arriving too quickly. Wait for the page to respond.',
      )
    session.pendingInput = command
    session.queued++
    const operation = session.queue.then(async () => {
      if (session.pendingInput === command) session.pendingInput = undefined
      const input = command.input
      authorize()
      if (input.type !== 'status') {
        this.activateStream(session)
        void this.syncStream(session).catch((error) => this.report(session, error))
      }
      const page = session.page
      if (
        input.type === 'navigate' ||
        input.type === 'back' ||
        input.type === 'forward' ||
        input.type === 'reload'
      ) {
        const url = input.type === 'navigate' ? previewUrl(input.url) : undefined
        void session.uploads.close().catch((error) => this.report(session, error))
        session.loading = true
        session.loadProgress = 0.15
        session.state = {
          ...session.state,
          url: url ?? session.state.url,
          loading: true,
          loadProgress: 0.15,
        }
        this.emit(session, session.state)
        const started = Date.now()
        try {
          if (url) {
            let host = ''
            try {
              host = new URL(url).host.toLowerCase()
            } catch {
              // Ignore invalid URL host extraction.
            }
            if (session.bypassedHosts?.size) {
              await session.cdp
                .send('Security.setIgnoreCertificateErrors', {
                  ignore: !!host && session.bypassedHosts.has(host),
                })
                .catch(() => {})
            }
            await page.goto(url, {
              waitUntil: 'commit',
            })
          }
          if (input.type === 'back')
            await page.goBack({
              waitUntil: 'commit',
            })
          if (input.type === 'forward')
            await page.goForward({
              waitUntil: 'commit',
            })
          if (input.type === 'reload')
            if (session.failedNavigation || page.url().startsWith('chrome-error:'))
              await page.goto(session.failedNavigation ?? session.state.url, {
                waitUntil: 'commit',
              })
            else await page.reload({ waitUntil: 'commit' })
          session.failedNavigation = undefined
          session.certError = null
          if (session.muted) {
            await page
              .evaluate(() => {
                for (const el of document.querySelectorAll('audio,video')) {
                  ;(el as HTMLMediaElement).muted = true
                }
              })
              .catch(() => {})
          }
          if (session.zoomFactor && session.zoomFactor !== 1) {
            await page
              .evaluate((z: number) => {
                document.documentElement.style.zoom = String(z)
              }, session.zoomFactor)
              .catch(() => {})
          }
        } catch (error) {
          session.loading = false
          const errText = error instanceof Error ? error.message : String(error)
          const targetUrl = url ?? session.state.url
          if (/ERR_CERT_|ERR_SSL_/i.test(errText)) {
            let host = targetUrl
            try {
              host = new URL(targetUrl).host.toLowerCase()
            } catch {
              // Keep target string as fallback host.
            }
            const codeMatch = errText.match(/ERR_[A-Z0-9_]+/)
            session.certError = {
              url: targetUrl,
              host,
              error: codeMatch ? codeMatch[0] : 'ERR_CERT_AUTHORITY_INVALID',
            }
          }
          if (!session.downloads?.isNavigationDownload(error, started)) {
            session.failedNavigation = targetUrl
            throw error
          }
          session.failedNavigation = undefined
        } finally {
          this.scheduleState(session)
        }
      } else if (input.type === 'stop') {
        session.loading = false
        session.loadProgress = 1
        await session.cdp.send('Page.stopLoading').catch(() => {})
        session.state = {
          ...session.state,
          loading: false,
          loadProgress: 1,
        }
        this.emit(session, session.state)
        this.scheduleState(session)
      } else if (input.type === 'navigate-history') {
        const history = decode(
          browserNavigationHistorySchema,
          await session.cdp.send('Page.getNavigationHistory'),
        )
        if (!history.entries.some((entry) => entry.id === input.id && entry.url === input.url))
          throw new Error('Browser history changed. Open the history menu again.')
        await session.uploads.close()
        await session.cdp.send('Page.navigateToHistoryEntry', { entryId: input.id })
        this.scheduleState(session)
      } else if (input.type === 'resize') {
        const size = page.viewportSize()
        const sizeChanged = size?.width !== input.width || size.height !== input.height
        const insets = input.safeAreaInsets
        const insetsChanged =
          insets !== undefined &&
          (session.safeAreaInsets?.top !== insets.top ||
            session.safeAreaInsets?.right !== insets.right ||
            session.safeAreaInsets?.bottom !== insets.bottom ||
            session.safeAreaInsets?.left !== insets.left)
        if (!sizeChanged && !insetsChanged) return
        if (sizeChanged) {
          await page.setViewportSize({
            width: input.width,
            height: input.height,
          })
        }
        if (insetsChanged && insets) {
          session.safeAreaInsets = insets
          await this.applySafeAreaInsets(session, insets)
        }
        // Chromium can stop delivering screencast frames after changing device
        // metrics. Re-arm capture for the new surface rather than leaving the
        // viewer dependent on still screenshots after each input.
        if (sizeChanged) await this.syncStream(session, true)
        // The optional detail capture must not block clicks/typing behind resize.
        // A zero-delay sharp frame also covers identical screencast pixels, which
        // Chromium may suppress after resizing a blank or scrolled page.
      } else if (input.type === 'pointer' && input.pointerType === 'touch') {
        if (input.phase !== 'down' && !session.touching) return
        await session.cdp.send('Input.dispatchTouchEvent', {
          type:
            input.phase === 'down' ? 'touchStart' : input.phase === 'up' ? 'touchEnd' : 'touchMove',
          touchPoints:
            input.phase === 'up'
              ? []
              : [
                  {
                    x: input.x,
                    y: input.y,
                    id: 0,
                  },
                ],
        })
        session.touching = input.phase !== 'up'
      } else if (input.type === 'pointer') {
        const bit = input.button === 'left' ? 1 : input.button === 'right' ? 2 : 4
        if (input.phase === 'down') session.mouseButtons |= bit
        if (input.phase === 'up') session.mouseButtons &= ~bit
        await session.cdp.send('Input.dispatchMouseEvent', {
          type:
            input.phase === 'move'
              ? 'mouseMoved'
              : input.phase === 'down'
                ? 'mousePressed'
                : 'mouseReleased',
          x: input.x,
          y: input.y,
          button: input.phase === 'move' ? 'none' : input.button,
          buttons: session.mouseButtons,
          clickCount: input.phase === 'move' ? 0 : (input.clickCount ?? 1),
          modifiers: (input.modifiers ?? []).reduce(
            (mask, modifier) => mask | { Alt: 1, Control: 2, Meta: 4, Shift: 8 }[modifier],
            0,
          ),
        })
      } else if (input.type === 'scroll') {
        await session.cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: input.x,
          y: input.y,
          deltaX: input.deltaX,
          deltaY: input.deltaY,
        })
      } else if (input.type === 'text') await page.keyboard.insertText(input.text)
      else if (input.type === 'key') await page.keyboard.press(input.key)
      else if (input.type === 'zoom') {
        const current = session.zoomFactor ?? 1
        const next =
          input.direction === 'reset'
            ? 1
            : Math.max(
                0.25,
                Math.min(
                  3,
                  Math.round((current + (input.direction === 'in' ? 0.1 : -0.1)) * 100) / 100,
                ),
              )
        session.zoomFactor = next
        await page
          .evaluate((z: number) => {
            document.documentElement.style.zoom = z === 1 ? '' : String(z)
          }, next)
          .catch(() => {})
      } else if (input.type === 'mute') {
        session.muted = input.muted
        await page
          .evaluate((muted: boolean) => {
            for (const el of document.querySelectorAll('audio,video')) {
              ;(el as HTMLMediaElement).muted = muted
            }
          }, input.muted)
          .catch(() => {})
      } else if (input.type === 'printPdf') {
        try {
          const result = (await session.cdp.send('Page.printToPDF', {
            printBackground: true,
          })) as { data?: string }
          if (!result?.data) throw new Error('Chromium did not return PDF bytes.')
          const title = (await page.title().catch(() => 'page'))
            .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
            .trim()
            .slice(0, 80)
          this.emit(session, {
            type: 'pdfReady',
            requestId: input.requestId,
            name: `${title || 'page'}.pdf`,
            dataBase64: result.data,
          })
        } catch (cause) {
          this.emit(session, {
            type: 'pdfError',
            requestId: input.requestId,
            message: cause instanceof Error ? cause.message : String(cause),
          })
        }
      } else if (input.type === 'contextMenuHitTest') {
        const hit = await page
          .evaluate(
            ({ x, y }: { x: number; y: number }) => {
              const target = document.elementFromPoint(x, y)
              const link = target?.closest?.('a[href]') as HTMLAnchorElement | null
              const img = (
                target instanceof HTMLImageElement ? target : target?.closest?.('img[src]')
              ) as HTMLImageElement | null
              let active: Element | null = document.activeElement
              while (active && 'shadowRoot' in active && active.shadowRoot?.activeElement) {
                active = active.shadowRoot.activeElement
              }
              const editable =
                (target instanceof HTMLInputElement && !target.disabled && !target.readOnly) ||
                (target instanceof HTMLTextAreaElement && !target.disabled && !target.readOnly) ||
                (target instanceof HTMLElement && target.isContentEditable) ||
                (active instanceof HTMLInputElement && !active.disabled && !active.readOnly) ||
                (active instanceof HTMLTextAreaElement && !active.disabled && !active.readOnly) ||
                (active instanceof HTMLElement && active.isContentEditable)
              const selectionText = (window.getSelection()?.toString() ?? '').trim().slice(0, 4096)
              return {
                pageUrl: location.href,
                linkUrl: link?.href || undefined,
                imageUrl: img?.currentSrc || img?.src || undefined,
                selectionText: selectionText || undefined,
                editable: Boolean(editable),
              }
            },
            { x: input.x, y: input.y },
          )
          .catch(() => ({
            pageUrl: page.url(),
            linkUrl: undefined,
            imageUrl: undefined,
            selectionText: undefined,
            editable: false,
          }))
        this.emit(session, {
          type: 'contextMenu',
          requestId: input.requestId,
          x: input.x,
          y: input.y,
          pageUrl: hit.pageUrl.slice(0, 4096),
          ...(hit.linkUrl ? { linkUrl: hit.linkUrl.slice(0, 4096) } : {}),
          ...(hit.imageUrl ? { imageUrl: hit.imageUrl.slice(0, 4096) } : {}),
          ...(hit.selectionText ? { selectionText: hit.selectionText } : {}),
          editable: hit.editable,
        })
      } else if (input.type === 'siteSettings') {
        if (input.colorScheme !== undefined) {
          session.colorScheme = input.colorScheme
          await page.emulateMedia({
            colorScheme: input.colorScheme === 'no-preference' ? null : input.colorScheme,
          })
        }
        if (input.userAgent !== undefined) {
          session.userAgent = input.userAgent
          await session.cdp
            .send('Emulation.setUserAgentOverride', {
              userAgent: input.userAgent || (await page.evaluate(() => navigator.userAgent)),
            })
            .catch(() => {})
        }
        if (input.serviceWorkers !== undefined) {
          session.serviceWorkers = input.serviceWorkers
          await session.cdp
            .send('Network.setBypassServiceWorker', {
              bypass: input.serviceWorkers === 'block',
            })
            .catch(() => {})
        }
      } else if (input.type === 'certBypass') {
        session.bypassedHosts ??= new Set()
        const host = input.host.trim().toLowerCase()
        if (input.allow) {
          session.bypassedHosts.add(host)
          session.certError = null
          await session.cdp
            .send('Security.setIgnoreCertificateErrors', { ignore: true })
            .catch(() => {})
          const retryUrl = session.failedNavigation ?? session.state.url
          if (retryUrl && /^https?:\/\//i.test(retryUrl)) {
            await page.goto(retryUrl, { waitUntil: 'commit' }).catch(() => {})
            session.failedNavigation = undefined
          }
        } else {
          session.bypassedHosts.delete(host)
          if (!session.bypassedHosts.size) {
            await session.cdp
              .send('Security.setIgnoreCertificateErrors', { ignore: false })
              .catch(() => {})
          }
        }
      } else if (input.type === 'openTab') {
        const rawUrl = input.url.trim()
        const isViewSource = rawUrl.toLowerCase().startsWith('view-source:')
        const target = isViewSource
          ? `view-source:${previewUrl(rawUrl.slice('view-source:'.length))}`
          : previewUrl(rawUrl)
        const child = await page.context().newPage()
        await child.goto(target, { waitUntil: 'commit' }).catch(() => {})
      } else if (input.type === 'fileDrop') {
        const dropDir = await mkdtemp(join(tmpdir(), 'dovo-browser-drop-'))
        try {
          const paths: string[] = []
          for (const file of input.files.slice(0, 5)) {
            const safeName =
              file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload.bin'
            const filePath = join(dropDir, safeName)
            await writeFile(filePath, Buffer.from(file.dataBase64, 'base64'))
            paths.push(filePath)
          }
          const dragData = { items: [], files: paths, dragOperationsMask: 1 }
          await session.cdp.send('Input.dispatchDragEvent', {
            type: 'dragEnter',
            x: input.x,
            y: input.y,
            data: dragData,
          })
          await session.cdp.send('Input.dispatchDragEvent', {
            type: 'dragOver',
            x: input.x,
            y: input.y,
            data: dragData,
          })
          await session.cdp.send('Input.dispatchDragEvent', {
            type: 'drop',
            x: input.x,
            y: input.y,
            data: dragData,
          })
        } finally {
          // Give the page a brief window to read dropped files before cleaning temp files.
          setTimeout(
            () => void rm(dropDir, { recursive: true, force: true }).catch(() => {}),
            30_000,
          )
        }
      }
      if (input.type !== 'scroll' && !(input.type === 'pointer' && input.phase !== 'up'))
        this.scheduleState(session)
    })
    command.operation = operation
    session.queue = operation
      .catch((error) => this.report(session, error))
      .finally(() => {
        session.queued--
        this.scheduleSharpFrame(session, command.input.type === 'resize' ? 0 : 150)
      })
    await operation
  }
  /** Resolve an agent-facing workspace alias (`workspace:<tabId>`) or bare tab ID to its session key. */
  private resolveStudioSession(id: string) {
    if (this.sessions.has(id)) return id
    const tabId = id.startsWith('workspace:') ? id.slice('workspace:'.length) : id
    for (const key of this.sessions.keys()) {
      const identity = studioSessionIdentity(key, this.owners.get(key))
      if (identity.kind === 'workspace' && identity.tabId === tabId) return key
    }
    return undefined
  }
  resolveStudioTarget(targetId: string) {
    const resource = this.resolveStudioSession(targetId)
    if (!resource) return undefined
    this.requireAgentAccessible(resource)
    return resource
  }
  async openStudioTarget(targetId: string, profileId = 'default', url?: string) {
    let existing = this.resolveStudioSession(targetId)
    if (existing) this.requireAgentAccessible(existing)
    const remembered = existing ? await this.sessions.get(existing) : undefined
    if (
      (!remembered || remembered.closing || remembered.page.isClosed()) &&
      targetId.startsWith('workspace:') &&
      !url
    ) {
      for (const [key, pending] of this.sessions) {
        const identity = studioSessionIdentity(key, this.owners.get(key))
        if (
          identity.kind !== 'workspace' ||
          identity.private ||
          (identity.profileId ?? 'default') !== profileId
        )
          continue
        const sibling = await pending.catch(() => undefined)
        if (sibling && !sibling.closing && !sibling.page.isClosed()) {
          existing = key
          break
        }
      }
    }
    if (existing) {
      this.requireAgentAccessible(existing)
      const session = await this.sessions.get(existing)
      if (!session || session.closing || session.page.isClosed()) {
        throw new HttpError(404, 'Browser tab is no longer open on this computer.')
      }
      return {
        resourceId: existing,
        url: session.page.url(),
        title: await session.page.title().catch(() => ''),
      }
    }
    if (targetId.startsWith('workspace:')) {
      const tabId = targetId.slice('workspace:'.length)
      if (!tabId) throw new HttpError(400, 'Invalid workspace browser tab ID.')
      const resourceId = JSON.stringify(
        profileId === 'default'
          ? [STUDIO_BROWSER_SCOPE, tabId]
          : [STUDIO_BROWSER_SCOPE, tabId, profileId],
      )
      await this.open(resourceId, STUDIO_BROWSER_SCOPE, profileId, url)
      const session = await this.sessions.get(resourceId)
      return {
        resourceId,
        url: session && !session.page.isClosed() ? session.page.url() : (url ?? ''),
        title:
          session && !session.page.isClosed() ? await session.page.title().catch(() => '') : '',
      }
    }
    throw new HttpError(404, 'Browser tab is no longer open on this computer.')
  }
  private requireAgentAccessible(resource: string) {
    if (studioSessionIdentity(resource, this.owners.get(resource)).private)
      throw new HttpError(403, 'Private browser tabs are not available to agents.')
  }
  async agentDownload(taskId: string, id: string, authorize: () => void, resourceId?: string) {
    authorize()
    const resource = resourceId
      ? (this.resolveStudioSession(resourceId) ?? resourceId)
      : `agent-browser:${taskId}`
    this.requireAgentAccessible(resource)
    return this.download(resource, id)
  }

  /** Default task sessions are isolated. Studio Tools may explicitly attach to an existing tab. */
  async agentCommand(
    taskId: string,
    command: AgentBrowserCommand | AgentBrowserUpload,
    authorize: () => void,
    resourceId?: string,
  ) {
    authorize()
    const resource =
      (resourceId ? this.resolveStudioSession(resourceId) : undefined) ??
      resourceId ??
      `agent-browser:${taskId}`
    this.requireAgentAccessible(resource)
    if (resourceId && !this.sessions.has(resource))
      throw new HttpError(
        404,
        'Browser session not found. For a Browser workspace tab, open it in Studio first, then list sessions again.',
      )
    if (command.action === 'close') {
      await this.close(resource)
      return { ok: true as const }
    }
    const profile = `agent-${createHash('sha256').update(taskId).digest('hex')}`
    if (!resourceId) await this.open(resource, taskId, profile, undefined, true)
    const session = await this.sessions.get(resource)
    if (!session) throw new HttpError(404, 'Agent browser session expired. Retry the command.')
    // Answer an already-open JS dialog immediately without waiting behind a blocked page queue.
    if (command.action === 'dialog' && session.dialog) {
      const dialog = session.dialog
      session.dialog = undefined
      const outcome = command.accept ? 'accepted' : 'dismissed'
      const detail = `${dialog.type()}: ${dialog.message().slice(0, 800)} (${outcome})`
      await (command.accept ? dialog.accept(command.text) : dialog.dismiss())
      this.recordAgentEvent(session, { kind: 'dialog', message: detail })
      await this.syncStream(session)
      this.scheduleState(session)
      this.scheduleSharpFrame(session)
      authorize()
      const openChooser = session.uploads.message()
      return {
        ok: true as const,
        url: session.page.url(),
        title: await session.page.title().catch(() => ''),
        ...(session.agentEvents?.length ? { events: session.agentEvents.slice(-5) } : {}),
        eventCursor: session.agentEventCursor ?? 0,
        downloads: session.downloads?.messages() ?? [],
        ...(openChooser
          ? {
              fileChooser: {
                id: openChooser.id,
                multiple: openChooser.multiple,
                accept: openChooser.accept,
              },
            }
          : {}),
      }
    }
    if (session.queued >= 100)
      throw new HttpError(429, 'Agent browser is busy. Wait for the page to respond.')
    session.queued++
    const operation = session.queue.then(async () => {
      authorize()
      session.agentActiveAt = Date.now()
      this.scheduleState(session)
      const page = session.page
      let scriptResult: unknown
      let dialogArmed: { accept: boolean; hasText?: boolean } | undefined
      let match: { matched: boolean; event?: BrowserAgentEvent } | undefined
      const emitAgentPointer = async (
        locator: ReturnType<typeof browserLocator>,
        phase: 'move' | 'click',
        action: string,
      ) => {
        if (!session.listeners.size) return
        try {
          const box = await locator.boundingBox({ timeout: 500 })
          if (!box) return
          const x = Math.max(0, Math.min(1920, Math.round(box.x + box.width / 2)))
          const y = Math.max(0, Math.min(1920, Math.round(box.y + box.height / 2)))
          const sequence = (session.agentPointerSequence ?? 0) + 1
          session.agentPointerSequence = sequence
          this.emit(session, { type: 'agentPointer', phase, x, y, sequence, action })
        } catch {
          // Pointer telemetry is best-effort and must never fail an agent command.
        }
      }
      switch (command.action) {
        case 'evaluate':
          scriptResult = await browserScript(session.cdp, command.script)
          break
        case 'navigate': {
          const url = previewUrl(command.url)
          try {
            const started = Date.now()
            await page.goto(url, { waitUntil: 'domcontentloaded' }).catch((error: unknown) => {
              if (!session.downloads?.isNavigationDownload(error, started)) throw error
            })
            session.failedNavigation = undefined
          } catch (error) {
            session.failedNavigation = url
            throw error
          }
          break
        }
        case 'back':
          await page.goBack({ waitUntil: 'domcontentloaded' })
          break
        case 'forward':
          await page.goForward({ waitUntil: 'domcontentloaded' })
          break
        case 'reload':
          if (session.failedNavigation || page.url().startsWith('chrome-error:'))
            await page.goto(session.failedNavigation ?? session.state.url, {
              waitUntil: 'domcontentloaded',
            })
          else await page.reload({ waitUntil: 'domcontentloaded' })
          session.failedNavigation = undefined
          break
        case 'click': {
          const locator = browserLocator(page, command.selector, command.frame)
          await emitAgentPointer(locator, 'move', 'click')
          await emitAgentPointer(locator, 'click', 'click')
          await locator.click()
          await session.uploads.settled()
          break
        }
        case 'fill': {
          const locator = browserLocator(page, command.selector, command.frame)
          await emitAgentPointer(locator, 'click', 'fill')
          await locator.fill(command.text)
          break
        }
        case 'type': {
          if (command.selector) {
            const locator = browserLocator(page, command.selector, command.frame)
            await emitAgentPointer(locator, 'click', 'fill')
            await locator.evaluate((el) => {
              const alreadyFocused =
                document.activeElement === el || el.contains(document.activeElement)
              if (el instanceof HTMLElement) el.focus({ preventScroll: true })
              if (!alreadyFocused) {
                if (
                  (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
                  typeof el.setSelectionRange === 'function'
                ) {
                  try {
                    const end = el.value.length
                    el.setSelectionRange(end, end)
                  } catch {
                    // Input types like email/number do not support setSelectionRange.
                  }
                } else if (el instanceof HTMLElement && el.isContentEditable) {
                  const range = document.createRange()
                  range.selectNodeContents(el)
                  range.collapse(false)
                  const sel = window.getSelection()
                  sel?.removeAllRanges()
                  sel?.addRange(range)
                }
              }
            })
            await locator.pressSequentially(command.text)
          } else {
            await page.keyboard.type(command.text)
          }
          break
        }
        case 'dialog': {
          session.pendingDialogAction = {
            accept: command.accept,
            ...(command.text !== undefined ? { text: command.text } : {}),
          }
          dialogArmed = {
            accept: command.accept,
            ...(command.text !== undefined ? { hasText: true } : {}),
          }
          break
        }
        case 'viewport': {
          await page.setViewportSize({ width: command.width, height: command.height })
          if (session.listeners.size) await this.syncStream(session, true)
          break
        }
        case 'hover': {
          const locator = browserLocator(page, command.selector, command.frame)
          await emitAgentPointer(locator, 'move', 'hover')
          await locator.hover()
          break
        }
        case 'scroll_into_view': {
          const locator = browserLocator(page, command.selector, command.frame)
          await locator.scrollIntoViewIfNeeded()
          await emitAgentPointer(locator, 'move', 'scroll')
          break
        }
        case 'select': {
          const locator = browserLocator(page, command.selector, command.frame)
          await emitAgentPointer(locator, 'click', 'select')
          const hasValue = await locator.evaluate((element, option) => {
            if (!(element instanceof HTMLSelectElement)) return false
            return Array.from(element.options).some((entry) => entry.value === option)
          }, command.option)
          await locator.selectOption(
            hasValue ? { value: command.option } : { label: command.option },
          )
          break
        }
        case 'drag': {
          const sourceLocator = browserLocator(page, command.selector, command.frame)
          const targetLocator = browserLocator(page, command.target, command.frame)
          await emitAgentPointer(sourceLocator, 'move', 'drag')
          await emitAgentPointer(targetLocator, 'click', 'drop')
          await sourceLocator.dragTo(targetLocator)
          break
        }
        case 'wait': {
          const condition = command.condition
          const until = performance.now() + (command.timeoutMs ?? 10000)
          const target =
            condition.kind === 'selector'
              ? browserLocator(page, condition.selector, command.frame)
              : undefined
          for (;;) {
            authorize()
            if (condition.kind === 'selector')
              match = { matched: (await target!.isVisible()) === (condition.visible ?? true) }
            else if (condition.kind === 'url')
              match = { matched: page.url() === new URL(previewUrl(condition.url)).href }
            else {
              const event = session.agentEvents
                ?.filter(
                  (entry) =>
                    entry.kind === condition.kind && entry.sequence > (condition.after ?? 0),
                )
                .at(-1)
              match = { matched: !!event, ...(event ? { event } : {}) }
            }
            const remaining = until - performance.now()
            if (match.matched || remaining <= 0) break
            await delay(Math.min(100, remaining))
          }
          break
        }
        case 'upload': {
          if (!command.selector) {
            await session.uploads.fulfill(command.loadFiles, authorize, command.chooserId)
            break
          }
          if (command.drop) {
            const locator = browserLocator(page, command.selector, command.frame)
            await locator.scrollIntoViewIfNeeded({ timeout: 10000 })
            const box = await locator.boundingBox({ timeout: 10000 })
            if (!box || box.width <= 0 || box.height <= 0)
              throw new HttpError(400, 'Drop target is not visible.')
            const files = await command.loadFiles()
            if (!files.length) throw new HttpError(400, 'Choose at least one file to drop.')
            authorize()
            const stagedPaths = await session.uploads.stageDropFiles(files)
            const x = Math.round(box.x + box.width / 2)
            const y = Math.round(box.y + box.height / 2)
            await emitAgentPointer(locator, 'move', 'drag')
            await emitAgentPointer(locator, 'click', 'drop')
            const dragData = { items: [], files: stagedPaths, dragOperationsMask: 1 }
            await session.cdp.send('Input.dispatchDragEvent', {
              type: 'dragEnter',
              x,
              y,
              data: dragData,
            })
            await session.cdp.send('Input.dispatchDragEvent', {
              type: 'dragOver',
              x,
              y,
              data: dragData,
            })
            await session.cdp.send('Input.dispatchDragEvent', {
              type: 'drop',
              x,
              y,
              data: dragData,
            })
            break
          }
          const target = await browserLocator(page, command.selector, command.frame).elementHandle({
            timeout: 10000,
          })
          try {
            const fileInput = await target.evaluate((element) =>
              element instanceof HTMLInputElement &&
              element.type === 'file' &&
              !element.matches(':disabled') &&
              !element.webkitdirectory
                ? { multiple: element.multiple }
                : undefined,
            )
            if (!fileInput) throw new HttpError(400, 'Choose an enabled file input')
            const files = await command.loadFiles()
            if (files.length > 1 && !fileInput.multiple)
              throw new HttpError(400, 'This file input accepts only one file')
            if (!(await target.evaluate((element) => element.isConnected)))
              throw new HttpError(409, 'The file input changed. Take a fresh snapshot.')
            authorize()
            await target.setInputFiles(files, { timeout: 10000 })
          } finally {
            await target.dispose()
          }
          break
        }
        case 'key':
          decode(remoteBrowserInputSchema, { type: 'key', key: command.key })
          if (command.selector) await browserLocator(page, command.selector).press(command.key)
          else await page.keyboard.press(command.key)
          await session.uploads.settled()
          break
        case 'scroll':
          if (command.selector)
            await browserLocator(page, command.selector).evaluate(
              (element, deltaY) => element.scrollBy(0, deltaY),
              command.deltaY,
            )
          else await page.evaluate((deltaY) => window.scrollBy(0, deltaY), command.deltaY)
          break
        case 'snapshot':
        case 'elements':
        case 'screenshot':
        case 'logs':
        case 'network':
          break
      }
      if (!session.listeners.size) this.scheduleClose(resource, session)
      authorize()
      const title = await page.title()
      const timezone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
      await session.uploads.settled()
      const openChooser = session.uploads.message()
      const openDialog = session.dialog
      const details = {
        ok: true as const,
        url: page.url(),
        title,
        timezone,
        ...(session.downloadErrors?.length ? { downloadErrors: session.downloadErrors } : {}),
        ...(session.agentEvents?.length ? { events: session.agentEvents.slice(-5) } : {}),
        eventCursor: session.agentEventCursor ?? 0,
        downloads: session.downloads?.messages() ?? [],
        ...(openChooser
          ? {
              fileChooser: {
                id: openChooser.id,
                multiple: openChooser.multiple,
                accept: openChooser.accept,
              },
            }
          : {}),
        ...(openDialog
          ? {
              dialog: {
                kind: openDialog.type(),
                message: openDialog.message().slice(0, 1000),
                defaultValue: openDialog.defaultValue().slice(0, 1000),
              },
            }
          : {}),
      }
      if (command.action === 'dialog') return { ...details, dialogArmed }
      if (command.action === 'evaluate') return { ...details, result: scriptResult }
      if (command.action === 'logs') return { ...details, logs: session.logs.slice(-50) }
      if (command.action === 'network')
        return { ...details, network: session.network?.slice(-25) ?? [] }
      if (command.action === 'elements')
        return {
          ...details,
          ...decode(
            browserObservationSchema,
            await browserScript(session.cdp, `(${readBrowserObservation.toString()})()`),
          ),
        }
      if (command.action === 'screenshot') {
        const image = command.selector
          ? await browserLocator(page, command.selector, command.frame).screenshot({
              type: 'png',
              timeout: 10000,
            })
          : await page.screenshot({
              type: 'png',
              fullPage: command.fullPage ?? false,
              timeout: 10000,
            })
        return {
          ...details,
          image: image.toString('base64'),
        }
      }
      return {
        ...details,
        ...match,
        ...(await browserTree(
          page,
          command.action === 'snapshot' ? command.selector : undefined,
          command.action === 'snapshot' ? command.frame : undefined,
        )),
      }
    })
    session.queue = operation
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        session.queued--
        this.scheduleSharpFrame(session)
      })
    return operation
  }
  async recordedNetworkForHost(host: string, taskId?: string): Promise<BrowserNetworkEntry[]> {
    const targetHost = host.trim().toLowerCase()
    if (!targetHost) return []
    const entries: BrowserNetworkEntry[] = []
    for (const [id, pending] of this.sessions) {
      const owner = this.owners.get(id)
      const identity = studioSessionIdentity(id, owner)
      if (identity.private) continue
      if (taskId !== undefined && owner !== taskId && id !== taskId && identity.alias !== taskId)
        continue
      const session = await pending.catch(() => undefined)
      if (!session?.network?.length) continue
      const matched = session.network.filter((entry) => {
        try {
          return new URL(entry.url).host.toLowerCase() === targetHost
        } catch {
          return false
        }
      })
      entries.push(...matched)
    }
    return entries.slice(-100)
  }
  async studioList() {
    const entries = [...this.sessions]
      .map(([id, pending]) => ({
        id,
        pending,
        identity: studioSessionIdentity(id, this.owners.get(id)),
      }))
      .filter(({ identity }) => !identity.private)
    return Promise.all(
      entries.map(async ({ id, pending, identity }) => {
        const session = await pending
        const owner = this.owners.get(id)
        return {
          id: identity.alias ?? id,
          kind: identity.kind,
          certificateSupported: true,
          ...(owner && owner !== STUDIO_BROWSER_SCOPE ? { taskId: owner } : {}),
          ...(identity.tabId ? { tabId: identity.tabId } : {}),
          ...(identity.profileId ? { profileId: identity.profileId } : {}),
          url: session.page.url(),
          title: await session.page.title(),
          ...(session.agentActiveAt
            ? { agentActiveAt: new Date(session.agentActiveAt).toISOString() }
            : {}),
        }
      }),
    )
  }
  async studioCertificate(id: string, authorize: () => void) {
    const resource = this.resolveStudioSession(id) ?? id
    this.requireAgentAccessible(resource)
    const session = await this.sessions.get(resource)
    authorize()
    if (!session) throw new HttpError(404, 'Browser session not found')
    if (!session.certificateDocumentId)
      throw new HttpError(409, 'This tab has no loaded page certificate.')
    return {
      ok: true as const,
      certificate: await this.certificate(resource, session.certificateDocumentId, authorize),
    }
  }
  async studioLogs(id: string) {
    const resource = this.resolveStudioSession(id) ?? id
    this.requireAgentAccessible(resource)
    const pending = this.sessions.get(resource)
    if (!pending) throw new HttpError(404, 'Browser session not found')
    const session = await pending
    session.agentActiveAt = Date.now()
    this.scheduleState(session)
    return { entries: [...session.logs] }
  }
  async closeTask(taskId: string) {
    await Promise.all(
      [...this.owners].filter(([, owner]) => owner === taskId).map(([id]) => this.close(id)),
    )
  }
  recentSessionEnds() {
    return this.sessionEnds.map((end) => ({ ...end }))
  }
  previousEndReason(tabKey: string) {
    return [...this.sessionEnds].reverse().find((end) => end.tabKey === tabKey)?.reason
  }
  async close(taskId: string, reason: BrowserEndReason = 'requested', whenIdle = false) {
    const pending = this.sessions.get(taskId)
    if (!pending) return true
    const session = await pending
    const busy = () => session.visibleListeners.size > 0 || session.queued > 0
    const inUse =
      whenIdle && (busy() || (await this.activeMedia(taskId).catch(() => true)) || busy())
    if (this.sessions.get(taskId) !== pending) return !this.sessions.has(taskId)
    if (inUse) return false
    await this.closeSession(session, reason)
    return true
  }
  private async closeSession(session: Session, reason: BrowserEndReason) {
    clearTimeout(session.idle)
    clearTimeout(session.captureIdle)
    session.closing = true
    session.closeReason ??= reason
    try {
      await session.page.close()
    } finally {
      try {
        await session.uploads.release()
      } finally {
        try {
          await session.downloads?.release()
        } finally {
          await session.release()
        }
      }
    }
  }
  private profileApplyPending?: Promise<{ applyError?: string }>
  private profileApplyError?: string
  profileApplyStatus(): { applyError?: string } {
    return this.profileApplyError ? { applyError: this.profileApplyError } : {}
  }
  /** A failed live apply does not undo the saved catalog. Serialize applies so the latest wins. */
  applyProfiles() {
    const pending = (this.profileApplyPending ?? Promise.resolve())
      .then(async () => {
        try {
          await this.refreshProfiles()
          this.profileApplyError = undefined
        } catch (cause) {
          this.profileApplyError = errorMessage(cause)
        }
        return this.profileApplyStatus()
      })
      .finally(() => {
        if (this.profileApplyPending === pending) this.profileApplyPending = undefined
      })
    this.profileApplyPending = pending
    return pending
  }
  async refreshProfiles() {
    const profiles = this.browserProfiles()
    const results = await Promise.allSettled(
      [...this.profiles.values()].map(async (entry) => {
        const context = await entry.context
        if (!context.isClosed())
          await context.setExtraHTTPHeaders(
            profiles.find((profile) => profile.id === entry.profileId)?.doNotTrack === true
              ? { DNT: '1' }
              : {},
          )
      }),
    )
    results.push(
      ...(await Promise.allSettled(
        [...this.sessions.values()].map(async (pending) => {
          const session = await pending
          if (session.closing || session.page.isClosed()) return
          const timezone =
            profiles.find((profile) => profile.id === session.profileId)?.timezone ?? ''
          await session.cdp.send('Emulation.setTimezoneOverride', { timezoneId: timezone })
        }),
      )),
    )
    if (this.profileDirectory) {
      // Finish every operation before a queued apply starts, including failed attempts.
      // Let an already-started save finish before removing a disabled profile's snapshot.
      results.push(...(await Promise.allSettled([...this.closingProfiles.values()])))
      const directory = this.profileDirectory
      results.push(
        ...(await Promise.allSettled(
          this.browserProfiles()
            .filter((profile) => profile.keepSessionCookies !== true)
            .flatMap((profile) => [
              clearBrowserSessionCookies(join(directory, profile.id)),
              clearBrowserSessionCookies(join(directory, WORKSPACE_PROFILES, profile.id)),
            ]),
        )),
      )
    }
    const errors = results.flatMap((result) =>
      result.status === 'rejected' ? [errorMessage(result.reason)] : [],
    )
    if (errors.length) throw new Error(errors.join('; '))
  }
  async dispose() {
    this.disposed = true
    await this.profileApplyPending
    clearTimeout(this.browserIdle)
    this.browserIdle = undefined
    await this.installation.dispose()
    const results = await Promise.allSettled(
      [...this.sessions.keys()].map((id) => this.close(id, 'context-lost')),
    )
    for (const result of results)
      if (result.status === 'rejected')
        console.error('Could not close browser context', result.reason)
    await Promise.allSettled([...this.closingProfiles.values()])
    await this.closingBrowser
    // A startup failure is already reported to its caller and must not fail shutdown.
    const browser = await this.browser?.catch(() => undefined)
    if (browser) await browser.close()
    this.sessions.clear()
    this.owners.clear()
    await this.transfers.dispose()
  }
}
