import type { ActiveSessionGrant } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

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
