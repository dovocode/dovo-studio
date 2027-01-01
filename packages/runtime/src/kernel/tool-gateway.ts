import { HttpError } from '../errors.js'
import type { ActionOrigin, ActionSpec, LiveAuthorization } from './action-spec.js'
import type { OperationJournal, OperationJournalEntry } from './operation-journal.js'
import { computeOperationDigest } from './operation-journal.js'

export interface ToolGatewayInvokeOptions {
  /** Optional pinned schema digest from discovery; mismatched schemas fail closed with 409. */
  expectedSchemaDigest?: string
  /** Optional explicit idempotency key overriding the spec-prepared key. */
  idempotencyKey?: string
  /** Optional receipt ID linking to HTTP MutationReceipts or McpActionReceiptStore. */
  receiptId?: string
  /** When true, throw 403 `[APPROVAL_REQUIRED]` instead of returning `{ status: 'awaiting_decision' }`. */
  throwOnDecisionRequired?: boolean
  /** Optional explicit decision approval check (e.g. session external-send grant). */
  isPreAuthorized?: (digest: string) => boolean
}

export type ToolGatewayResult<TOutput = unknown> =
  | {
      status: 'succeeded'
      output: TOutput
      operationId?: string
      digest?: string
      operation?: OperationJournalEntry
    }
  | {
      status: 'awaiting_decision'
      operationId: string
      digest: string
      operation: OperationJournalEntry
    }

/**
 * Single authoritative action/tool gateway enforcing uniform origin policy, read-only guards,
 * schema pinning, live authorization rechecks, and OperationJournal receipts across
 * `model`, `code`, `app`, and `feed` callers.
 */
export class ToolGateway {
  private readonly specs = new Map<string, ActionSpec<unknown, unknown, unknown>>()
  private readonly denyRules = new Set<string>()
  private readonly readOnlyTools = new Set<string>()

  constructor(private readonly journal: OperationJournal) {}

  register<TInput, TPrepared, TOutput>(spec: ActionSpec<TInput, TPrepared, TOutput>): void {
    this.specs.set(spec.key, spec as ActionSpec<unknown, unknown, unknown>)
  }

  has(key: string): boolean {
    return this.specs.has(key)
  }

  get(key: string): ActionSpec<unknown, unknown, unknown> | undefined {
    return this.specs.get(key)
  }

  /** Deny a specific `actionKey` or `origin:actionKey` across the gateway. */
  setDenied(pattern: string, denied: boolean): void {
    if (denied) this.denyRules.add(pattern)
    else this.denyRules.delete(pattern)
  }

  /** Restrict a tool prefix or actionKey to read-only even for writable callers. */
  setForceReadOnly(keyOrTool: string, readOnly: boolean): void {
    if (readOnly) this.readOnlyTools.add(keyOrTool)
    else this.readOnlyTools.delete(keyOrTool)
  }

  describe(origin?: ActionOrigin): Array<{
    key: string
    tool: string
    action?: string
    description: string
    readOnly: boolean
    risk: string
    allowedOrigins: readonly ActionOrigin[]
    capabilityFlag?: string
    schemaDigest?: string
  }> {
    const out = []
    for (const spec of this.specs.values()) {
      if (origin && !spec.allowedOrigins.includes(origin)) continue
      out.push({
        key: spec.key,
        tool: spec.tool,
        action: spec.action,
        description: spec.description,
        readOnly: spec.readOnly,
        risk: spec.risk,
        allowedOrigins: spec.allowedOrigins,
        capabilityFlag: spec.capabilityFlag,
        schemaDigest: spec.schemaDigest,
      })
    }
    return out
  }

