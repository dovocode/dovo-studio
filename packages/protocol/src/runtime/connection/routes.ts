import type { RuntimeConnection, RuntimeSnapshot } from './runtime.js'
import { isPeerAddress, peerTransportAddress, resolvePeerTransport, peerAddress } from './peer.js'
import { recordClientAction, type RuntimeRouteFailover } from '../../shared/client-diagnostics.js'

type RouteProbe = {
  controller: AbortController
  result: Promise<string>
  readers: number
}
type Selection = {
  selected?: string
  reason?: RuntimeRouteFailover['reason']
  checkedAt: number
  retryAt?: number
  probe?: RouteProbe
}
type RoutePurpose = RuntimeRouteFailover['purpose']
function freshRouteAddress(selection: Selection | undefined, now: number) {
  if (selection && now - selection.checkedAt < 60000 && now < (selection.retryAt ?? Infinity))
    return selection.selected
}
export type RuntimeRoute =
  | { kind: 'saved'; address: string }
  | { kind: 'alternate'; address: string; reason: RuntimeRouteFailover['reason'] }
  | { kind: 'local'; address: string }
  | { kind: 'connect'; reason?: RuntimeRouteFailover['reason'] }
let version = 0
const listeners = new Set<() => void>()
export const publishRuntimeRouteChange = () => {
  version++
  for (const listener of listeners) listener()
}
export function recordRuntimeRouteFailover(purpose: RoutePurpose, route: RuntimeRoute) {
  if ('reason' in route && route.reason)
    recordClientAction('connecting', 'connection', {
      routeFailover: { purpose, reason: route.reason },
    })
}
export const runtimeRouteVersion = () => version
export function subscribeRuntimeRoutes(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
type RuntimeRoutes = Selection & {
  runtimeId: string
  addresses: string[]
  stream?: Selection
  streamCooldowns?: Map<string, number>
}
const routes = new Map<string, RuntimeRoutes>()
type DiscoveryGuard = { valid: boolean; readers: number }
// Entries live only while endpoint resolution is in flight. Invalidated readers retain
// their own guard, so replacing an entry can never make an old discovery valid again.
const discoveries = new Map<string, DiscoveryGuard>()
// Route imports also run before native web APIs are available.
let network: AbortController | undefined
export const runtimeNetworkSignal = () => (network ??= new AbortController()).signal

class RouteChangedError extends Error {
  constructor() {
    super('Runtime route metadata changed during discovery')
  }
}

/** Carry the paired identities and known addresses across a local network change. */
export function resetRuntimeNetworkRoutes() {
  const previousNetwork = network
  network = undefined
  for (const discovery of discoveries.values()) discovery.valid = false
  discoveries.clear()
  internetRoutes.clear()
  const previous = [...routes.entries()]
  for (const [id, { runtimeId, addresses }] of previous)
    routes.set(id, { runtimeId, addresses, checkedAt: 0 })
  const changed = new RouteChangedError()
  previousNetwork?.abort(changed)
  for (const [, saved] of previous) {
    saved.probe?.controller.abort(changed)
    saved.stream?.probe?.controller.abort(changed)
  }
  publishRuntimeRouteChange()
}

function clearRoutes(id: string) {
  const discovery = discoveries.get(id)
  if (discovery) discovery.valid = false
  discoveries.delete(id)
  const saved = routes.get(id)
  saved?.probe?.controller.abort(new RouteChangedError())
  saved?.stream?.probe?.controller.abort(new RouteChangedError())
  routes.delete(id)
  const changed = internetRoutes.delete(id + 'http') || internetRoutes.has(id + 'stream')
  internetRoutes.delete(id + 'stream')
  if (saved?.selected || saved?.stream?.selected || changed) publishRuntimeRouteChange()
}
// Work that still holds a connection captured before the opt-out must stop using LAN too.
const revokedLocalNetwork = new Set<string>()
const localNetworkKey = (connection: RuntimeConnection) =>
  JSON.stringify([connection.address, connection.token])
/** Runtimes reject account credentials outside their own tunnel, so only a paired device
 * token may use a direct route. */
export const canUseLocalNetwork = (connection: RuntimeConnection) =>
  isPeerAddress(connection.address) && !!connection.peer && !connection.accountSession
const localNetworkEnabled = (connection: RuntimeConnection) =>
  connection.localNetwork === true &&
  canUseLocalNetwork(connection) &&
  !revokedLocalNetwork.has(localNetworkKey(connection))
const localNetworkAddresses = (connection: RuntimeConnection) =>
  localNetworkEnabled(connection)
    ? (routes.get(key(connection))?.addresses ?? connection.alternateAddresses ?? [])
    : []
/** A tunnel is only the fallback once this computer has a local address to try first. */
export const prefersLocalNetwork = (connection: RuntimeConnection) =>
  !!connection.runtimeId && localNetworkAddresses(connection).length > 0
/** Change the opt-in and forget every learned local route, so turning it on starts from the
 * next authenticated snapshot and turning it off leaves only Dovo Connect. */
export function setLocalNetworkAccess(
  connection: RuntimeConnection,
  enabled: boolean,
): RuntimeConnection {
  if (!canUseLocalNetwork(connection))
    throw new Error('Pair this computer with a QR code to use its local network addresses.')
  return { ...connection, localNetwork: enabled || undefined, alternateAddresses: [] }
}
function connectFallback(connection: RuntimeConnection) {
  if (connection.internet) return connection.internet
  if (!connection.peer || !prefersLocalNetwork(connection)) return
  return {
    address: connection.address,
    token: connection.token,
    peer: connection.peer,
    runtimeId: connection.runtimeId,
  }
}
/** Replace cached routes when the owner accepts new pairing metadata. Discovery is cancelled
 * before any later operation selects an endpoint; already dispatched requests are not replayed. */
export function reconcileRuntimeRoutes(previous: RuntimeConnection, next: RuntimeConnection) {
  if (previous.address !== next.address || previous.token !== next.token)
    throw new Error('Cannot reconcile routes for a different pairing')
  if (previous.runtimeId && next.runtimeId && previous.runtimeId !== next.runtimeId)
    throw new Error('This address belongs to a different runtime. Pair it again.')
  const oldKey = key(previous)
  const nextKey = key(next)
  const saved = routes.get(oldKey)
  if (saved && next.runtimeId && saved.runtimeId !== next.runtimeId)
    throw new Error('This address belongs to a different runtime. Pair it again.')
  if (next.localNetwork) revokedLocalNetwork.delete(localNetworkKey(next))
  else if (previous.localNetwork) revokedLocalNetwork.add(localNetworkKey(previous))
  clearRoutes(oldKey)
  if (nextKey !== oldKey) clearRoutes(nextKey)
}

const key = (connection: RuntimeConnection) =>
  JSON.stringify([new URL(connection.address).origin, connection.token, connection.internet])
function origin(address: string) {
  const url = new URL(address)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    ['0.0.0.0', '[::]'].includes(url.hostname)
  )
    throw new Error('Invalid runtime route')
  return url.origin
}
/** Learn only from an authenticated snapshot; advertised routes never receive credentials
 * until their public descriptor matches this paired runtime's persistent identity. */
