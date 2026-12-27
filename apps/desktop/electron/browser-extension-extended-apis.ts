import { app, type BaseWindow, type WebContents } from 'electron'
import {
  isPrivateBrowserProfile,
  browserLanguages,
  browserProfilesSchema,
  decodeResult,
} from '@dovo/protocol'
import { readLocalSettingsSection } from '@dovo/protocol/local-settings'
import { Schema } from 'effect'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webOriginCovered } from './browser-extension-permissions.js'

export type TabGroupColor =
  | 'grey'
  | 'blue'
  | 'red'
  | 'yellow'
  | 'green'
  | 'pink'
  | 'purple'
  | 'cyan'
  | 'orange'

export type ExtensionSidePanelRequest = {
  profileId: string
  extensionId: string
  tabId?: number
  windowId?: number
  url: string
  path: string
}

export type ExtensionTabGroupSummary = {
  id: number
  collapsed: boolean
  color: TabGroupColor
  title: string
  windowId: number
  shared: boolean
  tabIds: number[]
}

export type ExtensionOmniboxSuggestion = {
  content: string
  description: string
  deletable?: boolean
}

export type ExtensionOmniboxKeyword = {
  extensionId: string
  keyword: string
  name: string
  defaultSuggestion?: string
}

export type ExtensionOmniboxDisposition = 'currentTab' | 'newForegroundTab' | 'newBackgroundTab'

export type ExtensionExtendedHostHooks = {
  openSidePanel?: (request: ExtensionSidePanelRequest) => Promise<void> | void
  moveTab?: (
    profileId: string,
    contents: WebContents,
    details: { windowId: number; index: number },
  ) => void
  discardTab?: (profileId: string, contents: WebContents) => Promise<void> | void
  onTabGroupsChanged?: (profileId: string, groups: ExtensionTabGroupSummary[]) => void
}

type ExtensionEvent = { extension: Pick<Electron.Extension, 'id' | 'name'> }
type Handler = (event: ExtensionEvent, ...args: unknown[]) => unknown
type Register = (name: string, callback: Handler, options?: { extensionContext: boolean }) => void

export type ExtendedAPIContext = {
  profileId: string
  session: Electron.Session
  router: {
    apiHandler: () => Register
    sendEvent: (id: string, name: string, ...args: unknown[]) => void
  }
  store: {
    getActiveTabOfCurrentWindow: () => WebContents | undefined
    getWindowById: (windowId: number) => BaseWindow | undefined
    getActiveTabFromWindow: (window: BaseWindow) => WebContents | undefined
    getTabById: (tabId: number) => WebContents | undefined
    createTab: (details: { url?: string; active?: boolean }) => Promise<WebContents>
    tabs?: Set<WebContents>
    tabToWindow?: WeakMap<WebContents, BaseWindow>
    tabDetailsCache?: Map<number, Record<string, unknown>>
  }
  api: {
    permissions: {
      getAll: (event: ExtensionEvent) => { permissions?: string[]; origins?: string[] } | undefined
    }
    tabs: {
      getTabDetails: (tab: WebContents) => Record<string, unknown>
    }
    cookies?: {
      onChanged?: (...args: unknown[]) => void
    }
  }
  host?: ExtensionExtendedHostHooks
}

const WINDOW_ID_NONE = -1
const WINDOW_ID_CURRENT = -2
const TAB_GROUP_ID_NONE = -1
const MAX_MHTML_BYTES = 50 * 1024 * 1024
const MAX_MANIFEST_TEXT_BYTES = 256 * 1024
const MAX_DETECT_TEXT_LENGTH = 65_536
const MAX_OMNIBOX_SUGGESTIONS = 20
const MAX_OMNIBOX_TEXT_LENGTH = 1_000
const DEFAULT_OMNIBOX_TIMEOUT_MS = 1_500

const finite = Schema.Number.pipe(Schema.check(Schema.isFinite()))
const nonnegativeInt = finite.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  Schema.check(Schema.isInt()),
)
const positiveInt = finite.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isInt()),
)
const moveIndexInt = finite.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(-1)),
  Schema.check(Schema.isInt()),
)
const windowIdSchema = finite.pipe(Schema.check(Schema.isInt()))

const tabGroupColors = [
  'grey',
  'blue',
  'red',
  'yellow',
  'green',
  'pink',
  'purple',
  'cyan',
  'orange',
] as const

const tabGroupColorSchema = Schema.Literals(tabGroupColors)

const tabGroupQuerySchema = Schema.Struct({
  collapsed: Schema.optional(Schema.Boolean),
  color: Schema.optional(tabGroupColorSchema),
  title: Schema.optional(Schema.String),
  windowId: Schema.optional(windowIdSchema),
  shared: Schema.optional(Schema.Boolean),
})

const tabGroupUpdateSchema = Schema.Struct({
  collapsed: Schema.optional(Schema.Boolean),
  color: Schema.optional(tabGroupColorSchema),
  title: Schema.optional(Schema.String),
})

const tabGroupMoveSchema = Schema.Struct({
  windowId: Schema.optional(windowIdSchema),
  index: moveIndexInt,
})

const tabsGroupSchema = Schema.Struct({
  groupId: Schema.optional(positiveInt),
  tabIds: Schema.Union([positiveInt, Schema.Array(positiveInt)]),
  createProperties: Schema.optional(
    Schema.Struct({
      windowId: Schema.optional(windowIdSchema),
    }),
  ),
})

const tabIdsSchema = Schema.Union([positiveInt, Schema.Array(positiveInt)])

const tabsMoveSchema = Schema.Struct({
  windowId: Schema.optional(windowIdSchema),
  index: moveIndexInt,
})

const sidePanelSetOptionsSchema = Schema.Struct({
  tabId: Schema.optional(positiveInt),
  path: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.Boolean),
})

const sidePanelGetOptionsSchema = Schema.Struct({
  tabId: Schema.optional(positiveInt),
})

const sidePanelBehaviorSchema = Schema.Struct({
  openPanelOnActionClick: Schema.optional(Schema.Boolean),
})

const sidePanelOpenSchema = Schema.Struct({
  tabId: Schema.optional(positiveInt),
  windowId: Schema.optional(windowIdSchema),
})

const pageCaptureSchema = Schema.Struct({
  tabId: positiveInt,
})

const omniboxDefaultSuggestionSchema = Schema.Struct({
  description: Schema.String,
})

const omniboxSuggestResultSchema = Schema.Struct({
  content: Schema.String,
  description: Schema.String,
  deletable: Schema.optional(Schema.Boolean),
})

const cookieUrlDetailsSchema = Schema.Struct({
  url: Schema.String,
  name: Schema.String,
  storeId: Schema.optional(Schema.String),
})

const cookieGetAllSchema = Schema.Struct({
  url: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  domain: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  secure: Schema.optional(Schema.Boolean),
  session: Schema.optional(Schema.Boolean),
  storeId: Schema.optional(Schema.String),
})

const cookieSetSchema = Schema.Struct({
  url: Schema.String,
  name: Schema.optional(Schema.String),
  value: Schema.optional(Schema.String),
  domain: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  secure: Schema.optional(Schema.Boolean),
  httpOnly: Schema.optional(Schema.Boolean),
  sameSite: Schema.optional(Schema.Literals(['unspecified', 'no_restriction', 'lax', 'strict'])),
  expirationDate: Schema.optional(finite),
  storeId: Schema.optional(Schema.String),
})

const profilePrefsSchema = Schema.Struct({
  browserProfiles: browserProfilesSchema,
})

const parse = Schema.decodeUnknownSync

export const parseWebUrl = (raw: string): URL | undefined => {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed
  } catch {
    // Non-web or malformed URL
  }
  return undefined
}