  async invoke<TOutput = unknown>(
    key: string,
    rawInput: unknown,
    auth: LiveAuthorization,
    opts?: ToolGatewayInvokeOptions,
  ): Promise<ToolGatewayResult<TOutput>> {
    const spec = this.specs.get(key)
    if (!spec) {
      throw new HttpError(404, `Unknown gateway action "${key}".`)
    }
    if (!spec.allowedOrigins.includes(auth.origin)) {
      throw new HttpError(
        403,
        `[OUTSIDE_SCOPE] Action "${key}" is not allowed from origin "${auth.origin}".`,
      )
    }
    if (
      this.denyRules.has(key) ||
      this.denyRules.has(spec.tool) ||
      this.denyRules.has(`${auth.origin}:${key}`) ||
      this.denyRules.has(`${auth.origin}:${spec.tool}`)
    ) {
      throw new HttpError(
        403,
        `[OUTSIDE_SCOPE] Action "${key}" is blocked by gateway policy for origin "${auth.origin}".`,
      )
    }
    const effectiveReadOnly =
      auth.readOnly || this.readOnlyTools.has(key) || this.readOnlyTools.has(spec.tool)
    if (effectiveReadOnly && !spec.readOnly) {
      throw new HttpError(403, `[READ_ONLY] Action "${key}" requires write access.`)
    }
    if (
      opts?.expectedSchemaDigest &&
      spec.schemaDigest &&
      opts.expectedSchemaDigest !== spec.schemaDigest
    ) {
      throw new HttpError(
        409,
        `[STALE_REVISION] Schema for "${key}" changed since discovery. Refresh tool definitions before retrying.`,
      )
    }

    // Live authorization check BEFORE prepare.
    await auth.recheck()

    const input = spec.validate ? spec.validate(rawInput) : rawInput
    const prepared = await spec.prepare({ auth, actionKey: key }, input)

    const shouldJournal =
      spec.journal ??
      (!spec.readOnly &&
        (spec.risk === 'external' ||
          spec.risk === 'high' ||
          Boolean(prepared.requiresDecision ?? spec.requiresDecision)))

    if (!shouldJournal) {
      await auth.recheck()
      const output = (await spec.execute({ auth, actionKey: key }, prepared.prepared)) as TOutput
      return { status: 'succeeded', output }
    }

    const digest = prepared.digest ?? computeOperationDigest(key, prepared.target, prepared.payload)
    const needsDecision = Boolean(prepared.requiresDecision ?? spec.requiresDecision)
    const approvedEntry = needsDecision
      ? this.journal.findApprovedForDigest(key, digest, auth.taskId)
      : undefined
    const preAuthorized = Boolean(approvedEntry || opts?.isPreAuthorized?.(digest))

    const op =
      approvedEntry ??
      this.journal.prepare({
        actionKey: key,
        idempotencyKey: opts?.idempotencyKey ?? prepared.idempotencyKey,
        taskId: auth.taskId,
        kind: prepared.kind ?? spec.tool,
        title: prepared.title ?? key,
        target: prepared.target,
        input: prepared.payload,
        requiresDecision: needsDecision && !preAuthorized,
        digest,
      })

    if (op.state === 'awaiting_decision') {
      if (opts?.throwOnDecisionRequired) {
        throw new HttpError(
          403,
          `[APPROVAL_REQUIRED] Action "${key}" requires human decision approval (operation ${op.id}, digest ${op.digest.slice(0, 19)}).`,
        )
      }
      return {
        status: 'awaiting_decision',
        operationId: op.id,
        digest: op.digest,
        operation: op,
      }
    }

    if (op.state === 'succeeded') {
      return {
        status: 'succeeded',
        output: op.payload.result as TOutput,
        operationId: op.id,
        digest: op.digest,
        operation: op,
      }
    }

    // Live authorization recheck IMMEDIATELY before executing the side effect!
    await auth.recheck()

    const { entry, output } = await this.journal.runDispatched<TOutput>(op.id, {
      expectedDigest: digest,
      receiptId: opts?.receiptId,
      executor: () =>
        spec.execute(
          { auth, actionKey: key, operationId: op.id, digest },
          prepared.prepared,
        ) as Promise<TOutput>,
    })
    return {
      status: 'succeeded',
      output,
      operationId: entry.id,
      digest: entry.digest,
      operation: entry,
    }
  }
}
