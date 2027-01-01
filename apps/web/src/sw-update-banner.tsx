import { useEffect, useRef, useState } from 'react'
import { Button } from '@dovo/studio-ui'

declare const __DOVO_RENDERER_BUILD__: { version: string; commit?: string } | undefined
const build = typeof __DOVO_RENDERER_BUILD__ === 'undefined' ? undefined : __DOVO_RENDERER_BUILD__
const workerUrl = '/sw.js?v=' + encodeURIComponent(build?.commit ?? build?.version ?? 'dev')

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
  const requested = useRef<ServiceWorker | null>(null)
  const [reloading, setReloading] = useState(false)
  function cancelReload() {
    if (!requested.current) return
    requested.current = null
    setReloading(false)
  }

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
    let cleanupUpdateFound: (() => void) | undefined
    let cleanupInstalling: (() => void) | undefined

    const onControllerChange = () => {
      // Activation affects all tabs. Consent belongs to one tab and one worker.
      const worker = requested.current
      cancelReload()
      if (worker && navigator.serviceWorker.controller === worker) window.location.reload()
    }
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)
    window.addEventListener('input', cancelReload, true)

    void navigator.serviceWorker
      .register(workerUrl, { scope: '/' })
      .then((reg) => {
        if (!active) return
        setRegistration(reg)
        if (reg.waiting && navigator.serviceWorker.controller) {
          setHasWaiting(true)
        }
        const handleUpdateFound = () => {
          const installing = reg.installing
          if (!installing) return
          cleanupInstalling?.()
          const onStateChange = () => {
            if (installing.state === 'redundant' && requested.current === installing) cancelReload()
            if (active && installing.state === 'installed' && navigator.serviceWorker.controller) {
              setHasWaiting(true)
              setDismissed(false)
            }
          }
          installing.addEventListener('statechange', onStateChange)
          cleanupInstalling = () => installing.removeEventListener('statechange', onStateChange)
        }
        reg.addEventListener('updatefound', handleUpdateFound)
        handleUpdateFound()
        cleanupUpdateFound = () => reg.removeEventListener('updatefound', handleUpdateFound)
      })
      .catch(() => undefined)

    return () => {
      active = false
      cleanupInstalling?.()
      cleanupUpdateFound?.()
      window.removeEventListener('input', cancelReload, true)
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
          Finish your edits, then reload to use the latest version.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => {
            cancelReload()
            setDismissed(true)
          }}
        >
          Later
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-7 px-2.5 text-xs"
          disabled={reloading}
          onClick={() => {
            requested.current = registration?.waiting ?? null
            setReloading(!!requested.current)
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
