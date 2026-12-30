import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { Services } from '../services.js'

export type OperationStatus =
  | 'pending_approval'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'unknown'

export type EvidenceKind =
  | 'test_result'
  | 'benchmark'
  | 'screenshot'
  | 'browser_trace'
  | 'device_log'
  | 'review_finding'
  | 'git_diff'
  | 'deployment'
  | 'human_decision'
  | 'proposal'

export type EvidenceRecord = {
  id: string
  taskId: string
  kind: EvidenceKind
  producer: string
  revision?: string
  runtimeId: string
  createdAt: string
  summary: string
  data?: Record<string, unknown>
}

export type OperationReceipt = {
  id: string
  taskId: string
  kind: string
  title: string
  status: OperationStatus
  reconciliationRequired?: boolean
  retryable: boolean
  createdAt: string
  updatedAt: string
  expectedRevision?: string
  mutationId?: string
  proposal?: Record<string, unknown>
  result?: unknown
  error?: string
  evidenceIds: string[]
}

export type PreparedProposal = {
  id: string
  taskId: string
  kind:
    | 'git_commit'
    | 'git_push'
    | 'pr_create'
    | 'pr_update'
    | 'pr_comment'
    | 'pr_artifact'
    | 'review_publish'
    | 'mcp_server'
    | 'bot'
    | 'problem_report'
    | 'guest_share'
    | 'thread_handoff'
  title: string
  expectedHead?: string
  payload: Record<string, unknown>
  operationId: string
  createdAt: string
  expiresAt: string
  consumedAt?: string
}

export type WorkspaceBundleRecord = {
  id: string
  taskId: string
  sourceRuntimeId: string
  repositoryId: string
  baseCommit: string
  gitRepo?: boolean
  label?: string
  files: Array<{
    path: string
    sha256: string
    bytes: number
    untracked: boolean
    binary?: boolean
  }>
  patchText: string
  untrackedContents: Record<string, string>
  untrackedBinaryContents?: Record<string, string>
  excludedSensitivePaths: string[]
  skippedFiles?: Array<{ path: string; reason: string; bytes?: number }>
  createdAt: string
  status: 'created' | 'transferred' | 'materialized' | 'released'
  targetRuntimeId?: string
  targetRepositoryId?: string
  receivedFromRuntimeId?: string
  transferredAt?: string
  materializedPath?: string
  materializedMode?: 'worktree' | 'patch-only'
  materializedWorktreeRepoRoot?: string
  baseCommitMatched?: boolean
  patchApplied?: boolean
  patchError?: string
}

export type WatchCondition = {
  source: 'pipeline' | 'pull_request' | 'thread' | 'operation' | 'device' | 'mcp_event'
  targetId: string
  state?: string
  runtimeId?: string
}

export type WatchSubscription = {
  id: string
  taskId: string
  mode: 'all' | 'any'
  conditions: WatchCondition[]
  paused: boolean
  cursor: number
  ackedCursor: number
  createdAt: string
  updatedAt: string
  matchedAt?: string
  lastSnapshot?: Array<{ condition: WatchCondition; matched: boolean; currentState: string }>
}

export type UiFlowRecord = {
  id: string
  taskId: string
  name: string
  target: 'browser' | 'studio_browser' | 'studio_ui' | 'device'
  targetId?: string
  steps: Array<Record<string, unknown>>
  assertions: Array<{ kind: string; selector?: string; expected?: string }>
  createdAt: string
  updatedAt: string
  lastRun?: {
    at: string
    passed: number
    failed: number
    results: Array<{ kind: string; passed: boolean; detail: string }>
    evidenceIds: string[]
  }
}

export type RoomStateEntry = {
  key: string
  version: number
  value: unknown
  updatedByTaskId: string
  updatedAt: string
}

export type RoomClaim = {
  claimKey: string
  ownerTaskId: string
  claimedAt: string
  expiresAt: string
}

export type BotAskRecord = {
  id: string
  fromTaskId: string
  targetBotId: string
  question: string
  status: 'open' | 'answered' | 'cancelled'
  response?: string
  createdAt: string
  updatedAt: string
}

export type ExperimentRecord = {
  id: string
  taskId: string
  checkoutId?: string
  kind: string
  command: string
  revision?: string
  dirty: boolean
  passed: boolean
  exitCode: number
  durationMs: number
  failureCount: number
  failureSignatures: string[]
  createdAt: string
  evidenceId?: string
}

const MAX_ITEMS = 400

class PersistedMap<V> extends Map<string, V> {
  private readonly upsertStmt?: Database.Statement
  private readonly deleteStmt?: Database.Statement
  private readonly clearStmt?: Database.Statement

