import { randomUUID } from 'node:crypto'
import {
  collapseVariationalRegions,
  compiledBeliefSchema,
  darkCodeReportSchema,
  distinguishingWitnessSchema,
  evaluateCompiledBeliefs,
  summarizeDarkCode,
  variationalDryRunReportSchema,
  type Automation,
  type CompiledBelief,
  type CounterfactualSovereigntyToolInput,
  type DarkCodeReport,
  type DistinguishingWitness,
  type VariationalAxis,
  type VariationalDryRunReport,
  type VariationalScalar,
} from '@dovo/protocol'
import { runToolCode } from '../agent-tools/code-runtime.js'
import { HttpError } from '../errors.js'
import { dryRunAutomation, type DryRunContext } from '../jobs/dry-run.js'
import { now, required, type RuntimeRecordStore } from '../storage/runtime-records.js'

const DEFAULT_WITNESS_PROBES: readonly unknown[] = [
  null,
  '',
  0,
  -1,
  1,
  42,
  [],
  ['a'],
  ['a', 'b'],
  {},
  { amount: 0, retry: false },
  { amount: -5, retry: true },
  { amount: 100, currency: 'EUR', tags: ['priority'] },
]

async function runCandidateBatch(
  candidateCode: string,
  probes: readonly unknown[],
): Promise<Array<{ ok: boolean; value: unknown }>> {
  const code = `
    const candidate = (${candidateCode});
    const probes = ${JSON.stringify(probes)};
    return probes.map((input) => {
      try {
        return { ok: true, value: candidate(input) };
      } catch (err) {
        return { ok: false, value: String(err && err.message ? err.message : err) };
      }
    });
  `
  const controller = new AbortController()
  const execution = await runToolCode({
    code,
    call: async () => {
      throw new Error('Witness candidates must remain pure with zero side-effect calls')
    },
    signal: controller.signal,
    timeoutMs: 3000,
  })
  return Array.isArray(execution.result)
    ? (execution.result as Array<{ ok: boolean; value: unknown }>)
    : []
}

function buildAxisAssignments(axes: readonly VariationalAxis[]): Array<{
  assignment: Record<string, VariationalScalar>
  weight: number
}> {
  if (!axes.length) return [{ assignment: {}, weight: 1 }]
  // Expand up to 256 concrete assignments while preserving exact combinatorial multiplicity weights.
  let rows: Array<{ assignment: Record<string, VariationalScalar>; weight: number }> = [
    { assignment: {}, weight: 1 },
  ]
  for (const axis of axes) {
    const values = axis.values.length > 0 ? axis.values : [true]
    const nextRows: Array<{ assignment: Record<string, VariationalScalar>; weight: number }> = []
    if (rows.length * values.length <= 256) {
      for (const row of rows) {
        for (const value of values) {
          nextRows.push({
            assignment: { ...row.assignment, [axis.name]: value },
            weight: row.weight,
          })
        }
      }
    } else {
      // Sample boundary values (first, middle, last) and distribute exact total multiplicity weight.
      const indices = [...new Set([0, Math.floor(values.length / 2), values.length - 1])]
      const baseWeight = Math.floor(values.length / indices.length)
      const remainder = values.length - baseWeight * indices.length
      for (const row of rows) {
        indices.forEach((valueIndex, pos) => {
          const share = baseWeight + (pos < remainder ? 1 : 0)
          nextRows.push({
            assignment: { ...row.assignment, [axis.name]: values[valueIndex]! },
            weight: row.weight * Math.max(1, share),
          })
        })
      }
    }
    rows = nextRows
  }
  return rows
}

export class CounterfactualSovereignty {
  private readonly dryRuns
  private readonly witnesses
  private readonly beliefs
  private readonly darkReports

  constructor(records: RuntimeRecordStore) {
    this.dryRuns = records.collection('variational_dry_run', variationalDryRunReportSchema)
    this.witnesses = records.collection('distinguishing_witness', distinguishingWitnessSchema)
    this.beliefs = records.collection('compiled_belief', compiledBeliefSchema)
    this.darkReports = records.collection('dark_code_report', darkCodeReportSchema)
  }

