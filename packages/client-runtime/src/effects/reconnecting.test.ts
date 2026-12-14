import { afterEach, expect, it, vi } from 'vite-plus/test'
import { startReconnecting } from './reconnecting.js'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('retries dropped sessions with fresh attempts and stops all retries when disposed', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const errors: string[] = []
  const connect = vi.fn<() => Promise<void>>(async () => {
    throw new Error('offline')
  })
  const session = startReconnecting(connect, (error) => errors.push(error.message))
  await vi.advanceTimersByTimeAsync(0)
  expect(connect).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(999)
  expect(connect).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(connect).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(2000)
  expect(connect).toHaveBeenCalledTimes(3)
  expect(errors).toEqual(['offline', 'offline', 'offline'])
  await session.stop()
  session.restart()
  await vi.advanceTimersByTimeAsync(60000)
  expect(connect).toHaveBeenCalledTimes(3)
})

it('replaces a stale session on foreground wakeup without overlapping or reporting cancellation', async () => {
  vi.useFakeTimers()
  let active = 0
  let peak = 0
  let attempts = 0
  const errors = vi.fn<(error: Error) => void>()
  const session = startReconnecting(
    (signal, connected) =>
      new Promise<void>((resolve) => {
        attempts++
        peak = Math.max(peak, ++active)
        connected()
        signal.addEventListener(
          'abort',
          () => {
            active--
            resolve()
          },
          { once: true },
        )
      }),
    errors,
  )
  await vi.advanceTimersByTimeAsync(0)
  session.restart()
  session.restart()
  await vi.advanceTimersByTimeAsync(0)
  expect(attempts).toBeGreaterThan(1)
  expect(peak).toBe(1)
  expect(active).toBe(1)
  await session.stop()
  expect(active).toBe(0)
  expect(errors).not.toHaveBeenCalled()
})

it('keeps reconnecting when the error reporter itself throws', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const connect = vi.fn<() => Promise<void>>(async () => {
    throw new Error('offline')
  })
  const session = startReconnecting(connect, () => {
    throw new Error('Reporter failed')
  })
  await vi.advanceTimersByTimeAsync(3000)
  expect(connect).toHaveBeenCalledTimes(3)
  await session.stop()
})

it('accumulates backoff across short-lived flapping sessions and resets only after sustained health', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
  const starts: number[] = []
  let attempt = 0
  const start = Date.now()
  const session = startReconnecting(
    async (_signal, connected) => {
      starts.push(Date.now() - start)
      attempt++
      connected()
      // First 3 attempts drop after 2s (< 20s stability window); 4th stays healthy for 25s.
      const lifespan = attempt === 4 ? 25_000 : 2_000
      await new Promise((resolve) => setTimeout(resolve, lifespan))
    },
    () => {},
    { healthyAfterMs: 20_000 },
  )
  // Attempt 1 @ 0ms -> drops @ 2s -> wait 1s -> Attempt 2 @ 3s
  // Attempt 2 @ 3s -> drops @ 5s -> wait 2s -> Attempt 3 @ 7s
  // Attempt 3 @ 7s -> drops @ 9s -> wait 4s -> Attempt 4 @ 13s
  // Attempt 4 @ 13s -> healthy 25s -> drops @ 38s -> reset to 1s -> Attempt 5 @ 39s
  await vi.advanceTimersByTimeAsync(39_500)
  expect(starts).toEqual([0, 3_000, 7_000, 13_000, 39_000])
  await session.stop()
})

it('serializes rapid synchronous restarts without overlapping or orphaning earlier attempts', async () => {
  let active = 0
  let peak = 0
  let attempts = 0
  const errors = vi.fn<(error: Error) => void>()
  const session = startReconnecting(
    (signal) =>
      new Promise<void>((resolve) => {
        attempts++
        peak = Math.max(peak, ++active)
        signal.addEventListener(
          'abort',
          () => {
            active--
            resolve()
          },
          { once: true },
        )
      }),
    errors,
  )
  await new Promise((resolve) => setTimeout(resolve, 15))
  session.restart()
  session.restart()
  session.restart()
  await new Promise((resolve) => setTimeout(resolve, 25))
  expect(peak).toBe(1)
  expect(active).toBe(1)
  expect(attempts).toBe(2)
  await session.stop()
  expect(active).toBe(0)
  expect(errors).not.toHaveBeenCalled()
})
