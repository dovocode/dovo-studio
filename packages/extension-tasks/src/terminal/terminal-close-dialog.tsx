import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription } from '@dovo/studio-ui'

/** Shared by pane, tab and keyboard close actions. Cancel is the initial focus target. */
export function TerminalCloseDialog({
  labels,
  onCancel,
  onConfirm,
}: {
  labels: readonly string[]
  onCancel: () => void
  onConfirm: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent finalFocus={'none'} className="flex max-h-[85dvh] flex-col overflow-hidden">
        <DialogTitle className="shrink-0">
          {labels.length === 1 ? 'Close terminal?' : `Close ${labels.length} terminal panes?`}
        </DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <DialogDescription>
            This terminates the shell and any running processes in {labels.join(', ')} and clears
            their terminal history. Hide the terminal instead to keep them running.
          </DialogDescription>
        </div>
        <div className="flex shrink-0 justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>
            {uiText('Cancel')}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            Close terminal{labels.length > 1 ? ' panes' : ''}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
