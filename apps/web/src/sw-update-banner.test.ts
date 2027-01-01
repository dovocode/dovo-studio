import { describe, expect, it, vi } from 'vite-plus/test'
import { requestServiceWorkerActivation, shouldShowServiceWorkerUpdate } from './sw-update-banner'

describe('Service Worker update banner helpers', () => {
  it('shows the reload prompt only when an active controller and waiting worker exist and banner is not dismissed', () => {
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: false,
        hasWaiting: true,
        dismissed: false,
      }),
    ).toBe(false)
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: true,
        hasWaiting: false,
        dismissed: false,
      }),
    ).toBe(false)
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: true,
        hasWaiting: true,
        dismissed: true,
      }),
    ).toBe(false)
    expect(
      shouldShowServiceWorkerUpdate({
        hasController: true,
        hasWaiting: true,
        dismissed: false,
      }),
    ).toBe(true)
  })

  it('posts SKIP_WAITING to the waiting worker and returns false when none is waiting', () => {
    expect(requestServiceWorkerActivation(null)).toBe(false)
    expect(requestServiceWorkerActivation({ waiting: null })).toBe(false)
    const postMessage = vi.fn<(message: unknown) => void>()
    const waiting = { postMessage } as unknown as ServiceWorker
    expect(requestServiceWorkerActivation({ waiting })).toBe(true)
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' })
  })
})
