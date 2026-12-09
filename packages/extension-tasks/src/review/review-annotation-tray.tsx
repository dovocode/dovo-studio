import { useState } from 'react'
import { MessageSquarePlus, Send, Sparkles, Trash2 } from 'lucide-react'
import {
  formatBatchedReviewAnnotations,
  type LineAttributionSpan,
  type ReviewAnnotation,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

export function ReviewAnnotationTray({
  annotations,
  showAiAttribution,
  onToggleAiAttribution,
  attributionSpans,
  onRemove,
  onClear,
  onSendBatch,
}: {
  annotations: readonly ReviewAnnotation[]
  showAiAttribution?: boolean
  onToggleAiAttribution?: (next: boolean) => void
  attributionSpans?: readonly LineAttributionSpan[]
  onRemove: (id: string) => void
  onClear: () => void
  onSendBatch: (promptText: string, annotations: readonly ReviewAnnotation[]) => void
}) {
  const uiText = useInterfaceText()
  const [sending, setSending] = useState(false)
  const drafts = annotations.filter((a) => a.status !== 'sent')
  const aiSpanCount = (attributionSpans ?? []).filter((s) => s.author === 'ai').length

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="size-3.5 text-primary" />
          <span className="font-semibold">
            {uiText('Review Tray')} ({drafts.length})
          </span>
          {onToggleAiAttribution && (
            <Button
              size="sm"
              variant={showAiAttribution ? 'default' : 'outline'}
              onClick={() => onToggleAiAttribution(!showAiAttribution)}
            >
              <Sparkles className="mr-1 size-3" />
              {uiText('AI attribution')}
              {aiSpanCount > 0 ? ` (${aiSpanCount})` : ''}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1">
          {drafts.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onClear}>
              {uiText('Clear')}
            </Button>
          )}
          <Button
            size="sm"
            disabled={drafts.length === 0 || sending}
            onClick={() => {
              setSending(true)
              try {
                onSendBatch(formatBatchedReviewAnnotations(drafts), drafts)
              } finally {
                setSending(false)
              }
            }}
          >
            <Send className="mr-1 size-3.5" />
            {uiText('Send batch to agent')}
          </Button>
        </div>
      </div>

      {drafts.length > 0 && (
        <div className="flex max-h-52 flex-col gap-1.5 overflow-y-auto">
          {drafts.map((ann) => (
            <div
              key={ann.id}
              className="flex items-start justify-between gap-2 rounded-md border border-border bg-muted/30 p-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                  <span>
                    {ann.path}:L{ann.startLine}
                    {ann.endLine > ann.startLine ? `-L${ann.endLine}` : ''}
                  </span>
                  {ann.status === 'stale' && (
                    <span className="rounded-[var(--dovo-radius-xs)] border border-status-warning-border bg-status-warning-soft px-1 text-status-warning">
                      {uiText('Line shifted')}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-foreground">{ann.note}</p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={uiText('Remove annotation')}
                onClick={() => onRemove(ann.id)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