export function learnRuntimeRoutes(
  connection: RuntimeConnection,
  snapshot: RuntimeSnapshot,
): RuntimeConnection {
  if (!snapshot.runtimeId) return connection
  const localNetwork =
    localNetworkEnabled(connection) && snapshot.peerLocalNetworkSupported === true
  if (isPeerAddress(connection.address) && !localNetwork) {
    if (connection.runtimeId && connection.runtimeId !== snapshot.runtimeId)
      throw new Error('This connection belongs to a different runtime. Pair it again.')
    if (routes.has(key(connection))) clearRoutes(key(connection))
    return { ...connection, runtimeId: snapshot.runtimeId, alternateAddresses: [] }
  }
  if (connection.runtimeId && connection.runtimeId !== snapshot.runtimeId)
    throw new Error('This address belongs to a different runtime. Pair it again.')
  let addresses = [
    ...new Set(
      (snapshot.runtimeAddresses ?? []).flatMap((address) => {
        try {
          return [origin(address)]
        } catch {
          return []
        }
      }),
    ),
  ].slice(0, 16)
  const previous = routes.get(key(connection))
  if (previous) {
    if (previous.runtimeId !== snapshot.runtimeId)
      throw new Error('This address belongs to a different runtime. Pair it again.')
    if (
      previous.addresses.length === addresses.length &&
      previous.addresses.every((address) => addresses.includes(address))
    ) {
      // Interface enumeration order can change without changing available routes.
      addresses = previous.addresses
    } else {
      clearRoutes(key(connection))
      routes.set(key(connection), { runtimeId: snapshot.runtimeId, addresses, checkedAt: 0 })
    }
  } else {
    routes.set(key(connection), { runtimeId: snapshot.runtimeId, addresses, checkedAt: 0 })
  }
  return { ...connection, runtimeId: snapshot.runtimeId, alternateAddresses: addresses }
}
export function runtimeTransportAddress(
  connection: RuntimeConnection,
  purpose: RoutePurpose = 'http',
) {
  const fallback = internetRoutes.get(key(connection) + purpose)
  if (fallback) return peerTransportAddress(fallback.peerAddress) ?? fallback.address
  const saved = routes.get(key(connection))
  const selected = purpose === 'stream' ? saved?.stream?.selected : saved?.selected
  if (isPeerAddress(connection.address))
    return (
      (prefersLocalNetwork(connection) ? selected : undefined) ??
      peerTransportAddress(connection.address)
    )
  return selected ?? connection.address
}
/** The selected route for the next request. An established live stream retains its own route. */
export function selectedRuntimeRoute(
  connection: RuntimeConnection,
  purpose: RoutePurpose = 'http',
): RuntimeRoute {
  const saved = routes.get(key(connection))
  const selection = purpose === 'stream' ? saved?.stream : saved
  const fallback = internetRoutes.get(key(connection) + purpose)
  if (!fallback && selection?.selected && prefersLocalNetwork(connection))
    return { kind: 'local', address: selection.selected }
  if (fallback || isPeerAddress(connection.address))
    return { kind: 'connect', reason: fallback?.reason }
  return selection?.selected && selection.reason
    ? { kind: 'alternate', address: selection.selected, reason: selection.reason }
    : { kind: 'saved', address: new URL(connection.address).origin }
}
export function runtimeRouteLabel(route: RuntimeRoute) {
  switch (route.kind) {
    case 'saved':
      return `Saved address · ${route.address}`
    case 'alternate':
      return `Alternate address · ${route.address}`
    case 'local':
      return `Local network · ${route.address}`
    case 'connect':
      return route.reason ? 'Dovo Connect fallback' : 'Dovo Connect'
  }
}
/** Logical peer identity for the selected route, before its native loopback translation. */
export function runtimePeerAddress(connection: RuntimeConnection, purpose: RoutePurpose = 'http') {
  return (
    internetRoutes.get(key(connection) + purpose)?.peerAddress ??
    (isPeerAddress(connection.address) && selectedRuntimeRoute(connection, purpose).kind !== 'local'
      ? connection.address
      : undefined)
  )
}
export function invalidateRuntimeRoute(
  connection: RuntimeConnection,
  purpose: RoutePurpose = 'http',
  expectedAddress?: string,
) {
  if (
    expectedAddress !== undefined &&
    runtimeTransportAddress(connection, purpose) !== expectedAddress
  )
    return
  if (internetRoutes.delete(key(connection) + purpose)) publishRuntimeRouteChange()
  const saved = routes.get(key(connection))
  const selection = purpose === 'stream' ? saved?.stream : saved
  if (selection) {
    selection.checkedAt = -Infinity
    selection.probe?.controller.abort(new Error('Runtime route was invalidated'))
    selection.probe = undefined
  }
}
/** A timed-out request starts fresh discovery for the next operation. */
export function refreshTimedOutRuntimeRoute(
  connection: RuntimeConnection,
  purpose: RoutePurpose = 'http',
  failedOrigin: string,
  network: AbortSignal,
) {
  if (network.aborted || runtimeTransportAddress(connection, purpose) !== failedOrigin) return
  const routeKey = key(connection)
  const saved = routes.get(routeKey)
  if (!saved && !isPeerAddress(connection.address)) return
  const selection = purpose === 'stream' ? saved?.stream : saved
  // Another request may already be verifying the same address.
  if (selection?.probe) {
    if (internetRoutes.delete(routeKey + purpose)) publishRuntimeRouteChange()
  } else invalidateRuntimeRoute(connection, purpose, failedOrigin)
  void resolveRuntimeEndpoint(
    connection,
    AbortSignal.any([network, AbortSignal.timeout(5000)]),
    purpose,
  ).catch(() => undefined)
}
/** Upgrade failures must not displace a working HTTP route. Give a blocked proxy thirty
 * seconds to recover, while the stream can use another verified address of the same runtime. */
