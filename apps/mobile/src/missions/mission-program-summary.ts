import { evaluateMissionProgramGate, type MissionProgram } from '@dovo/protocol'

export type MissionProgramSummary = {
  isPaused: boolean
  spendPct: number
  retryPct: number
  kpisOnTarget: number
  totalKpis: number
  autonomousStepAllowed: boolean
  gateReason: string
}

export function summarizeMissionProgramState(program: MissionProgram): MissionProgramSummary {
  const isPaused =
    program.status === 'paused' || program.status === 'killed' || program.charter.paused
  const spendPct = Math.min(
    100,
    Math.round((program.spendTodayUsd / Math.max(0.01, program.charter.dailySpendCapUsd)) * 100),
  )
  const retryPct = Math.min(
    100,
    Math.round((program.retriesToday / Math.max(1, program.charter.dailyRetryCap)) * 100),
  )
  let kpisOnTarget = 0
  for (const kpi of program.kpis) {
    const met =
      kpi.direction === 'higher_is_better'
        ? kpi.currentValue >= kpi.targetValue
        : kpi.currentValue <= kpi.targetValue
    if (met) kpisOnTarget += 1
  }
  const gate = evaluateMissionProgramGate(program, {
    actionKind: 'autonomous_step',
    estimatedSpendUsd: 0,
  })
  return {
    isPaused,
    spendPct,
    retryPct,
    kpisOnTarget,
    totalKpis: program.kpis.length,
    autonomousStepAllowed: gate.decision === 'allow',
    gateReason: gate.reason,
  }
}
