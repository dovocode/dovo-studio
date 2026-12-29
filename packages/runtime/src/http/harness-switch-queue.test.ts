import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { runClientEffect } from '@dovo/client-runtime'
import {
  defaultTaskHarness,
  harnessSwitchQueue,
  type ContinueHarnessInput,
  type TurnSettings,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { runtimeIntegration, waitForRuntime } from '../testing/integration.js'
import type { AgentAdapter } from '../agents/execution/types.js'

vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

/** An idle Codex thread with one answered turn and two messages held by a paused queue. */
async function threadWithHeldMessages() {
  const files = await fixture()
  const token = 'harness-switch-queue-test-token-of-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(files.cleanup, () => runtime.close())
  const s = runtime.services
  s.store.update(() => files.workspace)
  const turns: Array<{ provider: string; prompt: string }> = []
  vi.spyOn(s.agents, 'get').mockImplementation(async (provider) => ({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      turns.push({ provider, prompt: run.prompt })
      run.onText('Done')
    },
  }))
  const codex = defaultTaskHarness('codex')
  const task = s.tasks.create({
    title: 'Switch',
    repositoryId: 'repo',
    agentId: '',
    objective: 'First turn',
    harness: codex,
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTask(task.id, (current) => ({ ...current, queuePaused: true }))
  const override: TurnSettings = {
    provider: codex.provider,
    model: 'chosen-codex-model',
    reasoning: codex.reasoning ?? '',
  }
  const queue = (id: string, text: string, settings?: TurnSettings) =>
    runClientEffect(s.tasks.sendEffect(task.id, id, text, [], false, false, settings))
  await queue('plain', 'Check the migration')
  await queue('override', 'Use the other model', override)
  const switchHarness = async (input: Partial<ContinueHarnessInput> = {}) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/tasks/continue-harness`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: task.id,
        requestId: randomUUID(),
        harness: defaultTaskHarness('claude'),
        stop: false,
        ...input,
      }),
    })
    return response.status
  }
  return { s, id: task.id, turns, switchHarness }
}

it('keeps queued messages as paused drafts and sends nothing until one is resumed', async () => {
  const { s, id, turns, switchHarness } = await threadWithHeldMessages()
  expect(turns).toHaveLength(1)
  expect(await switchHarness()).toBe(409)
  expect(s.store.taskSummary(id).harness).toMatchObject({ provider: 'codex' })

  const approved = { requestId: randomUUID(), keepQueue: true as const }
  expect(await switchHarness(approved)).toBe(200)
  expect(await switchHarness(approved)).toBe(200)
  const switched = s.store.taskSummary(id)
  expect(switched.harness).toMatchObject({ provider: 'claude' })
  expect(switched.queue).toMatchObject([
    { id: 'plain', text: 'Check the migration', paused: true },
    { id: 'override', text: 'Use the other model', paused: true },
  ])
  expect(harnessSwitchQueue(switched.queue, defaultTaskHarness('claude'))).toMatchObject([
    { id: 'plain' },
    { id: 'override', issue: expect.stringContaining('previous harness') },
  ])
  expect(() => s.tasks.queue.setPaused(id, 'override', false)).toThrow('current harness')
  expect(turns).toHaveLength(1)

  s.tasks.queue.setPaused(id, 'plain', false)
  await s.tasks.start(id)
  await waitForRuntime(() => expect(s.store.taskSummary(id).activeRunId).toBeUndefined())
  expect(turns).toHaveLength(2)
  expect(turns[1]).toMatchObject({ provider: 'claude' })
  expect(turns[1]!.prompt).toContain('Check the migration')
  expect(turns[1]!.prompt).not.toContain('Use the other model')
  expect(s.store.taskSummary(id).queue).toMatchObject([{ id: 'override', paused: true }])
})
