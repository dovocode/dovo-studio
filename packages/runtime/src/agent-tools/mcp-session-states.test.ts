import { afterEach, expect, it, vi } from 'vite-plus/test'
import { McpSessionStates } from './mcp-session-states.js'

afterEach(() => vi.useRealTimers())

const noTerminals = () => new Set<string>()

it('keeps the results of an active run while many other runs start', () => {
  const states = new McpSessionStates()
  const active = states.use('active', noTerminals)
  const idle = states.use('idle', noTerminals)
  for (let index = 0; index < 200; index++) {
    states.use(`run-${index}`, noTerminals)
    states.use('active', noTerminals)
  }
  expect(states.use('active', noTerminals)).toBe(active)
  expect(states.use('idle', noTerminals)).not.toBe(idle)
})

it('keeps idle runs that own an open terminal and drops them after it closes', () => {
  const states = new McpSessionStates()
  const open = new Set(['build', 'server'])
  const build = states.use('build-run', () => open)
  build.terminals.add('build')
  const server = states.use('server-run', () => open)
  server.terminals.add('server')
  const startRuns = (name: string) => {
    for (let index = 0; index < 200; index++) states.use(`${name}-${index}`, () => open)
  }
  startRuns('first')
  expect(states.use('build-run', () => open)).toBe(build)
  expect(states.use('server-run', () => open)).toBe(server)
  open.delete('build')
  startRuns('second')
  expect(states.use('build-run', () => open)).not.toBe(build)
  expect(states.use('server-run', () => open)).toBe(server)
})

it('frees expired results of idle runs when another run starts', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const states = new McpSessionStates()
  const idle = states.use('idle', noTerminals)
  idle.codeResults.retain('task', 'large', Date.now(), 0)
  vi.setSystemTime(Date.now() + 59 * 60_000)
  states.use('early', noTerminals)
  expect(idle.codeResults.retainedBytes).toBe(7)
  vi.setSystemTime(Date.now() + 60_000)
  states.use('late', noTerminals)
  expect(idle.codeResults.retainedBytes).toBe(0)
})
