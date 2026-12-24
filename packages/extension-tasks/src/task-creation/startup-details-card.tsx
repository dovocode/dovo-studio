import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

const STARTUP_DETAILS_STORAGE_KEY = 'dovo:startup-details-open'

export function useStartupDetailsOpen() {
  const [open, setOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    try {
      const stored = window.localStorage.getItem(STARTUP_DETAILS_STORAGE_KEY)
      if (stored === '1') return true
      if (stored === '0') return false
    } catch {
      // Storage unavailable.
    }
    return window.innerWidth >= 1024
  })
  const toggle = (next?: boolean) => {
    setOpen((current) => {
      const resolved = typeof next === 'boolean' ? next : !current
      try {
        window.localStorage.setItem(STARTUP_DETAILS_STORAGE_KEY, resolved ? '1' : '0')
      } catch {
        // Storage unavailable.
      }
      return resolved
    })
  }
  return [open, toggle] as const
}

export function StartupDetailsToggle({
  open,
  onToggle,
  disabled,
}: {
  open: boolean
  onToggle: () => void
  disabled?: boolean
}) {
  const uiText = useInterfaceText()
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={uiText('Thread setup details')}
      aria-pressed={open}
      title={open ? uiText('Hide thread setup details') : uiText('Show thread setup details')}
      disabled={disabled}
      onClick={onToggle}
      className={`h-7 gap-1.5 rounded-[var(--radius-control)] px-2 text-xs font-normal transition-colors ${
        open
          ? 'bg-accent/70 text-foreground'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
      }`}
    >
      <SlidersHorizontal className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">{uiText('Details')}</span>
    </Button>
  )
}
