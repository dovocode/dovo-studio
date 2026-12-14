import { describe, expect, it } from 'vite-plus/test'
import {
  computeLineDiff,
  decodeJwtLocal,
  hexContrastRatio,
  nextCronRuns,
} from './launcher-devtools'

describe('launcher-devtools helpers', () => {
  it('decodes valid base64url JWTs locally and rejects malformed tokens', () => {
    const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=+$/, '')
    const payload = btoa(JSON.stringify({ sub: '123', exp: 1800000000, iat: 1700000000 })).replace(
      /=+$/,
      '',
    )
    const decoded = decodeJwtLocal(`${header}.${payload}.sig`)
    expect(decoded?.header).toEqual({ alg: 'HS256', typ: 'JWT' })
    expect(decoded?.payload).toMatchObject({ sub: '123' })
    expect(decoded?.exp).toBe(1800000000_000)
    expect(decodeJwtLocal('not-a-jwt')).toBeUndefined()
  })

  it('computes WCAG contrast ratios for hex colors', () => {
    expect(hexContrastRatio('#000000')).toEqual({ white: 21, black: 1 })
    expect(hexContrastRatio('#ffffff')).toEqual({ white: 1, black: 21 })
    expect(hexContrastRatio('invalid')).toBeUndefined()
  })

  it('computes line diffs accurately', () => {
    expect(computeLineDiff('a\nb\nc', 'a\nx\nc')).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'remove', text: 'b' },
      { kind: 'add', text: 'x' },
      { kind: 'same', text: 'c' },
    ])
  })

  it('computes upcoming runs for valid cron expressions and rejects invalid ones', () => {
    const base = Date.UTC(2026, 11, 14, 10, 0, 0)
    const runs = nextCronRuns('*/15 * * * *', 3, base)
    expect(runs).toHaveLength(3)
    expect(runs![0]!.getTime() - base).toBe(15 * 60_000)
    expect(runs![1]!.getTime() - base).toBe(30 * 60_000)
    expect(nextCronRuns('invalid cron')).toBeUndefined()
  })
})
