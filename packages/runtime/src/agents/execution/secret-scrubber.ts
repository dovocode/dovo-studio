import { createHmac, randomBytes } from 'node:crypto'
import { scrubSecretsFromText } from '@dovo/protocol'

const PUBLIC_ENV_KEY_RE = /^(?:NEXT_PUBLIC|VITE|PUBLIC|EXPO_PUBLIC|REACT_APP|NUXT_PUBLIC)_/i
const SENSITIVE_ENV_KEY_RE =
  /(?:_API_KEY|_SECRET|_TOKEN|_PASSWORD|_PASSWD|_PRIVATE_KEY|ACCESS_KEY|AUTH_TOKEN|SIGNING_KEY|_PAT|_KEY|_DSN|_COOKIE|_CREDENTIAL|_CREDENTIALS|_PASSPHRASE|SESSION_ID|DATABASE_URL|POSTGRES_URL|POSTGRESQL_URL|MYSQL_URL|REDIS_URL|MONGO_URI|MONGODB_URI|AMQP_URL|CONNECTION_STRING|WEBHOOK_URL|AUTHORIZATION)$/i
const URI_WITH_CREDENTIALS_RE = /^[a-z][a-z0-9+.-]*:\/\/[^:@/\s]+:[^@/\s]+@/i
const envKeySensitiveCache = new Map<string, boolean>()
const PROCESS_WARM_KEY_SALT = randomBytes(32)

/**
 * Known prefixes of built-in secret patterns (API keys, tokens, PEM blocks, credentials in URLs)
 * that justify holding back a small streaming tail until a chunk boundary resolves.
 */
const BUILTIN_SECRET_PREFIXES = [
  'sk-',
  'pk_',
  'rk_',
  'ghp_',
  'gho_',
  'ghu_',
  'ghs_',
  'ghr_',
  'github_pat_',
  'glpat-',
  'xoxb-',
  'xoxp-',
  'xoxa-',
  'xoxr-',
  'AIza',
  'AKIA',
  'ASIA',
  'Bearer ',
  'Basic ',
  '-----BEGIN',
  '://',
  'eyJ',
  'dovo_',
] as const

export function isSensitiveEnvKey(key: string): boolean {
  const cached = envKeySensitiveCache.get(key)
  if (cached !== undefined) return cached
  const sensitive = !PUBLIC_ENV_KEY_RE.test(key) && SENSITIVE_ENV_KEY_RE.test(key)
  if (envKeySensitiveCache.size < 2048) envKeySensitiveCache.set(key, sensitive)
  return sensitive
}

function hmacDigest(value: string): string {
  return `hmac:${createHmac('sha256', PROCESS_WARM_KEY_SALT).update(value).digest('hex').slice(0, 24)}`
}

/**
 * Serialize configuration for warm-process reuse keys without retaining raw resolved secret
 * values in memory. Rotating a secret still produces a different digest and invalidates reuse.
 */
export function serializeWarmConfigKey(
  value: unknown,
  ignoreKeys: ReadonlySet<string> = new Set(),
): string {
  const transform = (node: unknown, parentKey?: string): unknown => {
    if (typeof node === 'string') {
      if (
        (parentKey &&
          (isSensitiveEnvKey(parentKey) ||
            parentKey.toLowerCase() === 'authorization' ||
            parentKey.toLowerCase().includes('token') ||
            parentKey.toLowerCase().includes('secret') ||
            parentKey.toLowerCase().includes('password'))) ||
        URI_WITH_CREDENTIALS_RE.test(node)
      ) {
        return hmacDigest(node)
      }
      return node
    }
    if (Array.isArray(node)) return node.map((item) => transform(item))
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(node as Record<string, unknown>)) {
      if (ignoreKeys.has(key)) continue
      if (
        (key === 'env' || key === 'envValues' || key === 'headerValues' || key === 'headers') &&
        entry &&
        typeof entry === 'object' &&
        !Array.isArray(entry)
      ) {
        const hashedRecord: Record<string, unknown> = {}
        for (const [envKey, envVal] of Object.entries(entry as Record<string, unknown>)) {
          if (ignoreKeys.has(envKey)) continue
          hashedRecord[envKey] =
            typeof envVal === 'string' &&
            (key === 'headerValues' ||
              key === 'headers' ||
              isSensitiveEnvKey(envKey) ||
              URI_WITH_CREDENTIALS_RE.test(envVal))
              ? hmacDigest(envVal)
              : envVal
        }
        out[key] = hashedRecord
        continue
      }
      out[key] = transform(entry, key)
    }
    return out
  }
  return JSON.stringify(transform(value))
}

