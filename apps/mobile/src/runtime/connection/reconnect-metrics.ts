import type { RuntimeConnection } from '@dovo/protocol'

export type ReconnectRouteKind = 'lan-http' | 'vpn-http' | 'https' | 'peer' | 'unknown'

export type ReconnectRunSample = {
  readonly id: string
  readonly route: ReconnectRouteKind
  readonly transport: 'websocket' | 'http'
  readonly foregroundedAt: number
  readonly connectedAt?: number
  readonly firstSnapshotAt?: number
  readonly firstLiveReplyAt?: number
  readonly baselineRequests: number
  readonly outcome: 'succeeded' | 'failed'
  readonly error?: string
  readonly draftPreserved?: boolean
}

export type ReconnectPhaseMetrics = {
  readonly count: number
  readonly medianMs: number | null
  readonly p95Ms: number | null
}

export type ReconnectRouteSummary = {
  readonly route: ReconnectRouteKind
  readonly runs: number
  readonly succeeded: number
  readonly failed: number
  readonly duplicateBaselines: number
  readonly draftsLost: number
  readonly foregroundToConnect: ReconnectPhaseMetrics
  readonly connectToSnapshot: ReconnectPhaseMetrics
  readonly snapshotToVisibleReply: ReconnectPhaseMetrics
  readonly totalToVisibleReply: ReconnectPhaseMetrics
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return false
  const [a, b] = parts
  if (a === 10 || a === 127) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return false
}

function isVpnOverlayHost(host: string): boolean {
  const lower = host.toLowerCase()
  if (
    lower.endsWith('.ts.net') ||
    lower.endsWith('.netbird.cloud') ||
    lower.endsWith('.netbird.selfhosted')
  )
    return true
  const parts = host.split('.').map(Number)
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts
    // Carrier-grade NAT 100.64.0.0/10 (Tailscale & NetBird overlay range)
    if (a === 100 && b >= 64 && b <= 127) return true
  }
  return false
}

/**
 * Classifies a runtime connection route without altering or upgrading HTTP addresses (#22).
 * Preserves pairing tokens, LAN HTTP, Tailscale/NetBird VPN HTTP, and peer routes.
 */
export function classifyConnectionRoute(
  connection: Pick<RuntimeConnection, 'address' | 'peer' | 'internet'> | null | undefined,
): ReconnectRouteKind {
  if (!connection?.address) return 'unknown'
  const raw = connection.address.trim()
  if (raw.startsWith('peer://') || raw.startsWith('relay://')) return 'peer'
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:') return 'https'
    if (url.protocol === 'http:') {
      if (isVpnOverlayHost(url.hostname)) return 'vpn-http'
      if (
        isPrivateIpv4(url.hostname) ||
        url.hostname === 'localhost' ||
        url.hostname.endsWith('.local')
      )
        return 'lan-http'
      return 'lan-http'
    }
  } catch {
    if (connection.peer) return 'peer'
  }
  return 'unknown'
}

export function percentileMs(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.ceil((p / 100) * sorted.length) - 1
  const index = Math.max(0, Math.min(sorted.length - 1, rank))
  return sorted[index] ?? null
}

export function medianMs(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]!
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
}

function summarizePhase(values: readonly number[]): ReconnectPhaseMetrics {
  return {
    count: values.length,
    medianMs: medianMs(values),
    p95Ms: percentileMs(values, 95),
  }
}

/** Computes per-route median and p95 reconnect phase metrics, including failed runs (#22). */
export function summarizeReconnectMetrics(
  runs: readonly ReconnectRunSample[],
): Record<ReconnectRouteKind, ReconnectRouteSummary> {
  const routes: ReconnectRouteKind[] = ['lan-http', 'vpn-http', 'https', 'peer', 'unknown']
  const result = {} as Record<ReconnectRouteKind, ReconnectRouteSummary>

  for (const route of routes) {
    const matching = runs.filter((run) => run.route === route)
    const foregroundToConnect: number[] = []
    const connectToSnapshot: number[] = []
    const snapshotToVisibleReply: number[] = []
    const totalToVisibleReply: number[] = []
    let succeeded = 0
    let failed = 0
    let duplicateBaselines = 0
    let draftsLost = 0

    for (const run of matching) {
      if (run.outcome === 'succeeded') succeeded += 1
      else failed += 1
      if (run.baselineRequests > 1) duplicateBaselines += run.baselineRequests - 1
      if (run.draftPreserved === false) draftsLost += 1

      if (run.connectedAt !== undefined) {
        foregroundToConnect.push(Math.max(0, run.connectedAt - run.foregroundedAt))
      }
      if (run.connectedAt !== undefined && run.firstSnapshotAt !== undefined) {
        connectToSnapshot.push(Math.max(0, run.firstSnapshotAt - run.connectedAt))
      }
      if (run.firstSnapshotAt !== undefined && run.firstLiveReplyAt !== undefined) {
        snapshotToVisibleReply.push(Math.max(0, run.firstLiveReplyAt - run.firstSnapshotAt))
      }
      if (run.firstLiveReplyAt !== undefined) {
        totalToVisibleReply.push(Math.max(0, run.firstLiveReplyAt - run.foregroundedAt))
      }
    }

    result[route] = {
      route,
      runs: matching.length,
      succeeded,
      failed,
      duplicateBaselines,
      draftsLost,
      foregroundToConnect: summarizePhase(foregroundToConnect),
      connectToSnapshot: summarizePhase(connectToSnapshot),
      snapshotToVisibleReply: summarizePhase(snapshotToVisibleReply),
      totalToVisibleReply: summarizePhase(totalToVisibleReply),
    }
  }

  return result
}

