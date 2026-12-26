import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Children, isValidElement, type ReactNode } from 'react'
import { runtimeProfile } from '@dovo/protocol'

let index = 0
const states: unknown[] = []
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: <T>(initial: T) => {
    const slot = index++
    if (!(slot in states)) states[slot] = initial
    return [
      states[slot],
      (value: T) => {
        states[slot] = value
      },
    ]
  },
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: <T>(current: T) => ({ current }),
}))
const profile = runtimeProfile({
  address: 'http://computer:8787',
  token: 'test-token-at-least-twenty-characters',
})
const readRuntime =
  vi.fn<
    (
      target: unknown,
      path: string,
      input: { id: string },
      schema: unknown,
      method: string,
    ) => Promise<unknown>
  >()
vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => ({
    activeRuntimeId: profile.id,
    connected: true,
    runtimes: [{ profile }],
    readRuntime,
    workspace: {
      repositories: [{ id: 'repo', name: 'Project', branch: 'main', path: '/repo' }],
      tasks: [],
    },
  }),
  useAppPreferences: () => ({}),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({ useInterfaceText: () => String }))
vi.mock('@dovo/studio-ui', () =>
  Object.fromEntries(
    [
      'Button',
      'ChoicePicker',
      'ComposerSurface',
      'ComposerSubmit',
      'ComposerTextarea',
      'ComposerWorkspaceBar',
      'HarnessIcon',
      'ProjectIcon',
    ].map((name) => [name, name]),
  ),
)
vi.mock('../terminal/terminal-checkout', () => ({ useTerminalCheckout: () => ({}) }))
vi.mock('../terminal/terminal-parent-picker', () => ({}))
vi.mock('../terminal/terminal-recovery-control', () => ({}))
vi.mock('../browser/shared-browser-tabs', () => ({}))
vi.mock('../task-creation/startup-heading', () => ({ StartupHeading: 'heading' }))
type Control = {
  children?: ReactNode
  controls?: ReactNode
  'aria-label'?: string
  value?: string
  error?: string
  onValueChange?: (value: string) => void
  onSubmit?: (e: { preventDefault: () => void }) => void
  onChange?: (e: { target: { value: string } }) => void
}
afterEach(() => vi.unstubAllGlobals())

it('resumes creation and message delivery after reload without storing pairing credentials', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: storage.get.bind(storage),
    setItem: storage.set.bind(storage),
    removeItem: storage.delete.bind(storage),
  })
  const open = vi.fn<() => void>()
  async function reload() {
    vi.resetModules()
    states.length = 0
    const { WorkspaceInput } = await import('./workspace-input')
    return (label: string) => {
      index = 0
      const tree = WorkspaceInput({ onOpen: open, onBrowser: async () => {} })
      const items: Control[] = []
      function visit(node: ReactNode) {
        Children.forEach(node, (child) => {
          if (!isValidElement<Control>(child)) return
          items.push(child.props)
          visit(child.props.children)
          visit(child.props.controls)
        })
      }
      visit(tree)
      return items.find((item) => item['aria-label'] === label)!
    }
  }
  let control = await reload()
  control('Workspace destination').onValueChange!('thread')
  control('Workspace input project').onValueChange!('repo')
  control('Workspace request').onChange!({ target: { value: 'Do the work' } })
  const send = () => control('Workspace input').onSubmit!({ preventDefault() {} })
  readRuntime.mockRejectedValueOnce(new Error('Lost creation response'))
  send()
  await vi.waitFor(() => expect(control('Workspace input').error).toContain('Lost creation'))
  expect([...storage.values()][0]).not.toContain(profile.connection.token)
  control = await reload()
  expect(control('Workspace destination').value).toBe('thread')
  expect(control('Workspace input project').value).toBe('repo')
  readRuntime
    .mockResolvedValueOnce({ outcome: 'accepted' })
    .mockRejectedValueOnce(new Error('Lost message response'))
  send()
  await vi.waitFor(() => expect(control('Workspace input').error).toContain('Lost message'))
  expect(readRuntime.mock.calls[1]![2].id).toBe(readRuntime.mock.calls[0]![2].id)
  control = await reload()
  readRuntime.mockResolvedValueOnce({ ok: true })
  send()
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
  expect(readRuntime).toHaveBeenCalledTimes(4)
  expect(readRuntime.mock.calls[3]![2]).toEqual(readRuntime.mock.calls[2]![2])
  expect(storage.size).toBe(0)

  control('Workspace destination').onValueChange!('thread')
  control('Workspace request').onChange!({ target: { value: 'Discard this attempt' } })
  readRuntime.mockRejectedValueOnce(new Error('Unconfirmed'))
  send()
  await vi.waitFor(() => expect(control('Workspace input').error).toContain('Unconfirmed'))
  expect(storage.size).toBe(1)
  control('Workspace request').onChange!({ target: { value: '' } })
  expect(storage.size).toBe(0)
  control = await reload()
  expect(control('Workspace destination').value).toBe('auto')
})