  constructor(
    private readonly collection: string,
    db?: Database.Database,
  ) {
    super()
    if (db) {
      this.upsertStmt = db.prepare(
        `INSERT INTO agent_primitives_kv (collection, id, payload, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(collection, id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      this.deleteStmt = db.prepare(
        `DELETE FROM agent_primitives_kv WHERE collection = ? AND id = ?`,
      )
      this.clearStmt = db.prepare(`DELETE FROM agent_primitives_kv WHERE collection = ?`)
      const rows = db
        .prepare(
          `SELECT id, payload FROM agent_primitives_kv WHERE collection = ? ORDER BY updated_at ASC`,
        )
        .all(collection) as Array<{ id: string; payload: string }>
      for (const row of rows) {
        try {
          super.set(row.id, JSON.parse(row.payload) as V)
        } catch {
          // Ignore malformed persisted row.
        }
      }
    }
  }

  override set(key: string, value: V): this {
    super.set(key, value)
    if (this.upsertStmt) {
      try {
        this.upsertStmt.run(this.collection, key, JSON.stringify(value), new Date().toISOString())
      } catch (error) {
        if (!/database connection is not open/i.test(String(error))) {
          console.error(`[agent-primitives] failed to persist ${this.collection}/${key}:`, error)
        }
      }
    }
    if (this.size > MAX_ITEMS) this.trimExcess()
    return this
  }

  override delete(key: string): boolean {
    const existed = super.delete(key)
    if (existed && this.deleteStmt) {
      try {
        this.deleteStmt.run(this.collection, key)
      } catch (error) {
        if (!/database connection is not open/i.test(String(error))) {
          console.error(`[agent-primitives] failed to delete ${this.collection}/${key}:`, error)
        }
      }
    }
    return existed
  }

  override clear(): void {
    super.clear()
    if (this.clearStmt) {
      try {
        this.clearStmt.run(this.collection)
      } catch (error) {
        if (!/database connection is not open/i.test(String(error))) {
          console.error(`[agent-primitives] failed to clear ${this.collection}:`, error)
        }
      }
    }
  }

  private isProtected(value: V): boolean {
    if (!value || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    if (this.collection === 'proposals') {
      const consumedAt = record.consumedAt
      const expiresAt = typeof record.expiresAt === 'string' ? Date.parse(record.expiresAt) : 0
      return !consumedAt && expiresAt > Date.now()
    }
    if (this.collection === 'operations') {
      return (
        record.status === 'running' ||
        record.status === 'pending_approval' ||
        record.status === 'queued'
      )
    }
    if (this.collection === 'watches') {
      return record.paused === false && !record.matchedAt
    }
    if (this.collection === 'botAsks') {
      return record.status === 'open'
    }
    return false
  }

  private trimExcess(): void {
    for (const [key, value] of this.entries()) {
      if (this.size <= MAX_ITEMS) break
      if (this.isProtected(value)) continue
      this.delete(key)
    }
  }
}

export interface OperationHandlers {
  cancel?: () => Promise<void> | void
  retry?: () => Promise<unknown> | unknown
}

export class AgentPrimitiveRuntimeStore {
  readonly operations: Map<string, OperationReceipt>
  readonly evidence: Map<string, EvidenceRecord>
  readonly proposals: Map<string, PreparedProposal>
  readonly bundles: Map<string, WorkspaceBundleRecord>
  readonly watches: Map<string, WatchSubscription>
  readonly uiFlows: Map<string, UiFlowRecord>
  readonly roomStates = new Map<string, Map<string, RoomStateEntry>>()
  readonly roomClaims = new Map<string, Map<string, RoomClaim>>()
  readonly botAsks: Map<string, BotAskRecord>
  readonly experiments: Map<string, ExperimentRecord>
  private readonly waiters = new Map<string, Set<() => void>>()
  private readonly handlers = new Map<string, OperationHandlers>()

  constructor(db?: Database.Database) {
    if (db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agent_primitives_kv (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          payload TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (collection, id)
        );
      `)
    }
    this.operations = new PersistedMap<OperationReceipt>('operations', db)
    this.evidence = new PersistedMap<EvidenceRecord>('evidence', db)
    this.proposals = new PersistedMap<PreparedProposal>('proposals', db)
    this.bundles = new PersistedMap<WorkspaceBundleRecord>('bundles', db)
    this.watches = new PersistedMap<WatchSubscription>('watches', db)
    this.uiFlows = new PersistedMap<UiFlowRecord>('uiFlows', db)
    this.botAsks = new PersistedMap<BotAskRecord>('botAsks', db)
    this.experiments = new PersistedMap<ExperimentRecord>('experiments', db)
  }

  latestExperiment(taskId: string, checkoutId?: string) {
    let latest: ExperimentRecord | undefined
    for (const experiment of this.experiments.values()) {
      if (experiment.taskId === taskId && experiment.checkoutId === checkoutId) latest = experiment
    }
    return latest
  }

  registerOperationHandlers(id: string, handlers: OperationHandlers) {
    this.handlers.set(id, { ...this.handlers.get(id), ...handlers })
  }

  getOperationHandlers(id: string): OperationHandlers | undefined {
    return this.handlers.get(id)
  }

  clearOperationHandlers(id: string) {
    this.handlers.delete(id)
  }

