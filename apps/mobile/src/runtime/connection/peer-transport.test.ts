import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { peerAddress, resolvePeerTransport, peerTransportAddress } from '@dovo/protocol'
import {
  closePeerConnections,
  preconnectPeerConnection,
  forgetPeerConnection,
  preparePeerConnection,
  setPeerConnectionsActive,
  replacePeerConnection,
  setPeerConnectionNetwork,
  peerConnectionRoute,
  peerConnectionReady,
  setPeerConnectionsAppState,
  subscribePeerConnections,
} from './peer-transport'
const native = vi.hoisted(() => ({ open: vi.fn<typeof import('./peer-native').openPeerTunnel>() }))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
vi.mock('./peer-native', () => ({ openPeerTunnel: native.open }))
const config = { origin: 'https://connect.dovo.studio', secret: 'a'.repeat(64) }
const address = peerAddress(config)
const signal = () => new AbortController().signal
beforeEach(() => {
  native.open.mockReset()
  setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, routeKey: 'initial-wifi' })
  setPeerConnectionsActive(true)
  preparePeerConnection(config)
})
afterEach(() => {
  closePeerConnections()
  forgetPeerConnection(address)
  setPeerConnectionsActive(true)
})
it('shares one encrypted connection across reads and returns only its loopback origin', async () => {
  const tunnel = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  native.open.mockResolvedValue(tunnel)
  const results = await Promise.all([
    resolvePeerTransport(address, config, signal()),
    resolvePeerTransport(address, config, signal()),
  ])
  expect(native.open).toHaveBeenCalledOnce()
  expect(results).toEqual([tunnel.address, tunnel.address])
  expect(peerTransportAddress(address)).toBe(tunnel.address)
  expect(peerConnectionRoute(address)).toBe('direct')
  expect(await resolvePeerTransport(address, config, signal())).toBe(tunnel.address)
  expect(native.open).toHaveBeenCalledOnce()
})
it.each(['background', 'network', 'Wi-Fi route'])(
  'cancels a pending connection on %s changes and rejects its stale completion',
  async (cause) => {
    setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })
    let complete: (tunnel: {
      address: string
      close: () => void
      alive: () => boolean
      route: () => 'direct'
    }) => void = () => {}
    native.open.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    const first = resolvePeerTransport(address, config, signal())
    void first.catch(() => {})
    await vi.waitFor(() => expect(native.open).toHaveBeenCalledOnce())
    if (cause === 'background') {
      setPeerConnectionsActive(false)
      setPeerConnectionsActive(true)
    } else if (cause === 'network') {
      setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })
    } else {
      setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, routeKey: 'new-wifi' })
    }
    const stale = {
      address: 'http://127.0.0.1:12345',
      close: vi.fn<() => void>(),
      alive: () => true,
      route: () => 'direct' as const,
    }
    const fresh = { ...stale, address: 'http://127.0.0.1:23456', close: vi.fn<() => void>() }
    native.open.mockResolvedValueOnce(fresh)
    const replacement = resolvePeerTransport(address, config, signal())
    void replacement.catch(() => {})
    await vi.waitFor(() => expect(native.open).toHaveBeenCalledTimes(2))
    expect(await replacement).toBe(fresh.address)
    complete(stale)
    await expect(first).rejects.toThrow('closed')
    expect(stale.close).toHaveBeenCalledOnce()
    expect(peerTransportAddress(address)).toBe(fresh.address)
  },
)
it('does not send credentials to a stale proxy, forgotten pairing or mismatched key', async () => {
  preparePeerConnection(config)
  expect(peerTransportAddress(address)).toBe('http://127.0.0.1:0')
  expect(peerConnectionRoute(address)).toBeUndefined()
  forgetPeerConnection(address)
  await expect(resolvePeerTransport(address, undefined, signal())).rejects.toThrow('QR code')
  await expect(resolvePeerTransport(address, config, signal())).rejects.toThrow('QR code')
  await expect(
    resolvePeerTransport(address, { ...config, secret: 'b'.repeat(64) }, signal()),
  ).rejects.toThrow('identity')
  expect(native.open).not.toHaveBeenCalled()
})
it('aborts one caller without cancelling other reads or replaying requests', async () => {
  const tunnel = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  native.open.mockResolvedValue(tunnel)
  const abort = new AbortController()
  abort.abort(new Error('Caller cancelled'))
  await expect(resolvePeerTransport(address, config, abort.signal)).rejects.toThrow('cancelled')
  expect(native.open).not.toHaveBeenCalled()
  expect(await resolvePeerTransport(address, config, signal())).toBe(tunnel.address)
})
it('closes an opted-in relay immediately and prevents stale reads from enabling it again', async () => {
  const relay = { ...config, relay: 'dovo' as const }
  preparePeerConnection(relay)
  const tunnel = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  native.open.mockResolvedValue(tunnel)
  await resolvePeerTransport(address, relay, signal())
  expect(native.open.mock.calls[0]?.[0]).toEqual(relay)
  replacePeerConnection(config)
  expect(tunnel.close).toHaveBeenCalledOnce()
  await resolvePeerTransport(address, relay, signal())
  expect(native.open.mock.calls[1]?.[0]).toEqual(config)
})
it('reuses a tunnel for the same network and opens a fresh one after Wi-Fi/cellular handover', async () => {
  setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })
  setPeerConnectionNetwork({ isConnected: true })
  const first = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  const next = { ...first, address: 'http://127.0.0.1:23456', close: vi.fn<() => void>() }
  native.open.mockResolvedValueOnce(first).mockResolvedValueOnce(next)
  await resolvePeerTransport(address, config, signal())
  setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })
  expect(peerTransportAddress(address)).toBe(first.address)
  expect(first.close).not.toHaveBeenCalled()
  setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })
  expect(first.close).toHaveBeenCalledOnce()
  expect(peerTransportAddress(address)).toBe('http://127.0.0.1:0')
  expect(peerConnectionRoute(address)).toBeUndefined()
  expect(await resolvePeerTransport(address, config, signal())).toBe(next.address)
  setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: false })
  expect(next.close).toHaveBeenCalledOnce()
  expect(peerTransportAddress(address)).toBe('http://127.0.0.1:0')
  expect(peerConnectionRoute(address)).toBeUndefined()
})

