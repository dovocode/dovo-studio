import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  applyBotWakeupDispatchOutcome,
  botWakeupBackoffMs,
  commitBotWakeupDispatch,
  evaluateBotWakeupAdmission,
  formatBotWakeupSchedule,
  isBotWakeupDue,
  previewWakeupOccurrences,
  type BotWakeup,
} from './bot-wakeups.js'

type LeanCommitCase = {
  case: 'commit'
  kind: 'once' | 'recurring'
  enabled: boolean
  revision: number
  claimedRevision: number
  failures: number
  hasRetryAfter: boolean
  outcome: 'ok' | 'okScheduleError' | 'skippedNoChange' | 'deferred' | 'fail'
  now: number
  nextWakeAt: number
  expectedEnabled: boolean
  expectedFailures: number
  expectedHasRetryAfter: boolean
  expectedRetryAfter: number | null
}

type LeanDueCase = {
  case: 'due'
  enabled: boolean
  wakeAt: number
  snoozedUntil: number | null
  retryAfter: number | null
  now: number
  expectedDue: boolean
}

type LeanWakeupCase = LeanCommitCase | LeanDueCase

const baseNowMs = Date.parse('2026-12-06T12:00:00.000Z')

function makeWakeup(overrides: Partial<BotWakeup> = {}): BotWakeup {
  const kind = overrides.kind ?? 'recurring'
  return {
    id: '00000000-0000-4000-8000-000000000001',
    label: 'Check status',
    prompt: 'Check inbox',
    kind,
    wakeAt: new Date(baseNowMs - 60_000).toISOString(),
    ...(kind === 'recurring' ? { schedule: '0 9 * * *', timezone: 'UTC' } : {}),
    enabled: true,
    source: 'human',
    revision: 1,
    createdAt: new Date(baseNowMs - 3_600_000).toISOString(),
    updatedAt: new Date(baseNowMs - 60_000).toISOString(),
    ...overrides,
  }
}

