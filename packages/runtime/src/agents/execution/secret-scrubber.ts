import { scrubSecretsFromText } from '@dovo/protocol'

const SENSITIVE_ENV_KEY_RE =
  /(?:_API_KEY|_SECRET|_TOKEN|_PASSWORD|_PRIVATE_KEY|ACCESS_KEY|AUTH_TOKEN|SIGNING_KEY)$/i
const envKeySensitiveCache = new Map<string, boolean>()

function isSensitiveEnvKey(key: string): boolean {
  const cached = envKeySensitiveCache.get(key)
  if (cached !== undefined) return cached
  const sensitive = SENSITIVE_ENV_KEY_RE.test(key)
  if (envKeySensitiveCache.size < 2048) envKeySensitiveCache.set(key, sensitive)
  return sensitive
}

/** Collects known runtime secret values (never logged or returned) and scrubs them from agent outputs. */
export class OutputSecretScrubber {
  private readonly extraSecrets = new Set<string>()
  private extraVersion = 0
  private cachedEnv?: NodeJS.ProcessEnv
  private cachedVersion = -1
  private cachedSecrets: readonly string[] = []

  registerSecret(value: string): void {
    const trimmed = value.trim()
    if (trimmed.length >= 8 && !this.extraSecrets.has(trimmed)) {
      this.extraSecrets.add(trimmed)
      this.extraVersion++
    }
  }

  unregisterSecret(value: string): void {
    if (this.extraSecrets.delete(value.trim())) {
      this.extraVersion++
    }
  }

  private activeSecrets(env: NodeJS.ProcessEnv = process.env): readonly string[] {
    const secrets: string[] = []
    for (const secret of this.extraSecrets) secrets.push(secret)
    for (const key in env) {
      if (!Object.hasOwn(env, key)) continue
      const value = env[key]
      if (!value || value.length < 8) continue
      if (isSensitiveEnvKey(key)) secrets.push(value)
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
}
