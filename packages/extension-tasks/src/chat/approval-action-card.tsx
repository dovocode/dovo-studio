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
    className: 'border-status-warning/50 bg-status-warning/10 text-status-warning',
  },
  'external-send': {
    label: 'External send',
    className: 'border-status-warning/50 bg-status-warning/10 text-status-warning',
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
      className="space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-card p-3.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{formatted.summary}</span>
        <span
          className={`rounded-full border px-2 py-0.5 text-micro font-medium ${badge.className}`}
        >
          {badge.label}
        </span>
      </div>
      {formatted.rows.length > 0 && (
        <dl className="grid max-h-56 grid-cols-[minmax(96px,auto)_1fr] gap-x-3 gap-y-1.5 overflow-y-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/70 px-3 py-2 text-micro">
          {formatted.rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="break-words font-mono text-foreground">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!canPersist && (
        <p className="text-micro text-muted-foreground">
          High-risk action: always requires one-time approval and never inherits session grants.
        </p>
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border-hairline bg-card/95 pt-2.5 backdrop-blur">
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
      className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-border-hairline bg-card/80 px-3 py-1.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-foreground">Active session grants:</span>
        {grants.map((grant) => (
          <span
            key={grant.id}
            className="inline-flex items-center gap-1 rounded-full bg-control-bg px-2.5 py-0.5 text-micro text-foreground"
          >
            <span>{grant.label}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-5 rounded-full px-1.5 text-micro text-muted-foreground hover:text-foreground"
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
