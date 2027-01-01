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
const MAX_CACHE_ENTRIES = 512

const CLI_INSTALL_HINTS: Readonly<Record<string, string>> = {
  op: 'Install the 1Password CLI (`op`) and sign in before resolving 1Password secret references.',
  aws: 'Install the AWS CLI (`aws`) and configure credentials before resolving AWS Secrets Manager references.',
  'secret-tool':
    'Install `libsecret-tools` (`secret-tool`) on Linux to resolve OS keyring secret references.',
  security: 'macOS Keychain CLI (`security`) is unavailable on this host.',
  'powershell.exe': 'Windows PowerShell (`powershell.exe`) is unavailable on this host.',
  pass: 'Install `pass` (the standard Unix password manager) and initialize your password store before resolving pass:// references.',
  vault:
    'Install the HashiCorp Vault CLI (`vault`) and authenticate (`VAULT_ADDR` / `VAULT_TOKEN`) before resolving vault:// references.',
}

function isMissingCliError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false
  const code = (cause as { code?: unknown }).code
  if (code === 'ENOENT') return true
  const message = cause instanceof Error ? cause.message : String(cause)
  return /\bENOENT\b|not found|is not recognized as an internal or external command/i.test(message)
}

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

/** Host-only External Secret Provider resolver (OS Keychain, 1Password CLI, AWS Secrets Manager,
 * pass, and HashiCorp Vault). Zero shell interpolation (`execFile` args arrays only). Resolved
 * secrets live ONLY in memory with a bounded 60s TTL cache, coalesced in-flight lookups, and are
 * NEVER written to `.env`, SQLite, snapshots, or logs. */
export class ExternalSecretResolver {
  private readonly cache = new Map<string, { value: string; expiresAt: number }>()
  private readonly inFlight = new Map<string, Promise<string>>()

  constructor(
    private readonly runner: SecretCommandRunner = defaultRunner,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  clearCache(): void {
    this.cache.clear()
    this.inFlight.clear()
  }

  /** Remove all expired entries from the in-memory credential cache. */
  pruneExpired(nowMs = Date.now()): number {
    let removed = 0
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= nowMs) {
        this.cache.delete(key)
        removed++
      }
    }
    return removed
  }

  private async runCommand(
    file: string,
    args: readonly string[],
    timeoutMs: number,
  ): Promise<string> {
    try {
      return await this.runner(file, args, timeoutMs)
    } catch (cause) {
      if (isMissingCliError(cause)) {
        const hint =
          CLI_INSTALL_HINTS[file] ?? `Required secret provider CLI "${file}" was not found in PATH.`
        throw new Error(`Secret provider CLI "${file}" is not installed or not in PATH. ${hint}`)
      }
      throw cause
    }
  }

  private storeInCache(cacheKey: string, value: string, nowMs: number): void {
    this.cache.delete(cacheKey)
    this.cache.set(cacheKey, { value, expiresAt: nowMs + DEFAULT_TTL_MS })
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey === undefined) break
      this.cache.delete(oldestKey)
    }
  }

  async resolve(rawRef: ExternalSecretReference, nowMs = Date.now()): Promise<string> {
    const ref = decode(externalSecretReferenceSchema, rawRef)
    const cacheKey = formatExternalSecretUri(ref)
    this.pruneExpired(nowMs)
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > nowMs) {
      return cached.value
    }

    const existing = this.inFlight.get(cacheKey)
    if (existing) return existing

    const lookup = this.fetchSecret(ref, cacheKey, nowMs).finally(() => {
      if (this.inFlight.get(cacheKey) === lookup) {
        this.inFlight.delete(cacheKey)
      }
    })
    this.inFlight.set(cacheKey, lookup)
    return lookup
  }

  private async fetchSecret(
    ref: ExternalSecretReference,
    cacheKey: string,
    nowMs: number,
  ): Promise<string> {
    let secret = ''
    if (ref.provider === 'keychain') {
      if (this.platform === 'win32') {
        const target = Buffer.from(ref.service + '/' + ref.account, 'utf8').toString('base64')
        const script = windowsCredential.replace('TARGET_BASE64', target)
        try {
          secret = await this.runCommand(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-EncodedCommand',
              Buffer.from(script, 'utf16le').toString('base64'),
            ],
            5000,
          )
        } catch (cause) {
          if (cause instanceof Error && cause.message.includes('is not installed or not in PATH')) {
            throw cause
          }
          throw new Error(
            'Windows Credential Manager could not find or read the requested generic credential.',
          )
        }
      } else if (this.platform === 'darwin') {
        secret = (
          await this.runCommand(
            'security',
            ['find-generic-password', '-s', ref.service, '-a', ref.account, '-w', '--'],
            5000,
          )
        ).replace(/\r?\n$/, '')
      } else {
        secret = (
          await this.runCommand(
            'secret-tool',
            ['lookup', '--', 'service', ref.service, 'account', ref.account],
            5000,
          )
        ).replace(/\r?\n$/, '')
      }
    } else if (ref.provider === '1password') {
      secret = (
        await this.runCommand('op', ['read', '--no-newline', '--', ref.reference], 5000)
      ).replace(/\r?\n$/, '')
    } else if (ref.provider === 'pass') {
      const output = await this.runCommand('pass', ['show', '--', ref.entry], 5000)
      const firstLine = output.split(/\r?\n/)[0] ?? ''
      secret = firstLine
    } else if (ref.provider === 'vault') {
      const args = ['kv', 'get', `-field=${ref.field}`]
      if (ref.namespace) args.push(`-namespace=${ref.namespace}`)
      args.push('--', ref.path)
      secret = (await this.runCommand('vault', args, 8000)).replace(/\r?\n$/, '')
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
      const raw = (await this.runCommand('aws', args, 8000)).replace(/\r?\n$/, '')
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
    this.storeInCache(cacheKey, secret, nowMs)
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

  /** Safe human-facing verification returning ONLY length & trailing redacted hint, never the value. */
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

// Credential Manager generic target names use service/account. Only the lookup key enters argv.
const windowsCredential = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DovoCredential {
 [StructLayout(LayoutKind.Sequential)]
 struct Credential {
 public uint flags, type;
 public IntPtr target, comment;
 public System.Runtime.InteropServices.ComTypes.FILETIME modified;
 public uint size;
 public IntPtr blob;
 }
 [DllImport("advapi32.dll", CharSet=CharSet.Unicode,SetLastError=true)]
 static extern bool CredRead(string target, uint type, uint flags, out IntPtr result);
 [DllImport("advapi32.dll")] static extern void CredFree(IntPtr result);
 public static string Read(string target) {
 IntPtr ptr;
 if(!CredRead(target,1,0,out ptr)) throw new InvalidOperationException();
 try {
 Credential value=(Credential)Marshal.PtrToStructure(ptr,typeof(Credential));
 return Marshal.PtrToStringUni(value.blob,(int)value.size/2);
 } finally { CredFree(ptr); }
 }
}
'@
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::Write([DovoCredential]::Read([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('TARGET_BASE64'))))
`