/** Collects known runtime secret values (never logged or returned) and scrubs them from agent outputs. */
export class OutputSecretScrubber {
  private readonly extraSecrets = new Map<string, number>()
  private extraVersion = 0
  private cachedEnv?: NodeJS.ProcessEnv
  private cachedVersion = -1
  private cachedSecrets: readonly string[] = []

  registerSecret(value: string): void {
    const trimmed = value.trim()
    if (trimmed.length < 8) return
    const count = this.extraSecrets.get(trimmed) ?? 0
    this.extraSecrets.set(trimmed, count + 1)
    if (count === 0) this.extraVersion++
  }

  unregisterSecret(value: string): void {
    const trimmed = value.trim()
    const count = this.extraSecrets.get(trimmed)
    if (count === undefined) return
    if (count <= 1) {
      this.extraSecrets.delete(trimmed)
      this.extraVersion++
    } else {
      this.extraSecrets.set(trimmed, count - 1)
    }
  }

  activeSecrets(env: NodeJS.ProcessEnv = process.env): readonly string[] {
    const secrets: string[] = []
    for (const secret of this.extraSecrets.keys()) secrets.push(secret)
    for (const key in env) {
      if (!Object.hasOwn(env, key)) continue
      const value = env[key]
      if (!value || value.length < 8) continue
      if (isSensitiveEnvKey(key) || URI_WITH_CREDENTIALS_RE.test(value)) secrets.push(value)
    }
    if (
      this.cachedEnv === env &&
      this.cachedVersion === this.extraVersion &&
      this.cachedSecrets.length === secrets.length
    ) {
      let same = true
      for (let i = 0; i < secrets.length; i++) {
        if (this.cachedSecrets[i] !== secrets[i]) {
          same = false
          break
        }
      }
      if (same) return this.cachedSecrets
    }
    this.cachedEnv = env
    this.cachedVersion = this.extraVersion
    this.cachedSecrets = secrets
    return secrets
  }

  scrub(text: string, enabled: boolean, env?: NodeJS.ProcessEnv): string {
    if (!enabled || !text) return text
    return scrubSecretsFromText(text, this.activeSecrets(env))
  }

  /** Recursively scrub string values inside structured activity/tool payloads. */
  scrubValue<T>(value: T, enabled: boolean, env?: NodeJS.ProcessEnv, maxDepth = 6): T {
    if (!enabled || value === null || value === undefined || maxDepth <= 0) return value
    if (typeof value === 'string') return this.scrub(value, true, env) as unknown as T
    if (Array.isArray(value)) {
      let changed = false
      const next = value.map((item) => {
        const scrubbed = this.scrubValue(item, true, env, maxDepth - 1)
        if (scrubbed !== item) changed = true
        return scrubbed
      })
      return (changed ? next : value) as unknown as T
    }
    if (typeof value === 'object') {
      const record = value as Record<string, unknown>
      let changed = false
      const next: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(record)) {
        const scrubbed = this.scrubValue(v, true, env, maxDepth - 1)
        if (scrubbed !== v) changed = true
        next[k] = scrubbed
      }
      return (changed ? next : value) as T
    }
    return value
  }

  createStream(enabled: () => boolean, env?: NodeJS.ProcessEnv): StreamingSecretScrubber {
    return new StreamingSecretScrubber(this, enabled, env)
  }
}

