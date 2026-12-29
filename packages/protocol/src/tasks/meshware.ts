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

export const MESHWARE_KERNEL_MAX_BYTES = 32768

export const protocolKernelSchema = mutableStruct({
  id,
  name: shortText,
  version: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  sourceCode: maxValue(minValue(Schema.String, 1), MESHWARE_KERNEL_MAX_BYTES),
  codeHash: maxValue(minValue(Schema.String, 16), 128),
  byteSize: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: MESHWARE_KERNEL_MAX_BYTES })),
  ),
  allowedTransitions: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 80)), 64),
  signedByPeerId: id,
  signature: maxValue(minValue(Schema.String, 1), 512),
  createdAt: isoDateTime(Schema.String),
})
export type ProtocolKernel = Schema.Schema.Type<typeof protocolKernelSchema>

export const fieldCapabilityRuleSchema = mutableStruct({
  fieldPath: maxValue(minValue(Schema.String, 1), 120),
  scopeKeyId: maxValue(minValue(Schema.String, 1), 120),
  readerActorIds: maxValue(mutableArray(id), 32),
  writerActorIds: maxValue(mutableArray(id), 32),
})
export type FieldCapabilityRule = Schema.Schema.Type<typeof fieldCapabilityRuleSchema>

export const fieldCapabilityLatticeSchema = mutableStruct({
  channelId: id,
  defaultDeny: Schema.Literal(true),
  rules: maxValue(mutableArray(fieldCapabilityRuleSchema), 64),
})
export type FieldCapabilityLattice = Schema.Schema.Type<typeof fieldCapabilityLatticeSchema>

export const schemaLensMappingSchema = mutableStruct({
  externalField: maxValue(minValue(Schema.String, 1), 120),
  canonicalField: maxValue(minValue(Schema.String, 1), 120),
})
export type SchemaLensMapping = Schema.Schema.Type<typeof schemaLensMappingSchema>

export const schemaLensSchema = mutableStruct({
  id,
  appName: shortText,
  version: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  mappings: maxValue(mutableArray(schemaLensMappingSchema), 64),
})
export type SchemaLens = Schema.Schema.Type<typeof schemaLensSchema>

export const semanticOperationSchema = mutableStruct({
  id,
  channelId: id,
  kernelId: id,
  actorId: id,
  transition: maxValue(minValue(Schema.String, 1), 80),
  payload: Schema.Record(Schema.String, Schema.Unknown),
  encryptedFields: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 120)), 32),
  timestamp: isoDateTime(Schema.String),
  signature: maxValue(minValue(Schema.String, 1), 512),
})
export type SemanticOperation = Schema.Schema.Type<typeof semanticOperationSchema>

export const meshwareChannelSchema = mutableStruct({
  id,
  name: shortText,
  kernelId: id,
  replicaId: id,
  actorIds: maxValue(mutableArray(id), 32),
  lattice: fieldCapabilityLatticeSchema,
  lenses: maxValue(mutableArray(schemaLensSchema), 32),
  operationCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  offlineCapable: Schema.Literal(true),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type MeshwareChannel = Schema.Schema.Type<typeof meshwareChannelSchema>

export const blindedOracleGateSchema = mutableStruct({
  id,
  channelId: id,
  patchDigest: maxValue(minValue(Schema.String, 16), 128),
  testDigest: maxValue(minValue(Schema.String, 16), 128),
  passed: Schema.Boolean,
  proverId: id,
  proofHash: maxValue(minValue(Schema.String, 16), 128),
  repoExposed: Schema.Literal(false),
  verifiedAt: isoDateTime(Schema.String),
})
export type BlindedOracleGate = Schema.Schema.Type<typeof blindedOracleGateSchema>

/** Scoped, expiring, revocable counterparty capability grant (raw token is never persisted or returned on list). */
export const meshwarePeerGrantSchema = mutableStruct({
  id,
  channelId: id,
  actorId: id,
  lensId: id,
  label: shortText,
  allowedTransitions: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 80)), 32),
  createdAt: isoDateTime(Schema.String),
  expiresAt: isoDateTime(Schema.String),
  revokedAt: Schema.optional(isoDateTime(Schema.String)),
  grantedByDeviceId: id,
})
export type MeshwarePeerGrant = Schema.Schema.Type<typeof meshwarePeerGrantSchema>

export const meshwareExternalRequestSchema = strictStruct({
  action: Schema.Literals(['inspect', 'read', 'write', 'exchange', 'verify_oracle']),
  recordKey: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  transition: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  externalUpdate: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  request: Schema.optional(Schema.Unknown),
})
export type MeshwareExternalRequest = Schema.Schema.Type<typeof meshwareExternalRequestSchema>

function utf8Bytes(text: string): number {
  let total = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    total += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
  }
  return total
}

