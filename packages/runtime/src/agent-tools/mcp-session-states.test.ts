import { afterEach, expect, it, vi } from 'vite-plus/test'
import { deferred } from '../testing/integration.js'
import { McpSessionStates } from './mcp-session-states.js'

afterEach(() => vi.useRealTimers())

const noTerminals = () => new Set<string>()
const stateOf = (states: McpSessionStates, run: string, open = noTerminals) =>
  states.use(run, open, async (state) => state)

it('keeps the results of an active run while many other runs start', async () => {
  const states = new McpSessionStates()
  const active = await stateOf(states, 'active')
  const idle = await stateOf(states, 'idle')
  for (let index = 0; index < 200; index++) {
    await stateOf(states, `run-${index}`)
    await stateOf(states, 'active')
  }
  expect(await stateOf(states, 'active')).toBe(active)
  expect(await stateOf(states, 'idle')).not.toBe(idle)
})

it('keeps idle runs that own an open terminal and drops them after it closes', async () => {
  const states = new McpSessionStates()
  const open = new Set(['build', 'server'])
  const build = await stateOf(states, 'build-run', () => open)
  build.terminals.add('build')
  const server = await stateOf(states, 'server-run', () => open)
  server.terminals.add('server')
  const startRuns = async (name: string) => {
    for (let index = 0; index < 200; index++) await stateOf(states, `${name}-${index}`, () => open)
  }
  await startRuns('first')
  expect(await stateOf(states, 'build-run', () => open)).toBe(build)
  expect(await stateOf(states, 'server-run', () => open)).toBe(server)
  open.delete('build')
  await startRuns('second')
  expect(await stateOf(states, 'build-run', () => open)).not.toBe(build)
  expect(await stateOf(states, 'server-run', () => open)).toBe(server)
})

it('frees expired results of idle runs when another run starts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const states = new McpSessionStates()
  const idle = await stateOf(states, 'idle')
  idle.codeResults.retain('task', 'large', Date.now(), 0)
  vi.setSystemTime(Date.now() + 59 * 60_000)
  await stateOf(states, 'early')
  expect(idle.codeResults.retainedBytes).toBe(7)
  vi.setSystemTime(Date.now() + 60_000)
  await stateOf(states, 'late')
  expect(idle.codeResults.retainedBytes).toBe(0)
})

it('keeps a run while its request is still opening a terminal', async () => {
  const states = new McpSessionStates()
  const open = new Set<string>()
  const launch = deferred<string>()
  const request = states.use(
    'launching',
    () => open,
    async (state) => {
      const id = await launch.promise
      open.add(id)
      state.terminals.add(id)
    },
  )
  for (let index = 0; index < 200; index++) await stateOf(states, `run-${index}`, () => open)
  launch.resolve('build')
  await request
  for (let index = 200; index < 400; index++) await stateOf(states, `run-${index}`, () => open)
  expect((await stateOf(states, 'launching', () => open)).terminals).toEqual(new Set(['build']))
})

it('lets go of a run after its request fails', async () => {
  const states = new McpSessionStates()
  const before = await stateOf(states, 'failing')
  const failed = states.use('failing', noTerminals, async () => {
    throw new Error('launch failed')
  })
  await expect(failed).rejects.toThrow('launch failed')
  for (let index = 0; index < 200; index++) await stateOf(states, `run-${index}`)
  expect(await stateOf(states, 'failing')).not.toBe(before)
})
