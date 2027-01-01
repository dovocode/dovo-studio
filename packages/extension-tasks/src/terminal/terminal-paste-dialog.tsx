import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { normalizeSingleLinePaste } from '@dovo/protocol'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@dovo/studio-ui'
import type { PasteDestination, PasteWarning } from './terminal-paste'

const PREVIEW_LENGTH = 800

export interface PendingPaste extends PasteWarning {
  text: string
  /** The only destination this confirmation covers. */
  destination: PasteDestination
}

const descriptions = {
  'runs-lines': {
    single:
      'The active program has not turned on bracketed paste, so it can run each of these {value0} lines immediately.',
    broadcast:
      'These {value0} lines also go to {value1} other terminals. A program without bracketed paste can run each line immediately.',
  },
  large: {
    single: 'This paste has {value0} lines. Check the text before you send it.',
    broadcast:
      'This paste has {value0} lines and also goes to {value1} other terminals. Check the text before you send it.',
  },
}

export function TerminalPasteDialog({
  paste: { text, reason, lineCount, destination },
  skipConfirmation,
  onSkipConfirmation,
  onPaste,
  onClose,
}: {
  paste: PendingPaste
  skipConfirmation: boolean
  onSkipConfirmation: (skip: boolean) => void
  onPaste: (text: string) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const receiverCount = destination.receivers.length
  const paste = (value: string) => {
    onClose()
    onPaste(value)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        finalFocus="none"
        className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden"
      >
        <DialogTitle className="shrink-0">{uiText('Confirm multi-line paste')}</DialogTitle>
        <DialogDescription>
          {uiText(descriptions[reason][receiverCount > 0 ? 'broadcast' : 'single'], {
            value0: lineCount,
            value1: receiverCount,
          })}
        </DialogDescription>
        <pre
          tabIndex={0}
          aria-label={uiText('Text to paste')}
          className="min-h-0 max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-micro"
        >
          {text.slice(0, PREVIEW_LENGTH)}
          {text.length > PREVIEW_LENGTH ? '\n…' : ''}
        </pre>
        {receiverCount === 0 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox
              checked={skipConfirmation}
              onCheckedChange={(value) => onSkipConfirmation(value === true)}
            />
            {uiText('Do not ask again in this terminal')}
          </label>
        )}
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {uiText('Cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => paste(normalizeSingleLinePaste(text))}
          >
            {uiText('Paste as single line')}
          </Button>
          <Button type="button" onClick={() => paste(text)}>
            {uiText('Paste anyway')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
