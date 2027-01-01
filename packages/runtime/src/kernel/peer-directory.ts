import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { RuntimeCommit } from '../storage/runtime-commit.js'

export type PeerRouteTransport =
  | 'lan_http'
  | 'tailscale_http'
  | 'netbird_http'
  | 'https'
  | 'loopback'

export interface PeerRouteRecord {
  runtimeId: string
  profileId?: string
  name: string
  address: string
  transport: PeerRouteTransport
  verifiedAt: string
  updatedAt: string
}

export interface PeerOperationReceipt {
  peerRuntimeId: string
  operationId: string
  actionKey: string
  digest: string
  state: 'dispatched' | 'succeeded' | 'failed' | 'unknown'
  result?: unknown
  error?: string
  updatedAt: string
}

export interface TransferRangeManifest {
  manifestId: string
  transferId: string
  peerRuntimeId: string
  totalBytes: number
  chunkSize: number
  fileManifestSha256: string
  committedRanges: Array<{ start: number; end: number; sha256: string }>
  createdAt: string
  updatedAt: string
}

function classifyTransport(rawAddress: string): PeerRouteTransport {
  let parsed: URL
  try {
    parsed = new URL(rawAddress)
  } catch {
    throw new HttpError(400, `Invalid peer runtime address "${rawAddress}".`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, `Unsupported peer runtime protocol "${parsed.protocol}".`)
  }
  if (parsed.protocol === 'https:') return 'https'
  const host = parsed.hostname.toLowerCase()
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return 'loopback'
  if (host.endsWith('.ts.net')) return 'tailscale_http'
  if (host.endsWith('.netbird.cloud') || host.endsWith('.netbird.selfhosted')) return 'netbird_http'
  // CGNAT 100.64.0.0/10 is used by both Tailscale and NetBird overlays over plain HTTP.
  const octets = host.split('.').map((part) => Number(part))
  if (octets.length === 4 && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) {
    return 'tailscale_http'
  }
  return 'lan_http'
}

/**
 * Authoritative computer directory, HTTP-preserving LAN/Tailscale/NetBird route resolver,
 * owner-bound cross-peer operation receipts, and manifest-bound resumable byte-range transfers.
 *
 * Domain policy invariant: NEVER upgrades configured `http://` LAN/Tailscale/NetBird addresses
 * to `https://` and NEVER introduces mandatory cloud logins.
 */