export function failRuntimeStreamingRoute(connection: RuntimeConnection, address: string) {
  if (internetRoutes.delete(key(connection) + 'stream')) publishRuntimeRouteChange()
  const saved = routes.get(key(connection))
  if (!saved) return
  const candidate = origin(address)
  const cooldowns = (saved.streamCooldowns ??= new Map())
  cooldowns.set(candidate, Date.now() + 30000)
  saved.stream?.probe?.controller.abort(new Error('Runtime stream route failed'))
  if (saved.stream) saved.stream.probe = undefined
  if (saved.stream?.selected === candidate) {
    saved.stream.selected = undefined
    saved.stream.checkedAt = 0
    publishRuntimeRouteChange()
  }
}
/** Resolve before sending a request, including mutations. Never replay an uncertain write
 * on another route. Prefer the configured origin among verified routes without a bearer token. */
async function resolveDirectRoute(
  connection: RuntimeConnection,
  signal: AbortSignal,
  purpose: RoutePurpose = 'http',
  timeoutMs = 3000,
) {
  if (signal.aborted) throw signal.reason
  if (isPeerAddress(connection.address) && !prefersLocalNetwork(connection))
    return resolvePeerTransport(connection.address, connection.peer, signal)
  let saved = routes.get(key(connection))
  if (!saved && connection.runtimeId) {
    saved = {
      runtimeId: connection.runtimeId,
      addresses: connection.alternateAddresses ?? [],
      checkedAt: 0,
    }
    routes.set(key(connection), saved)
  }
  if (!saved) return connection.address // Older runtimes retain their configured HTTP connection.
  if (connection.runtimeId && connection.runtimeId !== saved.runtimeId)
    throw new Error('This address belongs to a different runtime. Pair it again.')
  const selection = purpose === 'stream' ? (saved.stream ??= { checkedAt: 0 }) : saved
  const now = Date.now()
  for (const [address, expires] of saved.streamCooldowns ?? [])
    if (expires <= now) saved.streamCooldowns?.delete(address)
  // Reconsider preferred routes when a cooldown expires, even if the alternate was cached.
  const cached = freshRouteAddress(selection, now)
  if (cached) return cached
  // Share only route discovery, never requests or mutations. Each reader retains its
  // own cancellation; the last departing reader closes all remaining probes.
  let probe = selection.probe
  if (!probe) {
    const controller = new AbortController()
    probe = {
      controller,
      readers: 0,
      result: probeDirectRoutes(
        connection,
        saved,
        selection,
        controller.signal,
        purpose,
        timeoutMs,
      ),
    }
    selection.probe = probe
  }
  probe.readers++
  const waiting = AbortSignal.any([signal, probe.controller.signal])
  let onAbort: () => void = () => {}
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(waiting.reason)
    if (waiting.aborted) onAbort()
    else waiting.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([probe.result, cancelled])
  } finally {
    waiting.removeEventListener('abort', onAbort)
    if (--probe.readers === 0 && selection.probe === probe) {
      selection.probe = undefined
      probe.controller.abort()
    }
  }
}

