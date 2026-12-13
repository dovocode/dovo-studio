import { describe, expect, it } from 'vite-plus/test'
import { decode, type RuntimeSnapshot } from '@dovo/protocol'
import {
  formatScorecardCost,
  formatScorecardTokens,
  formatScorecardVerification,
  modelScorecardResponseSchema,
  summarizeScorecardRecommendation,
  supportsModelScorecardEvidence,
  type ScorecardUiText,
  type ScorecardViewRow,
} from './model-scorecard-view'

const uiText: ScorecardUiText = (text, values) =>
  values
    ? text.replace(/\{(\w+)\}/g, (match, key: string) =>
        Object.hasOwn(values, key) ? String(values[key] ?? '') : match,
      )
    : text

describe('model-scorecard-view', () => {
  it('gates evidence features on snapshot.modelScorecardEvidenceSupported and preserves legacy fallback', () => {
    expect(supportsModelScorecardEvidence(null)).toBe(false)
    expect(supportsModelScorecardEvidence({} as RuntimeSnapshot)).toBe(false)
    expect(
      supportsModelScorecardEvidence({
        modelScorecardEvidenceSupported: true,
      } as unknown as RuntimeSnapshot),
    ).toBe(true)

    const legacyPayload = decode(modelScorecardResponseSchema, {
      scorecard: [
        { provider: 'codex', model: 'gpt-6-sol', runs: 4, totalCostUsd: 0.42, avgTokens: 1200 },
      ],
    })
    expect(legacyPayload.scorecard).toHaveLength(1)

    const banner = summarizeScorecardRecommendation(legacyPayload.scorecard, false, uiText)
    expect(banner).toEqual({
      kind: 'legacy',
      detail: 'Update this computer’s runtime to see verification-backed routing recommendations.',
    })
    expect(formatScorecardCost(legacyPayload.scorecard[0]!, false, uiText)).toEqual({
      primary: '$0.42',
    })
  })

  it('never formats missing cost as $0.00 and distinguishes partial vs explicit free cost', () => {
    const missingCostRow: ScorecardViewRow = {
      provider: 'acp',
      model: 'custom-unpriced',
      runs: 4,
      totalCostUsd: 0,
      avgTokens: 0,
      tokenRuns: 0,
      pricedRuns: 0,
      unpricedRuns: 4,
      costCoverage: 'missing',
    }
    expect(formatScorecardCost(missingCostRow, true, uiText)).toEqual({
      primary: '—',
      secondary: 'No cost data',
    })
    expect(formatScorecardTokens(missingCostRow, true)).toBe('—')

    const partialCostRow: ScorecardViewRow = {
      provider: 'codex',
      model: 'gpt-6-luna',
      runs: 4,
      totalCostUsd: 0.02,
      avgTokens: 900,
      tokenRuns: 4,
      pricedRuns: 2,
      unpricedRuns: 2,
      avgCostUsd: 0.01,
      costCoverage: 'partial',
    }
    expect(formatScorecardCost(partialCostRow, true, uiText)).toEqual({
      primary: '$0.01/run (2/4 priced)',
    })

    const explicitFreeRow: ScorecardViewRow = {
      provider: 'local',
      model: 'local-coder',
      runs: 4,
      totalCostUsd: 0,
      avgTokens: 900,
      tokenRuns: 4,
      pricedRuns: 4,
      unpricedRuns: 0,
      avgCostUsd: 0,
      costCoverage: 'complete',
    }
    expect(formatScorecardCost(explicitFreeRow, true, uiText)).toEqual({
      primary: '$0.00 ($0.00/run)',
    })
  })

  it('summarizes verified recommendations, incomplete-cost ties, and unverified counts honestly', () => {
    const unverifiedRow: ScorecardViewRow = {
      provider: 'codex',
      model: 'gpt-6-sol',
      runs: 5,
      completedRuns: 5,
      verifiedRuns: 0,
      unverifiedRuns: 5,
      totalCostUsd: 0.1,
      avgTokens: 1000,
    }
    expect(formatScorecardVerification(unverifiedRow, uiText)).toEqual({
      primary: 'No recorded checks',
    })

    const mixedVerificationRow: ScorecardViewRow = {
      provider: 'claude',
      model: 'claude-sonnet-4-6',
      runs: 6,
      verifiedRuns: 4,
      verifiedPassedRuns: 3,
      verifiedFailedRuns: 1,
      unverifiedRuns: 2,
      verifiedPassRate: 0.75,
      totalCostUsd: 0.24,
      avgCostUsd: 0.04,
      pricedRuns: 6,
      costCoverage: 'complete',
      routing: {
        status: 'recommended',
        reason: 'higher_verified_pass_rate',
        minVerifiedRuns: 3,
        comparableModels: 2,
        comparedAgainst: {
          provider: 'codex',
          model: 'gpt-6-sol',
          verifiedRuns: 4,
          verifiedPassRate: 0.25,
          avgCostUsd: 0.02,
          costCoverage: 'complete',
        },
      },
    }
    expect(formatScorecardVerification(mixedVerificationRow, uiText)).toEqual({
      primary: '75% (3/4)',
      secondary: '2 unverified',
    })

    const recBanner = summarizeScorecardRecommendation([mixedVerificationRow], true, uiText)
    expect(recBanner).toMatchObject({
      kind: 'recommended',
      modelLabel: 'claude / claude-sonnet-4-6',
      advisoryNote: 'Advisory only. Your selected model does not change automatically.',
    })
    expect(recBanner?.detail).toContain('75% (3/4 runs)')
    expect(recBanner?.detail).toContain('25% (1/4)')

    const tiedIncompleteCostBanner = summarizeScorecardRecommendation(
      [
        {
          provider: 'acp',
          model: 'custom-unpriced',
          runs: 3,
          totalCostUsd: 0,
          verifiedRuns: 3,
          verifiedPassedRuns: 3,
          verifiedPassRate: 1,
          costCoverage: 'missing',
          routing: {
            status: 'tied',
            reason: 'similar_pass_rate_cost_incomplete',
            minVerifiedRuns: 3,
            comparableModels: 2,
          },
        },
      ],
      true,
      uiText,
    )
    expect(tiedIncompleteCostBanner).toMatchObject({
      kind: 'none',
    })
    expect(tiedIncompleteCostBanner?.detail).toContain('some costs are missing')
  })
})
