import {
  decodeResult,
  browserTabLifecycleFields,
  type BrowserTabLifecycle,
  type BrowserStorageBridge,
  type BrowserStorageBookmarkRecord,
  type BrowserStorageFullSnapshot,
  type BrowserStorageTabRecord,
  type BrowserStorageTieredSnapshot,
} from '@dovo/protocol'
import { Schema } from 'effect'

function defaultBrowserStorageBridge(): BrowserStorageBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const bridge = (window as unknown as { dovo?: { browserStorage?: BrowserStorageBridge } }).dovo
    ?.browserStorage
  return typeof bridge === 'function' ? bridge : undefined
}

function toStoredTab(
  tab: BrowserTab,
  windowId: string,
  position: number,
  now = Date.now(),
): BrowserStorageTabRecord {
  return {
    id: tab.id,
    windowId,
    position,
    url: tab.url,
    title: tab.title,
    kind: tab.kind,
    profileId: tab.profileId,
    runtimeId: tab.runtimeId,
    folder: tab.folder,
    favicon: tab.favicon,
    homeUrl: tab.homeUrl,
    pinned: tab.pinned,
    visitedAt: tab.visitedAt,
    updatedAt: now,
    payloadJson: JSON.stringify(tab),
  }
}

function fromStoredTab(record: BrowserStorageTabRecord): BrowserTab | null {
  if (record.payloadJson) {
    try {
      const parsed = decodeResult(tabSchema, JSON.parse(record.payloadJson))
      if (parsed.success) return { ...parsed.data }
    } catch {
      /* Fall back to column fields below. */
    }
  }
  const parsed = decodeResult(tabSchema, {
    id: record.id,
    url: record.url,
    title: record.title,
    kind: record.kind ?? 'web',
    profileId: record.profileId ?? 'default',
    ...(record.runtimeId ? { runtimeId: record.runtimeId } : {}),
    ...(record.folder ? { folder: record.folder } : {}),
    ...(record.favicon ? { favicon: record.favicon } : {}),
    ...(record.homeUrl ? { homeUrl: record.homeUrl } : {}),
    ...(record.pinned ? { pinned: true } : {}),
    ...(record.visitedAt !== undefined ? { visitedAt: record.visitedAt } : {}),
  })
  return parsed.success ? { ...parsed.data } : null
}

function toStoredBookmark(
  tab: BrowserTab,
  position: number,
  now = Date.now(),
): BrowserStorageBookmarkRecord {
  return {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    folder: tab.folder,
    favicon: tab.favicon,
    position,
    updatedAt: now,
    payloadJson: JSON.stringify(tab),
  }
}

function fromStoredBookmark(record: BrowserStorageBookmarkRecord): BrowserTab | null {
  if (record.payloadJson) {
    try {
      const parsed = decodeResult(tabSchema, JSON.parse(record.payloadJson))
      if (parsed.success) return { ...parsed.data }
    } catch {
      /* Fall back to column fields below. */
    }
  }
  const parsed = decodeResult(tabSchema, {
    id: record.id,
    url: record.url,
    title: record.title,
    kind: 'web',
    profileId: 'default',
    ...(record.folder ? { folder: record.folder } : {}),
    ...(record.favicon ? { favicon: record.favicon } : {}),
  })
  return parsed.success ? { ...parsed.data } : null
}

