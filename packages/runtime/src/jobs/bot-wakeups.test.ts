import { expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { CURATED_BOT_TEMPLATES, SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { openDatabase } from '../storage/database.js'
import { WorkspaceStore } from '../storage/workspace.js'
import { Activity } from '../storage/activity.js'
import { BotIntelligenceStore } from '../runtime-bot-intelligence.js'
import { BotWakeups } from './bot-wakeups.js'
import type { Tasks } from '../agents/tasks/tasks.js'

function setup(options: { persistSentMessages?: boolean; withIntelligence?: boolean } = {}) {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const activity = new Activity(db)
  const botIntelligence = options.withIntelligence ? new BotIntelligenceStore(db) : undefined
  const items: Array<{ id: string; status: string }> = []
  const sent: Array<{ taskId: string; messageId: string; text: string }> = []
  const tasks = {
    send: vi.fn<(taskId: string, messageId: string, text: string) => Promise<void>>(
      async (taskId, messageId, text) => {
        sent.push({ taskId, messageId, text })
        if (options.persistSentMessages) {
          store.updateTaskHistory(taskId, (t) => ({
            ...t,
            messages: [
              ...t.messages,
              { id: messageId, role: 'user', text, createdAt: new Date().toISOString() },
            ],
          }))
        }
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
  const wakeups = new BotWakeups({
    store,
    tasks,
    activity,
    botIntelligence,
    botItems: { list: () => items },
  })
  return { db, store, wakeups, botId, sent, botIntelligence, items }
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

it('does not re-enable a paused wake-up or fire a deleted wake-up when modified mid-tick', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const nowMs = Date.parse('2026-12-06T12:00:00.000Z')
    const dueAt = new Date(nowMs - 60_000).toISOString()
    const first = wakeups.upsert(
      botId,
      {
        label: 'First recurring',
        prompt: 'Check first',
        kind: 'recurring',
        schedule: '0 * * * *',
        timezone: 'UTC',
      },
      'human',
    )
    const second = wakeups.upsert(
      botId,
      { label: 'Second one-time', prompt: 'Check second', kind: 'once', wakeAt: dueAt },
      'human',
    )
    // Make first due right now.
    store.updateTask(botId, (t) => ({
      ...t,
      bot: t.bot
        ? {
            ...t.bot,
            wakeups: (t.bot.wakeups ?? []).map((w) =>
              w.id === first.id ? { ...w, wakeAt: dueAt } : w,
            ),
          }
        : t.bot,
    }))

    let releaseFirst!: () => void
    const firstSending = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const tasksMock = (
      wakeups as unknown as { deps: { tasks: { send: ReturnType<typeof vi.fn> } } }
    ).deps.tasks
    tasksMock.send.mockImplementationOnce(
      async (taskId: string, messageId: string, text: string) => {
        sent.push({ taskId, messageId, text })
        await firstSending
      },
    )

    const tickPromise = wakeups.tick(nowMs)
    await vi.waitFor(() => expect(sent).toHaveLength(1))

    // Pause first and delete second while first send is still in flight.
    wakeups.toggle(botId, first.id, false)
    wakeups.remove(botId, second.id)
    releaseFirst()
    await tickPromise

    // First must stay paused (stale outcome ignored), and second must never be sent!
    expect(sent).toHaveLength(1)
    const remaining = store.taskSummary(botId).bot?.wakeups ?? []
    expect(remaining).toHaveLength(1)
    expect(remaining[0]!.id).toBe(first.id)
    expect(remaining[0]!.enabled).toBe(false)
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('defers on quiet hours, snooze, busy Bot, and spend pause without incrementing failures', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const quietTimeMs = Date.parse('2026-12-06T23:30:00.000Z')
    const wakeAt = new Date(quietTimeMs - 60_000).toISOString()
    const created = wakeups.upsert(
      botId,
      {
        label: 'Hourly monitor',
        prompt: 'Check status',
        kind: 'recurring',
        schedule: '0 * * * *',
        timezone: 'UTC',
        quietHours: { start: '22:00', end: '07:00', timezone: 'UTC' },
        skipIfBusy: true,
      },
      'human',
    )
    store.updateTask(botId, (t) => ({
      ...t,
      bot: t.bot
        ? {
            ...t.bot,
            wakeups: (t.bot.wakeups ?? []).map((w) => (w.id === created.id ? { ...w, wakeAt } : w)),
          }
        : t.bot,
    }))

    // Quiet hours defers without failing.
    await wakeups.tick(quietTimeMs)
    expect(sent).toHaveLength(0)
    let current = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(current?.lastOutcome).toBe('deferred-quiet-hours')
    expect(current?.consecutiveFailures).toBeUndefined()
    expect(current?.enabled).toBe(true)

    // Outside quiet hours, snooze suppresses firing until expiry.
    const dayTimeMs = Date.parse('2026-12-07T10:00:00.000Z')
    wakeups.snooze(botId, created.id, new Date(dayTimeMs + 60 * 60_000).toISOString())
    await wakeups.tick(dayTimeMs)
    expect(sent).toHaveLength(0)

    // Clear snooze, but mark Bot working -> defers cleanly.
    wakeups.snooze(botId, created.id, null)
    store.updateTask(botId, (t) => ({ ...t, status: 'running' }))
    await wakeups.tick(dayTimeMs)
    expect(sent).toHaveLength(0)
    current = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(current?.lastOutcome).toBe('deferred-busy')
    expect(current?.consecutiveFailures).toBeUndefined()

    // Bot becomes idle, but spendPause is set -> defers cleanly.
    store.updateTask(botId, (t) => ({
      ...t,
      status: 'review',
      spendPause: {
        limitUsd: 5,
        spentUsd: 5.5,
        unpricedTurns: 0,
        at: new Date(dayTimeMs).toISOString(),
      },
    }))
    await wakeups.tick(dayTimeMs)
    expect(sent).toHaveLength(0)
    current = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(current?.lastOutcome).toBe('deferred-spend')
    expect(current?.consecutiveFailures).toBeUndefined()

    // Once spendPause clears, wake-up fires normally.
    store.updateTask(botId, (t) => ({ ...t, spendPause: undefined }))
    await wakeups.tick(dayTimeMs)
    expect(sent).toHaveLength(1)
    current = store.taskSummary(botId).bot?.wakeups?.[0]
    expect(current?.lastOutcome).toBe('fired')
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('skips unchanged onlyOnChange wake-ups with 0 sends and preserves unacknowledged signals on failure', async () => {
  const { db, store, wakeups, botId, sent, botIntelligence, items } = setup({
    withIntelligence: true,
  })
  try {
    items.push({ id: 'item-1', status: 'open' })
    const t0 = Date.parse('2026-12-07T09:00:00.000Z')
    const created = wakeups.upsert(
      botId,
      {
        label: 'PR & item watcher',
        prompt: 'Report new work',
        kind: 'recurring',
        schedule: '0 * * * *',
        timezone: 'UTC',
        onlyOnChange: true,
      },
      'human',
    )
    const setWakeAt = (ms: number) =>
      store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot
          ? {
              ...t.bot,
              wakeups: (t.bot.wakeups ?? []).map((w) =>
                w.id === created.id ? { ...w, wakeAt: new Date(ms).toISOString() } : w,
              ),
            }
          : t.bot,
      }))

    // First send fails -> signal must NOT be acknowledged so retry still sees the change.
    const tasksMock = (
      wakeups as unknown as { deps: { tasks: { send: ReturnType<typeof vi.fn> } } }
    ).deps.tasks
    tasksMock.send.mockRejectedValueOnce(new Error('network blip'))
    setWakeAt(t0 - 1000)
    await wakeups.tick(t0)
    expect(sent).toHaveLength(0)

    // Retry succeeds and acknowledges baseline signal.
    const retryMs = Date.parse(store.taskSummary(botId).bot!.wakeups![0]!.retryAfter!) + 1000
    await wakeups.tick(retryMs)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('[Signal Delta:')

    // Next scheduled hour with NO signal changes -> skipped with 0 sends!
    const nextHourMs = Date.parse(store.taskSummary(botId).bot!.wakeups![0]!.wakeAt) + 1000
    await wakeups.tick(nextHourMs)
    expect(sent).toHaveLength(1)
    const skipped = store.taskSummary(botId).bot!.wakeups![0]!
    expect(skipped.lastOutcome).toBe('skipped-no-change')
    expect(Date.parse(skipped.wakeAt)).toBeGreaterThan(nextHourMs)
    expect(botIntelligence!.getSignalGateStats(botId).quietSkips).toBe(1)

    // New item arrives -> next hour wakes and sends delta!
    items.push({ id: 'item-2', status: 'open' })
    const hour3Ms = Date.parse(skipped.wakeAt) + 1000
    await wakeups.tick(hour3Ms)
    expect(sent).toHaveLength(2)
    expect(sent[1]!.text).toContain('[Signal Delta: 1 newly due Bot item(s)]')
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('fires a re-enabled completed one-time wake-up even when its earlier message exists in history', async () => {
  const { db, wakeups, botId, sent } = setup({ persistSentMessages: true })
  try {
    const t0 = Date.parse('2026-12-07T09:00:00.000Z')
    const created = wakeups.upsert(
      botId,
      {
        label: 'Deploy check',
        prompt: 'Verify deploy',
        kind: 'once',
        wakeAt: new Date(t0 - 1000).toISOString(),
      },
      'human',
    )
    await wakeups.tick(t0)
    expect(sent).toHaveLength(1)

    // Re-enable the completed one-time wake-up -> bumped revision generates a fresh messageId.
    wakeups.toggle(botId, created.id, true)
    await wakeups.tick(t0 + 60_000)
    expect(sent).toHaveLength(2)
    expect(sent[1]!.messageId).not.toBe(sent[0]!.messageId)
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('completes a dispatch that was snoozed in flight without sending the work again', async () => {
  const { db, store, wakeups, botId, sent } = setup()
  try {
    const nowMs = Date.parse('2026-12-07T09:00:30.000Z')
    const { id } = wakeups.upsert(
      botId,
      {
        label: 'Hourly',
        prompt: 'Check',
        kind: 'recurring',
        schedule: '0 * * * *',
        timezone: 'UTC',
      },
      'human',
    )
    store.updateTask(botId, (t) => ({
      ...t,
      bot: t.bot && {
        ...t.bot,
        wakeups: t.bot.wakeups?.map((w) => ({ ...w, wakeAt: '2026-12-07T09:00:00.000Z' })),
      },
    }))
    const tasksMock = (
      wakeups as unknown as { deps: { tasks: { send: ReturnType<typeof vi.fn> } } }
    ).deps.tasks
    const snoozedUntil = '2026-12-07T09:30:00.000Z'
    tasksMock.send.mockImplementationOnce(
      async (taskId: string, messageId: string, text: string) => {
        sent.push({ taskId, messageId, text })
        wakeups.snooze(botId, id, snoozedUntil)
      },
    )
    await wakeups.tick(nowMs)
    expect(wakeups.list(botId)[0]).toMatchObject({
      lastOutcome: 'fired',
      wakeAt: '2026-12-07T10:00:00.000Z',
      snoozedUntil,
    })
    await wakeups.tick(Date.parse('2026-12-07T09:31:00.000Z'))
    expect(sent).toHaveLength(1)
    await wakeups.tick(Date.parse('2026-12-07T10:00:01.000Z'))
    expect(sent).toHaveLength(2)
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('runs a saved Deploy Watch routine although no local signal changed', async () => {
  const { db, store, wakeups, botId, sent } = setup({ withIntelligence: true })
  try {
    const routine = CURATED_BOT_TEMPLATES.find((template) => template.id === 'deploy-watch')!
      .starterRoutines[0]!
    wakeups.upsert(
      botId,
      {
        label: routine.name,
        prompt: routine.objective,
        kind: 'recurring',
        schedule: '0 * * * *',
        timezone: 'UTC',
        onlyOnChange: true,
      },
      'human',
    )
    for (let run = 1; run <= 2; run++) {
      const wakeAt = store.taskSummary(botId).bot!.wakeups![0]!.wakeAt
      await wakeups.tick(Date.parse(wakeAt) + 1000)
      expect(sent).toHaveLength(run)
    }
  } finally {
    wakeups.dispose()
    db.close()
  }
})

it('leaves the first Look Around check pending when a wake-up records its signals', async () => {
  const { db, store, wakeups, botId, botIntelligence, items } = setup({ withIntelligence: true })
  try {
    items.push({ id: 'item-1', status: 'open' })
    wakeups.upsert(
      botId,
      {
        label: 'Item watcher',
        prompt: 'Report new work',
        kind: 'recurring',
        schedule: '0 * * * *',
        timezone: 'UTC',
        onlyOnChange: true,
      },
      'human',
    )
    const tickNext = () =>
      wakeups.tick(Date.parse(store.taskSummary(botId).bot!.wakeups![0]!.wakeAt) + 1000)
    await tickNext()
    const snapshot = { dueBotItemIds: ['item-1'], openPrStates: {} }
    expect(botIntelligence!.peekSignalGate(botId, snapshot).changed).toBe(true)
    botIntelligence!.ackSignalGate(botId, snapshot, true)
    await tickNext()
    expect(botIntelligence!.peekSignalGate(botId, snapshot).changed).toBe(false)
    expect(botIntelligence!.getSignalGateStats(botId)).toMatchObject({
      wakesAllowed: 2,
      quietSkips: 1,
    })
  } finally {
    wakeups.dispose()
    db.close()
  }
})
