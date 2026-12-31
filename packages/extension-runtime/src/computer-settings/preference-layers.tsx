import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Popover } from '@dovo/studio-ui'
import { Check, Layers } from 'lucide-react'
import { useState } from 'react'
import { ApplyToComputersDialog } from './apply-to-computers-dialog'
import { preferenceValue, preferenceValueLabel, type PreferenceField } from './computer-preferences'
import {
  preferenceComputerValue,
  useComputerPreferences,
  type PreferencesByComputer,
} from './use-computer-preferences'

/** Shows one computer setting on every paired computer and copies it from here to the others. */
export function PreferenceLayers({ field, label }: { field: PreferenceField; label: string }) {
  const uiText = useInterfaceText()
  const { computers, activeRuntimeId, readAll, write } = useComputerPreferences()
  const [open, setOpen] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [stored, setStored] = useState<PreferencesByComputer>()
  if (computers.length < 2) return null
  const describe = (value: unknown) => uiText(preferenceValueLabel(field, value))
  const edited = activeRuntimeId ? stored?.[activeRuntimeId] : undefined
  const value = edited && !('error' in edited) ? preferenceValue(edited, field) : undefined
  const change = (next: boolean) => {
    setOpen(next)
    if (!next) return
    setStored(undefined)
    void readAll().then(setStored)
  }
  return (
    <>
      <Popover.Root open={open} onOpenChange={change}>
        <Popover.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="size-6 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
            title={uiText('Compare computers')}
            aria-label={uiText('Compare {value0} on every computer', { value0: label })}
          >
            <Layers className="size-3.5" aria-hidden="true" />
          </Button>
        </Popover.Trigger>
        <Popover.Content
          sideOffset={6}
          align="start"
          className="studio-menu-surface z-50 max-h-[min(30rem,var(--available-height))] w-80 max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline p-3 text-xs text-popover-foreground"
        >
          <p className="font-semibold">{label}</p>
          <p className="mt-1 text-muted-foreground">
            {uiText('Each computer keeps its own value.')}
          </p>
          <ul className="my-3 divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-control)] border border-border-hairline">
            {computers.map(({ profile, name, connected }) => {
              const editing = profile.id === activeRuntimeId
              const row = preferenceComputerValue(
                { id: profile.id, name },
                stored?.[profile.id],
                field,
                value,
              )
              return (
                <li
                  key={profile.id}
                  className={`flex items-start gap-2 px-2.5 py-1.5 ${editing ? 'studio-nav-selected rounded-none' : ''}`}
                >
                  <span className="mt-0.5 w-3 shrink-0">
                    {editing && <Check aria-hidden className="size-3 text-primary" />}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    {name}
                    {editing ? uiText(' · editing') : ''}
                  </span>
                  <span className="max-w-32 text-right break-words text-muted-foreground">
                    {connected && !stored
                      ? uiText('Loading…')
                      : row.status === 'ready'
                        ? describe(row.current)
                        : uiText(row.reason)}
                  </span>
                </li>
              )
            })}
          </ul>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={value === undefined}
            onClick={() => {
              setOpen(false)
              setPreviewing(true)
            }}
          >
            {uiText('Apply to every computer…')}
          </Button>
        </Popover.Content>
      </Popover.Root>
      {previewing && (
        <ApplyToComputersDialog
          label={label}
          values={computers
            .filter(({ profile }) => profile.id !== activeRuntimeId)
            .map(({ profile, name }) =>
              preferenceComputerValue({ id: profile.id, name }, stored?.[profile.id], field, value),
            )}
          describe={describe}
          write={(next) => write(field, next)}
          onClose={() => setPreviewing(false)}
        />
      )}
    </>
  )
}