export type BrowserTab = BrowserTabLifecycle & {
  id: string
  url: string
  title: string
  kind: 'web' | 'remote'
  profileId: string
  runtimeId?: string
  /** Originating remote target ID (`desktop:<id>`, `workspace:<id>`, `studio-browser:...`). */
  remoteTargetId?: string
  folder?: string
  favicon?: string
  visitedAt?: number
  pinned?: boolean
  /** Native key of the live page in another window; retain this pinned slot on reload. */
  detached?: string
  /** A moved page retains its native identity when this renderer reloads. */
  nativeKey?: string
  /** New-page request waiting for a window destination. */
  pendingWindow?: boolean
  homeUrl?: string
  /** Temporary page opened by a link; promotion keeps this exact page identity. */
  previewOf?: string
  thread?: { id: string; runtimeId: string | null }
  threadPanelOpen?: boolean
}
const tabSchema = Schema.Struct({
  ...browserTabLifecycleFields,
  id: Schema.String,
  url: Schema.String,
  title: Schema.String,
  kind: Schema.Literals(['web', 'remote']),
  profileId: Schema.String,
  runtimeId: Schema.optional(Schema.String),
  remoteTargetId: Schema.optional(Schema.String),
  folder: Schema.optional(Schema.String),
  favicon: Schema.optional(Schema.String),
  visitedAt: Schema.optional(Schema.Number),
  pinned: Schema.optional(Schema.Boolean),
  detached: Schema.optional(Schema.String),
  nativeKey: Schema.optional(Schema.String),
  pendingWindow: Schema.optional(Schema.Boolean),
  homeUrl: Schema.optional(Schema.String),
  threadPanelOpen: Schema.optional(Schema.Boolean),
  thread: Schema.optional(
    Schema.Struct({ id: Schema.String, runtimeId: Schema.NullOr(Schema.String) }),
  ),
})
const schema = Schema.Struct({
  active: Schema.String,
  tabs: Schema.Array(tabSchema),
  bookmarks: Schema.optional(Schema.Array(tabSchema)),
  closed: Schema.optional(Schema.Array(tabSchema)),
  visits: Schema.optional(Schema.Array(tabSchema)),
})
export type BrowserTabs = {
  tabs: BrowserTab[]
  active: string
  bookmarks?: BrowserTab[]
  closed?: BrowserTab[]
  visits?: BrowserTab[]
}
const key = 'dovo.shared-browser-tabs.v1'
export const SHARED_BROWSER_LIBRARY_KEY = 'dovo.shared-browser-library.v1'
export type BrowserLibraryState = { bookmarks: BrowserTab[]; visits: BrowserTab[] }
export const bookmarkLimit = 2000
export const visitLimit = 2000
const librarySchema = Schema.Struct({
  bookmarks: Schema.Array(tabSchema),
  visits: Schema.Array(tabSchema),
})
function windowKey(windowId: string) {
  if (windowId === 'main') return key
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(windowId))
    throw new Error('Invalid browser window ID.')
  return `${key}.window.${windowId.toLowerCase()}`
}
function validatedTabs(input: unknown): BrowserTabs {
  const result = decodeResult(schema, input)
  if (
    !result.success ||
    !result.data.tabs.length ||
    (result.data.bookmarks?.length ?? 0) > 100 ||
    (result.data.closed?.length ?? 0) > 20 ||
    (result.data.visits?.length ?? 0) > 200 ||
    result.data.tabs.length > 100 ||
    new Set(result.data.tabs.map((tab) => tab.id)).size !== result.data.tabs.length ||
    !result.data.tabs.some((tab) => tab.id === result.data.active)
  )
    throw new Error('Saved browser tabs could not be restored.')
  const state = result.data
  return {
    active: state.active,
    tabs: state.tabs.map((tab) => ({
      ...tab,
      ...(tab.pinned && !tab.homeUrl && tab.url ? { homeUrl: tab.url } : {}),
    })),
    ...(state.closed ? { closed: state.closed.map((tab) => ({ ...tab })) } : {}),
    ...(state.bookmarks ? { bookmarks: state.bookmarks.map((tab) => ({ ...tab })) } : {}),
    ...(state.visits ? { visits: state.visits.map((tab) => ({ ...tab })) } : {}),
  }
}
function validatedLibrary(input: unknown): BrowserLibraryState {
  const result = decodeResult(librarySchema, input)
  if (
    !result.success ||
    result.data.bookmarks.length > bookmarkLimit ||
    result.data.visits.length > visitLimit
  )
    throw new Error('Saved browser library could not be restored.')
  return {
    bookmarks: result.data.bookmarks.map((tab) => ({ ...tab })),
    visits: result.data.visits.map((tab) => ({ ...tab })),
  }
}
export function readSharedBrowserLibrary(): BrowserLibraryState & { error?: string } {
  try {
    const raw = localStorage.getItem(SHARED_BROWSER_LIBRARY_KEY)
    if (raw !== null && raw !== undefined) return validatedLibrary(JSON.parse(raw))
    const legacy = localStorage.getItem(key)
    if (!legacy) return { bookmarks: [], visits: [] }
    const state = validatedTabs(JSON.parse(legacy))
    const library = { bookmarks: state.bookmarks ?? [], visits: state.visits ?? [] }
    if (state.bookmarks !== undefined || state.visits !== undefined)
      saveSharedBrowserLibrary(library)
    return library
  } catch {
    return { bookmarks: [], visits: [], error: 'Saved browser library could not be restored.' }
  }
}
export function saveSharedBrowserLibrary(
  state: BrowserLibraryState,
  bridge = defaultBrowserStorageBridge(),
) {
  const library = validatedLibrary(state)
  localStorage.setItem(SHARED_BROWSER_LIBRARY_KEY, JSON.stringify(library))
  if (bridge) {
    const now = Date.now()
    void bridge({
      action: 'save-bookmarks',
      bookmarks: library.bookmarks.map((tab, index) => toStoredBookmark(tab, index, now)),
    }).catch(() => {})
  }
}
/** Apply the operation to current storage, including changes made in another window. */
export async function updateSharedBrowserLibrary(
  update: (state: BrowserLibraryState) => BrowserLibraryState,
) {
  const save = () => {
    const latest = readSharedBrowserLibrary()
    if (latest.error) throw new Error(latest.error)
    const next = update(latest)
    saveSharedBrowserLibrary(next)
    return next
  }
  return navigator.locks ? navigator.locks.request(SHARED_BROWSER_LIBRARY_KEY, save) : save()
}
// Extra windows survive reload only; restoring them after app quit is intentionally unsupported.
export function readSharedBrowserTabs(
  windowId = 'main',
  { migrateLibrary = true } = {},
): { state?: BrowserTabs; error?: string } {
  try {
    const storageKey = windowKey(windowId)
    const storage = windowId === 'main' ? localStorage : sessionStorage
    const raw = storage.getItem(storageKey)
    if (!raw) return {}
    const saved = validatedTabs(JSON.parse(raw))
    const state: BrowserTabs = {
      active: saved.active,
      tabs: saved.tabs,
      ...(saved.closed ? { closed: saved.closed } : {}),
    }
    // Migrate before the next tab save removes legacy embedded library fields.
    if (
      migrateLibrary &&
      windowId === 'main' &&
      (saved.bookmarks !== undefined || saved.visits !== undefined)
    ) {
      const library = readSharedBrowserLibrary()
      if (library.error) return { state, error: library.error }
    }
    return { state }
  } catch {
    return { error: 'Saved browser tabs could not be restored. Tabs will remain in this session.' }
  }
}
export function saveSharedBrowserTabs(
  state: BrowserTabs,
  windowId = 'main',
  bridge = defaultBrowserStorageBridge(),
) {
  const storageKey = windowKey(windowId)
  // Explicitly project window state: stale library snapshots must never overwrite shared data.
  const saved = validatedTabs({ active: state.active, tabs: state.tabs, closed: state.closed })
  const storage = windowId === 'main' ? localStorage : sessionStorage
  storage.setItem(storageKey, JSON.stringify(saved))
  if (bridge && windowId === 'main') {
    const now = Date.now()
    void bridge({
      action: 'save-window',
      windowId,
      activeTabId: saved.active,
      tabs: saved.tabs.map((tab, index) => toStoredTab(tab, windowId, index, now)),
      markActiveWindow: true,
    }).catch(() => {})
  }
}

