import { Schema } from 'effect'
import { decodeResult } from '@dovo/protocol'

const tabSchema = Schema.Struct({
  kind: Schema.Literals(['thread', 'browser', 'terminal', 'brief']),
  runtimeId: Schema.String,
  id: Schema.String,
})
const stateSchema = Schema.Struct({ tabs: Schema.Array(Schema.Unknown), active: Schema.String })
export type WorkspaceTab = Schema.Schema.Type<typeof tabSchema>
/** `active` is the selected item, or '' for Home. `tabs` lists open items, least recent first. */
export type WorkspaceTabs = { tabs: WorkspaceTab[]; active: string }
export const workspaceTabKey = (tab: WorkspaceTab) =>
  JSON.stringify([tab.kind, tab.runtimeId, tab.id])
function validWorkspaceTab(tab: WorkspaceTab) {
  return tab.kind === 'browser'
    ? tab.runtimeId === '' && !!tab.id
    : !!tab.runtimeId && (tab.kind === 'thread' || tab.kind === 'brief' || !!tab.id)
}

/** Recent panes stay mounted so switching back is instant. Older ones mount again when opened. */
export const warmPaneLimit = 6
/** One BrowserPane serves every page, so an open page costs no pane of its own. */
const hasOwnPane = (tab: WorkspaceTab) => tab.kind !== 'browser'
function keepWarm(tabs: WorkspaceTab[]): WorkspaceTab[] {
  const evicted = new Set(tabs.filter(hasOwnPane).slice(0, -warmPaneLimit))
  return evicted.size ? tabs.filter((tab) => !evicted.has(tab)) : tabs
}
/** Mount order ignores recency: moving a pane in the DOM resets its scroll and reloads frames. */
export function mountedPanes(state: WorkspaceTabs): { key: string; tab: WorkspaceTab }[] {
  return state.tabs
    .filter(hasOwnPane)
    .map((tab) => ({ key: workspaceTabKey(tab), tab }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
}

/** Home is a selection, not a request to discard mounted panes. */
export function showWorkspaceOverview(state: WorkspaceTabs): WorkspaceTabs {
  return state.active === '' ? state : { ...state, active: '' }
}
export function openWorkspaceTab(state: WorkspaceTabs, tab: WorkspaceTab): WorkspaceTabs {
  if (!validWorkspaceTab(tab)) return state
  const active = workspaceTabKey(tab)
  if (state.active === active && state.tabs.some((item) => workspaceTabKey(item) === active))
    return state
  const others = state.tabs.filter((item) => workspaceTabKey(item) !== active)
  return { tabs: keepWarm([...others, tab]), active }
}
/** Losing the selected item shows Home. It never selects something the user did not choose. */
export function closeWorkspaceTab(state: WorkspaceTabs, key: string): WorkspaceTabs {
  if (!state.tabs.some((tab) => workspaceTabKey(tab) === key)) return state
  return {
    tabs: state.tabs.filter((tab) => workspaceTabKey(tab) !== key),
    active: state.active === key ? '' : state.active,
  }
}

/** Reorder tabs in place by key without changing the active selection. */
export function reorderWorkspaceTabs(
  state: WorkspaceTabs,
  fromKey: string,
  toKey: string,
): WorkspaceTabs {
  if (fromKey === toKey) return state
  const fromIndex = state.tabs.findIndex((tab) => workspaceTabKey(tab) === fromKey)
  const toIndex = state.tabs.findIndex((tab) => workspaceTabKey(tab) === toKey)
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return state
  const next = [...state.tabs]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved!)
  return { ...state, tabs: next }
}

/** Pick the next open workspace tab in MRU order (delta +1 = previous MRU, -1 = forward). */
export function cycleWorkspaceTabMru(
  state: WorkspaceTabs,
  mruKeys: readonly string[],
  delta: 1 | -1,
): WorkspaceTab | undefined {
  if (state.tabs.length < 2) return undefined
  const byKey = new Map(state.tabs.map((tab) => [workspaceTabKey(tab), tab]))
  const ordered = [
    ...mruKeys.filter((key) => byKey.has(key)),
    ...[...state.tabs]
      .reverse()
      .map(workspaceTabKey)
      .filter((key) => !mruKeys.includes(key)),
  ]
  if (ordered.length < 2) return undefined
  const currentIdx = ordered.indexOf(state.active)
  const baseIdx = currentIdx < 0 ? 0 : currentIdx
  const nextKey = ordered[(baseIdx + delta + ordered.length) % ordered.length]
  return nextKey ? byKey.get(nextKey) : undefined
}
/** missing requires positive ineligibility or an explicit close event, never snapshot absence. */
export type WorkspaceTabAvailability = 'present' | 'missing' | 'unknown'
/** Retain unknown refs for recovery; callers must not infer missing from snapshot/list absence. */
export function reconcileWorkspaceTabs(
  state: WorkspaceTabs,
  availability: (tab: WorkspaceTab) => WorkspaceTabAvailability,
): WorkspaceTabs {
  const seen = new Set<string>()
  const tabs = state.tabs.filter((tab) => {
    const key = workspaceTabKey(tab)
    if (!validWorkspaceTab(tab) || seen.has(key) || availability(tab) === 'missing') return false
    seen.add(key)
    return true
  })
  const active = seen.has(state.active) ? state.active : ''
  return tabs.length === state.tabs.length && active === state.active ? state : { tabs, active }
}
const storageKey = 'dovo.unified-workspace.v1'
/** A reload restores only the selected item, including from older saves that list every tab. */
export function readWorkspaceTabs(key = storageKey): { state: WorkspaceTabs; error?: string } {
  const home: WorkspaceTabs = { tabs: [], active: '' }
  const unusable = {
    state: home,
    error: 'The last open item could not be restored. Open it from the sidebar to continue.',
  }
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return { state: home }
    const saved = decodeResult(stateSchema, JSON.parse(raw))
    if (!saved.success) return unusable
    const { tabs, active } = saved.data
    if (active === '') return { state: home }
    for (const value of tabs) {
      const tab = decodeResult(tabSchema, value)
      if (tab.success && validWorkspaceTab(tab.data) && workspaceTabKey(tab.data) === active)
        return { state: { tabs: [tab.data], active } }
    }
    return unusable
  } catch {
    return unusable
  }
}
export function saveWorkspaceTabs(state: WorkspaceTabs, key = storageKey) {
  const selected = state.tabs.find((tab) => workspaceTabKey(tab) === state.active)
  // The browser owns creation; a reload must not restore an unfinished navigation request.
  const tabs = selected && !(selected.kind === 'browser' && selected.id === 'new') ? [selected] : []
  try {
    sessionStorage.setItem(key, JSON.stringify({ tabs, active: tabs.length ? state.active : '' }))
  } catch {
    // Session storage can be full or unavailable in restricted browser contexts.
  }
}
