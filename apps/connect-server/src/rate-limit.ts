import { RequestError } from './http.js'

export function rateLimit(now: () => number, maximum = 300) {
  const attempts = new Map<string, { count: number; expires: number }>()
  let lastTime = -Infinity
  let ordered = true
  return (key: string) => {
    const time = now()
    if (time < lastTime) ordered = false
    lastTime = time
    let previousExpires = -Infinity
    let stillOrdered = true
    for (const [entryKey, row] of attempts) {
      if (row.expires <= time) {
        attempts.delete(entryKey)
        continue
      }
      if (ordered) break
      if (row.expires < previousExpires) stillOrdered = false
      previousExpires = row.expires
    }
    if (!ordered && stillOrdered) ordered = true
    const existing = attempts.get(key)
    if (!existing && attempts.size >= 10_000) throw new RequestError(429, 'Try again later')
    const limit = existing ?? { count: 0, expires: time + 60_000 }
    if (!existing) attempts.set(key, limit)
    if (++limit.count > maximum)
      throw new RequestError(429, 'Too many requests. Try again in a minute.')
  }
}
