import { Schema } from 'effect'
import type { BotAutonomyLevel } from '@dovo/protocol'

const level = Schema.Literals(['shadow', 'suggest', 'draft', 'auto-act'])

/** The part of `/api/bot-intel/overview` that Bot Home shows. */
export const intelligenceOverviewSchema = Schema.Struct({
  signalGate: Schema.Struct({ quietSkips: Schema.Number }),
  autonomy: Schema.Struct({
    policies: Schema.Array(Schema.Struct({ actionKind: Schema.String, level })),
    promotionCandidates: Schema.Array(
      Schema.Struct({
        actionKind: Schema.String,
        reason: Schema.String,
        recommendedLevel: level,
      }),
    ),
  }),
})
export type IntelligenceOverview = typeof intelligenceOverviewSchema.Type

export const autonomyLabels = {
  shadow: 'L0 Shadow',
  suggest: 'L1 Suggest',
  draft: 'L2 Draft / Stage',
  'auto-act': 'L3 Auto-Act',
} satisfies Record<BotAutonomyLevel, string>

const ladder: BotAutonomyLevel[] = ['shadow', 'suggest', 'draft', 'auto-act']

/** The estimate the runtime also uses for a skipped wake-up. */
const TOKENS_PER_SKIPPED_TURN = 4500

/** The highest level of any action is what the Bot may do without asking. */
export function intelligenceSummary({ signalGate, autonomy }: IntelligenceOverview) {
  const highest = Math.max(-1, ...autonomy.policies.map((policy) => ladder.indexOf(policy.level)))
  return {
    level: ladder[highest] ?? 'suggest',
    quietSkips: signalGate.quietSkips,
    savedTokens: signalGate.quietSkips * TOKENS_PER_SKIPPED_TURN,
    promotions: autonomy.promotionCandidates,
  }
}
