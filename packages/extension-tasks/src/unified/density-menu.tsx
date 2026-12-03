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
          className="absolute right-0 top-full z-50 mt-1 min-w-36 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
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
                className="flex w-full cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:bg-accent"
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
