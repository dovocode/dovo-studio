import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { DECISION_DECK_PAUSE_ERROR } from './decision-deck.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const owner = 'owner-' + randomUUID()
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(async () => {
    s.runCredentials.dispose()
    await runtime.close()
  })
  const taskId = randomUUID()
  const agentToken = randomUUID()
  s.devices.add('Paired client', agentToken)
  s.store.update(() => ({
    ...f.workspace,
    tasks: [
      {
        id: taskId,
        agentId: 'agent',
        title: 'Inference engine thread',
        repositoryId: 'repo',
        execution: 'main',
        status: 'review',
        messages: [],
        files: [],
        example: false,
        draft: '',
        createdAt: '2027-01-02T00:00:00.000Z',
      },
    ],
  }))
  const base = `http://127.0.0.1:${runtime.port}`
  const api = async (
    path: string,
    body?: object,
    options?: { token?: string; agentAccess?: boolean },
  ) => {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${options?.token ?? owner}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(options?.agentAccess ? { 'x-dovo-agent-access': '1' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: res.status, data: await res.json() }
  }
  return { s, taskId, api, owner, agentToken }
}

it('clears a stale repeated-turn pause when a later turn completes cleanly', async () => {
  const { s, taskId, api } = await setup()
  const providerError = 'Antigravity recorded a provider error for this turn.'
  expect(s.decisionDeck.record(taskId, providerError, 0, 'turn')).toBe(false)
  expect(s.decisionDeck.record(taskId, providerError, 0, 'turn')).toBe(false)
  expect(s.decisionDeck.record(taskId, providerError, 0, 'turn')).toBe(true)

  expect(s.decisionDeck.paused(taskId)).toBe(true)
  const items = s.decisionDeck.list(s, taskId)
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({
    kind: 'budget_pause',
    taskId,
    title: 'Repeated turn error',
    summary: providerError,
  })

  // Snapshot surfaces the active pause on the task so the thread UI can display it.
  const beforeSnap = await api('/api/snapshot')
  expect(beforeSnap.status).toBe(200)
  const pausedTask = beforeSnap.data.workspace.tasks.find(
    (task: { id: string }) => task.id === taskId,
  )
  expect(pausedTask?.decisionDeckPause).toMatchObject({
    itemId: items[0].id,
    title: 'Repeated turn error',
    summary: providerError,
  })

  // Unattended start is blocked while paused.
  expect(() => s.tasks.onBeforeStart?.(taskId)).toThrow(DECISION_DECK_PAUSE_ERROR)

  // A subsequent clean turn completion (for example after retryFailed) clears the stale pause.
  expect(s.decisionDeck.record(taskId, undefined, 0, 'turn')).toBe(false)
  expect(s.decisionDeck.paused(taskId)).toBe(false)
  expect(s.decisionDeck.list(s, taskId)).toEqual([])
  expect(() => s.tasks.onBeforeStart?.(taskId)).not.toThrow()

  const afterSnap = await api('/api/snapshot')
  const clearedTask = afterSnap.data.workspace.tasks.find(
    (task: { id: string }) => task.id === taskId,
  )
  expect(clearedTask?.decisionDeckPause).toBeUndefined()
})

it('still pauses on clean turn completion when spend exceeds maxSpendUsd', async () => {
  const { s, taskId } = await setup()
  s.decisionDeck.setBudget({ action: 'set_budget', maxSpendUsd: 1 })
  expect(s.decisionDeck.record(taskId, undefined, 1.5, 'turn')).toBe(true)
  expect(s.decisionDeck.paused(taskId)).toBe(true)
  const [item] = s.decisionDeck.list(s, taskId)
  expect(item?.title).toBe('Spend ceiling reached')
  expect(item?.summary).toContain('$1.50')
})

