export interface PrAutoPilotInput {
  maxAttempts: number
  attemptsUsed: number
  seenFailureKeys: readonly string[]
  commitSha: string
  runId: string
  checksFailed: boolean
  prState: 'open' | 'closed' | 'merged'
  paused?: boolean
}

export type PrAutoPilotDecision =
  | { action: 'trigger_fix'; failureKey: string; attemptNumber: number }
  | {
      action: 'skip'
      reason: 'disabled' | 'not_open' | 'no_failure' | 'paused' | 'duplicate' | 'max_attempts'
    }

/**
 * Pure decision core for bounded PR Auto-Pilot CI self-healing.
 * Never merges automatically; caps automated fix attempts per PR and deduplicates by commit + run.
 */
export function evaluatePrAutoPilot(input: PrAutoPilotInput): PrAutoPilotDecision {
  if (input.maxAttempts <= 0) return { action: 'skip', reason: 'disabled' }
  if (input.paused) return { action: 'skip', reason: 'paused' }
  if (input.prState !== 'open') return { action: 'skip', reason: 'not_open' }
  if (!input.checksFailed) return { action: 'skip', reason: 'no_failure' }
  const failureKey = `${input.commitSha}:${input.runId}`
  if (input.seenFailureKeys.includes(failureKey)) return { action: 'skip', reason: 'duplicate' }
  if (input.attemptsUsed >= input.maxAttempts) return { action: 'skip', reason: 'max_attempts' }
  return {
    action: 'trigger_fix',
    failureKey,
    attemptNumber: input.attemptsUsed + 1,
  }
}