/**
 * Stateful tracker that times each reconnect stage per connection generation and
 * suppresses duplicate baseline fetches once one live baseline has been claimed (#22).
 */
export class ReconnectTraceTracker {
  private active: {
    id: string
    generation: number
    route: ReconnectRouteKind
    transport: 'websocket' | 'http'
    foregroundedAt: number
    connectedAt?: number
    firstSnapshotAt?: number
    firstLiveReplyAt?: number
    baselineRequests: number
    baselineClaimed: boolean
    draftPreserved?: boolean
  } | null = null

  private completed: ReconnectRunSample[] = []
  private sequence = 0

  begin(
    route: ReconnectRouteKind,
    generation: number,
    now = Date.now(),
    draftPreserved?: boolean,
  ): string {
    this.sequence += 1
    const id = `reconnect-${this.sequence}`
    this.active = {
      id,
      generation,
      route,
      transport: 'websocket',
      foregroundedAt: now,
      baselineRequests: 0,
      baselineClaimed: false,
      draftPreserved,
    }
    return id
  }

  /**
   * Claims the single baseline fetch for the active connection generation.
   * Returns false if another path (e.g., WebSocket snapshot vs HTTP fallback) already claimed it.
   */
  claimBaseline(generation: number, transport: 'websocket' | 'http'): boolean {
    if (!this.active || this.active.generation !== generation) return true
    if (this.active.baselineClaimed) return false
    this.active.baselineClaimed = true
    this.active.baselineRequests += 1
    this.active.transport = transport
    return true
  }

  markConnected(generation: number, now = Date.now()): void {
    if (!this.active || this.active.generation !== generation) return
    if (this.active.connectedAt === undefined) this.active.connectedAt = now
  }

  markFirstSnapshot(generation: number, transport: 'websocket' | 'http', now = Date.now()): void {
    if (!this.active || this.active.generation !== generation) return
    if (!this.active.baselineClaimed) {
      this.active.baselineClaimed = true
      this.active.baselineRequests += 1
    }
    if (this.active.connectedAt === undefined) this.active.connectedAt = now
    if (this.active.firstSnapshotAt === undefined) {
      this.active.firstSnapshotAt = now
      this.active.transport = transport
    }
  }

  markFirstVisibleReply(
    now = Date.now(),
    options?: { readonly draftPreserved?: boolean },
  ): ReconnectRunSample | null {
    if (!this.active) return null
    const run = this.active
    if (run.firstSnapshotAt === undefined) return null
    run.firstLiveReplyAt = now
    if (options?.draftPreserved !== undefined) run.draftPreserved = options.draftPreserved
    const sample: ReconnectRunSample = {
      id: run.id,
      route: run.route,
      transport: run.transport,
      foregroundedAt: run.foregroundedAt,
      connectedAt: run.connectedAt,
      firstSnapshotAt: run.firstSnapshotAt,
      firstLiveReplyAt: run.firstLiveReplyAt,
      baselineRequests: run.baselineRequests,
      outcome: 'succeeded',
      draftPreserved: run.draftPreserved,
    }
    return this.record(sample)
  }

  markFailed(
    error: string,
    options?: { readonly generation?: number; readonly draftPreserved?: boolean },
  ): ReconnectRunSample | null {
    if (!this.active) return null
    if (options?.generation !== undefined && this.active.generation !== options.generation)
      return null
    const run = this.active
    const sample: ReconnectRunSample = {
      id: run.id,
      route: run.route,
      transport: run.transport,
      foregroundedAt: run.foregroundedAt,
      connectedAt: run.connectedAt,
      firstSnapshotAt: run.firstSnapshotAt,
      baselineRequests: run.baselineRequests,
      outcome: 'failed',
      error,
      draftPreserved: options?.draftPreserved ?? run.draftPreserved,
    }
    return this.record(sample)
  }

  cancel() {
    this.active = null
  }

  private record(sample: ReconnectRunSample) {
    this.completed.push(sample)
    if (this.completed.length > 100) this.completed.shift()
    this.active = null
    return sample
  }

  history(): readonly ReconnectRunSample[] {
    return this.completed
  }

  summary(): Record<ReconnectRouteKind, ReconnectRouteSummary> {
    return summarizeReconnectMetrics(this.completed)
  }
}