/** Validate and normalize a side-panel path strictly within `chrome-extension://<extensionId>/`. */
export function normalizeExtensionPanelPath(
  extensionId: string,
  rawPath: string,
): { path: string; url: string } {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.length > 2_000) throw new Error('Invalid side panel path.')
  if (/[\p{Cc}\\]/u.test(trimmed)) throw new Error('Invalid side panel path.')
  const baseOrigin = `chrome-extension://${extensionId}`
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !trimmed.startsWith(`${baseOrigin}/`)) {
    throw new Error('Side panel path must belong to the calling extension.')
  }
  const pathPart = trimmed.startsWith(`${baseOrigin}/`)
    ? trimmed.slice(baseOrigin.length + 1)
    : trimmed
  const withoutQueryOrHash = pathPart.split(/[?#]/, 1)[0] ?? ''
  const rawSegments = withoutQueryOrHash.split('/')
  if (rawSegments.some((segment) => segment === '..')) {
    throw new Error('Side panel path must not escape the extension directory.')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed, `${baseOrigin}/`)
  } catch {
    throw new Error('Invalid side panel path.')
  }
  if (parsed.protocol !== 'chrome-extension:' || parsed.host !== extensionId) {
    throw new Error('Side panel path must belong to the calling extension.')
  }
  const normalizedPath = `${parsed.pathname.replace(/^\/+/, '')}${parsed.search}${parsed.hash}`
  if (!normalizedPath || normalizedPath.startsWith('?') || normalizedPath.startsWith('#')) {
    throw new Error('Side panel path must reference a page inside the extension.')
  }
  return { path: normalizedPath, url: parsed.href }
}

/** Non-regex O(n*m) glob matcher for `*` and `?` (safe against ReDoS). */
export function matchWildcard(pattern: string, text: string): boolean {
  let p = 0
  let t = 0
  let starIdx = -1
  let matchIdx = 0
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) {
      p++
      t++
    } else if (p < pattern.length && pattern[p] === '*') {
      starIdx = p++
      matchIdx = t
    } else if (starIdx !== -1) {
      p = starIdx + 1
      t = ++matchIdx
    } else {
      return false
    }
  }
  while (p < pattern.length && pattern[p] === '*') p++
  return p === pattern.length
}

const SCRIPT_RANGES: Array<[string, RegExp]> = [
  ['ja', /[\u3040-\u30ff]/g],
  ['ko', /[\uac00-\ud7af\u1100-\u11ff]/g],
  ['zh', /[\u4e00-\u9fff]/g],
  ['ru', /[\u0400-\u04ff]/g],
  ['ar', /[\u0600-\u06ff]/g],
  ['he', /[\u0590-\u05ff]/g],
  ['hi', /[\u0900-\u097f]/g],
  ['el', /[\u0370-\u03ff]/g],
  ['th', /[\u0e00-\u0e7f]/g],
]

const LATIN_STOPWORDS: Record<string, ReadonlySet<string>> = {
  en: new Set(['the', 'and', 'is', 'of', 'to', 'in', 'that', 'for', 'with', 'this', 'are', 'from']),
  nl: new Set(['de', 'het', 'een', 'van', 'en', 'op', 'voor', 'met', 'zijn', 'niet', 'dat', 'ook']),
  de: new Set([
    'der',
    'die',
    'das',
    'und',
    'ist',
    'nicht',
    'ein',
    'eine',
    'mit',
    'für',
    'auf',
    'von',
  ]),
  fr: new Set(['le', 'la', 'les', 'de', 'des', 'et', 'est', 'une', 'pour', 'dans', 'avec', 'pas']),
  es: new Set(['el', 'la', 'los', 'las', 'de', 'que', 'en', 'por', 'para', 'con', 'una', 'del']),
  pt: new Set(['o', 'a', 'os', 'as', 'de', 'que', 'em', 'para', 'com', 'uma', 'não', 'por']),
  it: new Set(['il', 'lo', 'la', 'di', 'che', 'per', 'con', 'una', 'non', 'sono', 'nel', 'della']),
}

/** Local, offline language detector matching Chrome's `i18n.detectLanguage` result shape. */
export function detectTextLanguage(rawText: string): {
  isReliable: boolean
  languages: Array<{ language: string; percentage: number }>
} {
  const sample = rawText.slice(0, MAX_DETECT_TEXT_LENGTH)
  const counts = new Map<string, number>()
  let scriptLetters = 0
  for (const [lang, regex] of SCRIPT_RANGES) {
    const matches = sample.match(regex)
    if (matches && matches.length > 0) {
      counts.set(lang, (counts.get(lang) ?? 0) + matches.length)
      scriptLetters += matches.length
    }
  }
  // Japanese mixes Hiragana/Katakana with Kanji (CJK Unified Ideographs).
  if ((counts.get('ja') ?? 0) > 0 && (counts.get('zh') ?? 0) > 0) {
    counts.set('ja', (counts.get('ja') ?? 0) + (counts.get('zh') ?? 0))
    counts.delete('zh')
  }
  const latinMatches = sample.match(/[A-Za-z\u00c0-\u024f]+/g) ?? []
  const latinChars = latinMatches.reduce((sum, word) => sum + word.length, 0)
  if (latinChars > 0) {
    const scores = new Map<string, number>()
    for (const word of latinMatches) {
      const lower = word.toLowerCase()
      for (const [lang, words] of Object.entries(LATIN_STOPWORDS)) {
        if (words.has(lower)) scores.set(lang, (scores.get(lang) ?? 0) + 1)
      }
    }
    let bestLang = 'en'
    let bestScore = 0
    for (const [lang, score] of scores) {
      if (score > bestScore) {
        bestLang = lang
        bestScore = score
      }
    }
    counts.set(bestLang, (counts.get(bestLang) ?? 0) + latinChars)
  }
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0)
  if (total === 0) return { isReliable: false, languages: [] }
  const languages = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([language, count]) => ({
      language,
      percentage: Math.max(1, Math.round((count / total) * 100)),
    }))
  const top = languages[0]!
  const isReliable = total >= 10 && (scriptLetters >= 4 || top.percentage >= 60)
  return { isReliable, languages }
}

const onChangedCauseMap: Record<string, string> = {
  inserted: 'explicit',
  'inserted-no-change-overwrite': 'explicit',
  'inserted-no-value-change-overwrite': 'explicit',
  'expired-overwrite': 'expired_overwrite',
}

const normalizeCookie = (cookie: Electron.Cookie) => ({
  name: cookie.name,
  value: cookie.value,
  domain: cookie.domain ?? '',
  hostOnly: Boolean(cookie.hostOnly),
  path: cookie.path ?? '/',
  secure: Boolean(cookie.secure),
  httpOnly: Boolean(cookie.httpOnly),
  session: Boolean(cookie.session),
  ...(cookie.expirationDate !== undefined ? { expirationDate: cookie.expirationDate } : {}),
  sameSite: cookie.sameSite ?? 'unspecified',
  storeId: '0',
})

