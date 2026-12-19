import { decodeResult, browserTabLifecycleFields, type BrowserTabLifecycle } from '@dovo/protocol'
import { Schema } from 'effect'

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
export function saveSharedBrowserLibrary(state: BrowserLibraryState) {
  const library = validatedLibrary(state)
  localStorage.setItem(SHARED_BROWSER_LIBRARY_KEY, JSON.stringify(library))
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
export function saveSharedBrowserTabs(state: BrowserTabs, windowId = 'main') {
  const storageKey = windowKey(windowId)
  // Explicitly project window state: stale library snapshots must never overwrite shared data.
  const saved = validatedTabs({ active: state.active, tabs: state.tabs, closed: state.closed })
  const storage = windowId === 'main' ? localStorage : sessionStorage
  storage.setItem(storageKey, JSON.stringify(saved))
}
