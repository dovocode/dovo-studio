import type { RuntimeSnapshot, TaskReviewReport } from '@dovo/protocol'
import { latestVerificationCommands } from '@dovo/studio-core/review-readiness'

export type ReviewTab = 'diff' | 'findings' | 'verification'

/** What this computer can add to a review. Older computers leave these flags out. */
export function reviewFeatures(snapshot: RuntimeSnapshot | null | undefined) {
  const reviews = snapshot?.codeReviewsEnabled === true
  const failures = snapshot?.frontierWorkflowsSupported === true
  const proof = snapshot?.signedProofLedgerSupported === true
  const rules = snapshot?.counterfactualSovereigntySupported === true
  const tabs: ReviewTab[] = [
    'diff',
    ...(reviews || failures ? (['findings'] as const) : []),
    ...(reviews || proof || rules ? (['verification'] as const) : []),
  ]
  return { reviews, failures, proof, rules, tabs }
}

export function findingsCount(report: TaskReviewReport | null) {
  const open = report?.reviews[0]?.findings.filter(
    ({ status }) => status === 'open' || status === 'addressed',
  )
  return (open?.length ?? 0) + (report?.summary?.recordedFailuresCount ?? 0)
}

export type ChecksBadge =
  | { kind: 'failed' | 'count'; count: number }
  | { kind: 'proof'; status: 'failed' | 'stale' | 'verified' }

/** The one fact that matters most: a failure, then the proof, then how much there is to read. */
export function checksBadge(report: TaskReviewReport | null): ChecksBadge | undefined {
  if (!report) return undefined
  const latest = latestVerificationCommands(report.commands)
  const failed = latest.filter(({ status }) => status === 'failed').length
  if (failed) return { kind: 'failed', count: failed }
  const proof = report.summary?.proofStatus
  if (proof && proof !== 'not_run') return { kind: 'proof', status: proof }
  const count = latest.length || (report.summary?.activeRulesCount ?? 0)
  return count ? { kind: 'count', count } : undefined
}
