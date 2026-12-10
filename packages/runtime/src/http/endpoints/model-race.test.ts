import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { decode, defaultTaskHarness, modelRaceResultSchema } from '@dovo/protocol'
import { setupBotRuntime } from '../../testing/bots.js'

it('starts a parallel Best-of-N worktree race idempotently, persists race metadata, and removes dirty loser worktrees on pick', async () => {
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
