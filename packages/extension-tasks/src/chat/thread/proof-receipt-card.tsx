import { memo, useMemo, useState } from 'react'
import { Camera, CheckCircle2, ChevronDown, ChevronRight, Terminal, XCircle } from 'lucide-react'
import {
  buildProofOfDoneReceipt,
  verifyClaimsAgainstChecks,
  type recentTools,
  type RevisionCheckRecord,
  type Task,
  type TaskTurn,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

export const ProofReceiptCard = memo(function ProofReceiptCard({
  turn,
  tools,
  assistantText,
  pullStatus,
  proofSummaryStatus,
}: {
  turn: TaskTurn
  tools: ReturnType<typeof recentTools>
  assistantText?: string
  pullStatus?: Task['pullStatus']
  proofSummaryStatus?: NonNullable<Task['proofSummary']>['status']
}) {
  const uiText = useInterfaceText()
  const [expanded, setExpanded] = useState(false)

  const receipt = useMemo(
    () => (turn.status === 'running' ? null : buildProofOfDoneReceipt({ pullStatus }, turn, tools)),
    [pullStatus, turn, tools],
  )
  const claimsAudit = useMemo(() => {
    if (!expanded || !receipt || !assistantText) return null
    const checks: RevisionCheckRecord[] = receipt.checks
      .filter((c) => c.status === 'passed' || c.status === 'failed')
      .map((c) => ({
        id: c.id,
        revision: c.revision ?? receipt.revision ?? '',
        command: c.command,
        status: c.status as 'passed' | 'failed',
        verifiedAt: turn.finishedAt ?? turn.startedAt,
      }))
      .filter((c) => !!c.revision)
    const result = verifyClaimsAgainstChecks(assistantText, receipt.revision, checks)
    return result.claims.length ? result : null
  }, [expanded, receipt, assistantText, turn.finishedAt, turn.startedAt])

  if (
    !receipt ||
    (receipt.checksPassed === 0 && receipt.checksFailed === 0 && receipt.visualCaptures === 0)
  )
    return null

  const StatusIcon = receipt.status === 'failed' ? XCircle : CheckCircle2
  const isStale = receipt.verificationState === 'stale' || proofSummaryStatus === 'stale'
  const statusTone =
    receipt.status === 'failed'
      ? 'text-destructive'
      : isStale
        ? 'text-status-warning'
        : 'text-primary'
  const statusLabel =
    receipt.status === 'failed'
      ? uiText('Checks failed')
      : isStale
        ? uiText('Stale proof')
        : uiText('Verified')

  const summaryParts: string[] = []
  if (receipt.checksPassed > 0) summaryParts.push(`${receipt.checksPassed} passed`)
  if (receipt.checksFailed > 0) summaryParts.push(`${receipt.checksFailed} failed`)
  if (receipt.visualCaptures > 0) summaryParts.push(`${receipt.visualCaptures} visual`)

  return (
    <div className="mt-0.5 text-xs">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md py-0.5 text-[0.6875rem] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <StatusIcon className={`size-3 shrink-0 ${statusTone}`} aria-hidden />
        <span className={receipt.status === 'failed' ? 'font-medium text-destructive' : ''}>
          {statusLabel}
        </span>
        {summaryParts.length > 0 && (
          <span className="inline-flex items-center gap-1 text-muted-foreground/90">
            <span>·</span>
            {receipt.checksPassed > 0 && (
              <span className="inline-flex items-center gap-0.5">
                <Terminal className="size-2.5" aria-hidden />
                {receipt.checksPassed}
              </span>
            )}
            {receipt.checksFailed > 0 && (
              <span className="inline-flex items-center gap-0.5 text-destructive">
                <XCircle className="size-2.5" aria-hidden />
                {receipt.checksFailed}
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
          <span className="font-mono text-[0.625rem] text-muted-foreground/80">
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
          {claimsAudit && (
            <ul className="space-y-1 text-[11px]">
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
                  ? 'mt-1.5 space-y-1 border-t border-border/70 pt-1.5 text-[11px]'
                  : 'space-y-1 text-[11px]'
              }
            >
              {receipt.checks.map((check) => (
                <li key={check.id} className="flex items-center gap-1.5 text-muted-foreground">
                  <span className={check.status === 'failed' ? 'text-destructive' : 'text-primary'}>
                    {check.status === 'failed' ? '✗' : '✓'}
                  </span>
                  <code className="truncate font-mono">{check.command}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
})
