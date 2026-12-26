import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { GuestMessage, ThreadGuestShare } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/** Manage live guest thread share links and review guest proposed messages before sending to the agent. */
export function GuestSharePanel({
  shares,
  messages,
  onCreateShare,
  onRevokeShare,
  onDecideMessage,
}: {
  shares: readonly ThreadGuestShare[]
  messages: readonly GuestMessage[]
  onCreateShare: () => void
  onRevokeShare: (shareId: string) => void
  onDecideMessage: (messageId: string, decision: 'sent' | 'dismissed') => void
}) {
  const uiText = useInterfaceText()

  const pending = messages.filter((m) => m.status === 'pending')
  return (
    <section
      aria-label="Guest thread sharing"
      className="space-y-3 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-medium text-foreground">Live guest sharing</h3>
          <p className="text-micro text-muted-foreground">
            Share this thread temporarily (24h TTL). Guest messages require your approval before
            reaching the agent.
          </p>
        </div>
        <Button type="button" size="sm" onClick={onCreateShare}>
          Create link
        </Button>
      </div>

      {shares.length > 0 && (
        <ul className="space-y-1.5">
          {shares.map((share) => (
            <li
              key={share.id}
              className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">
                  {share.label || 'Guest share link'}
                </div>
                <div className="truncate font-mono text-micro text-muted-foreground">
                  {share.revokedAt ? 'Revoked' : `Expires ${share.expiresAt}`} ·{' '}
                  {share.pendingCount} pending
                </div>
              </div>
              {!share.revokedAt && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onRevokeShare(share.id)}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {pending.length > 0 && (
        <div className="space-y-2 border-t border-border pt-2">
          <div className="font-medium text-foreground">
            Pending guest proposals ({pending.length})
          </div>
          {pending.map((msg) => (
            <div key={msg.id} className="space-y-1.5 rounded border border-border bg-muted/20 p-2">
              <div className="font-medium text-foreground">{msg.guestName}</div>
              <p className="whitespace-pre-wrap text-foreground">{msg.text}</p>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => onDecideMessage(msg.id, 'sent')}>
                  Approve & send
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onDecideMessage(msg.id, 'dismissed')}
                >
                  {uiText('Dismiss')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