it('approving a budget pause (even after snooze) clears the pause error, unpauses the queue, and wakes the task', async () => {
  const { s, taskId } = await setup()
  for (let i = 0; i < 3; i++) s.decisionDeck.record(taskId, 'same error', 0, 'turn')
  const [pause] = s.decisionDeck.list(s, taskId)
  expect(pause).toBeDefined()

  // Snoozing hides the card from the deck list for an hour, but the thread can still resolve it by ID.
  await s.decisionDeck.resolve(
    s,
    { action: 'resolve', itemId: pause.id, requestId: 'snooze-1', decision: 'snooze' },
    'phone',
  )
  expect(s.decisionDeck.list(s, taskId)).toEqual([])
  expect(s.decisionDeck.paused(taskId)).toBe(true)

  // Simulate a queued message that was held by the Decision Deck pause error.
  s.store.updateTask(taskId, (task) => ({
    ...task,
    queuePaused: true,
    error: `Message saved in the queue. Could not start: ${DECISION_DECK_PAUSE_ERROR}`,
    queue: [
      {
        id: 'queued-msg-1',
        role: 'user',
        text: 'Push harder',
        createdAt: '2027-01-02T08:37:01.000Z',
      },
    ],
  }))

  const startSpy = vi
    .spyOn(s.tasks, 'startEffect')
    .mockReturnValue(Effect.succeed({ completion: Effect.void }))

  await s.decisionDeck.resolve(
    s,
    { action: 'resolve', itemId: pause.id, requestId: 'approve-1', decision: 'approve' },
    'phone',
  )

  expect(s.decisionDeck.paused(taskId)).toBe(false)
  const updated = s.store.taskSummary(taskId)
  expect(updated.error).toBeUndefined()
  expect(updated.queuePaused).toBe(false)
  expect(startSpy).toHaveBeenCalledWith(
    taskId,
    false,
    expect.any(Function),
    undefined,
    false,
    undefined,
    'ready',
    undefined,
    true,
  )
})

it('lets a paired human clear the loop-breaker pause via queue resume while keeping agent starts blocked', async () => {
  const { s, taskId, api, owner, agentToken } = await setup()
  for (let i = 0; i < 3; i++) s.decisionDeck.record(taskId, 'same error', 0, 'turn')
  expect(s.decisionDeck.paused(taskId)).toBe(true)

  s.store.updateTask(taskId, (task) => ({
    ...task,
    queuePaused: true,
    error: `Message saved in the queue. Could not start: ${DECISION_DECK_PAUSE_ERROR}`,
  }))

  // Agent access cannot bypass the loop-breaker pause.
  const agentRun = await api(
    '/api/tasks/run',
    { id: taskId },
    { token: agentToken, agentAccess: true },
  )
  expect(agentRun.status).toBe(409)
  expect(agentRun.data.error).toContain('Decision Deck')
  expect(s.decisionDeck.paused(taskId)).toBe(true)

  // Queue-only staging from a paired human does not prematurely clear the pause.
  const staged = await api(
    '/api/tasks/message',
    { id: taskId, messageId: randomUUID(), text: 'Stage for later', queueOnly: true },
    { token: owner },
  )
  expect(staged.status).toBe(200)
  expect(s.decisionDeck.paused(taskId)).toBe(true)

  // Explicit queue resume from a paired human clears the pause and stale pause error.
  s.store.updateTask(taskId, (task) => ({ ...task, queue: [] }))
  const resumed = await api('/api/tasks/queue', { id: taskId, action: 'resume' }, { token: owner })
  expect(resumed.status).toBe(200)
  expect(s.decisionDeck.paused(taskId)).toBe(false)
  expect(s.decisionDeck.list(s, taskId)).toEqual([])
  expect(s.store.taskSummary(taskId).queuePaused).toBe(false)
  expect(s.store.taskSummary(taskId).error).toBeUndefined()
})

it('does not block a task when a loop record has no backing pending budget_pause item', async () => {
  const { s, taskId } = await setup()
  for (let i = 0; i < 3; i++) s.decisionDeck.record(taskId, 'same error', 0, 'turn')
  expect(s.decisionDeck.paused(taskId)).toBe(true)

  // Simulate an orphaned loop record with its pending item missing.
  const [item] = s.decisionDeck.list(s, taskId)
  s.runtimeRecords.db
    .prepare('DELETE FROM runtime_records WHERE collection = ? AND id = ?')
    .run('pending', item.id)

  expect(s.decisionDeck.paused(taskId)).toBe(false)
  expect(() => s.tasks.onBeforeStart?.(taskId)).not.toThrow()
})
