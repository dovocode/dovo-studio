import { expect, it } from 'vite-plus/test'
import {
  botWakeupMessageText,
  nextWakeupTime,
  resolveWakeupTime,
  validateWakeupTimezone,
} from './bot-wakeups.js'

it('computes one-time wake-ups from delayMinutes or explicit wakeAt', () => {
  const now = new Date('2026-12-05T10:00:00.000Z')
  expect(resolveWakeupTime({ kind: 'once', delayMinutes: 30 }, now)).toEqual({
    wakeAt: '2026-12-05T10:30:00.000Z',
  })
  expect(resolveWakeupTime({ kind: 'once', wakeAt: '2026-12-06T08:00:00.000Z' }, now)).toEqual({
    wakeAt: '2026-12-06T08:00:00.000Z',
  })
})

it('computes recurring wake-ups in the requested IANA time zone and rejects sub-minute crons', () => {
  const now = new Date('2026-12-05T07:00:00.000Z')
  const next = nextWakeupTime('0 9 * * *', 'Europe/Amsterdam', now)
  expect(next).toBe('2026-12-05T08:00:00.000Z')
  expect(() => nextWakeupTime('*/10 * * * * *', 'UTC', now)).toThrow(/at least 1 minute/)
  expect(() => validateWakeupTimezone('Not/A_Zone')).toThrow(/Invalid IANA time zone/)
})

it('formats wake-up message text with label and prompt', () => {
  expect(botWakeupMessageText({ label: 'Morning check', prompt: 'Summarize inbox' })).toBe(
    '[Scheduled wake-up: Morning check]\n\nSummarize inbox',
  )
})