it('keeps the tunnel through iOS inactive prompts', async () => {
  const tunnel = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  native.open.mockResolvedValue(tunnel)
  await resolvePeerTransport(address, config, signal())
  setPeerConnectionsAppState('inactive')
  setPeerConnectionsAppState('active')
  expect(peerConnectionReady(address)).toBe(true)
  expect(tunnel.close).not.toHaveBeenCalled()
})

describe('a switch to another app', () => {
  const openTunnel = (port: number) => ({
    address: `http://127.0.0.1:${port}`,
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  })
  const health = vi.fn<typeof fetch>()
  const connect = async () => {
    const kept = openTunnel(12345)
    const fresh = openTunnel(23456)
    native.open.mockResolvedValueOnce(kept).mockResolvedValueOnce(fresh)
    await resolvePeerTransport(address, config, signal())
    return { kept, fresh }
  }
  beforeEach(() => {
    vi.useFakeTimers()
    health.mockReset()
    vi.stubGlobal('fetch', health)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([1_000, 9_999])('reuses a healthy tunnel after %d ms', async (away) => {
    const { kept } = await connect()
    health.mockResolvedValue(Response.json({ ok: true }))
    setPeerConnectionsAppState('background')
    await vi.advanceTimersByTimeAsync(away)
    expect(kept.close).not.toHaveBeenCalled()
    setPeerConnectionsAppState('active')
    expect(await resolvePeerTransport(address, config, signal())).toBe(kept.address)
    expect(String(health.mock.calls[0]?.[0])).toBe(kept.address + '/health')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(kept.close).not.toHaveBeenCalled()
    expect(native.open).toHaveBeenCalledOnce()
  })

  it('replaces a tunnel that no longer answers before any request uses it', async () => {
    const { kept, fresh } = await connect()
    health.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')))
        }),
    )
    setPeerConnectionsAppState('background')
    await vi.advanceTimersByTimeAsync(3_000)
    setPeerConnectionsAppState('active')
    const request = resolvePeerTransport(address, config, signal())
    await vi.advanceTimersByTimeAsync(749)
    expect(kept.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(await request).toBe(fresh.address)
    expect(kept.close).toHaveBeenCalledOnce()
    expect(native.open).toHaveBeenCalledTimes(2)
  })

  it('reconnects at once when the kept socket is refused', async () => {
    const { kept, fresh } = await connect()
    health.mockRejectedValue(new Error('Connection refused'))
    setPeerConnectionsAppState('background')
    setPeerConnectionsAppState('active')
    await vi.advanceTimersByTimeAsync(0)
    expect(peerTransportAddress(address)).toBe(fresh.address)
    expect(kept.close).toHaveBeenCalledOnce()
  })

  it('closes every tunnel when the app stays in the background for 10 seconds', async () => {
    const { kept } = await connect()
    setPeerConnectionsAppState('background')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(kept.close).toHaveBeenCalledOnce()
    expect(peerConnectionReady(address)).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(native.open).toHaveBeenCalledOnce()
  })

  it('closes the tunnel on resume when iOS suspended the timer past the grace period', async () => {
    const { kept, fresh } = await connect()
    setPeerConnectionsAppState('background')
    // Suspension stops timers while the wall clock continues.
    vi.setSystemTime(Date.now() + 10_001)
    setPeerConnectionsAppState('active')
    expect(kept.close).toHaveBeenCalledOnce()
    expect(health).not.toHaveBeenCalled()
    expect(await resolvePeerTransport(address, config, signal())).toBe(fresh.address)
  })

  it('uses the native deadline when JavaScript timers stop in the background', async () => {
    const { kept } = await connect()
    const deadlines: { run: () => void; milliseconds: number }[] = []
    setPeerConnectionsAppState('background', (run, milliseconds) => {
      deadlines.push({ run, milliseconds })
      return () => {}
    })
    expect(kept.close).not.toHaveBeenCalled()
    expect(deadlines[0]?.milliseconds).toBe(10_000)
    deadlines[0]?.run()
    expect(kept.close).toHaveBeenCalledOnce()
  })

  it('drops a pending negotiation without waiting for the grace period', async () => {
    let aborted = false
    native.open.mockImplementationOnce(
      (_config, _onClosed, abort) =>
        new Promise((_resolve, reject) => {
          abort?.addEventListener('abort', () => {
            aborted = true
            reject(new Error('Aborted'))
          })
        }),
    )
    const request = resolvePeerTransport(address, config, signal())
    const rejected = expect(request).rejects.toThrow('Aborted')
    await vi.waitFor(() => expect(native.open).toHaveBeenCalledOnce())
    setPeerConnectionsAppState('background')
    expect(aborted).toBe(true)
    await rejected
  })
})