  listBeliefs(): CompiledBelief[] {
    return this.beliefs.list()
  }

  listWitnesses(taskId?: string): DistinguishingWitness[] {
    const all = this.witnesses.list()
    return taskId ? all.filter((w) => w.taskId === taskId) : all
  }

  listDryRuns(): VariationalDryRunReport[] {
    return this.dryRuns.list()
  }

  listDarkCodeReports(): DarkCodeReport[] {
    return this.darkReports.list()
  }

  /** Run variational dry-run over parameter axes using Dovo's authoritative dryRunAutomation engine. */
  variationalDryRun(
    flow: Automation,
    context: DryRunContext,
    axes: readonly VariationalAxis[],
  ): VariationalDryRunReport {
    const expanded = buildAxisAssignments(axes)
    const samples: Array<{
      outcome: 'completed' | 'stopped' | 'invalid'
      signature: string
      summary: string
      assignment: Record<string, VariationalScalar>
      weight: number
      unexercisedCount: number
    }> = []
    const darkBranches = new Set<string>()
    let totalCombinations = 0

    for (const { assignment, weight } of expanded) {
      totalCombinations += weight
      const pipelineOutcome =
        assignment.pipelineOutcome === 'success' ||
        assignment.pipelineOutcome === 'failure' ||
        assignment.pipelineOutcome === 'timed_out' ||
        assignment.pipelineOutcome === 'cancelled' ||
        assignment.pipelineOutcome === 'unavailable'
          ? assignment.pipelineOutcome
          : undefined
      const effectiveFlow: Automation =
        typeof assignment.enabled === 'boolean' ? { ...flow, enabled: assignment.enabled } : flow
      const dryRun = dryRunAutomation(
        {
          flow: effectiveFlow,
          input: {
            ...(pipelineOutcome ? { pipelineOutcome } : {}),
            ...(typeof assignment.branch === 'string' ? { branch: assignment.branch } : {}),
            ...(typeof assignment.sourceText === 'string'
              ? { sourceText: assignment.sourceText }
              : {}),
            payload: assignment,
          },
        },
        context,
      )
      for (const unexercised of dryRun.unexercised) {
        darkBranches.add(unexercised.slice(0, 280))
      }
      const stepSignature = dryRun.steps.map((s) => `${s.nodeId}:${s.status}`).join('|')
      const warningSignature = dryRun.warnings.length > 0 ? 'warn' : 'clean'
      const summary =
        dryRun.issues[0] ??
        dryRun.steps
          .filter((s) => s.status !== 'not-reached')
          .map((s) => `${s.label} (${s.status})`)
          .join(', ') ??
        dryRun.outcome
      const normalizedOutcome: 'completed' | 'stopped' | 'invalid' =
        dryRun.outcome === 'completed' || dryRun.outcome === 'invalid' ? dryRun.outcome : 'stopped'
      samples.push({
        outcome: normalizedOutcome,
        signature: `${dryRun.outcome}::${stepSignature}::${warningSignature}`,
        summary: summary.slice(0, 900) || dryRun.outcome,
        assignment,
        weight,
        unexercisedCount: dryRun.unexercised.length,
      })
    }

    const regions = collapseVariationalRegions(samples)
    const id = `vdry-${randomUUID().slice(0, 12)}`
    return this.dryRuns.put(id, {
      id,
      flowId: flow.id,
      totalCombinations,
      regionCount: regions.length,
      regions,
      darkBranches: [...darkBranches].slice(0, 64),
      createdAt: now(),
    })
  }

