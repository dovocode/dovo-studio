import { Schema } from 'effect'
import { mutableArray, mutableStruct, type RuntimeSnapshot } from '@dovo/protocol'
import type { InterfaceValues } from './interface-language'

export type ScorecardUiText = (text: string, values?: InterfaceValues) => string

const costCoverageSchema = Schema.Literals(['complete', 'partial', 'missing'])

const routingStatusSchema = Schema.Literals([
  'recommended',
  'runner_up',
  'tied',
  'insufficient_sample',
  'single_model',
  'low_pass_rate',
  'excluded_mixed',
])

const routingReasonSchema = Schema.Literals([
  'higher_verified_pass_rate',
  'lower_known_cost_at_similar_pass_rate',
  'similar_pass_rate_cost_incomplete',
  'similar_pass_rate_and_cost',
  'below_minimum_sample',
  'need_two_comparable_models',
  'all_below_reliability_floor',
  'mixed_models',
])

const comparisonPeerSchema = mutableStruct({
  provider: Schema.String,
  model: Schema.String,
  verifiedRuns: Schema.Number,
  verifiedPassRate: Schema.Number,
  avgCostUsd: Schema.optional(Schema.Number),
  costCoverage: costCoverageSchema,
})

const routingSchema = mutableStruct({
  status: routingStatusSchema,
  reason: routingReasonSchema,
  minVerifiedRuns: Schema.Number,
  comparableModels: Schema.Number,
  comparedAgainst: Schema.optional(comparisonPeerSchema),
})

export const modelScorecardRowSchema = mutableStruct({
  provider: Schema.String,
  model: Schema.String,
  runs: Schema.Number,
  totalCostUsd: Schema.Number,
  avgTokens: Schema.optional(Schema.Number),
  scope: Schema.optional(Schema.Literals(['computer', 'project'])),
  completedRuns: Schema.optional(Schema.Number),
  failedRuns: Schema.optional(Schema.Number),
  cancelledRuns: Schema.optional(Schema.Number),
  verifiedRuns: Schema.optional(Schema.Number),
  verifiedPassedRuns: Schema.optional(Schema.Number),
  verifiedFailedRuns: Schema.optional(Schema.Number),
  unverifiedRuns: Schema.optional(Schema.Number),
  verifiedPassRate: Schema.optional(Schema.Number),
  tokenRuns: Schema.optional(Schema.Number),
  pricedRuns: Schema.optional(Schema.Number),
  unpricedRuns: Schema.optional(Schema.Number),
  avgCostUsd: Schema.optional(Schema.Number),
  costCoverage: Schema.optional(costCoverageSchema),
  mixedModels: Schema.optional(Schema.Boolean),
  routing: Schema.optional(routingSchema),
})

export const modelScorecardResponseSchema = mutableStruct({
  scorecard: mutableArray(modelScorecardRowSchema),
})

export type ScorecardViewRow = Schema.Schema.Type<typeof modelScorecardRowSchema>

/**
 * Capability gate for verification-backed scorecard fields and advisory routing recommendations.
 * Older runtimes omit `modelScorecardEvidenceSupported` and return legacy rows only.
 */
export function supportsModelScorecardEvidence(
  snapshot: RuntimeSnapshot | null | undefined,
): boolean {
  return snapshot?.modelScorecardEvidenceSupported === true
}

export function formatUsdAmount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—'
  if (value === 0) return '$0.00'
  if (value < 0.01) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}

export function formatScorecardTokens(row: ScorecardViewRow, evidenceSupported: boolean): string {
  if (evidenceSupported && row.tokenRuns === 0) return '—'
  return Math.round(row.avgTokens ?? 0).toLocaleString()
}

export function formatScorecardCost(
  row: ScorecardViewRow,
  evidenceSupported: boolean,
  uiText: ScorecardUiText,
): { primary: string; secondary?: string } {
  if (!evidenceSupported) {
    return { primary: `$${row.totalCostUsd.toFixed(2)}` }
  }
  const coverage = row.costCoverage ?? (row.pricedRuns === 0 ? 'missing' : 'complete')
  if (coverage === 'missing' || row.pricedRuns === 0) {
    return { primary: '—', secondary: uiText('No cost data') }
  }
  if (coverage === 'partial') {
    const avg = row.avgCostUsd !== undefined ? formatUsdAmount(row.avgCostUsd) : '—'
    return {
      primary: uiText('{value0}/run ({value1}/{value2} priced)', {
        value0: avg,
        value1: row.pricedRuns ?? 0,
        value2: row.runs,
      }),
    }
  }
  const total = formatUsdAmount(row.totalCostUsd)
  if (row.avgCostUsd !== undefined) {
    return {
      primary: uiText('{value0} ({value1}/run)', {
        value0: total,
        value1: formatUsdAmount(row.avgCostUsd),
      }),
    }
  }
  return { primary: total }
}

