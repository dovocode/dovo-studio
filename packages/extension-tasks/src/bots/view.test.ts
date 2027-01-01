import { createElement } from 'react'
import { createWorkspace } from '@dovo/studio-core/testing'
import { mount } from '@dovo/extension-runtime/testing'
import { expect, it, vi } from 'vite-plus/test'
import BotsView from './view'

const workspace = { ...createWorkspace(), tasks: [] }
let store: object
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => store,
  useStudioHost: () => ({ navigate: () => {} }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../view', () => ({ default: () => null }))
vi.mock('../detail/mini-player', () => ({ MiniPlayerHost: () => null }))
vi.mock('../detail/resizable-sidebar', () => ({ ResizableSidebar: () => null }))
vi.mock('../list/task-row', () => ({ TaskRow: () => null }))
vi.mock('./bot-create', () => ({ BotCreateForm: () => null }))
vi.mock('./fleet/fleet-view', () => ({ BotFleet: () => null }))
vi.mock('@dovo/studio-ui', () => ({
  BotAvatar: () => null,
  Button: 'button',
  SearchField: 'input',
  SidebarHeader: () => null,
  useNavigationSidebar: () => undefined,
  useSidebarKeyboard: () => ({ searchRef: { current: null }, onKeyDown: () => {} }),
}))

const update = 'Update this runtime to use Bots. Bots on other saved computers remain in the list.'
it.each([
  ['offline', { connected: false, syncError: 'Connection refused' }, 'This computer is offline.'],
  ['waking', { connected: false, syncError: null }, 'Connecting…'],
  ['waiting for its snapshot', { connected: true, syncError: null }, 'Connecting…'],
  ['too old for Bots', { connected: true, syncError: null, snapshot: {} }, update],
])('explains why a computer that is %s cannot create a Bot', (_, state, message) => {
  store = {
    snapshot: null,
    workspace,
    runtimes: [],
    runtimeRegistry: { profiles: [] },
    activeRuntimeId: 'desk',
    localRuntimeId: null,
    connection: null,
    ...state,
  }
  const text = mount(createElement(BotsView, {})).text()
  expect(text).toContain(message)
  expect(text.includes(update)).toBe(message === update)
})
