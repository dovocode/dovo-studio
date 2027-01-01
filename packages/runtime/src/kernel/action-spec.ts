import { createHash } from 'node:crypto'

export type ActionOrigin = 'model' | 'code' | 'app' | 'feed'
export type ActionRisk = 'low' | 'medium' | 'high' | 'external'

export interface LiveAuthorization {
  origin: ActionOrigin
  taskId?: string
  deviceId?: string
  readOnly: boolean
  /**
   * Re-evaluated before prepare AND immediately before execute so mid-flight revocation,
   * policy deny-list changes, or takeover transitions always block stale callers.
   */
  recheck: () => void | Promise<void>
}

export interface ActionReadContext {
  auth: LiveAuthorization
  actionKey: string
}

export interface ActionExecContext {
  auth: LiveAuthorization
  actionKey: string
  operationId?: string
  digest?: string
}

export interface ActionPrepared<TPrepared> {
  target: Record<string, unknown>
  payload: Record<string, unknown>
  prepared: TPrepared
  kind?: string
  title?: string
  idempotencyKey?: string
  requiresDecision?: boolean
  digest?: string
}

export interface ActionSpec<TInput = unknown, TPrepared = TInput, TOutput = unknown> {
  readonly key: string
  readonly tool: string
  readonly action?: string
  readonly description: string
  readonly readOnly: boolean
  readonly risk: ActionRisk
  readonly allowedOrigins: readonly ActionOrigin[]
  readonly capabilityFlag?: string
  readonly requiresDecision?: boolean
  /**
   * Whether execution must be journaled in `OperationJournal` before dispatch.
   * Defaults to true for `high` / `external` risk or decision-gated actions.
   */
  readonly journal?: boolean
  /** Stable schema hash used to detect tool/schema drift between discovery and invocation. */
  readonly schemaDigest?: string
  validate?: (raw: unknown) => TInput
  prepare: (
    ctx: ActionReadContext,
    input: TInput,
  ) => Promise<ActionPrepared<TPrepared>> | ActionPrepared<TPrepared>
  execute: (ctx: ActionExecContext, prepared: TPrepared) => Promise<TOutput> | TOutput
}

export function computeSchemaDigest(descriptor: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(descriptor)).digest('hex')}`
}
