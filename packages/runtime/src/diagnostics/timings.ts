/** Retain durations only. Sort a copy on demand when diagnostics are opened. */
export class RecentTimings {
  private samples: number[] = []
  record(durationMs: number) {
    if (!Number.isFinite(durationMs)) return
    this.samples.push(Math.max(0, durationMs))
    if (this.samples.length > 300) this.samples.shift()
  }
  report() {
    const sorted = [...this.samples].sort((a, b) => a - b)
    const count = sorted.length
    if (!count) return undefined
    const percentile = (fraction: number) =>
      Math.round(sorted[Math.ceil(fraction * count) - 1]! * 100) / 100
    return { count, p95Ms: percentile(0.95), p99Ms: percentile(0.99), maxMs: percentile(1) }
  }
}
