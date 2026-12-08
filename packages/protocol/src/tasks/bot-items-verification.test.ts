import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  applyBotItemAutoWait,
  applyBotItemReassign,
  applyBotItemUpdate,
  groupBotItemsForHome,
  type BotItem,
  type BotItemStatus,
} from './bot-items.js'

type LeanCase =
  | {
      case: 'autoWait'
      status: BotItemStatus
      autoManaged: boolean
      allWorkersWaiting: boolean
      expectedTransition: 'none' | 'auto-wait' | 'auto-resume'
      expectedStatus: BotItemStatus
    }
  | {
      case: 'reassign'
      status: BotItemStatus
      target: 'owner' | 'sameBot' | 'otherBot'
      revMatch: boolean
      expectedOk: boolean
      expectedWakeups: number
      expectedReason: string
    }

const REV_1 = '00000000-0000-4000-8000-000000000010'
const REV_2 = '00000000-0000-4000-8000-000000000011'
const REV_BAD = '00000000-0000-4000-8000-000000000009'

function makeItem(status: BotItemStatus, autoManaged = false): BotItem {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    number: 1,
    botId: 'bot-1',
    title: 'Investigate CI failure',
    description: 'Build failed on main',
    doneMeans: 'Green CI on PR',
    status,
    ...(status === 'waiting'
      ? {
          waitState: {
            reason: 'quota-reset' as const,
            label: 'Claude continues 14:00',
            until: '2026-12-07T14:00:00.000Z',
            autoManaged,
          },
        }
      : {}),
    links: [{ kind: 'worker', target: 'worker-1', label: 'CI worker' }],
    assignee: { kind: 'bot', botId: 'bot-1' },
    revision: REV_1,
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
  }
}

describe('BotItems formal verification replay & invariants', () => {
  it('matches every Lean golden case in verification/bot-items-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../../verification/bot-items-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)
    expect(cases.length).toBeGreaterThanOrEqual(50)

    for (const c of cases) {
      if (c.case === 'autoWait') {
        const item = makeItem(c.status, c.autoManaged)
        const out = applyBotItemAutoWait(
          item,
          c.allWorkersWaiting,
          c.allWorkersWaiting
            ? {
                reason: 'quota-reset',
                label: 'Claude continues 14:00',
                until: '2026-12-07T14:00:00.000Z',
              }
            : undefined,
          REV_2,
          '2026-12-07T10:05:00.000Z',
        )
        expect(out.transition).toBe(c.expectedTransition)
        expect(out.item.status).toBe(c.expectedStatus)
      } else {
        const item = makeItem(c.status)
        const target =
          c.target === 'owner'
            ? ({ kind: 'owner' } as const)
            : c.target === 'sameBot'
              ? ({ kind: 'bot', botId: 'bot-1' } as const)
              : ({ kind: 'bot', botId: 'bot-2' } as const)
        const res = applyBotItemReassign(
          item,
          target,
          c.revMatch ? REV_1 : REV_BAD,
          REV_2,
          '2026-12-07T10:05:00.000Z',
        )
        expect(res.ok).toBe(c.expectedOk)
        if (res.ok) {
          expect(res.emitHandoffWakeup ? 1 : 0).toBe(c.expectedWakeups)
        } else {
          expect(res.reason).toBe(c.expectedReason)
        }
      }
    }
  })

  it('rejects stale revision updates and groups Bot Home buckets cleanly', () => {
    const item = makeItem('in-progress')
    const stale = applyBotItemUpdate(
      item,
      REV_BAD,
      { status: 'done' },
      REV_2,
      '2026-12-07T10:05:00.000Z',
    )
    expect(stale.ok).toBe(false)

    const updated = applyBotItemUpdate(
      item,
      REV_1,
      { status: 'done' },
      REV_2,
      '2026-12-07T10:05:00.000Z',
    )
    expect(updated.ok).toBe(true)
    if (updated.ok) {
      expect(updated.item.closedAt).toBe('2026-12-07T10:05:00.000Z')
      const grouped = groupBotItemsForHome([
        updated.item,
        makeItem('needs-you'),
        makeItem('planned'),
      ])
      expect(grouped.needsYou).toHaveLength(1)
      expect(grouped.planned).toHaveLength(1)
      expect(grouped.closed).toHaveLength(1)
    }
  })
})
