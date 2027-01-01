import { createElement } from 'react'
import { runtimeProfile, type RuntimeOverview, type RuntimeProfile } from '@dovo/protocol'
import { mount } from '../testing'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { SharedThreads } from './shared-threads'

type Reply = { resolve: (value: object) => void; reject: (error: Error) => void }
let reads: { computer: string; path: string; reply: Reply }[]
const store = {
  readRuntime: (profile: RuntimeProfile, path: string) =>
    new Promise((resolve, reject) => {
      reads.push({ computer: profile.name, path, reply: { resolve, reject } })
    }),
}
vi.mock('../workspace-selector', () => ({
  useSelectedWorkspace: (select: (value: object) => unknown) => select(store),
}))
vi.mock('@dovo/studio-core', () => ({
  useConfirmation: () => async () => true,
  useStudioHost: () => ({}),
  useToast: () => ({ notify: () => {} }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText:
    () =>
    (text: string, values: Record<string, unknown> = {}) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
}))
vi.mock('@dovo/studio-ui', () => ({ Badge: 'span', Button: 'button', SettingsGroup: 'section' }))
vi.mock('@dovo/studio-ui/clipboard', () => ({ copyTextToClipboard: async () => {} }))

const empty = 'No shared threads on the computers shown.'
const computer = (name: string, state: object = {}) =>
  ({
    profile: runtimeProfile(
      { address: `http://${name.toLowerCase()}.lan:51464`, token: `${name}-device-token-123456` },
      name,
    ),
    connected: true,
    error: null,
    snapshot: { sharedLinksManagerSupported: true },
    ...state,
  }) as unknown as RuntimeOverview
const show = (...runtimes: RuntimeOverview[]) => createElement(SharedThreads, { runtimes })
const share = (title: string) => ({
  links: [
    {
      id: title,
      taskId: title,
      title,
      token: `guest-${title}`,
      createdAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  ],
})
const none = { links: [] }
/** The newest request of this kind that a computer received. */
const request = (name: string, path = '/api/share/links/list') =>
  reads.filter((read) => read.computer === name && read.path === path).at(-1)!.reply
const settled = () => new Promise((resolve) => setImmediate(resolve))
beforeEach(() => {
  reads = []
})

it('shows the empty text only after the computer reports no shares', async () => {
  const screen = mount(show(computer('Desk')))
  expect(screen.text()).toContain('Loading…')
  expect(screen.text()).not.toContain(empty)
  request('Desk').resolve(none)
  await vi.waitFor(() => expect(screen.text()).toContain(empty))
  expect(screen.text()).not.toContain('Loading…')
})

it('replaces the shares of the previous computer and ignores its late reply', async () => {
  const screen = mount(show(computer('Desk')))
  request('Desk').resolve(share('Desk plan'))
  await vi.waitFor(() => expect(screen.text()).toContain('Desk plan'))

  screen.update(show(computer('Laptop')))
  const lateLaptop = request('Laptop')
  expect(screen.text()).not.toContain('Desk plan')
  expect(screen.text()).toContain('Loading…')

  screen.update(show(computer('Server')))
  request('Server').resolve(share('Server plan'))
  await vi.waitFor(() => expect(screen.text()).toContain('Server plan'))
  lateLaptop.resolve(share('Laptop plan'))
  await settled()
  expect(screen.text()).toContain('Server plan')
  expect(screen.text()).not.toContain('Laptop plan')
})

it('reports a failed read instead of an empty list', async () => {
  const screen = mount(show(computer('Desk'), computer('Laptop')))
  request('Desk').resolve(none)
  request('Laptop').reject(new Error('The request timed out.'))
  await vi.waitFor(() => expect(screen.text()).toContain('Laptop: The request timed out.'))
  expect(screen.text()).not.toContain(empty)
})

it.each([
  [
    'offline',
    { connected: false, error: 'Connection refused', snapshot: null },
    'Laptop is offline. Reconnect it to list its shared threads.',
  ],
  ['connecting', { connected: false, snapshot: null }, 'Laptop · Connecting…'],
  ['outdated', { snapshot: {} }, 'Update Dovo on Laptop to list its shared threads.'],
])('names a computer that is %s and does not call the list empty', async (_, state, message) => {
  const screen = mount(show(computer('Desk'), computer('Laptop', state)))
  request('Desk').resolve(none)
  await settled()
  expect(screen.text()).toContain(message)
  expect(screen.text()).not.toContain(empty)
  expect(screen.text().includes('Update Dovo')).toBe(message.startsWith('Update Dovo'))
  expect(reads.map((read) => read.computer)).toEqual(['Desk'])
})

it('reloads the computers shown now when a stop finishes after a switch', async () => {
  const screen = mount(show(computer('Desk')))
  request('Desk').resolve(share('Desk plan'))
  await vi.waitFor(() => expect(screen.text()).toContain('Desk plan'))
  screen.click('Stop sharing Desk plan')
  await settled()

  screen.update(show(computer('Laptop')))
  request('Laptop').resolve(share('Laptop plan'))
  await vi.waitFor(() => expect(screen.text()).toContain('Laptop plan'))
  request('Desk', '/api/share/links/revoke').resolve({ ok: true, revoked: true })
  await settled()
  request('Laptop').resolve(share('Laptop plan'))
  await settled()
  expect(screen.text()).toContain('Laptop plan')
  expect(reads.filter((read) => read.computer === 'Desk')).toHaveLength(2)
})
