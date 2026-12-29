import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 400)

export const missionHumanGateSchema = Schema.Literals([
  'deploy',
  'merge',
  'billing',
  'secret_change',
  'external_send',
])
export type MissionHumanGate = Schema.Schema.Type<typeof missionHumanGateSchema>

export const missionCharterSchema = mutableStruct({
  id,
  name: shortText,
  repositoryIds: maxValue(mutableArray(id), 32),
  domainInvariants: maxValue(mutableArray(shortText), 32),
  allowedEgressDomains: maxValue(mutableArray(shortText), 64),
  dailySpendCapUsd: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isGreaterThan(0)),
  ),
  dailyRetryCap: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  humanGates: maxValue(mutableArray(missionHumanGateSchema), 10),
  signedByDeviceId: Schema.optional(id),
  signedAt: Schema.optional(isoDateTime(Schema.String)),
  paused: Schema.Boolean,
})
export type MissionCharter = Schema.Schema.Type<typeof missionCharterSchema>

export const missionKpiSchema = mutableStruct({
  id,
  label: shortText,
  metricKind: Schema.Literals([
    'ci_pass_rate',
    'p95_latency_ms',
    'open_cves',
    'crash_free_pct',
    'pr_cycle_hours',
    'custom',
  ]),
  targetValue: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  currentValue: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  unit: maxValue(Schema.String, 32),
  direction: Schema.Literals(['higher_is_better', 'lower_is_better']),
  updatedAt: isoDateTime(Schema.String),
})
export type MissionKpi = Schema.Schema.Type<typeof missionKpiSchema>

export const missionProgramSchema = mutableStruct({
  id,
  charter: missionCharterSchema,
  kpis: maxValue(mutableArray(missionKpiSchema), 24),
  squadBotIds: maxValue(mutableArray(id), 24),
  spendTodayUsd: Schema.Number.pipe(
    Schema.check(Schema.isFinite()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  retriesToday: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  lastBriefAt: Schema.optional(isoDateTime(Schema.String)),
  status: Schema.Literals(['active', 'paused', 'budget_halted', 'killed']),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type MissionProgram = Schema.Schema.Type<typeof missionProgramSchema>

export type MissionGateDecision = {
  decision: 'allow' | 'require_human_approval' | 'halt_budget' | 'blocked_paused'
  reason: string
}

/** Constitutional gate evaluator mirroring Lean 4 MissionProgramBudget model. */
export function evaluateMissionProgramGate(
  program: MissionProgram,
  request: {
    actionKind: MissionHumanGate | 'autonomous_step'
    estimatedSpendUsd: number
    isRetry?: boolean
  },
): MissionGateDecision {
  if (program.status === 'killed' || program.status === 'paused' || program.charter.paused) {
    return { decision: 'blocked_paused', reason: 'Mission program is paused or halted.' }
  }
  if (
    request.actionKind !== 'autonomous_step' &&
    program.charter.humanGates.includes(request.actionKind)
  ) {
    return {
      decision: 'require_human_approval',
      reason: `Constitutional charter requires explicit paired-device approval for ${request.actionKind}.`,
    }
  }
  const safeSpend = Number.isFinite(request.estimatedSpendUsd)
    ? Math.max(0, request.estimatedSpendUsd)
    : 0
  if (program.spendTodayUsd + safeSpend > program.charter.dailySpendCapUsd) {
    return {
      decision: 'halt_budget',
      reason: `Projected daily spend exceeds charter cap of $${program.charter.dailySpendCapUsd.toFixed(2)}.`,
    }
  }
  if (request.isRetry && program.retriesToday + 1 > program.charter.dailyRetryCap) {
    return {
      decision: 'halt_budget',
      reason: `Daily retry cap (${program.charter.dailyRetryCap}) reached.`,
    }
  }
  return { decision: 'allow', reason: 'Within signed charter bounds and daily budget.' }
}

export const missionProgramToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list',
    'read',
    'create',
    'update_kpi',
    'check_gate',
    'pause',
    'resume',
    'brief',
  ]),
  programId: Schema.optional(id),
  name: Schema.optional(shortText),
  repositoryIds: Schema.optional(maxValue(mutableArray(id), 16)),
  dailySpendCapUsd: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  dailyRetryCap: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  kpiId: Schema.optional(id),
  kpiValue: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  gateAction: Schema.optional(
    Schema.Literals([
      'autonomous_step',
      'deploy',
      'merge',
      'billing',
      'secret_change',
      'external_send',
    ]),
  ),
  estimatedSpendUsd: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
})
export type MissionProgramToolInput = Schema.Schema.Type<typeof missionProgramToolInputSchema>
