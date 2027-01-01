import { defaultTaskHarness, type Agent } from '@dovo/protocol'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { hooks } from '../tasks/test-hooks'
import { useModelCatalog } from './use-model-catalog'

const test = vi.hoisted(() => {
  const readRuntime = vi.fn<(...args: unknown[]) => Promise<unknown>>()
  return {
    runtime: {
      profile: { id: 'mac', name: 'Mac', connection: { address: 'http://mac', token: 'token' } },
      overviews: [],
      snapshot: null,
      connected: true,
      readRuntime,
    },
  }
})
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...(await import('../tasks/test-hooks')).hooks,
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null, setItem: async () => {} },
}))
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: {},
  digestStringAsync: async (_algorithm: unknown, key: string) => key,
}))
vi.mock('../runtime/state/app-active', () => ({ useAppActive: () => true }))
vi.mock('../runtime/state/application-state', () => ({ useApplicationState: hooks.useState }))
vi.mock('../runtime/connection/provider', () => ({
  useRuntimeSelector: (select: (runtime: unknown) => unknown) => select(test.runtime),
}))

const agent = (change: Partial<Agent>): Agent => ({
  ...defaultTaskHarness('codex'),
  id: 'agent',
  name: 'Agent',
  ...change,
})
const render = (value: Agent) => hooks.render(() => useModelCatalog(value))
const respond = (catalog: unknown) =>
  test.runtime.readRuntime.mockImplementation(async (_profile, path) =>
    path === '/api/agents/models' ? catalog : null,
  )

beforeEach(() => {
  vi.useFakeTimers()
  hooks.reset()
  test.runtime.connected = true
  test.runtime.readRuntime.mockReset()
  return () => vi.useRealTimers()
})

it('reports loading from the first render until discovery settles', async () => {
  respond({ models: [{ id: 'gpt', name: 'GPT' }], reasoning: [] })
  const codex = agent({ configDirectory: '/first' })
  expect(render(codex)).toMatchObject({ catalog: null, loading: true })
  expect(render(codex).loading).toBe(true)
  await vi.runAllTimersAsync()
  expect(render(codex)).toMatchObject({ loading: false, error: '' })
  expect(render(codex).catalog?.models.map(({ id }) => id)).toEqual(['gpt'])
})

it('stops loading after a computer reports that it has no models', async () => {
  respond({ models: [], reasoning: [] })
  const codex = agent({ configDirectory: '/empty' })
  render(codex)
  await vi.runAllTimersAsync()
  expect(render(codex)).toMatchObject({ loading: false, catalog: { models: [] } })
})

it('does not claim to load while the computer is offline', () => {
  test.runtime.connected = false
  expect(render(agent({ configDirectory: '/offline' }))).toMatchObject({
    canDiscover: false,
    loading: false,
  })
})

it('discovers models of an ACP agent that starts from an executable path', async () => {
  respond({ models: [], reasoning: [] })
  const acp = { ...defaultTaskHarness('acp'), id: 'agent', name: 'Agent' }
  expect(render(acp).canDiscover).toBe(false)
  expect(render({ ...acp, executablePath: '   ' }).canDiscover).toBe(false)
  hooks.reset()
  const local = { ...acp, executablePath: '/opt/agent/bin/acp' }
  expect(render(local).canDiscover).toBe(true)
  await vi.runAllTimersAsync()
  expect(test.runtime.readRuntime).toHaveBeenCalledWith(
    test.runtime.profile,
    '/api/agents/models',
    expect.objectContaining({ executablePath: '/opt/agent/bin/acp' }),
    expect.anything(),
  )
})

it('uses the new route when the connection of a computer changes', async () => {
  test.runtime.readRuntime.mockRejectedValue(new Error('This computer connection changed.'))
  const codex = agent({ configDirectory: '/moved' })
  const connection = { ...test.runtime.profile.connection, runtimeId: 'runtime' }
  test.runtime.profile = { ...test.runtime.profile, connection }
  render(codex)
  await vi.runAllTimersAsync()
  expect(render(codex).error).toContain('connection changed')
  respond({ models: [{ id: 'gpt', name: 'GPT' }], reasoning: [] })
  test.runtime.profile = {
    ...test.runtime.profile,
    connection: { ...connection, address: 'http://10.0.0.2' },
  }
  render(codex)
  await vi.runAllTimersAsync()
  expect(render(codex)).toMatchObject({ error: '', catalog: { models: [{ id: 'gpt' }] } })
})
