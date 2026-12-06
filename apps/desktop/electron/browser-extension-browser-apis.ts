import { Schema } from 'effect'
import {
  dialog,
  powerMonitor,
  type BaseWindow,
  type BrowserWindow,
  type WebContents,
} from 'electron'
import { clearBrowserHistories, createBrowserHistory } from './browser-history.js'
import { browserDownloads } from './browser-downloads.js'
import { createBrowserIdentity } from './browser-identity.js'
import { webOriginCovered } from './browser-extension-permissions.js'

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
  history: Schema.optional(Schema.Boolean),
  localStorage: Schema.optional(Schema.Boolean),
  serviceWorkers: Schema.optional(Schema.Boolean),
  indexedDB: Schema.optional(Schema.Boolean),
  cacheStorage: Schema.optional(Schema.Boolean),
})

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
export const clearLocalBrowserHistory = () => clearBrowserHistories(liveHistories)

/** Runtime-checked adapter for electron-chrome-extensions 4.10.0. */
export function attachExtensionBrowserAPIs(
  library: unknown,
  options: {
    session: Electron.Session
    profileId: string
    window: () => BrowserWindow | undefined
  },
) {
  if (!Schema.is(internals)(library))
    throw new Error('Extension browser APIs are unavailable in this build.')
  const { router, store } = library.ctx
  const allowed = (event: Event, permission: string) =>
    library.api.permissions.getAll(event)?.permissions?.includes(permission) === true
  const canCaptureOrigin = (event: Event, origin: string) => {
    const granted = library.api.permissions.getAll(event)
    if (!granted) return false
    if (granted.permissions?.includes('activeTab')) return true
    return granted.origins?.some((scope) => webOriginCovered(scope, origin)) === true
  }
  const resolveTab = (tabId?: unknown) => {
    if (tabId === undefined || tabId === null) {
      const active = store.getActiveTabOfCurrentWindow()
      if (!active || active.isDestroyed()) throw new Error('No active browser tab is available.')
      return active
    }
    const id = parse(integer)(tabId)
    const tab = store.getTabById(id)
    if (!tab || tab.isDestroyed()) throw new Error(`No tab with id: ${id}.`)
    return tab
  }
  const idleIntervals = new Map<string, number>()
  const lastIdleStates = new Map<string, IdleState>()
  const closedSessions: ClosedSession[] = []
  let sessionCounter = 0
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
      if (prev !== undefined && prev !== next)
        router.sendEvent(extension.id, 'idle.onStateChanged', next)
    }
  }
  const onScreenLock = () => syncIdleStates('locked')
  const onScreenUnlock = () => syncIdleStates('active')
  if (typeof powerMonitor?.on === 'function') {
    powerMonitor.on('lock-screen', onScreenLock)
    powerMonitor.on('unlock-screen', onScreenUnlock)
  }
  const idleTimer = setInterval(() => {
    const hasIdleListener = options.session.extensions
      .getAllExtensions()
      .some((extension) => allowed({ extension }, 'idle'))
    if (hasIdleListener) syncIdleStates()
  }, IDLE_POLL_MS)
  idleTimer.unref?.()
  const emit = (name: string, value: unknown) => {
    const permission = name.split('.')[0]!
    for (const extension of options.session.extensions.getAllExtensions())
      if (allowed({ extension }, permission)) router.sendEvent(extension.id, name, value)
  }
  const history = createBrowserHistory(options.profileId, emit)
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
      resolveTab(tabId).setZoomFactor(factor === 0 ? 1 : factor)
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
  handle('idle.queryState', (_event, rawSeconds) =>
    readSystemIdleState(parse(idleInterval)(rawSeconds)),
  )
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
    if (dataToRemove.cache && typeof options.session.clearCache === 'function')
      await options.session.clearCache()
    const storages: Array<
      'cookies' | 'localstorage' | 'serviceworkers' | 'indexdb' | 'cachestorage'
    > = []
    if (dataToRemove.cookies) storages.push('cookies')
    if (dataToRemove.localStorage) storages.push('localstorage')
    if (dataToRemove.serviceWorkers) storages.push('serviceworkers')
    if (dataToRemove.indexedDB) storages.push('indexdb')
    if (dataToRemove.cacheStorage) storages.push('cachestorage')
    if (storages.length > 0 && typeof options.session.clearStorageData === 'function') {
      if (validatedOrigins.length > 0) {
        for (const origin of validatedOrigins)
          await options.session.clearStorageData({ origin, storages })
      } else {
        await options.session.clearStorageData({ storages })
      }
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
      history: false,
      localStorage: false,
      serviceWorkers: false,
      indexedDB: false,
      cacheStorage: false,
    },
    dataRemovalPermitted: {
      cache: true,
      cookies: true,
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
  handle('browsingData.removeHistory', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { history: true }),
  )
  handle('browsingData.removeLocalStorage', (event, rawOptions) =>
    runBrowsingDataRemoval(event, rawOptions, { localStorage: true }),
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
  liveHistories.set(options.profileId, history)
  return {
    attachTab: (contents: Electron.WebContents) => history.attach(contents),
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
      history.detach(contents)
    },
    signingIn: identity.signingIn,
    close: (id: string) => identity.close(id),
    dispose() {
      clearInterval(idleTimer)
      if (typeof powerMonitor?.removeListener === 'function') {
        powerMonitor.removeListener('lock-screen', onScreenLock)
        powerMonitor.removeListener('unlock-screen', onScreenUnlock)
      }
      closedSessions.length = 0
      idleIntervals.clear()
      lastIdleStates.clear()
      liveHistories.delete(options.profileId)
      identity.dispose()
      history.dispose()
      unsubscribeDownloads()
    },
  }
}
