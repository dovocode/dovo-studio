import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { defaultTaskHarness } from '@dovo/protocol'
import { setupBotRuntime } from '../testing/bots.js'

it('exposes model_race, diff_hunks, and second_model_review with read-only server enforcement', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dir = await mkdtemp(join(tmpdir(), 'dovo-workflow-tools-'))
  try {
    await writeFile(join(dir, 'demo.txt'), 'a\nB\nc\n', 'utf8')
    const taskId = randomUUID()
    const now = new Date().toISOString()
    s.store.update((w) => ({
      ...w,
      repositories: [...w.repositories, { id: 'repo-wf', name: 'WF', path: dir, branch: 'main' }],
      tasks: [
        ...w.tasks,
        {
          id: taskId,
          repositoryId: 'repo-wf',
          title: 'Active thread',
          agentId: '',
          harness: defaultTaskHarness('codex'),
          execution: 'main',
          status: 'running',
          activeRunId: 'run-1',
          createdAt: now,
          updatedAt: now,
          messages: [],
          files: [
            {
              path: 'demo.txt',
              before: 'a\nb\nc\n',
              after: 'a\nB\nc\n',
              viewed: false,
            },
          ],
          draft: '',
          example: false,
        },
      ],
    }))

    const signal = new AbortController().signal
    const roToken = s.runCredentials.issue(
      {
        taskId,
        runId: 'run-1',
        permissions: { provider: 'codex', permission: 'read-only' },
        readOnly: true,
        memoryScopes: [],
        deviceHub: false,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
      },
      signal,
    )

    const callAgent = (path: string, token: string, runId: string, command: unknown) =>
      f.request(path, { taskId, parentRunId: runId, command }, 'POST', undefined, token)

    // 1. Read-only token is allowed to inspect hunks, race status, and review reports, but blocked on writes.
    const listedHunks = await callAgent('/api/agent/diff-hunks', roToken, 'run-1', {
      action: 'list',
      path: 'demo.txt',
    })
    expect(listedHunks.status).toBe(200)
    const hunksBody = (await listedHunks.json()) as { hunks: unknown[] }
    expect(hunksBody.hunks).toHaveLength(1)

    expect(
      (
        await callAgent('/api/agent/diff-hunks', roToken, 'run-1', {
          action: 'discard',
          path: 'demo.txt',
          hunkIndex: 0,
        })
      ).status,
    ).toBe(403)

    expect(
      (
        await callAgent('/api/agent/model-race', roToken, 'run-1', {
          action: 'status',
          taskIds: [taskId],
        })
      ).status,
    ).toBe(200)

    expect(
      (
        await callAgent('/api/agent/model-race', roToken, 'run-1', {
          action: 'start',
          prompt: 'Try both',
          competitors: [
            { harness: defaultTaskHarness('codex') },
            { harness: defaultTaskHarness('claude') },
          ],
        })
      ).status,
    ).toBe(403)

    expect(
      (await callAgent('/api/agent/second-model-review', roToken, 'run-1', { action: 'read' }))
        .status,
    ).toBe(200)
    expect(
      (await callAgent('/api/agent/second-model-review', roToken, 'run-1', { action: 'start' }))
        .status,
    ).toBe(403)

    expect(
      (
        await callAgent('/api/agent/recall-context', roToken, 'run-1', {
          query: 'Active',
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await callAgent('/api/agent/checkpoint-rewind', roToken, 'run-1', {
          action: 'list',
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await callAgent('/api/agent/checkpoint-rewind', roToken, 'run-1', {
          action: 'rewind',
          turnId: 'turn-1',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await callAgent('/api/agent/live-preview', roToken, 'run-1', {
          action: 'list',
        })
      ).status,
    ).toBe(200)
    // recall_context works without a query to return recent project threads and notes
    const recalled = await callAgent('/api/agent/recall-context', roToken, 'run-1', {})
    expect(recalled.status).toBe(200)
    const recallBody = (await recalled.json()) as {
      query: string
      relatedThreads: unknown[]
      memories: unknown[]
    }
    expect(recallBody.query).toBe('')
    expect(Array.isArray(recallBody.relatedThreads)).toBe(true)
    expect(Array.isArray(recallBody.memories)).toBe(true)

    // 2. Read-write token can discard hunk #0 and revert demo.txt cleanly on disk.
    s.store.updateTask(taskId, (t) => ({ ...t, activeRunId: 'run-2', status: 'running' }))
    const rwToken = s.runCredentials.issue(
      {
        taskId,
        runId: 'run-2',
        permissions: { provider: 'codex', permission: 'full-access' },
        readOnly: false,
        memoryScopes: [],
        deviceHub: false,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
      },
      signal,
    )
    const discarded = await callAgent('/api/agent/diff-hunks', rwToken, 'run-2', {
      action: 'discard',
      path: 'demo.txt',
      hunkIndex: 0,
    })
    expect(discarded.status).toBe(200)
    expect(await readFile(join(dir, 'demo.txt'), 'utf8')).toBe('a\nb\nc\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
