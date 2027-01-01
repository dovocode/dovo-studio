import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  planPrStackMerge,
  type PrStackMember,
  type PrStackMergeMethod,
  type PrStackMergeResult,
} from '@dovo/protocol'
import { processEnvironment } from '../../process.js'
import type { Services } from '../../services.js'

const runExecFile = promisify(execFile)

export interface PrStackMergeExecutor {
  mergePull(number: number, method: PrStackMergeMethod): Promise<void>
  deleteBranch(branch: string): Promise<void>
  retargetPullBase(number: number, newBaseBranch: string): Promise<void>
}

const FAILING_CHECK_STATES = new Set([
  'failed',
  'failure',
  'error',
  'timed_out',
  'action_required',
  'cancelled',
  'stale',
  'pending',
  'running',
  'queued',
  'in_progress',
])

/**
 * Execute a verified single-call bottom-up merge of a PR stack.
 * Retargets each remaining upper PR onto the stack's root base before merging it so GitHub/forge
 * never auto-closes dependent PRs when a parent head branch is deleted. Open members that are not
 * part of this merge are retargeted after it; a branch one of them still needs is kept.
 */
export async function executePrStackMerge(input: {
  members: readonly PrStackMember[]
  targetNumber: number
  defaultBranch: string
  method?: PrStackMergeMethod
  deleteBranches?: boolean
  executor: PrStackMergeExecutor
}): Promise<PrStackMergeResult> {
  const plan = planPrStackMerge({
    members: input.members,
    targetNumber: input.targetNumber,
    defaultBranch: input.defaultBranch,
  })
  if (!plan.ok) {
    return {
      mergedNumbers: [],
      retargetedNumbers: [],
      ...(plan.offendingNumber !== undefined ? { failedNumber: plan.offendingNumber } : {}),
      error: `Cannot merge stack: ${plan.reason}${plan.offendingNumber !== undefined ? ` (#${plan.offendingNumber})` : ''}.`,
    }
  }

  const method = input.method ?? 'squash'
  const deleteBranches = input.deleteBranches ?? true
  const mergedNumbers: number[] = []
  const retargetedNumbers: number[] = []
  const keptBranches: string[] = []

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i]
    const nextStep = plan.steps[i + 1]
    try {
      // Retarget the child PR to the root base BEFORE merging & deleting its parent branch
      // so GitHub does not automatically close the stacked child PR.
      if (nextStep && nextStep.baseBranch === step.headBranch) {
        await input.executor.retargetPullBase(nextStep.number, step.retargetTo)
        retargetedNumbers.push(nextStep.number)
      }
      await input.executor.mergePull(step.number, method)
      mergedNumbers.push(step.number)
    } catch (error) {
      return {
        mergedNumbers,
        retargetedNumbers,
        failedNumber: step.number,
        error: error instanceof Error ? error.message : String(error),
      }
    }
    if (!deleteBranches) continue
    const dependents = input.members.filter(
      (member) =>
        member.state === 'open' &&
        member.baseBranch === step.headBranch &&
        member.number !== nextStep?.number,
    )
    let branchInUse = false
    for (const dependent of dependents) {
      try {
        await input.executor.retargetPullBase(dependent.number, step.retargetTo)
        retargetedNumbers.push(dependent.number)
      } catch (error) {
        branchInUse = true
        keptBranches.push(
          `Kept branch ${step.headBranch} because PR #${dependent.number} could not be retargeted: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    // The merge already succeeded, so a leftover branch does not fail the stack.
    if (!branchInUse) await input.executor.deleteBranch(step.headBranch).catch(() => undefined)
  }

  return {
    mergedNumbers,
    retargetedNumbers,
    ...(keptBranches.length ? { error: keptBranches.join('\n') } : {}),
  }
}

export type PreparedRuntimePrStackMerge =
  | {
      ok: true
      verifiedMembers: PrStackMember[]
      verifiedHeadShas: Record<number, string>
      steps: Array<{ number: number; headBranch: string; baseBranch: string; headSha: string }>
      digest: string
      method: PrStackMergeMethod
      deleteBranches: boolean
    }
  | {
      ok: false
      result: PrStackMergeResult
    }

/**
 * Verify every stack member directly from the forge, pin every open PR's `headSha`, and compute
 * a content-bound digest so approval and merge execution operate on the exact verified commits.
 */
export async function prepareRuntimePrStackMerge(
  s: Services,
  cwd: string,
  input: {
    members: readonly PrStackMember[]
    targetNumber: number
    defaultBranch: string
    method?: PrStackMergeMethod
    deleteBranches?: boolean
  },
): Promise<PreparedRuntimePrStackMerge> {
  const initialPlan = planPrStackMerge({
    members: input.members,
    targetNumber: input.targetNumber,
    defaultBranch: input.defaultBranch,
  })
  if (!initialPlan.ok) {
    return {
      ok: false,
      result: {
        mergedNumbers: [],
        retargetedNumbers: [],
        ...(initialPlan.offendingNumber !== undefined
          ? { failedNumber: initialPlan.offendingNumber }
          : {}),
        error: `Cannot merge stack: ${initialPlan.reason}${initialPlan.offendingNumber !== undefined ? ` (#${initialPlan.offendingNumber})` : ''}.`,
      },
    }
  }

  const verifiedMembers: PrStackMember[] = []
  const verifiedHeadShas: Record<number, string> = {}
  for (const member of input.members) {
    try {
      const detail = await s.pulls.detail(cwd, member.number)
      const checksState = detail.pull.checksState?.toLowerCase() ?? ''
      const checksPassing =
        !FAILING_CHECK_STATES.has(checksState) &&
        checksState !== 'pending' &&
        !detail.checks.some((check) => FAILING_CHECK_STATES.has(check.status.toLowerCase()))
      const mergeable =
        !detail.pull.draft &&
        detail.pull.mergeable !== false &&
        detail.pull.mergeStateStatus !== 'DIRTY' &&
        detail.pull.mergeStateStatus !== 'BLOCKED'
      const headSha = detail.pull.headSha?.trim() ?? ''
      if (headSha) verifiedHeadShas[detail.pull.number] = headSha
      verifiedMembers.push({
        number: detail.pull.number,
        headBranch: detail.pull.head,
        baseBranch: detail.pull.base,
        state: detail.pull.state,
        checksPassing,
        mergeable,
      })
    } catch (error) {
      return {
        ok: false,
        result: {
          mergedNumbers: [],
          retargetedNumbers: [],
          failedNumber: member.number,
          error: `Could not verify PR #${member.number} on forge: ${error instanceof Error ? error.message : String(error)}`,
        },
      }
    }
  }

  const verifiedPlan = planPrStackMerge({
    members: verifiedMembers,
    targetNumber: input.targetNumber,
    defaultBranch: input.defaultBranch,
  })
  if (!verifiedPlan.ok) {
    return {
      ok: false,
      result: {
        mergedNumbers: [],
        retargetedNumbers: [],
        ...(verifiedPlan.offendingNumber !== undefined
          ? { failedNumber: verifiedPlan.offendingNumber }
          : {}),
        error: `Cannot merge stack: ${verifiedPlan.reason}${verifiedPlan.offendingNumber !== undefined ? ` (#${verifiedPlan.offendingNumber})` : ''}.`,
      },
    }
  }

  const steps: Array<{ number: number; headBranch: string; baseBranch: string; headSha: string }> =
    []
  for (const step of verifiedPlan.steps) {
    const headSha = verifiedHeadShas[step.number]
    if (!headSha) {
      return {
        ok: false,
        result: {
          mergedNumbers: [],
          retargetedNumbers: [],
          failedNumber: step.number,
          error: `Cannot merge PR #${step.number}: forge did not return a head SHA to pin.`,
        },
      }
    }
    steps.push({
      number: step.number,
      headBranch: step.headBranch,
      baseBranch: step.baseBranch,
      headSha,
    })
  }

  const method = input.method ?? 'squash'
  const deleteBranches = input.deleteBranches ?? true
  const digest = createHash('sha256')
    .update(
      JSON.stringify({
        cwd,
        targetNumber: input.targetNumber,
        defaultBranch: input.defaultBranch,
        method,
        deleteBranches,
        steps,
      }),
    )
    .digest('hex')

  return {
    ok: true,
    verifiedMembers,
    verifiedHeadShas,
    steps,
    digest,
    method,
    deleteBranches,
  }
}

