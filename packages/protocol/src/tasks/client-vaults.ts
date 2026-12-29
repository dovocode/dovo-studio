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
  action: Schema.Literals(['list', 'read', 'create', 'check_boundary', 'isolation_status']),
  vaultId: Schema.optional(id),
  targetVaultId: Schema.optional(id),
  name: Schema.optional(toolShortText),
  repositoryIds: Schema.optional(maxValue(mutableArray(id), 32)),
  strictIsolation: Schema.optional(Schema.Boolean),
})
export type ClientVaultToolInput = Schema.Schema.Type<typeof clientVaultToolInputSchema>
