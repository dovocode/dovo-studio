import { randomUUID } from 'node:crypto'
import { expect, it } from 'vite-plus/test'
import { decode, defaultTaskHarness, modelRaceResultSchema } from '@dovo/protocol'
import { setupBotRuntime } from '../../testing/bots.js'

it('starts a parallel Best-of-N worktree race idempotently and archives losing competitors on pick', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  s.store.update((w) => ({
    ...w,
    repositories: [
      ...w.repositories,
      { id: 'repo-race', name: 'Demo', path: process.cwd(), branch: 'main' },
    ],
  }))

  const requestId = randomUUID()
  const payload = {
    requestId,
    repositoryId: 'repo-race',
    title: 'Add health check',
    prompt: 'Implement /healthz endpoint',
    competitors: [
      { label: 'Codex', harness: defaultTaskHarness('codex') },
      { label: 'Claude', harness: defaultTaskHarness('claude') },
    ],
  }

  const first = await f.request('/api/tasks/race', payload)
  expect(first.status).toBe(200)
  const race = decode(modelRaceResultSchema, await first.json())
  expect(race.tasks).toHaveLength(2)
  expect(race.tasks.map((t) => t.provider)).toEqual(['codex', 'claude'])

  // Idempotent replay returns the exact same race tasks without spawning duplicates.
  const replay = await f.request('/api/tasks/race', payload)
  expect(replay.status).toBe(200)
  expect(decode(modelRaceResultSchema, await replay.json())).toEqual(race)

  const [winner, loser] = race.tasks
  expect(s.store.taskSummary(winner!.id).execution).toBe('worktree')
  expect(s.store.taskSummary(loser!.id).execution).toBe('worktree')

  const pick = await f.request('/api/tasks/race/pick', {
    winnerId: winner!.id,
    loserIds: [loser!.id],
  })
  expect(pick.status).toBe(200)
  expect(s.store.taskSummary(winner!.id).archived).toBeFalsy()
  expect(s.store.taskSummary(loser!.id).archived).toBe(true)
})
