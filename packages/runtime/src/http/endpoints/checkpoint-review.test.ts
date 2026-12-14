import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import {
  checkpointListSchema,
  checkpointReportSchema,
  checkpointDraftSchema,
  decode,
} from '@dovo/protocol'
import { setupBotRuntime, botTestToken } from '../../testing/bots.js'
import { fixture } from '../../testing/fixture.js'

it('reviews the selected saved tree, retains one independent draft and guards project corrections', async () => {
  const repo = await fixture()
  const f = await setupBotRuntime()
  try {
    const s = f.runtime.services
    const cwd = repo.directory
    await mkdir(join(cwd, 'mobile'))
    await writeFile(
      join(cwd, 'mobile/package.json'),
      JSON.stringify({ name: 'mobile', dependencies: { lib: 'workspace:*' } }),
    )
    const before = await s.git.workingTreeId(cwd)
    const file = join(cwd, 'index.html')
    await writeFile(file, '<button>A</button>')
    await writeFile(
      join(cwd, 'package.json'),
      JSON.stringify({ name: 'lib', dependencies: { other: 'https://private.example/a' } }),
    )
    await writeFile(join(cwd, 'fix.sql'), 'select 1;')
    const after = await s.git.workingTreeId(cwd)
    await writeFile(file, 'working copy')
    const task = {
      ...f.draft(),
      repositoryId: 'repo',
      status: 'review' as const,
      execution: 'worktree' as const,
      raceId: 'race',
      workItem: {
        kind: 'issue' as const,
        provider: 'github' as const,
        id: '9',
        title: 'Checkout',
        revision: 'a',
        url: 'https://github.com/acme/app/issues/9',
      },
      messages: [{ id: 'm', role: 'assistant' as const, text: 'Done' }],
      turns: [
        {
          id: 't',
          assistantId: 'm',
          agentId: 'agent',
          provider: 'codex' as const,
          status: 'completed' as const,
          model: 'fixture',
          startedAt: new Date().toISOString(),
          estimatedCostUsd: 0.6,
          checkpoint: { before, after, files: [], omitted: [] },
        },
      ],
    }
    const peer = {
      ...task,
      id: 'peer',
      workItem: { ...task.workItem, url: task.workItem.url + '#discussion' },
      title: 'Other solution',
      files: [{ path: 'fix.sql', before: '', after: '', viewed: false }],
    }
    s.store.update(() => ({ ...repo.workspace, tasks: [task, peer] }))
    const path = '/api/tasks/checkpoint-review'
    const digest = await (await f.request(path, { action: 'briefing' })).json()
    expect(digest).toMatchObject({ completedTurns: 2, failedTurns: 0, activeThreads: 2 })
    const selection = { taskId: task.id, turnId: 't', revision: after }
    const post = (action: string, extra: Record<string, unknown> = {}) =>
      f.request(path, { ...selection, action, ...extra })
    expect(
      (
        await fetch('http://127.0.0.1:' + f.runtime.port + path, {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + botTestToken,
            'x-dovo-agent-access': '1',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ action: 'inspect', ...selection }),
        })
      ).status,
    ).toBe(403)
    expect((await post('inspect', { cwd })).status).toBe(400)
    vi.stubEnv('DOVO_OFFLINE_PYTHON_CHECKS', '0')
    try {
      expect((await post('python')).status).toBe(403)
    } finally {
      vi.unstubAllEnvs()
    }
    expect((await post('preview', { revision: before })).status).toBe(409)
    const list = decode(
      checkpointListSchema,
      await (await f.request(path, { taskId: task.id, action: 'list' })).json(),
    )
    expect(list.entries.map((row) => row.taskId)).toEqual([task.id, peer.id])
    s.preferences.save({ enableArtifacts: false })
    expect((await post('preview')).status).toBe(403)
    s.preferences.save({ enableArtifacts: true })
    expect(await (await post('preview')).json()).toEqual({
      content: '<button>A</button>',
      file: 'index.html',
    })
    const inspect = async () => decode(checkpointReportSchema, await (await post('inspect')).json())
    expect(await inspect()).toMatchObject({
      risk: 'high',
      fileCount: 3,
      collisions: ['fix.sql · Other solution'],
      dependencies: ['package.json'],
      related: [{ taskId: 'peer', label: 'Other solution' }],
      findings: expect.arrayContaining([
        'mobile/package.json declares a dependency on package.json',
      ]),
      memoryEnabled: false,
    })
    await writeFile(file, '<button>A</button>')
    await writeFile(join(cwd, 'shared.ts'), 'export const value = 2')
    const sourceChange = await s.git.workingTreeId(cwd)
    s.store.updateTaskHistory(task.id, (t) => ({
      ...t,
      turns: [
        ...task.turns,
        {
          ...task.turns[0]!,
          id: 'source-only',
          checkpoint: { before: after, after: sourceChange, files: [], omitted: [] },
        },
      ],
    }))
    expect(
      await (await post('inspect', { turnId: 'source-only', revision: sourceChange })).json(),
    ).toMatchObject({
      dependencies: [],
      fileCount: 1,
      findings: expect.arrayContaining([
        'mobile/package.json declares a dependency on package.json',
      ]),
    })
    const note = 'Keep offline drafts.'
    expect((await post('remember', { note })).status).toBe(409)
    s.memory.configure({ scope: 'project', repositoryId: 'repo', enabled: true })
    expect((await post('remember', { note })).status).toBe(200)
    const saved = (await inspect()).correction!
    expect(saved.content).toBe(note)
    expect(await (await post('remember', { note })).json()).toMatchObject({ correction: saved })
    expect((await post('remember', { note: 'changed' })).status).toBe(409)
    expect((await post('forget', { expectedRevision: saved.revision })).status).toBe(200)
    expect((await post('forget', { expectedRevision: saved.revision })).status).toBe(200)
    expect((await inspect()).correction).toBeUndefined()
    const draft = async () =>
      decode(
        checkpointDraftSchema,
        await (await post('draft', { purpose: 'incident', note })).json(),
      )
    const [one, two] = await Promise.all([draft(), draft()])
    expect(one).toEqual(two)
    expect(s.store.task(one.taskId)).toMatchObject({
      status: 'draft',
      execution: 'worktree',
      forkedFrom: { snapshot: after },
      draft: expect.stringContaining(note),
    })
    s.store.updateTask(one.taskId, (t) => ({ ...t, draft: 'my edit' }))
    await f.restart()
    expect(await draft()).toEqual(one)
    expect(f.runtime.services.store.task(one.taskId).draft).toBe('my edit')
    expect(f.runtime.services.store.get().tasks).toHaveLength(3)
    expect(f.inputs).toEqual([])
  } finally {
    await f.runtime.close()
    await repo.cleanup()
  }
})

