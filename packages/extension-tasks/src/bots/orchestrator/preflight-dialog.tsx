import { TriangleAlert } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dovo/studio-ui'
import type { OrchestratorPreflight } from './use-orchestrator'

/** Names what stops working before Orchestrator mode is saved. */
export function PreflightDialog({
  preflight,
  busy,
  onClose,
  onConfirm,
  onChangeHarness,
}: {
  preflight?: OrchestratorPreflight
  busy: boolean
  onClose: () => void
  onConfirm: () => void
  onChangeHarness?: () => void
}) {
  const uiText = useInterfaceText()
  const fixable = preflight?.warnings.some((warning) => warning.fixable)
  return (
    <Dialog open={!!preflight} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
        <DialogTitle className="shrink-0">
          {preflight?.compatible
            ? uiText('Turn on Orchestrator?')
            : uiText('This Bot cannot be an Orchestrator yet')}
        </DialogTitle>
        <DialogDescription className="shrink-0">
          {preflight?.compatible
            ? uiText(
                'These parts of the Bot pause while Orchestrator is on. They return when you turn it off.',
              )
            : uiText(
                'Its harness cannot enforce read-only mode. Choose a harness that can, then try again.',
              )}
        </DialogDescription>
        <ul
          className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1 text-xs"
          aria-label={uiText('Orchestrator warnings')}
        >
          {preflight?.warnings.map((warning) => (
            <li key={warning.code} className="flex items-start gap-2">
              <TriangleAlert
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-status-warning"
              />
              <span>{warning.message}</span>
            </li>
          ))}
        </ul>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {uiText('Cancel')}
          </Button>
          {fixable && onChangeHarness && (
            <Button variant="outline" disabled={busy} onClick={onChangeHarness}>
              {uiText('Choose another harness')}
            </Button>
          )}
          {preflight?.compatible && (
            <Button disabled={busy} onClick={onConfirm}>
              {uiText('Turn on Orchestrator')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
