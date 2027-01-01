import { createElement } from 'react'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { ModelRaceDialog } from './model-race-dialog'

const refresh = vi.fn<() => void>()
const workspace = { ...createWorkspace(), agents: [], tasks: [] }
const store = {
  request: async () => ({}),
  connected: true,
  workspace,
  snapshot: { modelRaceSupported: true, workspace },
}
let probe: { loaded: boolean; available: readonly string[] }
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspaceSelector: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('./use-pick-winner', () => ({ usePickWinner: () => async () => true }))
vi.mock('./checkpoint-comparison', () => ({ CheckpointComparison: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Dialog: 'div',
  DialogContent: 'div',
  DialogDescription: 'p',
  DialogHeader: 'header',
  DialogTitle: 'h2',
  Input: 'input',
  Select: 'select',
  SelectContent: 'div',
  SelectItem: 'option',
  SelectTrigger: 'button',
  SelectValue: () => null,
  Textarea: 'textarea',
  Toggle: 'input',
  // The real hook also returns a new set on every render.
  useHarnessAvailability: () => ({
    loaded: probe.loaded,
    loading: !probe.loaded,
    available: new Set(probe.available),
    refresh,
  }),
  useHarnessCatalog: () => ({ catalog: null }),
}))

const dialog = () =>
  createElement(ModelRaceDialog, {
    open: true,
    onOpenChange: () => {},
    onSelectTask: () => {},
    initialPrompt: 'Fix the login page',
  })
/** The harness in each competitor row, and every harness those rows offer. */
function competitors(screen: ReturnType<typeof mount>) {
  const values = (type: string) =>
    screen
      .nodes()
      .filter((node) => node.type === type && String(node.props.value).startsWith('harness:'))
      .map((node) => String(node.props.value))
  return { chosen: values('select'), offered: [...new Set(values('option'))] }
}
beforeEach(() => {
  refresh.mockClear()
  probe = { loaded: true, available: [] }
})

it('offers only installed harnesses, also when one is installed', () => {
  probe = { loaded: true, available: ['harness:claude'] }
  const screen = mount(dialog())
  expect(competitors(screen)).toEqual({
    chosen: ['harness:claude', 'harness:claude'],
    offered: ['harness:claude'],
  })
  expect(screen.get('Start parallel race').props.disabled).toBe(false)
})

it('removes harnesses that the check found missing', () => {
  probe = { loaded: false, available: [] }
  const screen = mount(dialog())
  expect(competitors(screen).chosen).toEqual(['harness:codex', 'harness:claude'])
  probe = { loaded: true, available: ['harness:claude', 'harness:pi'] }
  screen.update(dialog())
  expect(competitors(screen)).toEqual({
    chosen: ['harness:claude', 'harness:pi'],
    offered: ['harness:claude', 'harness:pi'],
  })
})

it('explains an empty list, blocks the race, and can check again', () => {
  probe = { loaded: false, available: [] }
  const screen = mount(dialog())
  probe = { loaded: true, available: [] }
  screen.update(dialog())
  expect(competitors(screen)).toEqual({ chosen: [], offered: [] })
  expect(screen.text()).toContain('No coding agent is available on this computer.')
  expect(screen.find('Add competitor')).toBeUndefined()
  expect(screen.get('Start parallel race').props.disabled).toBe(true)
  screen.click('Re-check')
  expect(refresh).toHaveBeenCalledOnce()
})
