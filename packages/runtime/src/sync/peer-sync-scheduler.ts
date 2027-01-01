import { Schema } from 'effect'
import type { MeshwareFabric } from '../meshware/meshware-fabric.js'
import type { TacticCommons } from '../tactics/tactic-commons.js'
import { now, type RuntimeRecordStore } from '../storage/runtime-records.js'

const meshwareSubscriptionSchema = Schema.Struct({
  channelId: Schema.String,
  peerUrl: Schema.String,
  actorId: Schema.String,
  peerToken: Schema.optional(Schema.String),
})

const tacticMirrorSchema = Schema.Struct({
  url: Schema.String,
  label: Schema.optional(Schema.String),
  bearerToken: Schema.optional(Schema.String),
})

const peerSyncConfigSchema = Schema.Struct({
  enabled: Schema.Boolean,
  intervalSeconds: Schema.Number,
  autoDiscoverPairedPeers: Schema.Boolean,
  syncTactics: Schema.Boolean,
  meshwareSubscriptions: Schema.Array(meshwareSubscriptionSchema),
  tacticMirrorUrls: Schema.optional(Schema.Array(tacticMirrorSchema)),
  updatedAt: Schema.String,
})

export type PeerSyncSubscription = Schema.Schema.Type<typeof meshwareSubscriptionSchema>
export type TacticMirrorTarget = Schema.Schema.Type<typeof tacticMirrorSchema>
export type PeerSyncConfig = Schema.Schema.Type<typeof peerSyncConfigSchema>

export interface DiscoveredPeerEndpoint {
  id: string
  name: string
  address: string
  token?: string
}

export interface PeerSyncRunSummary {
  ranAt: string
  syncedChannels: number
  syncedTacticPeers: number
  discoveredPeers: number
  errors: string[]
}

export interface PeerSyncStatus {
  config: PeerSyncConfig
  running: boolean
  totalRuns: number
  discoveredPeers: Array<{ id: string; name: string; address: string }>
  lastRun?: PeerSyncRunSummary
}

const CONFIG_KEY = 'default'

/**
 * Reversible background scheduler syncing Meshware channels and signed Tactic Commons bundles
 * across plain-HTTP LAN/Tailscale or HTTPS peers without requiring any central cloud service.
 */
export class PeerSyncScheduler {
  private readonly configs
  private timer?: NodeJS.Timeout
  private closed = false
  private inFlight?: Promise<PeerSyncRunSummary>
  private totalRuns = 0
  private lastRun?: PeerSyncRunSummary

  constructor(
    store: RuntimeRecordStore,
    private readonly meshware: MeshwareFabric,
    private readonly tactics: TacticCommons,
    private readonly discoverPeers: () => DiscoveredPeerEndpoint[],
  ) {
    this.configs = store.collection('peer_sync_config', peerSyncConfigSchema)
    if (this.getConfig().enabled) {
      this.scheduleTimer()
    }
  }

  getConfig(): PeerSyncConfig {
    return (
      this.configs.get(CONFIG_KEY) ?? {
        enabled: false,
        intervalSeconds: 120,
        autoDiscoverPairedPeers: true,
        syncTactics: true,
        meshwareSubscriptions: [],
        tacticMirrorUrls: [],
        updatedAt: now(),
      }
    )
  }

  configure(patch: {
    enabled?: boolean
    intervalSeconds?: number
    autoDiscoverPairedPeers?: boolean
    syncTactics?: boolean
    meshwareSubscriptions?: readonly PeerSyncSubscription[]
    tacticMirrorUrls?: readonly TacticMirrorTarget[]
  }): PeerSyncStatus {
    const current = this.getConfig()
    const intervalSeconds =
      patch.intervalSeconds !== undefined
        ? Math.max(15, Math.min(3600, Math.trunc(patch.intervalSeconds)))
        : current.intervalSeconds
    const next: PeerSyncConfig = {
      enabled: patch.enabled ?? current.enabled,
      intervalSeconds,
      autoDiscoverPairedPeers: patch.autoDiscoverPairedPeers ?? current.autoDiscoverPairedPeers,
      syncTactics: patch.syncTactics ?? current.syncTactics,
      meshwareSubscriptions: patch.meshwareSubscriptions
        ? [...patch.meshwareSubscriptions]
        : [...current.meshwareSubscriptions],
      tacticMirrorUrls: patch.tacticMirrorUrls
        ? [...patch.tacticMirrorUrls]
        : [...(current.tacticMirrorUrls ?? [])],
      updatedAt: now(),
    }
    this.configs.put(CONFIG_KEY, next)
    this.clearTimer()
    if (next.enabled) this.scheduleTimer()
    return this.status()
  }

