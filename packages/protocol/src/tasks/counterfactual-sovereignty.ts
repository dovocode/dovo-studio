import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'
import { matchesSimpleGlob } from './capability-leases.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 300)

export const variationalScalarSchema = Schema.Union([Schema.String, Schema.Number, Schema.Boolean])
export type VariationalScalar = Schema.Schema.Type<typeof variationalScalarSchema>

export const variationalAxisSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 80),
  values: maxValue(mutableArray(variationalScalarSchema), 32),
})
export type VariationalAxis = Schema.Schema.Type<typeof variationalAxisSchema>

export const variationalRegionSchema = mutableStruct({
  id,
  outcome: Schema.Literals(['completed', 'stopped', 'invalid']),
  signature: shortText,
  summary: maxValue(Schema.String, 1000),
  combinationCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  sampleAssignment: Schema.Record(Schema.String, variationalScalarSchema),
  unexercisedCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
})
export type VariationalRegion = Schema.Schema.Type<typeof variationalRegionSchema>

export const variationalDryRunReportSchema = mutableStruct({
  id,
  flowId: id,
  totalCombinations: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  regionCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  regions: maxValue(mutableArray(variationalRegionSchema), 64),
  darkBranches: maxValue(mutableArray(shortText), 64),
  createdAt: isoDateTime(Schema.String),
})
export type VariationalDryRunReport = Schema.Schema.Type<typeof variationalDryRunReportSchema>

export const distinguishingWitnessSchema = mutableStruct({
  id,
  taskId: Schema.optional(id),
  leftCandidateId: id,
  rightCandidateId: id,
  inputJson: maxValue(Schema.String, 4000),
  leftOutputJson: maxValue(Schema.String, 4000),
  rightOutputJson: maxValue(Schema.String, 4000),
  chosenCandidateId: Schema.optional(id),
  compiledTestCode: Schema.optional(maxValue(Schema.String, 8000)),
  createdAt: isoDateTime(Schema.String),
})
export type DistinguishingWitness = Schema.Schema.Type<typeof distinguishingWitnessSchema>

/** Owner Replica beliefs can only deny or ask. Auto-approval is unrepresentable by schema and type. */
export const compiledBeliefEffectSchema = Schema.Literals(['deny', 'ask'])
export type CompiledBeliefEffect = Schema.Schema.Type<typeof compiledBeliefEffectSchema>

export const compiledBeliefMatcherKindSchema = Schema.Literals([
  'command_prefix',
  'path_glob',
  'domain',
  'action_kind',
])
export type CompiledBeliefMatcherKind = Schema.Schema.Type<typeof compiledBeliefMatcherKindSchema>

export const compiledBeliefSchema = mutableStruct({
  id,
  scope: Schema.Literals(['global', 'repository']),
  repositoryId: Schema.optional(id),
  label: shortText,
  matcherKind: compiledBeliefMatcherKindSchema,
  pattern: shortText,
  effect: compiledBeliefEffectSchema,
  reason: maxValue(minValue(Schema.String, 1), 600),
  active: Schema.Boolean,
  createdAt: isoDateTime(Schema.String),
})
export type CompiledBelief = Schema.Schema.Type<typeof compiledBeliefSchema>

export const darkCodeEntrySchema = mutableStruct({
  filePath: maxValue(minValue(Schema.String, 1), 500),
  totalBranches: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  coveredBranches: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  uncoveredBranches: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  uncoveredLabels: maxValue(mutableArray(shortText), 32),
})
export type DarkCodeEntry = Schema.Schema.Type<typeof darkCodeEntrySchema>

export const darkCodeReportSchema = mutableStruct({
  id,
  scope: shortText,
  totalBranches: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  coveredBranches: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  uncoveredBranches: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  coveragePct: Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  honestStatus: Schema.Literals(['complete', 'partial', 'uncovered']),
  entries: maxValue(mutableArray(darkCodeEntrySchema), 64),
  createdAt: isoDateTime(Schema.String),
})
export type DarkCodeReport = Schema.Schema.Type<typeof darkCodeReportSchema>

export type CompiledBeliefEvaluation = {
  decision: 'deny' | 'ask' | 'undecided'
  matchedBeliefId?: string
  reason: string
}

function beliefMatches(
  belief: CompiledBelief,
  candidate: {
    repositoryId?: string
    command?: string
    path?: string
    domain?: string
    actionKind?: string
  },
): boolean {
  if (!belief.active) return false
  if (
    belief.scope === 'repository' &&
    belief.repositoryId &&
    belief.repositoryId !== candidate.repositoryId
  ) {
    return false
  }
  const pattern = belief.pattern.trim()
  if (!pattern) return false
  switch (belief.matcherKind) {
    case 'command_prefix': {
      const cmd = (candidate.command ?? '').trim()
      return cmd === pattern || cmd.startsWith(`${pattern} `)
    }
    case 'path_glob':
      return Boolean(candidate.path && matchesSimpleGlob(pattern, candidate.path))
    case 'domain': {
      const host = (candidate.domain ?? '').trim().toLowerCase()
      const pat = pattern.toLowerCase()
      return host === pat || (pat.startsWith('*.') && host.endsWith(pat.slice(1)))
    }
    case 'action_kind':
      return (candidate.actionKind ?? '').trim() === pattern
  }
}

