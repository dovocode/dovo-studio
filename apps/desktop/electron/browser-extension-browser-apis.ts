import { statfsSync } from 'node:fs'
import { cpus, freemem, homedir, totalmem } from 'node:os'
import { Schema } from 'effect'
import {
  dialog,
  powerMonitor,
  powerSaveBlocker,
  screen,
  type BaseWindow,
  type BrowserWindow,
  type WebContents,
} from 'electron'
import { isPrivateBrowserProfile } from '@dovo/protocol'
import { createBrowserBookmarks } from './browser-bookmarks.js'
import { clearBrowserHistories, createBrowserHistory } from './browser-history.js'
import { browserDownloads } from './browser-downloads.js'
import { createBrowserIdentity } from './browser-identity.js'
import { websiteSearchUrl } from './browser-language.js'
import { webOriginCovered } from './browser-extension-permissions.js'
import {
  attachExtensionExtendedAPIs,
  type ExtensionExtendedHostHooks,
} from './browser-extension-extended-apis.js'

type Event = { extension: Pick<Electron.Extension, 'id' | 'name'> }
type Handler = (event: Event, ...args: unknown[]) => unknown
type Register = (name: string, callback: Handler, options?: { extensionContext: boolean }) => void
type IdleState = 'active' | 'idle' | 'locked'
type ClosedSession = {
  lastModified: number
  tab: {
    sessionId: string
    url: string
    title: string
    windowId?: number
  }
}
type AlarmRecord = {
  name: string
  scheduledTime: number
  periodInMinutes?: number
  timer: ReturnType<typeof setTimeout>
}
type ZoomSettings = {
  mode: 'automatic' | 'manual' | 'disabled'
  scope: 'per-origin' | 'per-tab'
  defaultZoomFactor: number
}
type ReadingListEntry = {
  url: string
  title: string
  hasBeenRead: boolean
  creationTime: number
  lastUpdateTime: number
}
const SESSION_STORAGE_QUOTA_BYTES = 10_485_760
const WINDOW_ID_NONE = -1
const WINDOW_ID_CURRENT = -2
const MAX_SESSION_RESULTS = 25
const MIN_IDLE_INTERVAL_SECONDS = 15
const DEFAULT_IDLE_INTERVAL_SECONDS = 60
const IDLE_POLL_MS = 5_000
const internals = Schema.Struct({
  ctx: Schema.Struct({
    router: Schema.Struct({
      apiHandler: Schema.declare((v: unknown): v is () => Register => typeof v === 'function'),
      sendEvent: Schema.declare(
        (v: unknown): v is (id: string, name: string, ...args: unknown[]) => void =>
          typeof v === 'function',
      ),
    }),
    store: Schema.Struct({
      getActiveTabOfCurrentWindow: Schema.declare(
        (v: unknown): v is () => WebContents | undefined => typeof v === 'function',
      ),
      getWindowById: Schema.declare(
        (v: unknown): v is (windowId: number) => BaseWindow | undefined => typeof v === 'function',
      ),
      getActiveTabFromWindow: Schema.declare(
        (v: unknown): v is (window: BaseWindow) => WebContents | undefined =>
          typeof v === 'function',
      ),
      getTabById: Schema.declare(
        (v: unknown): v is (tabId: number) => WebContents | undefined => typeof v === 'function',
      ),
      createTab: Schema.declare(
        (v: unknown): v is (details: { url?: string; active?: boolean }) => Promise<WebContents> =>
          typeof v === 'function',
      ),
      tabs: Schema.optional(
        Schema.declare((v: unknown): v is Set<WebContents> => v instanceof Set),
      ),
      tabToWindow: Schema.optional(
        Schema.declare((v: unknown): v is WeakMap<WebContents, BaseWindow> => v instanceof WeakMap),
      ),
      tabDetailsCache: Schema.optional(
        Schema.declare((v: unknown): v is Map<number, Record<string, unknown>> => v instanceof Map),
      ),
      setActiveTab: Schema.optional(
        Schema.declare((v: unknown): v is (tab: WebContents) => void => typeof v === 'function'),
      ),
      impl: Schema.optional(
        Schema.Struct({
          selectTab: Schema.optional(
            Schema.declare(
              (v: unknown): v is (tab: WebContents, window: BaseWindow) => void =>
                typeof v === 'function',
            ),
          ),
        }),
      ),
    }),
  }),
  api: Schema.Struct({
    permissions: Schema.Struct({
      getAll: Schema.declare(
        (
          v: unknown,
        ): v is (event: Event) => { permissions?: string[]; origins?: string[] } | undefined =>
          typeof v === 'function',
      ),
    }),
    tabs: Schema.Struct({
      getTabDetails: Schema.declare(
        (v: unknown): v is (tab: WebContents) => Record<string, unknown> => typeof v === 'function',
      ),
    }),
    windows: Schema.optional(
      Schema.Struct({
        getWindowDetails: Schema.declare(
          (v: unknown): v is (window: BaseWindow) => Record<string, unknown> =>
            typeof v === 'function',
        ),
      }),
    ),
    contextMenus: Schema.optional(
      Schema.Struct({
        menus: Schema.declare(
          (v: unknown): v is Map<string, Map<string | number, Record<string, unknown>>> =>
            v instanceof Map,
        ),
      }),
    ),
    cookies: Schema.optional(
      Schema.Struct({
        onChanged: Schema.optional(
          Schema.declare(
            (v: unknown): v is (...args: unknown[]) => void => typeof v === 'function',
          ),
        ),
      }),
    ),
  }),
})
const finite = Schema.Number.pipe(Schema.check(Schema.isFinite()))
const nonnegative = finite.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)))
const integer = nonnegative.pipe(Schema.check(Schema.isInt()))
const urlRequest = Schema.Struct({ url: Schema.String })
const historyQuery = Schema.Struct({
  text: Schema.String,
  startTime: Schema.optional(finite),
  endTime: Schema.optional(finite),
  maxResults: Schema.optional(integer),
})
const range = Schema.Struct({ startTime: finite, endTime: finite })
const downloadOptions = Schema.Struct({
  url: Schema.String,
  filename: Schema.optional(Schema.String),
  saveAs: Schema.optional(Schema.Boolean),
  conflictAction: Schema.optional(Schema.Literals(['uniquify', 'overwrite', 'prompt'])),
  headers: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  ),
})
const downloadQuery = Schema.Struct({
  id: Schema.optional(integer),
  url: Schema.optional(Schema.String),
  filename: Schema.optional(Schema.String),
  state: Schema.optional(Schema.Literals(['in_progress', 'complete', 'interrupted'])),
  paused: Schema.optional(Schema.Boolean),
  danger: Schema.optional(Schema.String),
  exists: Schema.optional(Schema.Boolean),
  mime: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  totalBytes: Schema.optional(finite),
  bytesReceived: Schema.optional(nonnegative),
  query: Schema.optional(Schema.Array(Schema.String)),
  limit: Schema.optional(integer),
  orderBy: Schema.optional(Schema.Array(Schema.String)),
  startedAfter: Schema.optional(Schema.String),
  startedBefore: Schema.optional(Schema.String),
  endedAfter: Schema.optional(Schema.String),
  endedBefore: Schema.optional(Schema.String),
  totalBytesGreater: Schema.optional(finite),
  totalBytesLess: Schema.optional(finite),
  urlRegex: Schema.optional(Schema.String),
  filenameRegex: Schema.optional(Schema.String),
})
const authOptions = Schema.Struct({
  url: Schema.String,
  interactive: Schema.optional(Schema.Boolean),
  abortOnLoadForNonInteractive: Schema.optional(Schema.Boolean),
  timeoutMsForNonInteractive: Schema.optional(
    nonnegative.pipe(Schema.check(Schema.isLessThanOrEqualTo(60_000))),
  ),
})
const captureOptions = Schema.Struct({
  format: Schema.optional(Schema.Literals(['jpeg', 'png'])),
  quality: Schema.optional(integer.pipe(Schema.check(Schema.isLessThanOrEqualTo(100)))),
})
const idleInterval = integer.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(MIN_IDLE_INTERVAL_SECONDS)),
)
const sessionFilter = Schema.Struct({
  maxResults: Schema.optional(
    integer.pipe(Schema.check(Schema.isLessThanOrEqualTo(MAX_SESSION_RESULTS))),
  ),
})
const browsingDataRemovalOptions = Schema.Struct({
  since: Schema.optional(nonnegative),
  origins: Schema.optional(Schema.Array(Schema.String)),
})
const browsingDataTypes = Schema.Struct({
  cache: Schema.optional(Schema.Boolean),
  cookies: Schema.optional(Schema.Boolean),
  downloads: Schema.optional(Schema.Boolean),
  history: Schema.optional(Schema.Boolean),
  localStorage: Schema.optional(Schema.Boolean),
  serviceWorkers: Schema.optional(Schema.Boolean),
  indexedDB: Schema.optional(Schema.Boolean),
  cacheStorage: Schema.optional(Schema.Boolean),
})
const alarmCreateInfo = Schema.Struct({
  when: Schema.optional(nonnegative),
  delayInMinutes: Schema.optional(nonnegative),
  periodInMinutes: Schema.optional(finite.pipe(Schema.check(Schema.isGreaterThan(0)))),
})
const contextMenuUpdate = Schema.Struct({
  type: Schema.optional(Schema.Literals(['normal', 'checkbox', 'radio', 'separator'])),
  title: Schema.optional(Schema.String),
  checked: Schema.optional(Schema.Boolean),
  contexts: Schema.optional(Schema.Array(Schema.String)),
  visible: Schema.optional(Schema.Boolean),
  enabled: Schema.optional(Schema.Boolean),
  parentId: Schema.optional(Schema.Union([Schema.String, integer])),
  documentUrlPatterns: Schema.optional(Schema.Array(Schema.String)),
  targetUrlPatterns: Schema.optional(Schema.Array(Schema.String)),
})
const searchQueryOptions = Schema.Struct({
  text: Schema.String,
  disposition: Schema.optional(Schema.Literals(['CURRENT_TAB', 'NEW_TAB', 'NEW_WINDOW'])),
  tabId: Schema.optional(integer),
})
const zoomSettingsInput = Schema.Struct({
  mode: Schema.optional(Schema.Literals(['automatic', 'manual', 'disabled'])),
  scope: Schema.optional(Schema.Literals(['per-origin', 'per-tab'])),
  defaultZoomFactor: Schema.optional(
    finite.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(0.25)),
      Schema.check(Schema.isLessThanOrEqualTo(5)),
    ),
  ),
})
const powerLevel = Schema.Literals(['system', 'display'])
const readingListAdd = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  hasBeenRead: Schema.Boolean,
})
const readingListUpdate = Schema.Struct({
  url: Schema.String,
  title: Schema.optional(Schema.String),
  hasBeenRead: Schema.optional(Schema.Boolean),
})
const readingListQuery = Schema.Struct({
  url: Schema.optional(Schema.String),
  hasBeenRead: Schema.optional(Schema.Boolean),
})
const sessionAccessLevel = Schema.Struct({
  accessLevel: Schema.Literals(['TRUSTED_CONTEXTS', 'TRUSTED_AND_UNTRUSTED_CONTEXTS']),
})
const bookmarkCreateInput = Schema.Struct({
  parentId: Schema.optional(Schema.String),
  index: Schema.optional(integer),
  title: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
})
const bookmarkUpdateInput = Schema.Struct({
  title: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
})
const bookmarkMoveInput = Schema.Struct({
  parentId: Schema.optional(Schema.String),
  index: Schema.optional(integer),
})
const bookmarkSearchObject = Schema.Struct({
  query: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
})
const fontDetails = Schema.Struct({
  genericFamily: Schema.Literals([
    'standard',
    'sansserif',
    'serif',
    'fixed',
    'cursive',
    'fantasy',
    'math',
  ]),
  script: Schema.optional(Schema.String),
})
const fontSetDetails = Schema.Struct({
  genericFamily: Schema.Literals([
    'standard',
    'sansserif',
    'serif',
    'fixed',
    'cursive',
    'fantasy',
    'math',
  ]),
  script: Schema.optional(Schema.String),
  fontId: Schema.String,
})
const fontSizeDetails = Schema.Struct({
  pixelSize: integer.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(6)),
    Schema.check(Schema.isLessThanOrEqualTo(72)),
  ),
})
const highlightInfo = Schema.Struct({
  windowId: Schema.optional(Schema.Number),
  tabs: Schema.Union([integer, Schema.Array(integer)]),
})
type Rgba = [number, number, number, number]
const parseBadgeColor = (raw: unknown): Rgba => {
  if (Array.isArray(raw) && raw.length === 4) {
    const nums = raw.map((v) =>
      typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255 ? v : -1,
    )
    if (nums.every((v) => v >= 0)) return nums as Rgba
    throw new Error('Badge color array must contain 4 integers between 0 and 255.')
  }
  if (typeof raw === 'string') {
    const hex = raw.trim().replace(/^#/, '')
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      return [
        parseInt(hex[0]! + hex[0]!, 16),
        parseInt(hex[1]! + hex[1]!, 16),
        parseInt(hex[2]! + hex[2]!, 16),
        255,
      ]
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        255,
      ]
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        parseInt(hex.slice(6, 8), 16),
      ]
    }
  }
  throw new Error('Invalid badge text color.')
}

