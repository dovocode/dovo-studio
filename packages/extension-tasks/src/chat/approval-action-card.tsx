import {
  allowsPersistentGrant,
  formatHumanReadableApproval,
  type ActiveSessionGrant,
  type ApprovalActionKind,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

const KIND_STYLES: Record<ApprovalActionKind, { label: string; className: string }> = {
  payment: {
    label: 'Payment',
    className: 'border-destructive/50 bg-destructive/10 text-destructive',
  },
  credentials: {
    label: 'Credentials',
    className: 'border-destructive/50 bg-destructive/10 text-destructive',
  },
  delete: {
    label: 'Destructive',
    className: 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-300',
  },
  'external-send': {
    label: 'External send',
    className: 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-300',
  },
  ordinary: {
    label: 'Standard',
    className: 'border-border bg-muted/40 text-muted-foreground',
  },
}

/** Human-readable approval card showing structured key/value rows and semantic action-kind guardrails. */
export function ApprovalActionCard({
  toolName,
  args,
  buttonLabel,
  urlPath,
  httpMethod,
  onAllowOnce,
  onAllowSession,
  onDeny,
}: {
  toolName: string
  args?: Record<string, unknown>
  buttonLabel?: string
  urlPath?: string
  httpMethod?: string
  onAllowOnce: () => void
  onAllowSession?: () => void
  onDeny: () => void
}) {
  const formatted = formatHumanReadableApproval(toolName, args, {
    buttonLabel,
    urlPath,
    httpMethod,
  })
  const badge = KIND_STYLES[formatted.actionKind]
  const canPersist = allowsPersistentGrant(formatted.actionKind)

  return (
    <section
      aria-label="Action approval"
      className="space-y-2.5 rounded-lg border border-border bg-card p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{formatted.summary}</span>
        <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${badge.className}`}>
          {badge.label}
        </span>
      </div>
      {formatted.rows.length > 0 && (
        <dl className="grid max-h-56 grid-cols-[minmax(96px,auto)_1fr] gap-x-3 gap-y-1 overflow-y-auto pr-1 text-[11px]">
          {formatted.rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="break-words font-mono text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!canPersist && (
        <p className="text-[11px] text-muted-foreground">
          High-risk action: always requires one-time approval and never inherits session grants.
        </p>
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border/60 bg-card/95 pt-2 backdrop-blur">
        <Button type="button" size="sm" onClick={onAllowOnce}>
          Allow once
        </Button>
        {canPersist && onAllowSession && (
          <Button type="button" size="sm" variant="outline" onClick={onAllowSession}>
            Allow for session
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onDeny}>
          Deny
        </Button>
      </div>
    </section>
  )
}

/** Reversible banner showing active per-thread session grants with one-click Turn off. */
export function ActiveSessionGrantsBanner({
  grants,
  onRevoke,
}: {
  grants: readonly ActiveSessionGrant[]
  onRevoke: (grantId: string) => void
}) {
  if (!grants.length) return null
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-1.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-foreground">Active session grants:</span>
        {grants.map((grant) => (
          <span
            key={grant.id}
            className="inline-flex items-center gap-1.5 rounded border border-border bg-background px-2 py-0.5 text-[11px]"
          >
            <span>{grant.label}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-5 px-1 text-[11px]"
              onClick={() => onRevoke(grant.id)}
            >
              Turn off
            </Button>
          </span>
        ))}
      </div>
    </div>
  )
}
