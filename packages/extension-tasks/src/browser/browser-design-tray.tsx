import { useState } from 'react'
import { Brush, Crosshair, Send, Trash2 } from 'lucide-react'
import {
  formatAnnotationTrayDraft,
  type BrowserAnnotationItem,
  type BrowserElementSnapshot,
  type DesignModeElement,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Input } from '@dovo/studio-ui'

export function BrowserDesignAnnotationTray({
  snapshot,
  items,
  mode,
  onModeChange,
  onUpdateNote,
  onRemoveItem,
  onClear,
  onSendBatch,
}: {
  snapshot?: BrowserElementSnapshot
  items: readonly BrowserAnnotationItem[]
  mode: 'off' | 'grab' | 'draw'
  onModeChange: (mode: 'off' | 'grab' | 'draw') => void
  onUpdateNote: (id: string, note: string) => void
  onRemoveItem: (id: string) => void
  onClear: () => void
  onSendBatch: (draftText: string, items: readonly BrowserAnnotationItem[]) => void
}) {
  const uiText = useInterfaceText()
  const [sending, setSending] = useState(false)

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant={mode === 'grab' ? 'default' : 'outline'}
            onClick={() => onModeChange(mode === 'grab' ? 'off' : 'grab')}
          >
            <Crosshair className="mr-1 size-3.5" />
            {uiText('Grab element')}
          </Button>
          <Button
            size="sm"
            variant={mode === 'draw' ? 'default' : 'outline'}
            onClick={() => onModeChange(mode === 'draw' ? 'off' : 'draw')}
          >
            <Brush className="mr-1 size-3.5" />
            {uiText('Draw on screenshot')}
          </Button>
        </div>
        <div className="flex items-center gap-1">
          {items.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onClear}>
              {uiText('Clear')}
            </Button>
          )}
          <Button
            size="sm"
            disabled={!snapshot || items.length === 0 || sending}
            onClick={() => {
              if (!snapshot) return
              setSending(true)
              try {
                onSendBatch(formatAnnotationTrayDraft(snapshot, items), items)
              } finally {
                setSending(false)
              }
            }}
          >
            <Send className="mr-1 size-3.5" />
            {uiText('Send tray')} ({items.length})
          </Button>
        </div>
      </div>

      {items.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {items.map((item, idx) => (
            <div
              key={item.id}
              className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-2"
            >
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-micro font-bold text-primary-foreground">
                {idx + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                {item.kind === 'element' ? (
                  <ElementSummary element={item.element} />
                ) : (
                  <div className="font-medium text-foreground">
                    {uiText('Screenshot drawing')} ({item.strokes.length})
                  </div>
                )}
                <Input
                  value={item.note}
                  onChange={(e) => onUpdateNote(item.id, e.target.value)}
                  aria-label={uiText('Feedback note')}
                  placeholder={uiText('Add feedback note…')}
                  className="h-7 text-xs"
                />
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={uiText('Remove annotation')}
                onClick={() => onRemoveItem(item.id)}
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

function ElementSummary({ element }: { element: DesignModeElement }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <code className="rounded bg-muted px-1 py-0.5 text-micro">{element.selector}</code>
      {element.sourceLocation && (
        <span className="text-micro text-primary">
          {element.sourceLocation.componentName ? `<${element.sourceLocation.componentName}> ` : ''}
          {element.sourceLocation.file}:{element.sourceLocation.line}
        </span>
      )}
    </div>
  )
}
