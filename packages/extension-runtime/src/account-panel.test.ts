import { createElement } from 'react'
import { ConfirmationContext, type ConfirmationOptions } from '@dovo/studio-core'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { AccountPanel } from './account-panel'
import { mount } from './testing'

const unlink = vi.fn(async (_id: string) => {})
const refresh = vi.fn(async () => {})
const request = vi.fn(async () => ({ enabled: false, connected: false }))
const servers = [
  { id: 'attic', name: 'Attic', address: '', internet: { online: true } },
  { id: 'desk', name: 'Desk', address: 'http://desk.lan:51464' },
]
const client = { origin: 'https://connect.example', sessionId: () => 'session', unlink, refresh }
const store = {
  snapshot: {
    owner: { name: 'Sam' },
    internet: { enabled: true, connected: true },
  },
  request,
  connected: true,
  activeRuntimeId: 'desk',
  runtimeRegistry: { profiles: [] },
  refreshRuntime: vi.fn(async () => {}),
}

vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useAccount: () => ({
    client,
    directory: { user: { name: 'Sam' }, servers },
    busy: false,
    loaded: true,
  }),
  useAppPreferences: () => ({}),
  useRuntimeSources: () => [],
  useStudioHost: () => ({ accountStorage: {}, openExternalLink: async () => {} }),
}))
// useConfirmation reads the workspace through its own module.
vi.mock('../../studio-core/src/workspace/context', async (original) => ({
  ...(await original<object>()),
  useWorkspace: () => store,
}))
vi.mock('./workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('@dovo/studio-ui/sharing-people', () => ({ SharingPeoplePanel: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  Button: 'button',
  Checkbox: 'input',
  ChoicePicker: 'select',
  Disclosure: 'details',
}))

let asked: { options: ConfirmationOptions; answer: (accepted: boolean) => void }[]
const openPanel = () =>
  mount(
    createElement(
      ConfirmationContext.Provider,
      { value: (options) => new Promise((answer) => asked.push({ options, answer })) },
      createElement(AccountPanel, { onPair: () => {} }),
    ),
  )
beforeEach(() => {
  asked = []
  unlink.mockClear()
  refresh.mockClear()
  request.mockClear()
})

it('confirms before turning off the Enable Dovo Connect checkbox on the active computer', async () => {
  const screen = openPanel()
  const checkbox = screen.nodes().find((node) => node.type === 'input')
  expect(checkbox).toBeDefined()
  ;(checkbox!.props.onCheckedChange as (checked: boolean) => void)(false)
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  expect(asked[0]!.options.title).toBe('Disable Dovo Connect on this computer?')
  expect(asked[0]!.options.description).toContain(
    'direct access to this computer or a LAN or VPN pairing',
  )
  asked[0]!.answer(false)
  await new Promise((resolve) => setTimeout(resolve))
  expect(request).not.toHaveBeenCalled()

  ;(checkbox!.props.onCheckedChange as (checked: boolean) => void)(false)
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer(true)
  await vi.waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/api/runtime/internet',
      { enabled: false },
      expect.anything(),
    ),
  )
})

it('disables Dovo Connect only after the warning about getting back in', async () => {
  const screen = openPanel()
  screen.click('Disable Dovo Connect')
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  expect(asked[0]!.options.title).toBe('Disable Dovo Connect for Attic?')
  expect(asked[0]!.options.description).toContain(
    'direct access to that computer or a LAN or VPN pairing',
  )
  asked[0]!.answer(false)
  await new Promise((resolve) => setTimeout(resolve))
  expect(unlink).not.toHaveBeenCalled()

  screen.click('Disable Dovo Connect')
  await vi.waitFor(() => expect(asked).toHaveLength(2))
  asked[1]!.answer(true)
  await vi.waitFor(() => expect(unlink).toHaveBeenCalledExactlyOnceWith('attic'))
})

it('unlinks a LAN or VPN computer directly, because Pair computer brings it back', () => {
  openPanel().click('Unlink')
  expect(asked).toEqual([])
  expect(unlink).toHaveBeenCalledExactlyOnceWith('desk')
})
