import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import type { Dirent, Stats } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  buildSanitizedScannerEnv,
  buildScannerCommand,
  createLocalMalwareScanner,
  defaultDownloadMalwareScanSettings,
  discoverTrustedMalwareScanners,
  parseClamScanOutput,
  parseDefenderOutput,
  readDownloadMalwareScanSettings,
  selectTrustedMalwareScanner,
  writeDownloadMalwareScanSettings,
  type DetectedMalwareScanner,
  type DiscoveryFs,
} from './browser-download-scanner'

let tempRoot = ''

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'dovo-scanner-test-'))
})

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

function fakeStats(options: {
  file?: boolean
  symlink?: boolean
  mode?: number
  uid?: number
}): Stats {
  return {
    isFile: () => options.file ?? false,
    isSymbolicLink: () => options.symlink ?? false,
    mode: options.mode ?? 0o755,
    uid: options.uid ?? 0,
  } as Stats
}

function fakeDirent(name: string, directory = true): Dirent {
  return {
    name,
    isDirectory: () => directory,
  } as Dirent
}

function mockDiscoveryFs(entries: {
  lstat?: Record<string, Stats>
  stat?: Record<string, Stats>
  realpath?: Record<string, string>
  readdir?: Record<string, Dirent[]>
  unreadable?: Set<string>
}): DiscoveryFs {
  const missing = (path: string) => Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
  return {
    lstatSync(path) {
      const value = entries.lstat?.[path] ?? entries.stat?.[path]
      if (!value) throw missing(path)
      return value
    },
    statSync(path) {
      const value = entries.stat?.[path]
      if (!value) throw missing(path)
      return value
    },
    realpathSync(path) {
      return entries.realpath?.[path] ?? path
    },
    accessSync(path) {
      if (entries.unreadable?.has(path))
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
    },
    readdirSync(path) {
      const value = entries.readdir?.[path]
      if (!value) throw missing(path)
      return value
    },
  }
}

describe('settings persistence', () => {
  it('returns disabled defaults when no settings file exists and persists validated updates', async () => {
    const file = join(tempRoot, 'browser-downloads-settings.json')
    expect(readDownloadMalwareScanSettings(file)).toEqual(defaultDownloadMalwareScanSettings)

    const saved = writeDownloadMalwareScanSettings(file, {
      enabled: true,
      scanner: 'clamav',
      timeoutMs: 30_000,
    })
    expect(saved).toEqual({ enabled: true, scanner: 'clamav', timeoutMs: 30_000 })
    expect(readDownloadMalwareScanSettings(file)).toEqual(saved)

    expect(() =>
      writeDownloadMalwareScanSettings(file, {
        enabled: true,
        scanner: 'clamav',
        timeoutMs: 10,
      }),
    ).toThrow(Error)
  })

  it('throws on corrupt settings instead of silently disabling malware checks', async () => {
    const file = join(tempRoot, 'browser-downloads-settings.json')
    await writeFile(file, '{"enabled": "yes"}')
    expect(() => readDownloadMalwareScanSettings(file)).toThrow(
      'Download malware scan settings could not be read.',
    )
  })
})

