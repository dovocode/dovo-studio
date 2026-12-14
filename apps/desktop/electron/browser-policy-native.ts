import { spawnSync } from 'node:child_process'
import { win32 } from 'node:path'

const POLICY_SUBKEY = 'SOFTWARE\\Policies\\Dovo Studio'
export const WINDOWS_POLICY_REGISTRY_KEY = 'HKLM\\' + POLICY_SUBKEY
export const NATIVE_POLICY_PATH_VALUE_NAME = 'BrowserPolicyPath'
export const MACOS_POLICY_PREFERENCE_DOMAIN = 'com.dovo.studio'
export const MACOS_NIGHTLY_POLICY_PREFERENCE_DOMAIN = 'com.dovo.studio.nightly'
export const NATIVE_POLICY_COMMAND_TIMEOUT_MS = 5_000
export const NATIVE_POLICY_COMMAND_MAX_BUFFER = 64 * 1024

const CONTROL_CHARS = /\p{Cc}/u
const PREFERENCE_IDENTIFIER = /^[a-zA-Z0-9_.-]{1,128}$/
const WINDOWS_ACCESS_DENIED = /access is denied/i
const WINDOWS_MISSING = /unable to find the specified registry key or value/i
// reg.exe uses exit 1 for both absence and access errors. In other locales,
// confirm absence with a read-only query that never prints the policy value.
const CONFIRM_ABSENCE = [
  "$ErrorActionPreference = 'Stop'",
  `$key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('${POLICY_SUBKEY}')`,
  `if ($null -eq $key -or $key.GetValueNames() -notcontains '${NATIVE_POLICY_PATH_VALUE_NAME}') { 'absent' }`,
].join('\n')

export type NativePolicyReadResult =
  | { kind: 'none' }
  | { kind: 'value'; value: string }
  | { kind: 'error'; error: string }

export type NativePolicyStoreAdapter = {
  readWindowsRegistryPolicyPath?: (query: {
    key: string
    valueName: string
    env: NodeJS.ProcessEnv
  }) => NativePolicyReadResult
  readMacOsManagedPolicyPath?: (query: {
    domains: readonly string[]
    key: string
    env: NodeJS.ProcessEnv
  }) => NativePolicyReadResult
}

export type NativeCommandResult = {
  status: number | null
  signal?: NodeJS.Signals | null
  stdout: string
  stderr: string
  error?: NodeJS.ErrnoException
}

export type NativeCommandRunner = (
  command: string,
  args: readonly string[],
  options: { timeoutMs: number; maxBuffer: number },
) => NativeCommandResult

