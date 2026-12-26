import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { monitorPeerRoute, type PeerRoute } from './peer-stats'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function makeDirectStats(): ReadonlyMap<unknown, unknown> {
  return new Map<unknown, unknown>([
    ['t1', { type: 'transport', selectedCandidatePairId: 'pair-1' }],
    [
      'pair-1',
      {
        type: 'candidate-pair',
        state: 'succeeded',
        localCandidateId: 'loc-1',
        remoteCandidateId: 'rem-1',
      },
    ],
    ['loc-1', { candidateType: 'host' }],
    ['rem-1', { candidateType: 'srflx' }],
  ])
}

it('backs off route stats polling to 30s once a peer route stabilizes', async () => {
  const getStats = vi.fn(async () => makeDirectStats())
  const onRoute = vi.fn()
  const monitor = monitorPeerRoute({ getStats, onRoute })

  monitor.setConnected(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(getStats).toHaveBeenCalledTimes(1)
  expect(onRoute).toHaveBeenLastCalledWith('direct')

  // First re-check runs after the fast 5s probe interval to confirm stability.
  await vi.advanceTimersByTimeAsync(5000)
  expect(getStats).toHaveBeenCalledTimes(2)

  // Once two consecutive reads agree on the route, polling slows to 30s.
  await vi.advanceTimersByTimeAsync(29999)
  expect(getStats).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(getStats).toHaveBeenCalledTimes(3)

  monitor.stop()
  expect(vi.getTimerCount()).toBe(0)
})

it('stops periodic polling once a direct route stabilizes when stopOnStableDirect is enabled', async () => {
  const getStats = vi.fn<() => Promise<ReadonlyMap<unknown, unknown>>>(async () =>
    makeDirectStats(),
  )
  const onRoute = vi.fn<(route: PeerRoute | undefined) => void>()
  const monitor = monitorPeerRoute({ getStats, onRoute, stopOnStableDirect: true })

  monitor.setConnected(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(getStats).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(5000)
  expect(getStats).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)

  await vi.advanceTimersByTimeAsync(120_000)
  expect(getStats).toHaveBeenCalledTimes(2)

  await monitor.refresh()
  expect(getStats).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)

  monitor.stop()
})

it('resumes stable polling after refresh when stopOnStableDirect predicate turns false', async () => {
  const getStats = vi.fn<() => Promise<ReadonlyMap<unknown, unknown>>>(async () =>
    makeDirectStats(),
  )
  const onRoute = vi.fn<(route: PeerRoute | undefined) => void>()
  let canStop = true
  const monitor = monitorPeerRoute({ getStats, onRoute, stopOnStableDirect: () => canStop })

  monitor.setConnected(true)
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(5000)
  expect(getStats).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)

  canStop = false
  await monitor.refresh()
  expect(getStats).toHaveBeenCalledTimes(3)

  await vi.advanceTimersByTimeAsync(30_000)
  expect(getStats).toHaveBeenCalledTimes(4)

  monitor.stop()
  expect(vi.getTimerCount()).toBe(0)
})
