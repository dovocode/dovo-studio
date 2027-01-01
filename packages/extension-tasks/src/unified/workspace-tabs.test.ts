import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  closeWorkspaceTab,
  cycleWorkspaceTabMru,
  mountedPanes,
  openWorkspaceTab,
  reorderWorkspaceTabs,
  workspaceTabKey,
  showWorkspaceOverview,
  readWorkspaceTabs,
  saveWorkspaceTabs,
  reconcileWorkspaceTabs,
  warmPaneLimit,
  type WorkspaceTabs,
} from './workspace-tabs'
afterEach(() => vi.unstubAllGlobals())

it('keeps different kinds and computers separate even when resource IDs collide', () => {
  let state: WorkspaceTabs = { tabs: [], active: '' }
  for (const tab of [
    { kind: 'thread', runtimeId: 'local', id: 'one' },
    { kind: 'terminal', runtimeId: 'local', id: 'one' },
    { kind: 'brief', runtimeId: 'local', id: 'one' },
    { kind: 'thread', runtimeId: 'remote', id: 'one' },
    { kind: 'browser', runtimeId: '', id: 'one' },
  ] as const)
    state = openWorkspaceTab(state, tab)
  expect(state.tabs).toHaveLength(5)
  const [first] = state.tabs
  state = openWorkspaceTab(state, first)
  expect(state.tabs).toHaveLength(5)
  expect(state.active).toBe(workspaceTabKey(first))
})
it('shows Home when the selected item closes and keeps the selection when another one closes', () => {
  let state: WorkspaceTabs = { tabs: [], active: '' }
  for (const id of ['one', 'two', 'three'])
    state = openWorkspaceTab(state, { kind: 'terminal', runtimeId: 'remote', id })
  const active = state.active
  state = closeWorkspaceTab(state, workspaceTabKey(state.tabs[0]))
  expect(state.active).toBe(active)
  state = closeWorkspaceTab(state, active)
  expect(state.tabs.map((tab) => tab.id)).toEqual(['two'])
  expect(state.active).toBe('')
  expect(closeWorkspaceTab(state, workspaceTabKey(state.tabs[0]))).toEqual({ tabs: [], active: '' })
  expect(closeWorkspaceTab(state, 'unknown-key')).toBe(state)
})

const mixed = () => {
  let state: WorkspaceTabs = { tabs: [], active: '' }
  for (const tab of [
    { kind: 'terminal', runtimeId: 'mac', id: 'shell' },
    { kind: 'browser', runtimeId: '', id: 'page' },
    { kind: 'thread', runtimeId: 'linux', id: 'thread' },
  ] as const)
    state = openWorkspaceTab(state, tab)
  return state
}
function storage() {
  const values = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  return values
}
it('keeps panes warm behind Home and reloads to Home without mounting them', () => {
  storage()
  const state = mixed()
  const overview = showWorkspaceOverview(state)
  expect(overview.tabs).toBe(state.tabs)
  expect(overview.active).toBe('')
  expect(showWorkspaceOverview(overview)).toBe(overview)
  saveWorkspaceTabs(overview)
  expect(readWorkspaceTabs()).toEqual({ state: { tabs: [], active: '' } })
  expect(closeWorkspaceTab(overview, workspaceTabKey(state.tabs[1]))).toEqual({
    tabs: [state.tabs[0], state.tabs[2]],
    active: '',
  })
})
it('restores only the selected item after a reload', () => {
  const values = storage()
  const state = mixed()
  saveWorkspaceTabs(state)
  const selected = { tabs: [state.tabs[2]], active: state.active }
  expect(JSON.parse(values.get('dovo.unified-workspace.v1')!)).toEqual(selected)
  expect(readWorkspaceTabs()).toEqual({ state: selected })
})
it('restores the selected item from an older save that lists every tab', () => {
  const values = storage()
  const state = mixed()
  const save = (active: string) =>
    values.set(
      'dovo.unified-workspace.v1',
      JSON.stringify({
        tabs: [
          { kind: 'unknown', id: 'bad', runtimeId: '' },
          { kind: 'terminal', id: '', runtimeId: 'mac' },
          { kind: 'thread', id: 'orphan', runtimeId: '' },
          { kind: 'browser', id: 'bad-owner', runtimeId: 'mac' },
          ...state.tabs,
          state.tabs[0],
        ],
        active,
      }),
    )
  save(workspaceTabKey(state.tabs[0]))
  expect(readWorkspaceTabs()).toEqual({
    state: { tabs: [state.tabs[0]], active: workspaceTabKey(state.tabs[0]) },
  })
  save('')
  expect(readWorkspaceTabs()).toEqual({ state: { tabs: [], active: '' } })
  save('obsolete-key')
  expect(readWorkspaceTabs()).toEqual({
    state: { tabs: [], active: '' },
    error: expect.stringContaining('could not be restored'),
  })
})
it('reports unusable saved data without throwing', () => {
  const values = storage()
  values.set('dovo.unified-workspace.v1', '{broken')
  expect(readWorkspaceTabs()).toMatchObject({
    state: { tabs: [], active: '' },
    error: expect.any(String),
  })
})
it('keeps pending/offline tabs and removes confirmed missing tabs without grouping by type', () => {
  const state = mixed()
  expect(reconcileWorkspaceTabs(state, () => 'unknown')).toBe(state)
  const next = reconcileWorkspaceTabs(state, (tab) =>
    tab.kind === 'thread' ? 'missing' : 'present',
  )
  expect(next.tabs).toEqual(state.tabs.slice(0, 2))
  expect(next.active).toBe('')
  expect(
    reconcileWorkspaceTabs(showWorkspaceOverview(state), (tab) =>
      tab.kind === 'terminal' ? 'missing' : 'unknown',
    ),
  ).toEqual({ tabs: state.tabs.slice(1), active: '' })
  expect(reconcileWorkspaceTabs(state, () => 'missing')).toEqual({ tabs: [], active: '' })
})
it('keeps the selected item when other resources disappear', () => {
  const state = mixed()
  expect(
    reconcileWorkspaceTabs(state, (tab) => (tab.kind === 'thread' ? 'present' : 'missing')),
  ).toEqual({ tabs: [state.tabs[2]], active: state.active })
})
const openThreads = (state: WorkspaceTabs, ids: readonly number[]) =>
  ids.reduce(
    (next, id) => openWorkspaceTab(next, { kind: 'thread', runtimeId: 'mac', id: `t${id}` }),
    state,
  )
