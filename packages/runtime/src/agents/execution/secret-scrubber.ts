import { scrubSecretsFromText } from '@dovo/protocol'

const SENSITIVE_ENV_KEY_RE =
  /(?:_API_KEY|_SECRET|_TOKEN|_PASSWORD|_PRIVATE_KEY|ACCESS_KEY|AUTH_TOKEN|SIGNING_KEY)$/i

/** Collects known runtime secret values (never logged or returned) and scrubs them from agent outputs. */
export class OutputSecretScrubber {
  private readonly extraSecrets = new Set<string>()

  registerSecret(value: string): void {
    const trimmed = value.trim()
    if (trimmed.length >= 8) this.extraSecrets.add(trimmed)
  }

  unregisterSecret(value: string): void {
    this.extraSecrets.delete(value.trim())
  }

  private activeSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
    const secrets: string[] = [...this.extraSecrets]
    for (const [key, value] of Object.entries(env)) {
      if (!value || value.length < 8) continue
      if (SENSITIVE_ENV_KEY_RE.test(key)) secrets.push(value)
    }
    return secrets
  }

  scrub(text: string, enabled: boolean, env?: NodeJS.ProcessEnv): string {
    if (!enabled || !text) return text
    return scrubSecretsFromText(text, this.activeSecrets(env))
  }
}
