import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  applyBotWakeupDispatchOutcome,
  botWakeupBackoffMs,
  isBotWakeupDue,
  type BotWakeup,
} from './bot-wakeups.js'

interface LeanWakeupCase {
  kind: 'once' | 'recurring'
  enabled: boolean
  failures: number
  hasRetryAfter: boolean
  outcome: 'ok' | 'okScheduleError' | 'fail'
  expectedEnabled: boolean
  expectedFailures: number
  expectedHasRetryAfter: boolean
}

const nowMs = Date.parse('2026-12-06T12:00:00.000Z')

function makeWakeup(
  c: Pick<LeanWakeupCase, 'kind' | 'enabled' | 'failures' | 'hasRetryAfter'>,
): BotWakeup {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    label: 'Check status',
    prompt: 'Check inbox',
    kind: c.kind,
    wakeAt: new Date(nowMs - 60_000).toISOString(),
    ...(c.kind === 'recurring' ? { schedule: '0 9 * * *', timezone: 'UTC' } : {}),
    enabled: c.enabled,
    source: 'human',
    ...(c.failures > 0 ? { consecutiveFailures: c.failures } : {}),
    ...(c.hasRetryAfter ? { retryAfter: new Date(nowMs + 30_000).toISOString() } : {}),
    createdAt: new Date(nowMs - 3_600_000).toISOString(),
    updatedAt: new Date(nowMs - 60_000).toISOString(),
  }
}

describe('BotWakeups formal verification replay & properties', () => {
  it('matches every Lean golden case in verification/bot-wakeups-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../../verification/bot-wakeups-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanWakeupCase)
    expect(cases.length).toBeGreaterThanOrEqual(30)

    for (const c of cases) {
      const wakeup = makeWakeup(c)
      const next = applyBotWakeupDispatchOutcome(
        wakeup,
        c.outcome === 'fail'
          ? { ok: false, error: 'network error' }
          : c.outcome === 'okScheduleError'
            ? { ok: true, scheduleError: 'invalid cron' }
            : { ok: true, nextWakeAt: new Date(nowMs + 3_600_000).toISOString() },
        nowMs,
      )
      expect(next.enabled).toBe(c.expectedEnabled)
      expect(next.consecutiveFailures ?? 0).toBe(c.expectedFailures)
      expect(Boolean(next.retryAfter)).toBe(c.expectedHasRetryAfter)
    }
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
        failures: 0,
        hasRetryAfter: false,
      })
      let clock = nowMs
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
