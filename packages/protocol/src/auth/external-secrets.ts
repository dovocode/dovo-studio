import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const externalSecretProviderKindSchema = Schema.Literals([
  'keychain',
  '1password',
  'aws-sm',
  'pass',
  'vault',
])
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
  mutableStruct({
    provider: Schema.Literal('pass'),
    entry: maxValue(minValue(Schema.String, 1), 300).pipe(
      Schema.check(Schema.isPattern(/^[A-Za-z0-9_./@-]+$/)),
      Schema.check(Schema.makeFilter((value) => !value.includes('..') && !value.startsWith('-'))),
    ),
  }),
  mutableStruct({
    provider: Schema.Literal('vault'),
    path: maxValue(minValue(Schema.String, 1), 400).pipe(
      Schema.check(Schema.isPattern(/^[A-Za-z0-9_./-]+$/)),
      Schema.check(Schema.makeFilter((value) => !value.includes('..') && !value.startsWith('-'))),
    ),
    field: maxValue(minValue(Schema.String, 1), 120).pipe(
      Schema.check(Schema.isPattern(/^[A-Za-z0-9_.-]+$/)),
    ),
    namespace: Schema.optional(
      maxValue(minValue(Schema.String, 1), 120).pipe(
        Schema.check(Schema.isPattern(/^[A-Za-z0-9_./-]+$/)),
      ),
    ),
  }),
])
export type ExternalSecretReference = Schema.Schema.Type<typeof externalSecretReferenceSchema>

export const externalSecretTestResultSchema = mutableStruct({
  ok: Schema.Boolean,
  provider: externalSecretProviderKindSchema,
  resolvedAt: Schema.String,
  length: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Only a redacted trailing hint ever leaves the host, never the secret value. */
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
  if (ref.provider === 'pass') return `dovo-secret:pass:${ref.entry}`
  if (ref.provider === 'vault')
    return `dovo-secret:vault:${ref.path}#${ref.field}${ref.namespace ? `@${ref.namespace}` : ''}`
  return `dovo-secret:aws-sm:${ref.region}/${ref.secretId}${ref.jsonKey ? `#${ref.jsonKey}` : ''}`
}

const UNSAFE_SECRET_URI_CHARS = /[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069\u061c]/

/** Parse a host-only external secret URI reference into a typed `ExternalSecretReference`.
 * Supports `dovo-secret:keychain:...`, `keychain://...`, `dovo-secret:1password:op://...`,
 * `op://...`, `dovo-secret:aws-sm:...`, `aws-sm://...`, `dovo-secret:pass:...`, `pass://...`,
 * `dovo-secret:vault:...`, and `vault://...`. Returns `undefined` for plain strings. */
export function parseExternalSecretUri(raw: string): ExternalSecretReference | undefined {
  const value = raw.trim()
  if (!value || value.length > 1024 || UNSAFE_SECRET_URI_CHARS.test(value)) return undefined
  if (value.startsWith('dovo-secret:keychain:') || value.startsWith('keychain://')) {
    const rest = value.startsWith('keychain://')
      ? value.slice('keychain://'.length)
      : value.slice('dovo-secret:keychain:'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) return undefined
    const service = rest.slice(0, slash)
    const account = rest.slice(slash + 1)
    if (
      service.length > 200 ||
      account.length > 200 ||
      service.startsWith('-') ||
      account.startsWith('-') ||
      service.includes('..') ||
      account.includes('..')
    ) {
      return undefined
    }
    return { provider: 'keychain', service, account }
  }
  if (value.startsWith('dovo-secret:1password:op://') || value.startsWith('op://')) {
    const reference = value.startsWith('op://')
      ? value
      : value.slice('dovo-secret:1password:'.length)
    if (
      reference.length > 500 ||
      reference.includes('..') ||
      !/^op:\/\/[^/\s]+\/[^/\s]+(?:\/[^/\s]+)+$/.test(reference)
    ) {
      return undefined
    }
    return { provider: '1password', reference }
  }
  if (value.startsWith('dovo-secret:pass:') || value.startsWith('pass://')) {
    const entry = value.startsWith('pass://')
      ? value.slice('pass://'.length)
      : value.slice('dovo-secret:pass:'.length)
    if (
      !entry ||
      entry.length > 300 ||
      entry.includes('..') ||
      entry.startsWith('-') ||
      !/^[A-Za-z0-9_./@-]+$/.test(entry)
    ) {
      return undefined
    }
    return { provider: 'pass', entry }
  }
  if (value.startsWith('dovo-secret:vault:') || value.startsWith('vault://')) {
    const rest = value.startsWith('vault://')
      ? value.slice('vault://'.length)
      : value.slice('dovo-secret:vault:'.length)
    const hash = rest.indexOf('#')
    if (hash <= 0 || hash === rest.length - 1) return undefined
    const path = rest.slice(0, hash)
    const afterHash = rest.slice(hash + 1)
    const at = afterHash.indexOf('@')
    const field = at >= 0 ? afterHash.slice(0, at) : afterHash
    const namespace = at >= 0 ? afterHash.slice(at + 1) : undefined
    if (
      !path ||
      path.length > 400 ||
      path.includes('..') ||
      path.startsWith('-') ||
      !/^[A-Za-z0-9_./-]+$/.test(path) ||
      !field ||
      field.length > 120 ||
      !/^[A-Za-z0-9_.-]+$/.test(field) ||
      (namespace !== undefined &&
        (!namespace || namespace.length > 120 || !/^[A-Za-z0-9_./-]+$/.test(namespace)))
    ) {
      return undefined
    }
    return { provider: 'vault', path, field, ...(namespace ? { namespace } : {}) }
  }
  if (value.startsWith('dovo-secret:aws-sm:') || value.startsWith('aws-sm://')) {
    const rest = value.startsWith('aws-sm://')
      ? value.slice('aws-sm://'.length)
      : value.slice('dovo-secret:aws-sm:'.length)
    const slash = rest.indexOf('/')
    if (slash <= 0 || slash === rest.length - 1) return undefined
    const region = rest.slice(0, slash)
    if (region.length < 2 || region.length > 60 || !/^[a-z0-9-]+$/.test(region)) return undefined
    const target = rest.slice(slash + 1)
    const hash = target.indexOf('#')
    const secretId = hash >= 0 ? target.slice(0, hash) : target
    const jsonKey = hash >= 0 && hash < target.length - 1 ? target.slice(hash + 1) : undefined
    if (
      !secretId ||
      secretId.length > 512 ||
      secretId.startsWith('-') ||
      secretId.includes('..') ||
      (jsonKey !== undefined && jsonKey.length > 200)
    ) {
      return undefined
    }
    return { provider: 'aws-sm', region, secretId, ...(jsonKey ? { jsonKey } : {}) }
  }
  return undefined
}

export function isExternalSecretUri(raw: string): boolean {
  return parseExternalSecretUri(raw) !== undefined
}