it('rejects an old loopback address when the network changes during tunnel publication', async () => {
  setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })
  const first = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  const replacement = { ...first, address: 'http://127.0.0.1:23456', close: vi.fn<() => void>() }
  native.open.mockResolvedValueOnce(first).mockResolvedValueOnce(replacement)
  const unsubscribe = subscribePeerConnections(() => {
    if (!peerConnectionReady(address)) return
    unsubscribe()
    setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })
  })
  try {
    await expect(resolvePeerTransport(address, config, signal())).rejects.toThrow(
      'Internet connection was closed',
    )
    expect(first.close).toHaveBeenCalledOnce()
    await expect(resolvePeerTransport(address, config, signal())).resolves.toBe(replacement.address)
  } finally {
    unsubscribe()
  }
})

it('fails immediately while offline and notifies listeners when the same network returns', async () => {
  setPeerConnectionNetwork({ type: 'WIFI', isConnected: false })
  await expect(resolvePeerTransport(address, config, signal())).rejects.toThrow(
    'No network connection',
  )
  expect(native.open).not.toHaveBeenCalled()
  const changed = vi.fn<() => void>()
  const unsubscribe = subscribePeerConnections(changed)
  try {
    setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })
    expect(changed).toHaveBeenCalledOnce()
    const tunnel = {
      address: 'http://127.0.0.1:12345',
      close: () => {},
      alive: () => true,
      route: () => 'direct' as const,
    }
    native.open.mockResolvedValue(tunnel)
    expect(await resolvePeerTransport(address, config, signal())).toBe(tunnel.address)
  } finally {
    unsubscribe()
  }
})

