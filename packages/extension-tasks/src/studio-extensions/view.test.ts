import { createElement } from 'react'
import { runtimeProfile, type RuntimeProfile } from '@dovo/protocol'
import { mount } from '@dovo/extension-runtime/testing'
import { expect, it, vi } from 'vite-plus/test'
import ExtensionsView from './view'

let store: { activeRuntimeId: string | null; runtimes: object[] }
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => store,
  useConfirmSettingsNavigation: () => async () => true,
  WorkspaceScope: ({ profile }: { profile: RuntimeProfile }) =>
    createElement('article', null, `Extensions on ${profile.name}`),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('./marketplace', () => ({ ExtensionMarketplace: () => null }))
vi.mock('./agent-plugins', () => ({ AgentPlugins: () => null }))
vi.mock('./components', () => ({
  ExtensionComponents: () => null,
  ExtensionSettingsConflicts: () => null,
}))
vi.mock('./action', () => ({ ExtensionAction: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  PageHeader: 'header',
  Select: 'select',
  SelectContent: 'div',
  SelectItem: 'option',
  SelectTrigger: 'button',
  SelectValue: () => null,
}))

const computer = (name: string, state: object) => ({
  profile: runtimeProfile(
    { address: `http://${name.toLowerCase()}.lan:51464`, token: `${name}-device-token-123456` },
    name,
  ),
  connected: false,
  error: null,
  snapshot: null,
  ...state,
})
const supported = { connected: true, snapshot: { studioExtensionsSupported: true } }
const open = (desk: object) => {
  const active = computer('Desk', desk)
  store = {
    activeRuntimeId: active.profile.id,
    runtimes: [computer('Laptop', supported), active],
  }
  return mount(createElement(ExtensionsView, {}))
}

it.each([
  ['connects', {}, 'Connecting…'],
  [
    'is offline',
    { error: 'Connection refused' },
    'Desk is offline. Reconnect it to manage its Studio extensions.',
  ],
  [
    'needs an update',
    { connected: true, snapshot: {} },
    'Update Dovo on Desk to manage Studio extensions.',
  ],
])('keeps the selected computer while it %s', (_, state, message) => {
  const screen = open(state)
  expect(screen.text()).toContain(message)
  expect(screen.text()).not.toContain('Extensions on Laptop')
  expect(screen.text().includes('Update Dovo')).toBe(message.startsWith('Update Dovo'))
})

it('shows the selected computer when its snapshot arrives, and switches only on request', async () => {
  const screen = open({})
  store = { ...store, runtimes: [store.runtimes[0]!, computer('Desk', supported)] }
  screen.update(createElement(ExtensionsView, {}))
  expect(screen.text()).toContain('Extensions on Desk')

  const laptop = screen.nodes().find((node) => node.type === 'option' && node.text === 'Laptop')
  const picker = screen.nodes().find((node) => node.type === 'select')
  ;(picker!.props.onValueChange as (id: unknown) => void)(laptop!.props.value)
  await vi.waitFor(() => expect(screen.text()).toContain('Extensions on Laptop'))
})
