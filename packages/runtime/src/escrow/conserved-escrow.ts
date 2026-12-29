import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  commonsFundingPoolSchema,
  computeCappedEqualShares,
  conservedEscrowAccountSchema,
  conservedEscrowAllocationSchema,
  decode,
  evaluateEscrowAllocation,
  type CommonsFundingPool,
  type ConservedEscrowAccount,
  type ConservedEscrowAllocation,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { now, type RuntimeRecordStore } from '../storage/runtime-records.js'

/** Coordination-free conserved escrow backed by atomic SQLite BEGIN IMMEDIATE transactions. */
export class ConservedEscrow {
  private readonly pools

  constructor(
    private readonly db: Database.Database,
    records: RuntimeRecordStore,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conserved_escrow_accounts (
        id TEXT PRIMARY KEY,
        resource_name TEXT NOT NULL,
        total_quota INTEGER NOT NULL,
        local_quota INTEGER NOT NULL,
        allocated INTEGER NOT NULL,
        quarantined_allocated INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conserved_escrow_allocations (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        purpose TEXT NOT NULL,
        state TEXT NOT NULL,
        created_at TEXT NOT NULL,
        reconciled_at TEXT
      );
    `)
    this.pools = records.collection('commons_funding_pool', commonsFundingPoolSchema)
  }

  private mapAccount(row: {
    id: string
    resource_name: string
    total_quota: number
    local_quota: number
    allocated: number
    quarantined_allocated: number
    revision: number
    updated_at: string
  }): ConservedEscrowAccount {
    return decode(conservedEscrowAccountSchema, {
      id: row.id,
      resourceName: row.resource_name,
      totalQuota: row.total_quota,
      localQuota: row.local_quota,
      allocated: row.allocated,
      quarantinedAllocated: row.quarantined_allocated,
      revision: row.revision,
      updatedAt: row.updated_at,
    })
  }

  private mapAllocation(row: {
    id: string
    account_id: string
    amount: number
    purpose: string
    state: string
    created_at: string
    reconciled_at: string | null
  }): ConservedEscrowAllocation {
    return decode(conservedEscrowAllocationSchema, {
      id: row.id,
      accountId: row.account_id,
      amount: row.amount,
      purpose: row.purpose,
      state: row.state,
      createdAt: row.created_at,
      ...(row.reconciled_at ? { reconciledAt: row.reconciled_at } : {}),
    })
  }

  listAccounts(): ConservedEscrowAccount[] {
    const rows = this.db
      .prepare('SELECT * FROM conserved_escrow_accounts ORDER BY updated_at DESC')
      .all() as Array<Parameters<ConservedEscrow['mapAccount']>[0]>
    return rows.map((row) => this.mapAccount(row))
  }

  listAllocations(accountId?: string): ConservedEscrowAllocation[] {
    const rows = (
      accountId
        ? this.db
            .prepare(
              'SELECT * FROM conserved_escrow_allocations WHERE account_id = ? ORDER BY rowid DESC',
            )
            .all(accountId)
        : this.db.prepare('SELECT * FROM conserved_escrow_allocations ORDER BY rowid DESC').all()
    ) as Array<Parameters<ConservedEscrow['mapAllocation']>[0]>
    return rows.map((row) => this.mapAllocation(row))
  }

  initAccount(input: {
    id?: string
    resourceName: string
    totalQuota: number
    localQuota: number
  }): ConservedEscrowAccount {
    if (!Number.isInteger(input.totalQuota) || input.totalQuota < 0) {
      throw new HttpError(400, 'Total quota must be a non-negative integer.')
    }
    if (
      !Number.isInteger(input.localQuota) ||
      input.localQuota < 0 ||
      input.localQuota > input.totalQuota
    ) {
      throw new HttpError(400, 'Local escrow quota must be between 0 and totalQuota.')
    }
    const id = input.id?.trim() || `escrow-${randomUUID().slice(0, 12)}`
    const timestamp = now()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare(
          `INSERT INTO conserved_escrow_accounts
             (id, resource_name, total_quota, local_quota, allocated, quarantined_allocated, revision, updated_at)
           VALUES (?, ?, ?, ?, 0, 0, 1, ?)
           ON CONFLICT(id) DO UPDATE SET
             resource_name = excluded.resource_name,
             total_quota = excluded.total_quota,
             local_quota = excluded.local_quota,
             revision = revision + 1,
             updated_at = excluded.updated_at`,
        )
        .run(id, input.resourceName.trim(), input.totalQuota, input.localQuota, timestamp)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    return this.requireAccount(id)
  }

  private requireAccount(accountId: string): ConservedEscrowAccount {
    const row = this.db
      .prepare('SELECT * FROM conserved_escrow_accounts WHERE id = ?')
      .get(accountId) as Parameters<ConservedEscrow['mapAccount']>[0] | undefined
    if (!row) throw new HttpError(404, `Unknown escrow account ${accountId}.`)
    return this.mapAccount(row)
  }

  /** Atomically commit a conserved allocation inside SQLite even when disconnected offline. */
  allocate(input: {
    accountId: string
    amount: number
    purpose: string
    offlinePartition?: boolean
  }): { account: ConservedEscrowAccount; allocation: ConservedEscrowAllocation } {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const account = this.requireAccount(input.accountId)
      const check = evaluateEscrowAllocation(account, input.amount)
      if (!check.allowed) {
        throw new HttpError(409, check.reason)
      }
      const allocationId = `alloc-${randomUUID().slice(0, 12)}`
      const timestamp = now()
      const state = input.offlinePartition ? 'quarantined' : 'committed_local'
      const nextAllocated = account.allocated + input.amount
      const nextQuarantined =
        account.quarantinedAllocated + (input.offlinePartition ? input.amount : 0)

      this.db
        .prepare(
          `UPDATE conserved_escrow_accounts
           SET allocated = ?, quarantined_allocated = ?, revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextAllocated, nextQuarantined, timestamp, account.id)
      this.db
        .prepare(
          `INSERT INTO conserved_escrow_allocations
             (id, account_id, amount, purpose, state, created_at, reconciled_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(allocationId, account.id, input.amount, input.purpose.trim(), state, timestamp)
      this.db.exec('COMMIT')
      return {
        account: this.requireAccount(account.id),
        allocation: this.listAllocations(account.id).find((a) => a.id === allocationId)!,
      }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Reconcile quarantined offline allocations on restore, rolling back any conservation overflow. */
  reconcile(
    accountId: string,
    peerAllocated = 0,
  ): { account: ConservedEscrowAccount; reconciledCount: number; rolledBackCount: number } {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const account = this.requireAccount(accountId)
      const quarantined = this.listAllocations(accountId).filter((a) => a.state === 'quarantined')
      const timestamp = now()
      const combined = account.allocated + Math.max(0, Math.trunc(peerAllocated))
      let reconciledCount = 0
      let rolledBackCount = 0
      let nextAllocated = account.allocated

      if (combined <= account.totalQuota) {
        for (const item of quarantined) {
          this.db
            .prepare(
              'UPDATE conserved_escrow_allocations SET state = ?, reconciled_at = ? WHERE id = ?',
            )
            .run('reconciled', timestamp, item.id)
          reconciledCount++
        }
      } else {
        for (const item of quarantined) {
          this.db
            .prepare(
              'UPDATE conserved_escrow_allocations SET state = ?, reconciled_at = ? WHERE id = ?',
            )
            .run('rolled_back', timestamp, item.id)
          nextAllocated = Math.max(0, nextAllocated - item.amount)
          rolledBackCount++
        }
      }

      this.db
        .prepare(
          `UPDATE conserved_escrow_accounts
           SET allocated = ?, quarantined_allocated = 0, revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextAllocated, timestamp, account.id)
      this.db.exec('COMMIT')
      return {
        account: this.requireAccount(account.id),
        reconciledCount,
        rolledBackCount,
      }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  listPools(): CommonsFundingPool[] {
    return this.pools.list()
  }

  pledgeCommons(input: {
    poolId?: string
    title?: string
    upstreamTarget?: string
    targetCents?: number
    sponsorId: string
    sponsorName: string
    maxCapCents: number
  }): CommonsFundingPool {
    const existing = input.poolId ? this.pools.get(input.poolId) : undefined
    const poolId = existing?.id ?? input.poolId ?? `pool-${randomUUID().slice(0, 12)}`
    const title = existing?.title ?? input.title ?? 'Upstream Commons Work'
    const upstreamTarget = existing?.upstreamTarget ?? input.upstreamTarget ?? 'upstream/main'
    const targetCents = existing?.targetCents ?? Math.max(1, Math.trunc(input.targetCents ?? 1000))
    const nextPledges = [
      ...(existing?.pledges.filter((p) => p.sponsorId !== input.sponsorId) ?? []),
      {
        sponsorId: input.sponsorId,
        sponsorName: input.sponsorName,
        maxCapCents: Math.max(1, Math.trunc(input.maxCapCents)),
      },
    ]
    const preview = computeCappedEqualShares(targetCents, nextPledges)
    return this.pools.put(poolId, {
      id: poolId,
      title,
      upstreamTarget,
      targetCents,
      status: existing?.status ?? 'open',
      pledges: nextPledges,
      shares: preview.shares,
      draftTaskSummary: existing?.draftTaskSummary,
      createdAt: existing?.createdAt ?? now(),
      settledAt: existing?.settledAt,
    })
  }

  settleCommons(poolId: string): {
    pool: CommonsFundingPool
    funded: boolean
    totalAllocatedCents: number
    shortfallCents: number
  } {
    const pool = this.pools.require(poolId)
    const settlement = computeCappedEqualShares(pool.targetCents, pool.pledges)
    if (!settlement.funded) {
      return {
        pool,
        funded: false,
        totalAllocatedCents: settlement.totalAllocatedCents,
        shortfallCents: settlement.shortfallCents,
      }
    }
    const shareList = settlement.shares
      .map((s) => `${s.sponsorName}: ${(s.shareCents / 100).toFixed(2)}`)
      .join(', ')
    const draftTaskSummary = `Commons work task for ${pool.title} (${pool.upstreamTarget}): funded ${(settlement.totalAllocatedCents / 100).toFixed(2)} across ${settlement.shares.length} sponsors (${shareList}).`
    const settled = this.pools.put(pool.id, {
      ...pool,
      status: 'settled',
      shares: settlement.shares,
      draftTaskSummary,
      settledAt: now(),
    })
    return {
      pool: settled,
      funded: true,
      totalAllocatedCents: settlement.totalAllocatedCents,
      shortfallCents: 0,
    }
  }
}
