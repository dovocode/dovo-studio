import { createElement } from 'react'
import { runtimeProfile, type RuntimeOverview } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '../../extension-runtime/src/testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import JobsView from './view'

let store: WorkspaceContextValue
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspaceSelector: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core/state', async () => ({
  useApplicationState: (await import('react')).useState,
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('./automation-detail', () => ({ AutomationDetail: () => null }))
vi.mock('./cached-automation', () => ({ CachedAutomation: () => null }))
vi.mock('@dovo/studio-ui/search-field', () => ({ SearchField: 'input' }))
vi.mock('@dovo/studio-ui/toggle-button', () => ({ ToggleButton: 'button' }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  ChoicePicker: 'select',
  Dialog: () => null,
  DialogContent: 'div',
  DialogDescription: 'p',
  DialogFooter: 'footer',
  DialogTitle: 'h2',
  EmptyState: 'div',
  IconButton: 'button',
  Input: 'input',
  PageHeader: 'header',
  SidebarHeader: () => null,
  cn: () => '',
  useLeftSidebar: () => [true],
  useSidebarKeyboard: () => ({ searchRef: { current: null }, onKeyDown: () => {} }),
}))

/** Both computers have an automation with this ID, as copies of one workspace do. */
const automation = (enabled: boolean) => ({
  id: 'nightly',
  name: 'Nightly checks',
  enabled,
  nodes: [
    {
      id: 'trigger',
      type: 'trigger',
      position: { x: 0, y: 0 },
      data: { kind: 'trigger', label: 'Start', trigger: 'schedule', schedule: '0 2 * * *' },
    },
  ],
  edges: [],
})
const computer = (name: string, token = `${name}-device-token-123456`) =>
  ({
    profile: runtimeProfile({ address: `http://${name.toLowerCase()}.lan:51464`, token }, name),
    connected: true,
    error: null,
    snapshot: {
      runs: [],
      approvals: [],
      questions: [],
      workspace: { ...createWorkspace(), automations: [automation(true)] },
    },
  }) as unknown as RuntimeOverview

const flush = vi.fn<() => Promise<void>>(async () => {})
/** Makes this computer the active one. Edits then go to its workspace only. */
function activate(target: RuntimeOverview, connected = true) {
  store = {
    ...store,
    runtimes: store.runtimes.map((entry) =>
      entry.profile.id === target.profile.id ? target : entry,
    ),
    activeRuntimeId: target.profile.id,
    connection: target.profile.connection,
    connected,
    snapshot: target.snapshot,
    workspace: target.snapshot!.workspace,
    setWorkspace: (update: (current: object) => object) => {
      const workspace = update(target.snapshot!.workspace) as WorkspaceContextValue['workspace']
      target.snapshot = { ...target.snapshot!, workspace }
      if (store.activeRuntimeId === target.profile.id)
        store = { ...store, snapshot: target.snapshot, workspace }
    },
  } as unknown as WorkspaceContextValue
}
const enabled = (target: RuntimeOverview) => target.snapshot!.workspace.automations[0]!.enabled
const view = () => createElement(JobsView, {})
/** Renders the automations page for Desk and pauses its automation. */
async function pauseOnDesk() {
  const desk = computer('Desk')
  const laptop = computer('Laptop')
  store = { runtimes: [desk, laptop], flush } as unknown as WorkspaceContextValue
  activate(desk)
  const screen = mount(view())
  screen.click('Pause triggers for Nightly checks')
  await vi.waitFor(() => expect(screen.find('Undo')).toBeDefined())
  expect(enabled(desk)).toBe(false)
  return { screen, desk, laptop }
}
beforeEach(() => flush.mockClear())

it('undoes a pause on the computer that made it', async () => {
  const { screen, desk } = await pauseOnDesk()
  screen.click('Undo')
  await vi.waitFor(() => expect(screen.find('Undo')).toBeUndefined())
  expect(enabled(desk)).toBe(true)
  expect(flush).toHaveBeenCalledTimes(2)
})

it('hides Undo on another computer and keeps it for the original one', async () => {
  const { screen, desk, laptop } = await pauseOnDesk()
  laptop.snapshot!.workspace.automations[0]!.enabled = false
  activate(laptop)
  screen.update(view())
  expect(screen.find('Undo')).toBeUndefined()

  activate(desk)
  screen.update(view())
  screen.click('Undo')
  await vi.waitFor(() => expect(enabled(desk)).toBe(true))
  expect(enabled(laptop)).toBe(false)
})

it('hides Undo when the computer was paired again with another token', async () => {
  const { screen, desk } = await pauseOnDesk()
  const paired = computer('Desk', 'another-device-token-123456')
  activate({ ...paired, profile: { ...paired.profile, id: desk.profile.id } })
  screen.update(view())
  expect(screen.find('Undo')).toBeUndefined()
})

it('disables Undo while the computer is disconnected', async () => {
  const { screen, desk } = await pauseOnDesk()
  activate(desk, false)
  screen.update(view())
  expect(screen.get('Undo').props.disabled).toBe(true)
})
