import { afterEach, expect, it, vi } from 'vite-plus/test'
import { McpSessionStates } from './mcp-session-states.js'

afterEach(() => vi.useRealTimers())

it('keeps the terminals of an active run while many other runs start', () => {
  const states = new McpSessionStates()
  states.use('active').terminals.add('terminal')
  states.use('idle').terminals.add('terminal')
  for (let index = 0; index < 200; index++) {
    states.use(`run-${index}`)
    states.use('active')
  }
  expect(states.use('active').terminals).toEqual(new Set(['terminal']))
  expect(states.use('idle').terminals).toEqual(new Set())
})

it('frees expired results of idle runs when another run starts', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const states = new McpSessionStates()
  const idle = states.use('idle')
  idle.codeResults.retain('task', 'large', Date.now(), 0)
  vi.setSystemTime(Date.now() + 59 * 60_000)
  states.use('early')
  expect(idle.codeResults.retainedBytes).toBe(7)
  vi.setSystemTime(Date.now() + 60_000)
  states.use('late')
  expect(idle.codeResults.retainedBytes).toBe(0)
})