/** Pure Owner Replica belief evaluator mirroring Lean 4 CounterfactualSovereignty. Never returns approve. */
export function evaluateCompiledBeliefs(
  beliefs: readonly CompiledBelief[],
  candidate: {
    repositoryId?: string
    command?: string
    path?: string
    domain?: string
    actionKind?: string
  },
): CompiledBeliefEvaluation {
  let askMatch: CompiledBelief | undefined
  for (const belief of beliefs) {
    if (!beliefMatches(belief, candidate)) continue
    if (belief.effect === 'deny') {
      return { decision: 'deny', matchedBeliefId: belief.id, reason: belief.reason }
    }
    if (!askMatch) askMatch = belief
  }
  if (askMatch) {
    return { decision: 'ask', matchedBeliefId: askMatch.id, reason: askMatch.reason }
  }
  return {
    decision: 'undecided',
    reason: 'No compiled belief matched. Escalate to the human decision path.',
  }
}

/** Summarize uncovered dark code honestly so zero tests or missing coverage never impersonate proof. */
export function summarizeDarkCode(
  entries: ReadonlyArray<{
    filePath: string
    totalBranches: number
    coveredBranches: number
    uncoveredLabels?: readonly string[]
  }>,
): {
  totalBranches: number
  coveredBranches: number
  uncoveredBranches: number
  coveragePct: number
  honestStatus: 'complete' | 'partial' | 'uncovered'
  normalizedEntries: DarkCodeEntry[]
} {
  let totalBranches = 0
  let coveredBranches = 0
  const normalizedEntries: DarkCodeEntry[] = []
  for (const entry of entries) {
    const total = Math.max(0, Math.trunc(entry.totalBranches))
    const covered = Math.max(0, Math.min(total, Math.trunc(entry.coveredBranches)))
    const uncovered = total - covered
    totalBranches += total
    coveredBranches += covered
    normalizedEntries.push({
      filePath: entry.filePath,
      totalBranches: total,
      coveredBranches: covered,
      uncoveredBranches: uncovered,
      uncoveredLabels: [...(entry.uncoveredLabels ?? [])].slice(0, 32),
    })
  }
  const uncoveredBranches = totalBranches - coveredBranches
  const coveragePct = totalBranches === 0 ? 0 : Math.round((coveredBranches / totalBranches) * 100)
  const honestStatus =
    totalBranches === 0 || coveredBranches === 0
      ? 'uncovered'
      : uncoveredBranches === 0
        ? 'complete'
        : 'partial'
  return {
    totalBranches,
    coveredBranches,
    uncoveredBranches,
    coveragePct,
    honestStatus,
    normalizedEntries,
  }
}

/** Collapse equivalent variational dry-run outcomes into minimal exact regions. */
export function collapseVariationalRegions(
  samples: ReadonlyArray<{
    outcome: 'completed' | 'stopped' | 'invalid'
    signature: string
    summary: string
    assignment: Record<string, VariationalScalar>
    weight: number
    unexercisedCount: number
  }>,
): VariationalRegion[] {
  const grouped = new Map<string, VariationalRegion>()
  for (const sample of samples) {
    const weight = Math.max(1, Math.trunc(sample.weight))
    const key = `${sample.outcome}::${sample.signature}`
    const existing = grouped.get(key)
    if (existing) {
      existing.combinationCount += weight
      existing.unexercisedCount = Math.max(existing.unexercisedCount, sample.unexercisedCount)
    } else {
      grouped.set(key, {
        id: `region-${grouped.size + 1}`,
        outcome: sample.outcome,
        signature: sample.signature,
        summary: sample.summary,
        combinationCount: weight,
        sampleAssignment: { ...sample.assignment },
        unexercisedCount: Math.max(0, Math.trunc(sample.unexercisedCount)),
      })
    }
  }
  return [...grouped.values()]
}

export const counterfactualSovereigntyToolInputSchema = strictStruct({
  action: Schema.Literals([
    'variational_dry_run',
    'distinguish_race',
    'compile_choice',
    'list_beliefs',
    'add_belief',
    'toggle_belief',
    'remove_belief',
    'evaluate_beliefs',
    'dark_code_report',
  ]),
  taskId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  flowId: Schema.optional(id),
  witnessId: Schema.optional(id),
  beliefId: Schema.optional(id),
  chosenCandidateId: Schema.optional(id),
  label: Schema.optional(shortText),
  scope: Schema.optional(Schema.Literals(['global', 'repository'])),
  matcherKind: Schema.optional(compiledBeliefMatcherKindSchema),
  pattern: Schema.optional(shortText),
  effect: Schema.optional(compiledBeliefEffectSchema),
  reason: Schema.optional(maxValue(minValue(Schema.String, 1), 600)),
  active: Schema.optional(Schema.Boolean),
  targetValue: Schema.optional(shortText),
  leftCandidateId: Schema.optional(id),
  rightCandidateId: Schema.optional(id),
  leftCode: Schema.optional(maxValue(minValue(Schema.String, 1), 4000)),
  rightCode: Schema.optional(maxValue(minValue(Schema.String, 1), 4000)),
})
export type CounterfactualSovereigntyToolInput = Schema.Schema.Type<
  typeof counterfactualSovereigntyToolInputSchema
>