async function probeDirectRoutes(
  connection: RuntimeConnection,
  saved: RuntimeRoutes,
  selection: Selection,
  signal: AbortSignal,
  purpose: RoutePurpose,
  timeoutMs = 3000,
) {
  const savedAddress = isPeerAddress(connection.address) ? undefined : connection.address
  const candidates = [
    ...new Set([...(savedAddress ? [savedAddress] : []), ...saved.addresses]),
  ].slice(0, 17)
  // Probe in parallel within one deadline: several stale interfaces must not consume
  // the entire caller timeout before a healthy VPN address is considered.
  const expectedId = saved.runtimeId
  const preferred = savedAddress && new URL(savedAddress).origin
  const probes = new AbortController()
  const verified = candidates.map(async (address) => {
    try {
      const candidate = origin(address)
      if (purpose === 'stream' && saved.streamCooldowns?.has(candidate)) return undefined
      const response = await fetch(new URL('/health', candidate), {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.any([signal, probes.signal, AbortSignal.timeout(timeoutMs)]),
      })
      if (!response.ok) return undefined
      const descriptor: unknown = await response.json()
      if (
        !descriptor ||
        typeof descriptor !== 'object' ||
        !('service' in descriptor) ||
        descriptor.service !== 'dovo-runtime' ||
        !('runtimeId' in descriptor) ||
        descriptor.runtimeId !== expectedId
      )
        return undefined
      return candidate
    } catch {
      return undefined
    }
  })
  let preferenceTimer: ReturnType<typeof setTimeout> | undefined
  try {
    const primary = verified[0]!
    // Give the saved address time to win without holding a ready VPN route until timeout.
    let selected =
      !preferred || verified.length === 1
        ? undefined
        : await Promise.race([
            primary,
            new Promise<undefined>((resolve) => {
              preferenceTimer = setTimeout(() => resolve(undefined), 200)
            }),
          ])
    clearTimeout(preferenceTimer)
    if (!selected && !signal.aborted)
      selected = await Promise.any(
        verified.map(async (probe) => (await probe) ?? Promise.reject()),
      ).catch(() => undefined)
    if (signal.aborted) throw signal.reason
    if (selected) {
      const reason =
        !preferred || selected === preferred
          ? undefined
          : purpose === 'stream' && saved.streamCooldowns?.has(preferred)
            ? 'saved-address-stream-failed'
            : 'saved-address-unreachable'
      const changed = selection.selected !== selected || selection.reason !== reason
      selection.selected = selected
      selection.reason = reason
      selection.checkedAt = Date.now()
      selection.retryAt =
        purpose === 'stream' ? Math.min(...(saved.streamCooldowns?.values() ?? [])) : undefined
      if (changed) {
        if (reason && !internetRoutes.has(key(connection) + purpose))
          recordRuntimeRouteFailover(purpose, { kind: 'alternate', address: selected, reason })
        publishRuntimeRouteChange()
      }
      return selected
    }
    if (selection.selected !== undefined) {
      selection.selected = undefined
      publishRuntimeRouteChange()
    }
    throw new Error(
      'No verified address for this paired runtime is reachable. Check its LAN or VPN connection.',
    )
  } finally {
    probes.abort()
  }
}

