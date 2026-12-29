import { describe, expect, it } from 'vite-plus/test'
import {
  ReconnectTraceTracker,
  classifyConnectionRoute,
  summarizeReconnectMetrics,
} from './reconnect-metrics'

describe('Measure reconnect time up to the first live message (#22)', () => {
  it('classifies LAN HTTP, VPN HTTP (Tailscale/NetBird), HTTPS, and peer routes without upgrading HTTP', () => {
    expect(classifyConnectionRoute({ address: 'http://192.168.1.42:3000' })).toBe('lan-http')
    expect(classifyConnectionRoute({ address: 'http://100.88.12.4:3000' })).toBe('vpn-http')
    expect(classifyConnectionRoute({ address: 'http://mac-studio.tail1234.ts.net:3000' })).toBe(
      'vpn-http',
    )
    expect(classifyConnectionRoute({ address: 'https://studio.example.com' })).toBe('https')
    expect(classifyConnectionRoute({ address: 'peer://runtime-1' })).toBe('peer')
  })

  it('compares median and p95 over repeated LAN and VPN runs including failures, enforcing one baseline per connection and intact drafts', () => {
    const tracker = new ReconnectTraceTracker()

    // 5 LAN HTTP runs: 4 succeed, 1 fails
    const lanDurations = [
      { connect: 20, snapshot: 40, visible: 15 },
      { connect: 25, snapshot: 45, visible: 20 },
      { connect: 30, snapshot: 50, visible: 15 },
      { connect: 60, snapshot: 100, visible: 25 },
    ]
    lanDurations.forEach((d, idx) => {
      const start = 1000 * (idx + 1)
      const gen = idx + 1
      tracker.begin('lan-http', gen, start, true)
      // Simulate WS and HTTP fallback racing for the same generation baseline: only first wins.
      expect(tracker.claimBaseline(gen, 'websocket')).toBe(true)
      expect(tracker.claimBaseline(gen, 'http')).toBe(false)
      tracker.markConnected(gen, start + d.connect)
      tracker.markFirstSnapshot(gen, 'websocket', start + d.connect + d.snapshot)
      const completed = tracker.markFirstVisibleReply(start + d.connect + d.snapshot + d.visible, {
        draftPreserved: true,
      })
      expect(completed?.baselineRequests).toBe(1)
    })
    tracker.begin('lan-http', 5, 6000, true)
    tracker.markFailed('LAN timeout', { generation: 5, draftPreserved: true })

    // 5 slower VPN HTTP runs: 4 succeed, 1 fails
    const vpnDurations = [
      { connect: 140, snapshot: 220, visible: 35 },
      { connect: 160, snapshot: 240, visible: 40 },
      { connect: 180, snapshot: 260, visible: 45 },
      { connect: 320, snapshot: 500, visible: 80 },
    ]
    vpnDurations.forEach((d, idx) => {
      const start = 20000 + 2000 * idx
      const gen = 10 + idx
      tracker.begin('vpn-http', gen, start, true)
      expect(tracker.claimBaseline(gen, 'websocket')).toBe(true)
      expect(tracker.claimBaseline(gen, 'http')).toBe(false)
      tracker.markConnected(gen, start + d.connect)
      tracker.markFirstSnapshot(gen, 'websocket', start + d.connect + d.snapshot)
      tracker.markFirstVisibleReply(start + d.connect + d.snapshot + d.visible, {
        draftPreserved: true,
      })
    })
    tracker.begin('vpn-http', 15, 35000, true)
    tracker.markFailed('VPN route stalled', { generation: 15, draftPreserved: true })

    const summary = summarizeReconnectMetrics(tracker.history())

    expect(summary['lan-http'].runs).toBe(5)
    expect(summary['lan-http'].succeeded).toBe(4)
    expect(summary['lan-http'].failed).toBe(1)
    expect(summary['lan-http'].duplicateBaselines).toBe(0)
    expect(summary['lan-http'].draftsLost).toBe(0)
    expect(summary['lan-http'].foregroundToConnect.medianMs).toBe(28)
    expect(summary['lan-http'].totalToVisibleReply.p95Ms).toBe(185)

    expect(summary['vpn-http'].runs).toBe(5)
    expect(summary['vpn-http'].succeeded).toBe(4)
    expect(summary['vpn-http'].failed).toBe(1)
    expect(summary['vpn-http'].duplicateBaselines).toBe(0)
    expect(summary['vpn-http'].draftsLost).toBe(0)
    expect(summary['vpn-http'].totalToVisibleReply.medianMs).toBeGreaterThan(
      summary['lan-http'].totalToVisibleReply.medianMs!,
    )
    expect(summary['vpn-http'].totalToVisibleReply.p95Ms).toBe(900)
  })
})

it('ignores stale rows before the first live snapshot and discards cancelled measurements', () => {
  const tracker = new ReconnectTraceTracker()
  tracker.begin('lan-http', 1, 100)
  expect(tracker.markFirstVisibleReply(101)).toBeNull()
  tracker.markFirstSnapshot(1, 'http', 110)
  tracker.cancel()
  expect(tracker.markFirstVisibleReply(111)).toBeNull()
  tracker.begin('vpn-http', 2, 200)
  tracker.markFirstSnapshot(2, 'http', 220)
  const result = tracker.markFirstVisibleReply(250)
  expect(result?.draftPreserved).toBeUndefined()
  expect(result?.transport).toBe('http')
  expect(tracker.history()).toHaveLength(1)
})
