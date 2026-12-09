import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, AlertCircle, X } from 'lucide-react'
import { ToastContext, type ToastController, type ToastOptions } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from './components/ui/button'
import { cn } from './lib/utils'

interface ActiveToast extends ToastOptions {
  id: string
  createdAt: number
}

const MAX_VISIBLE_TOASTS = 3
const DEFAULT_DURATION_MS = 4500
const ACTION_DURATION_MS = 6500

export function StudioToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ActiveToast[]>([])
  const sequence = useRef(0)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const clearTimer = useCallback((id: string) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.current.delete(id)
    }
  }, [])

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id)
      setToasts((current) => current.filter((item) => item.id !== id))
    },
    [clearTimer],
  )

  const scheduleDismiss = useCallback(
    (id: string, durationMs: number) => {
      clearTimer(id)
      if (durationMs <= 0 || !Number.isFinite(durationMs)) return
      timers.current.set(
        id,
        setTimeout(() => {
          timers.current.delete(id)
          setToasts((current) => current.filter((item) => item.id !== id))
        }, durationMs),
      )
    },
    [clearTimer],
  )

  const notify = useCallback(
    (options: ToastOptions) => {
      const id = options.id ?? `toast-${++sequence.current}`
      const durationMs =
        options.durationMs ?? (options.action ? ACTION_DURATION_MS : DEFAULT_DURATION_MS)
      const entry: ActiveToast = { ...options, id, durationMs, createdAt: Date.now() }
      setToasts((current) => {
        const next = [...current.filter((item) => item.id !== id), entry]
        if (next.length > MAX_VISIBLE_TOASTS) {
          for (const evicted of next.slice(0, next.length - MAX_VISIBLE_TOASTS)) {
            clearTimer(evicted.id)
          }
          return next.slice(-MAX_VISIBLE_TOASTS)
        }
        return next
      })
      scheduleDismiss(id, durationMs)
      return id
    },
    [clearTimer, scheduleDismiss],
  )

  useEffect(() => {
    const activeTimers = timers.current
    return () => {
      for (const timer of activeTimers.values()) clearTimeout(timer)
      activeTimers.clear()
    }
  }, [])

  const controller = useMemo<ToastController>(() => ({ notify, dismiss }), [notify, dismiss])

  return (
    <ToastContext.Provider value={controller}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          aria-atomic="false"
          className="pointer-events-none fixed right-4 bottom-4 z-[var(--z-toast)] flex max-w-sm flex-col gap-2"
        >
          {toasts.map((toast) => (
            <ToastItem
              key={toast.id}
              toast={toast}
              onDismiss={dismiss}
              onPause={() => clearTimer(toast.id)}
              onResume={() =>
                scheduleDismiss(
                  toast.id,
                  toast.durationMs ?? (toast.action ? ACTION_DURATION_MS : DEFAULT_DURATION_MS),
                )
              }
            />
          ))}
        </div>
      )}
    </ToastContext.Provider>
  )
}

function ToastItem({
  toast,
  onDismiss,
  onPause,
  onResume,
}: {
  toast: ActiveToast
  onDismiss: (id: string) => void
  onPause: () => void
  onResume: () => void
}) {
  const uiText = useInterfaceText()
  const [busy, setBusy] = useState(false)
  const isError = toast.tone === 'error'
  const isSuccess = toast.tone === 'success'
  return (
    <div
      role={isError ? 'alert' : 'status'}
      data-surface="solid"
      onMouseEnter={onPause}
      onMouseLeave={onResume}
      onFocusCapture={onPause}
      onBlurCapture={onResume}
      className={cn(
        'studio-menu-surface pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-overlay)] border bg-[var(--surface-overlay-effective)] px-3 py-2.5 text-ink-primary shadow-[var(--skin-shadow-elevation-4)]',
        isError ? 'border-status-danger-border' : 'border-border-default',
      )}
    >
      {isError && <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />}
      {isSuccess && (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-status-success" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-xs font-medium leading-snug text-foreground">{toast.title}</p>
        {toast.description && (
          <p className="break-words text-[0.6875rem] leading-snug text-muted-foreground">
            {toast.description}
          </p>
        )}
      </div>
      {toast.action && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          className="h-6 shrink-0 px-2 text-[0.6875rem]"
          onClick={() => {
            setBusy(true)
            void Promise.resolve(toast.action?.onClick())
              .catch(() => {})
              .finally(() => {
                setBusy(false)
                onDismiss(toast.id)
              })
          }}
        >
          {toast.action.label}
        </Button>
      )}
      <button
        type="button"
        aria-label={uiText('Dismiss')}
        onClick={() => onDismiss(toast.id)}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}
