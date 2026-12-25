import { afterEach, expect, it, vi } from 'vite-plus/test'
import { deferred } from '../testing/integration.js'
import { McpSessionStates } from './mcp-session-states.js'

afterEach(() => vi.useRealTimers())

const resultsOf = (states: McpSessionStates, run: string) =>
  states.use(run, async (codeResults) => codeResults)
const startRuns = async (states: McpSessionStates, name: string) => {
  for (let index = 0; index < 200; index++) await resultsOf(states, `${name}-${index}`)
}

it('keeps the results of an active run while many other runs start', async () => {
  const states = new McpSessionStates()
  const active = await resultsOf(states, 'active')
  const idle = await resultsOf(states, 'idle')
  for (let index = 0; index < 200; index++) {
    await resultsOf(states, `run-${index}`)
    await resultsOf(states, 'active')
  }
  expect(await resultsOf(states, 'active')).toBe(active)
  expect(await resultsOf(states, 'idle')).not.toBe(idle)
})

it('keeps a run during its request and lets go of it afterwards', async () => {
  const states = new McpSessionStates()
  const before = await resultsOf(states, 'running')
  const finish = deferred<void>()
  const request = states.use('running', () => finish.promise)
  await startRuns(states, 'during')
  expect(await resultsOf(states, 'running')).toBe(before)
  finish.resolve()
  await request
  await startRuns(states, 'after')
  expect(await resultsOf(states, 'running')).not.toBe(before)
})

it('lets go of a run after its request fails', async () => {
  const states = new McpSessionStates()
  const before = await resultsOf(states, 'failing')
  const failed = states.use('failing', async () => {
    throw new Error('request failed')
  })
  await expect(failed).rejects.toThrow('request failed')
  await startRuns(states, 'after')
  expect(await resultsOf(states, 'failing')).not.toBe(before)
})

it('frees expired results of idle runs when another run starts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const states = new McpSessionStates()
  const idle = await resultsOf(states, 'idle')
  idle.retain('task', 'large', Date.now(), 0)
  vi.setSystemTime(Date.now() + 59 * 60_000)
  await resultsOf(states, 'early')
  expect(idle.retainedBytes).toBe(7)
  vi.setSystemTime(Date.now() + 60_000)
  await resultsOf(states, 'late')
  expect(idle.retainedBytes).toBe(0)
})
