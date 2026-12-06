import { describe, expect, it } from 'vite-plus/test'
import { DeviceReservationStore } from './device-reservations'

describe('DeviceReservationStore', () => {
  it('enforces exclusive ownership, monotonic generations, and stale-controller rejection', () => {
    const store = new DeviceReservationStore()
    const t0 = Date.parse('2026-12-06T12:00:00Z')

    const r1 = store.reserve('iphone-lab-1', 'thread-A', 60_000, t0)
    expect(r1.generation).toBe(1)

    // Second thread cannot steal active reservation
    expect(() => store.reserve('iphone-lab-1', 'thread-B', 60_000, t0 + 1000)).toThrow(/reserved/i)

    // First thread releases cleanly; second thread takes over at generation 2
    expect(store.release('iphone-lab-1', 'thread-A', r1.generation, t0 + 2000)).toBe(true)
    const r2 = store.reserve('iphone-lab-1', 'thread-B', 60_000, t0 + 3000)
    expect(r2.generation).toBe(2)

    // Delayed input from thread-A@gen1 is deterministically rejected
    expect(() => store.assertControl('iphone-lab-1', 'thread-A', r1.generation, t0 + 4000)).toThrow(
      /Stale controller rejected/i,
    )
    // Active controller thread-B@gen2 passes
    expect(() =>
      store.assertControl('iphone-lab-1', 'thread-B', r2.generation, t0 + 4000),
    ).not.toThrow()
  })
})
