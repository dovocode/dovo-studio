import { Schema } from 'effect'
import { mutableArray, mutableStruct, minValue, maxValue } from '../shared/schema.js'

/** One persisted, authorization-filtered fleet delta event for durable cursor sync. */
export const fleetDeltaEventSchema = mutableStruct({
  cursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  runtimeId: minValue(Schema.String, 1),
  kind: Schema.Literals([
    'task_updated',
    'task_removed',
    'approval_added',
    'approval_removed',
    'question_added',
    'question_removed',
    'run_updated',
  ]),
  entityId: minValue(Schema.String, 1),
  taskId: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  at: minValue(Schema.String, 1),
})
export type FleetDeltaEvent = Schema.Schema.Type<typeof fleetDeltaEventSchema>

export const fleetDeltaResponseSchema = mutableStruct({
  runtimeId: minValue(Schema.String, 1),
  cursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  resetRequired: Schema.Boolean,
  events: mutableArray(fleetDeltaEventSchema),
})
export type FleetDeltaResponse = Schema.Schema.Type<typeof fleetDeltaResponseSchema>

/** Persisted per-action MCP write receipt so reconnects know which external writes took effect. */
export const mcpActionReceiptSchema = mutableStruct({
  actionId: maxValue(minValue(Schema.String, 1), 200),
  taskId: minValue(Schema.String, 1),
  server: minValue(Schema.String, 1),
  tool: minValue(Schema.String, 1),
  status: Schema.Literals(['pending', 'completed', 'failed', 'outcome_unknown']),
  summary: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  createdAt: minValue(Schema.String, 1),
  updatedAt: minValue(Schema.String, 1),
})
export type McpActionReceipt = Schema.Schema.Type<typeof mcpActionReceiptSchema>

/** Cross-device Trust Ledger rule for revoking "Always allow" project grants. */
export const trustLedgerEntrySchema = mutableStruct({
  id: minValue(Schema.String, 1),
  repositoryId: minValue(Schema.String, 1),
  repositoryName: minValue(Schema.String, 1),
  kind: Schema.Literals(['command', 'web']),
  pattern: minValue(Schema.String, 1),
})
export type TrustLedgerEntry = Schema.Schema.Type<typeof trustLedgerEntrySchema>

export const trustLedgerResponseSchema = mutableStruct({
  entries: mutableArray(trustLedgerEntrySchema),
})
export type TrustLedgerResponse = Schema.Schema.Type<typeof trustLedgerResponseSchema>

export const revisionCheckRecordSchema = mutableStruct({
  id: Schema.optional(Schema.String),
  revision: minValue(Schema.String, 1),
  command: minValue(Schema.String, 1),
  status: Schema.Literals(['passed', 'failed']),
  exitCode: Schema.optional(Schema.Number),
  logRef: Schema.optional(Schema.String),
  verifiedAt: minValue(Schema.String, 1),
})
export type RevisionCheckRecordInput = Schema.Schema.Type<typeof revisionCheckRecordSchema>

export const taskEvidenceSchema = mutableStruct({
  taskId: Schema.String,
  checks: mutableArray(revisionCheckRecordSchema),
  proofChecks: Schema.optional(mutableArray(revisionCheckRecordSchema)),
  hasMore: Schema.optional(Schema.Boolean),
  unresolved: Schema.optional(Schema.Int),
  receipts: mutableArray(mcpActionReceiptSchema),
  reviewed: mutableArray(Schema.String),
  priorFailures: mutableArray(
    mutableStruct({
      project: Schema.String,
      path: Schema.String,
      command: Schema.String,
      count: Schema.Int,
      lastFailure: Schema.String,
    }),
  ),
  events: mutableArray(
    mutableStruct({
      id: Schema.String,
      connector: Schema.String,
      currentAccess: Schema.String,
      status: Schema.String,
      revision: Schema.String,
      updatedAt: Schema.String,
    }),
  ),
  connectors: mutableArray(
    mutableStruct({
      label: Schema.String,
      status: Schema.String,
      consecutiveErrors: Schema.Int,
    }),
  ),
})
export type TaskEvidence = Schema.Schema.Type<typeof taskEvidenceSchema>
