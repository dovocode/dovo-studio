import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 300)

export const clientVaultSchema = mutableStruct({
  id,
  name: shortText,
  slug: maxValue(minValue(Schema.String, 1), 80),
  repositoryIds: maxValue(mutableArray(id), 64),
  gitAuthorName: Schema.optional(shortText),
  gitAuthorEmail: Schema.optional(shortText),
  sshKeyPath: Schema.optional(maxValue(Schema.String, 500)),
  browserProfileId: Schema.optional(id),
  memoryNamespace: shortText,
  isolationRoot: Schema.optional(maxValue(Schema.String, 500)),
  botIds: maxValue(mutableArray(id), 32),
  strictIsolation: Schema.Boolean,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type ClientVault = Schema.Schema.Type<typeof clientVaultSchema>

export const clientProofOfWorkReportSchema = mutableStruct({
  id,
  vaultId: id,
  vaultName: shortText,
  periodStart: isoDateTime(Schema.String),
  periodEnd: isoDateTime(Schema.String),
  shippedPrs: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  proofBundlesCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  totalTurns: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  estimatedSpendUsd: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  hoursTracked: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  generatedAt: isoDateTime(Schema.String),
  summaryMarkdown: maxValue(Schema.String, 32000),
})
export type ClientProofOfWorkReport = Schema.Schema.Type<typeof clientProofOfWorkReportSchema>

/** Enforces hard cross-client vault isolation for memory, profiles, and credentials. */
export function evaluateClientVaultBoundary(
  sourceVault: Pick<ClientVault, 'id' | 'strictIsolation'> | undefined,
  targetVault: Pick<ClientVault, 'id' | 'strictIsolation'> | undefined,
): { allowed: boolean; reason: string } {
  if (!sourceVault || !targetVault) {
    if (sourceVault?.strictIsolation || targetVault?.strictIsolation) {
      return {
        allowed: false,
        reason: 'Strict client vault cannot share memory or secrets with an unscoped context.',
      }
    }
    return { allowed: true, reason: 'Unscoped context access permitted.' }
  }
  if (sourceVault.id === targetVault.id) {
    return { allowed: true, reason: 'Same client vault.' }
  }
  if (sourceVault.strictIsolation || targetVault.strictIsolation) {
    return {
      allowed: false,
      reason: `Cross-vault access blocked between ${sourceVault.id} and ${targetVault.id}.`,
    }
  }
  return { allowed: true, reason: 'Non-isolated vaults.' }
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)

export const clientVaultToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list',
    'read',
    'create',
    'check_boundary',
    'billing_report',
    'isolation_status',
  ]),
  vaultId: Schema.optional(id),
  targetVaultId: Schema.optional(id),
  name: Schema.optional(toolShortText),
  repositoryIds: Schema.optional(maxValue(mutableArray(id), 32)),
  strictIsolation: Schema.optional(Schema.Boolean),
  periodDays: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 90 })),
    ),
  ),
})
export type ClientVaultToolInput = Schema.Schema.Type<typeof clientVaultToolInputSchema>
