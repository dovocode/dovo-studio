import { useState } from 'react'
import { X } from 'lucide-react'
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
    <section aria-label={uiText('Review Tray')} className="text-xs">
      <div className="flex flex-wrap items-center gap-1">
        <span className="font-medium">{uiText('Review Tray')}</span>
        <span className="px-1 tabular-nums text-ink-tertiary">{drafts.length}</span>
        {onToggleAiAttribution && (
          <button
            type="button"
            aria-pressed={!!showAiAttribution}
            className="studio-tool-row inline-flex h-7 items-center gap-1.5 px-2 text-ink-secondary transition-colors focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-ink-primary"
            onClick={() => onToggleAiAttribution(!showAiAttribution)}
          >
            {uiText('AI attribution')}
            {aiSpanCount > 0 && (
              <span className="tabular-nums text-ink-tertiary">{aiSpanCount}</span>
            )}
          </button>
        )}
        <div className="ml-auto flex items-center gap-1">
          {drafts.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
              onClick={onClear}
            >
              {uiText('Clear')}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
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
            {uiText('Send batch to agent')}
          </Button>
        </div>
      </div>

      {drafts.length > 0 && (
        <ul className="mt-1 max-h-52 divide-y divide-border-hairline overflow-y-auto">
          {drafts.map((ann) => (
            <li
              key={ann.id}
              className={`flex items-start justify-between gap-2 border-l-2 py-1.5 pl-3 ${
                ann.status === 'stale' ? 'border-l-status-warning' : 'border-l-border-hairline'
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="break-words text-ink-primary">{ann.note}</p>
                <p className="break-all font-mono text-micro text-ink-tertiary">
                  {ann.path}:L{ann.startLine}
                  {ann.endLine > ann.startLine ? `-L${ann.endLine}` : ''}
                  {ann.status === 'stale' && (
                    <span className="font-sans text-status-warning"> {uiText('Line shifted')}</span>
                  )}
                </p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 text-ink-tertiary hover:text-ink-primary"
                aria-label={uiText('Remove annotation')}
                onClick={() => onRemove(ann.id)}
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
