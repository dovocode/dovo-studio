export type PeerRoute = 'direct' | 'relay'

function report(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined
}

/** Only the selected pair describes traffic. Gathered relay candidates prove nothing. */
export function selectedPeerRoute(stats: ReadonlyMap<unknown, unknown>): PeerRoute | undefined {
  let pair: Record<string, unknown> | undefined
  for (const value of stats.values()) {
    const transport = report(value)
    if (transport?.type === 'transport' && typeof transport.selectedCandidatePairId === 'string') {
      pair = report(stats.get(transport.selectedCandidatePairId))
      if (pair) break
    }
  }
  if (!pair) {
    const selected = [...stats.values()]
      .map(report)
      .filter((value) => value?.type === 'candidate-pair' && value.selected === true)
    if (selected.length === 1) pair = selected[0]
  }
  if (pair?.type !== 'candidate-pair' || pair.state !== 'succeeded') return undefined
  const local = report(stats.get(pair.localCandidateId))
  const remote = report(stats.get(pair.remoteCandidateId))
  if (local?.candidateType === 'relay' || remote?.candidateType === 'relay') return 'relay'
  const direct = (candidate: Record<string, unknown> | undefined) =>
    ['host', 'srflx', 'prflx'].some((type) => candidate?.candidateType === type)
  return direct(local) && direct(remote) ? 'direct' : undefined
}

const STATS_TIMEOUT_MS = 5000
const STATS_INTERVAL_MS = 5000

/** A stats read cannot be canceled. Bound the result's lifetime and keep one read in flight. */
export function monitorPeerRoute(options: {
  getStats: () => Promise<ReadonlyMap<unknown, unknown>>
  onRoute: (route: PeerRoute | undefined) => void
}) {
  let connected = false
  let stopped = false
  let reading = false
  let timedOut = false
  let revision = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (callback: () => void, delay: number) => {
    timer = setTimeout(callback, delay)
    const handle: unknown = timer
    if (
      handle &&
      typeof handle === 'object' &&
      'unref' in handle &&
      typeof handle.unref === 'function'
    )
      handle.unref()
  }
  const refresh = async () => {
    if (stopped || !connected) return
    if (reading) {
      // The TURN renewal timer can recheck a read that timed out earlier.
      if (timedOut) options.onRoute(undefined)
      return
    }
    clearTimeout(timer)
    reading = true
    timedOut = false
    const current = revision
    schedule(() => {
      timedOut = true
      if (connected) options.onRoute(undefined)
    }, STATS_TIMEOUT_MS)
    let route: PeerRoute | undefined
    try {
      route = selectedPeerRoute(await options.getStats())
    } catch {
      // A missing report leaves the selected route unknown.
    }
    clearTimeout(timer)
    reading = false
    if (stopped || !connected) return
    if (timedOut || current !== revision) {
      void refresh()
      return
    }
    options.onRoute(route)
    if (!stopped && connected && !reading) schedule(() => void refresh(), STATS_INTERVAL_MS)
  }
  return {
    refresh,
    setConnected(value: boolean) {
      revision++
      connected = value
      if (value) void refresh()
      else if (!reading) clearTimeout(timer)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}

/** Counts only; never expose candidate addresses, SDP, ICE passwords or relay credentials. */
export function peerCandidateCounts(sdp: string) {
  const counts = { host: 0, srflx: 0, prflx: 0, relay: 0 }
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith('a=candidate:')) continue
    const type = /\styp (host|srflx|prflx|relay)(?:\s|$)/.exec(line)?.[1]
    if (type === 'host' || type === 'srflx' || type === 'prflx' || type === 'relay') counts[type]++
  }
  return counts
}
