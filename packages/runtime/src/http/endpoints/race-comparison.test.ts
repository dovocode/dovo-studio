import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import {
  decode,
  defaultTaskHarness,
  modelRaceResultSchema,
  relayNotificationSchema,
  type RelayNotification,
} from '@dovo/protocol'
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
    expect(
      await (await f.request('/api/snapshot?scope=overview', undefined, 'GET')).json(),
    ).not.toHaveProperty('modelRaceAutoComparisonSupported')
    const s = f.runtime.services
    s.store.update((w) => ({
      ...w,
      repositories: [
        ...w.repositories,
        { id: 'repo', name: 'Project', path: '/fixture', branch: 'main' },
      ],
    }))
    const blocked = await f.request('/api/tasks/race', {
      requestId: randomUUID(),
      repositoryId: 'repo',
      compareWhenReady: true,
      prompt: 'Fix it',
      competitors: [
        { harness: defaultTaskHarness('codex') },
        { harness: defaultTaskHarness('claude') },
      ],
    })
    expect(blocked.status).toBe(403)
    expect(s.store.get().tasks.some((t) => t.raceId)).toBe(false)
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

it('waits once for the first turns and saves the result without an open client', async () => {
  const repo = await fixture()
  const relay = 'http://relay.test'
  vi.stubEnv('DOVO_NOTIFICATION_RELAY_URL', relay)
  vi.stubEnv('DOVO_NOTIFICATION_RELAY_TOKEN', 'r'.repeat(32))
  const delivered: RelayNotification[] = []
  const http = fetch
  vi.stubGlobal('fetch', async (...[url, init]: Parameters<typeof fetch>) => {
    if (url !== relay + '/v1/notifications') return http(url, init)
    if (typeof init?.body !== 'string') throw new Error('Expected a JSON notification')
    delivered.push(decode(relayNotificationSchema, JSON.parse(init.body)))
    return Response.json({ delivered: true, invalidToken: false })
  })
  const gate = deferred<void>()
  const testing = deferred<void>()
  try {
    const f = await setupBotRuntime()
    vi.spyOn(runner, 'regressionIsolationEnabled').mockReturnValue(true)
    expect(
      await (await f.request('/api/snapshot?scope=overview', undefined, 'GET')).json(),
    ).toHaveProperty('modelRaceAutoComparisonSupported', true)
    const tests = vi
      .spyOn(runner, 'testGitTree')
      .mockResolvedValue({ passed: 1, failed: 0, names: ['case'], incomplete: false })
      .mockImplementationOnce(async () => {
        await testing.promise
        return { passed: 0, failed: 1, names: ['case'], incomplete: false }
      })
      .mockResolvedValueOnce({ passed: 0, failed: 1, names: ['case'], incomplete: false })
    const s = f.runtime.services
    s.pushNotifications.register(s.devices.add('Phone', 'test-phone'), {
      platform: 'ios',
      token: 'a'.repeat(64),
      environment: 'sandbox',
      runtimeId: 'paired',
    })
    s.store.update(() => repo.workspace)
    f.runtime.run.mockImplementation(async (run) => {
      await gate.promise
      await writeFile(join(run.cwd, 'answer.js'), 'module.exports=1')
      run.onText('Done')
    })
    const payload = {
      requestId: randomUUID(),
      repositoryId: 'repo',
      compareWhenReady: true,
      prompt: 'Fix it',
      competitors: [
        { harness: defaultTaskHarness('codex') },
        { harness: defaultTaskHarness('claude') },
      ],
    }
    const start = async () =>
      decode(modelRaceResultSchema, await (await f.request('/api/tasks/race', payload)).json())
    const race = await start()
    expect(await start()).toEqual(race)
    const read = async () => (await f.request(path, { action: 'read', raceId: race.raceId })).json()
    expect(await read()).toEqual({ pending: true })
    expect((await f.request(path, { action: 'run', raceId: race.raceId })).status).toBe(409)
    expect(tests).not.toHaveBeenCalled()
    gate.resolve()
    await vi.waitFor(() => expect(tests).toHaveBeenCalledTimes(1), { timeout: 10000 })
    await s.pushNotifications.flush()
    expect(delivered).toEqual([])
    testing.resolve()
    await vi.waitFor(() => expect(tests).toHaveBeenCalledTimes(3), { timeout: 10000 })
    const saved = await read()
    expect(saved).toMatchObject({
      comparison: { candidates: [{ status: 'failed' }, { status: 'passed' }] },
    })
    await s.pushNotifications.flush()
    expect(delivered).toMatchObject([
      {
        title: expect.stringContaining('Comparison ready'),
        body: expect.stringContaining('Only this version passed'),
        data: { kind: 'done', taskId: race.tasks[1]!.id, runtimeId: 'paired' },
      },
    ])
    await f.restart()
    expect(await read()).toEqual(saved)
    expect(await start()).toEqual(race)
    expect(tests).toHaveBeenCalledTimes(3)
    await f.runtime.services.pushNotifications.flush()
    expect(delivered).toHaveLength(1)
    f.runtime.services.store.updateTaskHistory(race.tasks[0]!.id, (t) => ({
      ...t,
      turns: t.turns?.map((turn) => ({
        ...turn,
        checkpoint: { ...turn.checkpoint!, omitted: ['large.js'] },
      })),
    }))
    expect(await read()).toEqual({})
  } finally {
    gate.resolve()
    testing.resolve()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    await repo.cleanup()
  }
})