/**
 * Streaming secret scrubber with a bounded tail holdback so secrets split across token chunks
 * are scrubbed before reaching transcript storage or offset tracking. Holds back bytes only when
 * the tail matches a prefix of an active secret or known credential format to keep normal chunks
 * zero-latency.
 */
export class StreamingSecretScrubber {
  private pending = ''
  private static readonly MAX_HOLDBACK = 256

  constructor(
    private readonly scrubber: OutputSecretScrubber,
    private readonly enabled: () => boolean,
    private readonly env?: NodeJS.ProcessEnv,
  ) {}

  private holdbackLength(text: string): number {
    if (!text) return 0
    const secrets = this.scrubber.activeSecrets(this.env)
    let hold = 0
    const maxWindow = Math.min(text.length, StreamingSecretScrubber.MAX_HOLDBACK)
    const tail = text.slice(text.length - maxWindow)
    const hasWordBoundaryBefore = (indexInTail: number) => {
      if (indexInTail <= 0) {
        const globalIndex = text.length - maxWindow + indexInTail
        if (globalIndex <= 0) return true
        return !/[A-Za-z0-9]/.test(text[globalIndex - 1]!)
      }
      return !/[A-Za-z0-9]/.test(tail[indexInTail - 1]!)
    }

    for (const secret of secrets) {
      if (!secret) continue
      const limit = Math.min(secret.length - 1, tail.length)
      for (let len = limit; len >= 2 && len > hold; len--) {
        if (tail.endsWith(secret.slice(0, len))) {
          if (len > 3 || hasWordBoundaryBefore(tail.length - len)) {
            hold = len
            break
          }
        }
      }
    }

    // Also hold back an incomplete credential token tail after a known secret prefix
    // (only when starting on a non-alphanumeric boundary so normal English text never stalls).
    for (const prefix of BUILTIN_SECRET_PREFIXES) {
      const lastIdx = tail.lastIndexOf(prefix)
      if (
        lastIdx >= 0 &&
        (prefix === '://' || prefix === '-----BEGIN' || hasWordBoundaryBefore(lastIdx))
      ) {
        const afterPrefix = tail.slice(lastIdx)
        if (!/\s/.test(afterPrefix) || prefix === 'Bearer ' || prefix === 'Basic ') {
          if (afterPrefix.length < StreamingSecretScrubber.MAX_HOLDBACK) {
            const candidate =
              prefix === 'Bearer ' || prefix === 'Basic '
                ? afterPrefix.indexOf(' ', prefix.length) < 0 && !/[\r\n]/.test(afterPrefix)
                : !/\s/.test(afterPrefix)
            if (candidate && afterPrefix.length > hold) hold = afterPrefix.length
          }
        }
      }
      // Also check partial prefix at the very end (at least 2 chars on a word boundary, e.g. "sk" before "-abc...")
      const partialLimit = Math.min(prefix.length - 1, tail.length)
      for (let len = partialLimit; len >= 2 && len > hold; len--) {
        if (tail.endsWith(prefix.slice(0, len)) && hasWordBoundaryBefore(tail.length - len)) {
          hold = len
          break
        }
      }
    }
    return hold
  }

  push(chunk: string): string {
    if (!chunk) return ''
    if (!this.enabled()) {
      const combined = this.pending + chunk
      this.pending = ''
      return combined
    }
    const combined = this.pending + chunk
    const scrubbed = this.scrubber.scrub(combined, true, this.env)
    const hold = this.holdbackLength(scrubbed)
    if (hold <= 0) {
      this.pending = ''
      return scrubbed
    }
    this.pending = scrubbed.slice(scrubbed.length - hold)
    return scrubbed.slice(0, scrubbed.length - hold)
  }

  flush(): string {
    if (!this.pending) return ''
    const out = this.enabled() ? this.scrubber.scrub(this.pending, true, this.env) : this.pending
    this.pending = ''
    return out
  }
}
