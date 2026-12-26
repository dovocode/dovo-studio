import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { Effect } from 'effect'
import { startRuntime } from '../../index.js'
import { HttpError } from '../../errors.js'
import { fixture } from '../../testing/fixture.js'
import { runtimeIntegration, waitForRuntime } from '../../testing/integration.js'
import type { AgentAdapter } from '../execution/types.js'
import { ThreadWaitBarrierStore } from './thread-barriers.js'

vi.setConfig(runtimeIntegration)

function barrier() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setupRuntime() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'wakeup-resilience-owner-token-at-least-32-chars',
    port: 0,
  })
  cleanups.push(runtime.close)
  runtime.services.store.update(() => f.workspace)
  return { f, s: runtime.services }
}

type Tasks = Awaited<ReturnType<typeof setupRuntime>>['s']['tasks']

async function holdCheckout(tasks: Tasks, cwd: string) {
  const entered = barrier()
  const released = barrier()
  const mutation = tasks.withCheckoutMutation(cwd, async () => {
    entered.resolve()
    await released.promise
  })
  // A refused lock never enters, so its rejection must end the wait.
  await Promise.race([entered.promise, mutation])
  return {
    release: async () => {
      released.resolve()
      await mutation
    },
  }
}

describe('runtime async wakeup resilience', () => {
  it('#3 retries ThreadWaitBarrier dispatch on transient 409 instead of marking it failed', async () => {
    const db = new Database(':memory:')
    const store = new ThreadWaitBarrierStore(db)
    cleanups.push(async () => {
      store.dispose()
      db.close()
    })

    let attempts = 0
    const sent: string[] = []
    store.attachHooks({
      lookupTask: (id) => ({ taskId: id, status: 'done' }),
      resolveTaskTitle: (id) => id,
      sendPromptToTask: async (taskId, messageId, prompt) => {
        attempts += 1
        if (attempts === 1) {
          throw new HttpError(409, 'Checkout busy')
        }
        sent.push(`${taskId}:${prompt}`)
        return { taskId, messageId }
      },
      createThreadAndSend: async ({ messageId }) => ({ taskId: 'new', messageId }),
    })

    const created = store.create({
      mode: 'all',
      targets: [{ taskId: 'dep-1', desiredStates: ['done'] }],
      action: { kind: 'send', taskId: 'dest-1', prompt: 'Continue after barrier' },
    })

    await waitForRuntime(() => expect(store.get(created.id)?.status).toBe('triggered'))
    expect(attempts).toBe(2)
    expect(sent).toEqual(['dest-1:Continue after barrier'])
  })

  it('#3 keeps a wait barrier waiting while a watched parent thread still has a running delegated child', async () => {
    const { s } = await setupRuntime()
    const parent = s.tasks.create({
      title: 'Parent target',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Parent work',
    })
    const child = s.tasks.create({
      title: 'Running child',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Child work',
      delegation: {
        parentTaskId: parent.id,
        parentRunId: 'run-1',
        key: 'child-1',
        completion: 'pending',
      },
    })
    const dest = s.tasks.create({
      title: 'Waiting destination',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Wait for parent family',
    })
    s.store.updateTask(parent.id, (t) => ({ ...t, status: 'review' }))
    s.store.updateTask(child.id, (t) => ({ ...t, status: 'running' }))
    const sendSpy = vi.spyOn(s.tasks, 'send').mockResolvedValue({ ok: true })

    const b = s.threadBarriers.create({
      mode: 'all',
      targets: [{ taskId: parent.id, desiredStates: ['review', 'done'] }],
      action: { kind: 'send', taskId: dest.id, prompt: 'Parent family finished' },
    })

    await new Promise((r) => setTimeout(r, 60))
    expect(s.threadBarriers.get(b.id)?.status).toBe('waiting')
    expect(sendSpy).not.toHaveBeenCalled()

    // Once the child completes (and is read so the family is no longer working), the barrier triggers.
    s.store.updateTask(child.id, (t) => ({
      ...t,
      status: 'review',
      delegation: t.delegation ? { ...t.delegation, completion: 'read' } : undefined,
    }))
    await waitForRuntime(() => expect(s.threadBarriers.get(b.id)?.status).toBe('triggered'))
    expect(sendSpy).toHaveBeenCalledWith(dest.id, `barrier:${b.id}`, 'Parent family finished', [], {
      kind: 'system',
      label: 'Wait barrier',
    })
  })

  it('#1 retries cross-thread completion watch delivery on transient 409 instead of dropping it', async () => {
    const { s } = await setupRuntime()
    const caller = s.tasks.create({
      title: 'Caller',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Watch target',
    })
    const target = s.tasks.create({
      title: 'Watched target',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Target work',
    })
    s.store.updateTask(target.id, (t) => ({ ...t, status: 'running' }))
    const watch = s.dailyErgonomics.registerCompletionWatch({
      callerTaskId: caller.id,
      targetTaskId: target.id,
    })

    let attempts = 0
    const sendSpy = vi.spyOn(s.tasks, 'send').mockImplementation(async () => {
      attempts += 1
      if (attempts === 1) throw new HttpError(409, 'Transient checkout lock')
      return { ok: true }
    })

    s.store.updateTask(target.id, (t) => ({ ...t, status: 'review' }))
    await waitForRuntime(() => expect(attempts).toBe(2))
    expect(sendSpy).toHaveBeenCalledWith(
      caller.id,
      `completion-watch:${watch.id}`,
      expect.stringContaining('Watched target'),
      [],
      { kind: 'system', label: 'Thread completion' },
    )
  })

  it('#4 and #2 keep pipeline-watch alerts and scheduled queue releases unpaused on checkout 409 and resume automatically', async () => {
    const { s } = await setupRuntime()
    const prompts: string[] = []
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        prompts.push(run.prompt)
        run.onText('Handled watch alert')
      },
    })

    const task = s.tasks.create({
      title: 'Pipeline watched thread',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Initial',
    })
    s.store.updateTask(task.id, (t) => ({ ...t, status: 'review' }))
    const repoPath = await s.checkouts.directory(task.id)

    const lock = await holdCheckout(s.tasks, repoPath)

    try {
      await s.tasks.send(task.id, 'pipeline-watch:1', 'CI run failed', [], {
        kind: 'pipeline',
        url: 'https://github.com/org/repo/actions/runs/1',
      })
      await new Promise((r) => setTimeout(r, 80))
      expect(s.store.taskSummary(task.id).queuePaused).not.toBe(true)
      expect(prompts).toHaveLength(0)

      await lock.release()

      await waitForRuntime(() => expect(prompts).toHaveLength(1))
      expect(prompts[0]).toContain('CI run failed')

      // #2: Scheduled queue release hitting transient 409 must retry via wakeIdleQueuedTask instead of dropping.
      // The turn result is published before its worker releases the checkout.
      await waitForRuntime(() => {
        const current = s.store.taskSummary(task.id)
        expect(current.status).toBe('review')
        expect(current.activeRunId).toBeUndefined()
      })
      const secondLock = await holdCheckout(s.tasks, repoPath)
      try {
        s.store.updateTask(task.id, (t) => ({
          ...t,
          queue: [
            ...(t.queue ?? []),
            {
              id: 'sched-q-1',
              role: 'user' as const,
              text: 'Released scheduled item',
              createdAt: new Date().toISOString(),
              paused: true,
            },
          ],
        }))
        s.threadBarriers.scheduleQueueRelease(task.id, 'sched-q-1', Date.now() - 10)
        await new Promise((r) => setTimeout(r, 80))
        expect(s.store.taskSummary(task.id).queuePaused).not.toBe(true)
        expect(prompts).toHaveLength(1)

        await secondLock.release()

        await waitForRuntime(() => expect(prompts).toHaveLength(2))
        expect(prompts[1]).toContain('Released scheduled item')
      } finally {
        await secondLock.release()
      }
    } finally {
      await lock.release()
    }
  })

  it('#5 and #6 preserve startAfter and scheduledMessages on transient 409 and deliver on retry', async () => {
    const { s } = await setupRuntime()
    const source = s.tasks.create({
      title: 'Finished source',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Source',
    })
    s.store.updateTaskHistory(source.id, (t) => ({
      ...t,
      status: 'review',
      turns: [
        {
          id: 'turn-1',
          assistantId: 'reply-1',
          agentId: 'agent',
          provider: 'codex',
          model: '',
          reasoning: '',
          startedAt: new Date(0).toISOString(),
          finishedAt: new Date(0).toISOString(),
          status: 'completed',
        },
      ],
    }))
    const chained = s.tasks.create({
      title: 'Chained thread',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Wait for source',
    })
    s.store.updateTask(chained.id, (t) => ({
      ...t,
      startAfter: { taskId: source.id, messageId: 'chain-1', text: 'Run chained work' },
      scheduledMessages: [{ id: 'sched-1', text: 'Scheduled ping', at: new Date(0).toISOString() }],
    }))

    let sendAttempts = 0
    vi.spyOn(s.tasks, 'send').mockImplementation(async () => {
      sendAttempts += 1
      if (sendAttempts <= 2) throw new HttpError(409, 'Checkout busy')
      return { ok: true }
    })

    await s.tasks.runScheduled()
    // Neither scheduledMessage nor startAfter should be marked failed/cleared on transient 409.
    expect(s.store.task(chained.id).scheduledMessages?.[0]?.failed).toBeUndefined()
    expect(s.store.task(chained.id).startAfter?.messageId).toBe('chain-1')
    expect(s.store.task(chained.id).queuePaused).not.toBe(true)

    await waitForRuntime(() => expect(sendAttempts).toBeGreaterThanOrEqual(4))
    await waitForRuntime(() => expect(s.store.task(chained.id).scheduledMessages ?? []).toEqual([]))
  })

  it('#7 keeps quotaContinuation scheduled on transient 503 runtime availability and retries', async () => {
    const { s } = await setupRuntime()
    const task = s.tasks.create({
      title: 'Quota paused thread',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Resume after quota',
    })
    s.store.updateTaskHistory(task.id, (t) => ({
      ...t,
      status: 'failed',
      quotaContinuation: {
        turnId: 'turn-q',
        at: new Date(0).toISOString(),
        resume: true,
        requested: true,
      },
      turns: [
        {
          id: 'turn-q',
          assistantId: 'a-q',
          agentId: 'agent',
          provider: 'codex',
          model: '',
          reasoning: '',
          startedAt: new Date(0).toISOString(),
          finishedAt: new Date(0).toISOString(),
          status: 'failed',
          quotaRetryAt: new Date(0).toISOString(),
        },
      ],
    }))

    let startAttempts = 0
    vi.spyOn(s.tasks, 'startEffect').mockImplementation(() => {
      startAttempts += 1
      if (startAttempts === 1) return Effect.fail(new HttpError(503, 'Runtime is restarting'))
      return Effect.succeed({ completion: Effect.void })
    })

    await s.tasks.runScheduled()
    expect(startAttempts).toBe(1)
    // Transient 503 must NOT cancel quotaContinuation.
    expect(s.store.task(task.id).quotaContinuation?.turnId).toBe('turn-q')

    await waitForRuntime(() => expect(startAttempts).toBe(2))
  })

  it('clears phantom queuePaused when sendNow or sendQueuedNow drains an empty queue so child completions auto-wake the parent', async () => {
    const { s } = await setupRuntime()
    const parent = s.tasks.create({
      title: 'Parent thread',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Initial',
    })
    const parentPrompts: string[] = []
    const childGate = barrier()
    let childId = ''

    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (input) => {
        if (input.taskId === childId) {
          await childGate.promise
          input.onText('Child build ready')
          return
        }
        parentPrompts.push(input.prompt)
        if (parentPrompts.length === 1) {
          const spawned = s.tasks.subagentSpawn({
            taskId: parent.id,
            parentRunId: s.store.taskSummary(parent.id).activeRunId,
            key: 'deploy-child',
            name: 'Deploy child',
            prompt: 'Run build',
          })
          childId = spawned.id
          input.onText('Spawned child and waiting')
          return
        }
        input.onText('Handled child result')
      },
    })

    // Simulate a prior stop or restart that left queuePaused=true with an empty queue.
    s.store.updateTask(parent.id, (t) => ({
      ...t,
      status: 'review',
      queue: [],
      queuePaused: true,
    }))

    // Client composer sends sendNow=true on idle_paused_queue with queueCount=0.
    await Effect.runPromise(
      s.tasks.sendEffect(
        parent.id,
        'direct-empty-1',
        'Push to my iphone',
        [],
        false,
        true, // resumePaused
        undefined,
        { kind: 'user' },
        false,
        false,
        false,
        true, // sendNow (direct)
      ),
    )
    await waitForRuntime(() => {
      expect(parentPrompts).toHaveLength(1)
      expect(s.store.taskSummary(parent.id).activeRunId).toBeUndefined()
    })
    // Queue was empty, so queuePaused must be cleared rather than staying phantom-paused.
    expect(s.store.taskSummary(parent.id).queuePaused).not.toBe(true)

    // When the child finishes, the parent must auto-resume without getting stuck in (parent paused).
    childGate.resolve()
    await waitForRuntime(() => {
      expect(parentPrompts).toHaveLength(2)
      expect(s.store.taskSummary(parent.id).activeRunId).toBeUndefined()
    })
    expect(parentPrompts[1]).toContain('Child build ready')
    expect(s.store.taskSummary(parent.id).subagentInbox ?? []).toEqual([])

    // Contrast: sendQueuedNow with 2 items keeps queuePaused=true for the remaining item,
    // and draining the final queued item clears queuePaused.
    s.tasks.queue.add(parent.id, 'held-a', 'Held A', [], undefined, false, false, undefined, {
      queueOnly: true,
    })
    s.tasks.queue.add(parent.id, 'held-b', 'Held B', [], undefined, false, false, undefined, {
      queueOnly: true,
    })
    const { queuedMessageVersion } = await import('@dovo/protocol')
    const msgA = s.store.taskSummary(parent.id).queue!.find((m) => m.id === 'held-a')!
    await Effect.runPromise(
      s.tasks.sendQueuedNowEffect(parent.id, 'held-a', queuedMessageVersion(msgA)),
    )
    await waitForRuntime(() => {
      expect(parentPrompts).toHaveLength(3)
      expect(s.store.taskSummary(parent.id).activeRunId).toBeUndefined()
    })
    expect(s.store.taskSummary(parent.id).queuePaused).toBe(true)
    expect(s.store.taskSummary(parent.id).queue?.map((m) => m.id)).toEqual(['held-b'])

    const msgB = s.store.taskSummary(parent.id).queue!.find((m) => m.id === 'held-b')!
    await Effect.runPromise(
      s.tasks.sendQueuedNowEffect(parent.id, 'held-b', queuedMessageVersion(msgB)),
    )
    await waitForRuntime(() => {
      expect(parentPrompts).toHaveLength(4)
      expect(s.store.taskSummary(parent.id).activeRunId).toBeUndefined()
    })
    expect(s.store.taskSummary(parent.id).queue ?? []).toEqual([])
    expect(s.store.taskSummary(parent.id).queuePaused).not.toBe(true)
  })
})
