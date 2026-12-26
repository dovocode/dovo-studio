import {
  peerAddress,
  registerPeerTransport,
  PEER_CONNECTION_ERROR,
  PEER_HEARTBEAT_INTERVAL_MS,
  isPeerAddress,
  selectedRuntimeRoute,
  type PeerConfig,
  type RuntimeConnection,
} from '@dovo/protocol'
import { isPowerConstrained, subscribePowerConstrained } from '../state/power'

type Tunnel = Awaited<ReturnType<typeof import('./peer-native').openPeerTunnel>>
const configs = new Map<string, PeerConfig>()
const tunnels = new Map<string, Tunnel>()
const pending = new Map<string, Promise<Tunnel>>()
const attempts = new Map<string, AbortController>()
const consumers = new Map<string, { readers: number; preconnect: boolean }>()
const replacing = new Map<string, AbortController>()
const retiringTimers = new Set<ReturnType<typeof setTimeout>>()
const retiringTunnels = new Set<Tunnel>()
/** How long an established tunnel outlives a switch to another app. */
export const PEER_BACKGROUND_GRACE_MS = 10_000
const RESUME_PROBE_MS = 750
const verifying = new Map<string, Promise<void>>()
let background: { startedAt: number; cancelDeadline: () => void } | undefined
let active = true
let online = true
let internetReachable: boolean | undefined
let networkType: string | undefined
let networkRoute: string | undefined
const desiredHeartbeatIntervalMs = () => {
  if (isPowerConstrained()) return 30_000
  if (networkType?.toLowerCase() === 'cellular') return 15_000
  return PEER_HEARTBEAT_INTERVAL_MS
}
const syncTunnelHeartbeats = () => {
  const interval = desiredHeartbeatIntervalMs()
  for (const tunnel of tunnels.values()) tunnel.setHeartbeatInterval?.(interval)
}
subscribePowerConstrained(syncTunnelHeartbeats)
let generation = 0
let version = 0
const listeners = new Set<() => void>()
const publish = () => {
  version++
  for (const listener of listeners) listener()
}
export const peerConnectionVersion = () => version
export const subscribePeerConnections = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const peerConnectionReady = (address: string) => tunnels.get(address)?.alive() ?? false
/** A computer reached over its local network needs no tunnel. */
export const connectionReady = (connection: RuntimeConnection) =>
  !isPeerAddress(connection.address) ||
  selectedRuntimeRoute(connection).kind === 'local' ||
  peerConnectionReady(connection.address)
export const peerConnectionRoute = (address: string) => {
  const tunnel = tunnels.get(address)
  return tunnel?.alive() ? tunnel.route() : undefined
}

export function preparePeerConnection(config: PeerConfig) {
  const address = peerAddress(config)
  configs.set(address, config)
  return address
}
export function replacePeerConnection(config: PeerConfig) {
  const address = preparePeerConnection(config)
  closePeerConnection(address)
}
function closePeerConnection(address: string) {
  const attempt = attempts.get(address)
  const replacement = replacing.get(address)
  const tunnel = tunnels.get(address)
  attempts.delete(address)
  replacing.delete(address)
  pending.delete(address)
  consumers.delete(address)
  tunnels.delete(address)
  verifying.delete(address)
  attempt?.abort()
  replacement?.abort()
  tunnel?.close()
  publish()
}
/** Stops negotiations and replacements without touching established tunnels. */
function cancelNegotiations() {
  generation++
  const previousAttempts = [...attempts.values()]
  const previousReplacements = [...replacing.values()]
  const previousTunnels = [...retiringTunnels]
  attempts.clear()
  replacing.clear()
  pending.clear()
  consumers.clear()
  for (const timer of retiringTimers) clearTimeout(timer)
  retiringTimers.clear()
  retiringTunnels.clear()
  for (const attempt of previousAttempts) attempt.abort()
  for (const replacement of previousReplacements) replacement.abort()
  for (const tunnel of previousTunnels) tunnel.close()
}
export function closePeerConnections() {
  const previousTunnels = [...tunnels.values()]
  tunnels.clear()
  verifying.clear()
  cancelNegotiations()
  for (const tunnel of previousTunnels) tunnel.close()
  publish()
}
export function setPeerConnectionsActive(value: boolean) {
  background?.cancelDeadline()
  background = undefined
  const changed = active !== value
  active = value
  if (!active) closePeerConnections()
  else if (changed) publish()
}
type Schedule = (callback: () => void, milliseconds: number) => () => void
const scheduleTimer: Schedule = (callback, milliseconds) => {
  const timer = setTimeout(callback, milliseconds)
  return () => clearTimeout(timer)
}
export function setPeerConnectionsAppState(
  state: string | null | undefined,
  schedule: Schedule = scheduleTimer,
) {
  // iOS becomes inactive for Control Center, Face ID and permission prompts.
  // Only a real background transition should invalidate the connection.
  if (state === 'background') enterBackground(schedule)
  else if (state === 'active') enterForeground()
}
function enterBackground(schedule: Schedule) {
  if (background) return
  active = false
  verifying.clear()
  cancelNegotiations()
  background = {
    startedAt: Date.now(),
    cancelDeadline: schedule(() => setPeerConnectionsActive(false), PEER_BACKGROUND_GRACE_MS),
  }
  publish()
}
function enterForeground() {
  // iOS can suspend JavaScript before the deadline runs, so the clock decides as well.
  const elapsed = background ? Date.now() - background.startedAt : 0
  if (elapsed < 0 || elapsed > PEER_BACKGROUND_GRACE_MS) closePeerConnections()
  else if (background) for (const [address, tunnel] of tunnels) verifyKeptTunnel(address, tunnel)
  setPeerConnectionsActive(true)
}
/** The operating system can drop a socket during a short switch without reporting it. Requests
 * wait for this check, so none of them is sent into a dead tunnel. */
