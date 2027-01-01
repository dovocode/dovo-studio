import { describe, expect, it, vi } from 'vite-plus/test'
import Database from 'better-sqlite3'
import type { ThreadObservedSnapshot } from '@dovo/protocol'
import { ThreadWaitBarrierStore, runThreadWaitBarrierTool } from './thread-barriers.js'
import { setupBotRuntime } from '../../testing/bots.js'
import type { Services } from '../../services.js'

describe('ThreadWaitBarrierStore & MCP tool', () => {
  it('waits until all selected threads reach their desired states, then starts a new follow-up thread once', async () => {
    const db = new Database(':memory:')
    const store = new ThreadWaitBarrierStore(db)
    const snapshots = new Map<string, ThreadObservedSnapshot>([
      ['t1', { taskId: 't1', status: 'running' }],
      ['t2', { taskId: 't2', status: 'running' }],
    ])
    const launched: Array<{ title?: string; prompt: string; messageId: string }> = []

    store.attachHooks({
      lookupTask: (id) => snapshots.get(id),
      resolveTaskTitle: (id) => (id === 't1' ? 'Backend API' : 'Frontend UI'),
      sendPromptToTask: async (taskId, messageId) => ({ taskId, messageId }),
      createThreadAndSend: async ({ title, prompt, messageId }) => {
        launched.push({ title, prompt, messageId })
        return { taskId: 'new-followup-1', messageId }
      },
    })

    const barrier = store.create({
      mode: 'all',
      targets: [
        { taskId: 't1', desiredStates: ['done'] },
        { taskId: 't2', desiredStates: ['review'] },
      ],
      action: {
        kind: 'new-thread',
        title: 'Integration test sweep',
        prompt: 'Run E2E tests now that Backend API and Frontend UI are ready.',
      },
    })
    expect(barrier.status).toBe('waiting')
    expect(launched).toHaveLength(0)

    // First thread finishes -> still waiting on t2
    snapshots.set('t1', { taskId: 't1', status: 'done' })
    await store.evaluateAll()
    expect(store.get(barrier.id)?.status).toBe('waiting')
    expect(launched).toHaveLength(0)

    // Second thread reaches review -> triggers once
    snapshots.set('t2', { taskId: 't2', status: 'review' })
    await store.evaluateAll()
    await store.evaluateAll() // idempotent check
    const done = store.get(barrier.id)
    expect(done?.status).toBe('triggered')
    expect(done?.resultTaskId).toBe('new-followup-1')
    expect(launched).toHaveLength(1)
    expect(launched[0]?.prompt).toContain('Run E2E tests')
  })

  it('supports cancel, triggerNow, and the thread_wait_barrier MCP tool actions', async () => {
    const db = new Database(':memory:')
    const store = new ThreadWaitBarrierStore(db)
    const snapshots = new Map<string, ThreadObservedSnapshot>([
      ['a', { taskId: 'a', status: 'running' }],
      ['b', { taskId: 'b', status: 'running' }],
    ])
    const sent: Array<{ taskId: string; prompt: string }> = []

    store.attachHooks({
      lookupTask: (id) => snapshots.get(id),
      resolveTaskTitle: (id) => `Thread ${id}`,
      sendPromptToTask: async (taskId, messageId, prompt) => {
        sent.push({ taskId, prompt })
        return { taskId, messageId }
      },
      createThreadAndSend: async ({ messageId }) => ({ taskId: 'created', messageId }),
    })

    const mockServices = { threadBarriers: store } as unknown as Services

    // Create via MCP tool targeting current_thread
    const created = (await runThreadWaitBarrierTool(mockServices, 'coord-1', {
      action: 'create',
      mode: 'any',
      targets: [
        { taskId: 'a', desiredStates: ['done'] },
        { taskId: 'b', desiredStates: ['failed'] },
      ],
      prompt: 'Summarize whichever finished first.',
      destination: 'current_thread',
    })) as { barrier: { id: string; status: string } }
    expect(created.barrier.status).toBe('waiting')

    // List via MCP tool
    const listed = (await runThreadWaitBarrierTool(mockServices, 'coord-1', {
      action: 'list',
      status: 'waiting',
    })) as { count: number }
    expect(listed.count).toBe(1)

    // Trigger immediately via MCP tool
    const triggered = (await runThreadWaitBarrierTool(mockServices, 'coord-1', {
      action: 'trigger_now',
      barrierId: created.barrier.id,
    })) as { barrier: { status: string } }
    expect(triggered.barrier.status).toBe('triggered')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.taskId).toBe('coord-1')

    // Cancel a fresh barrier via MCP tool
    const b2 = (await runThreadWaitBarrierTool(mockServices, 'coord-1', {
      action: 'create',
      targets: [{ taskId: 'a', desiredStates: ['pr-merged'] }],
      prompt: 'Deploy release',
      destination: 'new_thread',
    })) as { barrier: { id: string } }
    const cancelled = (await runThreadWaitBarrierTool(mockServices, 'coord-1', {
      action: 'cancel',
      barrierId: b2.barrier.id,
    })) as { barrier: { status: string } }
    expect(cancelled.barrier.status).toBe('cancelled')
  })

  it('tracks waiting destination task IDs and notifies onChanged across create, cancel, and trigger', async () => {
    const db = new Database(':memory:')
    const store = new ThreadWaitBarrierStore(db)
    const snapshots = new Map<string, ThreadObservedSnapshot>([
      ['dep-1', { taskId: 'dep-1', status: 'running' }],
    ])
    let changes = 0

    store.attachHooks({
      lookupTask: (id) => snapshots.get(id),
      resolveTaskTitle: (id) => id,
      sendPromptToTask: async (taskId, messageId) => ({ taskId, messageId }),
      createThreadAndSend: async ({ messageId }) => ({ taskId: 'created', messageId }),
      onChanged: () => {
        changes += 1
      },
    })

    expect([...store.waitingDestinationTaskIds()]).toEqual([])

    const b1 = store.create({
      mode: 'all',
      targets: [{ taskId: 'dep-1', desiredStates: ['done'] }],
      action: { kind: 'send', taskId: 'target-thread', prompt: 'Run after dep-1.' },
    })
    expect([...store.waitingDestinationTaskIds()]).toEqual(['target-thread'])
    expect(changes).toBe(1)

    const b2 = store.create({
      mode: 'all',
      targets: [{ taskId: 'dep-1', desiredStates: ['done'] }],
      action: { kind: 'new-thread', title: 'New', prompt: 'Follow-up thread.' },
    })
    expect([...store.waitingDestinationTaskIds()]).toEqual(['target-thread'])
    expect(changes).toBe(2)

    store.cancel(b1.id)
    expect([...store.waitingDestinationTaskIds()]).toEqual([])
    expect(changes).toBe(3)

    await store.triggerNow(b2.id)
    expect([...store.waitingDestinationTaskIds()]).toEqual([])
    expect(changes).toBe(4)
  })

  it('persists scheduled queue releases across restart and cancels cleanly', () => {
    const db = new Database(':memory:')
    const store1 = new ThreadWaitBarrierStore(db)
    const futureMs = Date.now() + 60_000
    const cancelMs = Date.now() + 120_000
    store1.scheduleQueueRelease('task-a', 'msg-1', futureMs)
    store1.scheduleQueueRelease('task-a', 'msg-2', cancelMs)
    expect(store1.scheduledQueueReleases('task-a').size).toBe(2)
    expect(store1.cancelScheduledQueueRelease('task-a', 'msg-2')).toBe(true)
    expect(store1.scheduledQueueReleases('task-a').has('msg-2')).toBe(false)
    store1.dispose()

    // Simulate runtime restart against the same SQLite database
    const released: Array<{ taskId: string; messageId: string }> = []
    const store2 = new ThreadWaitBarrierStore(db)
    store2.attachHooks({
      lookupTask: () => undefined,
      resolveTaskTitle: () => undefined,
      sendPromptToTask: async (taskId, messageId) => ({ taskId, messageId }),
      createThreadAndSend: async ({ messageId }) => ({ taskId: 'created', messageId }),
      releaseScheduledQueueEntry: (taskId, messageId) => {
        released.push({ taskId, messageId })
      },
    })
    expect(released).toEqual([])
    expect(store2.sweepScheduledQueueReleases(futureMs + 1)).toBe(1)
    expect(released).toEqual([{ taskId: 'task-a', messageId: 'msg-1' }])
    expect(store2.scheduledQueueReleases('task-a').size).toBe(0)
    store2.dispose()
  })

  it('finds an older matching barrier behind 200 newer ones', () => {
    const db = new Database(':memory:')
    const store = new ThreadWaitBarrierStore(db)
    const create = (destination: string, createdByTaskId?: string) =>
      store.create({
        targets: [{ taskId: 'target', desiredStates: ['done'] }],
        action: { kind: 'send', taskId: destination, prompt: 'Continue' },
        ...(createdByTaskId ? { createdByTaskId } : {}),
      })
    const sentTo = create('mine')
    const createdBy = create('elsewhere', 'mine')
    db.prepare("UPDATE thread_wait_barriers SET created_at = '2026-01-01T00:00:00Z'").run()
    for (let index = 0; index < 201; index++) store.cancel(create('other').id)
    const ids = (filter: Parameters<typeof store.list>[0]) =>
      store
        .list(filter)
        .map((barrier) => barrier.id)
        .sort()
    const expected = [sentTo.id, createdBy.id].sort()
    expect(ids({ status: 'waiting' })).toEqual(expected)
    expect(ids({ destinationTaskId: 'mine' })).toEqual(expected)
    expect(ids({ status: 'cancelled', destinationTaskId: 'mine' })).toEqual([])
    expect(store.list()).toHaveLength(200)
  })
})

it('uses the project defaults and a stable ID for new barrier threads', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const repo = await s.scratch.ensure()
  const source = s.tasks.create({
    title: 'Source',
    agentId: '',
    repositoryId: repo.id,
    objective: '',
  })
  const send = vi.spyOn(s.tasks, 'send').mockResolvedValue({ ok: true })
  const barrier = s.threadBarriers.create({
    mode: 'all',
    targets: [{ taskId: source.id, desiredStates: ['review'] }],
    action: { kind: 'new-thread', repositoryId: repo.id, prompt: 'Prepare release' },
  })
  await s.threadBarriers.triggerNow(barrier.id)
  const id = 'barrier-thread:' + barrier.id
  expect(send).toHaveBeenCalledWith(id, expect.any(String), 'Prepare release')
  expect(s.store.task(id)).toMatchObject(s.store.taskDefaults(repo.id))
})
