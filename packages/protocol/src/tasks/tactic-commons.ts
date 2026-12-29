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

export const TACTIC_CAPSULE_MAX_BYTES = 4096
export const TACTIC_HOLE_PATTERN = /^\$[A-Z][A-Z0-9_]{0,23}$/

export const tacticLanguageSchema = Schema.Literals([
  'typescript',
  'javascript',
  'python',
  'go',
  'rust',
  'sql',
])
export type TacticLanguage = Schema.Schema.Type<typeof tacticLanguageSchema>

export const tacticPreconditionKindSchema = Schema.Literals([
  'type_mismatch',
  'null_guard',
  'resource_leak',
  'async_race',
  'schema_drift',
  'security_guard',
])
export type TacticPreconditionKind = Schema.Schema.Type<typeof tacticPreconditionKindSchema>

export const tacticTypedHoleSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 2), 25),
  kind: Schema.Literals(['expr', 'ident', 'type', 'stmt', 'literal']),
})
export type TacticTypedHole = Schema.Schema.Type<typeof tacticTypedHoleSchema>

export const tacticCapsuleSchema = mutableStruct({
  id,
  contentHash: maxValue(minValue(Schema.String, 16), 128),
  language: tacticLanguageSchema,
  errorClass: maxValue(minValue(Schema.String, 1), 64),
  preconditionKind: tacticPreconditionKindSchema,
  astPattern: maxValue(minValue(Schema.String, 1), 2048),
  astRewrite: maxValue(minValue(Schema.String, 1), 2048),
  typedHoles: maxValue(mutableArray(tacticTypedHoleSchema), 16),
  byteSize: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: TACTIC_CAPSULE_MAX_BYTES })),
  ),
  verifiedRedOnBase: Schema.Boolean,
  verifiedGreenCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  privateSuitePassed: Schema.Boolean,
  signedByPeerId: Schema.optional(id),
  signerPublicKeyBase64: Schema.optional(maxValue(minValue(Schema.String, 16), 256)),
  signature: Schema.optional(maxValue(minValue(Schema.String, 1), 512)),
  createdAt: isoDateTime(Schema.String),
})
export type TacticCapsule = Schema.Schema.Type<typeof tacticCapsuleSchema>

export const tacticCommonsBundleSchema = mutableStruct({
  version: Schema.Literal(1),
  bundleId: id,
  publisherPeerId: id,
  publisherPublicKeyBase64: maxValue(minValue(Schema.String, 16), 256),
  bundleHash: maxValue(minValue(Schema.String, 16), 128),
  signature: maxValue(minValue(Schema.String, 1), 512),
  publishedAt: isoDateTime(Schema.String),
  capsules: maxValue(mutableArray(tacticCapsuleSchema), 100),
})
export type TacticCommonsBundle = Schema.Schema.Type<typeof tacticCommonsBundleSchema>

export const tacticPeerTrustSchema = mutableStruct({
  peerId: id,
  label: shortText,
  publicKeyBase64: maxValue(minValue(Schema.String, 16), 256),
  trusted: Schema.Boolean,
  maxImportsPerHour: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  ),
  importedInWindow: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  windowStartedAt: isoDateTime(Schema.String),
  revokedAt: Schema.optional(isoDateTime(Schema.String)),
  createdAt: isoDateTime(Schema.String),
})
export type TacticPeerTrust = Schema.Schema.Type<typeof tacticPeerTrustSchema>

export const tacticVerificationResultSchema = mutableStruct({
  capsuleId: id,
  accepted: Schema.Boolean,
  redOnBase: Schema.Boolean,
  greenFirst: Schema.Boolean,
  greenSecond: Schema.Boolean,
  privateSuitePassed: Schema.Boolean,
  zeroLlmTokens: Schema.Literal(true),
  reason: shortText,
  verifiedAt: isoDateTime(Schema.String),
})
export type TacticVerificationResult = Schema.Schema.Type<typeof tacticVerificationResultSchema>

export const changeCapsuleObligationSchema = mutableStruct({
  id,
  label: shortText,
  predicateCode: maxValue(minValue(Schema.String, 1), 2048),
  passedOnUpstream: Schema.Boolean,
})
export type ChangeCapsuleObligation = Schema.Schema.Type<typeof changeCapsuleObligationSchema>