const toCookieOrigins = (domain: string | undefined, secure: boolean | undefined): string[] => {
  const host = (domain ?? '').trim().replace(/^\.+/, '').toLowerCase()
  if (!host || /[\s/\\:?#@]/.test(host)) return []
  return secure ? [`https://${host}/`] : [`https://${host}/`, `http://${host}/`]
}

const getExtensionManifest = (ext: Electron.Extension | undefined): Record<string, unknown> => {
  const raw = (ext as { manifest?: unknown } | undefined)?.manifest
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
}

const getOmniboxKeyword = (ext: Electron.Extension | undefined): string | undefined => {
  const manifest = getExtensionManifest(ext)
  const omnibox = manifest.omnibox
  if (!omnibox || typeof omnibox !== 'object' || Array.isArray(omnibox)) return undefined
  const keyword = Reflect.get(omnibox, 'keyword')
  if (typeof keyword !== 'string') return undefined
  const trimmed = keyword.trim()
  return trimmed.length > 0 && !/\s/.test(trimmed) ? trimmed : undefined
}

const getManifestSidePanelPath = (ext: Electron.Extension | undefined): string | undefined => {
  const manifest = getExtensionManifest(ext)
  const sidePanel = manifest.side_panel
  if (!sidePanel || typeof sidePanel !== 'object' || Array.isArray(sidePanel)) return undefined
  const defaultPath = Reflect.get(sidePanel, 'default_path')
  return typeof defaultPath === 'string' && defaultPath.trim() ? defaultPath.trim() : undefined
}

const readProfileAcceptLanguages = (profileId: string): string[] => {
  const settings = decodeResult(profilePrefsSchema, readLocalSettingsSection('app'))
  const language = settings.success
    ? settings.data.browserProfiles.find((profile) => profile.id === profileId)?.language
    : undefined
  if (language) return [...browserLanguages(language)]
  const locale = typeof app?.getLocale === 'function' ? app.getLocale() : ''
  return locale ? [...browserLanguages(locale)] : ['en-US']
}

type InternalTabGroup = {
  id: number
  collapsed: boolean
  color: TabGroupColor
  title: string
  windowId: number
  shared: boolean
  tabIds: number[]
}

type SidePanelOptionsState = {
  path?: string
  enabled?: boolean
}

type SidePanelExtensionState = {
  defaultOptions: SidePanelOptionsState
  tabOptions: Map<number, SidePanelOptionsState>
  openPanelOnActionClick: boolean
}

type PendingOmniboxQuery = {
  extensionId: string
  resolve: (suggestions: ExtensionOmniboxSuggestion[]) => void
  timer: ReturnType<typeof setTimeout>
}

export function attachExtensionExtendedAPIs(ctx: ExtendedAPIContext) {
  if (isPrivateBrowserProfile(ctx.profileId)) {
    throw new Error('Private profiles do not run browser extensions.')
  }

  const { router, store } = ctx
  const getLoadedExtension = (id: string) =>
    ctx.session.extensions.getAllExtensions().find((ext) => ext.id === id)

  const allowed = (event: ExtensionEvent, permission: string) =>
    ctx.api.permissions.getAll(event)?.permissions?.includes(permission) === true

  const hasHostAccessToOrigin = (event: ExtensionEvent, origin: string) =>
    ctx.api.permissions.getAll(event)?.origins?.some((scope) => webOriginCovered(scope, origin)) ===
    true

  const hasHostAccessToCookie = (
    event: ExtensionEvent,
    domain: string | undefined,
    secure: boolean | undefined,
  ) => {
    const origins = toCookieOrigins(domain, secure)
    return origins.length > 0 && origins.some((origin) => hasHostAccessToOrigin(event, origin))
  }

  const isSameSessionTab = (tab: WebContents) => {
    const tabSession = (tab as { session?: Electron.Session }).session
    return tabSession === undefined || tabSession === ctx.session
  }

  const resolveTab = (tabId?: unknown) => {
    if (tabId === undefined || tabId === null) {
      const active = store.getActiveTabOfCurrentWindow()
      if (!active || active.isDestroyed() || !isSameSessionTab(active)) {
        throw new Error('No active browser tab is available.')
      }
      return active
    }
    const id = parse(positiveInt)(tabId)
    const tab = store.getTabById(id)
    if (!tab || tab.isDestroyed() || !isSameSessionTab(tab)) {
      throw new Error(`No tab with id: ${id}.`)
    }
    return tab
  }

  const currentWindowId = (): number => {
    const active = store.getActiveTabOfCurrentWindow()
    if (!active || active.isDestroyed() || !isSameSessionTab(active)) return WINDOW_ID_NONE
    const win = store.tabToWindow?.get(active)
    return win && !(typeof win.isDestroyed === 'function' && win.isDestroyed())
      ? win.id
      : WINDOW_ID_NONE
  }

  const getTabWindowId = (tab: WebContents): number => {
    const win = store.tabToWindow?.get(tab)
    return win && !(typeof win.isDestroyed === 'function' && win.isDestroyed())
      ? win.id
      : WINDOW_ID_NONE
  }

  const emitWithPermission = (permission: string, name: string, ...values: unknown[]) => {
    for (const extension of ctx.session.extensions.getAllExtensions()) {
      if (allowed({ extension }, permission)) {
        router.sendEvent(extension.id, name, ...values)
      }
    }
  }

  const handle = (name: string, callback: Handler, permission?: string) => {
    router.apiHandler()(
      name,
      (event, ...args) => {
        if (permission && !allowed(event, permission)) {
          throw new Error(`${name} requires the ${permission} permission.`)
        }
        return callback(event, ...args)
      },
      { extensionContext: true },
    )
  }

  const notifyTabUpdated = (tab: WebContents) => {
    store.tabDetailsCache?.delete(tab.id)
    const emitter = tab as { emit?: (event: string) => void }
    if (typeof emitter.emit === 'function' && !tab.isDestroyed()) {
      emitter.emit('tab-updated')
    }
  }

  // ---------------------------------------------------------------------------
  // 1. tabGroups + tabs.group / tabs.ungroup
  // ---------------------------------------------------------------------------
  let nextGroupId = 1
  const groups = new Map<number, InternalTabGroup>()
  const tabGroupByTabId = new Map<number, number>()

  const serializeGroup = (group: InternalTabGroup) => ({
    id: group.id,
    collapsed: group.collapsed,
    color: group.color,
    title: group.title,
    windowId: group.windowId,
    shared: group.shared,
  })

  const notifyGroupsChanged = () => {
    ctx.host?.onTabGroupsChanged?.(
      ctx.profileId,
      [...groups.values()].map((g) => ({ ...serializeGroup(g), tabIds: [...g.tabIds] })),
    )
  }

  const detachTabFromGroup = (tabId: number, notifyHost = true) => {
    const groupId = tabGroupByTabId.get(tabId)
    if (groupId === undefined) return false
    tabGroupByTabId.delete(tabId)
    const group = groups.get(groupId)
    if (!group) return false
    group.tabIds = group.tabIds.filter((id) => id !== tabId)
    if (group.tabIds.length === 0) {
      groups.delete(groupId)
      emitWithPermission('tabGroups', 'tabGroups.onRemoved', serializeGroup(group))
    } else {
      emitWithPermission('tabGroups', 'tabGroups.onUpdated', serializeGroup(group))
    }
    if (notifyHost) notifyGroupsChanged()
    return true
  }

  handle(
    'tabGroups.get',
    (_event, rawGroupId) => {
      const groupId = parse(positiveInt)(rawGroupId)
      const group = groups.get(groupId)
      if (!group) throw new Error(`No group with id: ${groupId}.`)
      return serializeGroup(group)
    },
    'tabGroups',
  )

  handle(
    'tabGroups.query',
    (_event, rawQuery) => {
      const query = parse(tabGroupQuerySchema)(rawQuery ?? {})
      const targetWindowId =
        query.windowId === WINDOW_ID_CURRENT ? currentWindowId() : query.windowId
      return [...groups.values()]
        .filter((group) => {
          if (query.collapsed !== undefined && group.collapsed !== query.collapsed) return false
          if (query.color !== undefined && group.color !== query.color) return false
          if (query.shared !== undefined && group.shared !== query.shared) return false
          if (targetWindowId !== undefined && group.windowId !== targetWindowId) return false
          if (query.title !== undefined && !matchWildcard(query.title, group.title)) return false
          return true
        })
        .map(serializeGroup)
    },
    'tabGroups',
  )

  handle(
    'tabGroups.update',
    (_event, rawGroupId, rawProps) => {
      const groupId = parse(positiveInt)(rawGroupId)
      const group = groups.get(groupId)
      if (!group) throw new Error(`No group with id: ${groupId}.`)
      const patch = parse(tabGroupUpdateSchema)(rawProps ?? {})
      if (patch.collapsed !== undefined) group.collapsed = patch.collapsed
      if (patch.color !== undefined) group.color = patch.color
      if (patch.title !== undefined) group.title = patch.title.slice(0, 200)
      const serialized = serializeGroup(group)
      emitWithPermission('tabGroups', 'tabGroups.onUpdated', serialized)
      notifyGroupsChanged()
      return serialized
    },
    'tabGroups',
  )

  handle(
    'tabGroups.move',
    (_event, rawGroupId, rawProps) => {
      const groupId = parse(positiveInt)(rawGroupId)
      const group = groups.get(groupId)
      if (!group) throw new Error(`No group with id: ${groupId}.`)
      const move = parse(tabGroupMoveSchema)(rawProps)
      let targetWindowId = group.windowId
      if (move.windowId !== undefined) {
        if (move.windowId === WINDOW_ID_NONE) throw new Error('Invalid target window ID.')
        const resolvedId = move.windowId === WINDOW_ID_CURRENT ? currentWindowId() : move.windowId
        if (resolvedId === WINDOW_ID_NONE || !store.getWindowById(resolvedId)) {
          throw new Error(`No window with id: ${move.windowId}.`)
        }
        targetWindowId = resolvedId
      }
      const order = [...syncWindowTabOrder(targetWindowId)]
      const members = new Set(group.tabIds)
      const others = order.filter((id) => !members.has(id))
      // Anchor to the preceding tab so removing earlier members cannot shift the destination.
      let previous = others[Math.min(move.index, others.length) - 1]
      for (const tabId of group.tabIds) {
        const tab = store.getTabById(tabId)
        if (!tab || tab.isDestroyed() || !isSameSessionTab(tab)) continue
        const from = order.indexOf(tabId)
        if (from >= 0) order.splice(from, 1)
        const index =
          move.index < 0 ? order.length : previous === undefined ? 0 : order.indexOf(previous) + 1
        ctx.host?.moveTab?.(ctx.profileId, tab, { windowId: targetWindowId, index })
        order.splice(index, 0, tabId)
        store.tabDetailsCache?.delete(tabId)
        previous = tabId
      }
      tabOrderByWindow.set(targetWindowId, order)
      group.windowId = targetWindowId
      const serialized = serializeGroup(group)
      emitWithPermission('tabGroups', 'tabGroups.onMoved', serialized)
      notifyGroupsChanged()
      return serialized
    },
    'tabGroups',
  )

  handle('tabs.group', (_event, rawOptions) => {
    const opts = parse(tabsGroupSchema)(rawOptions)
    if (opts.groupId !== undefined && opts.createProperties !== undefined) {
      throw new Error('Cannot specify both groupId and createProperties.')
    }
    const rawIds = Array.isArray(opts.tabIds) ? opts.tabIds : [opts.tabIds]
    const tabIds = [...new Set(rawIds)]
    if (tabIds.length === 0) throw new Error('tabs.group requires at least one tabId.')
    const resolvedTabs = tabIds.map((id) => resolveTab(id))
    const tabWindowIds = new Set(resolvedTabs.map(getTabWindowId))
    if (tabWindowIds.size > 1) {
      throw new Error('All tabs in a group must belong to the same browser window.')
    }
    const tabsWindowId = [...tabWindowIds][0] ?? WINDOW_ID_NONE
    let group: InternalTabGroup
    let created = false
    if (opts.groupId !== undefined) {
      const existing = groups.get(opts.groupId)
      if (!existing) throw new Error(`No group with id: ${opts.groupId}.`)
      if (existing.windowId !== tabsWindowId) {
        throw new Error('Cannot add tabs from a different window to this tab group.')
      }
      group = existing
    } else {
      let targetWindowId = tabsWindowId
      if (opts.createProperties?.windowId !== undefined) {
        const requested =
          opts.createProperties.windowId === WINDOW_ID_CURRENT
            ? currentWindowId()
            : opts.createProperties.windowId
        if (requested === WINDOW_ID_NONE || !store.getWindowById(requested)) {
          throw new Error(`No window with id: ${opts.createProperties.windowId}.`)
        }
        targetWindowId = requested
      }
      group = {
        id: nextGroupId++,
        collapsed: false,
        color: 'grey',
        title: '',
        windowId: targetWindowId,
        shared: false,
        tabIds: [],
      }
      groups.set(group.id, group)
      created = true
    }

    for (const tab of resolvedTabs) {
      const prevGroupId = tabGroupByTabId.get(tab.id)
      if (prevGroupId !== undefined && prevGroupId !== group.id) {
        detachTabFromGroup(tab.id, false)
      }
      tabGroupByTabId.set(tab.id, group.id)
      if (!group.tabIds.includes(tab.id)) group.tabIds.push(tab.id)
      notifyTabUpdated(tab)
    }
    const serialized = serializeGroup(group)
    emitWithPermission(
      'tabGroups',
      created ? 'tabGroups.onCreated' : 'tabGroups.onUpdated',
      serialized,
    )
    notifyGroupsChanged()
    return group.id
  })

  handle('tabs.ungroup', (_event, rawTabIds) => {
    const parsed = parse(tabIdsSchema)(rawTabIds)
    const tabIds = [...new Set(Array.isArray(parsed) ? parsed : [parsed])]
    if (tabIds.length === 0) throw new Error('tabs.ungroup requires at least one tabId.')
    const resolvedTabs = tabIds.map((id) => resolveTab(id))
    let changed = false
    for (const tab of resolvedTabs) {
      if (detachTabFromGroup(tab.id, false)) {
        changed = true
        notifyTabUpdated(tab)
      }
    }
    if (changed) notifyGroupsChanged()
  })

  // ---------------------------------------------------------------------------
  // 2. tabs.move & tabs.discard
  // ---------------------------------------------------------------------------
  const discardedTabIds = new Set<number>()
  const tabOrderByWindow = new Map<number, number[]>()
  const tabLoadListeners = new WeakMap<WebContents, () => void>()

  const syncWindowTabOrder = (windowId: number): number[] => {
    const liveIds = [...(store.tabs ?? [])]
      .filter(
        (tab) => !tab.isDestroyed() && isSameSessionTab(tab) && getTabWindowId(tab) === windowId,
      )
      .map((tab) => tab.id)
    const liveSet = new Set(liveIds)
    const existing = (tabOrderByWindow.get(windowId) ?? []).filter((id) => liveSet.has(id))
    for (const id of liveIds) {
      if (!existing.includes(id)) existing.push(id)
    }
    tabOrderByWindow.set(windowId, existing)
    return existing
  }

  handle('tabs.move', (_event, rawTabIds, rawMoveProperties) => {
    const parsedIds = parse(tabIdsSchema)(rawTabIds)
    const isArrayInput = Array.isArray(parsedIds)
    const tabIds = [...new Set(isArrayInput ? parsedIds : [parsedIds])]
    if (tabIds.length === 0) throw new Error('tabs.move requires at least one tabId.')
    const move = parse(tabsMoveSchema)(rawMoveProperties)
    const resolvedTabs = tabIds.map((id) => resolveTab(id))
    const results: Record<string, unknown>[] = []

    for (let offset = 0; offset < resolvedTabs.length; offset++) {
      const tab = resolvedTabs[offset]!
      const sourceWindowId = getTabWindowId(tab)
      let targetWindowId = sourceWindowId
      if (move.windowId !== undefined) {
        if (move.windowId === WINDOW_ID_NONE) throw new Error('Invalid target window ID.')
        const resolvedWindowId =
          move.windowId === WINDOW_ID_CURRENT ? currentWindowId() : move.windowId
        if (resolvedWindowId === WINDOW_ID_NONE || !store.getWindowById(resolvedWindowId)) {
          throw new Error(`No window with id: ${move.windowId}.`)
        }
        targetWindowId = resolvedWindowId
      }
      const order = [...syncWindowTabOrder(targetWindowId)]
      const fromIndex = order.indexOf(tab.id)
      if (fromIndex !== -1) order.splice(fromIndex, 1)
      const toIndex =
        move.index === -1 ? order.length : Math.max(0, Math.min(move.index + offset, order.length))
      order.splice(toIndex, 0, tab.id)
      ctx.host?.moveTab?.(ctx.profileId, tab, { windowId: targetWindowId, index: toIndex })
      tabOrderByWindow.set(targetWindowId, order)
      store.tabDetailsCache?.delete(tab.id)
      const details = { ...ctx.api.tabs.getTabDetails(tab), index: toIndex }
      results.push(details)
      for (const extension of ctx.session.extensions.getAllExtensions()) {
        router.sendEvent(extension.id, 'tabs.onMoved', tab.id, {
          windowId: targetWindowId,
          fromIndex: fromIndex === -1 ? toIndex : fromIndex,
          toIndex,
        })
      }
    }
    return isArrayInput ? results : results[0]
  })

  handle('tabs.discard', async (_event, rawTabId) => {
    const active = store.getActiveTabOfCurrentWindow()
    let target: WebContents | undefined
    if (rawTabId !== undefined && rawTabId !== null) {
      target = resolveTab(rawTabId)
      if (active && target.id === active.id) {
        throw new Error('Cannot discard the active tab.')
      }
    } else {
      target = [...(store.tabs ?? [])].find(
        (tab) =>
          !tab.isDestroyed() &&
          isSameSessionTab(tab) &&
          tab.id !== active?.id &&
          !discardedTabIds.has(tab.id) &&
          parseWebUrl(tab.getURL()) !== undefined,
      )
      if (!target) return undefined
    }
    await ctx.host?.discardTab?.(ctx.profileId, target)
    discardedTabIds.add(target.id)
    notifyTabUpdated(target)
    return { ...ctx.api.tabs.getTabDetails(target), discarded: true }
  })

  // ---------------------------------------------------------------------------
  // 3. sidePanel
  // ---------------------------------------------------------------------------
  const sidePanels = new Map<string, SidePanelExtensionState>()

  const getSidePanelState = (extensionId: string): SidePanelExtensionState => {
    let state = sidePanels.get(extensionId)
    if (!state) {
      state = {
        defaultOptions: {},
        tabOptions: new Map(),
        openPanelOnActionClick: false,
      }
      sidePanels.set(extensionId, state)
    }
    return state
  }

  const computeSidePanelOptions = (extensionId: string, tabId?: number) => {
    const ext = getLoadedExtension(extensionId)
    const manifestDefaultPath = getManifestSidePanelPath(ext)
    const state = sidePanels.get(extensionId)
    const tabOverride = tabId !== undefined ? state?.tabOptions.get(tabId) : undefined
    const path = tabOverride?.path ?? state?.defaultOptions.path ?? manifestDefaultPath
    const enabled = tabOverride?.enabled ?? state?.defaultOptions.enabled ?? true
    return {
      ...(tabId !== undefined ? { tabId } : {}),
      ...(path !== undefined ? { path } : {}),
      enabled,
    }
  }

  const openExtensionSidePanel = async (
    extensionId: string,
    target: { tabId?: number; windowId?: number },
  ) => {
    const ext = getLoadedExtension(extensionId)
    if (!ext || !allowed({ extension: ext }, 'sidePanel')) {
      throw new Error('sidePanel.open requires the sidePanel permission.')
    }
    let resolvedTab: WebContents | undefined
    let resolvedWindowId = target.windowId
    if (target.tabId !== undefined) {
      resolvedTab = resolveTab(target.tabId)
      const tabWindowId = getTabWindowId(resolvedTab)
      if (resolvedWindowId !== undefined && resolvedWindowId !== WINDOW_ID_CURRENT) {
        if (tabWindowId !== WINDOW_ID_NONE && resolvedWindowId !== tabWindowId) {
          throw new Error('Specified tab does not belong to the specified window.')
        }
      } else {
        resolvedWindowId = tabWindowId
      }
    } else if (resolvedWindowId !== undefined) {
      if (resolvedWindowId === WINDOW_ID_NONE) {
        throw new Error('No browser window is available to open the side panel.')
      }
      if (resolvedWindowId === WINDOW_ID_CURRENT) {
        resolvedTab = store.getActiveTabOfCurrentWindow()
        resolvedWindowId = resolvedTab ? getTabWindowId(resolvedTab) : WINDOW_ID_NONE
      } else {
        const win = store.getWindowById(resolvedWindowId)
        if (!win) throw new Error(`No window with id: ${resolvedWindowId}.`)
        resolvedTab = store.getActiveTabFromWindow(win)
      }
    }
    if (resolvedTab && (resolvedTab.isDestroyed() || !isSameSessionTab(resolvedTab))) {
      throw new Error('No active browser tab is available.')
    }
    const effective = computeSidePanelOptions(extensionId, resolvedTab?.id)
    if (!effective.enabled || !effective.path) {
      throw new Error('No active side panel is available for this tab.')
    }
    const normalized = normalizeExtensionPanelPath(extensionId, effective.path)
    if (!allowed({ extension: ext }, 'sidePanel')) {
      throw new Error('sidePanel permission was removed.')
    }
    if (ctx.host?.openSidePanel) {
      await ctx.host.openSidePanel({
        profileId: ctx.profileId,
        extensionId,
        ...(resolvedTab ? { tabId: resolvedTab.id } : {}),
        ...(resolvedWindowId !== undefined && resolvedWindowId !== WINDOW_ID_NONE
          ? { windowId: resolvedWindowId }
          : {}),
        url: normalized.url,
        path: normalized.path,
      })
      return
    }
    await store.createTab({ url: normalized.url, active: true })
  }

  handle(
    'sidePanel.setOptions',
    (event, rawOptions) => {
      const options = parse(sidePanelSetOptionsSchema)(rawOptions)
      const normalizedPath =
        options.path !== undefined
          ? normalizeExtensionPanelPath(event.extension.id, options.path).path
          : undefined
      const state = getSidePanelState(event.extension.id)
      if (options.tabId !== undefined) {
        const tab = resolveTab(options.tabId)
        const current = state.tabOptions.get(tab.id) ?? {}
        state.tabOptions.set(tab.id, {
          ...current,
          ...(normalizedPath !== undefined ? { path: normalizedPath } : {}),
          ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
        })
      } else {
        state.defaultOptions = {
          ...state.defaultOptions,
          ...(normalizedPath !== undefined ? { path: normalizedPath } : {}),
          ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
        }
      }
    },
    'sidePanel',
  )

  handle(
    'sidePanel.getOptions',
    (event, rawOptions) => {
      const options = parse(sidePanelGetOptionsSchema)(rawOptions ?? {})
      if (options.tabId !== undefined) resolveTab(options.tabId)
      return computeSidePanelOptions(event.extension.id, options.tabId)
    },
    'sidePanel',
  )

  handle(
    'sidePanel.setPanelBehavior',
    (event, rawBehavior) => {
      const behavior = parse(sidePanelBehaviorSchema)(rawBehavior)
      const state = getSidePanelState(event.extension.id)
      if (behavior.openPanelOnActionClick !== undefined) {
        state.openPanelOnActionClick = behavior.openPanelOnActionClick
      }
    },
    'sidePanel',
  )

  handle(
    'sidePanel.getPanelBehavior',
    (event) => ({
      openPanelOnActionClick: sidePanels.get(event.extension.id)?.openPanelOnActionClick ?? false,
    }),
    'sidePanel',
  )

  handle(
    'sidePanel.open',
    async (event, rawOptions) => {
      const options = parse(sidePanelOpenSchema)(rawOptions)
      if (options.tabId === undefined && options.windowId === undefined) {
        throw new Error('sidePanel.open requires either tabId or windowId.')
      }
      await openExtensionSidePanel(event.extension.id, options)
    },
    'sidePanel',
  )

  // ---------------------------------------------------------------------------
  // 4. pageCapture.saveAsMHTML
  // ---------------------------------------------------------------------------
  handle(
    'pageCapture.saveAsMHTML',
    async (event, rawDetails) => {
      const details = parse(pageCaptureSchema)(rawDetails)
      const tab = resolveTab(details.tabId)
      if (!parseWebUrl(tab.getURL())) {
        throw new Error('Only web pages can be captured as MHTML.')
      }
      if (typeof tab.savePage !== 'function') {
        throw new Error('MHTML page capture is unavailable for this tab.')
      }
      const directory = await mkdtemp(join(tmpdir(), 'dovo-page-capture-'))
      const target = join(directory, 'page.mhtml')
      try {
        await tab.savePage(target, 'MHTML')
        if (!allowed(event, 'pageCapture')) {
          throw new Error('pageCapture permission was removed.')
        }
        if (tab.isDestroyed() || !parseWebUrl(tab.getURL())) {
          throw new Error('Only web pages can be captured as MHTML.')
        }
        const info = await stat(target)
        if (info.size > MAX_MHTML_BYTES) {
          throw new Error('Captured MHTML exceeds the maximum allowed size.')
        }
        const data = await readFile(target)
        return {
          base64: data.toString('base64'),
          mimeType: 'multipart/related',
        }
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
    'pageCapture',
  )

  // ---------------------------------------------------------------------------
  // 5. omnibox (manifest omnibox.keyword)
  // ---------------------------------------------------------------------------
  const defaultSuggestions = new Map<string, string>()
  const pendingOmniboxQueries = new Map<string, PendingOmniboxQuery>()
  let omniboxRequestCounter = 0

  const findOmniboxExtension = (keyword: string) => {
    const normalized = keyword.trim()
    if (!normalized) return undefined
    return ctx.session.extensions
      .getAllExtensions()
      .find((ext) => getOmniboxKeyword(ext) === normalized)
  }

  handle('omnibox.setDefaultSuggestion', (event, rawSuggestion) => {
    const ext = getLoadedExtension(event.extension.id)
    if (!getOmniboxKeyword(ext)) {
      throw new Error('omnibox requires an omnibox.keyword entry in manifest.json.')
    }
    const suggestion = parse(omniboxDefaultSuggestionSchema)(rawSuggestion)
    defaultSuggestions.set(
      event.extension.id,
      suggestion.description.slice(0, MAX_OMNIBOX_TEXT_LENGTH),
    )
  })

  handle('omnibox._respond', (event, rawRequestId, rawSuggestions) => {
    const requestId = parse(Schema.String)(rawRequestId)
    const pending = pendingOmniboxQueries.get(requestId)
    if (!pending || pending.extensionId !== event.extension.id) return false
    const list = parse(Schema.Array(omniboxSuggestResultSchema))(rawSuggestions)
      .slice(0, MAX_OMNIBOX_SUGGESTIONS)
      .map((item) => ({
        content: item.content.slice(0, MAX_OMNIBOX_TEXT_LENGTH),
        description: item.description.slice(0, MAX_OMNIBOX_TEXT_LENGTH),
        ...(item.deletable !== undefined ? { deletable: item.deletable } : {}),
      }))
    pendingOmniboxQueries.delete(requestId)
    clearTimeout(pending.timer)
    pending.resolve(list)
    return true
  })

  const clearPendingOmniboxFor = (extensionId: string) => {
    for (const [id, pending] of pendingOmniboxQueries) {
      if (pending.extensionId === extensionId) {
        pendingOmniboxQueries.delete(id)
        clearTimeout(pending.timer)
        pending.resolve([])
      }
    }
  }

  const omnibox = {
    keywords: (): ExtensionOmniboxKeyword[] => {
      const result: ExtensionOmniboxKeyword[] = []
      for (const ext of ctx.session.extensions.getAllExtensions()) {
        const keyword = getOmniboxKeyword(ext)
        if (!keyword) continue
        const defaultSuggestion = defaultSuggestions.get(ext.id)
        result.push({
          extensionId: ext.id,
          keyword,
          name: ext.name,
          ...(defaultSuggestion !== undefined ? { defaultSuggestion } : {}),
        })
      }
      return result
    },
    getDefaultSuggestion: (keyword: string) => {
      const ext = findOmniboxExtension(keyword)
      return ext ? defaultSuggestions.get(ext.id) : undefined
    },
    startInput: (keyword: string) => {
      const ext = findOmniboxExtension(keyword)
      if (!ext) return false
      router.sendEvent(ext.id, 'omnibox.onInputStarted')
      return true
    },
    changeInput: (
      keyword: string,
      text: string,
      timeoutMs = DEFAULT_OMNIBOX_TIMEOUT_MS,
    ): Promise<ExtensionOmniboxSuggestion[]> => {
      const ext = findOmniboxExtension(keyword)
      if (!ext) return Promise.resolve([])
      const requestId = `omnibox-${++omniboxRequestCounter}`
      return new Promise<ExtensionOmniboxSuggestion[]>((resolve) => {
        const timer = setTimeout(
          () => {
            if (pendingOmniboxQueries.delete(requestId)) resolve([])
          },
          Math.max(50, Math.min(timeoutMs, 10_000)),
        )
        timer.unref?.()
        pendingOmniboxQueries.set(requestId, { extensionId: ext.id, resolve, timer })
        router.sendEvent(ext.id, 'omnibox.onInputChanged', requestId, text)
      })
    },
    enterInput: (
      keyword: string,
      text: string,
      disposition: ExtensionOmniboxDisposition = 'currentTab',
    ) => {
      const ext = findOmniboxExtension(keyword)
      if (!ext) return false
      clearPendingOmniboxFor(ext.id)
      router.sendEvent(ext.id, 'omnibox.onInputEntered', text, disposition)
      return true
    },
    cancelInput: (keyword: string) => {
      const ext = findOmniboxExtension(keyword)
      if (!ext) return false
      clearPendingOmniboxFor(ext.id)
      router.sendEvent(ext.id, 'omnibox.onInputCancelled')
      return true
    },
    deleteSuggestion: (keyword: string, text: string) => {
      const ext = findOmniboxExtension(keyword)
      if (!ext) return false
      router.sendEvent(ext.id, 'omnibox.onDeleteSuggestion', text)
      return true
    },
  }

  // ---------------------------------------------------------------------------
  // 6. i18n, sessions.getDevices, management.getPermissionWarningsByManifest,
  //    power.reportActivity, extension.isAllowed*
  // ---------------------------------------------------------------------------
  handle('i18n.getAcceptLanguages', () => readProfileAcceptLanguages(ctx.profileId))
  handle('i18n.detectLanguage', (_event, rawText) =>
    detectTextLanguage(parse(Schema.String)(rawText)),
  )
  handle(
    'sessions.getDevices',
    (_event, rawFilter) => {
      if (rawFilter !== undefined && rawFilter !== null) {
        parse(
          Schema.Struct({
            maxResults: Schema.optional(
              nonnegativeInt.pipe(Schema.check(Schema.isLessThanOrEqualTo(25))),
            ),
          }),
        )(rawFilter)
      }
      return []
    },
    'sessions',
  )
  handle('management.getPermissionWarningsByManifest', (_event, rawManifestStr) => {
    const manifestStr = parse(Schema.String)(rawManifestStr)
    if (Buffer.byteLength(manifestStr, 'utf8') > MAX_MANIFEST_TEXT_BYTES) {
      throw new Error('Manifest string exceeds maximum allowed size.')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(manifestStr)
    } catch {
      throw new Error('Invalid manifest JSON.')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Manifest must be a JSON object.')
    }
    const readStringArray = (key: string) => {
      const value = Reflect.get(parsed, key)
      return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : []
    }
    return [...new Set([...readStringArray('permissions'), ...readStringArray('host_permissions')])]
  })
  handle('power.reportActivity', () => undefined, 'power')
  handle('extension.isAllowedIncognitoAccess', () => false)
  handle('extension.isAllowedFileSchemeAccess', () => false)

  // ---------------------------------------------------------------------------
  // 7. Cookie permission + host-origin boundary enforcement
  // ---------------------------------------------------------------------------
  const sessionCookies = ctx.session.cookies
  const requireCookieUrlAccess = (event: ExtensionEvent, rawUrl: string) => {
    const parsed = parseWebUrl(rawUrl)
    if (!parsed) throw new Error('Cookies API supports http and https URLs only.')
    const origin = `${parsed.origin}/`
    if (!hasHostAccessToOrigin(event, origin)) {
      throw new Error(`No host permissions for cookies at url: ${parsed.origin}.`)
    }
    return parsed
  }

  if (sessionCookies) {
    handle(
      'cookies.get',
      async (event, rawDetails) => {
        const details = parse(cookieUrlDetailsSchema)(rawDetails)
        requireCookieUrlAccess(event, details.url)
        const list = await sessionCookies.get({ url: details.url, name: details.name })
        if (!allowed(event, 'cookies')) throw new Error('cookies permission was removed.')
        requireCookieUrlAccess(event, details.url)
        return list.length > 0 ? normalizeCookie(list[0]!) : null
      },
      'cookies',
    )

    handle(
      'cookies.getAll',
      async (event, rawDetails) => {
        const details = parse(cookieGetAllSchema)(rawDetails ?? {})
        if (details.url !== undefined) requireCookieUrlAccess(event, details.url)
        const filter: Electron.CookiesGetFilter = {}
        if (details.url !== undefined) filter.url = details.url
        if (details.name !== undefined) filter.name = details.name
        if (details.domain !== undefined) filter.domain = details.domain
        if (details.path !== undefined) filter.path = details.path
        if (details.secure !== undefined) filter.secure = details.secure
        if (details.session !== undefined) filter.session = details.session
        const list = await sessionCookies.get(filter)
        if (!allowed(event, 'cookies')) throw new Error('cookies permission was removed.')
        return list
          .filter((cookie) =>
            details.url !== undefined
              ? hasHostAccessToOrigin(event, `${parseWebUrl(details.url)!.origin}/`)
              : hasHostAccessToCookie(event, cookie.domain, cookie.secure),
          )
          .map(normalizeCookie)
      },
      'cookies',
    )

    handle(
      'cookies.set',
      async (event, rawDetails) => {
        const details = parse(cookieSetSchema)(rawDetails)
        const parsed = requireCookieUrlAccess(event, details.url)
        if (details.domain !== undefined) {
          if (!hasHostAccessToCookie(event, details.domain, details.secure)) {
            throw new Error(`No host permissions for cookie domain: ${details.domain}.`)
          }
        }
        await sessionCookies.set(details as Electron.CookiesSetDetails)
        if (!allowed(event, 'cookies')) throw new Error('cookies permission was removed.')
        const list = await sessionCookies.get({
          url: parsed.href,
          ...(details.name !== undefined ? { name: details.name } : {}),
        })
        return list.length > 0 ? normalizeCookie(list[0]!) : null
      },
      'cookies',
    )

    handle(
      'cookies.remove',
      async (event, rawDetails) => {
        const details = parse(cookieUrlDetailsSchema)(rawDetails)
        requireCookieUrlAccess(event, details.url)
        try {
          await sessionCookies.remove(details.url, details.name)
        } catch {
          return null
        }
        return { url: details.url, name: details.name, storeId: details.storeId ?? '0' }
      },
      'cookies',
    )

    handle(
      'cookies.getAllCookieStores',
      () => {
        const tabIds = [...(store.tabs ?? [])]
          .filter((tab) => !tab.isDestroyed() && isSameSessionTab(tab))
          .map((tab) => tab.id)
        return [{ id: '0', tabIds }]
      },
      'cookies',
    )
  }

  // Replace electron-chrome-extensions' unfiltered cookies.onChanged broadcast with
  // permission- and host-origin-scoped delivery.
  const onCookieChanged = (
    _electronEvent: unknown,
    cookie: Electron.Cookie,
    cause: string,
    removed: boolean,
  ) => {
    const changeInfo = {
      cause: onChangedCauseMap[cause] ?? cause,
      cookie: normalizeCookie(cookie),
      removed,
    }
    for (const extension of ctx.session.extensions.getAllExtensions()) {
      const event = { extension }
      if (allowed(event, 'cookies') && hasHostAccessToCookie(event, cookie.domain, cookie.secure)) {
        router.sendEvent(extension.id, 'cookies.onChanged', changeInfo)
      }
    }
  }
  if (sessionCookies && typeof sessionCookies.on === 'function') {
    if (ctx.api.cookies?.onChanged && typeof sessionCookies.removeListener === 'function') {
      sessionCookies.removeListener('changed', ctx.api.cookies.onChanged)
    }
    sessionCookies.on('changed', onCookieChanged)
  }

  return {
    omnibox,
    tabGroups: (): ExtensionTabGroupSummary[] =>
      [...groups.values()].map((g) => ({ ...serializeGroup(g), tabIds: [...g.tabIds] })),
    sidePanelOptions: (extensionId: string, tabId?: number) =>
      computeSidePanelOptions(extensionId, tabId),
    openSidePanelOnActionClick: async (extensionId: string, tabId: number): Promise<boolean> => {
      const ext = getLoadedExtension(extensionId)
      if (!ext || !allowed({ extension: ext }, 'sidePanel')) return false
      if (!sidePanels.get(extensionId)?.openPanelOnActionClick) return false
      const effective = computeSidePanelOptions(extensionId, tabId)
      if (!effective.enabled || !effective.path) return false
      await openExtensionSidePanel(extensionId, { tabId })
      return true
    },
    assignTabDetails: (details: Record<string, unknown>, tab: WebContents) => {
      details.groupId = tabGroupByTabId.get(tab.id) ?? TAB_GROUP_ID_NONE
      details.discarded = discardedTabIds.has(tab.id)
      const windowId = getTabWindowId(tab)
      if (windowId !== WINDOW_ID_NONE) {
        const order = tabOrderByWindow.get(windowId)
        const idx = order?.indexOf(tab.id) ?? -1
        if (idx >= 0) details.index = idx
      }
    },
    attachTab: (contents: WebContents) => {
      const onStartLoading = () => {
        if (discardedTabIds.delete(contents.id)) notifyTabUpdated(contents)
      }
      if (typeof contents.on === 'function') {
        contents.on('did-start-loading', onStartLoading)
        tabLoadListeners.set(contents, onStartLoading)
      }
    },
    selectTab: (contents: WebContents) => {
      if (discardedTabIds.delete(contents.id)) notifyTabUpdated(contents)
    },
    removeTab: (contents: WebContents) => {
      const listener = tabLoadListeners.get(contents)
      if (listener && typeof contents.removeListener === 'function' && !contents.isDestroyed()) {
        contents.removeListener('did-start-loading', listener)
      }
      tabLoadListeners.delete(contents)
      discardedTabIds.delete(contents.id)
      detachTabFromGroup(contents.id)
      for (const state of sidePanels.values()) state.tabOptions.delete(contents.id)
      for (const order of tabOrderByWindow.values()) {
        const idx = order.indexOf(contents.id)
        if (idx >= 0) order.splice(idx, 1)
      }
    },
    close: (extensionId: string) => {
      sidePanels.delete(extensionId)
      defaultSuggestions.delete(extensionId)
      clearPendingOmniboxFor(extensionId)
    },
    dispose: () => {
      if (sessionCookies && typeof sessionCookies.removeListener === 'function') {
        sessionCookies.removeListener('changed', onCookieChanged)
      }
      for (const pending of pendingOmniboxQueries.values()) {
        clearTimeout(pending.timer)
        pending.resolve([])
      }
      pendingOmniboxQueries.clear()
      defaultSuggestions.clear()
      sidePanels.clear()
      groups.clear()
      tabGroupByTabId.clear()
      discardedTabIds.clear()
      tabOrderByWindow.clear()
    },
  }
}

// Pass the IPC functions directly. Electron globals exposed by a preload cannot be removed.
const preloadBridgeSetup = `'use strict'
;(() => {
  const { contextBridge, ipcRenderer } = require('electron')
  const dovoIsExtensionContext =
    process.type === 'service-worker' ||
    (typeof location === 'object' &&
      typeof location.href === 'string' &&
      location.href.startsWith('chrome-extension://'))
  if (!dovoIsExtensionContext) return
  const eventDispatchers = new Map()
  const bridge = {
    invoke: (extensionId, fnName, ...args) =>
      ipcRenderer.invoke('crx-msg', extensionId, fnName, ...args),
    subscribe: (extensionId, eventName, dispatch) => {
      if (eventDispatchers.has(eventName)) return
      const listener = (_event, ...args) => dispatch(...args)
      eventDispatchers.set(eventName, listener)
      ipcRenderer.addListener('crx-' + eventName, listener)
      ipcRenderer.send('crx-add-listener', extensionId, eventName)
    },
    unsubscribe: (extensionId, eventName) => {
      const listener = eventDispatchers.get(eventName)
      if (!listener) return
      eventDispatchers.delete(eventName)
      ipcRenderer.removeListener('crx-' + eventName, listener)
      ipcRenderer.send('crx-remove-listener', extensionId, eventName)
    },
  }
  const runInMainWorld = (func) => {
    if (!process.contextIsolated) return func(bridge)
    contextBridge.executeInMainWorld({ func, args: [bridge] })
  }
`

/**
 * Preload registered BEFORE electron-chrome-extensions so new top-level `chrome.*`
 * namespaces (`tabGroups`, `sidePanel`, `pageCapture`, `omnibox`) exist before
 * `chrome-extension-api.preload.js` calls `Object.freeze(chrome)`.
 */
export function buildExtensionApisPrePreload(): string {
  return `${preloadBridgeSetup}
  runInMainWorld((bridge) => {
    if (!bridge || !globalThis.chrome) return
    const chrome = globalThis.chrome
    const extensionId = chrome.runtime?.id
    if (!extensionId) return

    const invokeAPI = (name, transform) => (...args) => {
      const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined
      const promise = bridge.invoke(extensionId, name, ...args).then((value) =>
        transform ? transform(value) : value,
      )
      if (!callback) return promise
      promise.then(
        (result) => callback(result),
        (error) => {
          const previous = Object.getOwnPropertyDescriptor(chrome.runtime, 'lastError')
          Object.defineProperty(chrome.runtime, 'lastError', {
            configurable: true,
            value: { message: error?.message || 'Extension API request failed.' },
          })
          try {
            callback()
          } finally {
            if (previous) Object.defineProperty(chrome.runtime, 'lastError', previous)
            else delete chrome.runtime.lastError
          }
        },
      )
    }

    class DovoExtensionEvent {
      constructor(name, mapArgs) {
        this.name = name
        this.mapArgs = mapArgs
        this.listeners = new Set()
      }
      addListener(callback) {
        if (typeof callback !== 'function' || this.listeners.has(callback)) return
        const wasEmpty = this.listeners.size === 0
        this.listeners.add(callback)
        if (wasEmpty) {
          bridge.subscribe(extensionId, this.name, (...rawArgs) => {
            const args = this.mapArgs ? this.mapArgs(...rawArgs) : rawArgs
            for (const listener of [...this.listeners]) {
              try {
                listener(...args)
              } catch (err) {
                console.error(err)
              }
            }
          })
        }
      }
      removeListener(callback) {
        if (!this.listeners.delete(callback)) return
        if (this.listeners.size === 0) bridge.unsubscribe(extensionId, this.name)
      }
      hasListener(callback) {
        return this.listeners.has(callback)
      }
      hasListeners() {
        return this.listeners.size > 0
      }
    }

    const defineNamespace = (name, value) => {
      if (chrome[name]) return
      Object.defineProperty(chrome, name, {
        value,
        enumerable: true,
        configurable: true,
      })
    }

    defineNamespace('tabGroups', {
      TAB_GROUP_ID_NONE: -1,
      Color: {
        GREY: 'grey',
        BLUE: 'blue',
        RED: 'red',
        YELLOW: 'yellow',
        GREEN: 'green',
        PINK: 'pink',
        PURPLE: 'purple',
        CYAN: 'cyan',
        ORANGE: 'orange',
      },
      get: invokeAPI('tabGroups.get'),
      query: invokeAPI('tabGroups.query'),
      update: invokeAPI('tabGroups.update'),
      move: invokeAPI('tabGroups.move'),
      onCreated: new DovoExtensionEvent('tabGroups.onCreated'),
      onUpdated: new DovoExtensionEvent('tabGroups.onUpdated'),
      onMoved: new DovoExtensionEvent('tabGroups.onMoved'),
      onRemoved: new DovoExtensionEvent('tabGroups.onRemoved'),
    })

    defineNamespace('sidePanel', {
      setOptions: invokeAPI('sidePanel.setOptions'),
      getOptions: invokeAPI('sidePanel.getOptions'),
      setPanelBehavior: invokeAPI('sidePanel.setPanelBehavior'),
      getPanelBehavior: invokeAPI('sidePanel.getPanelBehavior'),
      open: invokeAPI('sidePanel.open'),
    })

    defineNamespace('pageCapture', {
      saveAsMHTML: invokeAPI('pageCapture.saveAsMHTML', (payload) => {
        if (!payload || typeof payload.base64 !== 'string') return undefined
        const binary = atob(payload.base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return new Blob([bytes], { type: payload.mimeType || 'multipart/related' })
      }),
    })

    defineNamespace('omnibox', {
      setDefaultSuggestion: invokeAPI('omnibox.setDefaultSuggestion'),
      onInputStarted: new DovoExtensionEvent('omnibox.onInputStarted'),
      onInputChanged: new DovoExtensionEvent('omnibox.onInputChanged', (requestId, text) => {
        let responded = false
        const suggest = (results) => {
          if (responded) return
          responded = true
          bridge.invoke(extensionId, 'omnibox._respond', requestId, Array.isArray(results) ? results : []).catch(() => {})
        }
        return [text, suggest]
      }),
      onInputEntered: new DovoExtensionEvent('omnibox.onInputEntered'),
      onInputCancelled: new DovoExtensionEvent('omnibox.onInputCancelled'),
      onDeleteSuggestion: new DovoExtensionEvent('omnibox.onDeleteSuggestion'),
    })
  })
})()
`
}

/**
 * Preload registered AFTER electron-chrome-extensions to augment existing unfrozen
 * namespaces (`tabs`, `browsingData`, `sessions`, `management`, `power`, `i18n`)
 * and alias `globalThis.browser = globalThis.chrome`.
 */
export function buildExtensionApisPostPreload(): string {
  return `${preloadBridgeSetup}
  runInMainWorld((bridge) => {
    if (!globalThis.chrome) return
    const chrome = globalThis.chrome
    // Alias globalThis.browser to globalThis.chrome first so extensions like 1Password and
    // Proton Pass always see electron-chrome-extensions' patched APIs on browser.*.
    if (globalThis.browser !== chrome) {
      Object.defineProperty(globalThis, 'browser', {
        value: chrome,
        configurable: true,
        writable: true,
      })
    }
    if (!bridge) return
    const extensionId = chrome.runtime?.id

    if (extensionId) {
      const invokeAPI = (name) => (...args) => {
        const callback = typeof args[args.length - 1] === 'function' ? args.pop() : undefined
        const promise = bridge.invoke(extensionId, name, ...args)
        if (!callback) return promise
        promise.then(
          (result) => callback(result),
          (error) => {
            const previous = Object.getOwnPropertyDescriptor(chrome.runtime, 'lastError')
            Object.defineProperty(chrome.runtime, 'lastError', {
              configurable: true,
              value: { message: error?.message || 'Extension API request failed.' },
            })
            try {
              callback()
            } finally {
              if (previous) Object.defineProperty(chrome.runtime, 'lastError', previous)
              else delete chrome.runtime.lastError
            }
          },
        )
      }

      class DovoExtensionEvent {
        constructor(name) {
          this.name = name
          this.listeners = new Set()
        }
        addListener(callback) {
          if (typeof callback !== 'function' || this.listeners.has(callback)) return
          const wasEmpty = this.listeners.size === 0
          this.listeners.add(callback)
          if (wasEmpty) {
            bridge.subscribe(extensionId, this.name, (...args) => {
              for (const listener of [...this.listeners]) {
                try {
                  listener(...args)
                } catch (err) {
                  console.error(err)
                }
              }
            })
          }
        }
        removeListener(callback) {
          if (!this.listeners.delete(callback)) return
          if (this.listeners.size === 0) bridge.unsubscribe(extensionId, this.name)
        }
        hasListener(callback) {
          return this.listeners.has(callback)
        }
        hasListeners() {
          return this.listeners.size > 0
        }
      }

      const patchNamespace = (target, additions) => {
        if (!target || typeof target !== 'object' || Object.isFrozen(target)) return
        for (const [key, value] of Object.entries(additions)) {
          if (target[key] === undefined) target[key] = value
        }
      }

      patchNamespace(chrome.tabs, {
        group: invokeAPI('tabs.group'),
        ungroup: invokeAPI('tabs.ungroup'),
        move: invokeAPI('tabs.move'),
        discard: invokeAPI('tabs.discard'),
        onZoomChange: new DovoExtensionEvent('tabs.onZoomChange'),
        onMoved: new DovoExtensionEvent('tabs.onMoved'),
      })

      patchNamespace(chrome.browsingData, {
        removeIndexedDB: invokeAPI('browsingData.removeIndexedDB'),
        removeServiceWorkers: invokeAPI('browsingData.removeServiceWorkers'),
        removeCacheStorage: invokeAPI('browsingData.removeCacheStorage'),
        removeDownloads: invokeAPI('browsingData.removeDownloads'),
      })

      patchNamespace(chrome.sessions, {
        getDevices: invokeAPI('sessions.getDevices'),
      })

      patchNamespace(chrome.management, {
        getPermissionWarningsByManifest: invokeAPI('management.getPermissionWarningsByManifest'),
      })

      patchNamespace(chrome.power, {
        reportActivity: invokeAPI('power.reportActivity'),
      })

      if (chrome.i18n && typeof chrome.i18n === 'object' && !Object.isFrozen(chrome.i18n)) {
        if (chrome.i18n.detectLanguage === undefined) {
          chrome.i18n.detectLanguage = invokeAPI('i18n.detectLanguage')
        }
        chrome.i18n.getAcceptLanguages = invokeAPI('i18n.getAcceptLanguages')
      }
    }
  })
})()
`
}
