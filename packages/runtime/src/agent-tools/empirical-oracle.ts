import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { decode, maxValue, minValue, mutableArray, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { processEnvironment } from '../process.js'

const runExec = promisify(execFile)

const empiricalExperimentInputSchema = mutableStruct({
  cwd: Schema.optional(minValue(Schema.String, 1)),
  hypothesis: maxValue(minValue(Schema.String, 1), 500),
  edits: maxValue(
    mutableArray(
      mutableStruct({
        relativePath: minValue(Schema.String, 1),
        target: minValue(Schema.String, 1),
        replacement: Schema.String,
      }),
    ),
    8,
  ),
  command: maxValue(minValue(Schema.String, 1), 500),
  timeoutMs: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1000, maximum: 60000 }))),
})

export type EmpiricalExperimentResult = {
  hypothesis: string
  passed: boolean
  exitCode: number
  durationMs: number
  stdoutTail: string
  stderrTail: string
  cleanedUp: boolean
}

/**
 * Empirical Codebase Oracle (#13): test a "what if?" hypothesis by creating a disposable
 * detached git worktree, applying bounded edits, running one verification command,
 * and always cleaning up the worktree so the user's checkout is untouched.
 */
export async function runEmpiricalExperimentInRepo(input: {
  repoCwd: string
  hypothesis: string
  edits: readonly { relativePath: string; target: string; replacement: string }[]
  command: string
  timeoutMs?: number
}): Promise<EmpiricalExperimentResult> {
  const scratchRoot = await mkdtemp(join(tmpdir(), 'dovo-oracle-'))
  const worktreeDir = join(scratchRoot, 'wt')
  let added = false
  let cleanedUp = false
  const started = Date.now()
  let result: Omit<EmpiricalExperimentResult, 'cleanedUp'> | undefined
  try {
    await runExec('git', ['worktree', 'add', '--detach', worktreeDir, 'HEAD'], {
      cwd: input.repoCwd,
      timeout: 15000,
    })
    added = true

    const resolvedWorktreeDir = resolve(worktreeDir)
    for (const edit of input.edits) {
      if (edit.relativePath.includes('..') || edit.relativePath.startsWith('/')) {
        throw new HttpError(400, `Invalid relativePath: ${edit.relativePath}`)
      }
      const filePath = resolve(worktreeDir, edit.relativePath)
      if (!filePath.startsWith(`${resolvedWorktreeDir}${sep}`)) {
        throw new HttpError(400, `Path escapes worktree: ${edit.relativePath}`)
      }
      const before = await readFile(filePath, 'utf8')
      if (!before.includes(edit.target)) {
        throw new HttpError(400, `Target text not found in ${edit.relativePath}`)
      }
      await writeFile(
        filePath,
        before.replace(edit.target, () => edit.replacement),
        'utf8',
      )
    }

    let exitCode = 0
    let stdout = ''
    let stderr = ''
    try {
      const res = await runExec('bash', ['-lc', input.command], {
        cwd: worktreeDir,
        env: processEnvironment(),
        timeout: input.timeoutMs ?? 20000,
        maxBuffer: 512 * 1024,
      })
      stdout = res.stdout
      stderr = res.stderr
    } catch (err: unknown) {
      const e = err as { code?: number; stdout?: string; stderr?: string; message?: string }
      exitCode = typeof e.code === 'number' ? e.code : 1
      stdout = e.stdout ?? ''
      stderr = e.stderr ?? e.message ?? ''
    }

    const durationMs = Date.now() - started
    result = {
      hypothesis: input.hypothesis,
      passed: exitCode === 0,
      exitCode,
      durationMs,
      stdoutTail: stdout.slice(-2000),
      stderrTail: stderr.slice(-2000),
    }
  } finally {
    if (added) {
      try {
        await runExec('git', ['worktree', 'remove', '--force', worktreeDir], {
          cwd: input.repoCwd,
          timeout: 10000,
        })
      } catch {
        // Fallback cleanup below
      }
    }
    try {
      await rm(scratchRoot, { recursive: true, force: true })
      cleanedUp = true
    } catch {
      cleanedUp = false
    }
  }
  return {
    ...result,
    cleanedUp,
  }
}

export async function runEmpiricalExperimentEndpoint(s: Services, raw: unknown) {
  const input = decode(empiricalExperimentInputSchema, raw)
  const repoCwd = input.cwd ?? s.store.get().repositories.find((r) => !r.kind && r.path)?.path
  if (!repoCwd) throw new HttpError(400, 'No local git repository available for experiment')
  return runEmpiricalExperimentInRepo({
    repoCwd,
    hypothesis: input.hypothesis,
    edits: input.edits,
    command: input.command,
    timeoutMs: input.timeoutMs,
  })
}

export {
  buildModelScorecard,
  evaluateModelRoutingRecommendations,
  MODEL_SCORECARD_COST_ADVANTAGE_RATIO,
  MODEL_SCORECARD_MIN_MODELS,
  MODEL_SCORECARD_MIN_RELIABILITY_FLOOR,
  MODEL_SCORECARD_MIN_VERIFIED_RUNS,
  MODEL_SCORECARD_PASS_RATE_MARGIN,
  type EvaluateModelRoutingOptions,
  type ModelScorecardComparisonPeer,
  type ModelScorecardCostCoverage,
  type ModelScorecardRouting,
  type ModelScorecardRoutingReason,
  type ModelScorecardRoutingStatus,
  type ModelScorecardRow,
  type ModelScorecardScope,
} from './model-scorecard.js'

/**
 * Speculative Shadow Reality (#12): evaluate whether a thread with failing CI is eligible
 * to pre-stage a background shadow worktree fix without exceeding spend limits.
 */
export function evaluateShadowCiEligibility(
  s: Services,
  taskId: string,
): { eligible: boolean; reason: string; failedChecks: string[] } {
  const task = s.store.get().tasks.find((t) => t.id === taskId)
  if (!task) return { eligible: false, reason: 'Thread not found', failedChecks: [] }
  if (task.status === 'running')
    return { eligible: false, reason: 'Thread is already running', failedChecks: [] }
  if (task.spendPause)
    return { eligible: false, reason: 'Spend guardrail pause is active', failedChecks: [] }
  const pull = task.pullStatus
  if (!pull || pull.state !== 'open' || pull.checks !== 'failed') {
    return { eligible: false, reason: 'No failing open pull request checks', failedChecks: [] }
  }
  const failedChecks = pull.failedChecks?.filter(Boolean) ?? []
  return {
    eligible: true,
    reason: failedChecks.length
      ? `Ready to pre-stage shadow fix for ${failedChecks.join(', ')}`
      : 'Ready to pre-stage shadow fix for failing PR checks',
    failedChecks,
  }
}