it('shares foreground preconnection with the first request, and does no setup offline or in background', async () => {
  const tunnel = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  native.open.mockResolvedValue(tunnel)
  setPeerConnectionsAppState('background')
  await preconnectPeerConnection(address)
  expect(native.open).not.toHaveBeenCalled()
  setPeerConnectionsAppState('active')
  await Promise.all([
    preconnectPeerConnection(address),
    resolvePeerTransport(address, config, signal()),
  ])
  expect(native.open).toHaveBeenCalledOnce()
  expect(peerConnectionReady(address)).toBe(true)
  closePeerConnections()
  setPeerConnectionNetwork({ isConnected: false })
  await preconnectPeerConnection(address)
  expect(native.open).toHaveBeenCalledOnce()
})

it('requests immediate sync recovery only on a real handover or return from offline', () => {
  expect(setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })).toBe(false)
  expect(setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })).toBe(true)
  expect(setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })).toBe(false)
  expect(setPeerConnectionNetwork({ isConnected: false })).toBe(false)
  expect(setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })).toBe(true)
  expect(setPeerConnectionNetwork({ type: 'CELLULAR', isConnected: true })).toBe(false)
})

it('retires a Wi-Fi tunnel when the default route changes without an offline event', async () => {
  const first = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  const replacement = { ...first, address: 'http://127.0.0.1:23456', close: vi.fn<() => void>() }
  native.open
    .mockImplementationOnce(async (_config, onClosed) => {
      if (onClosed) first.close.mockImplementation(onClosed)
      return first
    })
    .mockResolvedValueOnce(replacement)
  expect(await resolvePeerTransport(address, config, signal())).toBe(first.address)
  expect(
    setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, routeKey: 'initial-wifi' }),
  ).toBe(false)
  expect(setPeerConnectionNetwork({ type: 'WIFI', isConnected: true })).toBe(false)
  expect(first.close).not.toHaveBeenCalled()

  const published: string[] = []
  const unsubscribe = subscribePeerConnections(() => published.push(peerTransportAddress(address)))
  try {
    expect(
      setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, routeKey: 'new-wifi' }),
    ).toBe(true)
    expect(first.close).toHaveBeenCalledOnce()
    expect(published).not.toContain(first.address)
    expect(await resolvePeerTransport(address, config, signal())).toBe(replacement.address)
    expect(
      setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, routeKey: 'new-wifi' }),
    ).toBe(false)
    expect(replacement.close).not.toHaveBeenCalled()
  } finally {
    unsubscribe()
  }
})

it('keeps established direct tunnels alive on transient reachability drops while closing relay tunnels', async () => {
  const directTunnel = {
    address: 'http://127.0.0.1:12345',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  native.open.mockResolvedValueOnce(directTunnel)
  setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, isInternetReachable: true })
  await resolvePeerTransport(address, config, signal())
  expect(
    setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, isInternetReachable: false }),
  ).toBe(false)
  expect(directTunnel.close).not.toHaveBeenCalled()
  expect(
    setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, isInternetReachable: true }),
  ).toBe(true)
  expect(
    setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, isInternetReachable: true }),
  ).toBe(false)

  const relayTunnel = {
    address: 'http://127.0.0.1:12346',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'relay' as const,
  }
  const relayConfig = { origin: 'https://connect.dovo.studio', secret: 'b'.repeat(64) }
  const relayAddress = peerAddress(relayConfig)
  preparePeerConnection(relayConfig)
  try {
    native.open.mockResolvedValueOnce(relayTunnel)
    await resolvePeerTransport(relayAddress, relayConfig, signal())
    expect(
      setPeerConnectionNetwork({ type: 'WIFI', isConnected: true, isInternetReachable: false }),
    ).toBe(false)
    expect(relayTunnel.close).toHaveBeenCalledOnce()
    expect(directTunnel.close).not.toHaveBeenCalled()
  } finally {
    forgetPeerConnection(relayAddress)
  }
})

