export const PEER_HEARTBEAT_HELLO = 'dovo-heartbeat-v1'
export const PEER_HEARTBEAT_INTERVAL_MS = 5000
export const PEER_HEARTBEAT_TIMEOUT_MS = 20000

/** Negotiate before probing: older computers close the ready channel on any message. */
export function createPeerHeartbeat(options: {
  send: (value: string) => void
  onTimeout: () => void
  connected: boolean
  onRoundTrip?: (milliseconds: number) => void
  intervalMs?: number
}) {
  let announced = false
  let enabled = false
  let stopped = false
  let connected = options.connected
  let intervalMs = Math.max(
    PEER_HEARTBEAT_INTERVAL_MS,
    options.intervalMs ?? PEER_HEARTBEAT_INTERVAL_MS,
  )
  let lastActivityAt = 0
  let pending: { deadline: number; sentAt?: number } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (delay: number) => {
    clearTimeout(timer)
    if (!stopped) timer = setTimeout(tick, Math.max(250, delay))
  }
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    timer = undefined
  }
  const send = (value: string) => {
    if (stopped) return
    try {
      options.send(value)
    } catch {
      stop()
      options.onTimeout()
    }
  }
  const announce = () => {
    if (announced || stopped) return
    announced = true
    send(PEER_HEARTBEAT_HELLO)
  }
  const tick = () => {
    if (stopped) return
    if (connected) {
      const now = Date.now()
      if (pending && now >= pending.deadline) {
        stop()
        options.onTimeout()
        return
      }
      if (!pending) {
        const remaining = lastActivityAt ? lastActivityAt + intervalMs - now : 0
        if (remaining > 0) {
          schedule(remaining)
          return
        }
        pending = { sentAt: now, deadline: now + PEER_HEARTBEAT_TIMEOUT_MS }
        send('ping')
      }
    }
    if (!stopped) schedule(pending ? PEER_HEARTBEAT_INTERVAL_MS : intervalMs)
  }
  return {
    announce,
    stop,
    noteActivity() {
      if (stopped) return
      lastActivityAt = Date.now()
    },
    setIntervalMs(milliseconds: number) {
      const next = Math.max(PEER_HEARTBEAT_INTERVAL_MS, milliseconds)
      if (stopped || intervalMs === next) return
      intervalMs = next
      if (enabled && !pending) schedule(intervalMs)
    },
    setConnected(value: boolean) {
      if (stopped || connected === value) return
      connected = value
      // The ordered channel can still deliver the outstanding probe after ICE recovers.
      if (connected && pending) pending = { deadline: Date.now() + PEER_HEARTBEAT_TIMEOUT_MS }
    },
    receive: (value: unknown) => {
      if (stopped) return false
      if (value === PEER_HEARTBEAT_HELLO) {
        if (!enabled) {
          enabled = true
          announce()
          if (!stopped) schedule(intervalMs)
        }
      } else if (enabled && value === 'ping') {
        lastActivityAt = Date.now()
        send('pong')
      } else if (enabled && value === 'pong') {
        const sentAt = pending?.sentAt
        pending = undefined
        lastActivityAt = Date.now()
        if (connected && sentAt !== undefined)
          options.onRoundTrip?.(Math.max(0, Date.now() - sentAt))
      } else return false
      return true
    },
  }
}
