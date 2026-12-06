import { expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { openDatabase } from '../storage/database.js'
import { WorkspaceStore } from '../storage/workspace.js'
import { Activity } from '../storage/activity.js'
import { BotWakeups } from './bot-wakeups.js'
import type { Tasks } from '../agents/tasks/tasks.js'

function setup() {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const activity = new Activity(db)
  const sent: Array<{ taskId: string; messageId: string; text: string }> = []
  const tasks = {
    send: vi.fn<(taskId: string, messageId: string, text: string) => Promise<void>>(
      async (taskId, messageId, text) => {
        sent.push({ taskId, messageId, text })
      },
    ),
  } as unknown as Tasks
  const botId = randomUUID()
  const now = new Date().toISOString()
  store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      {
        id: botId,
        repositoryId: SCRATCH_PROJECT_ID,
        agentId: '',
        title: 'Ops Bot',
        status: 'review',
        branch: '',
        files: [],
        draft: '',
        example: false,
        messages: [],
        createdAt: now,
        updatedAt: now,
        bot: {
          role: 'Ops Assistant',
          responsibilities: 'Check deploys and inbox',
          state: 'active',
          revision: randomUUID(),
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
  }))
  const wakeups = new BotWakeups({ store, tasks, activity })
  return { db, store, wakeups, botId, sent }
}

it('fires a due one-time wake-up once and disables it without double-firing', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const dueAt = new Date(Date.now() - 60_000).toISOString()
    const created = wakeups.upsert(
      botId,
      { label: 'Follow up', prompt: 'Check deploy status', kind: 'once', wakeAt: dueAt },
      'bot',
    )
    expect(created.enabled).toBe(true)
    await wakeups.tick()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('Follow up')
    expect(sent[0]!.text).toContain('Check deploy status')
    const after = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(after?.enabled).toBe(false)
    expect(after?.lastFiredAt).toBeTruthy()
    await wakeups.tick()
    expect(sent).toHaveLength(1)
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('does not fire wake-ups while a Bot is paused, then fires after resume', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const dueAt = new Date(Date.now() - 30_000).toISOString()
    wakeups.upsert(
      botId,
      { label: 'Inbox check', prompt: 'Check Gmail', kind: 'once', wakeAt: dueAt },
      'human',
    )
    store.updateTask(botId, (t) => ({
      ...t,
      bot: t.bot ? { ...t.bot, state: 'paused' } : t.bot,
    }))
    await wakeups.tick()
    expect(sent).toHaveLength(0)

    store.updateTask(botId, (t) => ({
      ...t,
      bot: t.bot ? { ...t.bot, state: 'active' } : t.bot,
    }))
    await wakeups.tick()
    expect(sent).toHaveLength(1)
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('advances recurring wake-ups to their next scheduled time and supports toggle/remove', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const created = wakeups.upsert(
      botId,
      {
        label: 'Morning brief',
        prompt: 'Summarize calendar and mail',
        kind: 'recurring',
        schedule: '0 9 * * *',
        timezone: 'UTC',
      },
      'human',
    )
    const fireMs = Date.parse(created.wakeAt) + 1000
    await wakeups.tick(fireMs)
    expect(sent).toHaveLength(1)
    const after = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(after?.enabled).toBe(true)
    expect(Date.parse(after!.wakeAt)).toBeGreaterThan(fireMs)

    const paused = wakeups.toggle(botId, created.id, false)
    expect(paused.enabled).toBe(false)
    wakeups.remove(botId, created.id)
    expect(store.taskSummary(botId).bot?.wakeups).toBeUndefined()
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('triggers an immediate manual wake-up and rejects paused Bots', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    await wakeups.trigger(botId, { prompt: 'Check Outlook calendar for today' })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('Check Outlook calendar for today')

    store.updateTask(botId, (t) => ({
      ...t,
      bot: t.bot ? { ...t.bot, state: 'paused' } : t.bot,
    }))
    await expect(wakeups.trigger(botId)).rejects.toThrow(/paused/i)
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('backs off after dispatch failure, auto-disables after repeated failures, and preserves bot.revision', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const initialRevision = store.taskSummary(botId).bot!.revision
    const baseMs = Date.parse('2026-12-06T10:00:00.000Z')
    const dueAt = new Date(baseMs - 60_000).toISOString()
    const created = wakeups.upsert(
      botId,
      { label: 'Retry slot', prompt: 'Check status', kind: 'once', wakeAt: dueAt },
      'human',
    )
    expect(store.taskSummary(botId).bot!.revision).toBe(initialRevision)

    const failingTasks = (
      wakeups as unknown as { deps: { tasks: { send: ReturnType<typeof vi.fn> } } }
    ).deps.tasks
    failingTasks.send.mockRejectedValueOnce(new Error('transient disconnect'))

    await wakeups.tick(baseMs)
    expect(sent).toHaveLength(0)
    const afterFail = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(afterFail?.enabled).toBe(true)
    expect(afterFail?.consecutiveFailures).toBe(1)
    expect(afterFail?.retryAfter).toBeTruthy()
    expect(afterFail?.lastError).toContain('transient disconnect')
    expect(store.taskSummary(botId).bot!.revision).toBe(initialRevision)

    // Immediate next tick (15s later) respects backoff and does not retry yet.
    await wakeups.tick(baseMs + 15_000)
    expect(failingTasks.send).toHaveBeenCalledTimes(1)

    // Once backoff elapses, retry succeeds and clears failure state.
    await wakeups.tick(Date.parse(afterFail!.retryAfter!) + 1_000)
    expect(sent).toHaveLength(1)
    const afterSuccess = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(afterSuccess?.enabled).toBe(false)
    expect(afterSuccess?.consecutiveFailures).toBeUndefined()
    expect(afterSuccess?.retryAfter).toBeUndefined()
    expect(afterSuccess?.lastError).toBeUndefined()

    // Re-enabling and hitting 5 consecutive failures auto-disables the wake-up.
    wakeups.toggle(botId, created.id, true)
    failingTasks.send.mockRejectedValue(new Error('persistent outage'))
    let cursor = baseMs + 120_000
    for (let attempt = 1; attempt <= 5; attempt++) {
      await wakeups.tick(cursor)
      const current = store.taskSummary(botId).bot?.wakeups?.[0]
      expect(current?.consecutiveFailures).toBe(attempt)
      if (attempt < 5) {
        expect(current?.enabled).toBe(true)
        cursor = Date.parse(current!.retryAfter!) + 1_000
      } else {
        expect(current?.enabled).toBe(false)
        expect(current?.retryAfter).toBeUndefined()
      }
    }

    // Re-enabling clears failure counters and preserves bot.revision.
    const reenabled = wakeups.toggle(botId, created.id, true)
    expect(reenabled.enabled).toBe(true)
    expect(reenabled.consecutiveFailures).toBeUndefined()
    expect(reenabled.retryAfter).toBeUndefined()
    expect(reenabled.lastError).toBeUndefined()
    expect(store.taskSummary(botId).bot!.revision).toBe(initialRevision)
  } finally {
    wakeups.dispose()
    db.close()
  }
})