describe('BotWakeups formal verification replay & properties', () => {
  it('matches every Lean golden case in verification/bot-wakeups-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../../verification/bot-wakeups-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanWakeupCase)
    expect(cases.length).toBeGreaterThanOrEqual(60)

    for (const c of cases) {
      if (c.case === 'due') {
        const wakeup = makeWakeup({
          enabled: c.enabled,
          wakeAt: new Date(c.wakeAt).toISOString(),
          snoozedUntil:
            c.snoozedUntil === null ? undefined : new Date(c.snoozedUntil).toISOString(),
          retryAfter: c.retryAfter === null ? undefined : new Date(c.retryAfter).toISOString(),
        })
        expect(isBotWakeupDue(wakeup, c.now)).toBe(c.expectedDue)
        continue
      }

      const wakeup = makeWakeup({
        kind: c.kind,
        enabled: c.enabled,
        revision: c.revision,
        wakeAt: new Date(c.now - 60_000).toISOString(),
        ...(c.failures > 0 ? { consecutiveFailures: c.failures } : {}),
        ...(c.hasRetryAfter ? { retryAfter: new Date(c.now - 1000).toISOString() } : {}),
      })
      const next = commitBotWakeupDispatch(
        wakeup,
        { expectedRevision: c.claimedRevision },
        c.outcome === 'fail'
          ? { ok: false, error: 'network error' }
          : c.outcome === 'okScheduleError'
            ? { ok: true, scheduleError: 'invalid cron' }
            : c.outcome === 'skippedNoChange'
              ? { skippedNoChange: true, nextWakeAt: new Date(c.nextWakeAt).toISOString() }
              : c.outcome === 'deferred'
                ? {
                    deferred: true,
                    outcome: 'deferred-quiet-hours',
                    reason: 'Deferred during quiet hours.',
                  }
                : { ok: true, nextWakeAt: new Date(c.nextWakeAt).toISOString() },
        c.now,
      )
      expect(next.enabled).toBe(c.expectedEnabled)
      expect(next.consecutiveFailures ?? 0).toBe(c.expectedFailures)
      expect(Boolean(next.retryAfter)).toBe(c.expectedHasRetryAfter)
      if (c.expectedRetryAfter !== null && c.revision === c.claimedRevision && c.enabled) {
        expect(Date.parse(next.retryAfter!)).toBe(c.expectedRetryAfter)
      }
    }
  })

  it('validates irregular sub-minute cron intervals, DST schedules, admission deferrals, and labels', () => {
    expect(() =>
      previewWakeupOccurrences('0,30 */5 * * * *', 'UTC', 3, new Date('2026-12-06T12:00:00Z')),
    ).toThrow(/at least 1 minute apart/i)

    // Spring-forward DST in Europe/Amsterdam (29 March 2026): 02:30 jumps cleanly to 03:30 CEST.
    const springRuns = previewWakeupOccurrences(
      '30 2 * * *',
      'Europe/Amsterdam',
      3,
      new Date('2026-03-28T00:00:00Z'),
    )
    expect(springRuns).toHaveLength(3)
    expect(springRuns[0]).toBe('2026-03-28T01:30:00.000Z')
    expect(springRuns[1]).toBe('2026-03-29T01:30:00.000Z')
    expect(springRuns[2]).toBe('2026-03-30T00:30:00.000Z')

    const quietWakeup = makeWakeup({
      quietHours: { start: '22:00', end: '07:00', timezone: 'UTC' },
    })
    expect(
      evaluateBotWakeupAdmission(quietWakeup, Date.parse('2026-12-06T23:30:00.000Z')),
    ).toMatchObject({ kind: 'defer', outcome: 'deferred-quiet-hours' })
    expect(
      evaluateBotWakeupAdmission(quietWakeup, Date.parse('2026-12-06T14:00:00.000Z'), {
        botBusy: true,
      }),
    ).toMatchObject({ kind: 'defer', outcome: 'deferred-busy' })
    expect(
      evaluateBotWakeupAdmission(quietWakeup, Date.parse('2026-12-06T14:00:00.000Z'), {
        spendPaused: true,
      }),
    ).toMatchObject({ kind: 'defer', outcome: 'deferred-spend' })
    expect(evaluateBotWakeupAdmission(quietWakeup, Date.parse('2026-12-06T14:00:00.000Z'))).toEqual(
      { kind: 'fire' },
    )

    expect(formatBotWakeupSchedule({ kind: 'once' })).toBe('One-time')
    expect(formatBotWakeupSchedule({ kind: 'recurring', schedule: '0 9 * * 1-5' })).toBe(
      'Weekdays at 09:00',
    )
    expect(formatBotWakeupSchedule({ kind: 'recurring', schedule: '*/15 * * * *' })).toBe(
      'Every 15 min',
    )
  })

  it('satisfies backoff monotonicity and due-gating invariants over random failure/success traces', () => {
    let seed = 20261206
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }

    for (let f = 1; f < 10; f++) {
      expect(botWakeupBackoffMs(f)).toBeGreaterThan(0)
      expect(botWakeupBackoffMs(f + 1)).toBeGreaterThanOrEqual(botWakeupBackoffMs(f))
    }

    for (let trial = 0; trial < 200; trial++) {
      let current = makeWakeup({
        kind: rand() < 0.5 ? 'once' : 'recurring',
        enabled: true,
      })
      let clock = baseNowMs
      for (let step = 0; step < 12; step++) {
        if (!current.enabled) {
          expect(isBotWakeupDue(current, clock)).toBe(false)
          break
        }
        if (current.retryAfter) {
          const retryMs = Date.parse(current.retryAfter)
          expect(isBotWakeupDue(current, retryMs - 1)).toBe(false)
          expect(isBotWakeupDue(current, retryMs)).toBe(true)
          clock = retryMs
        }
        const fail = rand() < 0.65
        current = applyBotWakeupDispatchOutcome(
          current,
          fail
            ? { ok: false, error: 'boom' }
            : { ok: true, nextWakeAt: new Date(clock + 60_000).toISOString() },
          clock,
        )
        expect(current.consecutiveFailures ?? 0).toBeLessThanOrEqual(
          BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
        )
        if ((current.consecutiveFailures ?? 0) === BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES) {
          expect(current.enabled).toBe(false)
          expect(current.retryAfter).toBeUndefined()
        }
        clock += 60_000
      }
    }
  })
})
