import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const externalSecretProviderKindSchema = Schema.Literals(['keychain', '1password', 'aws-sm'])
export type ExternalSecretProviderKind = Schema.Schema.Type<typeof externalSecretProviderKindSchema>

export const externalSecretReferenceSchema = Schema.Union([
  mutableStruct({
    provider: Schema.Literal('keychain'),
    service: maxValue(minValue(Schema.String, 1), 200),
    account: maxValue(minValue(Schema.String, 1), 200),
  }),
  mutableStruct({
    provider: Schema.Literal('1password'),
    reference: maxValue(minValue(Schema.String, 6), 500).pipe(
      Schema.check(Schema.isPattern(/^op:\/\/[^/\s]+\/[^/\s]+(?:\/[^/\s]+)+$/)),
    ),
  }),
  mutableStruct({
    provider: Schema.Literal('aws-sm'),
    region: maxValue(minValue(Schema.String, 2), 60).pipe(
      Schema.check(Schema.isPattern(/^[a-z0-9-]+$/)),
    ),
    secretId: maxValue(minValue(Schema.String, 1), 512),
    jsonKey: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
    profile: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  }),
])
export type ExternalSecretReference = Schema.Schema.Type<typeof externalSecretReferenceSchema>

export const externalSecretTestResultSchema = mutableStruct({
  ok: Schema.Boolean,
  provider: externalSecretProviderKindSchema,
  resolvedAt: Schema.String,
  length: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Only a redacted trailing hint ever leaves the host — never the secret value. */
  hint: Schema.optional(maxValue(Schema.String, 32)),
  error: Schema.optional(maxValue(Schema.String, 500)),
})
export type ExternalSecretTestResult = Schema.Schema.Type<typeof externalSecretTestResultSchema>

export function formatRedactedSecretHint(secret: string): string {
  if (secret.length <= 4) return '••••'
  return `••••${secret.slice(-4)}`
}

export function formatExternalSecretUri(ref: ExternalSecretReference): string {
  if (ref.provider === 'keychain') return `dovo-secret:keychain:${ref.service}/${ref.account}`
  if (ref.provider === '1password') return `dovo-secret:1password:${ref.reference}`
  return `dovo-secret:aws-sm:${ref.region}/${ref.secretId}${ref.jsonKey ? `#${ref.jsonKey}` : ''}`
}

/** Parse a host-only external secret URI reference into a typed `ExternalSecretReference`.
 * Supports `dovo-secret:keychain:...`, `keychain://...`, `dovo-secret:1password:op://...`,
 * `op://...`, `dovo-secret:aws-sm:...`, and `aws-sm://...`. Returns `undefined` for plain strings. */
export function parseExternalSecretUri(raw: string): ExternalSecretReference | undefined {
  const value = raw.trim()
  if (value.startsWith('dovo-secret:keychain:') || value.startsWith('keychain://')) {
    const rest = value.startsWith('keychain://')
      ? value.slice('keychain://'.length)
      : value.slice('dovo-secret:keychain:'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) return undefined
    const service = rest.slice(0, slash)
    const account = rest.slice(slash + 1)
    return { provider: 'keychain', service, account }
  }
  if (value.startsWith('dovo-secret:1password:op://') || value.startsWith('op://')) {
    const reference = value.startsWith('op://')
      ? value
      : value.slice('dovo-secret:1password:'.length)
    if (!/^op:\/\/[^/\s]+\/[^/\s]+(?:\/[^/\s]+)+$/.test(reference)) return undefined
    return { provider: '1password', reference }
  }
  if (value.startsWith('dovo-secret:aws-sm:') || value.startsWith('aws-sm://')) {
    const rest = value.startsWith('aws-sm://')
      ? value.slice('aws-sm://'.length)
      : value.slice('dovo-secret:aws-sm:'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) return undefined
    const region = rest.slice(0, slash)
    if (!/^[a-z0-9-]+$/.test(region)) return undefined
    const target = rest.slice(slash + 1)
    const hash = target.indexOf('#')
    const secretId = hash >= 0 ? target.slice(0, hash) : target
    const jsonKey = hash >= 0 && hash < target.length - 1 ? target.slice(hash + 1) : undefined
    if (!secretId) return undefined
    return { provider: 'aws-sm', region, secretId, ...(jsonKey ? { jsonKey } : {}) }
  }
  return undefined
}

export function isExternalSecretUri(raw: string): boolean {
  return parseExternalSecretUri(raw) !== undefined
}
