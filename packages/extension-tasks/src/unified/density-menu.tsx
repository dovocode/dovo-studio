import { Check, Rows3 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

const DENSITIES = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'compact', label: 'Compact' },
  { id: 'comfortable', label: 'Comfortable' },
] as const

export function DensitySegmented({ label }: { label: string }) {
  const uiText = useInterfaceText()
  const preferences = useAppPreferences()
  const density = preferences.threadDensity ?? 'compact'
  return (
    <div className="px-1.5 pb-1.5 pt-1">
      <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium text-ink-secondary">
        <Rows3 size={12} className="shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-control-bg/50 p-0.5"
      >
        {DENSITIES.map((item) => {
          const selected = density === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => updateAppPreferences({ threadDensity: item.id })}
              className={`flex h-7 min-w-fit flex-auto items-center justify-center whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs outline-none transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus ${
                selected
                  ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                  : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary'
              }`}
            >
              {uiText(item.label)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function DensityMenu({ label }: { label: string }) {
  const uiText = useInterfaceText()
  const preferences = useAppPreferences()
  const density = preferences.threadDensity ?? 'compact'
  const activeLabel = uiText(DENSITIES.find((item) => item.id === density)?.label ?? 'Compact')
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative inline-flex">
      <Button
        size="icon"
        variant="ghost"
        className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${label}: ${activeLabel}`}
        onClick={() => setOpen((value) => !value)}
      >
        <Rows3 size={14} aria-hidden="true" />
      </Button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="studio-menu-surface absolute right-0 top-full z-50 mt-1.5 min-w-36 rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] p-1 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
        >
          {DENSITIES.map((item) => {
            const selected = density === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  updateAppPreferences({ threadDensity: item.id })
                  setOpen(false)
                }}
                className="flex w-full cursor-default items-center gap-2 rounded-[var(--radius-inner)] px-2 py-1.5 text-left text-xs text-ink-primary outline-none transition-colors duration-[var(--motion-instant)] hover:bg-control-active/65 focus-visible:bg-control-active/65"
              >
                <span className="flex size-3.5 items-center justify-center">
                  {selected && <Check size={12} aria-hidden="true" />}
                </span>
                <span>{uiText(item.label)}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