const ids = (state: WorkspaceTabs) => state.tabs.map((tab) => tab.id)
it('evicts the least recent pane past the limit and never the selected one', () => {
  expect(warmPaneLimit).toBe(6)
  const full = openThreads({ tabs: [], active: '' }, [1, 2, 3, 4, 5, 6])
  expect(ids(full)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6'])
  // Returning to t1 makes t2 the oldest.
  const next = openThreads(full, [1, 7])
  expect(ids(next)).toEqual(['t3', 't4', 't5', 't6', 't1', 't7'])
  expect(next.active).toBe(workspaceTabKey({ kind: 'thread', runtimeId: 'mac', id: 't7' }))
})
it('does not count pages against the warm panes', () => {
  let state = openThreads({ tabs: [], active: '' }, [1, 2, 3, 4, 5, 6])
  for (let page = 0; page < 8; page++)
    state = openWorkspaceTab(state, { kind: 'browser', runtimeId: '', id: `p${page}` })
  expect(mountedPanes(state)).toHaveLength(6)
  state = openThreads(state, [7])
  expect(mountedPanes(state).map(({ tab }) => tab.id)).toEqual(['t2', 't3', 't4', 't5', 't6', 't7'])
  expect(state.tabs.filter((tab) => tab.kind === 'browser')).toHaveLength(8)
})
it('keeps mounted panes in the same order when recency changes', () => {
  const state = openThreads({ tabs: [], active: '' }, [3, 1, 2])
  const order = mountedPanes(state).map(({ key }) => key)
  const revisited = openThreads(state, [3])
  expect(ids(revisited)).toEqual(['t1', 't2', 't3'])
  expect(mountedPanes(revisited).map(({ key }) => key)).toEqual(order)
})
it('supports new thread placeholders but refuses ownerless shell and thread tabs', () => {
  const state = mixed()
  expect(openWorkspaceTab(state, { kind: 'thread', runtimeId: 'mac', id: '' }).tabs).toHaveLength(4)
  expect(openWorkspaceTab(state, { kind: 'terminal', runtimeId: 'mac', id: '' })).toBe(state)
  expect(openWorkspaceTab(state, { kind: 'thread', runtimeId: '', id: 'thread' })).toBe(state)
})

it('does not restore an unfinished browser creation request after a reload', () => {
  storage()
  const state = openWorkspaceTab(mixed(), { kind: 'browser', runtimeId: '', id: 'new' })
  saveWorkspaceTabs(state)
  expect(readWorkspaceTabs()).toEqual({ state: { tabs: [], active: '' } })
  expect(state.tabs.at(-1)?.id).toBe('new')
})

it('reorders tabs in place while preserving the active selection', () => {
  const state = openThreads({ tabs: [], active: '' }, [1, 2, 3])
  const k1 = workspaceTabKey(state.tabs[0]!)
  const k3 = workspaceTabKey(state.tabs[2]!)
  const reordered = reorderWorkspaceTabs(state, k3, k1)
  expect(ids(reordered)).toEqual(['t3', 't1', 't2'])
  expect(reordered.active).toBe(state.active)
  expect(reorderWorkspaceTabs(state, k1, k1)).toBe(state)
  expect(reorderWorkspaceTabs(state, 'missing', k1)).toBe(state)
})

it('cycles open tabs in MRU order forward and backward', () => {
  const state = openThreads({ tabs: [], active: '' }, [1, 2, 3])
  const keys = state.tabs.map(workspaceTabKey)
  const mru = [keys[2]!, keys[0]!, keys[1]!]
  expect(cycleWorkspaceTabMru(state, mru, 1)?.id).toBe('t1')
  expect(cycleWorkspaceTabMru(state, mru, -1)?.id).toBe('t2')
  expect(cycleWorkspaceTabMru({ tabs: [state.tabs[0]!], active: keys[0]! }, mru, 1)).toBeUndefined()
})

it('does not throw when sessionStorage rejects writes', () => {
  vi.stubGlobal('sessionStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  })
  expect(() => saveWorkspaceTabs(mixed())).not.toThrow()
})
