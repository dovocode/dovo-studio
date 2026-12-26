import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { OPEN_THREAD_INFO_POPUP_SELECTOR, ThreadInfoCard } from './thread-info-card'
import { ThreadInfoCustomization } from './thread-info-customization'
import { ThreadInfoContext, useThreadInfoContext } from './thread-info-context'

export function TaskProjectPanelRoot({
  open,
  onOpenChange,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const panelId = useId()
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    // A stable portal target retains the composer's unsaved settings when Info closes.
    const target = document.createElement('div')
    setContainer(target)
    return () => target.remove()
  }, [])
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Nested menus and dialogs own their first Escape.
      if (document.querySelector(OPEN_THREAD_INFO_POPUP_SELECTOR)) return
      event.preventDefault()
      if (document.getElementById(panelId)?.contains(document.activeElement))
        document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(panelId)}"]`)?.focus()
      onOpenChangeRef.current(false)
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [open, panelId])
  return (
    <ThreadInfoContext.Provider value={{ container, open, panelId }}>
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </ThreadInfoContext.Provider>
  )
}

/** Float context inside its conversation without resizing chat or the tools pane. */
export function ThreadInfoPanel({ children, title }: { children: ReactNode; title?: string }) {
  const context = useThreadInfoContext()
  const panel = useRef<HTMLElement>(null)
  const [maxHeight, setMaxHeight] = useState(480)
  const open = context?.open ?? true
  useLayoutEffect(() => {
    const element = panel.current
    const frame = element?.parentElement
    if (!frame || !open) return
    const composer = frame.querySelector<HTMLElement>('.studio-composer')
    const measure = () => {
      const rect = frame.getBoundingClientRect()
      const bottom = Math.min(
        rect.bottom - 16,
        composer ? composer.getBoundingClientRect().top - 12 : Infinity,
      )
      setMaxHeight(Math.max(0, Math.min(480, bottom - rect.top - element.offsetTop)))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    if (composer) observer.observe(composer)
    measure()
    return () => observer.disconnect()
  }, [open])
  return (
    <ThreadInfoCard
      ref={panel}
      id={context?.panelId}
      hidden={!open}
      title={title}
      placement="floating"
      headerActions={<ThreadInfoCustomization />}
      style={{
        top: 'calc(var(--studio-thread-pane-top, 0px) + 16px)',
        right: 16,
        maxHeight,
        maxWidth: 'calc(100% - 32px)',
      }}
    >
      <div className="studio-thread-info-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {children}
      </div>
    </ThreadInfoCard>
  )
}

export function ThreadInfoSettingsSlot({ visible }: { visible: boolean }) {
  const settings = useThreadInfoContext()
  const slot = useRef<HTMLDivElement>(null)
  const container = settings?.container
  useLayoutEffect(() => {
    const parent = slot.current
    if (!parent || !container) return
    parent.appendChild(container)
    return () => {
      if (container.parentNode === parent) container.remove()
    }
  }, [container])
  return settings ? <div ref={slot} hidden={!visible} /> : null
}
