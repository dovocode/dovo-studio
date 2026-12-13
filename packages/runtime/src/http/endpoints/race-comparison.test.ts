import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { decode, defaultTaskHarness, modelRaceResultSchema } from '@dovo/protocol'
import { fixture } from '../../testing/fixture.js'
import { setupBotRuntime } from '../../testing/bots.js'
import { deferred } from '../../testing/integration.js'
import * as runner from '../../jobs/isolate-regression.js'

const path = '/api/tasks/race/compare'

it('requires host opt-in before accepting any offline race check', async () => {
  vi.stubEnv('DOVO_OFFLINE_NODE_TRIAGE', '0')
  try {
    const f = await setupBotRuntime()
    expect((await f.request(path, { raceId: 'race', action: 'run' })).status).toBe(403)
  } finally {
    vi.unstubAllEnvs()
  }
})

it.runIf(runner.regressionIsolationEnabled())(
  'runs a shared failing suite against isolated checkpoints and invalidates results on change',
  async () => {
    const repo = await fixture()
    const f = await setupBotRuntime()
    try {
      const s = f.runtime.services
      const source = 'module.exports=0'
      const test =
        "require('node:test')('sum',()=>require('node:assert').equal(require('./sum'),42))"
      await writeFile(join(repo.directory, 'sum.js'), source)
      await writeFile(join(repo.directory, 'sum.test.js'), test)
      await s.git.command(repo.directory, ['add', 'sum.js', 'sum.test.js'])
      await s.git.command(repo.directory, ['commit', '-m', 'Failing case'])
      s.store.update(() => repo.workspace)
      f.runtime.run.mockImplementation(async (run) => {
        if (run.agent.provider === 'opencode')
          await writeFile(join(run.cwd, 'sum.test.js'), test.replace('42', '0'))
        else
          await writeFile(
            join(run.cwd, 'sum.js'),
            run.agent.provider === 'codex' ? 'module.exports=42' : 'module.exports=1',
          )
        run.onText('All tests passed')
      })
      const race = decode(
        modelRaceResultSchema,
        await (
          await f.request('/api/tasks/race', {
            requestId: randomUUID(),
            repositoryId: 'repo',
            prompt: 'Fix the failing case',
            competitors: [
              { harness: defaultTaskHarness('codex') },
              { harness: defaultTaskHarness('claude') },
              { harness: defaultTaskHarness('opencode') },
            ],
          })
        ).json(),
      )
      for (const entry of race.tasks) await s.tasks.waitUntilIdle(entry.id)
      const [good, bad, edited] = race.tasks
      const compare = (action: 'read' | 'run') => f.request(path, { raceId: race.raceId, action })
      expect(
        (await f.request(path, { raceId: race.raceId, action: 'run', cwd: repo.directory })).status,
      ).toBe(400)
      const check = await compare('run')
      const result = await check.json()
      expect(check.status).toBe(200)
      expect(result).toMatchObject({
        comparison: {
          baseline: { passed: 0, failed: 1 },
          candidates: expect.arrayContaining([
            expect.objectContaining({
              taskId: good!.id,
              status: 'passed',
              passed: 1,
              failed: 0,
              revision: s.store.task(good!.id).turns!.at(-1)!.checkpoint!.after,
            }),
            expect.objectContaining({ taskId: bad!.id, status: 'failed', passed: 0, failed: 1 }),
            expect.objectContaining({ taskId: edited!.id, status: 'changed-inputs' }),
          ]),
        },
      })
      expect(await readFile(join(repo.directory, 'sum.js'), 'utf8')).toBe(source)
      expect(
        await readFile(join((await s.checkouts.reviewDirectory(bad!.id))!, 'sum.js'), 'utf8'),
      ).toBe('module.exports=1')
      expect(f.inputs).toHaveLength(3)
      await f.restart()
      expect(await (await compare('read')).json()).toEqual(result)
      f.runtime.services.store.updateTaskHistory(good!.id, (t) => ({
        ...t,
        turns: t.turns?.map((turn) => ({
          ...turn,
          checkpoint: {
            ...turn.checkpoint!,
            undone: { at: new Date().toISOString(), backup: 'backup' },
          },
        })),
      }))
      expect(await (await compare('read')).json()).toEqual({})
      expect((await compare('run')).status).toBe(409)
    } finally {
      await f.runtime.close()
      await repo.cleanup()
    }
  },
  90000,
)

it('discards late results after a new turn and serializes offline comparisons', async () => {
  const repo = await fixture()
  const f = await setupBotRuntime()
  const started = deferred<void>()
  const finish = deferred<void>()
  try {
    vi.spyOn(runner, 'regressionIsolationEnabled').mockReturnValue(true)
    const s = f.runtime.services
    const base = await s.git.workingTreeId(repo.directory)
    const tasks = ['one', 'two'].map((id) => ({
      ...f.draft(),
      id,
      repositoryId: 'repo',
      raceId: 'race',
      execution: 'worktree' as const,
      status: 'review' as const,
      turns: [
        {
          id,
          assistantId: id,
          agentId: 'agent',
          provider: 'codex' as const,
          status: 'completed' as const,
          model: 'fixture',
          startedAt: '',
          checkpoint: { before: base, after: base, files: [], omitted: [] },
        },
      ],
    }))
    s.store.update(() => ({ ...repo.workspace, tasks }))
    const result = { passed: 1, failed: 0, names: ['case'], incomplete: false }
    const test = vi
      .spyOn(runner, 'testGitTree')
      .mockResolvedValue(result)
      .mockImplementationOnce(async () => {
        started.resolve()
        await finish.promise
        return result
      })
    const run = () => f.request(path, { raceId: 'race', action: 'run' })
    const pending = run()
    await started.promise
    expect((await run()).status).toBe(409)
    expect(test).toHaveBeenCalledTimes(1)
    s.store.updateTaskHistory('one', (t) => ({
      ...t,
      turns: [...t.turns!, { ...t.turns![0]!, id: 'new' }],
    }))
    finish.resolve()
    expect((await pending).status).toBe(409)
    expect(await (await f.request(path, { raceId: 'race', action: 'read' })).json()).toEqual({})
    test.mockResolvedValueOnce(result).mockResolvedValueOnce({ ...result, names: ['other'] })
    expect(await (await run()).json()).toMatchObject({
      comparison: {
        candidates: expect.arrayContaining([
          expect.objectContaining({ status: 'different-tests' }),
        ]),
      },
    })
    expect((await f.request('/api/tasks/lifecycle', { id: 'one', action: 'delete' })).status).toBe(
      200,
    )
    expect(
      s.db.prepare('SELECT value FROM documents WHERE id=?').get('race-comparison:race'),
    ).toBeUndefined()
  } finally {
    finish.resolve()
    await f.runtime.close()
    await repo.cleanup()
  }
})
