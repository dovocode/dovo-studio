import { describe, expect, it, vi } from 'vite-plus/test'
import { isPermanentTerminalError, startReconnecting } from './reconnecting'

describe('isPermanentTerminalError', () => {
  it('detects terminal closed, not found, and HTTP 404/410 errors', () => {
    expect(isPermanentTerminalError(new Error('Terminal not found'))).toBe(true)
    expect(isPermanentTerminalError(new Error('Session closed'))).toBe(true)
    expect(isPermanentTerminalError(new Error('HTTP 404 Not Found'))).toBe(true)
    expect(isPermanentTerminalError(new Error('410 Gone'))).toBe(true)
    expect(isPermanentTerminalError(new Error('WebSocket closed with 4404'))).toBe(true)
    expect(isPermanentTerminalError(new Error('Network timeout'))).toBe(false)
    expect(isPermanentTerminalError(new Error('503 Service Unavailable'))).toBe(false)
  })
})

describe('startReconnecting permanent error parking', () => {
  it('stops retrying and marks itself parked on a permanent error until explicitly restarted', async () => {
    let attempts = 0
    const onError = vi.fn()
    const onParked = vi.fn()
    const handle = startReconnecting(
      async () => {
        attempts += 1
        throw new Error('Terminal not found')
      },
      onError,
      {
        isPermanentError: isPermanentTerminalError,
        onParked,
      },
    )

    await vi.waitFor(() => {
      expect(onParked).toHaveBeenCalledTimes(1)
    })
    expect(attempts).toBe(1)
    expect(handle.isParked()).toBe(true)
    expect(handle.state()).toMatchObject({
      status: 'parked',
      attempt: 1,
      parked: true,
      nextRetryAt: null,
      lastError: 'Terminal not found',
    })
    expect(onError).toHaveBeenCalledTimes(1)

    await handle.stop()
    expect(handle.state().status).toBe('stopped')
  })

  it('emits structured connecting, waiting, and connected state transitions via onStateChange', async () => {
    const states: string[] = []
    let attemptCount = 0
    const handle = startReconnecting(
      async (_signal, connected) => {
        attemptCount++
        if (attemptCount === 1) throw new Error('503 Service Unavailable')
        connected()
        await new Promise(() => {})
      },
      () => {},
      {
        now: () => 50_000,
        onStateChange: (next) => states.push(next.status),
      },
    )

    await vi.waitFor(() => {
      expect(states).toContain('waiting')
    })
    expect(handle.state().nextRetryAt).toBeGreaterThan(50_000)
    expect(handle.state().attempt).toBe(1)

    handle.restart()
    await vi.waitFor(() => {
      expect(handle.state().status).toBe('connected')
    })
    await handle.stop()
  })
})
