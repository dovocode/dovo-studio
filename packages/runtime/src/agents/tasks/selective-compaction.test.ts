import { afterEach, expect, it, vi } from 'vite-plus/test'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { runContextControlTool } from '../../agent-tools/mcp-efficiency-tools.js'
import { startRuntime } from '../../index.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const ownerToken = 'selective-compaction-owner-token-at-least-32-characters'

async function setup() {
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const createdAt = '2026-12-01T10:00:00Z'
  const messages = ['one', 'two', 'three', 'four', 'five', 'six'].map((word, index) => ({
    id: `m${index + 1}`,
    role: index % 2 ? ('assistant' as const) : ('user' as const),
    text: `Message ${word}`,
    createdAt,
  }))
  s.store.update((workspace) => ({
    ...workspace,
    tasks: [
      {
        id: 'thread',
        title: 'Long thread',
        repositoryId: SCRATCH_PROJECT_ID,
        agentId: 'codex',
        status: 'review',
        sessionId: 'session-with-every-turn',
        contextUsage: { used: 180_000, limit: 200_000, updatedAt: createdAt },
        consumedMessageIds: messages.map((message) => message.id),
        createdAt,
        messages,
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json() }
  }
  const compact = async (anchorMessageId: string) => {
    const result = await post('/api/tasks/selective-compact/apply', {
      taskId: 'thread',
      direction: 'up_to_here',
      anchorMessageId,
    })
    expect(result.status).toBe(200)
    return result.body.snapshot.compactionId as string
  }
  const restore = (compactionId: string) =>
    post('/api/tasks/selective-compact/restore', { compactionId })
  const ids = () => s.store.task('thread').messages.map((message) => message.id)
  return { s, compact, restore, ids }
}

it('starts the next turn from a readable summary instead of the full provider session', async () => {
  const f = await setup()
  const id = await f.compact('m4')
  const task = f.s.store.task('thread')
  expect(f.ids()).toEqual([`compact:${id}`, 'm5', 'm6'])
  expect(task.sessionId).toBeUndefined()
  expect(task.contextUsage).toBeUndefined()
  expect(task.messages[0].text).toContain('- user: Message one')
  expect(task.messages[0].text).toContain('- assistant: Message four')
  // Pending input is what /compact and /goal check, so the summary must not count as pending.
  expect(task.consumedMessageIds).toContain(`compact:${id}`)
})

it('refuses to restore an older compaction inside a newer one and loses no messages', async () => {
  const f = await setup()
  const older = await f.compact('m2')
  const newer = await f.compact('m4')
  expect(f.ids()).toEqual([`compact:${newer}`, 'm5', 'm6'])

  expect((await f.restore(older)).status).toBe(409)
  expect(() =>
    runContextControlTool(f.s, 'thread', { action: 'restore', compactionId: older }),
  ).toThrow('Restore the newer compaction')
  expect(f.ids()).toEqual([`compact:${newer}`, 'm5', 'm6'])

  expect((await f.restore(newer)).status).toBe(200)
  expect(f.ids()).toEqual([`compact:${older}`, 'm3', 'm4', 'm5', 'm6'])
  expect((await f.restore(older)).status).toBe(200)
  expect(f.ids()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6'])
  expect((await f.restore(older)).status).toBe(404)
})

it('keeps a compaction restorable when the history write fails', async () => {
  const f = await setup()
  const id = await f.compact('m4')
  vi.spyOn(f.s.store, 'updateTaskHistory').mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  expect((await f.restore(id)).status).toBeGreaterThanOrEqual(400)
  expect((await f.restore(id)).status).toBe(200)
  expect(f.ids()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6'])
})

it('clears a session that only knows the summary when the messages come back', async () => {
  const f = await setup()
  const id = await f.compact('m4')
  f.s.store.updateTask('thread', (task) => ({ ...task, sessionId: 'session-after-compaction' }))
  expect((await f.restore(id)).status).toBe(200)
  expect(f.s.store.task('thread').sessionId).toBeUndefined()
})
