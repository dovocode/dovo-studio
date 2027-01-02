import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { Schema } from 'effect'
import { decode, mutableArray, mutableStruct, studioPeerRegistrationSchema } from '@dovo/protocol'
import type { Devices } from '../auth/devices.js'
import { HttpError } from '../errors.js'

const rows = mutableArray(mutableStruct({ device: Schema.String, value: Schema.String }))
type Registration = typeof studioPeerRegistrationSchema.Type
const pairingKey = (peer: Registration['peers'][number]) =>
  createHash('sha256')
    .update(JSON.stringify([peer.id, peer.connection.token]))
    .digest('hex')
const peerKey = (peer: (typeof studioPeerRegistrationSchema.Type.peers)[number]) =>
  createHash('sha256')
    .update(JSON.stringify([peer.id, peer.connection]))
    .digest('hex')
/** Runtime-private pairing credentials, retained for always-on work after Studio disconnects.
 * Removing a pairing from Studio replaces its registration; revoking its registering device
 * removes the entire contribution. These credentials are never returned by an endpoint. */
export class RetrievalPeers {
  constructor(
    private db: Database.Database,
    private devices: Devices,
    private remoteStudioAllowed: () => boolean = () => false,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS retrieval_peers (device TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS removed_peers(device TEXT, fingerprint TEXT, PRIMARY KEY(device,fingerprint))',
    )
    // Grants contain fingerprints only; credentials stay in the existing pairing registry.
    db.exec(
      'CREATE TABLE IF NOT EXISTS studio_peer_grants (device TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS studio_remote_peer_grants (device TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
    // Revocable per-peer durable control grants for headless LAN/VPN HTTP Captains.
    db.exec(
      'CREATE TABLE IF NOT EXISTS captain_durable_peers (runtime_id TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)',
    )
  }

  setCaptainDurablePeer(runtimeId: string, peer: Registration['peers'][number]) {
    const [validated] = decode(studioPeerRegistrationSchema.fields.peers, [peer])
    if (!validated) throw new HttpError(400, 'Invalid peer connection details.')
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO captain_durable_peers (runtime_id, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(runtime_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(runtimeId, JSON.stringify(validated), now)
  }

  revokeCaptainDurablePeer(runtimeId: string) {
    this.db.prepare('DELETE FROM captain_durable_peers WHERE runtime_id = ?').run(runtimeId)
  }

  listCaptainDurablePeers(): Array<{
    runtimeId: string
    name: string
    address: string
    updatedAt: string
    peer: Registration['peers'][number]
  }> {
    const rows = this.db
      .prepare(
        'SELECT runtime_id, value, updated_at FROM captain_durable_peers ORDER BY updated_at DESC',
      )
      .all() as Array<{ runtime_id: string; value: string; updated_at: string }>
    const results: Array<{
      runtimeId: string
      name: string
      address: string
      updatedAt: string
      peer: Registration['peers'][number]
    }> = []
    for (const row of rows) {
      try {
        const [peer] = decode(studioPeerRegistrationSchema.fields.peers, [JSON.parse(row.value)])
        if (!peer) continue
        results.push({
          runtimeId: row.runtime_id,
          name: peer.name,
          address: peer.connection.address,
          updatedAt: row.updated_at,
          peer,
        })
      } catch {
        // Ignore malformed legacy entry.
      }
    }
    return results
  }
  revokeRemoteStudio() {
    if (this.db.prepare('SELECT 1 FROM studio_remote_peer_grants LIMIT 1').get())
      this.db.prepare('DELETE FROM studio_remote_peer_grants').run()
  }
  private previous(device: string) {
    const row = this.db
      .prepare('SELECT value FROM retrieval_peers WHERE device=?')
      .pluck()
      .get(device)
    return typeof row === 'string'
      ? decode(studioPeerRegistrationSchema, JSON.parse(row)).peers
      : []
  }
  accepted(device: string, value: unknown) {
    const input = decode(studioPeerRegistrationSchema, value)
    const removed = this.db.prepare('SELECT 1 FROM removed_peers WHERE device=? AND fingerprint=?')
    return { ...input, peers: input.peers.filter((peer) => !removed.get(device, pairingKey(peer))) }
  }
  async verifyPortChanges(device: string, value: unknown) {
    const input = this.accepted(device, value)
    const existing = new Map(this.previous(device).map((p) => [pairingKey(p), p.connection]))
    await Promise.all(
      input.peers.map(async (peer) => {
        const prior = existing.get(pairingKey(peer))
        const next = peer.connection
        if (!prior || prior.address === next.address) return
        const old = new URL(prior.address),
          address = new URL(next.address)
        if (address.port === old.port) return
        if (
          address.hostname !== old.hostname ||
          address.protocol !== old.protocol ||
          !prior.runtimeId ||
          (next.runtimeId && next.runtimeId !== prior.runtimeId)
        )
          throw new HttpError(409, 'Pair this computer again to confirm its new address.')
        const request = async (path: string, headers?: Record<string, string>) => {
          const response = await fetch(new URL(path, address), {
            signal: AbortSignal.timeout(3000),
            redirect: 'error',
            headers,
          })
          if (!response.ok || (await response.json()).runtimeId !== prior.runtimeId)
            throw new Error('Unrecognized peer')
        }
        try {
          await request('/health')
          await request('/api/runtime/identity', { Authorization: 'Bearer ' + next.token })
        } catch {
          throw new HttpError(409, 'Could not verify the paired runtime on its new port.')
        }
      }),
    )
    return this.accepted(device, input)
  }
  registerStudio(device: string, value: unknown, scope: 'local' | 'remote' = 'local') {
    if (scope === 'remote' && !this.remoteStudioAllowed())
      throw new HttpError(403, 'Remote Studio peer registration is disabled')
    const input = this.accepted(device, value)
    return this.db.transaction(() => {
      this.register(device, input)
      this.db
        .prepare(
          `INSERT OR REPLACE INTO ${scope === 'remote' ? 'studio_remote_peer_grants' : 'studio_peer_grants'} VALUES (?,?)`,
        )
        .run(device, JSON.stringify(input.peers.map(peerKey)))
      return { ok: true }
    })()
  }
  register(device: string, value: unknown) {
    const input = this.accepted(device, value)
    if (
      new Set(input.peers.map((peer) => peer.id)).size !== input.peers.length ||
      input.peers.some((peer) => peer.id === 'local')
    )
      throw new HttpError(400, 'Paired computer IDs must be unique and cannot be local')
    this.list()
    const count = this.db.prepare('SELECT COUNT(*) FROM retrieval_peers').pluck().get()
    if (
      typeof count === 'number' &&
      count >= 32 &&
      !this.db.prepare('SELECT device FROM retrieval_peers WHERE device=?').get(device)
    )
      throw new HttpError(429, 'Too many retrieval pairing registrations')
    const explicitRemoved = new Set(input.removed ?? [])
    const persistedInput = { sessionId: input.sessionId, peers: input.peers }
    const serialized = JSON.stringify(persistedInput)
    const previous = this.db
      .prepare('SELECT value FROM retrieval_peers WHERE device=?')
      .pluck()
      .get(device)
    if (previous !== serialized || explicitRemoved.size > 0)
      this.db.transaction(() => {
        if (explicitRemoved.size > 0) {
          for (const old of this.previous(device))
            if (
              explicitRemoved.has(old.id) ||
              (old.connection.runtimeId && explicitRemoved.has(old.connection.runtimeId))
            )
              this.db
                .prepare('INSERT OR IGNORE INTO removed_peers VALUES (?,?)')
                .run(device, pairingKey(old))
        }
        if (previous !== serialized)
          this.db
            .prepare('INSERT OR REPLACE INTO retrieval_peers VALUES (?,?)')
            .run(device, serialized)
      })()
    for (const table of ['studio_peer_grants', 'studio_remote_peer_grants'] as const) {
      const grant = this.studioGrant(device, table)
      if (grant) {
        const current = new Set(input.peers.map(peerKey))
        this.db
          .prepare(`UPDATE ${table} SET value=? WHERE device=?`)
          .run(JSON.stringify(grant.filter((key) => current.has(key))), device)
      }
    }
    return { ok: true }
  }
  private studioGrant(
    device: string,
    table: 'studio_peer_grants' | 'studio_remote_peer_grants' = 'studio_peer_grants',
  ) {
    const value = this.db.prepare(`SELECT value FROM ${table} WHERE device=?`).pluck().get(device)
    return typeof value === 'string'
      ? decode(Schema.Array(Schema.String), JSON.parse(value))
      : undefined
  }
  list(studioOnly = false, preferredDevice?: string) {
    const remoteAllowed = this.remoteStudioAllowed()
    if (!remoteAllowed) this.revokeRemoteStudio()
    const valid = new Set([
      'owner',
      ...this.devices
        .list()
        .filter((device) => !device.revokedAt)
        .map((device) => device.id),
    ])
    const peers = new Map<string, (typeof studioPeerRegistrationSchema.Type.peers)[number]>()
    const registrations = decode(
      rows,
      this.db.prepare('SELECT device,value FROM retrieval_peers ORDER BY rowid').all(),
    )
    // The requester’s own authenticated registration wins. Otherwise the most recently
    // changed registration wins, with rowid providing a deterministic persisted order.
    registrations.sort(
      (a, b) => Number(a.device === preferredDevice) - Number(b.device === preferredDevice),
    )
    for (const row of registrations) {
      if (!valid.has(row.device)) {
        this.db.prepare('DELETE FROM retrieval_peers WHERE device=?').run(row.device)
        this.db.prepare('DELETE FROM studio_peer_grants WHERE device=?').run(row.device)
        this.db.prepare('DELETE FROM studio_remote_peer_grants WHERE device=?').run(row.device)
        continue
      }
      const registration = decode(studioPeerRegistrationSchema, JSON.parse(row.value))
      const grant = studioOnly
        ? new Set([
            ...(this.studioGrant(row.device) ?? []),
            ...(remoteAllowed
              ? (this.studioGrant(row.device, 'studio_remote_peer_grants') ?? [])
              : []),
          ])
        : undefined
      for (const peer of registration.peers)
        if (!grant || grant.has(peerKey(peer)))
          peers.set(peer.connection.runtimeId ?? peer.id, peer)
    }
    // Headless durable Captain peers stay available after Desktop/iPhone sleep until revoked.
    for (const durable of this.listCaptainDurablePeers()) {
      const ownerId = durable.peer.connection.runtimeId ?? durable.runtimeId
      if (!peers.has(ownerId)) {
        peers.set(ownerId, durable.peer)
      }
    }
    return [...peers.values()]
  }
}