/**
 * Runtime-backed PR stack merge that revalidates every stack member directly from the forge
 * before planning, pins each PR's verified `headSha`, propagates retarget failures instead of
 * closing dependent PRs, and honors `deleteBranches`.
 */
export async function executeRuntimePrStackMerge(
  s: Services,
  cwd: string,
  input: {
    members: readonly PrStackMember[]
    targetNumber: number
    defaultBranch: string
    method?: PrStackMergeMethod
    deleteBranches?: boolean
    expectedHeadShas?: Readonly<Record<number, string>>
  },
): Promise<PrStackMergeResult> {
  const prepared = await prepareRuntimePrStackMerge(s, cwd, input)
  if (!prepared.ok) return prepared.result

  if (input.expectedHeadShas) {
    for (const step of prepared.steps) {
      const expected = input.expectedHeadShas[step.number]
      if (!expected || expected !== step.headSha) {
        return {
          mergedNumbers: [],
          retargetedNumbers: [],
          failedNumber: step.number,
          error: `PR #${step.number} head SHA changed (${expected ?? 'missing'} -> ${step.headSha}) after approval; re-verify before merging.`,
        }
      }
    }
  }

  const pinnedHeadShas = input.expectedHeadShas ?? prepared.verifiedHeadShas

  return executePrStackMerge({
    members: prepared.verifiedMembers,
    targetNumber: input.targetNumber,
    defaultBranch: input.defaultBranch,
    method: input.method,
    deleteBranches: input.deleteBranches,
    executor: {
      mergePull: async (number, method) => {
        const detail = await s.pulls.detail(cwd, number)
        if (detail.pull.state !== 'open') {
          throw new Error(`PR #${number} is ${detail.pull.state} and cannot be merged.`)
        }
        const liveSha = detail.pull.headSha?.trim() ?? ''
        const pinnedSha = pinnedHeadShas[number]?.trim() ?? ''
        if (!liveSha || !pinnedSha) {
          throw new Error(`PR #${number} has no verified head SHA and cannot be merged safely.`)
        }
        if (liveSha !== pinnedSha) {
          throw new Error(
            `PR #${number} head SHA changed (${pinnedSha} -> ${liveSha}) after verification; re-verify before merging.`,
          )
        }
        await s.pulls.act(cwd, {
          number,
          headSha: pinnedSha,
          action: 'merge',
          method,
        })
      },
      deleteBranch: async (branch) => {
        await s.git.command(cwd, ['push', 'origin', '--delete', branch])
      },
      retargetPullBase: async (number, newBaseBranch) => {
        const ghEnv = await s.pulls.githubEnvironment(cwd).catch(() => ({}))
        await runExecFile('gh', ['pr', 'edit', String(number), '--base', newBaseBranch], {
          cwd,
          timeout: 30_000,
          env: { ...processEnvironment(), ...ghEnv },
        })
      },
    },
  })
}
