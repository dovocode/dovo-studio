import { memo, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Terminal,
  XCircle,
} from 'lucide-react'
import {
  buildProofOfDoneReceipt,
  verifyClaimsAgainstChecks,
  type ProofOfDoneReceipt,
  type recentTools,
  type RevisionCheckRecord,
  type RevisionCheckRerunPolicy,
  type RevisionVerificationState,
  type Task,
  type TaskTurn,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { TurnProof } from './turn-proof'

export type ProofReceiptCardProps = {
  /** Without a thread, the card shows its evidence but cannot verify or sign it. */
  taskId?: string
  turn: TaskTurn
  tools: ReturnType<typeof recentTools>
  assistantText?: string
  pullStatus?: Task['pullStatus']
  proofSummaryStatus?: NonNullable<Task['proofSummary']>['status']
  proofSummary?: Task['proofSummary']
  recordedChecks?: readonly RevisionCheckRecord[]
  rerunPolicy?: RevisionCheckRerunPolicy
  defaultExpanded?: boolean
}

export type ProofReceiptCardModel = {
  receipt: ProofOfDoneReceipt
  effectiveState: RevisionVerificationState
  checksPassed: number
  checksFailed: number
  claimsAudit: ReturnType<typeof verifyClaimsAgainstChecks> | null
}

/**
 * Derive honest proof receipt state for a single turn:
 * - Only revision-bound `recordedChecks` back claims in `verifyClaimsAgainstChecks` (never
 *   observed tool logs with synthesized revisions).
 * - A task-level `proofSummary` only applies when its revision matches this turn's checkpoint.
 * - An unpinned legacy `proofSummaryStatus` can surface `'failed'` or `'stale'`, never forge `'passed'`.
 */
export function buildProofReceiptCardModel({
  turn,
  tools,
  assistantText,
  pullStatus,
  proofSummaryStatus,
  proofSummary,
  recordedChecks,
  rerunPolicy,
}: Omit<ProofReceiptCardProps, 'defaultExpanded' | 'taskId'>): ProofReceiptCardModel | null {
  if (turn.status === 'running') return null

  const trustedRecorded = recordedChecks ?? []
  const receipt = buildProofOfDoneReceipt({ pullStatus }, turn, tools, trustedRecorded, {
    rerunPolicy,
  })

  let effectiveState: RevisionVerificationState = receipt.verificationState
  let checksPassed = receipt.checksPassed
  let checksFailed = receipt.checksFailed

  if (trustedRecorded.length === 0) {
    if (proofSummary) {
      const summaryRevision = proofSummary.revision?.trim() || undefined
      const turnRevision = receipt.revision
      if (summaryRevision && turnRevision && summaryRevision === turnRevision) {
        checksPassed = Math.max(checksPassed, proofSummary.checksPassed)
        checksFailed = Math.max(checksFailed, proofSummary.checksFailed)
        if (effectiveState === 'failed' || proofSummary.status === 'failed') {
          effectiveState = 'failed'
        } else if (proofSummary.status === 'stale') {
          effectiveState = 'stale'
        } else if (proofSummary.status === 'passed') {
          effectiveState = 'passed'
        }
      }
    } else if (proofSummaryStatus) {
      if (effectiveState === 'failed' || proofSummaryStatus === 'failed') {
        effectiveState = 'failed'
      } else if (effectiveState === 'stale' || proofSummaryStatus === 'stale') {
        effectiveState = 'stale'
      }
    }
  }

  let claimsAudit: ReturnType<typeof verifyClaimsAgainstChecks> | null = null
  if (assistantText) {
    const result = verifyClaimsAgainstChecks(assistantText, receipt.revision, trustedRecorded, {
      rerunPolicy,
    })
    if (result.claims.length > 0) {
      claimsAudit = result
    }
  }

  const hasEvidence =
    effectiveState !== 'missing' ||
    checksPassed > 0 ||
    checksFailed > 0 ||
    receipt.visualCaptures > 0 ||
    receipt.checks.length > 0 ||
    Boolean(receipt.failedChecks?.length) ||
    Boolean(claimsAudit?.claims.length)

  if (!hasEvidence) return null

  return {
    receipt,
    effectiveState,
    checksPassed,
    checksFailed,
    claimsAudit,
  }
}

export const ProofReceiptCard = memo(function ProofReceiptCard({
  taskId,
  turn,
  tools,
  assistantText,
  pullStatus,
  proofSummaryStatus,
  proofSummary,
  recordedChecks,
  rerunPolicy,
  defaultExpanded = false,
}: ProofReceiptCardProps) {
  const uiText = useInterfaceText()
  const [expanded, setExpanded] = useState(defaultExpanded)

  const model = useMemo(
    () =>
      buildProofReceiptCardModel({
        turn,
        tools,
        assistantText,
        pullStatus,
        proofSummaryStatus,
        proofSummary,
        recordedChecks,
        rerunPolicy,
      }),
    [
      turn,
      tools,
      assistantText,
      pullStatus,
      proofSummaryStatus,
      proofSummary,
      recordedChecks,
      rerunPolicy,
    ],
  )

  if (!model) return null

  const { receipt, effectiveState, checksPassed, checksFailed, claimsAudit } = model

  const StatusIcon =
    effectiveState === 'failed'
      ? XCircle
      : effectiveState === 'stale'
        ? AlertTriangle
        : effectiveState === 'passed'
          ? CheckCircle2
          : HelpCircle
  const statusTone =
    effectiveState === 'failed'
      ? 'text-destructive'
      : effectiveState === 'stale'
        ? 'text-status-warning'
        : effectiveState === 'passed'
          ? 'text-primary'
          : 'text-muted-foreground'
  const statusLabel =
    effectiveState === 'failed'
      ? uiText('Checks failed')
      : effectiveState === 'stale'
        ? uiText('Stale proof')
        : effectiveState === 'passed'
          ? uiText('Checks passed')
          : uiText('No recorded checks')

  const hasCountBadges = checksPassed > 0 || checksFailed > 0 || receipt.visualCaptures > 0
  const staleRevisionMismatch =
    effectiveState === 'stale' &&
    Boolean(receipt.verifiedRevision) &&
    Boolean(receipt.revision) &&
    receipt.verifiedRevision !== receipt.revision

  return (
    <div className="mt-0.5 text-xs">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md py-0.5 text-micro text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <StatusIcon className={`size-3 shrink-0 ${statusTone}`} aria-hidden />
        <span className={effectiveState === 'failed' ? 'font-medium text-destructive' : ''}>
          {statusLabel}
        </span>
        {hasCountBadges && (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <span>·</span>
            {checksPassed > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Terminal className="size-2.5" aria-hidden />
                {checksPassed}
              </span>
            )}
            {checksFailed > 0 && (
              <span className="inline-flex items-center gap-0.5 text-destructive">
                <XCircle className="size-2.5" aria-hidden />
                {checksFailed}
              </span>
            )}
            {receipt.visualCaptures > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Camera className="size-2.5" aria-hidden />
                {receipt.visualCaptures}
              </span>
            )}
          </span>
        )}
        {receipt.revision && (
          <span className="font-mono text-micro text-muted-foreground">
            {receipt.revision.slice(0, 7)}
          </span>
        )}
        {expanded ? (
          <ChevronDown className="size-3 shrink-0" aria-hidden />
        ) : (
          <ChevronRight className="size-3 shrink-0" aria-hidden />
        )}
      </button>
      {expanded && (
        <div className="mt-1 rounded-md border border-border/80 bg-card/80 px-2.5 py-2">
          {staleRevisionMismatch && (
            <p className="mb-1.5 text-micro text-status-warning">
              {`Last verified at ${receipt.verifiedRevision!.slice(0, 7)}, current revision is ${receipt.revision!.slice(0, 7)}`}
            </p>
          )}
          {claimsAudit && (
            <ul className="space-y-1 text-micro">
              {claimsAudit.claims.map((claim) => (
                <li key={claim.id} className="flex items-start gap-1.5" title={claim.reason}>
                  <span
                    className={
                      claim.verdict === 'backed'
                        ? 'text-primary'
                        : claim.verdict === 'contradicted'
                          ? 'text-destructive'
                          : 'text-muted-foreground'
                    }
                  >
                    {claim.verdict === 'backed'
                      ? '✓'
                      : claim.verdict === 'contradicted'
                        ? '✗'
                        : claim.verdict === 'stale'
                          ? '↻'
                          : '?'}
                  </span>
                  <span
                    className={
                      claim.verdict === 'backed'
                        ? 'underline decoration-primary underline-offset-2'
                        : claim.verdict === 'contradicted'
                          ? 'underline decoration-destructive underline-offset-2'
                          : 'underline decoration-dotted decoration-muted-foreground underline-offset-2'
                    }
                  >
                    {claim.sentence}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {receipt.checks.length > 0 && (
            <ul
              className={
                claimsAudit
                  ? 'mt-1.5 space-y-1 border-t border-border/70 pt-1.5 text-micro'
                  : 'space-y-1 text-micro'
              }
            >
              {receipt.checks.map((check) => {
                const glyph =
                  check.status === 'failed'
                    ? '✗'
                    : check.status === 'running'
                      ? '…'
                      : check.trusted
                        ? '✓'
                        : '•'
                const glyphTone =
                  check.status === 'failed'
                    ? 'text-destructive'
                    : check.trusted && check.status === 'passed'
                      ? 'text-primary'
                      : 'text-muted-foreground'
                const checkTitle = check.trusted
                  ? `${check.revision ? `${check.revision.slice(0, 7)} · ` : ''}${check.status}${check.exitCode !== undefined ? ` (exit ${check.exitCode})` : ''}`
                  : uiText('Observed command (not revision-verified)')
                return (
                  <li
                    key={check.id}
                    className="flex items-center gap-1.5 text-muted-foreground"
                    title={checkTitle}
                  >
                    <span className={glyphTone}>{glyph}</span>
                    <code className="truncate font-mono">{check.command}</code>
                    {!check.trusted && (
                      <span className="shrink-0 text-micro text-muted-foreground">
                        {uiText('unverified')}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {receipt.failedChecks && receipt.failedChecks.length > 0 && (
            <ul
              className={
                claimsAudit || receipt.checks.length > 0
                  ? 'mt-1.5 space-y-1 border-t border-border/70 pt-1.5 text-micro'
                  : 'space-y-1 text-micro'
              }
            >
              {receipt.failedChecks.map((name) => (
                <li key={name} className="flex items-center gap-1.5 text-destructive">
                  <span>✗</span>
                  <code className="truncate font-mono">{name}</code>
                </li>
              ))}
            </ul>
          )}
          {taskId && receipt.revision && <TurnProof taskId={taskId} treeOid={receipt.revision} />}
        </div>
      )}
    </div>
  )
})
