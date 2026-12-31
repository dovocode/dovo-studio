import { HttpError } from '../errors.js'
import {
  readBrowserActions,
  type AgentBrowserBatchStep,
  type agentBrowserResultSchema,
} from './agent-browser.js'

type BrowserResult = typeof agentBrowserResultSchema.Type

export function browserBatchNeedsWrite(
  steps: readonly AgentBrowserBatchStep[],
  allowClose = true,
): boolean {
  return steps.some(
    (step) =>
      (!allowClose && step.action === 'close') ||
      !readBrowserActions.some((action) => action === step.action),
  )
}

/**
 * Execute 1-15 browser steps sequentially in one round trip while enforcing authorization
 * before every step. Auth/permission failures abort immediately; interaction errors return
 * the last live observation plus the failing step index so agents do not repeat earlier steps.
 */
export async function runBrowserBatch(
  steps: readonly AgentBrowserBatchStep[],
  runStep: (step: AgentBrowserBatchStep) => Promise<BrowserResult>,
  authorize: () => void,
): Promise<BrowserResult> {
  const results: Array<{
    step: number
    action: string
    ok: boolean
    matched?: boolean
    error?: string
    result?: unknown
  }> = []
  let lastObservation: BrowserResult = { ok: true }
  for (let i = 0; i < steps.length; i++) {
    authorize()
    const step = steps[i]!
    try {
      const outcome = await runStep(step)
      lastObservation = outcome
      results.push({
        step: i,
        action: step.action,
        ok: true,
        ...(outcome.matched !== undefined ? { matched: outcome.matched } : {}),
        ...(outcome.result !== undefined ? { result: outcome.result } : {}),
      })
    } catch (error) {
      if (error instanceof HttpError && (error.status === 401 || error.status === 403)) throw error
      const message = error instanceof Error ? error.message : String(error)
      results.push({ step: i, action: step.action, ok: false, error: message })
      return {
        ...lastObservation,
        ok: true,
        batch: {
          completed: false,
          completedSteps: i,
          totalSteps: steps.length,
          failedStep: i,
          error: message,
          results,
        },
      }
    }
  }
  return {
    ...lastObservation,
    ok: true,
    batch: {
      completed: true,
      completedSteps: steps.length,
      totalSteps: steps.length,
      results,
    },
  }
}
