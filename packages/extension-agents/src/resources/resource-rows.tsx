import type { SettingsScope } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, SettingSource, Switch, type SettingOrigin } from '@dovo/studio-ui'
import { Pencil, Trash2, Undo2 } from 'lucide-react'
import { useId, type ReactNode } from 'react'

export function ResourceSection({
  title,
  description,
  actions,
  empty,
  children,
}: {
  title: string
  description: string
  actions: ReactNode
  empty?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/20 px-5 py-2">
        <h3 id={id} className="text-xs font-medium text-muted-foreground">
          {title}
        </h3>
        <div className="flex flex-wrap items-center gap-1.5">{actions}</div>
      </div>
      <p className="border-t border-border/50 px-5 py-2.5 text-xs leading-relaxed text-muted-foreground">
        {description}
      </p>
      {empty && (
        <p className="border-t border-border/50 px-5 py-3 text-xs text-muted-foreground">{empty}</p>
      )}
      {children}
    </section>
  )
}

export function ResourceRow({
  kind,
  name,
  meta,
  detail,
  mono = false,
  enabled,
  source,
  label = name,
  overrides,
  disabled,
  onToggle,
  onEdit,
  onRemove,
}: {
  kind: string
  name: string
  meta?: string
  detail: string
  mono?: boolean
  enabled: boolean
  source?: SettingsScope
  /** Names the row for assistive technology when several rows share one name. */
  label?: string
  overrides: boolean
  disabled: boolean
  onToggle: (checked: boolean) => void
  onEdit: () => void
  onRemove: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <div className="flex items-center gap-3 border-t border-border/50 px-5 py-3">
      <Switch
        aria-label={`Enable ${kind} ${label}`}
        checked={enabled}
        disabled={disabled}
        onCheckedChange={onToggle}
      />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">
          {name}
          {meta && <span className="text-xs text-muted-foreground"> · {meta}</span>}
        </p>
        <p
          className={`line-clamp-2 break-words text-xs text-muted-foreground ${mono ? 'font-mono' : ''}`}
        >
          {detail}
        </p>
        {source && (
          <div className="mt-1.5">
            <SettingSource label={label} origin={{ source, overridden: true }} />
          </div>
        )}
      </div>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Edit ${kind} ${label}`}
        title={uiText('Edit')}
        disabled={disabled}
        onClick={onEdit}
      >
        <Pencil className="size-3.5" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={overrides ? `Reset ${kind} ${label} to inherited` : `Remove ${kind} ${label}`}
        title={overrides ? 'Reset to the inherited definition' : `Remove ${kind}`}
        disabled={disabled}
        onClick={onRemove}
      >
        {overrides ? <Undo2 className="size-3.5" /> : <Trash2 className="size-3.5" />}
      </Button>
    </div>
  )
}

export function InheritedRow({
  kind,
  name,
  meta,
  detail,
  mono = false,
  enabled,
  source,
  disabled,
  onOverride,
}: {
  kind: string
  name: string
  meta?: string
  detail: string
  mono?: boolean
  enabled: boolean
  source: SettingOrigin['source']
  disabled: boolean
  onOverride: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <div className="flex items-center gap-3 border-t border-border/50 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm text-muted-foreground">
          {name}
          {meta && <span className="text-xs"> · {meta}</span>}
          {!enabled && <span className="text-xs"> · Off</span>}
        </p>
        <p
          className={`line-clamp-2 break-words text-xs text-muted-foreground ${mono ? 'font-mono' : ''}`}
        >
          {detail}
        </p>
        <div className="mt-1.5">
          <SettingSource label={name} origin={{ source, overridden: false }} />
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Override ${kind} ${name}`}
        title="Copy to this level so you can change it here"
        disabled={disabled}
        onClick={onOverride}
      >
        {uiText('Override')}
      </Button>
    </div>
  )
}
