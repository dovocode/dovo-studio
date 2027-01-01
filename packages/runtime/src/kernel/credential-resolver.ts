import {
  formatRedactedSecretHint,
  parseExternalSecretUri,
  type AgentSecretReference,
  type ExternalSecretReference,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import type { SecretReferences } from '../agents/configuration/secret-references.js'
import type { ExternalSecretResolver } from '../storage/external-secret-resolver.js'
import type { OutputSecretScrubber } from '../agents/execution/secret-scrubber.js'

export type CredentialScope = 'probe' | 'launch' | 'mcp' | 'skills' | 'questions'

export type UnifiedSecretSource =
  | { kind: 'agent_ref'; ref: AgentSecretReference }
  | { kind: 'external_ref'; ref: ExternalSecretReference }
  | { kind: 'external_uri'; uri: string }

export interface ScopedCredentialResult {
  scope: CredentialScope
  resolved: boolean
  hint: string
  /** Populated ONLY for non-probe scopes. Never present when `scope === 'probe'`. */
  value?: string
  generation: number
}

export interface StdioEnvAuditReport {
  mode: 'warn' | 'enforce'
  flaggedKeys: string[]
  sanitizedEnv: Record<string, string | undefined>
}

const SAFE_STDIO_ENV_ALLOWLIST = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_RUNTIME_DIR',
  'NO_COLOR',
  'FORCE_COLOR',
  'TZ',
  'NODE_ENV',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
])

const SENSITIVE_ENV_KEY_RE =
  /(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY|AUTH|COOKIE|CREDENTIAL|BEARER|SESSION_KEY|NPM_TOKEN|GH_TOKEN|GITHUB_TOKEN|OPENAI_API_KEY|ANTHROPIC_API_KEY|AWS_SECRET)/i

/**
 * Unified scoped credential resolver bridging `SecretReferences` and `ExternalSecretResolver`.
 *
 * Guarantees:
 * - `probe` scope NEVER returns raw secret material (redacted hint only).
 * - Resolved secrets are automatically registered with `OutputSecretScrubber` so rotated
 *   or newly resolved values never leak into warm cache keys, logs, or saved replies.
 * - `rotate()` invalidates all caches, bumps `generation`, and returns the new generation.
 * - `auditStdioEnv()` implements warn-before-enforce stdio env allow-listing.
 */
export class ScopedCredentialResolver {
  private _generation = 1

  constructor(
    private readonly secretRefs: SecretReferences,
    private readonly externalSecrets: ExternalSecretResolver,
    private readonly scrubber?: OutputSecretScrubber,
  ) {}

  get generation(): number {
    return this._generation + this.secretRefs.generation
  }

  /** Rotate / invalidate cached credentials across both underlying resolvers. */
  rotate(): number {
    this.secretRefs.refresh()
    this.externalSecrets.clearCache()
    this._generation += 1
    return this.generation
  }

  async resolve(
    source: UnifiedSecretSource,
    scope: CredentialScope,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<ScopedCredentialResult> {
    let rawValue: string
    if (source.kind === 'agent_ref') {
      rawValue = await this.secretRefs.value(source.ref, signal)
    } else if (source.kind === 'external_ref') {
      rawValue = await this.externalSecrets.resolve(source.ref)
    } else {
      const parsed = parseExternalSecretUri(source.uri)
      if (!parsed) {
        throw new HttpError(400, `Unsupported external secret URI "${source.uri}".`)
      }
      rawValue = await this.externalSecrets.resolve(parsed)
    }

    if (rawValue) {
      this.scrubber?.registerSecret(rawValue)
    }

    const hint = formatRedactedSecretHint(rawValue)
    if (scope === 'probe') {
      return {
        scope,
        resolved: rawValue.length > 0,
        hint,
        generation: this.generation,
      }
    }
    return {
      scope,
      resolved: rawValue.length > 0,
      hint,
      value: rawValue,
      generation: this.generation,
    }
  }

  /**
   * Audit a child stdio process environment against the safe allow-list.
   * - `mode: 'warn'` reports leaked sensitive keys while keeping existing env (safe rollout).
   * - `mode: 'enforce'` strips non-allowlisted sensitive keys unless explicitly permitted.
   */
  auditStdioEnv(
    env: Record<string, string | undefined>,
    opts?: {
      mode?: 'warn' | 'enforce'
      explicitAllowKeys?: readonly string[]
    },
  ): StdioEnvAuditReport {
    const mode = opts?.mode ?? 'warn'
    const explicit = new Set(opts?.explicitAllowKeys ?? [])
    const flaggedKeys: string[] = []
    const sanitizedEnv: Record<string, string | undefined> = {}

    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) continue
      const isAllowed = SAFE_STDIO_ENV_ALLOWLIST.has(key) || explicit.has(key)
      const isSensitive = !isAllowed && SENSITIVE_ENV_KEY_RE.test(key)
      if (isSensitive) {
        flaggedKeys.push(key)
        if (mode === 'enforce') continue
      }
      sanitizedEnv[key] = value
    }

    return { mode, flaggedKeys, sanitizedEnv }
  }
}
