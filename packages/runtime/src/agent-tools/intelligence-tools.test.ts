import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { defaultTaskHarness } from '@dovo/protocol'
import { setupBotRuntime } from '../testing/bots.js'

it('runs all 8 intelligence MCP endpoints safely under a read-only run token', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dir = await mkdtemp(join(tmpdir(), 'dovo-intel-tools-'))
  try {
    await writeFile(join(dir, 'before.png'), Buffer.from([1, 2, 3, 4]))
    await writeFile(join(dir, 'after.png'), Buffer.from([1, 2, 9, 4]))
    const taskId = randomUUID()
    const peerId = randomUUID()
    const now = new Date().toISOString()
    s.store.update((w) => ({
      ...w,
      repositories: [...w.repositories, { id: 'repo-i', name: 'Intel', path: dir, branch: 'main' }],
      tasks: [
        ...w.tasks,
        {
          id: taskId,
          repositoryId: 'repo-i',
          title: 'Refactor auth',
          agentId: '',
          harness: defaultTaskHarness('codex'),
          execution: 'main',
          status: 'running',
          activeRunId: 'run-ro',
          createdAt: now,
          updatedAt: now,
          messages: [
            { id: 'm1', role: 'user', text: 'Update auth flow', createdAt: now },
            {
              id: 'm2',
              role: 'assistant',
              text: 'Keep HTTP LAN',
              bookmarked: true,
              createdAt: now,
            },
          ],
          files: [{ path: 'src/auth/login.ts', before: 'a', after: 'b', viewed: false }],
          draft: '',
          example: false,
        },
        {
          id: peerId,
          repositoryId: 'repo-i',
          title: 'Other active PR',
          agentId: '',
          harness: defaultTaskHarness('codex'),
          execution: 'worktree',
          status: 'review',
          createdAt: now,
          updatedAt: now,
          messages: [],
          files: [{ path: 'src/auth/login.ts', before: 'a', after: 'c', viewed: false }],
          draft: '',
          example: false,
        },
      ],
    }))

    const roToken = s.runCredentials.issue(
      {
        taskId,
        runId: 'run-ro',
        permissions: { provider: 'codex', permission: 'read-only' },
        readOnly: true,
        memoryScopes: [],
        deviceHub: false,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
      },
      new AbortController().signal,
    )
    const call = (path: string, command: unknown = {}) =>
      f.request(path, { taskId, parentRunId: 'run-ro', command }, 'POST', undefined, roToken)

    const collisions = await (await call('/api/agent/check-file-collisions')).json()
    expect(collisions).toMatchObject({ collisionCount: 1 })

    const blast = await (await call('/api/agent/analyze-blast-radius')).json()
    expect(blast).toMatchObject({ risk: 'high' })

    const digest = await (await call('/api/agent/daily-digest', { windowHours: 24 })).json()
    expect(digest).toMatchObject({ activeThreads: 2 })

    const brief = await (await call('/api/agent/export-session-brief')).json()
    expect((brief as { markdown: string }).markdown).toContain('## Refactor auth')

    const prPlan = await (await call('/api/agent/linked-pr-plan')).json()
    expect((prPlan as { entries: unknown[] }).entries).toHaveLength(1)

    const rule = await (
      await call('/api/agent/propose-project-rule', {
        file: 'AGENTS.md',
        rule: 'Always keep HTTP LAN support enabled.',
        rationale: 'Core connectivity policy',
      })
    ).json()
    expect(rule).toMatchObject({ requiresHumanApproval: true, file: 'AGENTS.md' })

    const doctor = await (await call('/api/agent/env-doctor')).json()
    expect(Array.isArray((doctor as { checks: unknown[] }).checks)).toBe(true)

    const vdiff = await (
      await call('/api/agent/visual-diff', { beforePath: 'before.png', afterPath: 'after.png' })
    ).json()
    expect(vdiff).toMatchObject({ identical: false, diffRatio: 0.25 })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
