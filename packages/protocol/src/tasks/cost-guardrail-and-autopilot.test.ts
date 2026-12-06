import { describe, expect, it } from 'vitest'
import { evaluateThreadCostGuardrail } from './cost-guardrail.js'
import { evaluatePrAutoPilot } from '../scm/pr-autopilot.js'
import { buildMobilePreviewUrl } from '../runtime/connection/mobile-preview.js'

describe('cost guardrails, PR Auto-Pilot, and mobile preview URLs', () => {
  it('evaluates cumulative turn cost and triggers step-down when budget is exceeded', () => {
    const under = evaluateThreadCostGuardrail(
      {
        agentId: 'pro',
        turns: [{ id: 't1', status: 'completed', estimatedCostUsd: 0.75 }],
      },
      { threadCostBudgetUsd: 2, stepDownAgentId: 'flash' },
    )
    expect(under).toEqual({
      totalCostUsd: 0.75,
      budgetUsd: 2,
      exceeded: false,
      shouldStepDown: false,
      stepDownAgentId: 'flash',
    })

    const over = evaluateThreadCostGuardrail(
      {
        agentId: 'pro',
        turns: [
          { id: 't1', status: 'completed', estimatedCostUsd: 1.25 },
          { id: 't2', status: 'completed', estimatedCostUsd: 0.9 },
        ],
      },
      { threadCostBudgetUsd: 2, stepDownAgentId: 'flash' },
    )
    expect(over.exceeded).toBe(true)
    expect(over.shouldStepDown).toBe(true)
    expect(over.totalCostUsd).toBe(2.15)
  })

  it('bounds PR Auto-Pilot attempts, deduplicates commit+run failures, and skips closed/paused PRs', () => {
    expect(
      evaluatePrAutoPilot({
        maxAttempts: 0,
        attemptsUsed: 0,
        seenFailureKeys: [],
        commitSha: 'abc',
        runId: '1',
        checksFailed: true,
        prState: 'open',
      }),
    ).toEqual({ action: 'skip', reason: 'disabled' })

    expect(
      evaluatePrAutoPilot({
        maxAttempts: 2,
        attemptsUsed: 0,
        seenFailureKeys: [],
        commitSha: 'abc',
        runId: '1',
        checksFailed: true,
        prState: 'open',
      }),
    ).toEqual({ action: 'trigger_fix', failureKey: 'abc:1', attemptNumber: 1 })

    expect(
      evaluatePrAutoPilot({
        maxAttempts: 2,
        attemptsUsed: 1,
        seenFailureKeys: ['abc:1'],
        commitSha: 'abc',
        runId: '1',
        checksFailed: true,
        prState: 'open',
      }),
    ).toEqual({ action: 'skip', reason: 'duplicate' })

    expect(
      evaluatePrAutoPilot({
        maxAttempts: 2,
        attemptsUsed: 2,
        seenFailureKeys: ['abc:1', 'def:2'],
        commitSha: 'ghi',
        runId: '3',
        checksFailed: true,
        prState: 'open',
      }),
    ).toEqual({ action: 'skip', reason: 'max_attempts' })
  })

  it('preserves HTTP LAN/Tailscale/NetBird runtime addresses in mobile preview URLs', () => {
    expect(buildMobilePreviewUrl('http://100.64.0.12:3456/', 'task-1', 3000)).toBe(
      'http://100.64.0.12:3456/api/previews/proxy/task-1/3000/',
    )
    expect(buildMobilePreviewUrl('https://studio.example.ts.net', 'task-1', 5173, 'login')).toBe(
      'https://studio.example.ts.net/api/previews/proxy/task-1/5173/login',
    )
  })
})
