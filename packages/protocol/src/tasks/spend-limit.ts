import { Schema } from 'effect'
import { isoDateTime, maxValue, mutableStruct } from '../shared/schema.js'

/** Computer-wide limit, in USD, on estimated cost of work that runs without a new owner message.
 * The runtime measures it per thread family: a top-level thread or Bot with the child agents and
 * Bot workers it started. Off when null. */
export const unattendedSpendLimitSchema = maxValue(
  Schema.Number.pipe(Schema.check(Schema.isFinite()), Schema.check(Schema.isGreaterThan(0))),
  10000,
)

const amount = Schema.Number.pipe(
  Schema.check(Schema.isFinite()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)

/** Runtime-owned. Present while new unattended work of this thread waits for Continue or a new
 * owner message. A running turn is never interrupted. */
export const spendPauseSchema = mutableStruct({
  /** Estimated cost of priced turns in the family since the last owner message or Continue. */
  spentUsd: amount,
  /** Finished turns without a price. Their cost is unknown, so any of them holds work. */
  unpricedTurns: amount.pipe(Schema.check(Schema.isInt())),
  limitUsd: unattendedSpendLimitSchema,
  at: isoDateTime(Schema.String),
})
export type SpendPause = Schema.Schema.Type<typeof spendPauseSchema>

/** Amounts in the limit setting and the spend pause. */
export const formatSpendUsd = (value: number) => `$${value.toFixed(2)}`

/** Per-project (`repository:<id>`) or per-Bot (`bot:<id>`) spend limit overrides.
 * A number overrides the computer-wide limit; `null` explicitly disables the limit for that scope. */
export const unattendedSpendLimitOverridesSchema = Schema.Record(
  Schema.String,
  Schema.NullOr(unattendedSpendLimitSchema),
)
export type UnattendedSpendLimitOverrides = Schema.Schema.Type<
  typeof unattendedSpendLimitOverridesSchema
>

/** Resolves the effective unattended spend limit for a thread family, checking Bot override first,
 * then project override, and finally the computer-wide default. */
export function resolveScopedSpendLimit(input: {
  globalLimitUsd: number | null
  overrides?: Readonly<Record<string, number | null>>
  botId?: string
  repositoryId?: string
}): number | null {
  const overrides = input.overrides
  if (overrides) {
    if (input.botId) {
      const botKey = `bot:${input.botId}`
      if (botKey in overrides) return overrides[botKey] ?? null
      if (input.botId in overrides) return overrides[input.botId] ?? null
    }
    if (input.repositoryId) {
      const repoKey = `repository:${input.repositoryId}`
      if (repoKey in overrides) return overrides[repoKey] ?? null
      if (input.repositoryId in overrides) return overrides[input.repositoryId] ?? null
    }
  }
  return input.globalLimitUsd
}

/** Settings input: the limit in USD, or undefined when the text is not a valid amount. A blank
 * field is not valid. Turning the limit off is a separate, explicit action. */
export function unattendedSpendLimitInput(text: string): number | undefined {
  const trimmed = text.trim().replace(/^\$/, '')
  if (!trimmed) return undefined
  const value = Number(trimmed)
  return Schema.is(unattendedSpendLimitSchema)(value) ? value : undefined
}
