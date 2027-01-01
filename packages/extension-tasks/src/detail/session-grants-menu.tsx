import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { Button, Popover, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'
import type { ActiveSessionGrant } from '@dovo/protocol'
import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { revokeSessionGrants, type RevokeFailures } from './session-grants'

/** Permissions this thread keeps without asking again, with a way to turn each one off. */
export function SessionGrantsMenu({
  grants,
  connected,
  request,
}: {
  grants: readonly ActiveSessionGrant[]
  connected: boolean
  request: WorkspaceContextValue['request']
}) {
  const uiText = useInterfaceText()
  const [revoking, setRevoking] = useState(false)
  const [failures, setFailures] = useState<RevokeFailures>({})
  const revoke = async (selected: readonly ActiveSessionGrant[]) => {
    if (!connected || revoking) return
    const retried = new Set(selected.map((grant) => grant.id))
    setRevoking(true)
    setFailures((current) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => !retried.has(id))),
    )
    const failed = await revokeSessionGrants(selected, (grantId) =>
      request('/api/approvals/session-grants/revoke', { grantId }, responses.ok),
    )
    setFailures((current) => ({ ...current, ...failed }))
    setRevoking(false)
  }
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-header-active-grants=""
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-status-warning/35 bg-status-warning/10 px-2 text-micro font-medium text-status-warning transition-colors hover:bg-status-warning/20"
          aria-label={uiText('Active session grants ({value0})', { value0: grants.length })}
        >
          <ShieldCheck size={12} aria-hidden="true" />
          <span className="tabular-nums">
            {grants.length === 1
              ? uiText('1 grant')
              : uiText('{value0} grants', { value0: grants.length })}
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 w-72 max-w-[calc(100vw-1rem)] space-y-2 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">{uiText('Active session grants')}</span>
          {grants.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-micro text-destructive hover:text-destructive"
              disabled={!connected || revoking}
              onClick={() => void revoke(grants)}
            >
              {uiText('Revoke all')}
            </Button>
          )}
        </div>
        <ul className="space-y-1.5">
          {grants.map((grant) => (
            <li
              key={grant.id}
              className="space-y-1 rounded-md border border-border-hairline bg-surface-inset/50 px-2 py-1"
            >
              <div className="flex items-center justify-between gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="min-w-0 truncate text-foreground">{grant.label}</span>
                  </TooltipTrigger>
                  <TooltipContent>{grant.label}</TooltipContent>
                </Tooltip>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 shrink-0 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                  aria-label={uiText('Turn off {value0}', { value0: grant.label })}
                  disabled={!connected || revoking}
                  onClick={() => void revoke([grant])}
                >
                  {uiText('Turn off')}
                </Button>
              </div>
              {failures[grant.id] && (
                <p role="alert" className="break-words text-destructive">
                  {uiText('Still active. {value0}', { value0: failures[grant.id] })}
                </p>
              )}
            </li>
          ))}
        </ul>
      </Popover.Content>
    </Popover.Root>
  )
}