function verifyKeptTunnel(address: string, tunnel: Tunnel) {
  const check = answersHealthCheck(tunnel).then((healthy) => {
    if (verifying.get(address) !== check) return
    verifying.delete(address)
    if (healthy || tunnels.get(address) !== tunnel) return
    closePeerConnection(address)
    void ensure(address, { preconnect: true }).catch(() => {
      // The next request reports why the computer cannot be reached.
    })
  })
  verifying.set(address, check)
}
async function answersHealthCheck(tunnel: Tunnel) {
  if (!tunnel.alive()) return false
  const controller = new AbortController()
  const deadline = setTimeout(() => controller.abort(), RESUME_PROBE_MS)
  try {
    const response = await fetch(tunnel.address + '/health', { signal: controller.signal })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(deadline)
  }
}
export function setPeerConnectionNetwork(state: {
  type?: string
  isConnected?: boolean
  isInternetReachable?: boolean | null
  routeKey?: string
}) {
  const route = typeof state.routeKey === 'string' ? state.routeKey : undefined
  const changedType =
    state.type !== undefined && networkType !== undefined && networkType !== state.type
  const changedRoute = route !== undefined && networkRoute !== undefined && route !== networkRoute
  const reachable =
    typeof state.isInternetReachable === 'boolean' ? state.isInternetReachable : undefined
  const becameReachable = internetReachable === false && reachable === true
  const lostReachability = reachable === false
  networkType = state.type ?? networkType
  if (reachable !== undefined) internetReachable = reachable
  else if (state.isConnected === false) internetReachable = false
  if (route !== undefined || changedType || state.isConnected === false) networkRoute = route
  const reconnected = !online && state.isConnected === true
  online = state.isConnected ?? online
  const changed = changedType || changedRoute
  if (changed || state.isConnected === false) {
    closePeerConnections()
  } else if (lostReachability) {
    // Keep already-established direct LAN/VPN tunnels alive (their heartbeat probes will detect real drops),
    // while aborting pending negotiations and closing internet-dependent relay tunnels.
    generation++
    const previousAttempts = [...attempts.values()]
    const previousReplacements = [...replacing.values()]
    attempts.clear()
    replacing.clear()
    pending.clear()
    for (const attempt of previousAttempts) attempt.abort()
    for (const replacement of previousReplacements) replacement.abort()
    for (const [address, tunnel] of tunnels) {
      if (tunnel.route?.() !== 'direct') {
        tunnels.delete(address)
        consumers.delete(address)
        tunnel.close()
      }
    }
    publish()
  } else if (reconnected || becameReachable) {
    publish()
  }
  syncTunnelHeartbeats()
  return online && (changed || reconnected || becameReachable)
}
export function forgetPeerConnection(address: string) {
  configs.delete(address)
  closePeerConnection(address)
}
/** Make-before-break replacement when TURN relay credentials approach expiry so active
 * streams and requests finish cleanly instead of hard-dropping. */