  subscribeChannel(subscription: PeerSyncSubscription): PeerSyncStatus {
    const current = this.getConfig()
    const filtered = current.meshwareSubscriptions.filter(
      (entry) =>
        !(entry.channelId === subscription.channelId && entry.peerUrl === subscription.peerUrl),
    )
    return this.configure({
      meshwareSubscriptions: [...filtered, subscription],
    })
  }

  unsubscribeChannel(channelId: string, peerUrl?: string): PeerSyncStatus {
    const current = this.getConfig()
    const remaining = current.meshwareSubscriptions.filter(
      (entry) =>
        entry.channelId !== channelId || (peerUrl !== undefined && entry.peerUrl !== peerUrl),
    )
    return this.configure({ meshwareSubscriptions: remaining })
  }

  private safeDiscoveredPeers(): DiscoveredPeerEndpoint[] {
    try {
      return this.discoverPeers().filter(
        (peer) => peer.address.startsWith('http://') || peer.address.startsWith('https://'),
      )
    } catch {
      return []
    }
  }

  status(): PeerSyncStatus {
    const config = this.getConfig()
    const discovered = config.autoDiscoverPairedPeers ? this.safeDiscoveredPeers() : []
    return {
      config: {
        ...config,
        // Never leak raw peer tokens when reporting status.
        meshwareSubscriptions: config.meshwareSubscriptions.map((sub) => ({
          channelId: sub.channelId,
          peerUrl: sub.peerUrl,
          actorId: sub.actorId,
        })),
        tacticMirrorUrls: (config.tacticMirrorUrls ?? []).map((mirror) => ({
          url: mirror.url,
          ...(mirror.label ? { label: mirror.label } : {}),
        })),
      },
      running: Boolean(this.timer),
      totalRuns: this.totalRuns,
      discoveredPeers: discovered.map(({ id, name, address }) => ({ id, name, address })),
      ...(this.lastRun ? { lastRun: this.lastRun } : {}),
    }
  }

  async syncOnce(): Promise<PeerSyncRunSummary> {
    if (this.inFlight) return this.inFlight
    if (this.closed && this.lastRun) return this.lastRun
    const runPromise = this.executeSyncOnce().finally(() => {
      if (this.inFlight === runPromise) this.inFlight = undefined
    })
    this.inFlight = runPromise
    return runPromise
  }

  private async executeSyncOnce(): Promise<PeerSyncRunSummary> {
    const config = this.getConfig()
    const errors: string[] = []
    let syncedChannels = 0
    let syncedTacticPeers = 0
    const discovered = config.autoDiscoverPairedPeers ? this.safeDiscoveredPeers() : []

    for (const sub of config.meshwareSubscriptions) {
      if (this.closed) break
      if (!sub.peerToken) {
        errors.push(`meshware(${sub.channelId}): missing scoped peerGrantToken`)
        continue
      }
      try {
        await this.meshware.syncWithPeer({
          channelId: sub.channelId,
          peerUrl: sub.peerUrl,
          peerGrantToken: sub.peerToken,
          peerId: sub.actorId,
        })
        syncedChannels += 1
      } catch (error) {
        errors.push(
          `meshware(${sub.channelId}): ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }

    if (config.syncTactics && !this.closed) {
      const syncedUrls = new Set<string>()
      for (const mirror of config.tacticMirrorUrls ?? []) {
        if (this.closed) break
        const normalized = mirror.url.replace(/\/+$/, '')
        syncedUrls.add(normalized)
        try {
          await this.tactics.syncPeerBundle(mirror.url, {
            bearerToken: mirror.bearerToken,
          })
          syncedTacticPeers += 1
        } catch (error) {
          errors.push(
            `tactics(${mirror.label ?? mirror.url}): ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
      // Also try discovered paired LAN/Tailscale Studio peers if their public key is already trusted.
      for (const peer of discovered) {
        if (this.closed) break
        const bundleUrl = `${peer.address.replace(/\/+$/, '')}/api/tactic-commons/bundle`
        if (syncedUrls.has(bundleUrl)) continue
        try {
          await this.tactics.syncPeerBundle(bundleUrl, {
            bearerToken: peer.token,
          })
          syncedTacticPeers += 1
        } catch {
          // Untrusted or offline discovered peer; skip silently so local work stays uninterrupted.
        }
      }
    }

    this.totalRuns += 1
    this.lastRun = {
      ranAt: now(),
      syncedChannels,
      syncedTacticPeers,
      discoveredPeers: discovered.length,
      errors: errors.slice(0, 10),
    }
    return this.lastRun
  }

  private scheduleTimer() {
    this.clearTimer()
    const intervalMs = this.getConfig().intervalSeconds * 1000
    this.timer = setInterval(() => {
      void this.syncOnce().catch(() => {})
    }, intervalMs)
    this.timer.unref()
  }

  private clearTimer() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.clearTimer()
    await this.inFlight?.catch(() => undefined)
  }
}
