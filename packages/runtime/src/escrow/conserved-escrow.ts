import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  commonsFundingPoolSchema,
  computeCappedEqualShares,
  conservedEscrowAccountSchema,
  conservedEscrowAllocationSchema,
  decode,
  escrowSettlementReceiptSchema,
  evaluateEscrowAllocation,
  evaluateSettlementReleaseGate,
  type CommonsFundingPool,
  type ConservedEscrowAccount,
  type ConservedEscrowAllocation,
  type EscrowSettlementRail,
  type EscrowSettlementReceipt,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { now, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'
import {
  executeSettlementRail,
  verifySettlementWebhookSignature,
  type SettlementRailExecutionResult,
  type SettlementRailOptions,
} from './settlement-rails.js'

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
      CREATE TABLE IF NOT EXISTS conserved_escrow_settlements (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        account_id TEXT NOT NULL,
        allocation_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        milestone_key TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        currency TEXT NOT NULL,
        rail TEXT NOT NULL,
        invoice_ref TEXT NOT NULL,
        status TEXT NOT NULL,
        oracle_gate_id TEXT,
        witness_id TEXT,
        external_reference TEXT,
        refund_reason TEXT,
        proof_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        settled_at TEXT,
        refunded_at TEXT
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

  private mapSettlement(row: {
    id: string
    request_id: string
    account_id: string
    allocation_id: string
    channel_id: string
    milestone_key: string
    amount_cents: number
    currency: string
    rail: string
    invoice_ref: string
    status: string
    oracle_gate_id: string | null
    witness_id: string | null
    external_reference: string | null
    refund_reason: string | null
    proof_hash: string
    created_at: string
    settled_at: string | null
    refunded_at: string | null
  }): EscrowSettlementReceipt {
    return decode(escrowSettlementReceiptSchema, {
      id: row.id,
      requestId: row.request_id,
      accountId: row.account_id,
      allocationId: row.allocation_id,
      channelId: row.channel_id,
      milestoneKey: row.milestone_key,
      amountCents: row.amount_cents,
      currency: row.currency,
      rail: row.rail,
      invoiceRef: row.invoice_ref,
      status: row.status,
      ...(row.oracle_gate_id ? { oracleGateId: row.oracle_gate_id } : {}),
      ...(row.witness_id ? { witnessId: row.witness_id } : {}),
      ...(row.external_reference ? { externalReference: row.external_reference } : {}),
      ...(row.refund_reason ? { refundReason: row.refund_reason } : {}),
      proofHash: row.proof_hash,
      createdAt: row.created_at,
      ...(row.settled_at ? { settledAt: row.settled_at } : {}),
      ...(row.refunded_at ? { refundedAt: row.refunded_at } : {}),
    })
  }

  listSettlements(channelId?: string): EscrowSettlementReceipt[] {
    const rows = (
      channelId
        ? this.db
            .prepare(
              'SELECT * FROM conserved_escrow_settlements WHERE channel_id = ? ORDER BY rowid DESC',
            )
            .all(channelId)
        : this.db.prepare('SELECT * FROM conserved_escrow_settlements ORDER BY rowid DESC').all()
    ) as Array<Parameters<ConservedEscrow['mapSettlement']>[0]>
    return rows.map((row) => this.mapSettlement(row))
  }

  private requireSettlement(receiptId: string): EscrowSettlementReceipt {
    const row = this.db
      .prepare('SELECT * FROM conserved_escrow_settlements WHERE id = ?')
      .get(receiptId) as Parameters<ConservedEscrow['mapSettlement']>[0] | undefined
    if (!row) throw new HttpError(404, `Unknown escrow settlement receipt ${receiptId}.`)
    return this.mapSettlement(row)
  }

  /** Atomically reserve conserved quota for a verified milestone settlement (idempotent by requestId). */
  prepareSettlement(input: {
    requestId?: string
    accountId: string
    channelId: string
    milestoneKey: string
    amountCents: number
    currency?: string
    rail?: EscrowSettlementRail
    invoiceRef: string
    milestoneApproved: boolean
    oraclePassed: boolean
    oracleGateId?: string
    witnessId?: string
  }): {
    account: ConservedEscrowAccount
    allocation: ConservedEscrowAllocation
    receipt: EscrowSettlementReceipt
    idempotentReplay: boolean
  } {
    const requestId = input.requestId?.trim() || `req-${randomUUID().slice(0, 12)}`
    const currency = (input.currency?.trim() || 'EUR').toUpperCase()
    const rail: EscrowSettlementRail = input.rail ?? 'manual_sepa'
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existingRow = this.db
        .prepare('SELECT * FROM conserved_escrow_settlements WHERE request_id = ?')
        .get(requestId) as Parameters<ConservedEscrow['mapSettlement']>[0] | undefined
      if (existingRow) {
        const receipt = this.mapSettlement(existingRow)
        const account = this.requireAccount(receipt.accountId)
        const allocation = this.listAllocations(receipt.accountId).find(
          (a) => a.id === receipt.allocationId,
        )!
        this.db.exec('COMMIT')
        return { account, allocation, receipt, idempotentReplay: true }
      }

      const account = this.requireAccount(input.accountId)
      const remainingLocalQuota = Math.max(0, account.localQuota - account.allocated)
      const gate = evaluateSettlementReleaseGate({
        milestoneApproved: input.milestoneApproved,
        oraclePassed: input.oraclePassed,
        amountCents: input.amountCents,
        remainingLocalQuota,
      })
      if (!gate.allowed) {
        throw new HttpError(409, gate.reason)
      }
      const allocCheck = evaluateEscrowAllocation(account, input.amountCents)
      if (!allocCheck.allowed) {
        throw new HttpError(409, allocCheck.reason)
      }

      const timestamp = now()
      const allocationId = `alloc-${randomUUID().slice(0, 12)}`
      const receiptId = `settle-${randomUUID().slice(0, 12)}`
      const nextAllocated = account.allocated + input.amountCents
      const proofHash = sha256(
        JSON.stringify({
          receiptId,
          requestId,
          accountId: account.id,
          channelId: input.channelId,
          milestoneKey: input.milestoneKey,
          amountCents: input.amountCents,
          currency,
          rail,
          invoiceRef: input.invoiceRef.trim(),
          oracleGateId: input.oracleGateId ?? null,
          witnessId: input.witnessId ?? null,
        }),
      )

      this.db
        .prepare(
          `UPDATE conserved_escrow_accounts
           SET allocated = ?, revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextAllocated, timestamp, account.id)
      this.db
        .prepare(
          `INSERT INTO conserved_escrow_allocations
             (id, account_id, amount, purpose, state, created_at, reconciled_at)
           VALUES (?, ?, ?, ?, 'committed_local', ?, NULL)`,
        )
        .run(
          allocationId,
          account.id,
          input.amountCents,
          `Settlement ${input.invoiceRef.trim()} (${input.milestoneKey})`,
          timestamp,
        )
      this.db
        .prepare(
          `INSERT INTO conserved_escrow_settlements
             (id, request_id, account_id, allocation_id, channel_id, milestone_key, amount_cents, currency, rail, invoice_ref, status, oracle_gate_id, witness_id, external_reference, refund_reason, proof_hash, created_at, settled_at, refunded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', ?, ?, NULL, NULL, ?, ?, NULL, NULL)`,
        )
        .run(
          receiptId,
          requestId,
          account.id,
          allocationId,
          input.channelId,
          input.milestoneKey,
          input.amountCents,
          currency,
          rail,
          input.invoiceRef.trim(),
          input.oracleGateId ?? null,
          input.witnessId ?? null,
          proofHash,
          timestamp,
        )
      this.db.exec('COMMIT')
      return {
        account: this.requireAccount(account.id),
        allocation: this.listAllocations(account.id).find((a) => a.id === allocationId)!,
        receipt: this.requireSettlement(receiptId),
        idempotentReplay: false,
      }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Mark a prepared settlement receipt as settled once the external rail completes. */
  confirmSettlement(receiptId: string, externalReference?: string): EscrowSettlementReceipt {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const receipt = this.requireSettlement(receiptId)
      if (receipt.status === 'settled') {
        this.db.exec('COMMIT')
        return receipt
      }
      if (receipt.status === 'refunded') {
        throw new HttpError(409, 'Cannot confirm a refunded settlement receipt.')
      }
      const timestamp = now()
      this.db
        .prepare(
          `UPDATE conserved_escrow_settlements
           SET status = 'settled', external_reference = ?, settled_at = ?
           WHERE id = ?`,
        )
        .run(externalReference?.trim() || receipt.invoiceRef, timestamp, receipt.id)
      this.db.exec('COMMIT')
      return this.requireSettlement(receipt.id)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Reversibly refund a prepared or settled receipt and return its conserved quota atomically. */
  refundSettlement(
    receiptId: string,
    reason?: string,
  ): { account: ConservedEscrowAccount; receipt: EscrowSettlementReceipt } {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const receipt = this.requireSettlement(receiptId)
      if (receipt.status === 'refunded') {
        const account = this.requireAccount(receipt.accountId)
        this.db.exec('COMMIT')
        return { account, receipt }
      }
      const account = this.requireAccount(receipt.accountId)
      const timestamp = now()
      const nextAllocated = Math.max(0, account.allocated - receipt.amountCents)
      this.db
        .prepare(
          `UPDATE conserved_escrow_accounts
           SET allocated = ?, revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextAllocated, timestamp, account.id)
      this.db
        .prepare(
          `UPDATE conserved_escrow_allocations
           SET state = 'rolled_back', reconciled_at = ?
           WHERE id = ?`,
        )
        .run(timestamp, receipt.allocationId)
      this.db
        .prepare(
          `UPDATE conserved_escrow_settlements
           SET status = 'refunded', refund_reason = ?, refunded_at = ?
           WHERE id = ?`,
        )
        .run(reason?.trim() || 'Refunded by human operator', timestamp, receipt.id)
      this.db.exec('COMMIT')
      return {
        account: this.requireAccount(account.id),
        receipt: this.requireSettlement(receipt.id),
      }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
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

  /** Execute a prepared settlement over its configured rail and auto-confirm if settled immediately. */
  async executeSettlement(
    receiptId: string,
    options?: SettlementRailOptions,
  ): Promise<{
    receipt: EscrowSettlementReceipt
    execution: SettlementRailExecutionResult
  }> {
    const existing = this.requireSettlement(receiptId)
    if (existing.status === 'refunded') {
      throw new HttpError(409, 'Cannot execute a refunded settlement receipt.')
    }
    if (existing.status === 'settled') {
      return {
        receipt: existing,
        execution: {
          rail: existing.rail,
          mode: 'ledger',
          executed: true,
          autoConfirm: false,
          externalReference: existing.externalReference ?? existing.proofHash,
          providerStatus: 'already_settled',
        },
      }
    }
    const execution = await executeSettlementRail(existing, options)
    if (execution.autoConfirm) {
      const confirmed = this.confirmSettlement(existing.id, execution.externalReference)
      return { receipt: confirmed, execution }
    }
    if (execution.externalReference && !existing.externalReference) {
      this.db
        .prepare('UPDATE conserved_escrow_settlements SET external_reference = ? WHERE id = ?')
        .run(execution.externalReference, existing.id)
    }
    return { receipt: this.requireSettlement(existing.id), execution }
  }

  /** Handle an HMAC-SHA256 authenticated payment rail webhook and confirm matching settlement. */
  handleSignedWebhook(input: { rawBody: string; signatureHeader?: string; secret: string }): {
    confirmed: boolean
    receipt: EscrowSettlementReceipt
  } {
    if (!verifySettlementWebhookSignature(input.rawBody, input.signatureHeader, input.secret)) {
      throw new HttpError(401, 'Invalid settlement webhook signature.')
    }
    let parsed: {
      receiptId?: string
      proofHash?: string
      externalReference?: string
      status?: string
      data?: {
        object?: {
          id?: string
          status?: string
          metadata?: { dovo_receipt_id?: string; dovo_proof_hash?: string }
        }
      }
    }
    try {
      parsed = JSON.parse(input.rawBody) as typeof parsed
    } catch {
      throw new HttpError(400, 'Malformed settlement webhook JSON body.')
    }
    const obj = parsed.data?.object
    const receiptId = parsed.receiptId ?? obj?.metadata?.dovo_receipt_id
    if (!receiptId) throw new HttpError(400, 'Settlement webhook missing receiptId.')
    const expectedProofHash = parsed.proofHash ?? obj?.metadata?.dovo_proof_hash
    const existing = this.requireSettlement(receiptId)
    if (expectedProofHash && expectedProofHash !== existing.proofHash) {
      throw new HttpError(403, 'Settlement webhook proofHash mismatch.')
    }
    const status = (parsed.status ?? obj?.status ?? 'succeeded').toLowerCase()
    if (status !== 'succeeded' && status !== 'settled' && status !== 'paid') {
      return { confirmed: false, receipt: existing }
    }
    const externalReference = parsed.externalReference ?? obj?.id ?? existing.externalReference
    const receipt = this.confirmSettlement(existing.id, externalReference)
    return { confirmed: true, receipt }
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
