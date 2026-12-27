import { describe, expect, it } from 'vite-plus/test'
import { formatWorldClockOffset } from './launcher-world-clock'

describe('formatWorldClockOffset (186-b5)', () => {
  it('shows the minus sign for negative sub-hour offsets like -30 minutes', () => {
    expect(formatWorldClockOffset(-30)).toBe('-0h 30m')
    expect(formatWorldClockOffset(-60)).toBe('-1h')
    expect(formatWorldClockOffset(-90)).toBe('-1h 30m')
  })

  it('formats zero and positive offsets accurately', () => {
    expect(formatWorldClockOffset(0)).toBe('Now')
    expect(formatWorldClockOffset(30)).toBe('+0h 30m')
    expect(formatWorldClockOffset(60)).toBe('+1h')
    expect(formatWorldClockOffset(90)).toBe('+1h 30m')
  })
})