describe('trusted scanner discovery', () => {
  it('accepts root-owned non-writable clamscan on Linux and ignores PATH', () => {
    const fs = mockDiscoveryFs({
      stat: {
        '/usr/bin/clamscan': fakeStats({ file: true, mode: 0o755, uid: 0 }),
        '/usr/bin': fakeStats({ mode: 0o755, uid: 0 }),
      },
    })
    expect(
      discoverTrustedMalwareScanners({
        platform: 'linux',
        env: { PATH: '/tmp/evil:/home/user/bin' },
        fs,
      }),
    ).toEqual([{ id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' }])
  })

  it('rejects world-writable, group-writable, non-root, and symlink-escaping binaries on Linux', () => {
    const worldWritable = mockDiscoveryFs({
      stat: {
        '/usr/bin/clamscan': fakeStats({ file: true, mode: 0o757, uid: 0 }),
        '/usr/bin': fakeStats({ mode: 0o755, uid: 0 }),
      },
    })
    expect(discoverTrustedMalwareScanners({ platform: 'linux', fs: worldWritable })).toEqual([])

    const groupWritable = mockDiscoveryFs({
      stat: {
        '/usr/bin/clamscan': fakeStats({ file: true, mode: 0o775, uid: 0 }),
        '/usr/bin': fakeStats({ mode: 0o755, uid: 0 }),
      },
    })
    expect(discoverTrustedMalwareScanners({ platform: 'linux', fs: groupWritable })).toEqual([])

    const nonRoot = mockDiscoveryFs({
      stat: {
        '/usr/bin/clamscan': fakeStats({ file: true, mode: 0o755, uid: 1000 }),
        '/usr/bin': fakeStats({ mode: 0o755, uid: 0 }),
      },
    })
    expect(discoverTrustedMalwareScanners({ platform: 'linux', fs: nonRoot })).toEqual([])

    const escapedSymlink = mockDiscoveryFs({
      lstat: {
        '/usr/bin/clamscan': fakeStats({ symlink: true, mode: 0o777, uid: 0 }),
      },
      realpath: {
        '/usr/bin/clamscan': '/tmp/fake-clamscan',
      },
      stat: {
        '/tmp/fake-clamscan': fakeStats({ file: true, mode: 0o755, uid: 0 }),
        '/tmp': fakeStats({ mode: 0o755, uid: 0 }),
      },
    })
    expect(discoverTrustedMalwareScanners({ platform: 'linux', fs: escapedSymlink })).toEqual([])
  })

  it('accepts Homebrew symlinked clamscan owned by current user on macOS', () => {
    const cellar = '/opt/homebrew/Cellar/clamav/1.4.2/bin/clamscan'
    const fs = mockDiscoveryFs({
      lstat: {
        '/opt/homebrew/bin/clamscan': fakeStats({ symlink: true, mode: 0o755, uid: 501 }),
      },
      realpath: {
        '/opt/homebrew/bin/clamscan': cellar,
      },
      stat: {
        [cellar]: fakeStats({ file: true, mode: 0o755, uid: 501 }),
        '/opt/homebrew/Cellar/clamav/1.4.2/bin': fakeStats({ mode: 0o755, uid: 501 }),
      },
    })
    expect(discoverTrustedMalwareScanners({ platform: 'darwin', uid: 501, fs })).toEqual([
      { id: 'clamav', name: 'ClamAV', path: cellar },
    ])
  })

  it('prefers the newest Windows Defender Platform binary and falls back to Program Files', () => {
    const platformDir = 'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform'
    const older = `${platformDir}\\4.18.24090.11-0\\MpCmdRun.exe`
    const newer = `${platformDir}\\4.18.25010.7-0\\MpCmdRun.exe`
    const clam = 'C:\\Program Files\\ClamAV\\clamscan.exe'
    const fs = mockDiscoveryFs({
      readdir: {
        [platformDir]: [
          fakeDirent('4.18.24090.11-0'),
          fakeDirent('4.18.25010.7-0'),
          fakeDirent('not-a-version'),
        ],
      },
      stat: {
        [older]: fakeStats({ file: true }),
        [newer]: fakeStats({ file: true }),
        [clam]: fakeStats({ file: true }),
      },
    })
    expect(
      discoverTrustedMalwareScanners({
        platform: 'win32',
        env: { ProgramFiles: 'C:\\Program Files', ProgramData: 'C:\\ProgramData' },
        fs,
      }),
    ).toEqual([
      { id: 'defender', name: 'Windows Defender', path: newer },
      { id: 'clamav', name: 'ClamAV', path: clam },
    ])

    // Rejects symlinked Defender executable and ignores spoofed relative ProgramFiles.
    const spoofed = mockDiscoveryFs({
      lstat: {
        'C:\\Program Files\\Windows Defender\\MpCmdRun.exe': fakeStats({
          file: true,
          symlink: true,
        }),
      },
      stat: {
        'C:\\Program Files\\Windows Defender\\MpCmdRun.exe': fakeStats({ file: true }),
      },
    })
    expect(
      discoverTrustedMalwareScanners({
        platform: 'win32',
        env: { ProgramFiles: '..\\evil', ProgramData: 'relative\\path' },
        fs: spoofed,
      }),
    ).toEqual([])
  })

  it('selects platform-appropriate scanner and reports unavailable when missing', () => {
    const clam: DetectedMalwareScanner = { id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' }
    const defender: DetectedMalwareScanner = {
      id: 'defender',
      name: 'Windows Defender',
      path: 'C:\\Program Files\\Windows Defender\\MpCmdRun.exe',
    }
    expect(selectTrustedMalwareScanner('auto', [clam, defender], 'win32')).toEqual({
      ok: true,
      scanner: defender,
    })
    expect(selectTrustedMalwareScanner('clamav', [clam, defender], 'win32')).toEqual({
      ok: true,
      scanner: clam,
    })
    expect(selectTrustedMalwareScanner('defender', [clam], 'linux')).toEqual({
      ok: false,
      scanner: 'defender',
      message: 'Windows Defender is only available on Windows.',
    })
    expect(selectTrustedMalwareScanner('auto', [], 'linux').ok).toBe(false)
  })
})

describe('command arguments, env sanitization, and strict output parsing', () => {
  it('builds safe non-shell arguments and strips proxy/preload environment variables', () => {
    const clamCmd = buildScannerCommand(
      { id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' },
      '/tmp/-weird-file.txt',
    )
    expect(clamCmd.args.slice(-2)).toEqual(['--', '/tmp/-weird-file.txt'])
    expect(clamCmd.args).toContain('--alert-exceeds-max=yes')

    const defenderCmd = buildScannerCommand(
      {
        id: 'defender',
        name: 'Windows Defender',
        path: 'C:\\Program Files\\Windows Defender\\MpCmdRun.exe',
      },
      'C:\\Users\\test\\Downloads\\report.csv',
    )
    expect(defenderCmd.args).toEqual([
      '-Scan',
      '-ScanType',
      '3',
      '-File',
      'C:\\Users\\test\\Downloads\\report.csv',
      '-DisableRemediation',
    ])

    const posixEnv = buildSanitizedScannerEnv('linux', {
      LD_PRELOAD: '/tmp/evil.so',
      HTTP_PROXY: 'http://proxy.invalid',
      HTTPS_PROXY: 'http://proxy.invalid',
      PATH: '/tmp/evil:/usr/bin',
    })
    expect(posixEnv).toEqual({ PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' })
  })

  it('parses ClamAV clean, empty, colon filenames, threats, limit-exceeded, missing DB, and ambiguous outputs', () => {
    const ts = '2026-12-14T00:00:00.000Z'
    expect(
      parseClamScanOutput(
        '/tmp/Meeting: Notes.pdf',
        0,
        null,
        '/tmp/Meeting: Notes.pdf: OK\n',
        '',
        ts,
        'linux',
      ),
    ).toEqual({ status: 'clean', scanner: 'clamav', checkedAt: ts })

    expect(
      parseClamScanOutput(
        '/tmp/empty.txt',
        0,
        null,
        '/tmp/empty.txt: Empty file\n',
        '',
        ts,
        'linux',
      ),
    ).toEqual({ status: 'clean', scanner: 'clamav', checkedAt: ts })

    // Filename containing ": OK" must not spoof clean when ClamAV reports FOUND.
    expect(
      parseClamScanOutput(
        '/tmp/fake: OK',
        1,
        null,
        '/tmp/fake: OK: Fixture.Safe.TestSignature FOUND\n',
        '',
        ts,
        'linux',
      ),
    ).toMatchObject({
      status: 'infected',
      scanner: 'clamav',
      threat: 'Fixture.Safe.TestSignature',
    })

    // Exceeding ClamAV scan limits must never be labeled clean.
    expect(
      parseClamScanOutput(
        '/tmp/archive.zip',
        1,
        null,
        '/tmp/archive.zip: Heuristics.Limits.Exceeded.MaxFileSize FOUND\n',
        '',
        ts,
        'linux',
      ),
    ).toMatchObject({ status: 'error', scanner: 'clamav' })

    // Missing ClamAV definitions reports unavailable.
    expect(
      parseClamScanOutput(
        '/tmp/report.csv',
        2,
        null,
        '',
        'LibClamAV Error: cli_loaddbdir(): No supported database files found in /var/lib/clamav\n',
        ts,
        'linux',
      ),
    ).toMatchObject({ status: 'unavailable', scanner: 'clamav' })

    // Exit 0 without explicit per-file OK/Empty file is never labeled clean.
    expect(parseClamScanOutput('/tmp/report.csv', 0, null, '', '', ts, 'linux')).toMatchObject({
      status: 'error',
      scanner: 'clamav',
    })
    expect(
      parseClamScanOutput(
        '/tmp/report.csv',
        0,
        null,
        '/tmp/report.csv: Excluded\n',
        '',
        ts,
        'linux',
      ),
    ).toMatchObject({ status: 'error', scanner: 'clamav' })
  })

  it('parses Windows Defender outputs strictly and blocks filename spoofing or skipped scans', () => {
    const ts = '2026-12-14T00:00:00.000Z'
    expect(
      parseDefenderOutput(
        0,
        null,
        'Scanning C:\\Users\\test\\report.csv...\r\nfound no threats.\r\n',
        '',
        ts,
      ),
    ).toEqual({ status: 'clean', scanner: 'defender', checkedAt: ts })

    // Filename containing "found no threats" must not spoof clean if summary line is absent.
    expect(
      parseDefenderOutput(0, null, 'Scanning C:\\Users\\test\\found no threats.txt...\r\n', '', ts),
    ).toMatchObject({ status: 'error', scanner: 'defender' })

    // Skipped file with exit 0 must never be labeled clean.
    expect(
      parseDefenderOutput(
        0,
        null,
        'Scanning C:\\Users\\test\\report.csv...\r\nC:\\Users\\test\\report.csv was skipped.\r\nfound no threats.\r\n',
        '',
        ts,
      ),
    ).toMatchObject({ status: 'error', scanner: 'defender' })

    // Detected threat on exit code 2.
    expect(
      parseDefenderOutput(
        2,
        null,
        'Scanning C:\\Users\\test\\sample.bin...\r\nfound 1 threats.\r\nLIST OF DETECTED THREATS\r\nThreat : Fixture:Test/SafeSample\r\n',
        '',
        ts,
      ),
    ).toMatchObject({
      status: 'infected',
      scanner: 'defender',
      threat: 'Fixture:Test/SafeSample',
    })

    // Disabled Defender service reports unavailable.
    expect(
      parseDefenderOutput(1, null, 'CmdTool: Failed with hr = 0x8050800c\r\n', '', ts),
    ).toMatchObject({ status: 'unavailable', scanner: 'defender' })
  })
})

describe('real child-process execution with safe Node fixtures', () => {
  async function writeFixtureScript(body: string): Promise<string> {
    const scriptPath = join(tempRoot, `fixture-scanner-${Math.random().toString(16).slice(2)}.mjs`)
    await writeFile(scriptPath, body)
    return scriptPath
  }

  function scannerWithNodeFixture(
    id: 'clamav' | 'defender',
    scriptPath: string,
    platform: NodeJS.Platform = process.platform,
  ) {
    return createLocalMalwareScanner({
      platform,
      detect: () => [
        { id, name: id === 'defender' ? 'Windows Defender' : 'ClamAV', path: scriptPath },
      ],
      buildCommand: (scanner, targetPath) => {
        const realCmd = buildScannerCommand(scanner, targetPath)
        return {
          id: scanner.id,
          executable: process.execPath,
          args: [scriptPath, ...realCmd.args],
        }
      },
    })
  }

  it('passes special-character filenames verbatim without shell and confirms clean ClamAV fixture', async () => {
    const file = join(tempRoot, 'report; $(echo injected): draft.csv')
    await writeFile(file, 'col1,col2\n1,2\n')
    const captureFile = join(tempRoot, 'captured-argv.json')
    const script = await writeFixtureScript(`
      import { writeFileSync } from 'node:fs'
      const args = process.argv.slice(2)
      writeFileSync(${JSON.stringify(captureFile)}, JSON.stringify({ args, hasProxy: 'HTTP_PROXY' in process.env, lcAll: process.env.LC_ALL }))
      const target = args.at(-1)
      process.stdout.write(target + ': OK\\n')
    `)

    const scanner = scannerWithNodeFixture('clamav', script, 'linux')
    const result = await scanner.scanFile({
      filePath: file,
      preference: 'clamav',
      timeoutMs: 5_000,
    })

    expect(result).toMatchObject({ status: 'clean', scanner: 'clamav' })
    const captured = JSON.parse(await readFile(captureFile, 'utf8'))
    expect(captured.args.at(-2)).toBe('--')
    expect(captured.args.at(-1)).toBe(await realpath(file))
    expect(captured.hasProxy).toBe(false)
    expect(captured.lcAll).toBe('C')
  })

  it('detects threat from Defender fixture without modifying the file', async () => {
    const file = join(tempRoot, 'benign-fixture.txt')
    await writeFile(file, 'harmless test fixture content')
    const script = await writeFixtureScript(`
      const target = process.argv[process.argv.indexOf('-File') + 1]
      process.stdout.write('Scanning ' + target + '...\\nfound 1 threats.\\nLIST OF DETECTED THREATS\\nThreat : Fixture:Test/HarmlessMarker\\n')
      process.exit(2)
    `)

    const scanner = scannerWithNodeFixture('defender', script, 'win32')
    const result = await scanner.scanFile({
      filePath: file,
      preference: 'defender',
      timeoutMs: 5_000,
    })

    expect(result).toMatchObject({
      status: 'infected',
      scanner: 'defender',
      threat: 'Fixture:Test/HarmlessMarker',
    })
    expect(await readFile(file, 'utf8')).toBe('harmless test fixture content')
  })

  it('enforces real process timeouts and terminates hung scanner processes', async () => {
    const file = join(tempRoot, 'slow-scan.csv')
    await writeFile(file, 'a,b\n')
    const script = await writeFixtureScript(`
      setTimeout(() => {}, 30_000)
    `)

    const scanner = scannerWithNodeFixture('clamav', script, 'linux')
    const started = Date.now()
    const result = await scanner.scanFile({
      filePath: file,
      preference: 'clamav',
      timeoutMs: 150,
    })

    expect(result).toMatchObject({ status: 'timeout', scanner: 'clamav' })
    expect(Date.now() - started).toBeLessThan(3_000)
  })

  it('cancels an in-flight scanner process via AbortSignal', async () => {
    const file = join(tempRoot, 'abort-scan.csv')
    await writeFile(file, 'a,b\n')
    const script = await writeFixtureScript(`
      setTimeout(() => {}, 30_000)
    `)

    const controller = new AbortController()
    setTimeout(() => controller.abort(), 120)
    const scanner = scannerWithNodeFixture('clamav', script, 'linux')
    const result = await scanner.scanFile({
      filePath: file,
      preference: 'clamav',
      timeoutMs: 10_000,
      signal: controller.signal,
    })

    expect(result).toMatchObject({
      status: 'error',
      scanner: 'clamav',
      message: 'Local malware scan was canceled.',
    })
  })

  it('rejects a clean verdict when the target file is replaced during the scan (TOCTOU)', async () => {
    const file = join(tempRoot, 'toctou.csv')
    await writeFile(file, 'original safe content')
    const script = await writeFixtureScript(`
      import { writeFileSync } from 'node:fs'
      const target = process.argv.at(-1)
      writeFileSync(target, 'replaced during scan with different size and mtime!')
      process.stdout.write(target + ': OK\\n')
    `)

    const scanner = scannerWithNodeFixture('clamav', script, 'linux')
    const result = await scanner.scanFile({
      filePath: file,
      preference: 'clamav',
      timeoutMs: 5_000,
    })

    expect(result).toMatchObject({
      status: 'error',
      scanner: 'clamav',
      fileChanged: true,
    })
  })

  it.skipIf(process.platform === 'win32')(
    'rejects symlinks before invoking any scanner',
    async () => {
      const real = join(tempRoot, 'real.txt')
      const link = join(tempRoot, 'link.txt')
      await writeFile(real, 'content')
      await symlink(real, link)

      let invoked = false
      const scanner = createLocalMalwareScanner({
        platform: 'linux',
        detect: () => {
          invoked = true
          return [{ id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' }]
        },
      })

      expect(
        await scanner.scanFile({ filePath: link, preference: 'auto', timeoutMs: 5_000 }),
      ).toMatchObject({ status: 'error', fileChanged: true })
      expect(invoked).toBe(false)
    },
  )

  it('rejects missing files and newline-containing paths before invoking any scanner', async () => {
    const real = join(tempRoot, 'real.txt')
    await writeFile(real, 'content')

    let invoked = false
    const scanner = createLocalMalwareScanner({
      platform: 'linux',
      detect: () => {
        invoked = true
        return [{ id: 'clamav', name: 'ClamAV', path: '/usr/bin/clamscan' }]
      },
    })

    expect(
      await scanner.scanFile({
        filePath: join(tempRoot, 'missing.txt'),
        preference: 'auto',
        timeoutMs: 5_000,
      }),
    ).toMatchObject({ status: 'error', fileChanged: true })
    expect(
      await scanner.scanFile({
        filePath: `${real}\n${real}: OK`,
        preference: 'auto',
        timeoutMs: 5_000,
      }),
    ).toMatchObject({ status: 'error' })
    expect(invoked).toBe(false)
  })
})