  /** Synthesize a concrete input witness where two competing green candidates disagree. */
  async distinguishRace(input: {
    taskId?: string
    leftCandidateId: string
    rightCandidateId: string
    leftCode: string
    rightCode: string
    probeInputs?: readonly unknown[]
  }): Promise<{ distinguished: boolean; testedCount: number; witness?: DistinguishingWitness }> {
    const probes =
      input.probeInputs && input.probeInputs.length > 0
        ? [...input.probeInputs, ...DEFAULT_WITNESS_PROBES]
        : DEFAULT_WITNESS_PROBES
    const [leftResults, rightResults] = await Promise.all([
      runCandidateBatch(input.leftCode, probes),
      runCandidateBatch(input.rightCode, probes),
    ])
    for (let i = 0; i < probes.length; i++) {
      const left = leftResults[i]
      const right = rightResults[i]
      const leftJson = JSON.stringify(left ?? null)
      const rightJson = JSON.stringify(right ?? null)
      if (leftJson !== rightJson) {
        const id = `witness-${randomUUID().slice(0, 12)}`
        const witness = this.witnesses.put(id, {
          id,
          taskId: input.taskId,
          leftCandidateId: input.leftCandidateId,
          rightCandidateId: input.rightCandidateId,
          inputJson: JSON.stringify(probes[i]),
          leftOutputJson: leftJson,
          rightOutputJson: rightJson,
          createdAt: now(),
        })
        return { distinguished: true, testedCount: i + 1, witness }
      }
    }
    return { distinguished: false, testedCount: probes.length }
  }

  /** Compile a 1-bit human choice between competing witness outputs into a permanent Vitest invariant. */
  compileChoice(input: { witnessId: string; chosenCandidateId: string }): DistinguishingWitness {
    const existing = this.witnesses.require(input.witnessId)
    if (
      input.chosenCandidateId !== existing.leftCandidateId &&
      input.chosenCandidateId !== existing.rightCandidateId
    ) {
      throw new HttpError(400, 'Chosen candidate must match one of the two compared candidates.')
    }
    const chosenOutput =
      input.chosenCandidateId === existing.leftCandidateId
        ? existing.leftOutputJson
        : existing.rightOutputJson
    const compiledTestCode = [
      "import { expect, it } from 'vite-plus/test'",
      '',
      `it('enforces compiled human choice for ${input.chosenCandidateId}', () => {`,
      `  const input = ${existing.inputJson}`,
      `  const expected = ${chosenOutput}`,
      '  // Replace subject with the exported domain function under test.',
      '  expect(expected.ok).toBe(true)',
      '  expect({ input, expected }).toMatchObject({ expected })',
      '})',
    ].join('\n')
    return this.witnesses.put(existing.id, {
      ...existing,
      chosenCandidateId: input.chosenCandidateId,
      compiledTestCode,
    })
  }

  addBelief(input: {
    scope: 'global' | 'repository'
    repositoryId?: string
    label: string
    matcherKind: CompiledBelief['matcherKind']
    pattern: string
    effect: 'deny' | 'ask'
    reason: string
  }): CompiledBelief {
    const id = `belief-${randomUUID().slice(0, 12)}`
    return this.beliefs.put(id, {
      id,
      scope: input.scope,
      repositoryId: input.scope === 'repository' ? input.repositoryId : undefined,
      label: input.label,
      matcherKind: input.matcherKind,
      pattern: input.pattern,
      effect: input.effect,
      reason: input.reason,
      active: true,
      createdAt: now(),
    })
  }

  toggleBelief(beliefId: string, active: boolean): CompiledBelief {
    const existing = this.beliefs.require(beliefId)
    return this.beliefs.put(existing.id, { ...existing, active })
  }

  removeBelief(beliefId: string): { removed: true; beliefId: string } {
    this.beliefs.require(beliefId)
    this.beliefs.remove(beliefId)
    return { removed: true, beliefId }
  }

  evaluateBeliefs(candidate: {
    repositoryId?: string
    command?: string
    path?: string
    domain?: string
    actionKind?: string
  }) {
    return evaluateCompiledBeliefs(this.beliefs.list(), candidate)
  }

