import { describe, expect, it } from 'vite-plus/test'
import { createFixedWindowRateLimiter } from './rate-limit.js'

describe('createFixedWindowRateLimiter', () => {
  it('enforces per-key quotas, computes Retry-After seconds, and resets after the window elapses', () => {
    let clock = 100_000
    const limiter = createFixedWindowRateLimiter({
      now: () => clock,
      windowMs: 60_000,
    })

    expect(limiter.check('ip:1.2.3.4', 2)).toMatchObject({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    })
    clock += 10_000
    expect(limiter.check('ip:1.2.3.4', 2)).toMatchObject({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    })
    const blocked = limiter.check('ip:1.2.3.4', 2)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBe(50)

    clock += 50_000
    expect(limiter.check('ip:1.2.3.4', 2)).toMatchObject({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    })
  })

  it('bounds distinct keys and returns Retry-After when saturated', () => {
    let clock = 50_000
    const limiter = createFixedWindowRateLimiter({
      now: () => clock,
      windowMs: 30_000,
      maxKeys: 2,
    })
    expect(limiter.check('a', 5).allowed).toBe(true)
    expect(limiter.check('b', 5).allowed).toBe(true)
    const saturated = limiter.check('c', 5)
    expect(saturated.allowed).toBe(false)
    expect(saturated.retryAfterSeconds).toBe(30)
    expect(limiter.size()).toBe(2)

    clock += 30_000
    expect(limiter.check('c', 5).allowed).toBe(true)
  })
})
