import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  rankQuantumCandidates,
  type QuantumCandidate,
  type RevisionCheckRecord,
  type RuntimeOverview,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { processEnvironment } from '../process.js'
import { buildModelScorecard, evaluateShadowCiEligibility } from './empirical-oracle.js'

const runExec = promisify(execFile)

// ---------------------------------------------------------------------------
// #4 Living Formal Proof Guardrails
// ---------------------------------------------------------------------------

export type FormalGuardrailRule = {
  id: string
  pathPattern: RegExp
  verifier: 'lean4' | 'tla2' | 'bend2'
  command: string
}

const GUARDRAIL_RULES: readonly FormalGuardrailRule[] = [
  {
    id: 'lean-moonshots',
    pathPattern: /(?:moonshots|proof-receipt|bot-wakeups|verification\/.*\.lean)/i,
    verifier: 'lean4',
    command: 'lean -DwarningAsError=true verification/MoonshotInvariants.lean',
  },
  {
    id: 'tla-safety',
    pathPattern: /(?:auth\/|storage\/|sync\/|handoff|verification\/tla\/)/i,
    verifier: 'tla2',
    command: 'bash verification/tla/check.sh /tmp/tla2tools.jar',
  },
  {
    id: 'bend-kernel',
    pathPattern: /(?:moonshots|device-reservations|observation-guard|verification\/bend\/)/i,
    verifier: 'bend2',
    command: 'bash verification/bend/check.sh',
  },
]

export function evaluateFormalGuardrails(
  editedPaths: readonly string[],
  targetRevision: string,
  recordedChecks: readonly RevisionCheckRecord[],
): {
  required: Array<{
    id: string
    verifier: 'lean4' | 'tla2' | 'bend2'
    command: string
    satisfied: boolean
  }>
  blocked: boolean
} {
  const required = GUARDRAIL_RULES.filter((rule) =>
    editedPaths.some((filePath) => rule.pathPattern.test(filePath)),
  ).map((rule) => {
    const satisfied = recordedChecks.some(
      (check) =>
        check.revision === targetRevision &&
        check.status === 'passed' &&
        (check.command.includes(rule.verifier) || check.command === rule.command),
    )
    return {
      id: rule.id,
      verifier: rule.verifier,
      command: rule.command,
      satisfied,
    }
  })
  return {
    required,
    blocked: required.some((item) => !item.satisfied),
  }
}

// ---------------------------------------------------------------------------
// #11 Quantum Worktrees Benchmark Runner
// ---------------------------------------------------------------------------

export async function runQuantumBenchmarks(
  candidates: readonly { id: string; label: string; cwd: string; benchmarkCommand: string }[],
  timeoutMs = 30_000,
  repetitions: 1 | 20 = 1,
): Promise<QuantumCandidate[]> {
  const measured = await Promise.all(
    candidates.map(async (candidate): Promise<QuantumCandidate> => {
      const samples: number[] = []
      const start = performance.now()
      for (let i = 0; i < repetitions; i++) {
        const before = performance.now()
        const remaining = Math.floor(timeoutMs - (before - start))
        if (remaining < 1) break
        try {
          await runExec('bash', ['-lc', candidate.benchmarkCommand], {
            cwd: candidate.cwd,
            timeout: remaining,
            maxBuffer: 256 * 1024,
            env: processEnvironment(),
          })
        } catch {
          break
        }
        samples.push(performance.now() - before)
      }
      return {
        id: candidate.id,
        label: candidate.label,
        passed: samples.length === repetitions,
        samples: samples.length,
        elapsedMs: Math.round(performance.now() - start),
        ...(samples.length === 20 ? { p95Ms: samples.sort((a, b) => a - b)[18] } : {}),
      }
    }),
  )
  return rankQuantumCandidates(measured)
}

// ---------------------------------------------------------------------------
// #12 Speculative Shadow Reality Launcher
// ---------------------------------------------------------------------------

export function prepareShadowCiFix(s: Services, taskId: string) {
  const eligibility = evaluateShadowCiEligibility(s, taskId)
  if (!eligibility.eligible) return { staged: false, ...eligibility }
  const source = s.store.get().tasks.find((t) => t.id === taskId)
  if (!source)
    return { staged: false, eligible: false, reason: 'Thread not found', failedChecks: [] }
  const prompt = eligibility.failedChecks.length
    ? `Shadow CI fix: diagnose and fix failing checks (${eligibility.failedChecks.join(', ')}) on branch ${source.checkoutBranch ?? 'current'} and verify tests pass.`
    : 'Shadow CI fix: diagnose and fix the failing pull request checks and verify tests pass.'
  return {
    staged: true,
    eligible: true,
    reason: eligibility.reason,
    failedChecks: eligibility.failedChecks,
    sourceTaskId: taskId,
    repositoryId: source.repositoryId,
    execution: 'worktree' as const,
    prompt,
  }
}

// ---------------------------------------------------------------------------
// #18 Personal Compute & Model Routing Grid
// ---------------------------------------------------------------------------

export function selectOptimalComputeRoute(
  s: Services,
  overviews: readonly RuntimeOverview[],
  options: { repositoryId?: string; requiresMac?: boolean } = {},
): {
  runtimeId: string
  runtimeName: string
  recommendedProvider?: string
  recommendedModel?: string
  reason: string
} {
  const scorecard = buildModelScorecard(s, options.repositoryId)
  const topModel = scorecard[0]
  const online = overviews.filter((o) => o.connected)
  const preferred = options.requiresMac
    ? (online.find((o) =>
        /mac|darwin/i.test(`${o.profile.name} ${o.snapshot?.runtimeHost ?? ''}`),
      ) ?? online[0])
    : online.sort(
        (a, b) =>
          (a.snapshot?.workspace?.tasks.filter((t) => t.status === 'running').length ?? 0) -
          (b.snapshot?.workspace?.tasks.filter((t) => t.status === 'running').length ?? 0),
      )[0]
  return {
    runtimeId: preferred?.profile.id ?? s.runtimeId,
    runtimeName: preferred?.profile.name ?? 'Local',
    ...(topModel
      ? { recommendedProvider: topModel.provider, recommendedModel: topModel.model }
      : {}),
    reason: preferred
      ? `Selected least-busy online host (${preferred.profile.name})${topModel ? ` with top scorecard model ${topModel.provider}/${topModel.model}` : ''}`
      : 'Falling back to local runtime',
  }
}

// ---------------------------------------------------------------------------
// #19 Cross-Machine Live Thread Teleportation Plan
// ---------------------------------------------------------------------------

export type ThreadTeleportPlan = {
  taskId: string
  sourceRuntimeId: string
  targetRuntimeId: string
  steps: readonly ['pause_queue', 'sync_delta_blocks', 'flip_ownership_fence', 'resume_queue']
  missingBlockCount: number
  singleExecutorGuarded: true
}

export function prepareThreadTeleport(input: {
  taskId: string
  sourceRuntimeId: string
  targetRuntimeId: string
  missingBlockCount: number
}): ThreadTeleportPlan {
  return {
    ...input,
    steps: ['pause_queue', 'sync_delta_blocks', 'flip_ownership_fence', 'resume_queue'],
    singleExecutorGuarded: true,
  }
}
