import { Effect } from 'effect'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { startPolling } from './polling.js'

afterEach(() => vi.useRealTimers())

it('coalesces foreground wakeups, prevents overlaps, and cancels the active worker', async () => {
  vi.useFakeTimers()
  let active = 0
  let peak = 0
  let calls = 0
  let released = 0
  const poller = startPolling(
    Effect.acquireUseRelease(
      Effect.sync(() => {
        calls++
        peak = Math.max(peak, ++active)
      }),
      () => Effect.sleep(100),
      () =>
        Effect.sync(() => {
          active--
          released++
        }),
    ),
    {
      interval: 10,
      onError: () => {
        throw new Error('Unexpected error')
      },
    },
  )
  await vi.advanceTimersByTimeAsync(50)
  poller.refresh()
  poller.refresh()
  expect(calls).toBe(1)
  await vi.advanceTimersByTimeAsync(51)
  expect(calls).toBe(2)
  expect(peak).toBe(1)
  await poller.stop()
  expect(active).toBe(0)
  expect(released).toBe(2)
  poller.refresh()
  await vi.advanceTimersByTimeAsync(1000)
  expect(calls).toBe(2)
})

it('reports a failed read and continues the next scheduled read', async () => {
  vi.useFakeTimers()
  const errors: string[] = []
  let calls = 0
  const poller = startPolling(
    Effect.suspend(() => (++calls === 1 ? Effect.fail('offline') : Effect.void)),
    { interval: 10, onError: (error) => errors.push(error) },
  )
  await vi.advanceTimersByTimeAsync(21)
  expect(errors).toEqual(['offline'])
  expect(calls).toBe(3)
  await poller.stop()
})

it('keeps polling when the error reporter itself throws', async () => {
  vi.useFakeTimers()
  let calls = 0
  const poller = startPolling(
    Effect.suspend(() => (++calls === 1 ? Effect.fail('offline') : Effect.void)),
    {
      interval: 10,
      onError: () => {
        throw new Error('Reporter failed')
      },
    },
  )

  await vi.advanceTimersByTimeAsync(21)
  expect(calls).toBe(3)
  await poller.stop()
})

it('waits a full interval after slow work instead of polling back to back', async () => {
  vi.useFakeTimers()
  let calls = 0
  const poller = startPolling(
    Effect.suspend(() => {
      calls++
      return Effect.sleep(50)
    }),
    { interval: 10, onError: () => {} },
  )
  await vi.advanceTimersByTimeAsync(55)
  expect(calls).toBe(1)
  await vi.advanceTimersByTimeAsync(5)
  expect(calls).toBe(2)
  await poller.stop()
})

it('backs off an unreachable read, wakes on refresh, and resets after success', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(1)
  let offline = true
  const times: number[] = []
  const poller = startPolling(
    Effect.suspend(() => {
      times.push(Date.now())
      return offline ? Effect.fail('offline') : Effect.void
    }),
    { interval: 10, backoff: 40, onError: () => {} },
  )
  const start = Date.now()
  await vi.advanceTimersByTimeAsync(150)
  // 0, then waits of 20, 40, 40, 40 (capped).
  expect(times.map((time) => time - start)).toEqual([0, 20, 60, 100, 140])
  offline = false
  poller.refresh()
  await new Promise<void>((resolve) => setImmediate(resolve))
  await vi.advanceTimersByTimeAsync(0)
  expect(times).toHaveLength(6)
  await vi.advanceTimersByTimeAsync(10)
  expect(times).toHaveLength(7)
  await poller.stop()
  vi.restoreAllMocks()
})
it('keeps polling after a cycle dies with a defect', async () => {
  let runs = 0
  const errors: unknown[] = []
  const polling = startPolling(
    Effect.promise(async () => {
      runs++
      if (runs === 1) throw new Error('rejected promise')
    }),
    { interval: 5, onError: (error) => errors.push(error) },
  )
  try {
    await vi.waitFor(() => expect(runs).toBeGreaterThanOrEqual(3))
    // A defect is logged, not reported as a typed failure.
    expect(errors).toEqual([])
  } finally {
    await polling.stop()
  }
})

it('owns no recurring timer while disabled and resumes promptly when refreshed', async () => {
  vi.useFakeTimers()
  let enabled = false
  let calls = 0
  const polling = startPolling(
    Effect.sync(() => {
      calls++
    }),
    {
      interval: 1000,
      enabled: () => enabled,
      onError: () => {},
    },
  )
  try {
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    enabled = true
    polling.refresh()
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toBe(2)
    enabled = false
    polling.refresh()
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toBe(2)
  } finally {
    await polling.stop()
  }
})

it('uses the current interval after each response and keeps foreground refresh immediate', async () => {
  vi.useFakeTimers()
  let calls = 0
  let interval = 10
  const poller = startPolling(
    Effect.sync(() => {
      calls++
      if (calls > 1) interval = 100
    }),
    {
      interval: () => interval,
      onError: () => {},
    },
  )
  try {
    await vi.advanceTimersByTimeAsync(11)
    expect(calls).toBe(2)
    await vi.advanceTimersByTimeAsync(90)
    expect(calls).toBe(2)
    poller.refresh()
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toBe(3)
  } finally {
    await poller.stop()
  }
})

it('preserves failure backoff on repeated wake() calls while still allowing refresh() to retry immediately', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(1)
  const starts: number[] = []
  const start = Date.now()
  const poller = startPolling(
    Effect.suspend(() => {
      starts.push(Date.now() - start)
      return Effect.fail('offline')
    }),
    { interval: 5_000, backoff: 60_000, onError: () => {} },
  )
  try {
    await vi.advanceTimersByTimeAsync(500)
    poller.wake()
    await vi.advanceTimersByTimeAsync(1_000)
    poller.wake()
    await vi.advanceTimersByTimeAsync(3_500)
    // First failure at 0ms sets backoff to 10_000ms; repeated wake() calls must not bypass it.
    expect(starts).toEqual([0])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(starts).toEqual([0, 10_000])
    // Explicit refresh() (network recovery / user retry) overrides the 20_000ms backoff immediately.
    await vi.advanceTimersByTimeAsync(500)
    poller.refresh()
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
    expect(starts).toEqual([0, 10_000, 10_500])
  } finally {
    await poller.stop()
    vi.restoreAllMocks()
  }
})
