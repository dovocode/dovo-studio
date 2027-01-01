export interface FixedWindowRateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
  resetAt: number
}

export interface FixedWindowRateLimiterOptions {
  now: () => number
  windowMs?: number
  maxKeys?: number
}

/** Shared bounded fixed-window rate limiter that computes Retry-After seconds on rejection. */
export function createFixedWindowRateLimiter(options: FixedWindowRateLimiterOptions) {
  const windowMs = options.windowMs ?? 60_000
  const maxKeys = options.maxKeys ?? 10_000
  const windows = new Map<string, { count: number; expires: number }>()
  let lastTime = -Infinity
  let ordered = true

  const prune = (time: number) => {
    if (time < lastTime) ordered = false
    lastTime = time
    let previousExpires = -Infinity
    let stillOrdered = true
    for (const [entryKey, row] of windows) {
      if (row.expires <= time) {
        windows.delete(entryKey)
        continue
      }
      if (ordered) break
      if (row.expires < previousExpires) stillOrdered = false
      previousExpires = row.expires
    }
    if (!ordered && stillOrdered) ordered = true
  }

  return {
    check(key: string, maximum: number): FixedWindowRateLimitResult {
      const time = options.now()
      prune(time)
      const existing = windows.get(key)
      if (!existing && windows.size >= maxKeys) {
        const earliest = windows.values().next().value?.expires ?? time + windowMs
        const retryAfterSeconds = Math.max(1, Math.ceil((earliest - time) / 1000))
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds,
          resetAt: earliest,
        }
      }
      const entry = existing ?? { count: 0, expires: time + windowMs }
      if (!existing) windows.set(key, entry)
      if (entry.count + 1 > maximum) {
        const retryAfterSeconds = Math.max(1, Math.ceil((entry.expires - time) / 1000))
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds,
          resetAt: entry.expires,
        }
      }
      entry.count++
      return {
        allowed: true,
        remaining: Math.max(0, maximum - entry.count),
        retryAfterSeconds: 0,
        resetAt: entry.expires,
      }
    },
    size(): number {
      return windows.size
    },
  }
}