/** Validate a signed <= 32 KB QuickJS-WASM protocol kernel before mounting it on a channel. */
export function validateProtocolKernel(kernel: {
  sourceCode: string
  allowedTransitions: readonly string[]
  signature: string
}): { valid: true; byteSize: number } | { valid: false; reason: string } {
  const source = kernel.sourceCode.trim()
  if (!source) return { valid: false, reason: 'Protocol kernel source cannot be empty.' }
  const byteSize = utf8Bytes(source)
  if (byteSize > MESHWARE_KERNEL_MAX_BYTES) {
    return {
      valid: false,
      reason: `Protocol kernel exceeds ${MESHWARE_KERNEL_MAX_BYTES} byte limit.`,
    }
  }
  if (!kernel.allowedTransitions.length) {
    return { valid: false, reason: 'Protocol kernel must declare at least one allowed transition.' }
  }
  if (!kernel.signature.trim()) {
    return { valid: false, reason: 'Protocol kernel must carry an Ed25519 signature.' }
  }
  return { valid: true, byteSize }
}

/** Default-deny per-field capability lattice check mirroring Lean 4 MeshwareLenses. */
export function evaluateFieldCapability(
  lattice: FieldCapabilityLattice,
  actorId: string,
  fieldPath: string,
  mode: 'read' | 'write',
): { allowed: boolean; scopeKeyId?: string; reason: string } {
  const rule = lattice.rules.find((entry) => entry.fieldPath === fieldPath)
  if (!rule) {
    return { allowed: false, reason: `Field ${fieldPath} is denied by default lattice policy.` }
  }
  const permitted = mode === 'read' ? rule.readerActorIds : rule.writerActorIds
  if (!permitted.includes(actorId)) {
    return {
      allowed: false,
      reason: `Actor ${actorId} lacks ${mode} capability for field ${fieldPath}.`,
    }
  }
  return {
    allowed: true,
    scopeKeyId: rule.scopeKeyId,
    reason: `Actor ${actorId} holds ${mode} capability via scope ${rule.scopeKeyId}.`,
  }
}

/** Project canonical state into an app's external schema view. */
export function applySchemaLensForward(
  lens: SchemaLens,
  canonicalRecord: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {}
  for (const mapping of lens.mappings) {
    if (Object.hasOwn(canonicalRecord, mapping.canonicalField)) {
      projected[mapping.externalField] = canonicalRecord[mapping.canonicalField]
    }
  }
  return projected
}

/** Write external updates back onto canonical state while strictly preserving all unknown fields. */
export function applySchemaLensBackward(
  lens: SchemaLens,
  originalCanonical: Readonly<Record<string, unknown>>,
  updatedExternal: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...originalCanonical }
  for (const mapping of lens.mappings) {
    if (Object.hasOwn(updatedExternal, mapping.externalField)) {
      next[mapping.canonicalField] = updatedExternal[mapping.externalField]
    }
  }
  return next
}

/** Fail-closed counterparty grant check mirroring Lean 4 ProofCarryingProtocols. */
export function evaluateMeshwarePeerGrant(
  grant: MeshwarePeerGrant | undefined,
  request: { channelId?: string; transition?: string },
  nowMs: number,
): { allowed: boolean; reason: string } {
  if (!grant) return { allowed: false, reason: 'Valid Meshware counterparty grant token required.' }
  if (grant.revokedAt)
    return { allowed: false, reason: 'Meshware counterparty grant has been revoked.' }
  const expiresMs = Date.parse(grant.expiresAt)
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { allowed: false, reason: 'Meshware counterparty grant has expired.' }
  }
  if (request.channelId && grant.channelId !== request.channelId) {
    return { allowed: false, reason: 'Grant is scoped to a different Meshware channel.' }
  }
  if (request.transition && !grant.allowedTransitions.includes(request.transition)) {
    return {
      allowed: false,
      reason: `Transition ${request.transition} is outside this counterparty grant scope.`,
    }
  }
  return { allowed: true, reason: 'Counterparty grant permitted.' }
}

export const meshwareToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list_channels',
    'create_channel',
    'register_kernel',
    'apply_operation',
    'exchange_batch',
    'check_field_access',
    'apply_lens',
    'verify_oracle_gate',
    'issue_peer_grant',
    'list_peer_grants',
    'revoke_peer_grant',
    'attach_witness_invariant',
    'rollback_kernel',
    'sync_with_peer',
  ]),
  channelId: Schema.optional(id),
  kernelId: Schema.optional(id),
  lensId: Schema.optional(id),
  grantId: Schema.optional(id),
  witnessId: Schema.optional(id),
  actorId: Schema.optional(id),
  name: Schema.optional(shortText),
  label: Schema.optional(shortText),
  recordKey: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  transition: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  fieldPath: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  accessMode: Schema.optional(Schema.Literals(['read', 'write'])),
  sourceCode: Schema.optional(maxValue(minValue(Schema.String, 1), MESHWARE_KERNEL_MAX_BYTES)),
  patchDigest: Schema.optional(maxValue(minValue(Schema.String, 16), 128)),
  testDigest: Schema.optional(maxValue(minValue(Schema.String, 16), 128)),
  oraclePassed: Schema.optional(Schema.Boolean),
  peerUrl: Schema.optional(maxValue(minValue(Schema.String, 1), 512)),
  durationHours: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 720 })),
    ),
  ),
})
export type MeshwareToolInput = Schema.Schema.Type<typeof meshwareToolInputSchema>