export type HydratedBrowserStorageResult = {
  tabs?: BrowserTabs
  bookmarks?: BrowserTab[]
  migrated: boolean
  recoveredFromCorruption: boolean
}

/**
 * Hydrate browser tabs/bookmarks from desktop SQLite WAL storage when available, or
 * perform a one-time migration from `localStorage` into SQLite on upgrade.
 */
export async function hydrateSharedBrowserStorage(
  windowId = 'main',
  bridge = defaultBrowserStorageBridge(),
): Promise<HydratedBrowserStorageResult> {
  if (!bridge || windowId !== 'main') return { migrated: false, recoveredFromCorruption: false }
  const rawBoot = (await bridge({
    action: 'boot',
    activeWindowId: windowId,
  })) as
    | (BrowserStorageTieredSnapshot & {
        boot?: {
          activeWindow?: { activeTabId: string | null } | null
          tabs?: BrowserStorageTabRecord[]
        }
      })
    | null
  if (!rawBoot || typeof rawBoot !== 'object')
    return { migrated: false, recoveredFromCorruption: false }

  const rawTabs = Array.isArray(rawBoot.tabs)
    ? rawBoot.tabs
    : Array.isArray(rawBoot.boot?.tabs)
      ? rawBoot.boot.tabs
      : []
  const bootActiveTabId = rawBoot.activeTabId ?? rawBoot.boot?.activeWindow?.activeTabId ?? null
  const storedTabs = rawTabs.map(fromStoredTab).filter((tab): tab is BrowserTab => tab !== null)

  if (storedTabs.length > 0) {
    const active =
      bootActiveTabId && storedTabs.some((tab) => tab.id === bootActiveTabId)
        ? bootActiveTabId
        : storedTabs[0]!.id
    const hydratedTabs = validatedTabs({ active, tabs: storedTabs })
    let bookmarks: BrowserTab[] | undefined
    try {
      const full = (await bridge({ action: 'load-full' })) as BrowserStorageFullSnapshot | null
      if (full && Array.isArray(full.bookmarks) && full.bookmarks.length > 0) {
        bookmarks = full.bookmarks
          .map(fromStoredBookmark)
          .filter((tab): tab is BrowserTab => tab !== null)
      }
    } catch {
      /* Tiered tab boot remains usable even if full bookmark snapshot fails. */
    }
    return {
      tabs: hydratedTabs,
      ...(bookmarks ? { bookmarks } : {}),
      migrated: false,
      recoveredFromCorruption: Boolean(rawBoot.recoveredFromCorruption),
    }
  }

  // SQLite is empty: migrate existing localStorage tabs & bookmarks once (never lose data).
  const legacyTabs = readSharedBrowserTabs(windowId, { migrateLibrary: false }).state
  const legacyLibrary = readSharedBrowserLibrary()
  let migrated = false
  const now = Date.now()
  if (legacyTabs && legacyTabs.tabs.length > 0) {
    await bridge({
      action: 'save-window',
      windowId,
      activeTabId: legacyTabs.active,
      tabs: legacyTabs.tabs.map((tab, index) => toStoredTab(tab, windowId, index, now)),
      markActiveWindow: true,
    })
    migrated = true
  }
  if (!legacyLibrary.error && legacyLibrary.bookmarks.length > 0) {
    await bridge({
      action: 'save-bookmarks',
      bookmarks: legacyLibrary.bookmarks.map((tab, index) => toStoredBookmark(tab, index, now)),
    })
    migrated = true
  }
  if (migrated) await bridge({ action: 'flush' })
  return {
    migrated,
    recoveredFromCorruption: Boolean(rawBoot.recoveredFromCorruption),
  }
}

/** Mirror a visited URL into the SQLite FTS5 frecency history index when available. */
export function recordSharedBrowserStorageVisit(
  url: string,
  title = '',
  bridge = defaultBrowserStorageBridge(),
) {
  if (!bridge || !url) return
  void bridge({ action: 'record-visit', url, title }).catch(() => {})
}

/** Flush queued coalesced SQLite writes before window unload. */
export function flushSharedBrowserStorage(bridge = defaultBrowserStorageBridge()) {
  if (!bridge) return
  void bridge({ action: 'flush' }).catch(() => {})
}
