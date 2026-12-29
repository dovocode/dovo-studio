import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { defaultTaskHarness, turnEndLabel } from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { runtimeIntegration } from '../../testing/integration.js'
import { ProviderFailure } from './provider-failure.js'
import { ProviderConnectionLost, ProviderEndedTurn, turnEndCause } from './turn-end.js'
import type { AgentAdapter, AgentRun } from './types.js'

vi.setConfig(runtimeIntegration)

describe('recorded turn endings', () => {
  let runtime: Awaited<ReturnType<typeof startRuntime>>
  let cleanup: () => Promise<unknown>
  beforeEach(async () => {
    const files = await fixture()
    cleanup = files.cleanup
    runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: 'turn-end-cause-test-token-of-32-characters',
      port: 0,
    })
    runtime.services.store.update(() => files.workspace)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await runtime.close()
    await cleanup()
  })

  async function runTurn(run: AgentAdapter['run']) {
    const s = runtime.services
    const execute = vi.fn<AgentAdapter['run']>(run)
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: execute,
    })
    const task = s.tasks.create({
      title: 'End a turn',
      repositoryId: 'repo',
      agentId: '',
      objective: 'Run',
      harness: defaultTaskHarness('acp'),
    })
    const started = await s.tasks.start(task.id)
    return { task, execute, done: started.done.catch(() => undefined) }
  }
  const waitForStop = (run: AgentRun) =>
    new Promise<void>((resolve) =>
      run.signal.addEventListener('abort', () => resolve(), { once: true }),
    )

  it.each([
    ['provider', 'Ended by provider', new ProviderEndedTurn('ACP stopped: cancelled')],
    ['connection', 'Connection lost', new ProviderConnectionLost('ACP agent exited (1)')],
    [undefined, undefined, new Error('Something else failed')],
  ] as const)('keeps the reply and records %s', async (cause, label, error) => {
    const turn = await runTurn(async (run) => {
      run.onSession('session')
      run.onText('Partial answer')
      throw error
    })
    await turn.done
    const task = runtime.services.store.task(turn.task.id)
    const [last] = task.turns!.slice(-1)
    expect(task.turns).toHaveLength(1)
    expect(last).toMatchObject({ status: 'failed' })
    expect(last!.endCause).toBe(cause)
    expect(turnEndLabel(last!)).toBe(label)
    expect(task.messages.at(-1)?.text).toBe('Partial answer')
    expect(task.queuePaused).toBe(true)
    expect(turn.execute).toHaveBeenCalledTimes(1)
  })

  it('records one outcome when Stop races a provider cancellation', async () => {
    let signalReady!: () => void
    const ready = new Promise<void>((resolve) => {
      signalReady = resolve
    })
    const turn = await runTurn(async (run) => {
      run.onSession('session')
      run.onText('Partial answer')
      signalReady()
      await waitForStop(run)
      throw new ProviderEndedTurn('ACP stopped: cancelled')
    })
    await ready
    runtime.services.tasks.cancel(turn.task.id)
    await turn.done
    const task = runtime.services.store.task(turn.task.id)
    expect(task.turns).toHaveLength(1)
    expect(task.turns![0]).toMatchObject({ status: 'cancelled', endCause: 'user' })
    expect(turnEndLabel(task.turns![0]!)).toBe('Stopped by you')
    expect(task.messages.at(-1)?.text).toBe('Partial answer')
    expect(turn.execute).toHaveBeenCalledTimes(1)
  })
})

it('reads the cause through wrapped failures and ignores other cancellations', () => {
  const running = new AbortController().signal
  const lost = new ProviderConnectionLost('gone')
  expect(turnEndCause(new ProviderFailure('unavailable', lost), running)).toBe('connection')
  expect(turnEndCause(lost, AbortSignal.abort(new Error('Runtime shutting down')))).toBeUndefined()
  expect(turnEndLabel({ status: 'completed', endCause: 'provider' })).toBeUndefined()
})
