import { createFixedWindowRateLimiter } from '@dovo/protocol/rate-limit'
import { RequestError } from './http.js'

export function rateLimit(now: () => number, maximum = 300) {
  const limiter = createFixedWindowRateLimiter({ now })
  return (key: string) => {
    const result = limiter.check(key, maximum)
    if (!result.allowed) {
      throw new RequestError(
        429,
        'Too many requests. Try again in a minute.',
        result.retryAfterSeconds,
      )
    }
  }
}
