import { Schema } from 'effect'
import { mutableStruct } from '../../shared/schema.js'
import { formatUsageCost, formatUsageTokens } from './usage-summary.js'

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
/** Usage that a provider reported and did not confirm. It is never part of the totals. */
export const provisionalUsageSchema = mutableStruct({
  provider: Schema.String,
  from: Schema.String,
  to: Schema.String,
  /** `missing-total`, `mismatched-total` or `invalid-counters`. A newer computer can send others. */
  reason: Schema.String,
  requests: count,
  tokens: Schema.optional(count),
  estimatedCostUsd: Schema.optional(Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))),
  /** The generic warning that this entry explains, for clients that cannot show it. */
  notice: Schema.String,
  /** The transcript directory, so two runtimes on one computer do not repeat it. */
  source: Schema.optional(Schema.String),
})
export type ProvisionalUsage = Schema.Schema.Type<typeof provisionalUsageSchema>

const shown = 3
const moment = (value: string) =>
  new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
function cause({ reason, requests }: ProvisionalUsage) {
  const several = requests !== 1
  if (reason === 'missing-total')
    return `${requests} ${several ? 'requests have' : 'request has'} no running total yet`
  if (reason === 'mismatched-total')
    return `the running total does not match the reported ${several ? 'requests' : 'request'}`
  if (reason === 'invalid-counters')
    return `${requests} ${several ? 'events have' : 'event has'} unreadable counters`
  return 'some counters are not confirmed'
}
function sentence(usage: ProvisionalUsage) {
  const from = moment(usage.from)
  const to = moment(usage.to)
  const name = usage.provider === 'codex' ? 'Codex' : usage.provider
  const cost =
    usage.estimatedCostUsd === undefined
      ? ''
      : ` (estimated ${formatUsageCost(usage.estimatedCostUsd)})`
  return `${name} totals are provisional ${from === to ? `at ${from}` : `from ${from} to ${to}`}: ${cause(usage)}.${
    usage.tokens === undefined
      ? ''
      : ` ${formatUsageTokens(usage.tokens)} tokens${cost} are not in the totals.`
  }`
}

/** Replace the generic warnings with the time range, the reason and the separate estimate. */
export function explainProvisionalUsage<
  T extends {
    notices: string[]
    transcriptNoticeSources?: Record<string, string[]>
    provisional?: ProvisionalUsage[]
  },
>(history: T): T {
  if (!history.provisional?.length) return history
  const newest = [...history.provisional].sort((a, b) => Date.parse(b.to) - Date.parse(a.to))
  const older = newest.length - shown
  const sources = { ...history.transcriptNoticeSources }
  const sentences = newest.slice(0, shown).map((usage) => {
    const text = sentence(usage)
    if (usage.source) sources[text] = [...new Set([...(sources[text] ?? []), usage.source])]
    return text
  })
  const explained = new Set(history.provisional.map((usage) => usage.notice))
  return {
    ...history,
    notices: [
      ...history.notices.filter((notice) => !explained.has(notice)),
      ...new Set(sentences),
      ...(older > 0 ? [`${older} earlier provisional ${older === 1 ? 'range' : 'ranges'}.`] : []),
    ],
    transcriptNoticeSources: sources,
  }
}
