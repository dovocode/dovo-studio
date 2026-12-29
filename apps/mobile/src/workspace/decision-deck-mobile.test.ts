import type { AttentionEntry, CapabilityLease } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildMobileDecisionResolution,
  filterActiveCapabilityLeases,
  formatLeaseTimeRemaining,
  projectDecisionDeckFromAttention,
  resolveDecisionSwipeDirection,
} from './decision-deck-logic'

describe('decision-deck-mobile', () => {
  it('projects fleet attention entries into urgency-ordered Decision Deck cards', () => {
    const entries: AttentionEntry[] = [
      {
        key: 'a-1',
        kind: 'approval',
        entityId: 'appr-1',
        revision: '1',
        runtimeId: 'rt-1',
        runtimeName: 'Mac Studio',
        taskId: 't-1',
        title: 'Run database migration',
        subtitle: 'Approval needed before executing script',
        updatedAt: '2026-12-29T09:00:00.000Z',
        read: false,
        dismissed: false,
        offline: false,
        isBot: false,
        canSettle: false,
        canSnooze: true,
        priority: 1,
      },
      {
        key: 'a-2',
        kind: 'spend-limit-hold',
        entityId: 'hold-1',
        revision: '1',
        runtimeId: 'rt-2',
        runtimeName: 'Linux Box',
        taskId: 't-2',
        title: 'Daily spend cap hit',
        subtitle: 'Agent paused at $25 budget limit',
        updatedAt: '2026-12-29T09:05:00.000Z',
        read: false,
        dismissed: false,
        offline: false,
        isBot: true,
        canSettle: false,
        canSnooze: false,
        priority: 0,
      },
      {
        key: 'a-3',
        kind: 'finished-turn',
        entityId: 'fin-1',
        revision: '1',
        runtimeId: 'rt-1',
        runtimeName: 'Mac Studio',
        taskId: 't-3',
        title: 'Completed lint fix',
        subtitle: 'Done',
        updatedAt: '2026-12-29T09:06:00.000Z',
        read: false,
        dismissed: false,
        offline: false,
        isBot: false,
        canSettle: true,
        canSnooze: true,
        priority: 5,
      },
    ]

    const deck = projectDecisionDeckFromAttention(entries)
    expect(deck.map((item) => item.id)).toEqual(['a-2', 'a-1'])
    expect(deck[0]?.urgency).toBe('critical')
    expect(deck[1]?.urgency).toBe('high')

    const resolution = buildMobileDecisionResolution(
      deck[1]!,
      'approve',
      'req-1',
      '2026-12-29T09:10:00.000Z',
      { deviceId: 'iphone-1' },
    )
    expect(resolution).toEqual({
      itemId: 'a-1',
      requestId: 'req-1',
      decision: 'approve',
      resolvedAt: '2026-12-29T09:10:00.000Z',
      deviceId: 'iphone-1',
    })
  })

  it('resolves swipe gestures cleanly with deadzone threshold', () => {
    expect(resolveDecisionSwipeDirection(90, 10)).toBe('approve')
    expect(resolveDecisionSwipeDirection(-85, 5)).toBe('deny')
    expect(resolveDecisionSwipeDirection(10, -90)).toBe('snooze')
    expect(resolveDecisionSwipeDirection(30, 10)).toBeNull()
    expect(resolveDecisionSwipeDirection(0, 90)).toBeNull()
  })

  it('filters active capability leases and formats countdown labels', () => {
    const now = Date.parse('2026-12-29T10:00:00.000Z')
    const leases: CapabilityLease[] = [
      {
        id: 'lease-expired',
        label: 'Old test lease',
        scope: { maxRiskTier: 'low' },
        createdAt: '2026-12-29T08:00:00.000Z',
        expiresAt: '2026-12-29T09:50:00.000Z',
        usageCount: 3,
      },
      {
        id: 'lease-revoked',
        label: 'Revoked lease',
        scope: { maxRiskTier: 'low' },
        createdAt: '2026-12-29T09:00:00.000Z',
        expiresAt: '2026-12-29T11:00:00.000Z',
        revokedAt: '2026-12-29T09:30:00.000Z',
        usageCount: 1,
      },
      {
        id: 'lease-live-late',
        label: 'Mobile edits',
        scope: { pathGlobs: ['apps/mobile/**'], maxRiskTier: 'low' },
        createdAt: '2026-12-29T09:00:00.000Z',
        expiresAt: '2026-12-29T11:30:00.000Z',
        usageCount: 5,
      },
      {
        id: 'lease-live-soon',
        label: 'Run vitest',
        scope: { commandPrefixes: ['pnpm test'], maxRiskTier: 'low' },
        createdAt: '2026-12-29T09:30:00.000Z',
        expiresAt: '2026-12-29T10:15:00.000Z',
        usageCount: 2,
      },
    ]

    const active = filterActiveCapabilityLeases(leases, now)
    expect(active.map((l) => l.id)).toEqual(['lease-live-soon', 'lease-live-late'])
    expect(formatLeaseTimeRemaining(active[0]!.expiresAt, now)).toBe('15m left')
    expect(formatLeaseTimeRemaining(active[1]!.expiresAt, now)).toBe('1h 30m left')
    expect(formatLeaseTimeRemaining(leases[0]!.expiresAt, now)).toBe('Expired')
  })
})