it.runIf(process.platform === 'linux' && process.env.DOVO_OFFLINE_PYTHON_CHECKS === '1')(
  'reports Python results from the saved checkpoint instead of the current checkout',
  async () => {
    const repo = await fixture()
    const f = await setupBotRuntime()
    try {
      const cwd = repo.directory
      const s = f.runtime.services
      const before = await s.git.workingTreeId(cwd)
      await writeFile(
        join(cwd, 'test_amount.py'),
        "import unittest\nclass TestAmount(unittest.TestCase):\n def test_valid(self): self.assertEqual(4,2+2)\n def test_invalid(self): self.fail()\n @unittest.skip('later')\n def test_later(self): pass\n",
      )

      const after = await s.git.workingTreeId(cwd)
      await writeFile(join(cwd, 'test_amount.py'), 'raise RuntimeError()')
      const task = {
        ...f.draft(),
        repositoryId: 'repo',
        messages: [{ id: 'm', role: 'assistant' as const, text: 'Done' }],
        turns: [
          {
            id: 'turn',
            assistantId: 'm',
            agentId: 'agent',
            provider: 'codex' as const,
            status: 'completed' as const,
            model: 'fixture',
            startedAt: new Date().toISOString(),
            checkpoint: { before, after, files: [], omitted: [] },
          },
        ],
      }
      s.store.update(() => ({ ...repo.workspace, tasks: [task] }))
      const run = (revision: string) =>
        f.request('/api/tasks/checkpoint-review', {
          action: 'python',
          taskId: task.id,
          turnId: 'turn',
          revision,
        })
      expect((await run(before)).status).toBe(409)
      expect(await (await run(after)).json()).toMatchObject({
        passed: 1,
        failed: 1,
        incomplete: true,
        revision: after,
      })
      expect(f.inputs).toEqual([])
    } finally {
      await f.runtime.close()
      await repo.cleanup()
    }
  },
  45000,
)
