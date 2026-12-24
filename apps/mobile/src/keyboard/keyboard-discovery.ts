const FAILURE_TTL_MS = 5 * 60_000

/**
 * Keeps each completed discovery, also when the effect that asked for it was replaced meanwhile.
 * Later callers join a running request, and a failure or empty result waits before a retry.
 */
export class KeyboardDiscovery<T> {
  readonly values = new Map<string, T>()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly retryAfter = new Map<string, number>()

  load(key: string, request: () => Promise<T | undefined>): Promise<void> {
    const running = this.pending.get(key)
    if (running) return running
    if (this.values.has(key) || Date.now() < (this.retryAfter.get(key) ?? 0))
      return Promise.resolve()
    const work = request()
      .catch(() => undefined)
      .then((value) => {
        if (value === undefined) this.retryAfter.set(key, Date.now() + FAILURE_TTL_MS)
        else this.values.set(key, value)
        this.pending.delete(key)
      })
    this.pending.set(key, work)
    return work
  }
}
