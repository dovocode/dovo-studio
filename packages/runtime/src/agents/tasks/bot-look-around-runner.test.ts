import { randomUUID } from 'node:crypto'
import { afterEach, expect, it } from 'vite-plus/test'
import { defaultBotLookAroundConfig, SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { runBotLookAround, tickScheduledBotLookArounds } from './bot-look-around-runner.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup(enabled = true) {
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'look-around-runner-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const now = new Date().toISOString()
  s.store.update((workspace) => ({
    ...workspace,
    agents: [
      {
        id: 'scout',
        name: 'Scout',
        provider: 'claude',
        model: 'claude-haiku-5-5',
        instructions: 'Scout only',
        permission: 'full-access',
        endpoint: '',
      },
    ],
    tasks: [
      {
        id: 'bot',
        title: 'Build watcher',
        repositoryId: SCRATCH_PROJECT_ID,
        agentId: '',
        harness: {
          provider: 'codex',
          model: 'gpt-6-sol',
          instructions: '',
          permission: 'workspace-write',
          endpoint: '',
        },
        status: 'done',
        createdAt: now,
        messages: [],
        files: [],
        draft: '',
        example: false,
        bot: {
          role: 'Watch builds',
          responsibilities: 'Watch builds',
          state: 'active',
          revision: randomUUID(),
          createdAt: now,
          updatedAt: now,
          lookAround: { ...defaultBotLookAroundConfig(), enabled, respectQuietHours: false },
        },
      },
    ],
  }))
  const rate = (count: number, feedback: 'useful' | 'not_useful' = 'not_useful') => {
    for (let index = 0; index < count; index++) {
      const { suggestion } = s.botSuggestions.propose('bot', {
        title: `Suggestion ${randomUUID()}`,
        why: 'Found something',
      })
      s.botSuggestions.recordFeedback(suggestion!.id, feedback)
    }
  }
  // A Sunday, outside the default weekday schedule: the tick applies pauses without starting work.
  const tick = () => tickScheduledBotLookArounds(s, Date.parse('2026-12-27T12:01:00Z'))
  const lookAround = () => s.store.task('bot').bot?.lookAround
  const setEnabled = (value: boolean) =>
    s.store.updateTask('bot', (task) => ({
      ...task,
      bot: { ...task.bot!, lookAround: { ...task.bot!.lookAround!, enabled: value } },
    }))
  return { s, rate, tick, lookAround, setEnabled }
}

it.each(['useful', 'not_useful'] as const)(
  'keeps the scheduled Look Around running after one %s rating',
  async (feedback) => {
    const { s, rate, tick, lookAround } = await setup()
    rate(1, feedback)
    await tick()
    expect(lookAround()?.enabled).toBe(true)
    expect(s.botSuggestions.getConfig('bot').proactiveRules).toHaveLength(1)
    expect(await runBotLookAround(s, 'bot', { startWorker: false })).toMatchObject({
      started: true,
    })
  },
)

it('pauses after five Not useful ratings in a row and counts again once re-enabled', async () => {
  const { s, rate, tick, lookAround, setEnabled } = await setup()
  rate(4)
  rate(1, 'useful')
  rate(4)
  await tick()
  expect(lookAround()?.enabled).toBe(true)
  rate(1)
  await tick()
  expect(lookAround()?.enabled).toBe(false)
  expect(await runBotLookAround(s, 'bot', { startWorker: false })).toMatchObject({
    skippedReason: 'Look around is disabled.',
  })
  setEnabled(true)
  rate(1)
  await tick()
  expect(lookAround()?.enabled).toBe(true)
})

it('does not carry ratings from a disabled Look Around into its next enable', async () => {
  const { rate, tick, lookAround, setEnabled } = await setup(false)
  rate(5)
  await tick()
  setEnabled(true)
  await tick()
  expect(lookAround()?.enabled).toBe(true)
})

it('runs Look Around on the configured scout agent, still read-only', async () => {
  const { s } = await setup()
  const worker = async () => {
    const result = await runBotLookAround(s, 'bot', { manual: true, startWorker: false })
    return s.store.task(result.workerTaskId!)
  }
  expect((await worker()).harness).toMatchObject({ provider: 'codex', permission: 'read-only' })
  s.botIntelligence.setTierConfig('bot', { scoutAgentId: 'scout' })
  const scouted = await worker()
  expect(scouted.agentId).toBe('scout')
  expect(scouted.harness).toMatchObject({
    provider: 'claude',
    model: 'claude-haiku-5-5',
    instructions: 'Scout only',
    permission: 'read-only',
  })
})
