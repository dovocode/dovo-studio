import { ArrowLeftRight, Cpu, Terminal } from 'lucide-react'
import type { ThreadExecutionOwner, UsageRosterEntry } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

export function LiveUsageRosterPanel({
  entries,
  onActivateAccount,
  onAssignBackup,
}: {
  entries: readonly UsageRosterEntry[]
  onActivateAccount?: (accountId: string) => void
  onAssignBackup?: (accountId: string) => void
}) {
  const uiText = useInterfaceText()
  return (
    <section aria-label={uiText('Usage Roster')} className="flex flex-col gap-2 text-xs">
      <div className="flex items-center gap-1.5 font-semibold">
        <Cpu className="size-4 text-primary" />
        {uiText('Live Multi-Account Usage Roster')} ({entries.length})
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {entries.map((entry) => (
          <div
            key={entry.accountId}
            className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-foreground">
                {entry.provider} · {entry.label}
              </div>
              {entry.isActiveAccount && (
                <span className="rounded-full bg-primary/15 px-2 py-0.5 text-micro font-semibold text-primary">
                  {uiText('Active')}
                </span>
              )}
            </div>
            {entry.usedPercent !== undefined && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full origin-left bg-primary transition-transform motion-reduce:transition-none"
                  style={{
                    transform: `scaleX(${Math.min(1, Math.max(0, entry.usedPercent / 100))})`,
                  }}
                />
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-1 text-micro text-muted-foreground">
              <span>
                {entry.usedPercent !== undefined
                  ? `${Math.round(entry.usedPercent)}% used`
                  : 'API / unknown'}
                {entry.resetsAt ? ` · resets ${entry.resetsAt}` : ''}
              </span>
              <span>{entry.activeThreadCount} active</span>
            </div>
            <div className="flex flex-wrap gap-1 pt-1">
              {!entry.isActiveAccount && onActivateAccount && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onActivateAccount(entry.accountId)}
                >
                  {uiText('Use for next turn')}
                </Button>
              )}
              {!entry.isBotBackup && onAssignBackup && (
                <Button size="sm" variant="ghost" onClick={() => onAssignBackup(entry.accountId)}>
                  {uiText('Set as Bot backup')}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function ChatTerminalHandoffBanner({
  owner,
  computerName,
  onHandoffToTerminal,
  onOpenTerminal,
  onReturnToChat,
  disabled,
}: {
  owner: ThreadExecutionOwner
  computerName: string
  onHandoffToTerminal?: () => void
  onOpenTerminal?: (terminalId: string) => void
  onReturnToChat?: () => void
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  if (owner.kind === 'interactive-pty') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-status-warning-border bg-status-warning-soft px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <Terminal className="size-4 text-status-warning" />
          {uiText('Active in interactive terminal on {value0}', { value0: computerName })}
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenTerminal && (
            <Button size="sm" variant="outline" onClick={() => onOpenTerminal(owner.terminalId)}>
              {uiText('Open terminal')}
            </Button>
          )}
          {onReturnToChat && (
            <Button size="sm" disabled={disabled} onClick={onReturnToChat}>
              <ArrowLeftRight className="mr-1 size-3.5" />
              {uiText('Return to chat')}
            </Button>
          )}
        </div>
      </div>
    )
  }
  if (!onHandoffToTerminal) return null
  return (
    <Button size="sm" variant="ghost" disabled={disabled} onClick={onHandoffToTerminal}>
      <Terminal className="mr-1 size-3.5" />
      {uiText('Continue in terminal')}
    </Button>
  )
}