function defaultNativeCommandRunner(
  command: string,
  args: readonly string[],
  options: { timeoutMs: number; maxBuffer: number },
): NativeCommandResult {
  const result = spawnSync(command, [...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeoutMs,
    maxBuffer: options.maxBuffer,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return {
    status: result.status,
    signal: result.signal,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
    ...(result.error ? { error: result.error as NodeJS.ErrnoException } : {}),
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function resolveWindowsRegExePath(env: NodeJS.ProcessEnv = process.env): string {
  const rawRoot = env.SystemRoot ?? env.SYSTEMROOT ?? env.WINDIR ?? env.windir
  if (rawRoot && !CONTROL_CHARS.test(rawRoot)) {
    const trimmed = rawRoot.trim()
    if (/^[A-Za-z]:\\/.test(trimmed) && !trimmed.split(/[\\/]+/).includes('..')) {
      return win32.join(win32.normalize(trimmed), 'System32', 'reg.exe')
    }
  }
  return 'C:\\Windows\\System32\\reg.exe'
}

export function defaultMacOsPreferenceDomains(
  execPath: string = process.execPath,
): readonly string[] {
  if (
    execPath.includes('Dovo Studio (Nightly).app') ||
    execPath.includes(MACOS_NIGHTLY_POLICY_PREFERENCE_DOMAIN)
  ) {
    return [MACOS_NIGHTLY_POLICY_PREFERENCE_DOMAIN, MACOS_POLICY_PREFERENCE_DOMAIN]
  }
  return [MACOS_POLICY_PREFERENCE_DOMAIN]
}

export function parseWindowsRegistryQueryOutput(
  stdout: string,
  valueName: string = NATIVE_POLICY_PATH_VALUE_NAME,
): NativePolicyReadResult {
  const lines = stdout.split(/\r?\n/)
  const pattern = new RegExp(
    `^\\s+${escapeRegExp(valueName)}\\s+(REG_[A-Z0-9_]+)(?:\\s{4}(.*)|\\s*)$`,
    'i',
  )

  let matchedIndex = -1
  let matchedType = ''
  let matchedValue = ''

  for (let i = 0; i < lines.length; i += 1) {
    const match = pattern.exec(lines[i] ?? '')
    if (!match) continue
    if (matchedIndex !== -1) {
      return {
        kind: 'error',
        error: `Unexpected duplicate Windows registry value ${valueName}.`,
      }
    }
    matchedIndex = i
    matchedType = (match[1] ?? '').toUpperCase()
    matchedValue = match[2] ?? ''
  }

  if (matchedIndex === -1) {
    return {
      kind: 'error',
      error: `Unexpected output when reading Windows registry policy value ${valueName}.`,
    }
  }

  for (let i = matchedIndex + 1; i < lines.length; i += 1) {
    if ((lines[i] ?? '').trim() !== '') {
      return {
        kind: 'error',
        error: `Windows registry policy value ${valueName} contains unexpected multiline data.`,
      }
    }
  }

  if (matchedType !== 'REG_SZ') {
    return {
      kind: 'error',
      error: `Windows registry policy value ${valueName} must be REG_SZ (received ${matchedType}).`,
    }
  }

  return { kind: 'value', value: matchedValue }
}

export function buildMacOsForcedPreferenceScript(
  domains: readonly string[],
  key: string = NATIVE_POLICY_PATH_VALUE_NAME,
): string | undefined {
  if (!PREFERENCE_IDENTIFIER.test(key) || domains.length === 0) return undefined
  for (const domain of domains) {
    if (!PREFERENCE_IDENTIFIER.test(domain)) return undefined
  }
  return [
    '(() => {',
    "  ObjC.import('Foundation');",
    `  const key = ${JSON.stringify(key)};`,
    `  const domains = ${JSON.stringify(domains)};`,
    '  const std = $.NSUserDefaults.standardUserDefaults;',
    '  for (const domain of domains) {',
    '    if (!std.objectIsForcedForKeyInDomain(key, domain)) continue;',
    '    const suite = $.NSUserDefaults.alloc.initWithSuiteName(domain);',
    '    const source = suite && !suite.isNil() ? suite : std;',
    '    const value = source.objectForKey(key);',
    '    if (!value || value.isNil()) {',
    "      return JSON.stringify({ forced: true, domain, valueType: 'null' });",
    '    }',
    '    const unwrapped = ObjC.unwrap(value);',
    "    if (typeof unwrapped === 'string') {",
    "      return JSON.stringify({ forced: true, domain, valueType: 'string', value: unwrapped });",
    '    }',
    '    return JSON.stringify({ forced: true, domain, valueType: typeof unwrapped });',
    '  }',
    '  return JSON.stringify({ forced: false });',
    '})()',
  ].join('\n')
}

export function parseMacOsForcedPreferenceOutput(
  stdout: string,
  key: string = NATIVE_POLICY_PATH_VALUE_NAME,
): NativePolicyReadResult {
  const trimmed = stdout.trim()
  if (!trimmed) {
    return {
      kind: 'error',
      error: `Empty output when reading forced macOS managed preference ${key}.`,
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return {
      kind: 'error',
      error: `Malformed output when reading forced macOS managed preference ${key}.`,
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      kind: 'error',
      error: `Unexpected payload when reading forced macOS managed preference ${key}.`,
    }
  }

  const record = parsed as Record<string, unknown>
  if (record.forced === false) {
    return { kind: 'none' }
  }
  if (record.forced !== true) {
    return {
      kind: 'error',
      error: `Unexpected forced flag when reading macOS managed preference ${key}.`,
    }
  }

  const domain =
    typeof record.domain === 'string' && record.domain ? record.domain : 'managed domain'
  const valueType = typeof record.valueType === 'string' ? record.valueType : 'unknown'
  if (valueType !== 'string' || typeof record.value !== 'string') {
    return {
      kind: 'error',
      error: `Forced macOS managed preference ${key} in ${domain} must be a string path (received ${valueType}).`,
    }
  }

  return { kind: 'value', value: record.value }
}

/**
 * Create a native OS policy store reader backed by `reg.exe` (Windows) and
 * `/usr/bin/osascript` Foundation `NSUserDefaults` forced-preference checks (macOS).
 * Only executes host OS commands when `hostPlatform` matches the requested platform.
 */
export function createOsNativePolicyStore(
  options: {
    hostPlatform?: NodeJS.Platform
    runCommand?: NativeCommandRunner
  } = {},
): NativePolicyStoreAdapter {
  const hostPlatform = options.hostPlatform ?? process.platform
  const runCommand = options.runCommand ?? defaultNativeCommandRunner

  return {
    readWindowsRegistryPolicyPath({ key, valueName, env }) {
      if (hostPlatform !== 'win32') return { kind: 'none' }
      const result = runCommand(resolveWindowsRegExePath(env), ['query', key, '/v', valueName], {
        timeoutMs: NATIVE_POLICY_COMMAND_TIMEOUT_MS,
        maxBuffer: NATIVE_POLICY_COMMAND_MAX_BUFFER,
      })
      if (result.error) {
        return {
          kind: 'error',
          error: `Failed to query Windows registry policy ${key}\\${valueName}: ${result.error.message}`,
        }
      }
      if (result.signal) {
        return {
          kind: 'error',
          error: `Windows registry policy query ${key}\\${valueName} terminated by signal ${result.signal}.`,
        }
      }
      if (result.status === 1) {
        if (WINDOWS_ACCESS_DENIED.test(result.stderr)) {
          return {
            kind: 'error',
            error: `Access denied reading Windows registry policy ${key}\\${valueName}.`,
          }
        }
        if (WINDOWS_MISSING.test(result.stderr)) return { kind: 'none' }
        if (key === WINDOWS_POLICY_REGISTRY_KEY && valueName === NATIVE_POLICY_PATH_VALUE_NAME) {
          const system32 = win32.dirname(resolveWindowsRegExePath(env))
          const confirmation = runCommand(
            win32.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
            ['-NoProfile', '-NonInteractive', '-Command', CONFIRM_ABSENCE],
            {
              timeoutMs: NATIVE_POLICY_COMMAND_TIMEOUT_MS,
              maxBuffer: NATIVE_POLICY_COMMAND_MAX_BUFFER,
            },
          )
          if (
            !confirmation.error &&
            !confirmation.signal &&
            confirmation.status === 0 &&
            !confirmation.stderr.trim() &&
            confirmation.stdout.trim() === 'absent'
          )
            return { kind: 'none' }
        }
        return {
          kind: 'error',
          error: 'Could not confirm whether the Windows browser policy is configured.',
        }
      }
      if (result.status !== 0) {
        return {
          kind: 'error',
          error: `Windows registry policy query ${key}\\${valueName} failed with exit code ${String(result.status)}.`,
        }
      }
      return parseWindowsRegistryQueryOutput(result.stdout, valueName)
    },

    readMacOsManagedPolicyPath({ domains, key }) {
      if (hostPlatform !== 'darwin') return { kind: 'none' }
      const script = buildMacOsForcedPreferenceScript(domains, key)
      if (!script) {
        return {
          kind: 'error',
          error: `Invalid macOS managed preference query for ${key}.`,
        }
      }
      const result = runCommand('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {
        timeoutMs: NATIVE_POLICY_COMMAND_TIMEOUT_MS,
        maxBuffer: NATIVE_POLICY_COMMAND_MAX_BUFFER,
      })
      if (result.error) {
        return {
          kind: 'error',
          error: `Failed to read forced macOS managed preference ${key}: ${result.error.message}`,
        }
      }
      if (result.signal) {
        return {
          kind: 'error',
          error: `Reading forced macOS managed preference ${key} terminated by signal ${result.signal}.`,
        }
      }
      if (result.status !== 0) {
        const detail = result.stderr.trim()
        return {
          kind: 'error',
          error: detail
            ? `Failed to read forced macOS managed preference ${key}: ${detail}`
            : `Reading forced macOS managed preference ${key} failed with exit code ${String(result.status)}.`,
        }
      }
      return parseMacOsForcedPreferenceOutput(result.stdout, key)
    },
  }
}

export const defaultNativePolicyStore: NativePolicyStoreAdapter = createOsNativePolicyStore()
