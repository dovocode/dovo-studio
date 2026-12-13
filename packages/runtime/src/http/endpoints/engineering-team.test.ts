import * as checks from '../../jobs/team-challenge.js'
import { deferred } from '../../testing/integration.js'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { decode, teamResponseSchema } from '@dovo/protocol'
import { fixture } from '../../testing/fixture.js'
import { setupBotRuntime } from '../../testing/bots.js'
import { regressionIsolationEnabled } from '../../jobs/isolate-regression.js'

const path = '/api/tasks/engineering-team'
async function example() {
  const repo = await fixture()
  const f = await setupBotRuntime()
  const s = f.runtime.services
  await writeFile(join(repo.directory, 'sum.js'), 'module.exports=0')
  await writeFile(
    join(repo.directory, 'sum.test.js'),
    "require('node:test')('number',()=>require('node:assert').equal(typeof require('./sum'),'number'))",
  )
  const revision = await s.git.workingTreeId(repo.directory)
  const task = {
    ...f.draft(),
    repositoryId: 'repo',
    status: 'review' as const,
    messages: [{ id: 'm', role: 'assistant' as const, text: 'Initial' }],
    turns: [
      {
        id: 't',
        assistantId: 'm',
        agentId: 'agent',
        provider: 'codex' as const,
        status: 'completed' as const,
        model: 'fixture',
        startedAt: new Date().toISOString(),
        checkpoint: { before: revision, after: revision, files: [], omitted: [] },
      },
    ],
  }
  s.store.update(() => ({ ...repo.workspace, tasks: [task] }))
  const selection = { taskId: task.id, turnId: 't', revision }
  const requestId = randomUUID()
  const start = { action: 'start', requestId, objective: 'Return the answer' }
  const post = (cmd: object) => f.request(path, { ...selection, ...cmd })
  async function read(cmd: object = { action: 'read' }) {
    const response = await post(cmd)
    const result = await response.json()
    expect(response.status).toBe(200)
    return decode(teamResponseSchema, result)
  }
  return { repo, f, start, post, read, requestId }
}
it.runIf(regressionIsolationEnabled())(
  'challenges a builder, retests one repair and remembers the approved specialist across restarts',
  async () => {
    const { repo, f, start, post, read, requestId } = await example()
    try {
      f.runtime.run.mockImplementation(async (run) => {
        const prompt = f.runtime.services.store
          .task(run.taskId!)
          .messages.filter((m) => m.role === 'user')
          .at(-1)!.text
        if (prompt.startsWith('Challenger')) {
          await writeFile(
            join(run.cwd, 'dovo-challenge.test.cjs'),
            "require('node:test')('answer',()=>require('node:assert').equal(require('./sum'),42))",
          )
          run.onText('Specialist: Check the result against the expected answer.')
        } else {
          await writeFile(
            join(run.cwd, 'sum.js'),
            prompt.startsWith('Repair') ? 'module.exports=42' : 'module.exports=1',
          )
          run.onText('Fixed')
        }
      })
      expect((await post({ ...start, cwd: repo.directory })).status).toBe(400)
      const [first, retry] = await Promise.all([read(start), read(start)])
      expect(first.run?.builder).toBe(retry.run?.builder)
      expect((await post({ ...start, objective: 'different' })).status).toBe(409)
      expect((await post({ action: 'approve', requestId })).status).toBe(409)
      await vi.waitFor(async () => expect((await read()).run?.stage).toMatch(/review|blocked/), {
        timeout: 80000,
        interval: 250,
      })
      const result = await read()
      expect(result.run).toMatchObject({
        stage: 'review',
        verified: true,
        baseline: { failed: 1 },
        attempts: [{ failed: 1 }, { failed: 0, passed: 2 }],
        proposal: 'Check the result against the expected answer.',
      })
      expect(new Set(f.inputs.map((r) => r.cwd)).size).toBe(2)
      expect(f.inputs).toHaveLength(3)
      expect(await readFile(join(repo.directory, 'sum.js'), 'utf8')).toBe('module.exports=0')
      expect((await read({ action: 'approve', requestId })).specialist?.requestId).toBe(requestId)
      await f.restart()
      expect((await read(start)).specialist?.requestId).toBe(requestId)
      expect((await read({ action: 'remove', requestId })).specialist).toBeUndefined()
      f.runtime.services.store.updateTaskHistory(result.run!.builder, (t) => ({
        ...t,
        turns: t.turns?.map((turn) => ({
          ...turn,
          checkpoint: {
            ...turn.checkpoint!,
            undone: { at: new Date().toISOString(), backup: 'saved' },
          },
        })),
      }))
      expect((await read()).run?.verified).toBe(false)
      expect((await post({ action: 'approve', requestId })).status).toBe(409)
      expect(f.inputs).toHaveLength(3)
    } finally {
      await f.runtime.close()
      await repo.cleanup()
    }
  },
  100000,
)

it('rejects disabled hosts, unknown model changes and read-only sources before starting workers', async () => {
  const { repo, f, start, post } = await example()
  try {
    vi.stubEnv('DOVO_OFFLINE_NODE_TRIAGE', '0')
    expect((await post(start)).status).toBe(403)
    vi.stubEnv('DOVO_OFFLINE_NODE_TRIAGE', '1')
    expect((await post({ ...start, model: 'other' })).status).toBe(409)
    const s = f.runtime.services
    const source = s.store.get().tasks[0]!
    s.store.updateTask(source.id, (t) => ({
      ...t,
      harness: { ...t.harness!, permission: 'read-only' },
    }))
    expect((await post(start)).status).toBe(409)
    expect(s.store.get().tasks).toHaveLength(1)
    expect(f.inputs).toEqual([])
  } finally {
    vi.unstubAllEnvs()
    await f.runtime.close()
    await repo.cleanup()
  }
})

