import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../../storage/database.js'
import { BotItemStore } from '../../storage/bot-items.js'
import { reconcileBotItemAutoWaits } from '../../agents/tasks/bot-item-auto-wait.js'
import type { JobRun, TaskMetadata } from '@dovo/protocol'

function mockWorker(overrides: Partial<TaskMetadata> = {}): TaskMetadata {
  return {
    id: 'worker-1',
    repositoryId: 'repo-1',
    title: 'CI Check',
    status: 'running',
    draft: '',
    files: [],
    harness: {
      provider: 'claude',
      model: 'sonnet',
      instructions: '',
      permission: 'workspace-write',
      endpoint: '',
    },
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
    ...overrides,
  } as TaskMetadata
}

describe('BotItemStore + Auto-Wait reconciliation (SQLite integration)', () => {
  it('enforces monotonic numbers, optimistic concurrency, auto-wait, resolve, reassign, and cleanup', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new BotItemStore(db)
      const first = store.create(
        {
          botId: 'bot-a',
          title: 'Fix release pipeline',
          description: 'Pipeline red on macOS signing',
          doneMeans: 'Green workflow on main',
          status: 'in-progress',
          links: [{ kind: 'worker', target: 'worker-1', label: 'Signing worker' }],
        },
        { kind: 'owner', id: 'dev-1' },
      )
      const second = store.create(
        { botId: 'bot-a', title: 'Draft changelog', status: 'planned' },
        { kind: 'bot', id: 'bot-a' },
      )
      expect(first.number).toBe(1)
      expect(second.number).toBe(2)

      // Stale revision rejected with 409
      expect(() =>
        store.update(
          first.id,
          '00000000-0000-4000-8000-000000000000',
          { status: 'done' },
          { kind: 'bot', id: 'bot-a' },
        ),
      ).toThrow(/changed since you loaded/i)

      // Quota-paused linked worker auto-transitions item to Waiting
      const futureIso = '2026-12-07T15:30:00.000Z'
      const nowMs = Date.parse('2026-12-07T12:00:00.000Z')
      const quotaWorker = mockWorker({
        quotaContinuation: { turnId: 'turn-1', at: futureIso, resume: true },
      })
      const r1 = reconcileBotItemAutoWaits(store, [quotaWorker], [], nowMs)
      expect(r1.updatedCount).toBe(1)
      expect(r1.transitions[0]).toEqual({ itemId: first.id, transition: 'auto-wait' })
      const waited = store.get(first.id)!
      expect(waited.status).toBe('waiting')
      expect(waited.waitState?.reason).toBe('quota-reset')
      expect(waited.waitState?.label).toBe('Claude continues 15:30 UTC')
      expect(waited.waitState?.autoManaged).toBe(true)

      // Once quota clears, item flips back to in-progress
      const activeWorker = mockWorker({ quotaContinuation: undefined })
      const r2 = reconcileBotItemAutoWaits(store, [activeWorker], [], nowMs)
      expect(r2.transitions[0]).toEqual({ itemId: first.id, transition: 'auto-resume' })
      expect(store.get(first.id)!.status).toBe('in-progress')

      // Needs-you is NEVER overwritten by CI pipeline auto-wait
      const needsYou = store.update(
        first.id,
        store.get(first.id)!.revision,
        {
          status: 'needs-you',
          needsYou: {
            comment: 'Two signing certs found',
            prompt: {
              ask: 'Which certificate should I use?',
              options: [
                { value: 'prod', label: 'Developer ID Prod', recommended: true },
                { value: 'beta', label: 'Beta Cert' },
              ],
            },
          },
          links: [{ kind: 'run', target: 'run-1', label: 'CI Run' }],
        },
        { kind: 'bot', id: 'bot-a' },
      )
      const ciWaitRun = {
        id: 'run-1',
        automationId: 'auto-1',
        status: 'running',
        pipelineWait: {
          repositoryId: 'repo-1',
          runId: '123',
          startedAt: '2026-12-07T12:00:00.000Z',
        },
        createdAt: '2026-12-07T12:00:00.000Z',
      } as unknown as JobRun
      const r3 = reconcileBotItemAutoWaits(store, [], [ciWaitRun], nowMs)
      expect(r3.updatedCount).toBe(0)
      expect(store.get(first.id)!.status).toBe('needs-you')

      // Resolve needs-you
      const { item: resolved } = store.resolve(
        needsYou.id,
        needsYou.revision,
        { selectedValues: ['prod'], comment: 'Ship with prod cert' },
        'dev-1',
      )
      expect(resolved.status).toBe('in-progress')
      expect(resolved.needsYou).toBeUndefined()

      // Reassign to owner emits 0 wake-ups; reassign to bot-b emits 1 wake-up
      const toOwner = store.reassign(resolved.id, resolved.revision, { kind: 'owner' }, 'dev-1')
      expect(toOwner.emitHandoffWakeup).toBe(false)

      const toBotB = store.reassign(
        toOwner.item.id,
        toOwner.item.revision,
        { kind: 'bot', botId: 'bot-b' },
        'dev-1',
        'Take over signing',
      )
      expect(toBotB.emitHandoffWakeup).toBe(true)
      expect(toBotB.item.botId).toBe('bot-b')
      expect(store.events(first.id).length).toBeGreaterThanOrEqual(5)

      // Deleting bot-a cleans up second, leaving bot-b's reassigned first intact
      store.deleteByBot('bot-a')
      expect(store.get(second.id)).toBeUndefined()
      expect(store.get(first.id)?.botId).toBe('bot-b')
    } finally {
      db.close()
    }
  })
})
