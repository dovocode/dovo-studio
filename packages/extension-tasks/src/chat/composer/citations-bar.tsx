import type { MessageCitation, ReplyToReference } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

/** Compact removable chips shown above the composer when replying to or citing earlier text. */
export function ComposerCitationsBar({
  replyTo,
  citations,
  onRemoveReplyTo,
  onRemoveCitation,
  onJumpToMessage,
}: {
  replyTo?: ReplyToReference
  citations: readonly MessageCitation[]
  onRemoveReplyTo?: () => void
  onRemoveCitation?: (id: string) => void
  onJumpToMessage?: (messageId: string) => void
}) {
  if (!replyTo && !citations.length) return null

  return (
    <div
      aria-label="Quoted references"
      className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-3 py-1.5 text-xs"
    >
      {replyTo && (
        <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-0.5">
          <button
            type="button"
            className="truncate text-left text-muted-foreground hover:text-foreground"
            onClick={() => onJumpToMessage?.(replyTo.messageId)}
            title="Jump to replied response"
          >
            Replying: “{replyTo.excerpt.slice(0, 72)}
            {replyTo.excerpt.length > 72 ? '…' : ''}”
          </button>
          {onRemoveReplyTo && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-5 w-5 p-0"
              aria-label="Remove reply reference"
              onClick={onRemoveReplyTo}
            >
              ×
            </Button>
          )}
        </span>
      )}
      {citations.map((citation) => (
        <span
          key={citation.id}
          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-0.5"
        >
          <button
            type="button"
            className="truncate text-left text-muted-foreground hover:text-foreground"
            onClick={() => onJumpToMessage?.(citation.sourceMessageId)}
            title={`Jump to ${citation.sourceKind === 'plan' ? 'proposed plan' : 'response'}`}
          >
            {citation.sourceKind === 'plan' ? 'Plan' : 'Quote'}: “{citation.quote.slice(0, 72)}
            {citation.quote.length > 72 ? '…' : ''}”
          </button>
          {onRemoveCitation && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-5 w-5 p-0"
              aria-label="Remove citation"
              onClick={() => onRemoveCitation(citation.id)}
            >
              ×
            </Button>
          )}
        </span>
      ))}
    </div>
  )
}
