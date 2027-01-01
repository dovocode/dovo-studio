import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { elements, hooks } from '../test-hooks'
import { ProjectMemoryVault } from './project-memory-vault'

const test = vi.hoisted(() => ({
  runtime: {
    connected: true,
    error: null as string | null,
    snapshot: { clientVaultsSupported: true },
    call: vi.fn<() => Promise<unknown>>(),
  },
}))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../test-hooks')).hooks,
}))
vi.mock('react-native', () => ({ Pressable: 'Pressable', View: 'View' }))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))
vi.mock('../../runtime/connection/provider', () => ({ useRuntime: () => test.runtime }))
vi.mock('../../ui/content/text', () => ({ Text: 'Text' }))
vi.mock('../../ui/controls/action', () => ({ Action: 'Action' }))
vi.mock('../../ui/controls/field', () => ({ SearchField: 'SearchField' }))
vi.mock('../../ui/controls/icon', () => ({ Icon: 'Icon' }))
vi.mock('../../ui/theme', () => ({ useTheme: () => ({ colors: {}, styles: {} }) }))

const unassigned = 'No client vault assigned'
const render = () =>
  elements(hooks.render(() => ProjectMemoryVault({ repositoryId: 'project', showWhenQuiet: true })))
const texts = () => render().map((item) => item.children)
const settle = async () => {
  render()
  await new Promise(setImmediate)
}
const press = (match: (item: Record<string, unknown>) => boolean) =>
  (render().find(match)!.onPress as () => void)()
const open = () => press((item) => item.accessibilityLabel === 'Project memory & vault')

beforeEach(() => {
  hooks.reset()
  Object.assign(test.runtime, { connected: true, error: null })
  test.runtime.call.mockReset()
})

it('reports no vault only after the computer answers', async () => {
  test.runtime.call.mockResolvedValue({ vaults: [] })
  open()
  expect(texts()).toContain('Loading…')
  expect(texts()).not.toContain(unassigned)
  await settle()
  expect(texts()).toContain(unassigned)
})

it('shows a failed lookup and loads the vault on retry', async () => {
  test.runtime.call.mockRejectedValue(new Error('Vault store is locked'))
  open()
  await settle()
  expect(texts()).toContain('Vault store is locked')
  expect(texts()).not.toContain(unassigned)
  test.runtime.call.mockResolvedValue({
    vaults: [{ id: 'acme', name: 'Acme', repositoryIds: ['project'] }],
  })
  press((item) => item.label === 'Retry')
  await settle()
  expect(texts()).toContain('Acme')
  expect(texts()).not.toContain('Vault store is locked')
})

it('does not look up the vault of an unreachable computer', async () => {
  Object.assign(test.runtime, { connected: false, error: 'Timed out' })
  open()
  await settle()
  expect(test.runtime.call).not.toHaveBeenCalled()
  expect(texts()).toContain('Offline')
  expect(texts()).not.toContain(unassigned)
})