const internetRoutes = new Map<
  string,
  {
    address: string
    peerAddress: string
    checkedAt: number
    directRetryMs: number
    reason: RuntimeRouteFailover['reason']
  }
>()
const FIRST_DIRECT_RETRY_MS = 10_000
const MAX_DIRECT_RETRY_MS = 60_000
/** Choose the route and its own credential together, before sending anything. A failed
 * mutation is never replayed through the other transport. Explicit LAN/VPN pairing wins. */
export async function resolveRuntimeEndpoint(
  connection: RuntimeConnection,
  signal: AbortSignal,
  purpose: RoutePurpose = 'http',
) {
  if (signal.aborted) throw signal.reason
  const routeKey = key(connection)
  let guard = discoveries.get(routeKey)
  if (!guard) {
    guard = { valid: true, readers: 0 }
    discoveries.set(routeKey, guard)
  }
  guard.readers++
  const active = guard
  const checkGeneration = () => {
    if (!active.valid) throw new RouteChangedError()
  }
  try {
    const internet = connectFallback(connection)
    if (!internet) {
      const address = await resolveDirectRoute(connection, signal, purpose)
      checkGeneration()
      return { address, token: connection.token }
    }
    if (
      !connection.runtimeId ||
      connection.runtimeId !== internet.runtimeId ||
      internet.address !== peerAddress(internet.peer)
    )
      throw new Error('Internet fallback belongs to another computer')
    const id = key(connection) + purpose
    const saved = internetRoutes.get(id)
    if (saved) {
      if (Date.now() - saved.checkedAt >= saved.directRetryMs) {
        // Reconsider LAN/VPN without stopping traffic on the existing internet route.
        // One bounded background reader shares discovery with foreground readers;
        // cancellation or invalidation cannot resurrect a superseded selection.
        // Each miss waits longer, so a phone away from home stops probing every LAN address.
        saved.checkedAt = Date.now()
        saved.directRetryMs = Math.min(saved.directRetryMs * 2, MAX_DIRECT_RETRY_MS)
        void resolveDirectRoute(connection, AbortSignal.timeout(3500), purpose).then(
          () => {
            if (internetRoutes.get(id) !== saved) return
            internetRoutes.delete(id)
            recordRuntimeRouteFailover(purpose, selectedRuntimeRoute(connection, purpose))
            publishRuntimeRouteChange()
          },
          () => {
            // Unreachable LAN routes are expected while away; retain the fallback.
          },
        )
      }
      let address: string
      try {
        address = await resolvePeerTransport(internet.address, internet.peer, signal)
      } catch (error) {
        if (signal.aborted) throw signal.reason
        checkGeneration()
        const direct = routes.get(routeKey)
        const selected = freshRouteAddress(
          purpose === 'stream' ? direct?.stream : direct,
          Date.now(),
        )
        if (!internetRoutes.has(id) && direct?.runtimeId === connection.runtimeId && selected)
          return { address: selected, token: connection.token }
        throw error
      }
      checkGeneration()
      // A resolved tunnel keeps its credential even if discovery selected LAN in the meantime.
      if (internetRoutes.get(id) === saved && saved.address !== address) {
        saved.address = address
        publishRuntimeRouteChange()
      }
      return { address, token: internet.token }
    }
    // Overlap Dovo Connect tunnel negotiation with slow/blackholed LAN probes after a 250ms
    // head start while strictly preferring LAN/VPN whenever direct succeeds.
    const attemptStartedAt = Date.now()
    const peerAbort = new AbortController()
    let peerAttempt: Promise<string> | undefined
    const staggerTimer = setTimeout(() => {
      if (signal.aborted || peerAbort.signal.aborted) return
      peerAttempt = resolvePeerTransport(
        internet.address,
        internet.peer,
        AbortSignal.any([signal, peerAbort.signal]),
      )
      // Prevent unhandled rejection if direct succeeds and aborts the speculative attempt.
      void peerAttempt.catch(() => {})
    }, 250)
    try {
      const address = await resolveDirectRoute(connection, signal, purpose, 1500)
      clearTimeout(staggerTimer)
      peerAbort.abort(new Error('Direct runtime route succeeded'))
      checkGeneration()
      if (internetRoutes.delete(id)) publishRuntimeRouteChange()
      return { address, token: connection.token }
    } catch (error) {
      clearTimeout(staggerTimer)
      if (signal.aborted || error instanceof RouteChangedError) {
        peerAbort.abort(error)
        throw error
      }
      checkGeneration()
    }
    const address = await (peerAttempt ??
      resolvePeerTransport(internet.address, internet.peer, signal))
    checkGeneration()
    // If another concurrent request verified a direct LAN/VPN route while this WebRTC tunnel
    // was negotiating, keep the newer direct route instead of downgrading to internet fallback.
    const latestDirect = routes.get(routeKey)
    const latestSelection = purpose === 'stream' ? latestDirect?.stream : latestDirect
    const freshDirect = freshRouteAddress(latestSelection, Date.now())
    if (
      freshDirect &&
      latestDirect?.runtimeId === connection.runtimeId &&
      (latestSelection?.checkedAt ?? 0) > attemptStartedAt
    ) {
      return { address: freshDirect, token: connection.token }
    }
    const reason =
      purpose === 'stream' && routes.get(routeKey)?.streamCooldowns?.size
        ? 'direct-stream-unavailable'
        : 'direct-addresses-unreachable'
    if (!internetRoutes.has(id)) recordRuntimeRouteFailover(purpose, { kind: 'connect', reason })
    internetRoutes.set(id, {
      address,
      peerAddress: internet.address,
      checkedAt: Date.now(),
      directRetryMs: FIRST_DIRECT_RETRY_MS,
      reason,
    })
    publishRuntimeRouteChange()
    return { address, token: internet.token }
  } finally {
    if (--active.readers === 0 && discoveries.get(routeKey) === active) discoveries.delete(routeKey)
  }
}