  createOperation(input: {
    taskId: string
    kind: string
    title: string
    status: OperationStatus
    retryable?: boolean
    expectedRevision?: string
    mutationId?: string
    proposal?: Record<string, unknown>
    result?: unknown
    error?: string
    evidenceIds?: string[]
  }): OperationReceipt {
    if (input.mutationId) {
      for (const existing of this.operations.values()) {
        if (existing.taskId === input.taskId && existing.mutationId === input.mutationId) {
          return existing
        }
      }
    }
    const now = new Date().toISOString()
    const receipt: OperationReceipt = {
      id: `op_${randomUUID().slice(0, 12)}`,
      taskId: input.taskId,
      kind: input.kind,
      title: input.title,
      status: input.status,
      ...(input.status === 'unknown' ? { reconciliationRequired: true } : {}),
      retryable: input.retryable ?? false,
      createdAt: now,
      updatedAt: now,
      ...(input.expectedRevision ? { expectedRevision: input.expectedRevision } : {}),
      ...(input.mutationId ? { mutationId: input.mutationId } : {}),
      ...(input.proposal ? { proposal: input.proposal } : {}),
      ...(input.result !== undefined ? { result: input.result } : {}),
      ...(input.error ? { error: input.error } : {}),
      evidenceIds: [...(input.evidenceIds ?? [])],
    }
    this.operations.set(receipt.id, receipt)
    this.trimMap(this.operations)
    this.notify(receipt.id)
    return receipt
  }

  updateOperation(
    id: string,
    patch: Partial<
      Pick<
        OperationReceipt,
        'status' | 'reconciliationRequired' | 'retryable' | 'result' | 'error' | 'evidenceIds'
      >
    >,
  ): OperationReceipt | undefined {
    const existing = this.operations.get(id)
    if (!existing) return undefined
    const next: OperationReceipt = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    this.operations.set(id, next)
    this.notify(id)
    return next
  }

  recordEvidence(input: Omit<EvidenceRecord, 'id' | 'createdAt'>): EvidenceRecord {
    const record: EvidenceRecord = {
      ...input,
      id: `ev_${randomUUID().slice(0, 12)}`,
      createdAt: new Date().toISOString(),
    }
    this.evidence.set(record.id, record)
    this.trimMap(this.evidence)
    return record
  }

  createProposal(input: {
    taskId: string
    kind: PreparedProposal['kind']
    title: string
    expectedHead?: string
    payload: Record<string, unknown>
    runtimeId: string
    ttlMs?: number
  }): PreparedProposal {
    const now = Date.now()
    const evidence = this.recordEvidence({
      taskId: input.taskId,
      kind: 'proposal',
      producer: input.kind,
      revision: input.expectedHead,
      runtimeId: input.runtimeId,
      summary: input.title,
      data: input.payload,
    })
    const op = this.createOperation({
      taskId: input.taskId,
      kind: input.kind,
      title: input.title,
      status: 'pending_approval',
      retryable: false,
      expectedRevision: input.expectedHead,
      proposal: input.payload,
      evidenceIds: [evidence.id],
    })
    const proposal: PreparedProposal = {
      id: `prop_${randomUUID().slice(0, 12)}`,
      taskId: input.taskId,
      kind: input.kind,
      title: input.title,
      ...(input.expectedHead ? { expectedHead: input.expectedHead } : {}),
      payload: input.payload,
      operationId: op.id,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + (input.ttlMs ?? 30 * 60 * 1000)).toISOString(),
    }
    this.proposals.set(proposal.id, proposal)
    this.trimMap(this.proposals)
    return proposal
  }

  async waitForOperation(id: string, timeoutMs: number): Promise<OperationReceipt | undefined> {
    const current = this.operations.get(id)
    if (!current || ['succeeded', 'failed', 'cancelled', 'unknown'].includes(current.status)) {
      return current
    }
    if (timeoutMs <= 0) return current
    return await new Promise<OperationReceipt | undefined>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.waiters.get(id)?.delete(done)
        resolve(this.operations.get(id))
      }
      const timer = setTimeout(done, Math.min(timeoutMs, 60_000))
      timer.unref()
      const set = this.waiters.get(id) ?? new Set()
      set.add(done)
      this.waiters.set(id, set)
    })
  }

  notify(id: string) {
    const set = this.waiters.get(id)
    if (!set) return
    for (const cb of [...set]) cb()
  }

  private trimMap<T>(_map: Map<string, T>) {
    // Retention with active-record protection is enforced directly inside PersistedMap.set().
  }
}

const stores = new WeakMap<Services['store'], AgentPrimitiveRuntimeStore>()

export function agentPrimitiveStore(s: Pick<Services, 'store' | 'db'>): AgentPrimitiveRuntimeStore {
  let store = stores.get(s.store)
  if (!store) {
    store = new AgentPrimitiveRuntimeStore(s.db)
    stores.set(s.store, store)
  }
  return store
}
