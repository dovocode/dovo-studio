import type { Task, TaskTurn } from '../workspace.js'
import { toolPresentation } from '../conversation/presentation/tool-presentation.js'
import { hasToolImages } from '../conversation/tool-images.js'
import type { recentTools } from '../automation/activity.js'

export type ProofCheckEvidence = {
  id: string
  command: string
  status: 'passed' | 'failed' | 'running'
  revision?: string
  exitCode?: number
  logRef?: string
}

export type RevisionVerificationState = 'passed' | 'failed' | 'missing' | 'stale'

export type RevisionCheckRecord = {
  id?: string
  revision: string
  command: string
  status: 'passed' | 'failed'
  exitCode?: number
  logRef?: string
  verifiedAt: string
}

export type ProofOfDoneReceipt = {
  turnId: string
  revision?: string
  verifiedRevision?: string
  verificationState: RevisionVerificationState
  filesChanged: number
  checksPassed: number
  checksFailed: number
  checks: ProofCheckEvidence[]
  visualCaptures: number
  pullNumber?: number
  pullChecks?: string
  failedChecks?: string[]
  status: 'verified' | 'failed' | 'unverified'
}

type ToolEntry = ReturnType<typeof recentTools>[number]

export function buildProofOfDoneReceipt(
  task: Pick<Task, 'pullStatus'>,
  turn: Pick<TaskTurn, 'id' | 'checkpoint' | 'status'>,
  tools: readonly ToolEntry[],
  recordedChecks: readonly RevisionCheckRecord[] = [],
): ProofOfDoneReceipt {
  const checks: ProofCheckEvidence[] = []
  let visualCaptures = 0

  for (const tool of tools) {
    if (tool.turnId && tool.turnId !== turn.id) continue
    if (hasToolImages(tool.payload)) visualCaptures += 1
    const presentation = toolPresentation(tool.payload, tool.summary, tool.inputPayload)
    if (presentation.kind !== 'command') continue
    const status =
      tool.status === 'failed' || tool.status === 'error'
        ? 'failed'
        : tool.status === 'completed' || tool.status === 'done'
          ? 'passed'
          : 'running'
    checks.push({
      id: tool.id,
      command: presentation.input || presentation.title || tool.summary,
      status,
    })
  }

  const targetRevision = turn.checkpoint?.after
  const matchingRecorded = targetRevision
    ? recordedChecks.filter((record) => record.revision === targetRevision)
    : recordedChecks
  const staleRecorded = targetRevision && matchingRecorded.length === 0 && recordedChecks.length > 0

  for (const [index, record] of matchingRecorded.entries()) {
    checks.push({
      id: record.id ?? `rev-check-${index}`,
      command: record.command,
      status: record.status,
      revision: record.revision,
      exitCode: record.exitCode,
      logRef: record.logRef,
    })
  }

  const checksPassed = checks.filter((check) => check.status === 'passed').length
  const checksFailed = checks.filter((check) => check.status === 'failed').length
  const filesChanged = turn.checkpoint
    ? (turn.checkpoint.files?.length ?? 0) +
      (turn.checkpoint.linked?.reduce((sum, item) => sum + (item.files?.length ?? 0), 0) ?? 0)
    : 0
  const pull = task.pullStatus
  const pullFailed = pull?.state === 'open' && pull.checks === 'failed'

  let verificationState: RevisionVerificationState
  if (staleRecorded) {
    verificationState = 'stale'
  } else if (
    matchingRecorded.some((r) => r.status === 'failed') ||
    checksFailed > 0 ||
    pullFailed ||
    turn.status === 'failed'
  ) {
    verificationState = 'failed'
  } else if (
    matchingRecorded.some((r) => r.status === 'passed') ||
    checksPassed > 0 ||
    visualCaptures > 0 ||
    (pull?.state === 'open' && pull.checks === 'passed')
  ) {
    verificationState = 'passed'
  } else {
    verificationState = 'missing'
  }

  const status: ProofOfDoneReceipt['status'] =
    verificationState === 'failed'
      ? 'failed'
      : verificationState === 'passed'
        ? 'verified'
        : 'unverified'

  return {
    turnId: turn.id,
    revision: targetRevision,
    verifiedRevision: matchingRecorded.length > 0 ? targetRevision : recordedChecks[0]?.revision,
    verificationState,
    filesChanged,
    checksPassed,
    checksFailed,
    checks: checks.slice(-6),
    visualCaptures,
    pullNumber: pull?.state === 'open' ? pull.number : undefined,
    pullChecks: pull?.state === 'open' ? pull.checks : undefined,
    failedChecks: pull?.state === 'open' ? pull.failedChecks : undefined,
    status,
  }
}

/** Compact one-line summary for inbox rows and iOS Live Activities. */
export function formatProofSummary(
  receipt: Pick<
    ProofOfDoneReceipt,
    'verificationState' | 'checksPassed' | 'checksFailed' | 'visualCaptures' | 'revision'
  >,
): string {
  const shortRev = receipt.revision ? receipt.revision.slice(0, 7) : undefined
  const parts: string[] = []
  if (receipt.verificationState === 'stale') {
    parts.push('Stale proof')
  } else if (receipt.verificationState === 'failed') {
    parts.push(
      receipt.checksFailed > 0
        ? `✗ ${receipt.checksFailed} ${receipt.checksFailed === 1 ? 'check' : 'checks'} failed`
        : 'Verification failed',
    )
  } else if (receipt.checksPassed > 0) {
    parts.push(`✓ ${receipt.checksPassed} ${receipt.checksPassed === 1 ? 'check' : 'checks'}`)
  } else if (receipt.verificationState === 'passed') {
    parts.push('✓ Verified')
  } else {
    parts.push('Unverified')
  }
  if (receipt.visualCaptures > 0) {
    parts.push(`${receipt.visualCaptures} ${receipt.visualCaptures === 1 ? 'capture' : 'captures'}`)
  }
  if (shortRev) parts.push(shortRev)
  return parts.join(' · ')
}
