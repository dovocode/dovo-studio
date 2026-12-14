import { describe, expect, it, vi } from 'vite-plus/test'
import {
  buildMacOsForcedPreferenceScript,
  createOsNativePolicyStore,
  defaultMacOsPreferenceDomains,
  MACOS_NIGHTLY_POLICY_PREFERENCE_DOMAIN,
  MACOS_POLICY_PREFERENCE_DOMAIN,
  NATIVE_POLICY_PATH_VALUE_NAME,
  parseMacOsForcedPreferenceOutput,
  parseWindowsRegistryQueryOutput,
  resolveWindowsRegExePath,
  WINDOWS_POLICY_REGISTRY_KEY,
  type NativeCommandRunner,
} from './browser-policy-native'

describe('Windows native policy store adapter', () => {
  it('resolves reg.exe from SystemRoot/WINDIR with safe fallback', () => {
    expect(resolveWindowsRegExePath({ SystemRoot: 'D:\\Windows' })).toBe(
      'D:\\Windows\\System32\\reg.exe',
    )
    expect(resolveWindowsRegExePath({ WINDIR: 'E:\\WinNT' })).toBe('E:\\WinNT\\System32\\reg.exe')
    expect(resolveWindowsRegExePath({ SystemRoot: '..\\evil' })).toBe(
      'C:\\Windows\\System32\\reg.exe',
    )
    expect(resolveWindowsRegExePath({ SystemRoot: 'C:\\Windows\n' })).toBe(
      'C:\\Windows\\System32\\reg.exe',
    )
    expect(resolveWindowsRegExePath({})).toBe('C:\\Windows\\System32\\reg.exe')
  })

  it('queries HKLM Policies key via reg.exe and parses valid, absent, and error outputs', () => {
    const runCommand = vi.fn<NativeCommandRunner>(() => ({
      status: 0,
      stdout: [
        '',
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Dovo Studio',
        '    BrowserPolicyPath    REG_SZ    C:\\Program Files\\Corp Policy\\browser-policy.json',
        '',
      ].join('\r\n'),
      stderr: '',
    }))
    const store = createOsNativePolicyStore({ hostPlatform: 'win32', runCommand })

    expect(
      store.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: { SystemRoot: 'C:\\Windows' },
      }),
    ).toEqual({
      kind: 'value',
      value: 'C:\\Program Files\\Corp Policy\\browser-policy.json',
    })
    expect(runCommand).toHaveBeenCalledWith(
      'C:\\Windows\\System32\\reg.exe',
      ['query', 'HKLM\\SOFTWARE\\Policies\\Dovo Studio', '/v', 'BrowserPolicyPath'],
      expect.objectContaining({ timeoutMs: 5_000 }),
    )

    // Missing key/value in English or localized Windows returns none
    runCommand.mockReturnValueOnce({
      status: 1,
      stdout: '',
      stderr: 'ERROR: The system was unable to find the specified registry key or value.\r\n',
    })
    expect(
      store.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toEqual({ kind: 'none' })

    runCommand
      .mockReturnValueOnce({
        status: 1,
        stdout: '',
        stderr:
          'FEHLER: Der angegebene Registrierungsschlüssel bzw. Wert wurde nicht gefunden.\r\n',
      })
      .mockReturnValueOnce({ status: 0, stdout: 'absent\r\n', stderr: '' })
    expect(
      store.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toEqual({ kind: 'none' })

    expect(runCommand).toHaveBeenLastCalledWith(
      expect.stringMatching(/WindowsPowerShell\\v1\.0\\powershell\.exe$/i),
      ['-NoProfile', '-NonInteractive', '-Command', expect.stringContaining('OpenSubKey')],
      expect.objectContaining({ timeoutMs: 5000 }),
    )
    for (const confirmation of [
      { status: 1, stdout: '', stderr: 'Zugriff verweigert.' },
      { status: 0, stdout: '', stderr: '' },
      { status: 0, stdout: 'present', stderr: '' },
    ]) {
      runCommand
        .mockReturnValueOnce({ status: 1, stdout: '', stderr: 'FEHLER: Zugriff verweigert.' })
        .mockReturnValueOnce(confirmation)
      expect(
        store.readWindowsRegistryPolicyPath?.({
          key: WINDOWS_POLICY_REGISTRY_KEY,
          valueName: NATIVE_POLICY_PATH_VALUE_NAME,
          env: {},
        }),
      ).toMatchObject({ kind: 'error' })
    }

    // Access denied, unexpected exit codes, signals, and spawn errors fail closed
    runCommand.mockReturnValueOnce({
      status: 1,
      stdout: '',
      stderr: 'ERROR: Access is denied.\r\n',
    })
    expect(
      store.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toMatchObject({ kind: 'error', error: expect.stringContaining('Access denied') })

    runCommand.mockReturnValueOnce({
      status: null,
      stdout: '',
      stderr: '',
      error: Object.assign(new Error('spawn ETIMEDOUT'), { code: 'ETIMEDOUT' }),
    })
    expect(
      store.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toMatchObject({ kind: 'error', error: expect.stringContaining('ETIMEDOUT') })

    runCommand.mockReturnValueOnce({
      status: 2,
      stdout: '',
      stderr: 'unexpected error',
    })
    expect(
      store.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toMatchObject({ kind: 'error' })
  })

  it('rejects non-REG_SZ registry values, malformed output, and skips reg.exe on non-Windows hosts', () => {
    expect(
      parseWindowsRegistryQueryOutput(
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Dovo Studio\r\n    BrowserPolicyPath    REG_DWORD    0x1\r\n',
      ),
    ).toMatchObject({ kind: 'error', error: expect.stringContaining('REG_SZ') })

    expect(
      parseWindowsRegistryQueryOutput(
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Dovo Studio\r\n    BrowserPolicyPath    REG_EXPAND_SZ    %ProgramData%\\Dovo Studio\\policy.json\r\n',
      ),
    ).toMatchObject({ kind: 'error', error: expect.stringContaining('REG_EXPAND_SZ') })

    expect(
      parseWindowsRegistryQueryOutput(
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Dovo Studio\r\n    BrowserPolicyPath    REG_SZ    \r\n',
      ),
    ).toEqual({ kind: 'value', value: '' })

    expect(
      parseWindowsRegistryQueryOutput(
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Dovo Studio\r\n    BrowserPolicyPath    REG_SZ    C:\\a.json\r\nextra-line\r\n',
      ),
    ).toMatchObject({ kind: 'error', error: expect.stringContaining('multiline') })

    expect(parseWindowsRegistryQueryOutput('')).toMatchObject({ kind: 'error' })

    const runCommand = vi.fn<NativeCommandRunner>()
    const linuxHostStore = createOsNativePolicyStore({ hostPlatform: 'linux', runCommand })
    expect(
      linuxHostStore.readWindowsRegistryPolicyPath?.({
        key: WINDOWS_POLICY_REGISTRY_KEY,
        valueName: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toEqual({ kind: 'none' })
    expect(runCommand).not.toHaveBeenCalled()
  })
})

describe('macOS native policy store adapter', () => {
  it('selects Dovo Studio macOS preference domains for stable and nightly builds', () => {
    expect(
      defaultMacOsPreferenceDomains('/Applications/Dovo Studio.app/Contents/MacOS/Dovo'),
    ).toEqual([MACOS_POLICY_PREFERENCE_DOMAIN])
    expect(
      defaultMacOsPreferenceDomains(
        '/Applications/Dovo Studio (Nightly).app/Contents/MacOS/Dovo Studio (Nightly)',
      ),
    ).toEqual([MACOS_NIGHTLY_POLICY_PREFERENCE_DOMAIN, MACOS_POLICY_PREFERENCE_DOMAIN])
  })

  it('queries forced managed preferences via osascript and rejects non-string or failed reads', () => {
    const runCommand = vi.fn<NativeCommandRunner>(() => ({
      status: 0,
      stdout: `${JSON.stringify({
        forced: true,
        domain: 'com.dovo.studio',
        valueType: 'string',
        value: '/Library/Managed/dovo-browser-policy.json',
      })}\n`,
      stderr: '',
    }))
    const store = createOsNativePolicyStore({ hostPlatform: 'darwin', runCommand })

    expect(
      store.readMacOsManagedPolicyPath?.({
        domains: ['com.dovo.studio'],
        key: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toEqual({
      kind: 'value',
      value: '/Library/Managed/dovo-browser-policy.json',
    })
    expect(runCommand).toHaveBeenCalledWith(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', expect.stringContaining('objectIsForcedForKeyInDomain')],
      expect.objectContaining({ timeoutMs: 5_000 }),
    )

    // Unforced (absent or user-set personal preference) returns none
    runCommand.mockReturnValueOnce({
      status: 0,
      stdout: '{"forced":false}\n',
      stderr: '',
    })
    expect(
      store.readMacOsManagedPolicyPath?.({
        domains: ['com.dovo.studio'],
        key: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toEqual({ kind: 'none' })

    // Forced non-string preference fails closed
    runCommand.mockReturnValueOnce({
      status: 0,
      stdout: '{"forced":true,"domain":"com.dovo.studio","valueType":"boolean"}\n',
      stderr: '',
    })
    expect(
      store.readMacOsManagedPolicyPath?.({
        domains: ['com.dovo.studio'],
        key: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toMatchObject({ kind: 'error', error: expect.stringContaining('must be a string path') })

    // Command errors and malformed JSON fail closed
    runCommand.mockReturnValueOnce({
      status: 1,
      stdout: '',
      stderr: 'execution error: preference daemon unavailable\n',
    })
    expect(
      store.readMacOsManagedPolicyPath?.({
        domains: ['com.dovo.studio'],
        key: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toMatchObject({
      kind: 'error',
      error: expect.stringContaining('preference daemon unavailable'),
    })

    expect(parseMacOsForcedPreferenceOutput('not-json')).toMatchObject({ kind: 'error' })
    expect(parseMacOsForcedPreferenceOutput('')).toMatchObject({ kind: 'error' })
    expect(parseMacOsForcedPreferenceOutput('{"forced":true,"valueType":"null"}')).toMatchObject({
      kind: 'error',
    })
    expect(buildMacOsForcedPreferenceScript(['bad domain!'])).toBeUndefined()
    expect(buildMacOsForcedPreferenceScript([])).toBeUndefined()

    // Non-macOS host skips osascript cleanly
    const nonMacRunner = vi.fn<NativeCommandRunner>()
    const linuxHostStore = createOsNativePolicyStore({
      hostPlatform: 'linux',
      runCommand: nonMacRunner,
    })
    expect(
      linuxHostStore.readMacOsManagedPolicyPath?.({
        domains: ['com.dovo.studio'],
        key: NATIVE_POLICY_PATH_VALUE_NAME,
        env: {},
      }),
    ).toEqual({ kind: 'none' })
    expect(nonMacRunner).not.toHaveBeenCalled()
  })
})
