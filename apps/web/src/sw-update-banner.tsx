import { useEffect, useState } from 'react'
import { Button } from '@dovo/studio-ui'

export type ServiceWorkerUpdateState = {
  readonly hasController: boolean
  readonly hasWaiting: boolean
  readonly dismissed: boolean
}

/** Pure predicate controlling when the draft-safe reload banner should be shown. */
export function shouldShowServiceWorkerUpdate(state: ServiceWorkerUpdateState): boolean {
  return state.hasController && state.hasWaiting && !state.dismissed
}

/** Prompt a waiting Service Worker to take control without discarding unsaved drafts prematurely. */
export function requestServiceWorkerActivation(
  registration: Pick<ServiceWorkerRegistration, 'waiting'> | null | undefined,
): boolean {
  if (!registration?.waiting) return false
  registration.waiting.postMessage({ type: 'SKIP_WAITING' })
  return true
}

/**
 * Registers `/sw.js` on supported web origins and surfaces a draft-safe, dismissible
 * "Update available" banner whenever a newer Service Worker finishes installing.
 * Never forces a page reload while the user is typing.
 */
export function ServiceWorkerUpdateBanner() {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null)
  const [hasWaiting, setHasWaiting] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [reloading, setReloading] = useState(false)

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('serviceWorker' in navigator) ||
      'dovo' in window ||
      (window.location.protocol !== 'https:' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1')
    ) {
      return
    }

    let active = true
    let refreshing = false
    let cleanupUpdateFound: (() => void) | undefined

    const onControllerChange = () => {
      if (refreshing) return
      refreshing = true
      window.location.reload()
    }
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)

    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (!active) return
        setRegistration(reg)
        if (reg.waiting && navigator.serviceWorker.controller) {
          setHasWaiting(true)
        }
        const handleUpdateFound = () => {
          const installing = reg.installing
          if (!installing) return
          const onStateChange = () => {
            if (active && installing.state === 'installed' && navigator.serviceWorker.controller) {
              setHasWaiting(true)
              setDismissed(false)
            }
          }
          installing.addEventListener('statechange', onStateChange)
        }
        reg.addEventListener('updatefound', handleUpdateFound)
        cleanupUpdateFound = () => reg.removeEventListener('updatefound', handleUpdateFound)
      })
      .catch(() => undefined)

    return () => {
      active = false
      cleanupUpdateFound?.()
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange)
    }
  }, [])

  const hasController =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    Boolean(navigator.serviceWorker.controller)

  if (!shouldShowServiceWorkerUpdate({ hasController, hasWaiting, dismissed })) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="sw-update-banner"
      className="fixed bottom-4 right-4 z-50 flex max-w-sm items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs text-card-foreground shadow-lg"
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium text-foreground">Update available</p>
        <p className="text-muted-foreground">
          Reload when ready to use the latest web shell. Local drafts stay saved.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => setDismissed(true)}
        >
          Later
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-7 px-2.5 text-xs"
          disabled={reloading}
          onClick={() => {
            setReloading(true)
            if (!requestServiceWorkerActivation(registration)) {
              window.location.reload()
            }
          }}
        >
          {reloading ? 'Reloading…' : 'Reload now'}
        </Button>
      </div>
    </div>
  )
}