function refreshExpiringTunnel(address: string, expiring: Tunnel) {
  if (!active || !online || replacing.has(address) || tunnels.get(address) !== expiring) return
  const selected = configs.get(address)
  if (!selected) return
  const revision = generation
  const controller = new AbortController()
  replacing.set(address, controller)
  void import('./peer-native')
    .then(({ openPeerTunnel }) =>
      openPeerTunnel(
        selected,
        publish,
        controller.signal,
        publish,
        () => {
          const current = tunnels.get(address)
          if (current) refreshExpiringTunnel(address, current)
        },
        { heartbeatIntervalMs: desiredHeartbeatIntervalMs() },
      ),
    )
    .then((replacement) => {
      if (
        !active ||
        generation !== revision ||
        !configs.has(address) ||
        tunnels.get(address) !== expiring
      ) {
        replacement.close()
        return
      }
      tunnels.set(address, replacement)
      publish()
      retiringTunnels.add(expiring)
      const timer = setTimeout(() => {
        retiringTimers.delete(timer)
        retiringTunnels.delete(expiring)
        expiring.close()
      }, 15_000)
      retiringTimers.add(timer)
    })
    .catch(() => {})
    .finally(() => {
      if (replacing.get(address) === controller) replacing.delete(address)
    })
}
async function ensure(address: string, options?: { preconnect?: boolean }) {
  const verification = verifying.get(address)
  if (verification) await verification
  if (!active) throw new Error('Open Dovo to reconnect directly to your computer.')
  if (!online)
    throw new Error('No network connection. Reconnect to Wi-Fi or cellular to reach your computer.')
  // Saved settings own relay consent. A stale request/cache cannot turn it back on.
  const saved = tunnels.get(address)
  if (saved?.alive()) return saved
  saved?.close()
  tunnels.delete(address)
  const current = pending.get(address)
  if (current) {
    if (options?.preconnect) {
      const owner = consumers.get(address) ?? { readers: 0, preconnect: false }
      owner.preconnect = true
      consumers.set(address, owner)
    }
    return current
  }
  const selected = configs.get(address)
  if (!selected) throw new Error('Scan a new internet pairing QR code from your computer.')
  const revision = generation
  const attempt = new AbortController()
  attempts.set(address, attempt)
  const owner = consumers.get(address) ?? { readers: 0, preconnect: false }
  if (options?.preconnect) owner.preconnect = true
  consumers.set(address, owner)
  const connecting = import('./peer-native')
    .then(({ openPeerTunnel }) =>
      openPeerTunnel(
        selected,
        publish,
        attempt.signal,
        publish,
        () => {
          const live = tunnels.get(address)
          if (live) refreshExpiringTunnel(address, live)
        },
        { heartbeatIntervalMs: desiredHeartbeatIntervalMs() },
      ),
    )
    .then((tunnel) => {
      if (
        !active ||
        generation !== revision ||
        !configs.has(address) ||
        pending.get(address) !== connecting
      ) {
        tunnel.close()
        throw new Error('Internet connection was closed')
      }
      tunnels.set(address, tunnel)
      publish()
      return tunnel
    })
    .finally(() => {
      if (pending.get(address) === connecting) {
        pending.delete(address)
        consumers.delete(address)
      }
      if (attempts.get(address) === attempt) attempts.delete(address)
    })
  pending.set(address, connecting)
  return connecting
}
/** Start the selected peer while cached UI restores. Requests share this negotiation;
 * explicit LAN/VPN profiles retain their direct-route preference. */
export async function preconnectPeerConnection(address: string) {
  if (!active || !online) return
  await ensure(address, { preconnect: true })
}
registerPeerTransport({
  address: (address) => {
    const tunnel = tunnels.get(address)
    return tunnel?.alive() ? tunnel.address : undefined
  },
  resolve: async (address, config, signal) => {
    if (signal.aborted) throw signal.reason
    const owner = consumers.get(address) ?? { readers: 0, preconnect: false }
    owner.readers++
    consumers.set(address, owner)
    let released = false
    const release = () => {
      if (released) return
      released = true
      if (consumers.get(address) !== owner) return
      owner.readers = Math.max(0, owner.readers - 1)
      if (owner.readers === 0 && !owner.preconnect && pending.has(address)) {
        const attempt = attempts.get(address)
        attempts.delete(address)
        pending.delete(address)
        consumers.delete(address)
        attempt?.abort()
      }
    }
    return new Promise<string>((resolve, reject) => {
      const abort = () => {
        release()
        reject(signal.reason ?? new Error(PEER_CONNECTION_ERROR))
      }
      signal.addEventListener('abort', abort, { once: true })
      void ensure(address)
        .then((tunnel) => {
          if (tunnels.get(address) !== tunnel || !tunnel.alive())
            reject(new Error('Internet connection was closed'))
          else resolve(tunnel.address)
        }, reject)
        .finally(() => {
          release()
          signal.removeEventListener('abort', abort)
        })
    })
  },
})
