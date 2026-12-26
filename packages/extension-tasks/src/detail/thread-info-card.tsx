import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode, type Ref } from 'react'
import { X } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

export const OPEN_THREAD_INFO_POPUP_SELECTOR =
  '[role="menu"][data-open], [role="dialog"][data-open], [role="listbox"][data-open]'

/** Shared elevated card shell for Thread info on both start-thread and active threads. */
export function ThreadInfoCard({
  ref,
  id,
  hidden,
  title,
  placement = 'floating',
  headerActions,
  onClose,
  inert,
  style,
  className,
  children,
}: {
  ref?: Ref<HTMLElement>
  id?: string
  hidden?: boolean
  title?: string
  placement?: 'floating' | 'inline'
  headerActions?: ReactNode
  onClose?: () => void
  inert?: boolean
  style?: CSSProperties
  className?: string
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  const localRef = useRef<HTMLElement | null>(null)
  const setRef = (node: HTMLElement | null) => {
    localRef.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }
  const closePanel = useCallback(() => {
    if (placement === 'inline') {
      localRef.current?.parentElement
        ?.querySelector<HTMLButtonElement>('.startup-info-toggle')
        ?.focus()
    }
    onClose?.()
  }, [placement, onClose])
  useEffect(() => {
    if (placement !== 'inline' || !onClose) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector(OPEN_THREAD_INFO_POPUP_SELECTOR)) return
      if (!localRef.current?.contains(document.activeElement)) return
      event.preventDefault()
      closePanel()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [placement, onClose, closePanel])
  return (
    <aside
      ref={setRef}
      id={id}
      hidden={hidden}
      aria-label={uiText('Thread info')}
      aria-description={title}
      inert={inert || undefined}
      style={style}
      className={[
        'studio-thread-info-panel flex min-h-0 min-w-0 flex-col overflow-hidden outline-none',
        placement === 'inline'
          ? 'studio-thread-info-panel--inline text-left text-xs'
          : 'studio-thread-info-panel--floating absolute z-30 w-88',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <header className="studio-thread-info-header flex shrink-0 items-center justify-between gap-2 px-4 py-2">
        <h2
          className="min-w-0 truncate text-xs font-semibold tracking-tight text-foreground"
          title={title}
        >
          {uiText('Thread info')}
        </h2>
        {(headerActions || onClose) && (
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            {onClose && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={uiText('Close thread info')}
                onClick={closePanel}
                className="size-6 rounded-[var(--radius-control)] p-0 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </header>
      {children}
    </aside>
  )
}
