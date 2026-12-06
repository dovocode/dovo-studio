import { useMemo, useState } from 'react'
import { Camera, CheckCircle2, ChevronDown, ChevronRight, Terminal, XCircle } from 'lucide-react'
import {
  buildProofOfDoneReceipt,
  verifyClaimsAgainstChecks,
  type recentTools,
  type RevisionCheckRecord,
  type TaskTurn,
} from '@dovo/protocol'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

export function ProofReceiptCard({
  taskId,
  turn,
  tools,
}: {
  taskId: string
  turn: TaskTurn
  tools: ReturnType<typeof recentTools>
}) {
  const uiText = useInterfaceText()
  const { workspace } = useWorkspace()
  const [expanded, setExpanded] = useState(false)

  const task = (workspace?.tasks ?? []).find((entry) => entry.id === taskId)
  const receipt = useMemo(
    () => buildProofOfDoneReceipt({ pullStatus: task?.pullStatus }, turn, tools),
    [task?.pullStatus, turn, tools],
  )
  const claimsAudit = useMemo(() => {
    const assistantMsg = task?.messages?.find((m) => m.id === turn.assistantId)
    if (!assistantMsg?.text) return null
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
    const result = verifyClaimsAgainstChecks(assistantMsg.text, receipt.revision, checks)
    return result.claims.length ? result : null
  }, [
    task?.messages,
    turn.assistantId,
    turn.finishedAt,
    turn.startedAt,
    receipt.checks,
    receipt.revision,
  ])

  if (
    turn.status === 'running' ||
    (receipt.checksPassed === 0 && receipt.checksFailed === 0 && receipt.visualCaptures === 0)
  )
    return null

  const StatusIcon = receipt.status === 'failed' ? XCircle : CheckCircle2
  const isStale = receipt.verificationState === 'stale' || task?.proofSummary?.status === 'stale'
  const statusTone =
    receipt.status === 'failed'
      ? 'text-[var(--studio-danger)]'
      : isStale
        ? 'text-amber-500'
        : 'text-[var(--studio-accent)]'
  const statusLabel =
    receipt.status === 'failed'
      ? uiText('Checks failed')
      : isStale
        ? uiText('Stale proof')
        : uiText('Verified')

  return (
    <div className="mt-1 rounded-md border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-2.5 py-1.5 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--studio-text)]">
          <StatusIcon className={`h-3.5 w-3.5 shrink-0 ${statusTone}`} />
          <span>{statusLabel}</span>
          {receipt.revision && (
            <span className="font-mono text-[11px] font-normal text-[var(--studio-muted)]">
              {receipt.revision.slice(0, 7)}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--studio-muted)]">
          {receipt.checksPassed > 0 && (
            <span className="inline-flex items-center gap-1">
              <Terminal className="h-3 w-3" />
              {receipt.checksPassed}
            </span>
          )}
          {receipt.checksFailed > 0 && (
            <span className="inline-flex items-center gap-1 text-[var(--studio-danger)]">
              <XCircle className="h-3 w-3" />
              {receipt.checksFailed}
            </span>
          )}
          {receipt.visualCaptures > 0 && (
            <span className="inline-flex items-center gap-1">
              <Camera className="h-3 w-3" />
              {receipt.visualCaptures}
            </span>
          )}
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </span>
      </button>
      {expanded && claimsAudit && (
        <ul className="mt-1.5 space-y-1 border-t border-[var(--studio-border)] pt-1.5 text-[11px]">
          {claimsAudit.claims.map((claim) => (
            <li key={claim.id} className="flex items-start gap-1.5" title={claim.reason}>
              <span
                className={
                  claim.verdict === 'backed'
                    ? 'text-[var(--studio-accent)]'
                    : claim.verdict === 'contradicted'
                      ? 'text-[var(--studio-danger)]'
                      : 'text-[var(--studio-muted)]'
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
                    ? 'underline decoration-[var(--studio-accent)] underline-offset-2'
                    : claim.verdict === 'contradicted'
                      ? 'underline decoration-[var(--studio-danger)] underline-offset-2'
                      : 'underline decoration-dotted decoration-[var(--studio-muted)] underline-offset-2'
                }
              >
                {claim.sentence}
              </span>
            </li>
          ))}
        </ul>
      )}
      {expanded && receipt.checks.length > 0 && (
        <ul className="mt-1.5 space-y-1 border-t border-[var(--studio-border)] pt-1.5 text-[11px]">
          {receipt.checks.map((check) => (
            <li key={check.id} className="flex items-center gap-1.5 text-[var(--studio-muted)]">
              <span
                className={
                  check.status === 'failed'
                    ? 'text-[var(--studio-danger)]'
                    : 'text-[var(--studio-accent)]'
                }
              >
                {check.status === 'failed' ? '✗' : '✓'}
              </span>
              <code className="truncate font-mono">{check.command}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
