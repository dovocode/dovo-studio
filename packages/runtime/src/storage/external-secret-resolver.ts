import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  decode,
  externalSecretReferenceSchema,
  formatExternalSecretUri,
  formatRedactedSecretHint,
  parseExternalSecretUri,
  type ExternalSecretReference,
  type ExternalSecretTestResult,
} from '@dovo/protocol'

const execFileAsync = promisify(execFile)
const DEFAULT_TTL_MS = 60_000

export type SecretCommandRunner = (
  file: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<string>

const defaultRunner: SecretCommandRunner = async (file, args, timeoutMs) => {
  const { stdout } = await execFileAsync(file, [...args], {
    timeout: timeoutMs,
    maxBuffer: 256 * 1024,
  })
  return stdout
}

/** Host-only External Secret Provider resolver (OS Keychain, 1Password CLI, AWS Secrets Manager).
 * Zero shell interpolation (`execFile` args arrays only). Resolved secrets live ONLY in memory
 * with a bounded 60s TTL cache and are NEVER written to `.env`, SQLite, snapshots, or logs. */
export class ExternalSecretResolver {
  private readonly cache = new Map<string, { value: string; expiresAt: number }>()

  constructor(private readonly runner: SecretCommandRunner = defaultRunner) {}

  clearCache(): void {
    this.cache.clear()
  }

  async resolve(rawRef: ExternalSecretReference, nowMs = Date.now()): Promise<string> {
    const ref = decode(externalSecretReferenceSchema, rawRef)
    const cacheKey = formatExternalSecretUri(ref)
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > nowMs) {
      return cached.value
    }

    let secret = ''
    if (ref.provider === 'keychain') {
      if (process.platform === 'darwin') {
        secret = (
          await this.runner(
            'security',
            ['find-generic-password', '-s', ref.service, '-a', ref.account, '-w'],
            5000,
          )
        ).replace(/\r?\n$/, '')
      } else {
        secret = (
          await this.runner(
            'secret-tool',
            ['lookup', 'service', ref.service, 'account', ref.account],
            5000,
          )
        ).replace(/\r?\n$/, '')
      }
    } else if (ref.provider === '1password') {
      secret = (await this.runner('op', ['read', ref.reference, '--no-newline'], 5000)).replace(
        /\r?\n$/,
        '',
      )
    } else {
      const args = [
        'secretsmanager',
        'get-secret-value',
        '--region',
        ref.region,
        '--secret-id',
        ref.secretId,
        '--query',
        'SecretString',
        '--output',
        'text',
      ]
      if (ref.profile) args.push('--profile', ref.profile)
      const raw = (await this.runner('aws', args, 8000)).replace(/\r?\n$/, '')
      if (ref.jsonKey) {
        const parsed = JSON.parse(raw) as Record<string, unknown>
        const selected = parsed[ref.jsonKey]
        if (typeof selected !== 'string') {
          throw new Error(`Key "${ref.jsonKey}" not found in AWS secret "${ref.secretId}".`)
        }
        secret = selected
      } else {
        secret = raw
      }
    }

    if (!secret) throw new Error(`Resolved empty secret for ${cacheKey}.`)
    this.cache.set(cacheKey, { value: secret, expiresAt: nowMs + DEFAULT_TTL_MS })
    return secret
  }

  /** Resolve any external secret URIs inside a host-only env/header map strictly in memory. */
  async resolveRecordValues(
    record: Record<string, string> | undefined,
    nowMs = Date.now(),
  ): Promise<Record<string, string> | undefined> {
    if (!record) return undefined
    let changed = false
    const entries: [string, string][] = []
    for (const [key, value] of Object.entries(record)) {
      const ref = parseExternalSecretUri(value)
      if (!ref) {
        entries.push([key, value])
        continue
      }
      const resolved = await this.resolve(ref, nowMs)
      entries.push([key, resolved])
      changed = true
    }
    return changed ? Object.fromEntries(entries) : record
  }

  /** Safe human-facing verification returning ONLY length & trailing redacted hint — never the value. */
  async testReference(rawRef: ExternalSecretReference): Promise<ExternalSecretTestResult> {
    const ref = decode(externalSecretReferenceSchema, rawRef)
    const nowIso = new Date().toISOString()
    try {
      const secret = await this.resolve(ref)
      return {
        ok: true,
        provider: ref.provider,
        resolvedAt: nowIso,
        length: secret.length,
        hint: formatRedactedSecretHint(secret),
      }
    } catch (cause) {
      return {
        ok: false,
        provider: ref.provider,
        resolvedAt: nowIso,
        error: (cause instanceof Error ? cause.message : String(cause)).slice(0, 500),
      }
    }
  }
}