it('cancels speculative peer negotiation when its last caller aborts, but preserves shared callers', async () => {
  const aborted: boolean[] = []
  let resolveShared:
    | ((tunnel: {
        address: string
        close: () => void
        alive: () => boolean
        route: () => 'direct'
      }) => void)
    | undefined
  native.open.mockImplementationOnce(
    (_cfg, _onClosed, abortSignal) =>
      new Promise((_resolve, reject) => {
        abortSignal?.addEventListener(
          'abort',
          () => {
            aborted.push(true)
            reject(new Error('Aborted'))
          },
          { once: true },
        )
      }),
  )
  const spec = new AbortController()
  const first = resolvePeerTransport(address, config, spec.signal)
  await vi.waitFor(() => expect(native.open).toHaveBeenCalledTimes(1))
  spec.abort(new Error('Direct route succeeded'))
  await expect(first).rejects.toThrow('Direct route succeeded')
  expect(aborted).toEqual([true])

  // With two callers sharing a negotiation, aborting one keeps the attempt alive for the other.
  native.open.mockImplementationOnce(
    (_cfg, _onClosed, abortSignal) =>
      new Promise((resolve, reject) => {
        resolveShared = resolve
        abortSignal?.addEventListener(
          'abort',
          () => {
            aborted.push(true)
            reject(new Error('Aborted'))
          },
          { once: true },
        )
      }),
  )
  const c1 = new AbortController()
  const c2 = new AbortController()
  const p1 = resolvePeerTransport(address, config, c1.signal)
  const p2 = resolvePeerTransport(address, config, c2.signal)
  await vi.waitFor(() => expect(native.open).toHaveBeenCalledTimes(2))
  c1.abort(new Error('Caller 1 left'))
  await expect(p1).rejects.toThrow('Caller 1 left')
  expect(aborted).toEqual([true])
  const live = {
    address: 'http://127.0.0.1:41234',
    close: vi.fn<() => void>(),
    alive: () => true,
    route: () => 'direct' as const,
  }
  resolveShared?.(live)
  expect(await p2).toBe(live.address)
})

it('performs make-before-break tunnel replacement when relay credentials approach expiry', async () => {
  vi.useFakeTimers()
  try {
    let triggerExpiring: (() => void) | undefined
    const oldTunnel = {
      address: 'http://127.0.0.1:51001',
      close: vi.fn<() => void>(),
      alive: () => true,
      route: () => 'relay' as const,
    }
    const newTunnel = {
      address: 'http://127.0.0.1:51002',
      close: vi.fn<() => void>(),
      alive: () => true,
      route: () => 'relay' as const,
    }
    native.open
      .mockImplementationOnce(async (_cfg, _onClosed, _abort, _onRoute, onRelayExpiring) => {
        triggerExpiring = onRelayExpiring
        return oldTunnel
      })
      .mockResolvedValueOnce(newTunnel)

    expect(await resolvePeerTransport(address, config, signal())).toBe(oldTunnel.address)
    expect(triggerExpiring).toBeDefined()
    triggerExpiring?.()
    await vi.waitFor(() => expect(peerTransportAddress(address)).toBe(newTunnel.address))
    // Old tunnel stays alive during the 15s grace window so in-flight requests can finish.
    expect(oldTunnel.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(oldTunnel.close).toHaveBeenCalledOnce()
    expect(newTunnel.close).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
