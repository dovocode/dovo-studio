export const codexCounters = [
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'total_tokens',
] as const
export type CodexUsage = Record<(typeof codexCounters)[number], number>
export type CodexTotal = Partial<CodexUsage> & { total_tokens: number }

export type GapReason = 'missing-total' | 'mismatched-total' | 'invalid-counters'
/** An event that did not move the running total. Its request is unknown when it was unreadable. */
type WaitingEvent = { at: string; reason: GapReason; model: string; usage?: CodexUsage }
export type WaitingRequest = WaitingEvent & { usage: CodexUsage }
/** Codex usage that no running total confirms. It never counts toward the totals. */
export type CodexUsageGap = {
  from: string
  to: string
  reason: GapReason
  requests: number
  sessionId: string
  model: string
  usage?: CodexUsage
}
type Mismatch = CodexUsageGap & { total: CodexTotal }

const limit = 64
const add = (left: CodexUsage, right: CodexUsage): CodexUsage => ({
  input_tokens: left.input_tokens + right.input_tokens,
  cached_input_tokens: left.cached_input_tokens + right.cached_input_tokens,
  cache_write_input_tokens: left.cache_write_input_tokens + right.cache_write_input_tokens,
  output_tokens: left.output_tokens + right.output_tokens,
  reasoning_output_tokens: left.reasoning_output_tokens + right.reasoning_output_tokens,
  total_tokens: left.total_tokens + right.total_tokens,
})
const same = (left: CodexTotal, right: CodexTotal) =>
  codexCounters.every((key) => left[key] === right[key])
const readable = (event: WaitingEvent): event is WaitingRequest => !!event.usage

/** Whether the running total moved by exactly this usage. A missing baseline counts as zero. */
function movedBy(total: CodexTotal, previous: CodexTotal | undefined, usage: CodexUsage) {
  return codexCounters.every((key) => {
    const current = total[key]
    const before = previous ? previous[key] : 0
    if (current === undefined) return true
    return before === undefined ? current >= usage[key] : current - before === usage[key]
  })
}
function movement(total: CodexTotal, previous: CodexTotal): CodexUsage | undefined {
  const moved = (key: (typeof codexCounters)[number]) =>
    (total[key] ?? NaN) - (previous[key] ?? NaN)
  const usage: CodexUsage = {
    input_tokens: moved('input_tokens'),
    cached_input_tokens: moved('cached_input_tokens'),
    cache_write_input_tokens: moved('cache_write_input_tokens'),
    output_tokens: moved('output_tokens'),
    reasoning_output_tokens: moved('reasoning_output_tokens'),
    total_tokens: moved('total_tokens'),
  }
  return Object.values(usage).every((value) => value >= 0) ? usage : undefined
}

/**
 * Tracks what one transcript could not confirm. An event without a usable running total waits
 * until a later total explains it. A total that disagrees with its request stays open until a
 * corrected copy of the same total arrives.
 */
export class CodexUsageGaps {
  private baselineAt?: string
  private waiting: WaitingEvent[] = []
  private gaps: (CodexUsageGap | Mismatch)[] = []

  copy() {
    const next = new CodexUsageGaps()
    next.baselineAt = this.baselineAt
    next.waiting = [...this.waiting]
    next.gaps = [...this.gaps]
    return next
  }
  wait(event: WaitingEvent, baselineAt: string | undefined, sessionId: string) {
    if (this.waiting.length >= limit) this.close(sessionId)
    if (!this.waiting.length) this.baselineAt = baselineAt
    this.waiting.push(event)
  }
  /** The waiting requests that this total also contains, or undefined when it does not fit them. */
  explain(total: CodexTotal, previous: CodexTotal | undefined, usage: CodexUsage) {
    if (!this.waiting.length || movedBy(total, previous, usage)) return this.take(0)
    const requests = this.waiting.filter(readable)
    const last = requests.at(-1)
    if (!last || requests.length < this.waiting.length) return undefined
    const waited = requests.map((request) => request.usage).reduce(add)
    if (same(last.usage, usage) && movedBy(total, previous, waited))
      return this.take(requests.length - 1)
    return movedBy(total, previous, add(waited, usage)) ? this.take(requests.length) : undefined
  }
  mismatch(input: {
    at: string
    baselineAt: string | undefined
    sessionId: string
    model: string
    total: CodexTotal
    previous: CodexTotal | undefined
  }) {
    const { at, sessionId, model, total, previous } = input
    this.keep({
      from: (this.waiting.length ? this.baselineAt : input.baselineAt) ?? this.waiting[0]?.at ?? at,
      to: at,
      reason: 'mismatched-total',
      requests: this.waiting.length + 1,
      sessionId,
      model,
      usage: previous && movement(total, previous),
      total,
    })
    this.waiting = []
  }
  /** Accept a corrected copy of a total that once disagreed with its request. */
  corrected(total: CodexTotal, usage: CodexUsage) {
    const gap = this.gaps.find(
      (gap) => 'total' in gap && same(gap.total, total) && !!gap.usage && same(gap.usage, usage),
    )
    this.gaps = this.gaps.filter((item) => item !== gap)
    return !!gap
  }
  /** Another session or an inherited total starts, so nothing can explain the waiting events. */
  close(sessionId: string) {
    const gap = this.current(sessionId)
    if (gap) this.keep(gap)
    this.waiting = []
  }
  advance(since: number) {
    this.gaps = this.gaps.filter((gap) => Date.parse(gap.to) >= since)
    this.waiting = this.waiting.filter((event) => Date.parse(event.at) >= since)
  }
  list(sessionId: string): CodexUsageGap[] {
    const current = this.current(sessionId)
    return [
      ...this.gaps.map(({ from, to, reason, requests, sessionId, model, usage }) => ({
        from,
        to,
        reason,
        requests,
        sessionId,
        model,
        usage,
      })),
      ...(current ? [current] : []),
    ]
  }
  private take(count: number) {
    const taken = this.waiting.filter(readable).slice(0, count)
    this.waiting = []
    return taken
  }
  private current(sessionId: string): CodexUsageGap | undefined {
    const first = this.waiting[0]
    const last = this.waiting.at(-1)
    if (!first || !last) return undefined
    const requests = this.waiting.filter(readable)
    return {
      from: this.baselineAt ?? first.at,
      to: last.at,
      reason: first.reason,
      requests: this.waiting.length,
      sessionId,
      model: last.model,
      usage: requests.length ? requests.map((request) => request.usage).reduce(add) : undefined,
    }
  }
  /** Old gaps of an unusually damaged transcript merge, so their number stays bounded. */
  private keep(gap: CodexUsageGap | Mismatch) {
    this.gaps.push(gap)
    const [first, second] = this.gaps
    if (this.gaps.length <= limit || !first || !second) return
    this.gaps.splice(0, 2, {
      ...second,
      from: first.from,
      requests: first.requests + second.requests,
      usage: first.usage && second.usage ? add(first.usage, second.usage) : undefined,
    })
  }
}