export const behavioralForkSchema = mutableStruct({
  id,
  name: shortText,
  upstreamRef: maxValue(minValue(Schema.String, 1), 200),
  status: Schema.Literals(['active', 'auto_retired', 'archived']),
  obligations: maxValue(mutableArray(changeCapsuleObligationSchema), 32),
  retiredAt: Schema.optional(isoDateTime(Schema.String)),
  updatedAt: isoDateTime(Schema.String),
})
export type BehavioralFork = Schema.Schema.Type<typeof behavioralForkSchema>

export const blindProvingVerdictSchema = mutableStruct({
  id,
  capsuleId: id,
  proverTokenId: id,
  passed: Schema.Boolean,
  redOnBase: Schema.Boolean,
  greenTwice: Schema.Boolean,
  verdictHash: maxValue(minValue(Schema.String, 16), 128),
  createdAt: isoDateTime(Schema.String),
})
export type BlindProvingVerdict = Schema.Schema.Type<typeof blindProvingVerdictSchema>

export type TacticCapsuleValidation =
  | { valid: true; byteSize: number }
  | { valid: false; reason: string }

const DISALLOWED_PROSE_MARKERS = [
  /\bignore\s+(?:all\s+)?previous\b/i,
  /\bsystem\s+prompt\b/i,
  /\byou\s+are\s+a\b/i,
  /\bassistant\s*:/i,
  /https?:\/\//i,
  /```/,
]

function utf8Bytes(text: string): number {
  let total = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    total += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
  }
  return total
}

function containsProseComment(snippet: string): boolean {
  const commentBlocks = snippet.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g) ?? []
  for (const block of commentBlocks) {
    const words = block.match(/[A-Za-z]{3,}/g) ?? []
    if (words.length >= 4) return true
  }
  return false
}

/** Validate a zero-IP structural tactic capsule: <= 4 KB, alpha-renamed typed holes, no prose. */
export function validateTacticCapsule(input: {
  errorClass: string
  astPattern: string
  astRewrite: string
  typedHoles: readonly TacticTypedHole[]
}): TacticCapsuleValidation {
  const errorClass = input.errorClass.trim()
  const pattern = input.astPattern.trim()
  const rewrite = input.astRewrite.trim()
  if (!errorClass || !/^[A-Za-z0-9_.:-]{1,64}$/.test(errorClass)) {
    return { valid: false, reason: 'Error class must be a compact machine identifier.' }
  }
  if (!pattern || !rewrite) {
    return { valid: false, reason: 'Tactic pattern and rewrite must both be non-empty.' }
  }
  if (pattern === rewrite) {
    return { valid: false, reason: 'Tactic rewrite must differ from the matched pattern.' }
  }
  const combined = `${pattern}\n${rewrite}`
  for (const marker of DISALLOWED_PROSE_MARKERS) {
    if (marker.test(combined)) {
      return {
        valid: false,
        reason: 'Tactic capsules cannot include prose, URLs, or prompt markers.',
      }
    }
  }
  if (containsProseComment(combined)) {
    return { valid: false, reason: 'Tactic capsules cannot include natural-language comments.' }
  }
  const seenHoles = new Set<string>()
  for (const hole of input.typedHoles) {
    if (!TACTIC_HOLE_PATTERN.test(hole.name)) {
      return { valid: false, reason: `Typed hole ${hole.name} must use alpha-renamed $UPPER form.` }
    }
    if (seenHoles.has(hole.name)) {
      return { valid: false, reason: `Duplicate typed hole ${hole.name}.` }
    }
    seenHoles.add(hole.name)
    if (!pattern.includes(hole.name) && !rewrite.includes(hole.name)) {
      return { valid: false, reason: `Typed hole ${hole.name} is unused in pattern and rewrite.` }
    }
  }
  const canonicalPayload = JSON.stringify({
    errorClass,
    astPattern: pattern,
    astRewrite: rewrite,
    typedHoles: input.typedHoles,
  })
  const byteSize = utf8Bytes(canonicalPayload)
  if (byteSize > TACTIC_CAPSULE_MAX_BYTES) {
    return {
      valid: false,
      reason: `Tactic capsule exceeds ${TACTIC_CAPSULE_MAX_BYTES} byte limit.`,
    }
  }
  return { valid: true, byteSize }
}

/** Pure acceptance gate mirroring Lean 4 TacticCommons: red on base, green twice, private suite passes. */
export function canAcceptTacticVerification(input: {
  validCapsule: boolean
  redOnBase: boolean
  greenFirst: boolean
  greenSecond: boolean
  privateSuitePassed: boolean
}): { accepted: boolean; reason: string } {
  if (!input.validCapsule) {
    return { accepted: false, reason: 'Capsule failed structural zero-IP validation.' }
  }
  if (!input.redOnBase) {
    return { accepted: false, reason: 'Base sample was not failing before applying the tactic.' }
  }
  if (!input.greenFirst || !input.greenSecond) {
    return { accepted: false, reason: 'Patched sample must pass twice deterministically.' }
  }
  if (!input.privateSuitePassed) {
    return { accepted: false, reason: 'Local private regression suite rejected the rewrite.' }
  }
  return { accepted: true, reason: 'Verified locally with zero LLM tokens.' }
}

/** Retire a behavioral fork only when at least one obligation exists and upstream passes all of them. */
export function shouldAutoRetireFork(obligations: readonly ChangeCapsuleObligation[]): boolean {
  return obligations.length > 0 && obligations.every((obligation) => obligation.passedOnUpstream)
}

/** Blind proving tokens are scoped strictly away from full runtime credentials. */
export function isScopedProverTokenValid(
  token: { scope: string; expiresAt: string; revokedAt?: string },
  nowMs: number,
): boolean {
  if (token.scope !== 'blind_prover') return false
  if (token.revokedAt) return false
  const expiresMs = Date.parse(token.expiresAt)
  return Number.isFinite(expiresMs) && expiresMs > nowMs
}

/** Pure signed-capsule bundle admission gate mirroring Lean 4 ProofCarryingProtocols. */
export function evaluateTacticImportPolicy(input: {
  signatureValid: boolean
  contentHashValid: boolean
  zeroIpValid: boolean
  trustedPeer: boolean
  importedInWindow: number
  maxImportsPerHour: number
}): {
  admitted: boolean
  code: 'ok' | 'untrusted' | 'invalid_signature' | 'invalid_capsule' | 'rate_limited'
  reason: string
} {
  if (!input.trustedPeer) {
    return {
      admitted: false,
      code: 'untrusted',
      reason: 'Publisher peer public key is not trusted on this runtime.',
    }
  }
  if (!input.signatureValid) {
    return {
      admitted: false,
      code: 'invalid_signature',
      reason: 'Ed25519 provenance signature verification failed.',
    }
  }
  if (!input.contentHashValid || !input.zeroIpValid) {
    return {
      admitted: false,
      code: 'invalid_capsule',
      reason: 'Capsule failed content-hash or zero-IP structural validation.',
    }
  }
  if (input.importedInWindow >= input.maxImportsPerHour) {
    return {
      admitted: false,
      code: 'rate_limited',
      reason: 'Hourly capsule import rate limit exceeded for this peer.',
    }
  }
  return {
    admitted: true,
    code: 'ok',
    reason: 'Capsule admitted for local zero-token QuickJS verification.',
  }
}

const toolText = maxValue(minValue(Schema.String, 1), 2048)

export const tacticCommonsToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list',
    'distill',
    'verify',
    'import_capsule',
    'export_capsule',
    'export_bundle',
    'import_bundle',
    'sync_peer_bundle',
    'trust_peer',
    'revoke_peer_trust',
    'list_trusted_peers',
    'list_forks',
    'register_fork',
    'check_fork',
    'retire_fork',
    'blind_prove',
  ]),
  capsuleId: Schema.optional(id),
  forkId: Schema.optional(id),
  peerId: Schema.optional(id),
  publicKeyBase64: Schema.optional(maxValue(minValue(Schema.String, 16), 256)),
  mirrorUrl: Schema.optional(maxValue(minValue(Schema.String, 1), 512)),
  maxImportsPerHour: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
    ),
  ),
  language: Schema.optional(tacticLanguageSchema),
  errorClass: Schema.optional(maxValue(minValue(Schema.String, 1), 64)),
  preconditionKind: Schema.optional(tacticPreconditionKindSchema),
  astPattern: Schema.optional(toolText),
  astRewrite: Schema.optional(toolText),
  baseSample: Schema.optional(toolText),
  checkExpression: Schema.optional(toolText),
  privateAssertion: Schema.optional(toolText),
  upstreamRef: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  name: Schema.optional(shortText),
  proverToken: Schema.optional(shortText),
})
export type TacticCommonsToolInput = Schema.Schema.Type<typeof tacticCommonsToolInputSchema>
