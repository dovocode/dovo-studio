import { Schema } from 'effect'
import { maxValue, minValue, strictStruct } from '../shared/schema.js'
import type { Task, TaskTurn } from '../workspace.js'
import { toolPresentation } from '../conversation/presentation/tool-presentation.js'
import { hasToolImages } from '../conversation/tool-images.js'
import type { recentTools } from '../automation/activity.js'

export type ProofCheckEvidenceSource = 'recorded' | 'tool'

export type ProofCheckEvidence = {
  id: string
  command: string
  status: 'passed' | 'failed' | 'running'
  source: ProofCheckEvidenceSource
  trusted: boolean
  revision?: string
  exitCode?: number
  logRef?: string
  verifiedAt?: string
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

/**
 * Policy for multiple runs of the same command on the same revision:
 * - `'latest'` (default): the latest run supersedes earlier runs of the same command on that revision.
 * - `'strict'`: any failure for that command on that revision stays failed even after a passing rerun.
 */
export type RevisionCheckRerunPolicy = 'latest' | 'strict'

export type RevisionCheckTieBreaker = 'fail-safe' | 'first' | 'last'

export type ResolveRevisionChecksOptions = {
  rerunPolicy?: RevisionCheckRerunPolicy
  tieBreaker?: RevisionCheckTieBreaker
}

export type BuildProofOfDoneOptions = {
  rerunPolicy?: RevisionCheckRerunPolicy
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

export function normalizeRevisionCheckCommand(command: string): string {
  // Whitespace can be part of a quoted or escaped argument, or separate commands.
  const trimmed = command.trim()
  return /["'`\\\r\n]/.test(trimmed) ? trimmed : trimmed.replace(/[ \t]+/g, ' ')
}

export function compareRevisionCheckTimestamps(a: string, b: string): number {
  const timeA = Date.parse(a)
  const timeB = Date.parse(b)
  if (Number.isFinite(timeA) && Number.isFinite(timeB)) {
    return timeA - timeB
  }
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Resolve multiple check records for the same `(revision, command)` according to `rerunPolicy`,
 * returning one effective record per `(revision, command)` sorted newest-first.
 */
export function resolveRevisionChecks(
  records: readonly RevisionCheckRecord[],
  options: ResolveRevisionChecksOptions = {},
): RevisionCheckRecord[] {
  const rerunPolicy = options.rerunPolicy ?? 'latest'
  const tieBreaker = options.tieBreaker ?? 'fail-safe'
  const resolved = new Map<string, { record: RevisionCheckRecord; index: number }>()

  for (let index = 0; index < records.length; index += 1) {
    const raw = records[index]
    if (!raw) continue
    const revision = raw.revision?.trim()
    const command = raw.command?.trim()
    if (!revision || !command) continue
    const candidate: RevisionCheckRecord = {
      ...raw,
      revision,
      command,
      status: raw.exitCode ? 'failed' : raw.status,
    }
    const key = `${revision}\0${normalizeRevisionCheckCommand(command)}`
    const existing = resolved.get(key)
    if (!existing) {
      resolved.set(key, { record: candidate, index })
      continue
    }

    const cmp = compareRevisionCheckTimestamps(candidate.verifiedAt, existing.record.verifiedAt)
    let replace = false
    if (rerunPolicy === 'strict') {
      if (existing.record.status === 'failed' && candidate.status === 'passed') {
        replace = false
      } else if (existing.record.status === 'passed' && candidate.status === 'failed') {
        replace = true
      } else if (cmp > 0) {
        replace = true
      } else if (cmp === 0 && tieBreaker === 'last') {
        replace = true
      }
    } else if (cmp > 0) {
      replace = true
    } else if (cmp === 0) {
      if (tieBreaker === 'last') {
        replace = true
      } else if (tieBreaker === 'fail-safe') {
        replace = candidate.status === 'failed' && existing.record.status !== 'failed'
      }
    }

    if (replace) {
      resolved.set(key, { record: candidate, index })
    }
  }

  return [...resolved.values()]
    .sort((a, b) => {
      const cmp = compareRevisionCheckTimestamps(b.record.verifiedAt, a.record.verifiedAt)
      return cmp !== 0 ? cmp : a.index - b.index
    })
    .map((entry) => entry.record)
}

export function buildProofOfDoneReceipt(
  task: Pick<Task, 'pullStatus'>,
  turn: Pick<TaskTurn, 'id' | 'checkpoint' | 'status'>,
  tools: readonly ToolEntry[],
  recordedChecks: readonly RevisionCheckRecord[] = [],
  options: BuildProofOfDoneOptions = {},
): ProofOfDoneReceipt {
  const observedTools: ProofCheckEvidence[] = []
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
    observedTools.push({
      id: tool.id,
      command: presentation.input || presentation.title || tool.summary,
      status,
      source: 'tool',
      trusted: false,
    })
  }

  const targetRevision =
    turn.checkpoint?.undone || turn.checkpoint?.restorePending
      ? undefined
      : turn.checkpoint?.after?.trim() || undefined
  const resolvedRecorded = resolveRevisionChecks(recordedChecks, {
    rerunPolicy: options.rerunPolicy,
  })
  const matchingRecorded = targetRevision
    ? resolvedRecorded.filter((record) => record.revision === targetRevision)
    : []
  const staleRecorded = Boolean(
    targetRevision && matchingRecorded.length === 0 && resolvedRecorded.length > 0,
  )

  const trustedEvidence: ProofCheckEvidence[] = matchingRecorded.map((record, index) => ({
    id: record.id ?? `rev-check-${index}`,
    command: record.command,
    status: record.status,
    source: 'recorded',
    trusted: true,
    revision: record.revision,
    exitCode: record.exitCode,
    logRef: record.logRef,
    verifiedAt: record.verifiedAt,
  }))

  const observedBudget = Math.max(0, 6 - trustedEvidence.length)
  const visibleObserved = observedBudget > 0 ? observedTools.slice(-observedBudget) : []
  const checks = [...trustedEvidence, ...visibleObserved]

  const checksPassed = matchingRecorded.filter((record) => record.status === 'passed').length
  const checksFailed = matchingRecorded.filter((record) => record.status === 'failed').length
  const observedFailed =
    matchingRecorded.length === 0 && observedTools.some((check) => check.status === 'failed')
  const filesChanged = turn.checkpoint
    ? (turn.checkpoint.files?.length ?? 0) +
      (turn.checkpoint.linked?.reduce((sum, item) => sum + (item.files?.length ?? 0), 0) ?? 0)
    : 0
  const pull = task.pullStatus
  const pullFailed = pull?.state === 'open' && pull.checks === 'failed'

  let verificationState: RevisionVerificationState
  if (checksFailed > 0 || observedFailed || pullFailed || turn.status === 'failed') {
    verificationState = 'failed'
  } else if (staleRecorded) {
    verificationState = 'stale'
  } else if (checksPassed > 0) {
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
    verifiedRevision: targetRevision
      ? matchingRecorded.length > 0
        ? targetRevision
        : resolvedRecorded[0]?.revision
      : undefined,
    verificationState,
    filesChanged,
    checksPassed,
    checksFailed,
    checks,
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
  } else if (receipt.verificationState === 'passed') {
    parts.push(
      receipt.checksPassed > 0
        ? `✓ ${receipt.checksPassed} ${receipt.checksPassed === 1 ? 'check' : 'checks'}`
        : '✓ Verified',
    )
  } else {
    parts.push('Unverified')
  }
  if (receipt.visualCaptures > 0) {
    parts.push(`${receipt.visualCaptures} ${receipt.visualCaptures === 1 ? 'capture' : 'captures'}`)
  }
  if (shortRev) parts.push(shortRev)
  return parts.join(' · ')
}

export const PROOFS_GIT_NOTES_REF = 'refs/notes/dovo-proof'

export type SignedProofLedgerCheckDigest = {
  command: string
  status: 'passed' | 'failed'
  exitCode: number
  outputSha256: string
  verifiedAt: string
}

export type SignedProofLedgerPayload = {
  version: 1
  commitSha: string
  treeOid: string
  runtimeId: string
  deviceId?: string
  sandboxMode: 'host' | 'container-none' | 'container-allowlisted'
  egressAllowlistHash?: string
  checks: SignedProofLedgerCheckDigest[]
  formalModelsPassed: number
  visualCaptureDigests: string[]
  redTeamFindingsCount: number
  issuedAt: string
}

export type SignedProofLedgerEntry = {
  payload: SignedProofLedgerPayload
  algorithm: 'ed25519'
  publicKeyBase64: string
  signatureBase64: string
  deviceApprovalSignatureBase64?: string
}

const SECRET_LEAK_RULES: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'PEM private key', pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: 'GitHub token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  {
    label: 'API secret key',
    pattern: /\b(?:sk|rk)[_-](?:live|test|proj|ant)[_-][A-Za-z0-9_-]{16,}\b/,
  },
  { label: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'Meshware peer grant token', pattern: /\bdovo_mesh_[A-Za-z0-9_-]{12,}\b/ },
  { label: 'Bearer token', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/i },
  {
    label: 'Inline credential assignment',
    pattern:
      /\b[A-Za-z0-9_]*(?:api[_-]?key|secret[_-]?key|password|passwd|auth[_-]?token)\s*[:=]\s*['"]?[A-Za-z0-9._~+/=-]{12,}['"]?/i,
  },
]

/** Detect common credential or secret patterns before signing proof notes or mission charters. */
export function detectSecretLeak(text: string): string | undefined {
  for (const rule of SECRET_LEAK_RULES) {
    if (rule.pattern.test(text)) return rule.label
  }
  return undefined
}

/** Deterministic canonical JSON string signed by Ed25519 for offline `dovo verify-proof`. */
export function canonicalProofLedgerPayload(payload: SignedProofLedgerPayload): string {
  const sortedChecks = [...payload.checks]
    .map((c) => ({
      command: normalizeRevisionCheckCommand(c.command),
      exitCode: c.exitCode,
      outputSha256: c.outputSha256,
      status: c.status,
      verifiedAt: c.verifiedAt,
    }))
    .sort(
      (a, b) =>
        a.command.localeCompare(b.command) ||
        a.verifiedAt.localeCompare(b.verifiedAt) ||
        a.outputSha256.localeCompare(b.outputSha256) ||
        a.status.localeCompare(b.status) ||
        a.exitCode - b.exitCode,
    )
  return JSON.stringify({
    checks: sortedChecks,
    commitSha: payload.commitSha,
    deviceId: payload.deviceId ?? null,
    egressAllowlistHash: payload.egressAllowlistHash ?? null,
    formalModelsPassed: payload.formalModelsPassed,
    issuedAt: payload.issuedAt,
    redTeamFindingsCount: payload.redTeamFindingsCount,
    runtimeId: payload.runtimeId,
    sandboxMode: payload.sandboxMode,
    treeOid: payload.treeOid,
    version: payload.version,
    visualCaptureDigests: [...payload.visualCaptureDigests].sort(),
  })
}

const proofToolId = maxValue(minValue(Schema.String, 1), 200)

export const proofLedgerToolInputSchema = strictStruct({
  action: Schema.Literals(['sign', 'verify', 'inspect', 'list', 'resolve']),
  commitSha: Schema.optional(maxValue(minValue(Schema.String, 7), 64)),
  repositoryId: Schema.optional(proofToolId),
  taskId: Schema.optional(proofToolId),
  checkoutId: Schema.optional(proofToolId),
  expectedTreeOid: Schema.optional(maxValue(minValue(Schema.String, 40), 64)),
  includeDeviceSignature: Schema.optional(Schema.Boolean),
})
export type ProofLedgerToolInput = Schema.Schema.Type<typeof proofLedgerToolInputSchema>
