import {
  planPrStackMerge,
  type PrStackMember,
  type PrStackMergeMethod,
  type PrStackMergeResult,
} from '@dovo/protocol'

export interface PrStackMergeExecutor {
  mergePull(number: number, method: PrStackMergeMethod, deleteBranch: boolean): Promise<void>
  retargetPullBase(number: number, newBaseBranch: string): Promise<void>
}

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
