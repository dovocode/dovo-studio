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
  mergePull(number: number, method: PrStackMergeMethod, deleteBranch: boolean): Promise<void>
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
 * never auto-closes dependent PRs when a parent head branch is deleted.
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
      await input.executor.mergePull(step.number, method, deleteBranches)
      mergedNumbers.push(step.number)
    } catch (error) {
      return {
        mergedNumbers,
        retargetedNumbers,
        failedNumber: step.number,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  return { mergedNumbers, retargetedNumbers }
}

/**
 * Runtime-backed PR stack merge that revalidates every stack member directly from the forge
 * before planning, propagates retarget failures instead of closing dependent PRs, and honors
 * `deleteBranches`.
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
  },
): Promise<PrStackMergeResult> {
  const initialPlan = planPrStackMerge({
    members: input.members,
    targetNumber: input.targetNumber,
    defaultBranch: input.defaultBranch,
  })
  if (!initialPlan.ok) {
    return {
      mergedNumbers: [],
      retargetedNumbers: [],
      ...(initialPlan.offendingNumber !== undefined
        ? { failedNumber: initialPlan.offendingNumber }
        : {}),
      error: `Cannot merge stack: ${initialPlan.reason}${initialPlan.offendingNumber !== undefined ? ` (#${initialPlan.offendingNumber})` : ''}.`,
    }
  }

  const verifiedMembers: PrStackMember[] = []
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
        mergedNumbers: [],
        retargetedNumbers: [],
        failedNumber: member.number,
        error: `Could not verify PR #${member.number} on forge: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  return executePrStackMerge({
    members: verifiedMembers,
    targetNumber: input.targetNumber,
    defaultBranch: input.defaultBranch,
    method: input.method,
    deleteBranches: input.deleteBranches,
    executor: {
      mergePull: async (number, method, deleteBranch) => {
        const detail = await s.pulls.detail(cwd, number)
        if (detail.pull.state !== 'open') {
          throw new Error(`PR #${number} is ${detail.pull.state} and cannot be merged.`)
        }
        const headSha = detail.pull.headSha ?? ''
        await s.pulls.act(cwd, {
          number,
          headSha,
          action: 'merge',
          method,
        })
        if (deleteBranch && detail.pull.head) {
          await s.git
            .command(cwd, ['push', 'origin', '--delete', detail.pull.head])
            .catch(() => undefined)
        }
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
