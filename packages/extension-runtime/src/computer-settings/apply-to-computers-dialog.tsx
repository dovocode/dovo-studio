import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogTitle } from '@dovo/studio-ui'
import { useState } from 'react'
import { errorText } from '../error-text'
import {
  applyChanges,
  pendingChanges,
  undoOf,
  type ApplyReceipt,
  type ComputerChange,
  type ComputerValue,
} from './apply-to-computers'

/** Shows which computers change before anything is written. Each change can be undone here. */
export function ApplyToComputersDialog({
  label,
  values,
  describe,
  write,
  onClose,
}: {
  label: string
  values: readonly ComputerValue[]
  describe: (value: unknown) => string
  write: (change: ComputerChange) => Promise<unknown>
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [receipt, setReceipt] = useState<ApplyReceipt>()
  const [undone, setUndone] = useState<ReadonlySet<string>>(new Set())
  const [undoErrors, setUndoErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const changes = pendingChanges(values)
  const selected = changes.filter((change) => !skipped.has(change.id))
  const apply = async () => {
    setBusy(true)
    setReceipt(await applyChanges(selected, write))
    setBusy(false)
  }
  const undo = async (change: ComputerChange) => {
    setBusy(true)
    try {
      await write(undoOf(change))
      setUndone((current) => new Set([...current, change.id]))
      setUndoErrors(({ [change.id]: _cleared, ...rest }) => rest)
    } catch (cause) {
      setUndoErrors((current) => ({ ...current, [change.id]: errorText(cause) }))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (id: string, include: boolean) =>
    setSkipped((current) => {
      const others = [...current].filter((entry) => entry !== id)
      return new Set(include ? others : [...others, id])
    })
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-w-lg flex-col overflow-hidden">
        <DialogTitle>{uiText('Apply “{value0}” to every computer', { value0: label })}</DialogTitle>
        <p className="text-xs text-muted-foreground">
          {receipt
            ? uiText('Each computer saved its own change.')
            : changes.length
              ? uiText('Check which computers change. Nothing is saved until you apply.')
              : uiText('No connected computer needs this change.')}
        </p>
        <ul
          aria-label={uiText('Computers')}
          className="min-h-0 flex-1 divide-y divide-border-hairline overflow-y-auto rounded-[var(--radius-card)] border border-border-hairline"
        >
          {values.map((value) => {
            const change = changes.find((entry) => entry.id === value.id)
            const isSelected = !receipt && !!change && !skipped.has(value.id)
            const applied = receipt?.applied.some((entry) => entry.id === value.id)
            const failure =
              receipt?.failed.find((entry) => entry.id === value.id)?.error ?? undoErrors[value.id]
            return (
              <li
                key={value.id}
                className={`flex items-start gap-3 px-3 py-2.5 text-xs ${isSelected ? 'studio-nav-selected rounded-none' : ''}`}
              >
                {!receipt && (
                  <Checkbox
                    className="mt-0.5"
                    aria-label={uiText('Change {value0}', { value0: value.name })}
                    checked={isSelected}
                    disabled={!change || busy}
                    onCheckedChange={(checked) => toggle(value.id, checked === true)}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{value.name}</p>
                  <p className="mt-0.5 break-words text-muted-foreground [overflow-wrap:anywhere]">
                    {value.status === 'unavailable'
                      ? uiText(value.reason)
                      : change
                        ? `${describe(change.current)} → ${describe(change.next)}`
                        : uiText('Already {value0}', { value0: describe(value.current) })}
                  </p>
                  {failure && (
                    <p role="alert" className="mt-1 text-destructive">
                      {failure}
                    </p>
                  )}
                </div>
                {applied && change && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant="secondary">
                      {undone.has(value.id) ? uiText('Restored') : uiText('Updated')}
                    </Badge>
                    {!undone.has(value.id) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        aria-label={uiText('Undo on {value0}', { value0: value.name })}
                        onClick={() => void undo(change)}
                      >
                        {uiText('Undo')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {receipt || !changes.length ? uiText('Close') : uiText('Cancel')}
          </Button>
          {!receipt && !!changes.length && (
            <Button disabled={busy || !selected.length} onClick={() => void apply()}>
              {busy
                ? uiText('Applying…')
                : selected.length === 1
                  ? uiText('Apply to 1 computer')
                  : uiText('Apply to {value0} computers', { value0: selected.length })}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