export class PeerDirectory {
  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS peer_directory_routes (
        runtime_id TEXT PRIMARY KEY,
        profile_id TEXT,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        transport TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS peer_operation_receipts (
        peer_runtime_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        action_key TEXT NOT NULL,
        digest TEXT NOT NULL,
        state TEXT NOT NULL,
        result_json TEXT,
        error TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (peer_runtime_id, operation_id)
      );

      CREATE TABLE IF NOT EXISTS peer_transfer_manifests (
        manifest_id TEXT PRIMARY KEY,
        transfer_id TEXT NOT NULL,
        peer_runtime_id TEXT NOT NULL,
        total_bytes INTEGER NOT NULL,
        chunk_size INTEGER NOT NULL,
        file_manifest_sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS peer_transfer_ranges (
        manifest_id TEXT NOT NULL,
        range_start INTEGER NOT NULL,
        range_end INTEGER NOT NULL,
        chunk_sha256 TEXT NOT NULL,
        committed_at TEXT NOT NULL,
        PRIMARY KEY (manifest_id, range_start, range_end)
      );
    `)
  }

  /**
   * Register or update a verified peer runtime route.
   * Preserves exact `http://` scheme verbatim for LAN, Tailscale, and NetBird peers.
   * Rejects profile ID collisions claiming a different verified `runtimeId`.
   */
  upsertRoute(input: {
    runtimeId: string
    profileId?: string
    name: string
    address: string
  }): PeerRouteRecord {
    const transport = classifyTransport(input.address)
    // Preserve exact address without silently upgrading http:// -> https://.
    const preservedAddress = input.address.trim().replace(/\/+$/, '')
    const nowIso = new Date().toISOString()
    return this.commit.commit('peer-directory', (ctx) => {
      if (input.profileId) {
        const conflict = this.db
          .prepare(
            'SELECT runtime_id FROM peer_directory_routes WHERE profile_id = ? AND runtime_id != ?',
          )
          .get(input.profileId, input.runtimeId) as { runtime_id: string } | undefined
        if (conflict) {
          throw new HttpError(
            409,
            `Profile "${input.profileId}" already belongs to runtime "${conflict.runtime_id}", refusing rebind to "${input.runtimeId}".`,
          )
        }
      }
      this.db
        .prepare(
          `INSERT INTO peer_directory_routes (runtime_id, profile_id, name, address, transport, verified_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(runtime_id) DO UPDATE SET
             profile_id = COALESCE(excluded.profile_id, peer_directory_routes.profile_id),
             name = excluded.name,
             address = excluded.address,
             transport = excluded.transport,
             verified_at = excluded.verified_at,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.runtimeId,
          input.profileId ?? null,
          input.name,
          preservedAddress,
          transport,
          nowIso,
          nowIso,
        )
      ctx.emit('peer.route_updated', input.runtimeId, {
        runtimeId: input.runtimeId,
        transport,
      })
      return this.resolveRoute(input.runtimeId)!
    })
  }

  resolveRoute(runtimeIdOrProfileId: string): PeerRouteRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM peer_directory_routes WHERE runtime_id = ? OR profile_id = ? LIMIT 1')
      .get(runtimeIdOrProfileId, runtimeIdOrProfileId) as
      | {
          runtime_id: string
          profile_id: string | null
          name: string
          address: string
          transport: string
          verified_at: string
          updated_at: string
        }
      | undefined
    if (!row) return undefined
    return {
      runtimeId: row.runtime_id,
      profileId: row.profile_id ?? undefined,
      name: row.name,
      address: row.address,
      transport: row.transport as PeerRouteTransport,
      verifiedAt: row.verified_at,
      updatedAt: row.updated_at,
    }
  }

  listRoutes(): PeerRouteRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM peer_directory_routes ORDER BY updated_at DESC')
      .all() as Array<{
      runtime_id: string
      profile_id: string | null
      name: string
      address: string
      transport: string
      verified_at: string
      updated_at: string
    }>
    return rows.map((row) => ({
      runtimeId: row.runtime_id,
      profileId: row.profile_id ?? undefined,
      name: row.name,
      address: row.address,
      transport: row.transport as PeerRouteTransport,
      verifiedAt: row.verified_at,
      updatedAt: row.updated_at,
    }))
  }

  /** Record or update an owner-bound remote peer operation receipt. */
  recordPeerOperationReceipt(input: {
    peerRuntimeId: string
    operationId: string
    actionKey: string
    digest: string
    state: 'dispatched' | 'succeeded' | 'failed' | 'unknown'
    result?: unknown
    error?: string
  }): PeerOperationReceipt {
    const nowIso = new Date().toISOString()
    return this.commit.commit('peer-directory', (ctx) => {
      const existing = this.getPeerOperationReceipt(input.peerRuntimeId, input.operationId)
      if (existing && existing.digest !== input.digest) {
        throw new HttpError(
          409,
          `Peer operation receipt ${input.operationId} already bound to a different digest.`,
        )
      }
      this.db
        .prepare(
          `INSERT INTO peer_operation_receipts
             (peer_runtime_id, operation_id, action_key, digest, state, result_json, error, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(peer_runtime_id, operation_id) DO UPDATE SET
             state = excluded.state,
             result_json = COALESCE(excluded.result_json, peer_operation_receipts.result_json),
             error = COALESCE(excluded.error, peer_operation_receipts.error),
             updated_at = excluded.updated_at`,
        )
        .run(
          input.peerRuntimeId,
          input.operationId,
          input.actionKey,
          input.digest,
          input.state,
          input.result === undefined ? null : JSON.stringify(input.result),
          input.error ?? null,
          nowIso,
        )
      ctx.emit('peer.operation_receipt', input.peerRuntimeId, {
        operationId: input.operationId,
        state: input.state,
      })
      return this.getPeerOperationReceipt(input.peerRuntimeId, input.operationId)!
    })
  }

  getPeerOperationReceipt(
    peerRuntimeId: string,
    operationId: string,
  ): PeerOperationReceipt | undefined {
    const row = this.db
      .prepare(
        'SELECT * FROM peer_operation_receipts WHERE peer_runtime_id = ? AND operation_id = ?',
      )
      .get(peerRuntimeId, operationId) as
      | {
          peer_runtime_id: string
          operation_id: string
          action_key: string
          digest: string
          state: string
          result_json: string | null
          error: string | null
          updated_at: string
        }
      | undefined
    if (!row) return undefined
    return {
      peerRuntimeId: row.peer_runtime_id,
      operationId: row.operation_id,
      actionKey: row.action_key,
      digest: row.digest,
      state: row.state as PeerOperationReceipt['state'],
      result: row.result_json ? JSON.parse(row.result_json) : undefined,
      error: row.error ?? undefined,
      updatedAt: row.updated_at,
    }
  }

  /** Initialize a manifest-bound resumable transfer record in SQLite before streaming chunks. */
  initTransferManifest(input: {
    manifestId: string
    transferId: string
    peerRuntimeId: string
    totalBytes: number
    chunkSize: number
    fileManifestSha256: string
  }): TransferRangeManifest {
    if (input.totalBytes < 0 || input.chunkSize <= 0) {
      throw new HttpError(400, 'Invalid transfer manifest byte dimensions.')
    }
    const nowIso = new Date().toISOString()
    return this.commit.commit('peer-directory', (ctx) => {
      const existing = this.getTransferManifest(input.manifestId)
      if (existing) {
        if (existing.fileManifestSha256 !== input.fileManifestSha256) {
          throw new HttpError(
            409,
            `Transfer manifest ${input.manifestId} already exists with a different file manifest hash.`,
          )
        }
        return existing
      }
      this.db
        .prepare(
          `INSERT INTO peer_transfer_manifests
             (manifest_id, transfer_id, peer_runtime_id, total_bytes, chunk_size, file_manifest_sha256, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.manifestId,
          input.transferId,
          input.peerRuntimeId,
          input.totalBytes,
          input.chunkSize,
          input.fileManifestSha256,
          nowIso,
          nowIso,
        )
      ctx.emit('peer.transfer_initialized', input.transferId, {
        manifestId: input.manifestId,
        totalBytes: input.totalBytes,
      })
      return this.getTransferManifest(input.manifestId)!
    })
  }

  getTransferManifest(manifestId: string): TransferRangeManifest | undefined {
    const row = this.db
      .prepare('SELECT * FROM peer_transfer_manifests WHERE manifest_id = ?')
      .get(manifestId) as
      | {
          manifest_id: string
          transfer_id: string
          peer_runtime_id: string
          total_bytes: number
          chunk_size: number
          file_manifest_sha256: string
          created_at: string
          updated_at: string
        }
      | undefined
    if (!row) return undefined
    const ranges = this.db
      .prepare(
        'SELECT range_start, range_end, chunk_sha256 FROM peer_transfer_ranges WHERE manifest_id = ? ORDER BY range_start ASC',
      )
      .all(manifestId) as Array<{ range_start: number; range_end: number; chunk_sha256: string }>
    return {
      manifestId: row.manifest_id,
      transferId: row.transfer_id,
      peerRuntimeId: row.peer_runtime_id,
      totalBytes: row.total_bytes,
      chunkSize: row.chunk_size,
      fileManifestSha256: row.file_manifest_sha256,
      committedRanges: ranges.map((r) => ({
        start: r.range_start,
        end: r.range_end,
        sha256: r.chunk_sha256,
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** Commit a verified byte range `[rangeStart, rangeEnd)` for a resumable transfer manifest. */
  commitTransferRange(input: {
    manifestId: string
    rangeStart: number
    rangeEnd: number
    chunkSha256: string
  }): { manifest: TransferRangeManifest; complete: boolean } {
    return this.commit.commit('peer-directory', (ctx) => {
      const manifest = this.getTransferManifest(input.manifestId)
      if (!manifest) {
        throw new HttpError(404, `Transfer manifest ${input.manifestId} not found.`)
      }
      if (
        input.rangeStart < 0 ||
        input.rangeEnd <= input.rangeStart ||
        input.rangeEnd > manifest.totalBytes
      ) {
        throw new HttpError(
          400,
          `Byte range [${input.rangeStart}, ${input.rangeEnd}) out of bounds.`,
        )
      }
      const existing = manifest.committedRanges.find(
        (r) => r.start === input.rangeStart && r.end === input.rangeEnd,
      )
      if (existing) {
        if (existing.sha256 !== input.chunkSha256) {
          throw new HttpError(
            409,
            `Range [${input.rangeStart}, ${input.rangeEnd}) already committed with a different SHA-256 checksum.`,
          )
        }
        const nextRange = this.nextMissingRange(input.manifestId)
        return { manifest, complete: nextRange === null }
      }
      const nowIso = new Date().toISOString()
      this.db
        .prepare(
          `INSERT INTO peer_transfer_ranges (manifest_id, range_start, range_end, chunk_sha256, committed_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(input.manifestId, input.rangeStart, input.rangeEnd, input.chunkSha256, nowIso)
      this.db
        .prepare('UPDATE peer_transfer_manifests SET updated_at = ? WHERE manifest_id = ?')
        .run(nowIso, input.manifestId)
      const updated = this.getTransferManifest(input.manifestId)!
      const complete = this.nextMissingRange(input.manifestId) === null
      ctx.emit('peer.transfer_range_committed', manifest.transferId, {
        manifestId: input.manifestId,
        rangeStart: input.rangeStart,
        rangeEnd: input.rangeEnd,
        complete,
      })
      return { manifest: updated, complete }
    })
  }

  /** Compute the next missing byte range `[start, end)` to resume an interrupted transfer, or `null` if complete. */
  nextMissingRange(manifestId: string): { start: number; end: number } | null {
    const manifest = this.getTransferManifest(manifestId)
    if (!manifest) throw new HttpError(404, `Transfer manifest ${manifestId} not found.`)
    if (manifest.totalBytes === 0) return null
    let cursor = 0
    for (const range of manifest.committedRanges) {
      if (range.start > cursor) {
        return { start: cursor, end: Math.min(range.start, cursor + manifest.chunkSize) }
      }
      if (range.end > cursor) cursor = range.end
    }
    if (cursor < manifest.totalBytes) {
      return { start: cursor, end: Math.min(manifest.totalBytes, cursor + manifest.chunkSize) }
    }
    return null
  }
}
