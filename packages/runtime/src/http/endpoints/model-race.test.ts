import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { decode, defaultTaskHarness, modelRaceResultSchema } from '@dovo/protocol'
import { setupBotRuntime } from '../../testing/bots.js'
import { deferred } from '../../testing/integration.js'

it('starts a race idempotently and removes dirty worktrees only on explicit cleanup', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const root = await mkdtemp(join(tmpdir(), 'dovo-race-test-'))
  try {
    const repoPath = join(root, 'repo')
    await mkdir(repoPath, { recursive: true })
    await s.git.command(repoPath, ['init', '-b', 'main'])
    await s.git.command(repoPath, ['config', 'user.email', 'test@dovo.test'])
    await s.git.command(repoPath, ['config', 'user.name', 'Test'])
    await writeFile(join(repoPath, 'README.md'), 'hello\n', 'utf8')
    await s.git.command(repoPath, ['add', 'README.md'])
    await s.git.command(repoPath, ['commit', '-m', 'init'])

    s.store.update((w) => ({
      ...w,
      repositories: [
        ...w.repositories,
        { id: 'repo-race', name: 'Demo', path: repoPath, branch: 'main' },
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
        { label: 'Keep', harness: defaultTaskHarness('codex') },
      ],
    }

    const before = s.store.get().tasks.length
    const removed = await f.request('/api/tasks/race', {
      ...payload,
      requestId: randomUUID(),
      competitors: [payload.competitors[0], { agentId: 'removed' }],
    })
    expect(removed.status).toBe(409)
    expect(s.store.get().tasks).toHaveLength(before)
    expect(f.inputs).toEqual([])

    const first = await f.request('/api/tasks/race', payload)
    expect(first.status).toBe(200)
    const race = decode(modelRaceResultSchema, await first.json())
    expect(race.tasks).toHaveLength(3)
    expect(race.tasks.map((t) => t.provider)).toEqual(['codex', 'claude', 'codex'])

    // Idempotent replay returns the exact same race tasks without spawning duplicates.
    const replay = await f.request('/api/tasks/race', payload)
    expect(replay.status).toBe(200)
    expect(decode(modelRaceResultSchema, await replay.json())).toEqual(race)

    const [winner, loser, kept] = race.tasks
    const winnerSummary = s.store.taskSummary(winner!.id)
    const loserSummary = s.store.taskSummary(loser!.id)
    expect(winnerSummary.execution).toBe('worktree')
    expect(loserSummary.execution).toBe('worktree')
    expect(winnerSummary.raceId).toBe(race.raceId)
    expect(loserSummary.raceId).toBe(race.raceId)
    expect(winnerSummary.raceLabel).toBe('Codex')
    expect(loserSummary.raceLabel).toBe('Claude')

    // Materialize the losing competitor's worktree and leave an uncommitted edit in it.
    const loserDir = await s.checkouts.directory(loser!.id)
    await writeFile(join(loserDir, 'scratch.txt'), 'uncommitted competitor edit\n', 'utf8')
    expect(existsSync(loserDir)).toBe(true)

    const unrelated = f.draft()
    s.store.update((w) => ({ ...w, tasks: [...w.tasks, unrelated] }))
    const invalid = await f.request('/api/tasks/race/pick', {
      winnerId: winner!.id,
      loserIds: [loser!.id, unrelated.id],
      removeWorktrees: true,
    })
    expect(invalid.status).toBe(409)
    expect(s.store.taskSummary(unrelated.id).archived).toBeFalsy()
    expect(s.store.taskSummary(loser!.id).archived).toBeFalsy()
    expect(existsSync(loserDir)).toBe(true)

    const keptDir = await s.checkouts.directory(kept!.id)
    const scratch = join(keptDir, 'draft.txt')
    await writeFile(scratch, 'uncommitted draft')
    const archive = await f.request('/api/tasks/race/pick', {
      winnerId: winner!.id,
      loserIds: [kept!.id],
    })
    expect(archive.status).toBe(200)
    expect(s.store.taskSummary(kept!.id).archived).toBe(true)
    expect(existsSync(scratch)).toBe(true)

    const pick = await f.request('/api/tasks/race/pick', {
      winnerId: winner!.id,
      loserIds: [loser!.id],
      removeWorktrees: true,
    })
    expect(pick.status).toBe(200)
    const pickJson = (await pick.json()) as {
      ok: boolean
      archivedIds: string[]
      removedWorktrees: number
    }
    expect(pickJson.ok).toBe(true)
    expect(pickJson.removedWorktrees).toBe(1)
    expect(s.store.taskSummary(winner!.id).archived).toBeFalsy()
    expect(s.store.taskSummary(loser!.id).archived).toBe(true)
    expect(existsSync(loserDir)).toBe(false)
  } finally {
    await f.runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps one active winner when two clients pick opposite results', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const raceId = randomUUID()
  const [a, b] = ['a', 'b'].map((id) => ({ ...f.draft(), id, raceId, status: 'review' as const }))
  s.store.update((w) => ({ ...w, tasks: [...w.tasks, a!, b!] }))
  const started = deferred<void>()
  const finish = deferred<void>()
  vi.spyOn(s.agents, 'releaseTask').mockImplementationOnce(async () => {
    started.resolve()
    await finish.promise
  })
  const pick = (winnerId: string, loserId: string) =>
    f.request('/api/tasks/race/pick', { winnerId, loserIds: [loserId] })
  const first = pick('a', 'b')
  await started.promise
  const concurrent = await pick('b', 'a')
  finish.resolve()
  expect((await first).status).toBe(200)
  expect(concurrent.status).toBe(409)
  expect((await pick('b', 'a')).status).toBe(409)
  expect((await pick('a', 'b')).status).toBe(200)
  expect(s.store.taskSummary('a').archived).toBeFalsy()
  expect(s.store.taskSummary('b').archived).toBe(true)
})