it('resumes only the original saved checks after a shutdown during verification', async () => {
  const repo = await fixture()
  const f = await setupBotRuntime()
  try {
    vi.spyOn(runner, 'regressionIsolationEnabled').mockReturnValue(true)
    const test = vi
      .spyOn(runner, 'testGitTree')
      .mockResolvedValue({ passed: 1, failed: 0, names: ['case'], incomplete: false })
      .mockImplementationOnce(async (_cwd, _tree, signal) => {
        return new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        )
      })
    f.runtime.services.store.update(() => repo.workspace)
    const input = {
      requestId: randomUUID(),
      repositoryId: 'repo',
      compareWhenReady: true,
      prompt: 'Try two approaches',
      competitors: [
        { harness: defaultTaskHarness('codex') },
        { harness: defaultTaskHarness('claude') },
      ],
    }
    const race = decode(
      modelRaceResultSchema,
      await (await f.request('/api/tasks/race', input)).json(),
    )
    await vi.waitFor(() => expect(test).toHaveBeenCalledOnce(), { timeout: 5000 })
    await f.restart()
    const result = async () =>
      (await f.request(path, { action: 'read', raceId: race.raceId })).json()
    await vi.waitFor(
      async () =>
        expect(await result()).toMatchObject({
          comparison: { candidates: [{ status: 'passed' }, { status: 'passed' }] },
        }),
      { timeout: 3000 },
    )
    expect(await (await f.request('/api/tasks/race', input)).json()).toEqual(race)
    await f.restart()
    expect(await result()).toHaveProperty('comparison')
    expect(f.inputs).toHaveLength(2)
    expect(test).toHaveBeenCalledTimes(4)
  } finally {
    await f.runtime.close()
    await repo.cleanup()
  }
}, 20000)
it('drops damaged, expired and disabled automatic checks on startup', async () => {
  const f = await setupBotRuntime()
  try {
    const enabled = vi.spyOn(runner, 'regressionIsolationEnabled').mockReturnValue(true)
    const check = vi.spyOn(runner, 'testGitTree')
    const insert = (id: string, data: string) =>
      f.runtime.services.db
        .prepare('INSERT INTO documents (id,value) VALUES (?,?)')
        .run('race-pending:' + id, data)
    const pending = () =>
      f.runtime.services.db.prepare("SELECT id FROM documents WHERE id GLOB 'race-pending:*'").all()
    const turns = [
      { id: 'one', turnId: 'one' },
      { id: 'two', turnId: 'two' },
    ]
    insert('expired', JSON.stringify({ turns, deadline: Date.now() - 1 }))
    insert('broken', '{')
    await f.restart()
    expect(pending()).toEqual([])
    enabled.mockReturnValue(false)
    insert('disabled', JSON.stringify({ turns, deadline: Date.now() + 60000 }))
    await f.restart()
    expect(pending()).toEqual([])
    expect(check).not.toHaveBeenCalled()
    expect(f.inputs).toEqual([])
  } finally {
    await f.runtime.close()
  }
})
