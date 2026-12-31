import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { responseSelectionReply } from '@dovo/protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Textarea,
} from '@dovo/studio-ui'
import { createComposerDraft } from '../composer/composer-draft'
import { ComposerDictation } from '../composer/composer-dictation'

export function QuoteSelection({
  taskId,
  messageId,
  text,
  onQuote,
  onClose,
}: {
  taskId: string
  messageId: string
  text: string
  onQuote: (reply: string) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const id = useId()
  const [selected, setSelected] = useState('')
  const [dictating, setDictating] = useState(false)
  const [comment] = useState(() => createComposerDraft('', () => {}))
  const value = useSyncExternalStore(
    comment.subscribe,
    () => comment.text,
    () => comment.text,
  )
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => () => comment.flush(), [comment])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden">
        <DialogTitle className="shrink-0">Quote selection</DialogTitle>
        <DialogDescription className="shrink-0">
          Select the text you want to quote.
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <Textarea
            aria-label="Response text"
            value={text}
            readOnly
            rows={6}
            className="resize-y text-sm"
            onSelect={({ currentTarget }) =>
              setSelected(text.slice(currentTarget.selectionStart, currentTarget.selectionEnd))
            }
          />
          <label htmlFor={id} className="block text-sm">
            Comment on selected text
          </label>
          <Textarea
            id={id}
            ref={input}
            value={value}
            rows={3}
            readOnly={dictating}
            onChange={(event) => comment.update(event.target.value)}
            className="resize-y text-sm"
          />
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <ComposerDictation
            taskId={taskId}
            controller={comment}
            input={input}
            transientId={id}
            disabled={!selected.trim()}
            onActive={setDictating}
          />
          <Button variant="outline" onClick={onClose}>
            {uiText('Cancel')}
          </Button>
          <Button
            disabled={!selected.trim() || dictating}
            onClick={() => {
              onQuote(responseSelectionReply(messageId, selected, comment.text))
              onClose()
            }}
          >
            Add quote to draft
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