export function formatScorecardVerification(
  row: ScorecardViewRow,
  uiText: ScorecardUiText,
): { primary: string; secondary?: string } {
  const verifiedRuns = row.verifiedRuns ?? 0
  const unverifiedRuns = row.unverifiedRuns ?? 0
  if (verifiedRuns <= 0 || row.verifiedPassRate === undefined) {
    return { primary: uiText('No recorded checks') }
  }
  const pct = Math.round(row.verifiedPassRate * 100)
  return {
    primary: uiText('{value0}% ({value1}/{value2})', {
      value0: pct,
      value1: row.verifiedPassedRuns ?? 0,
      value2: verifiedRuns,
    }),
    ...(unverifiedRuns > 0
      ? { secondary: uiText('{value0} unverified', { value0: unverifiedRuns }) }
      : {}),
  }
}

export type ScorecardRecommendationBanner =
  | {
      kind: 'recommended'
      modelLabel: string
      detail: string
      advisoryNote: string
    }
  | {
      kind: 'none'
      detail: string
      advisoryNote: string
    }
  | {
      kind: 'legacy'
      detail: string
    }

export function summarizeScorecardRecommendation(
  rows: readonly ScorecardViewRow[],
  evidenceSupported: boolean,
  uiText: ScorecardUiText,
): ScorecardRecommendationBanner | null {
  if (!evidenceSupported) {
    return {
      kind: 'legacy',
      detail: uiText(
        'Update this computer’s runtime to see verification-backed routing recommendations.',
      ),
    }
  }
  if (!rows.length) return null

  const advisoryNote = uiText('Advisory only. Your selected model does not change automatically.')
  const recommended = rows.find((row) => row.routing?.status === 'recommended')
  if (recommended?.routing) {
    const peer = recommended.routing.comparedAgainst
    const peerLabel = peer ? `${peer.provider} / ${peer.model}` : '—'
    const passPct = Math.round((recommended.verifiedPassRate ?? 0) * 100)
    const detail =
      recommended.routing.reason === 'lower_known_cost_at_similar_pass_rate' && peer
        ? uiText(
            'Similar verified pass rate ({value0}%) · {value1}/run vs {value2}/run for {value3}.',
            {
              value0: passPct,
              value1:
                recommended.avgCostUsd !== undefined
                  ? formatUsdAmount(recommended.avgCostUsd)
                  : '—',
              value2: peer.avgCostUsd !== undefined ? formatUsdAmount(peer.avgCostUsd) : '—',
              value3: peerLabel,
            },
          )
        : uiText(
            'Higher verified pass rate · {value0}% ({value1}/{value2} runs) vs {value3}% ({value4}/{value5}) for {value6}.',
            {
              value0: passPct,
              value1: recommended.verifiedPassedRuns ?? 0,
              value2: recommended.verifiedRuns ?? 0,
              value3: Math.round((peer?.verifiedPassRate ?? 0) * 100),
              value4: Math.round((peer?.verifiedPassRate ?? 0) * (peer?.verifiedRuns ?? 0)),
              value5: peer?.verifiedRuns ?? 0,
              value6: peerLabel,
            },
          )
    return {
      kind: 'recommended',
      modelLabel: `${recommended.provider} / ${recommended.model}`,
      detail,
      advisoryNote,
    }
  }

  const firstRouting = rows.find((row) => row.routing)?.routing
  if (!firstRouting) return null

  if (firstRouting.status === 'tied') {
    return {
      kind: 'none',
      detail:
        firstRouting.reason === 'similar_pass_rate_cost_incomplete'
          ? uiText('Pass rates are similar and some costs are missing.')
          : uiText(
              'No recommendation yet. Comparable models have similar verified pass rates and known cost.',
            ),
      advisoryNote,
    }
  }

  if (firstRouting.status === 'low_pass_rate') {
    return {
      kind: 'none',
      detail: uiText(
        'No recommendation. All comparable models are below the 50% verified pass rate floor.',
      ),
      advisoryNote,
    }
  }

  if (firstRouting.status === 'single_model') {
    return {
      kind: 'none',
      detail: uiText(
        'No recommendation yet. Need at least 2 models with {value0} verified runs in this scope to compare.',
        { value0: firstRouting.minVerifiedRuns },
      ),
      advisoryNote,
    }
  }

  return {
    kind: 'none',
    detail: uiText('Two models each need at least {value0} verified runs for a recommendation.', {
      value0: firstRouting.minVerifiedRuns,
    }),
    advisoryNote,
  }
}