const parseWebUrl = (raw: string): URL | undefined => {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed
  } catch {
    // Non-web or malformed URL
  }
  return undefined
}

const normalizeIdleState = (state: string): IdleState =>
  state === 'idle' || state === 'locked' ? state : 'active'

const liveHistories = new Map<string, ReturnType<typeof createBrowserHistory>>()
export const clearLocalBrowserHistory = (since?: number) =>
  clearBrowserHistories(liveHistories, since)

/** Runtime-checked adapter for electron-chrome-extensions 4.10.0. */
export function attachExtensionBrowserAPIs(
  library: unknown,
  options: {
    session: Electron.Session
    profileId: string
    window: () => BrowserWindow | undefined
    host?: ExtensionExtendedHostHooks
  },
) {
  if (isPrivateBrowserProfile(options.profileId))
    throw new Error('Private profiles do not run browser extensions.')
  if (!Schema.is(internals)(library))
    throw new Error('Extension browser APIs are unavailable in this build.')
  const { router, store } = library.ctx
  const allowed = (event: Event, permission: string) =>
    library.api.permissions.getAll(event)?.permissions?.includes(permission) === true
  const isSameSessionTab = (tab: WebContents) => {
    const tabSession = (tab as { session?: Electron.Session }).session
    return tabSession === undefined || tabSession === options.session
  }
  const canCaptureOrigin = (event: Event, origin: string) => {
    const granted = library.api.permissions.getAll(event)
    if (!granted) return false
    if (granted.permissions?.includes('activeTab')) return true
    return granted.origins?.some((scope) => webOriginCovered(scope, origin)) === true
  }
  const resolveTab = (tabId?: unknown) => {
    if (tabId === undefined || tabId === null) {
      const active = store.getActiveTabOfCurrentWindow()
      if (!active || active.isDestroyed() || !isSameSessionTab(active))
        throw new Error('No active browser tab is available.')
      return active
    }
    const id = parse(integer)(tabId)
    const tab = store.getTabById(id)
    if (!tab || tab.isDestroyed() || !isSameSessionTab(tab))
      throw new Error(`No tab with id: ${id}.`)
    return tab
  }
  const idleIntervals = new Map<string, number>()
  const lastIdleStates = new Map<string, IdleState>()
  const closedSessions: ClosedSession[] = []
  let sessionCounter = 0
  const alarms = new Map<string, Map<string, AlarmRecord>>()
  const actionEnabled = new Map<string, { default: boolean; tabs: Map<number, boolean> }>()
  const tabZoomSettings = new WeakMap<WebContents, ZoomSettings>()
  const powerBlockers = new Map<string, number>()
  const readingList = new Map<string, ReadingListEntry>()
  const sessionStorage = new Map<string, Map<string, unknown>>()
  const badgeTextColors = new Map<string, { default: Rgba; tabs: Map<number, Rgba> }>()
  const fontOverrides = new Map<string, string>()
  let defaultFontSize = 16
  let minimumFontSize = 0
  const releasePowerBlocker = (extensionId: string) => {
    const blockerId = powerBlockers.get(extensionId)
    if (blockerId === undefined) return
    powerBlockers.delete(extensionId)
    if (typeof powerSaveBlocker?.isStarted === 'function' && powerSaveBlocker.isStarted(blockerId))
      powerSaveBlocker.stop(blockerId)
  }
  const measureBytes = (entries: Iterable<[string, unknown]>) => {
    let total = 0
    for (const [key, value] of entries)
      total +=
        Buffer.byteLength(key, 'utf8') + Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')
    return total
  }
  const extensionInfo = (ext: Electron.Extension) => {
    const manifest = (ext as { manifest?: Record<string, unknown> }).manifest ?? {}
    const granted = library.api.permissions.getAll({ extension: ext })
    return {
      id: ext.id,
      name: ext.name,
      shortName: typeof manifest.short_name === 'string' ? manifest.short_name : ext.name,
      description: typeof manifest.description === 'string' ? manifest.description : '',
      version: ext.version ?? (typeof manifest.version === 'string' ? manifest.version : '0.0.0'),
      enabled: true,
      mayDisable: true,
      type: 'extension' as const,
      installType: 'normal' as const,
      permissions: [...(granted?.permissions ?? [])],
      hostPermissions: [...(granted?.origins ?? [])],
    }
  }
  const clearExtensionAlarms = (extensionId: string) => {
    const map = alarms.get(extensionId)
    if (!map) return
    for (const record of map.values()) clearTimeout(record.timer)
    map.clear()
    alarms.delete(extensionId)
  }
  const serializeAlarm = (record: AlarmRecord) =>
    record.periodInMinutes !== undefined
      ? {
          name: record.name,
          scheduledTime: record.scheduledTime,
          periodInMinutes: record.periodInMinutes,
        }
      : { name: record.name, scheduledTime: record.scheduledTime }
  const readSystemIdleState = (seconds: number): IdleState =>
    typeof powerMonitor?.getSystemIdleState === 'function'
      ? normalizeIdleState(powerMonitor.getSystemIdleState(seconds))
      : 'active'
  const syncIdleStates = (forced?: IdleState) => {
    for (const extension of options.session.extensions.getAllExtensions()) {
      if (!allowed({ extension }, 'idle')) {
        lastIdleStates.delete(extension.id)
        continue
      }
      const interval = idleIntervals.get(extension.id) ?? DEFAULT_IDLE_INTERVAL_SECONDS
      const next = forced ?? readSystemIdleState(interval)
      const prev = lastIdleStates.get(extension.id)
      lastIdleStates.set(extension.id, next)
      if ((prev ?? 'active') !== next) router.sendEvent(extension.id, 'idle.onStateChanged', next)
    }
  }
  const onScreenLock = () => syncIdleStates('locked')
  const onScreenUnlock = () => syncIdleStates('active')
  if (typeof powerMonitor?.on === 'function') {
    powerMonitor.on('lock-screen', onScreenLock)
    powerMonitor.on('unlock-screen', onScreenUnlock)
  }
  const idleTimer = setInterval(() => syncIdleStates(), IDLE_POLL_MS)
  idleTimer.unref?.()
  const emit = (name: string, ...values: unknown[]) => {
    const permission = name.split('.')[0]!
    for (const extension of options.session.extensions.getAllExtensions())
      if (allowed({ extension }, permission)) router.sendEvent(extension.id, name, ...values)
  }
  const history = createBrowserHistory(options.profileId, emit)
  const bookmarks = createBrowserBookmarks(options.profileId, emit)
  const downloads = browserDownloads(options.session, options.profileId)
  const unsubscribeDownloads = downloads.subscribe(emit)
  const identity = createBrowserIdentity(options.session)
  const handle = (name: string, callback: Handler, permission = name.split('.')[0]!) => {
    router.apiHandler()(
      name,
      (event, ...args) => {
        if (!allowed(event, permission))
          throw new Error(`${name} requires the ${permission} permission.`)
        return callback(event, ...args)
      },
      { extensionContext: true },
    )
  }
  const parse = Schema.decodeUnknownSync
  handle('history.search', (_event, raw) => history.search(parse(historyQuery)(raw)))
  handle('history.getVisits', (_event, raw) => history.visits(parse(urlRequest)(raw).url))
  handle('history.addUrl', (_event, raw) => history.add(parse(urlRequest)(raw).url, '', 'link'))
  handle('history.deleteUrl', (_event, raw) => history.remove(parse(urlRequest)(raw).url))
  handle('history.deleteRange', (_event, raw) => {
    const r = parse(range)(raw)
    if (r.endTime < r.startTime) throw new Error('Invalid history range.')
    history.removeRange(r.startTime, r.endTime)
  })
  handle('history.deleteAll', () => history.clear())
  handle('downloads.download', (event, raw) => {
    const request = parse(downloadOptions)(raw, { onExcessProperty: 'error' })
    for (const header of request.headers ?? [])
      if (
        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header.name) ||
        /[\r\n]/.test(header.value) ||
        /^(host|content-length|cookie|origin|referer|proxy-.*|sec-.*)$/i.test(header.name)
      )
        throw new Error('Invalid download header.')
    return downloads.download(request, event.extension)
  })
  handle('downloads.search', (_event, raw) => downloads.search(parse(downloadQuery)(raw)))
  handle('downloads.erase', (_event, raw) => downloads.erase(parse(downloadQuery)(raw)))
  for (const method of ['pause', 'resume', 'cancel', 'removeFile', 'show'] as const)
    handle(`downloads.${method}`, (_event, id) => downloads[method](parse(integer)(id)))
  handle('downloads.getFileIcon', (_event, id, raw) => {
    const details = parse(Schema.Struct({ size: Schema.optional(Schema.Literals([16, 32])) }))(
      raw ?? {},
    )
    return downloads.icon(parse(integer)(id), details.size === 32 ? 'normal' : 'small')
  })
  handle('downloads.showDefaultFolder', () => downloads.showFolder())
  handle(
    'downloads.open',
    async (event, id) => {
      const value = parse(integer)(id)
      const item = downloads.search({ id: value })[0]
      if (!item || item.state !== 'complete' || !item.exists)
        throw new Error('Downloaded file is not available.')
      const settings: Electron.MessageBoxOptions = {
        type: 'question',
        title: 'Open downloaded file',
        message: `Open ${item.filename}?`,
        detail: 'This may launch another application.',
        buttons: ['Open', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      }
      const parent = options.window()
      const answer = await (parent
        ? dialog.showMessageBox(parent, settings)
        : dialog.showMessageBox(settings))
      if (answer.response !== 0) throw new Error('Opening the download was cancelled.')
      if (!allowed(event, 'downloads.open'))
        throw new Error('Download opening permission was removed.')
      return downloads.open(value)
    },
    'downloads.open',
  )
  handle('identity.launchWebAuthFlow', async (event, raw) => {
    const result = await identity.launch(event.extension.id, parse(authOptions)(raw))
    if (!allowed(event, 'identity')) throw new Error('Identity permission was removed.')
    return result
  })
  router.apiHandler()(
    'tabs.captureVisibleTab',
    async (event, ...args) => {
      let windowId: number | undefined
      let rawOptions: unknown
      if (args.length > 0) {
        const [first, second] = args
        if (typeof first === 'number') {
          if (!Number.isInteger(first)) throw new Error('Invalid window ID.')
          windowId = first
          rawOptions = second
        } else if (first === null || first === undefined) {
          rawOptions = second
        } else {
          rawOptions = first
        }
      }
      const details = parse(captureOptions)(rawOptions ?? {})
      if (windowId === WINDOW_ID_NONE)
        throw new Error('No active browser tab is available to capture.')
      const tab =
        windowId === undefined || windowId === WINDOW_ID_CURRENT
          ? store.getActiveTabOfCurrentWindow()
          : (() => {
              const win = store.getWindowById(windowId)
              return win ? store.getActiveTabFromWindow(win) : undefined
            })()
      if (!tab || tab.isDestroyed())
        throw new Error('No active browser tab is available to capture.')
      const parsed = parseWebUrl(tab.getURL())
      if (!parsed) throw new Error('Only web pages can be captured.')
      const origin = `${parsed.origin}/`
      if (!canCaptureOrigin(event, origin))
        throw new Error(
          'tabs.captureVisibleTab requires the activeTab permission or host access to this page.',
        )
      const image = await tab.capturePage(undefined, { stayHidden: true })
      if (image.isEmpty()) throw new Error('The active tab has no image to capture yet.')
      if (!canCaptureOrigin(event, origin)) throw new Error('Tab capture permission was removed.')
      if (details.format === 'png') return image.toDataURL()
      const quality = details.quality ?? 92
      return `data:image/jpeg;base64,${image.toJPEG(quality).toString('base64')}`
    },
    { extensionContext: true },
  )
  router.apiHandler()('tabs.getZoom', (_event, tabId) => resolveTab(tabId).getZoomFactor(), {
    extensionContext: true,
  })
  router.apiHandler()(
    'tabs.setZoom',
    (_event, ...args) => {
      let tabId: unknown
      let rawFactor: unknown
      if (args.length >= 2) {
        ;[tabId, rawFactor] = args
      } else {
        rawFactor = args[0]
      }
      const factor = parse(finite)(rawFactor)
      if (factor !== 0 && (factor < 0.25 || factor > 5))
        throw new Error('Zoom factor must be 0 (reset) or between 0.25 and 5.')
      const tab = resolveTab(tabId)
      const oldZoomFactor = tab.getZoomFactor()
      const newZoomFactor = factor === 0 ? 1 : factor
      tab.setZoomFactor(newZoomFactor)
      if (oldZoomFactor !== newZoomFactor) {
        const zoomSettings = tabZoomSettings.get(tab) ?? {
          mode: 'automatic' as const,
          scope: 'per-origin' as const,
          defaultZoomFactor: 1,
        }
        for (const extension of options.session.extensions.getAllExtensions()) {
          router.sendEvent(extension.id, 'tabs.onZoomChange', {
            tabId: tab.id,
            oldZoomFactor,
            newZoomFactor,
            zoomSettings,
          })
        }
      }
    },
    { extensionContext: true },
  )
  handle(
    'tabs.duplicate',
    async (_event, tabId) => {
      const source = resolveTab(parse(integer)(tabId))
      const parsed = parseWebUrl(source.getURL())
      if (!parsed) throw new Error('Only web tabs can be duplicated.')
      const created = await store.createTab({ url: parsed.href, active: true })
      return library.api.tabs.getTabDetails(created)
    },
    'tabs',
  )
  router.apiHandler()(
    'tabs.detectLanguage',
    async (_event, tabId) => {
      const tab = resolveTab(tabId)
      if (!parseWebUrl(tab.getURL())) return 'und'
      try {
        const lang = await tab.executeJavaScript(
          '(() => (document.documentElement?.lang || "").trim())()',
        )
        if (typeof lang === 'string' && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(lang))
          return lang.split('-')[0]!.toLowerCase()
      } catch {
        // Fallback when page script execution is unavailable.
      }
      return 'und'
    },
    { extensionContext: true },
  )
  handle('idle.queryState', (_event, rawSeconds) => {
    return readSystemIdleState(parse(idleInterval)(rawSeconds))
  })
  handle('idle.setDetectionInterval', (event, rawSeconds) => {
    const seconds = parse(idleInterval)(rawSeconds)
    idleIntervals.set(event.extension.id, seconds)
    lastIdleStates.set(event.extension.id, readSystemIdleState(seconds))
  })
  handle('topSites.get', () => {
    const items = history.search({ text: '', startTime: 0, maxResults: 1000 })
    return [...items]
      .sort(
        (a, b) =>
          (b.visitCount ?? 0) - (a.visitCount ?? 0) ||
          (b.lastVisitTime ?? 0) - (a.lastVisitTime ?? 0),
      )
      .slice(0, 20)
      .map((item) => ({ url: item.url, title: item.title ?? '' }))
  })
  const runBrowsingDataRemoval = async (event: Event, rawOptions: unknown, rawTypes: unknown) => {
    const removal = parse(browsingDataRemovalOptions)(rawOptions ?? {})
    const dataToRemove = parse(browsingDataTypes)(rawTypes ?? {})
    const validatedOrigins = (removal.origins ?? []).map((origin) => {
      const parsed = parseWebUrl(origin)
      if (!parsed) throw new Error('Only http and https origins can be cleared.')
      return parsed.origin
    })
    if (!allowed(event, 'browsingData')) throw new Error('browsingData permission was removed.')
    const storages: Array<
      'cookies' | 'localstorage' | 'serviceworkers' | 'indexdb' | 'cachestorage'
    > = []
    if (dataToRemove.cookies) storages.push('cookies')
    if (dataToRemove.localStorage) storages.push('localstorage')
    if (dataToRemove.serviceWorkers) storages.push('serviceworkers')
    if (dataToRemove.indexedDB) storages.push('indexdb')
    if (dataToRemove.cacheStorage) storages.push('cachestorage')
    if (removal.origins && (dataToRemove.cache || dataToRemove.history || dataToRemove.downloads))
      throw new Error('Origin filtering is unavailable for cache, history and downloads.')
    if (removal.since && (storages.length || dataToRemove.cache))
      throw new Error('Time filtering is unavailable for cache, cookies and site storage.')
    if (removal.origins && !validatedOrigins.length) return
    if (dataToRemove.cache) await options.session.clearCache()
    if (storages.length > 0 && typeof options.session.clearStorageData === 'function') {
      if (validatedOrigins.length > 0) {
        for (const origin of validatedOrigins)
          await options.session.clearStorageData({ origin, storages })
      } else {
        await options.session.clearStorageData({ storages })
      }
    }
    if (dataToRemove.downloads) {
      downloads.erase(
        removal.since && removal.since > 0
          ? { startedAfter: new Date(removal.since).toISOString() }
          : {},
      )
    }
    if (dataToRemove.history) {
      if (removal.since && removal.since > 0) history.removeRange(removal.since, Date.now())
      else history.clear()
    }
  }
  handle('browsingData.settings', () => ({
    options: { since: 0 },
    dataToRemove: {
      cache: false,
      cookies: false,
      downloads: false,
      history: false,
      localStorage: false,
      serviceWorkers: false,
      indexedDB: false,
      cacheStorage: false,
    },
    dataRemovalPermitted: {
      cache: true,
      cookies: true,
      downloads: true,
      history: true,
      localStorage: true,
      serviceWorkers: true,
      indexedDB: true,
      cacheStorage: true,
    },
  }))
  handle('browsingData.remove', (event, rawOptions, rawTypes) =>
    runBrowsingDataRemoval(event, rawOptions, rawTypes),
  )
  handle('browsingData.removeCache', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { cache: true }),
  )
  handle('browsingData.removeCookies', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { cookies: true }),
  )
  handle('browsingData.removeDownloads', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { downloads: true }),
  )
  handle('browsingData.removeHistory', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { history: true }),
  )
  handle('browsingData.removeIndexedDB', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { indexedDB: true }),
  )
  handle('browsingData.removeLocalStorage', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { localStorage: true }),
  )
  handle('browsingData.removeServiceWorkers', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { serviceWorkers: true }),
  )
  handle('browsingData.removeCacheStorage', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { cacheStorage: true }),
  )
  handle('sessions.getRecentlyClosed', (_event, rawFilter) => {
    const filter = parse(sessionFilter)(rawFilter ?? {})
    const max = filter.maxResults ?? MAX_SESSION_RESULTS
    return closedSessions.slice(0, max)
  })
  handle('sessions.restore', async (_event, rawSessionId) => {
    let index = 0
    if (rawSessionId !== undefined && rawSessionId !== null) {
      const id = parse(Schema.String)(rawSessionId)
      index = closedSessions.findIndex((entry) => entry.tab.sessionId === id)
    }
    if (index < 0 || index >= closedSessions.length)
      throw new Error('No matching recently closed session is available.')
    const [entry] = closedSessions.splice(index, 1)
    const created = await store.createTab({ url: entry!.tab.url, active: true })
    emit('sessions.onChanged', undefined)
    return {
      lastModified: Math.floor(Date.now() / 1000),
      tab: library.api.tabs.getTabDetails(created),
    }
  })
  handle('alarms.create', (event, ...args) => {
    let name = ''
    let rawInfo: unknown
    if (typeof args[0] === 'string') {
      name = args[0]
      rawInfo = args[1]
    } else {
      rawInfo = args[0]
    }
    const info = parse(alarmCreateInfo)(rawInfo ?? {})
    if (
      info.when === undefined &&
      info.delayInMinutes === undefined &&
      info.periodInMinutes === undefined
    )
      throw new Error('Alarm requires when, delayInMinutes, or periodInMinutes.')
    const now = Date.now()
    const scheduledTime =
      info.when !== undefined
        ? info.when
        : now + Math.round((info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60_000)
    const delayMs = Math.max(0, Math.min(scheduledTime - now, 2_147_483_647))
    let extAlarms = alarms.get(event.extension.id)
    if (!extAlarms) {
      extAlarms = new Map()
      alarms.set(event.extension.id, extAlarms)
    }
    const existing = extAlarms.get(name)
    if (existing) clearTimeout(existing.timer)
    const scheduleFire = (nextTime: number, waitMs: number) => {
      const timer = setTimeout(() => {
        const current = extAlarms?.get(name)
        if (!current) return
        if (!allowed(event, 'alarms')) {
          clearExtensionAlarms(event.extension.id)
          return
        }
        const payload = serializeAlarm(current)
        if (current.periodInMinutes !== undefined) {
          const periodMs = Math.max(
            1_000,
            Math.min(Math.round(current.periodInMinutes * 60_000), 2_147_483_647),
          )
          const next = Date.now() + periodMs
          current.scheduledTime = next
          current.timer = scheduleFire(next, periodMs)
        } else {
          extAlarms?.delete(name)
        }
        router.sendEvent(event.extension.id, 'alarms.onAlarm', payload)
      }, waitMs)
      timer.unref?.()
      return timer
    }
    const record: AlarmRecord = {
      name,
      scheduledTime,
      ...(info.periodInMinutes !== undefined ? { periodInMinutes: info.periodInMinutes } : {}),
      timer: scheduleFire(scheduledTime, delayMs),
    }
    extAlarms.set(name, record)
  })
  handle('alarms.get', (event, rawName) => {
    const name = rawName === undefined || rawName === null ? '' : parse(Schema.String)(rawName)
    const record = alarms.get(event.extension.id)?.get(name)
    return record ? serializeAlarm(record) : undefined
  })
  handle('alarms.getAll', (event) => {
    const extAlarms = alarms.get(event.extension.id)
    return extAlarms ? [...extAlarms.values()].map(serializeAlarm) : []
  })
  handle('alarms.clear', (event, rawName) => {
    const name = rawName === undefined || rawName === null ? '' : parse(Schema.String)(rawName)
    const extAlarms = alarms.get(event.extension.id)
    const existing = extAlarms?.get(name)
    if (!existing) return false
    clearTimeout(existing.timer)
    extAlarms!.delete(name)
    return true
  })
  handle('alarms.clearAll', (event) => {
    const extAlarms = alarms.get(event.extension.id)
    if (!extAlarms || extAlarms.size === 0) return false
    clearExtensionAlarms(event.extension.id)
    return true
  })
  handle(
    'contextMenus.update',
    (event, rawId, rawProps) => {
      if (typeof rawId !== 'string' && !(typeof rawId === 'number' && Number.isInteger(rawId)))
        throw new Error('Invalid context menu item ID.')
      const props = parse(contextMenuUpdate)(rawProps ?? {})
      const items = library.api.contextMenus?.menus.get(event.extension.id)
      const existing = items?.get(rawId) ?? items?.get(String(rawId))
      if (!existing) throw new Error(`Cannot find menu item with id ${String(rawId)}.`)
      Object.assign(existing, props)
    },
    'contextMenus',
  )
  const isActionEnabled = (extensionId: string, tabId?: number) => {
    const state = actionEnabled.get(extensionId)
    return (tabId === undefined ? undefined : state?.tabs.get(tabId)) ?? state?.default ?? true
  }
  const setActionEnabled = (extensionId: string, tabId: unknown, enabled: boolean) => {
    let state = actionEnabled.get(extensionId)
    if (!state) {
      state = { default: true, tabs: new Map() }
      actionEnabled.set(extensionId, state)
    }
    if (tabId === undefined || tabId === null) {
      state.default = enabled
    } else {
      state.tabs.set(parse(integer)(tabId), enabled)
    }
  }
  router.apiHandler()(
    'browserAction.enable',
    (event, tabId) => setActionEnabled(event.extension.id, tabId, true),
    { extensionContext: true },
  )
  router.apiHandler()(
    'browserAction.disable',
    (event, tabId) => setActionEnabled(event.extension.id, tabId, false),
    { extensionContext: true },
  )
  router.apiHandler()(
    'browserAction.isEnabled',
    (event, tabId) =>
      isActionEnabled(event.extension.id, tabId == null ? undefined : parse(integer)(tabId)),
    { extensionContext: true },
  )
  router.apiHandler()(
    'tabs.getZoomSettings',
    (_event, tabId) => {
      const tab = resolveTab(tabId)
      return (
        tabZoomSettings.get(tab) ?? {
          mode: 'automatic',
          scope: 'per-origin',
          defaultZoomFactor: 1,
        }
      )
    },
    { extensionContext: true },
  )
  router.apiHandler()(
    'tabs.setZoomSettings',
    (_event, ...args) => {
      let tabId: unknown
      let rawSettings: unknown
      if (args.length >= 2) {
        ;[tabId, rawSettings] = args
      } else {
        rawSettings = args[0]
      }
      const tab = resolveTab(tabId)
      const patch = parse(zoomSettingsInput)(rawSettings ?? {})
      const current = tabZoomSettings.get(tab) ?? {
        mode: 'automatic' as const,
        scope: 'per-origin' as const,
        defaultZoomFactor: 1,
      }
      tabZoomSettings.set(tab, {
        mode: patch.mode ?? current.mode,
        scope: patch.scope ?? current.scope,
        defaultZoomFactor: patch.defaultZoomFactor ?? current.defaultZoomFactor,
      })
    },
    { extensionContext: true },
  )
  handle(
    'search.query',
    async (_event, raw) => {
      const query = parse(searchQueryOptions)(raw)
      const text = query.text.trim()
      if (!text) throw new Error('Search query text must not be empty.')
      const url = websiteSearchUrl(options.profileId, text)
      if (query.tabId !== undefined) {
        const tab = resolveTab(query.tabId)
        await tab.loadURL(url)
        return
      }
      const disposition = query.disposition ?? 'CURRENT_TAB'
      if (disposition === 'CURRENT_TAB') {
        const active = store.getActiveTabOfCurrentWindow()
        if (active && !active.isDestroyed()) {
          await active.loadURL(url)
          return
        }
      }
      await store.createTab({ url, active: true })
    },
    'search',
  )
  handle(
    'system.memory.getInfo',
    () => ({
      capacity: totalmem(),
      availableCapacity: freemem(),
    }),
    'system.memory',
  )
  handle(
    'system.cpu.getInfo',
    () => {
      const list = cpus()
      return {
        numOfProcessors: list.length,
        archName: process.arch,
        modelName: list[0]?.model ?? '',
        features: [],
        processors: list.map((cpu) => ({
          usage: {
            user: cpu.times.user,
            kernel: cpu.times.sys,
            idle: cpu.times.idle,
            total: cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq,
          },
        })),
      }
    },
    'system.cpu',
  )
  handle(
    'system.display.getInfo',
    () => {
      const displays = typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays() : []
      const primaryId =
        typeof screen?.getPrimaryDisplay === 'function' ? screen.getPrimaryDisplay().id : undefined
      return displays.map((display) => ({
        id: String(display.id),
        name: display.label || `Display ${display.id}`,
        isPrimary: display.id === primaryId,
        isInternal: display.internal,
        isEnabled: true,
        dpiX: Math.round(96 * display.scaleFactor),
        dpiY: Math.round(96 * display.scaleFactor),
        rotation: display.rotation,
        bounds: { ...display.bounds },
        workArea: { ...display.workArea },
        displayZoomFactor: display.scaleFactor,
      }))
    },
    'system.display',
  )
  router.apiHandler()(
    'runtime.getPlatformInfo',
    () => {
      const os =
        process.platform === 'darwin'
          ? 'mac'
          : process.platform === 'win32'
            ? 'win'
            : process.platform === 'linux'
              ? 'linux'
              : 'openbsd'
      const arch =
        process.arch === 'arm64'
          ? 'arm64'
          : process.arch === 'x64'
            ? 'x86-64'
            : process.arch === 'ia32'
              ? 'x86-32'
              : process.arch === 'arm'
                ? 'arm'
                : 'x86-64'
      return { os, arch, nacl_arch: arch }
    },
    { extensionContext: true },
  )
  router.apiHandler()(
    'management.getSelf',
    (event) => {
      const ext = options.session.extensions
        .getAllExtensions()
        .find((item) => item.id === event.extension.id)
      if (!ext) throw new Error('Extension is not loaded.')
      return extensionInfo(ext)
    },
    { extensionContext: true },
  )
  handle('management.getAll', () =>
    options.session.extensions.getAllExtensions().map(extensionInfo),
  )
  handle('management.get', (_event, rawId) => {
    const id = parse(Schema.String)(rawId)
    const ext = options.session.extensions.getAllExtensions().find((item) => item.id === id)
    if (!ext) throw new Error(`Failed to find extension with id ${id}.`)
    return extensionInfo(ext)
  })
  handle('management.getPermissionWarningsById', (_event, rawId) => {
    const id = parse(Schema.String)(rawId)
    const ext = options.session.extensions.getAllExtensions().find((item) => item.id === id)
    if (!ext) throw new Error(`Failed to find extension with id ${id}.`)
    const granted = library.api.permissions.getAll({ extension: ext })
    return [...(granted?.permissions ?? []), ...(granted?.origins ?? [])]
  })
  handle('power.requestKeepAwake', (event, rawLevel) => {
    const level = parse(powerLevel)(rawLevel)
    releasePowerBlocker(event.extension.id)
    if (typeof powerSaveBlocker?.start === 'function') {
      const blockerId = powerSaveBlocker.start(
        level === 'display' ? 'prevent-display-sleep' : 'prevent-app-suspension',
      )
      powerBlockers.set(event.extension.id, blockerId)
    }
  })
  handle('power.releaseKeepAwake', (event) => {
    releasePowerBlocker(event.extension.id)
  })
  handle('readingList.addEntry', (_event, raw) => {
    const entry = parse(readingListAdd)(raw)
    const parsed = parseWebUrl(entry.url)
    if (!parsed) throw new Error('Only http and https URLs can be added to the reading list.')
    if (readingList.has(parsed.href)) throw new Error('Duplicate URL in reading list.')
    const now = Date.now()
    const created: ReadingListEntry = {
      url: parsed.href,
      title: entry.title,
      hasBeenRead: entry.hasBeenRead,
      creationTime: now,
      lastUpdateTime: now,
    }
    readingList.set(parsed.href, created)
    emit('readingList.onEntryAdded', created)
  })
  handle('readingList.removeEntry', (_event, raw) => {
    const parsed = parseWebUrl(parse(urlRequest)(raw).url)
    if (!parsed) throw new Error('Reading list entry not found.')
    const existing = readingList.get(parsed.href)
    if (!existing) throw new Error('Reading list entry not found.')
    readingList.delete(parsed.href)
    emit('readingList.onEntryRemoved', existing)
  })
  handle('readingList.updateEntry', (_event, raw) => {
    const patch = parse(readingListUpdate)(raw)
    const parsed = parseWebUrl(patch.url)
    if (!parsed) throw new Error('Reading list entry not found.')
    const existing = readingList.get(parsed.href)
    if (!existing) throw new Error('Reading list entry not found.')
    if (patch.title === undefined && patch.hasBeenRead === undefined)
      throw new Error('Must specify at least one of title or hasBeenRead.')
    const updated: ReadingListEntry = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.hasBeenRead !== undefined ? { hasBeenRead: patch.hasBeenRead } : {}),
      lastUpdateTime: Date.now(),
    }
    readingList.set(parsed.href, updated)
    emit('readingList.onEntryUpdated', updated)
  })
  handle('readingList.query', (_event, raw) => {
    const filter = parse(readingListQuery)(raw ?? {})
    const normalizedUrl = filter.url !== undefined ? parseWebUrl(filter.url)?.href : undefined
    return [...readingList.values()].filter((entry) => {
      if (filter.url !== undefined && entry.url !== normalizedUrl) return false
      if (filter.hasBeenRead !== undefined && entry.hasBeenRead !== filter.hasBeenRead) return false
      return true
    })
  })
  const getSessionStore = (extensionId: string) => {
    let storeMap = sessionStorage.get(extensionId)
    if (!storeMap) {
      storeMap = new Map()
      sessionStorage.set(extensionId, storeMap)
    }
    return storeMap
  }
  const cloneStorageValue = (value: unknown) =>
    value === undefined ? undefined : JSON.parse(JSON.stringify(value))
  handle(
    'storage.session.get',
    (event, keys) => {
      const storeMap = getSessionStore(event.extension.id)
      const result: Record<string, unknown> = {}
      if (keys === undefined || keys === null) {
        for (const [k, v] of storeMap) result[k] = cloneStorageValue(v)
        return result
      }
      if (typeof keys === 'string') {
        if (storeMap.has(keys)) result[keys] = cloneStorageValue(storeMap.get(keys))
        return result
      }
      if (Array.isArray(keys)) {
        for (const k of keys) {
          if (typeof k !== 'string') throw new Error('Storage keys must be strings.')
          if (storeMap.has(k)) result[k] = cloneStorageValue(storeMap.get(k))
        }
        return result
      }
      if (typeof keys === 'object') {
        for (const [k, fallback] of Object.entries(keys as Record<string, unknown>))
          result[k] = storeMap.has(k)
            ? cloneStorageValue(storeMap.get(k))
            : cloneStorageValue(fallback)
        return result
      }
      throw new Error('Invalid storage.session.get keys.')
    },
    'storage',
  )
  handle(
    'storage.session.set',
    (event, rawItems) => {
      if (!rawItems || typeof rawItems !== 'object' || Array.isArray(rawItems))
        throw new Error('storage.session.set requires an object.')
      const storeMap = getSessionStore(event.extension.id)
      const candidate = new Map(storeMap)
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
      for (const [k, v] of Object.entries(rawItems as Record<string, unknown>)) {
        if (v === undefined) continue
        const cloned = cloneStorageValue(v)
        const had = storeMap.has(k)
        const oldValue = had ? cloneStorageValue(storeMap.get(k)) : undefined
        candidate.set(k, cloned)
        changes[k] = had ? { oldValue, newValue: cloned } : { newValue: cloned }
      }
      if (measureBytes(candidate) > SESSION_STORAGE_QUOTA_BYTES)
        throw new Error('QUOTA_BYTES quota exceeded.')
      sessionStorage.set(event.extension.id, candidate)
      if (Object.keys(changes).length > 0)
        router.sendEvent(event.extension.id, 'storage.session.onChanged', changes)
    },
    'storage',
  )
  handle(
    'storage.session.remove',
    (event, rawKeys) => {
      const keys = typeof rawKeys === 'string' ? [rawKeys] : Array.isArray(rawKeys) ? rawKeys : null
      if (!keys || !keys.every((k) => typeof k === 'string'))
        throw new Error('storage.session.remove requires a key or array of keys.')
      const storeMap = getSessionStore(event.extension.id)
      const changes: Record<string, { oldValue: unknown }> = {}
      for (const k of keys) {
        if (storeMap.has(k)) {
          changes[k] = { oldValue: cloneStorageValue(storeMap.get(k)) }
          storeMap.delete(k)
        }
      }
      if (Object.keys(changes).length > 0)
        router.sendEvent(event.extension.id, 'storage.session.onChanged', changes)
    },
    'storage',
  )
  handle(
    'storage.session.clear',
    (event) => {
      const storeMap = getSessionStore(event.extension.id)
      if (storeMap.size === 0) return
      const changes: Record<string, { oldValue: unknown }> = {}
      for (const [k, v] of storeMap) changes[k] = { oldValue: cloneStorageValue(v) }
      storeMap.clear()
      router.sendEvent(event.extension.id, 'storage.session.onChanged', changes)
    },
    'storage',
  )
  handle(
    'storage.session.getBytesInUse',
    (event, keys) => {
      const storeMap = getSessionStore(event.extension.id)
      if (keys === undefined || keys === null) return measureBytes(storeMap)
      const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : null
      if (!list || !list.every((k) => typeof k === 'string'))
        throw new Error('Invalid keys for storage.session.getBytesInUse.')
      return measureBytes(list.filter((k) => storeMap.has(k)).map((k) => [k, storeMap.get(k)]))
    },
    'storage',
  )
  handle(
    'storage.session.setAccessLevel',
    (_event, raw) => {
      parse(sessionAccessLevel)(raw)
    },
    'storage',
  )
  router.apiHandler()(
    'browserAction.setBadgeTextColor',
    (event, raw) => {
      if (!raw || typeof raw !== 'object') throw new Error('Invalid badge text color details.')
      const details = raw as { color?: unknown; tabId?: unknown }
      const color = parseBadgeColor(details.color)
      let state = badgeTextColors.get(event.extension.id)
      if (!state) {
        state = { default: [0, 0, 0, 0], tabs: new Map() }
        badgeTextColors.set(event.extension.id, state)
      }
      if (details.tabId === undefined || details.tabId === null) state.default = color
      else state.tabs.set(parse(integer)(details.tabId), color)
    },
    { extensionContext: true },
  )
  router.apiHandler()(
    'browserAction.getBadgeTextColor',
    (event, raw) => {
      const details = (raw && typeof raw === 'object' ? raw : {}) as { tabId?: unknown }
      const state = badgeTextColors.get(event.extension.id)
      if (!state) return [0, 0, 0, 0]
      if (details.tabId !== undefined && details.tabId !== null) {
        const id = parse(integer)(details.tabId)
        if (state.tabs.has(id)) return [...state.tabs.get(id)!]
      }
      return [...state.default]
    },
    { extensionContext: true },
  )
  router.apiHandler()(
    'tabs.highlight',
    (_event, raw) => {
      const info = parse(highlightInfo)(raw)
      const indices = Array.isArray(info.tabs) ? info.tabs : [info.tabs]
      if (indices.length === 0) throw new Error('No highlighted tab index specified.')
      const targetWin =
        info.windowId === undefined || info.windowId === WINDOW_ID_CURRENT
          ? (() => {
              const active = store.getActiveTabOfCurrentWindow()
              return active ? store.tabToWindow?.get(active) : undefined
            })()
          : store.getWindowById(info.windowId)
      if (!targetWin) throw new Error('No matching browser window is available.')
      const windowTabs = [...(store.tabs ?? [])].filter(
        (tab) => !tab.isDestroyed() && store.tabToWindow?.get(tab) === targetWin,
      )
      const targetTab = windowTabs[indices[0]!]
      if (!targetTab) throw new Error(`Tab index ${indices[0]} out of range.`)
      store.setActiveTab?.(targetTab)
      store.impl?.selectTab?.(targetTab, targetWin)
      return (
        library.api.windows?.getWindowDetails(targetWin) ?? {
          id: targetWin.id,
          focused: true,
          tabs: windowTabs.map((tab) => library.api.tabs.getTabDetails(tab)),
        }
      )
    },
    { extensionContext: true },
  )
  handle('bookmarks.get', (_event, rawIds) => {
    if (typeof rawIds === 'string') return bookmarks.get(rawIds)
    if (Array.isArray(rawIds) && rawIds.every((id) => typeof id === 'string'))
      return bookmarks.get(rawIds)
    throw new Error('bookmarks.get requires a bookmark id or array of ids.')
  })
  handle('bookmarks.getChildren', (_event, rawId) =>
    bookmarks.getChildren(parse(Schema.String)(rawId)),
  )
  handle('bookmarks.getRecent', (_event, rawCount) =>
    bookmarks.getRecent(
      parse(integer.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))))(rawCount),
    ),
  )
  handle('bookmarks.getTree', () => bookmarks.getTree())
  handle('bookmarks.getSubTree', (_event, rawId) =>
    bookmarks.getSubTree(parse(Schema.String)(rawId)),
  )
  handle('bookmarks.search', (_event, rawQuery) => {
    if (typeof rawQuery === 'string') return bookmarks.search(rawQuery)
    return bookmarks.search(parse(bookmarkSearchObject)(rawQuery ?? {}))
  })
  handle('bookmarks.create', (_event, raw) =>
    bookmarks.create(parse(bookmarkCreateInput)(raw ?? {})),
  )
  handle('bookmarks.update', (_event, rawId, rawChanges) =>
    bookmarks.update(parse(Schema.String)(rawId), parse(bookmarkUpdateInput)(rawChanges ?? {})),
  )
  handle('bookmarks.move', (_event, rawId, rawDest) =>
    bookmarks.move(parse(Schema.String)(rawId), parse(bookmarkMoveInput)(rawDest ?? {})),
  )
  handle('bookmarks.remove', (_event, rawId) =>
    bookmarks.remove(parse(Schema.String)(rawId), false),
  )
  handle('bookmarks.removeTree', (_event, rawId) =>
    bookmarks.remove(parse(Schema.String)(rawId), true),
  )
  const fontKey = (genericFamily: string, script?: string) => `${script ?? 'Zyyy'}:${genericFamily}`
  const defaultFonts: Record<string, string> = {
    standard: 'sans-serif',
    sansserif: 'sans-serif',
    serif: 'serif',
    fixed: 'monospace',
    cursive: 'cursive',
    fantasy: 'fantasy',
    math: 'serif',
  }
  handle('fontSettings.getFontList', () => [
    { fontId: 'system-ui', displayName: 'System UI' },
    { fontId: 'sans-serif', displayName: 'Sans-Serif' },
    { fontId: 'serif', displayName: 'Serif' },
    { fontId: 'monospace', displayName: 'Monospace' },
  ])
  handle('fontSettings.getFont', (_event, raw) => {
    const details = parse(fontDetails)(raw)
    const key = fontKey(details.genericFamily, details.script)
    return {
      fontId: fontOverrides.get(key) ?? defaultFonts[details.genericFamily] ?? 'sans-serif',
      levelOfControl: 'controllable_by_this_extension',
    }
  })
  handle('fontSettings.setFont', (_event, raw) => {
    const details = parse(fontSetDetails)(raw)
    fontOverrides.set(fontKey(details.genericFamily, details.script), details.fontId)
  })
  handle('fontSettings.clearFont', (_event, raw) => {
    const details = parse(fontDetails)(raw)
    fontOverrides.delete(fontKey(details.genericFamily, details.script))
  })
  handle('fontSettings.getDefaultFontSize', () => ({
    pixelSize: defaultFontSize,
    levelOfControl: 'controllable_by_this_extension',
  }))
  handle('fontSettings.setDefaultFontSize', (_event, raw) => {
    defaultFontSize = parse(fontSizeDetails)(raw).pixelSize
  })
  handle('fontSettings.clearDefaultFontSize', () => {
    defaultFontSize = 16
  })
  handle('fontSettings.getMinimumFontSize', () => ({
    pixelSize: minimumFontSize,
    levelOfControl: 'controllable_by_this_extension',
  }))
  handle('fontSettings.setMinimumFontSize', (_event, raw) => {
    minimumFontSize = parse(fontSizeDetails)(raw).pixelSize
  })
  handle('fontSettings.clearMinimumFontSize', () => {
    minimumFontSize = 0
  })
  handle(
    'system.storage.getInfo',
    () => {
      try {
        const stats = statfsSync(homedir())
        return [
          {
            id: 'primary',
            name: homedir(),
            type: 'fixed' as const,
            capacity: stats.blocks * stats.bsize,
          },
        ]
      } catch {
        return []
      }
    },
    'system.storage',
  )
  const extended = attachExtensionExtendedAPIs({
    profileId: options.profileId,
    session: options.session,
    router,
    store,
    api: library.api,
    host: options.host,
  })
  liveHistories.set(options.profileId, history)
  return {
    omnibox: extended.omnibox,
    tabGroups: extended.tabGroups,
    sidePanelOptions: extended.sidePanelOptions,
    isActionEnabled,
    openSidePanelOnActionClick: extended.openSidePanelOnActionClick,
    assignTabDetails: extended.assignTabDetails,
    attachTab: (contents: Electron.WebContents) => {
      history.attach(contents)
      extended.attachTab(contents)
    },
    selectTab: (contents: Electron.WebContents) => {
      extended.selectTab(contents)
    },
    removeTab: (contents: Electron.WebContents) => {
      if (
        typeof contents.isDestroyed === 'function' &&
        !contents.isDestroyed() &&
        typeof contents.getURL === 'function'
      ) {
        const parsed = parseWebUrl(contents.getURL())
        if (parsed) {
          const sessionId = String(++sessionCounter)
          closedSessions.unshift({
            lastModified: Math.floor(Date.now() / 1000),
            tab: {
              sessionId,
              url: parsed.href,
              title: typeof contents.getTitle === 'function' ? contents.getTitle() : '',
            },
          })
          if (closedSessions.length > MAX_SESSION_RESULTS)
            closedSessions.length = MAX_SESSION_RESULTS
          emit('sessions.onChanged', undefined)
        }
      }
      extended.removeTab(contents)
      history.detach(contents)
    },
    signingIn: identity.signingIn,
    close: (id: string) => {
      clearExtensionAlarms(id)
      releasePowerBlocker(id)
      idleIntervals.delete(id)
      lastIdleStates.delete(id)
      actionEnabled.delete(id)
      badgeTextColors.delete(id)
      sessionStorage.delete(id)
      extended.close(id)
      identity.close(id)
    },
    dispose() {
      clearInterval(idleTimer)
      if (typeof powerMonitor?.removeListener === 'function') {
        powerMonitor.removeListener('lock-screen', onScreenLock)
        powerMonitor.removeListener('unlock-screen', onScreenUnlock)
      }
      for (const id of [...alarms.keys()]) clearExtensionAlarms(id)
      for (const id of [...powerBlockers.keys()]) releasePowerBlocker(id)
      actionEnabled.clear()
      badgeTextColors.clear()
      fontOverrides.clear()
      readingList.clear()
      sessionStorage.clear()
      closedSessions.length = 0
      idleIntervals.clear()
      lastIdleStates.clear()
      liveHistories.delete(options.profileId)
      extended.dispose()
      identity.dispose()
      history.dispose()
      unsubscribeDownloads()
    },
  }
}