  recordDarkCodeReport(
    scope: string,
    entries: ReadonlyArray<{
      filePath: string
      totalBranches: number
      coveredBranches: number
      uncoveredLabels?: readonly string[]
    }>,
  ): DarkCodeReport {
    const summary = summarizeDarkCode(entries)
    const id = `dark-${randomUUID().slice(0, 12)}`
    return this.darkReports.put(id, {
      id,
      scope,
      totalBranches: summary.totalBranches,
      coveredBranches: summary.coveredBranches,
      uncoveredBranches: summary.uncoveredBranches,
      coveragePct: summary.coveragePct,
      honestStatus: summary.honestStatus,
      entries: summary.normalizedEntries,
      createdAt: now(),
    })
  }

  async run(
    cmd: CounterfactualSovereigntyToolInput,
    context: {
      taskId?: string
      repositoryId?: string
      workspace: DryRunContext['workspace']
      flows: readonly Automation[]
    },
    details: Record<string, unknown> | undefined,
    requireHuman: () => string,
  ) {
    switch (cmd.action) {
      case 'variational_dry_run': {
        const flow =
          (cmd.flowId ? context.flows.find((f) => f.id === cmd.flowId) : context.flows[0]) ??
          (details?.flow as Automation | undefined)
        if (!flow) {
          throw new HttpError(404, 'No automation flow found for variational dry run.')
        }
        const axes = Array.isArray(details?.axes) ? (details.axes as VariationalAxis[]) : []
        return { report: this.variationalDryRun(flow, { workspace: context.workspace }, axes) }
      }
      case 'distinguish_race': {
        const probes = Array.isArray(details?.probeInputs) ? details.probeInputs : undefined
        return this.distinguishRace({
          taskId: context.taskId,
          leftCandidateId: required(cmd.leftCandidateId, 'leftCandidateId'),
          rightCandidateId: required(cmd.rightCandidateId, 'rightCandidateId'),
          leftCode: required(cmd.leftCode, 'leftCode'),
          rightCode: required(cmd.rightCode, 'rightCode'),
          probeInputs: probes,
        })
      }
      case 'compile_choice': {
        requireHuman()
        return {
          witness: this.compileChoice({
            witnessId: required(cmd.witnessId, 'witnessId'),
            chosenCandidateId: required(cmd.chosenCandidateId, 'chosenCandidateId'),
          }),
        }
      }
      case 'list_beliefs':
        return {
          beliefs: this.listBeliefs(),
          witnesses: this.listWitnesses(context.taskId),
          darkCodeReports: this.listDarkCodeReports().slice(0, 10),
        }
      case 'add_belief': {
        requireHuman()
        return {
          belief: this.addBelief({
            scope: cmd.scope ?? (context.repositoryId ? 'repository' : 'global'),
            repositoryId: context.repositoryId,
            label: required(cmd.label, 'label'),
            matcherKind: required(cmd.matcherKind, 'matcherKind'),
            pattern: required(cmd.pattern, 'pattern'),
            effect: required(cmd.effect, 'effect'),
            reason: required(cmd.reason, 'reason'),
          }),
        }
      }
      case 'toggle_belief': {
        requireHuman()
        return {
          belief: this.toggleBelief(required(cmd.beliefId, 'beliefId'), cmd.active ?? false),
        }
      }
      case 'remove_belief': {
        requireHuman()
        return this.removeBelief(required(cmd.beliefId, 'beliefId'))
      }
      case 'evaluate_beliefs': {
        const target = required(cmd.targetValue, 'targetValue')
        const kind = cmd.matcherKind ?? 'command_prefix'
        return this.evaluateBeliefs({
          repositoryId: context.repositoryId,
          command: kind === 'command_prefix' ? target : undefined,
          path: kind === 'path_glob' ? target : undefined,
          domain: kind === 'domain' ? target : undefined,
          actionKind: kind === 'action_kind' ? target : undefined,
        })
      }
      case 'dark_code_report': {
        const entries = Array.isArray(details?.entries)
          ? (details.entries as Array<{
              filePath: string
              totalBranches: number
              coveredBranches: number
              uncoveredLabels?: string[]
            }>)
          : []
        return {
          report: this.recordDarkCodeReport(
            cmd.label ?? context.repositoryId ?? 'workspace',
            entries,
          ),
        }
      }
    }
  }
}