it('stops active workers without starting a repair or resending the request', async () => {
  const { repo, f, start, read, requestId } = await example()
  try {
    vi.stubEnv('DOVO_OFFLINE_NODE_TRIAGE', '1')
    f.runtime.run.mockImplementation(async (run) => {
      await new Promise<void>((resolve) => {
        if (run.signal.aborted) resolve()
        else run.signal.addEventListener('abort', () => resolve(), { once: true })
      })
    })
    await read(start)
    await vi.waitFor(() => expect(f.inputs).toHaveLength(2), { timeout: 10000 })
    await read({ action: 'stop', requestId })
    await vi.waitFor(async () => expect((await read()).run?.stage).toBe('stopped'), {
      timeout: 10000,
    })
    expect(f.inputs.every((i) => i.signal.aborted)).toBe(true)
    expect((await read(start)).run?.stage).toBe('stopped')
    expect(f.inputs).toHaveLength(2)
  } finally {
    vi.unstubAllEnvs()
    await f.runtime.close()
    await repo.cleanup()
  }
})

it('resumes verification after a restart without rerunning either worker', async () => {
  const { repo, f, start, read, requestId } = await example()
  try {
    vi.stubEnv('DOVO_OFFLINE_NODE_TRIAGE', '1')
    const started = deferred<void>()
    const verify = vi
      .spyOn(checks, 'testChallenge')
      .mockImplementationOnce(async (_cwd, _base, _challenge, _candidate, signal) => {
        started.resolve()
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        )
        throw Error('Interrupted')
      })
      .mockImplementation(async (_cwd, base, _challenge, candidate) => ({
        baseline: { revision: base, passed: 1, failed: 1 },
        attempt: { revision: candidate, passed: 1, failed: 1 },
      }))
    await read(start)
    await started.promise
    await f.restart()
    expect((await read()).run?.stage).toBe('interrupted')
    await read({ action: 'recheck', requestId })
    await vi.waitFor(async () => expect((await read()).run?.stage).toBe('review'))
    expect(f.inputs).toHaveLength(2)
    expect(verify).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllEnvs()
    await f.runtime.close()
    await repo.cleanup()
  }
})

it('routes only the builder to a confirmed same-provider recommendation and shares relevant project memory', async () => {
  const { repo, f, start, read, post } = await example()
  try {
    vi.stubEnv('DOVO_OFFLINE_NODE_TRIAGE', '1')
    const s = f.runtime.services
    const turns = Array.from({ length: 6 }, (_, i) => ({
      id: 'run-' + i,
      assistantId: 'm-' + i,
      agentId: 'agent',
      provider: 'codex' as const,
      model: i < 3 ? 'reliable' : 'other',
      status: 'completed' as const,
      startedAt: new Date(100000 + i * 2000).toISOString(),
      finishedAt: new Date(101000 + i * 2000).toISOString(),
      tokens: 100,
      estimatedCostUsd: 0.1,
      checkpoint: { before: 'previous', after: 'rev-' + i, files: [], omitted: [] },
    }))
    s.store.update((w) => ({
      ...w,
      agents: [...w.agents, { ...w.agents[0]!, id: 'better', model: 'reliable' }],
      tasks: [
        ...w.tasks,
        { ...f.draft(), repositoryId: 'repo', status: 'review', id: 'history', turns },
      ],
    }))
    for (const [index, turn] of turns.entries())
      s.revisionChecks.record('history', {
        revision: turn.checkpoint.after,
        command: 'node --test',
        status: index < 3 ? 'passed' : 'failed',
        exitCode: index < 3 ? 0 : 1,
        verifiedAt: turn.finishedAt,
      })
    s.memory.configure({ scope: 'project', repositoryId: 'repo', enabled: true })
    s.memory.write({
      scope: 'project',
      repositoryId: 'repo',
      key: 'Answer policy',
      content: 'Use integer answers.',
    })
    s.memory.write({
      scope: 'project',
      repositoryId: 'repo',
      key: 'Styles',
      content: 'Prefer blue.',
    })
    expect((await read()).recommendation).toMatchObject({
      model: 'reliable',
      verifiedRuns: 3,
      passRate: 1,
    })
    const routed = await read({ ...start, model: 'reliable' })
    expect(s.store.task(routed.run!.builder).harness?.model).toBe('reliable')
    expect(s.store.task(routed.run!.challenger).harness?.model).toBe('')
    expect((await post(start)).status).toBe(409)
    await vi.waitFor(() => expect(f.inputs).toHaveLength(2), { timeout: 10000 })
    for (const id of [routed.run!.builder, routed.run!.challenger]) {
      const prompt = s.store.task(id).messages.find((m) => m.role === 'user')!.text
      expect(prompt).toContain('Use integer answers.')
      expect(prompt).not.toContain('Prefer blue.')
    }
    await vi.waitFor(async () => expect((await read()).run?.stage).toBe('blocked'), {
      timeout: 10000,
    })
    expect((await read()).run?.detail).toContain('must add only')
  } finally {
    vi.unstubAllEnvs()
    await f.runtime.close()
    await repo.cleanup()
  }
})
