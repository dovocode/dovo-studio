import type { MissionProgram } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { summarizeMissionProgramState } from './mission-program-summary'

describe('mission-program-summary', () => {
  it('summarizes Mission Program KPIs, spend ratios, and panic pause state', () => {
    const program: MissionProgram = {
      id: 'mission-1',
      charter: {
        id: 'charter-1',
        name: 'Keep Checkout Green',
        repositoryIds: ['repo-1'],
        domainInvariants: ['No breaking schema changes'],
        allowedEgressDomains: ['registry.npmjs.org'],
        dailySpendCapUsd: 20,
        dailyRetryCap: 10,
        humanGates: ['deploy', 'merge'],
        paused: false,
      },
      kpis: [
        {
          id: 'k1',
          label: 'CI pass rate',
          metricKind: 'ci_pass_rate',
          targetValue: 98,
          currentValue: 99,
          unit: '%',
          direction: 'higher_is_better',
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
        {
          id: 'k2',
          label: 'Open CVEs',
          metricKind: 'open_cves',
          targetValue: 0,
          currentValue: 1,
          unit: '',
          direction: 'lower_is_better',
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
      ],
      squadBotIds: ['bot-1'],
      spendTodayUsd: 5,
      retriesToday: 3,
      status: 'active',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-29T10:00:00.000Z',
    }

    const activeSummary = summarizeMissionProgramState(program)
    expect(activeSummary.isPaused).toBe(false)
    expect(activeSummary.spendPct).toBe(25)
    expect(activeSummary.retryPct).toBe(30)
    expect(activeSummary.kpisOnTarget).toBe(1)
    expect(activeSummary.totalKpis).toBe(2)
    expect(activeSummary.autonomousStepAllowed).toBe(true)

    const pausedSummary = summarizeMissionProgramState({ ...program, status: 'paused' })
    expect(pausedSummary.isPaused).toBe(true)
    expect(pausedSummary.autonomousStepAllowed).toBe(false)
  })
})
