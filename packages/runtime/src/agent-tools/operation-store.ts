import { randomUUID } from 'node:crypto'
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

export class AgentPrimitiveRuntimeStore {
  readonly operations = new Map<string, OperationReceipt>()
  readonly evidence = new Map<string, EvidenceRecord>()
  readonly proposals = new Map<string, PreparedProposal>()
  readonly bundles = new Map<string, WorkspaceBundleRecord>()
  readonly watches = new Map<string, WatchSubscription>()
  readonly uiFlows = new Map<string, UiFlowRecord>()
  readonly roomStates = new Map<string, Map<string, RoomStateEntry>>()
  readonly roomClaims = new Map<string, Map<string, RoomClaim>>()
  readonly botAsks = new Map<string, BotAskRecord>()
  readonly experiments = new Map<string, ExperimentRecord>()
  private readonly waiters = new Map<string, Set<() => void>>()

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

  private trimMap<T>(map: Map<string, T>) {
    while (map.size > MAX_ITEMS) {
      const first = map.keys().next().value
      if (first === undefined) break
      map.delete(first)
    }
  }
}

const stores = new WeakMap<Services['store'], AgentPrimitiveRuntimeStore>()

export function agentPrimitiveStore(s: Services): AgentPrimitiveRuntimeStore {
  let store = stores.get(s.store)
  if (!store) {
    store = new AgentPrimitiveRuntimeStore()
    stores.set(s.store, store)
  }
  return store
}
