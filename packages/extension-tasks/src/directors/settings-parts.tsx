import { useId, type ReactNode } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Textarea, Toggle } from '@dovo/studio-ui'

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 border-t border-border-hairline pt-3 first:border-t-0 first:pt-0"
    >
      <h3 id={id} className="text-xs font-semibold text-foreground">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function SettingToggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-medium text-foreground">{label}</p>
        <p className="text-micro text-muted-foreground">{description}</p>
      </div>
      <Toggle label={label} checked={checked} disabled={disabled} onChange={onChange} />
    </div>
  )
}

export function SettingText({
  label,
  hint,
  value,
  limit,
  rows = 3,
  placeholder,
  disabled = false,
  onChange,
}: {
  label: string
  hint?: string
  value: string
  limit: number
  rows?: number
  placeholder?: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-foreground">
          {label}
        </label>
        <span className="text-micro tabular-nums text-muted-foreground">
          {value.length}/{limit}
        </span>
      </div>
      <Textarea
        id={id}
        rows={rows}
        maxLength={limit}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value)}
        className="text-xs"
      />
      {hint && (
        <p id={`${id}-hint`} className="text-micro text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

export function SavedText({ children }: { children: string }) {
  return (
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-micro">
      {children}
    </pre>
  )
}

/** Someone saved a newer version during this edit. Both stay until the user picks one. */
export function SettingConflict({
  title,
  discardLabel,
  onDiscard,
  children,
}: {
  title: string
  discardLabel: string
  onDiscard: () => void
  children: ReactNode
}) {
  return (
    <div role="alert" className="space-y-1.5 rounded-lg border border-status-warning-border p-2.5">
      <p>{title}</p>
      {children}
      <Button type="button" size="sm" variant="outline" onClick={onDiscard}>
        {discardLabel}
      </Button>
    </div>
  )
}

/** `saved` lists what the computer holds now, one line for each setting of the form. */
export function SettingsConflict({
  saved,
  onDiscard,
}: {
  saved: readonly (string | undefined)[]
  onDiscard: () => void
}) {
  const uiText = useInterfaceText()
  return (
    <SettingConflict
      title={uiText('Latest saved changes · your draft is kept')}
      discardLabel={uiText('Discard and reload')}
      onDiscard={onDiscard}
    >
      <SavedText>{saved.filter(Boolean).join('\n') || uiText('None')}</SavedText>
    </SettingConflict>
  )
}
