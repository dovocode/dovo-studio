import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
  type BigIntStats,
  type Dirent,
  type Stats,
} from 'node:fs'
import { dirname, isAbsolute, posix, win32 } from 'node:path'
import { Schema } from 'effect'

export const MIN_MALWARE_SCAN_TIMEOUT_MS = 1_000
export const MAX_MALWARE_SCAN_TIMEOUT_MS = 300_000
export const DEFAULT_MALWARE_SCAN_TIMEOUT_MS = 60_000

const MAX_OUTPUT_BYTES = 64 * 1024
const MAX_THREAT_NAME_LENGTH = 160
const KILL_GRACE_MS = 1_000

export const malwareScannerIdSchema = Schema.Literals(['clamav', 'defender'])
export type MalwareScannerId = Schema.Schema.Type<typeof malwareScannerIdSchema>

export const malwareScannerPreferenceSchema = Schema.Literals(['auto', 'clamav', 'defender'])
export type MalwareScannerPreference = Schema.Schema.Type<typeof malwareScannerPreferenceSchema>

export const downloadMalwareScanStatusSchema = Schema.Literals([
  'scanning',
  'clean',
  'infected',
  'unavailable',
  'error',
  'timeout',
])
export type DownloadMalwareScanStatus = Schema.Schema.Type<typeof downloadMalwareScanStatusSchema>

export const downloadMalwareScanSchema = Schema.Struct({
  status: downloadMalwareScanStatusSchema,
  scanner: Schema.optional(malwareScannerIdSchema),
  checkedAt: Schema.String,
  threat: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
})
export type DownloadMalwareScan = Schema.Schema.Type<typeof downloadMalwareScanSchema>

export const downloadMalwareScanSettingsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  scanner: malwareScannerPreferenceSchema,
  timeoutMs: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(
      Schema.isBetween({
        minimum: MIN_MALWARE_SCAN_TIMEOUT_MS,
        maximum: MAX_MALWARE_SCAN_TIMEOUT_MS,
      }),
    ),
  ),
})
export type DownloadMalwareScanSettings = Schema.Schema.Type<
  typeof downloadMalwareScanSettingsSchema
>

export const defaultDownloadMalwareScanSettings: DownloadMalwareScanSettings = {
  enabled: false,
  scanner: 'auto',
  timeoutMs: DEFAULT_MALWARE_SCAN_TIMEOUT_MS,
}

export type DetectedMalwareScanner = {
  id: MalwareScannerId
  name: string
  path: string
}

export type LocalMalwareScanResult =
  | {
      status: 'clean'
      scanner: MalwareScannerId
      checkedAt: string
    }
  | {
      status: 'infected'
      scanner: MalwareScannerId
      checkedAt: string
      threat?: string
      message: string
    }
  | {
      status: 'unavailable'
      scanner?: MalwareScannerId
      checkedAt: string
      message: string
    }
  | {
      status: 'timeout'
      scanner: MalwareScannerId
      checkedAt: string
      message: string
    }
  | {
      status: 'error'
      scanner?: MalwareScannerId
      checkedAt: string
      fileChanged?: boolean
      message: string
    }

export type ScanFileRequest = {
  filePath: string
  preference: MalwareScannerPreference
  timeoutMs: number
  signal?: AbortSignal
}

export type DownloadMalwareScanner = {
  detect(): DetectedMalwareScanner[]
  scanFile(request: ScanFileRequest): Promise<LocalMalwareScanResult>
}

export type ScannerCommand = {
  id: MalwareScannerId
  executable: string
  args: string[]
}

export type ScannerProcessResult = {
  exitCode: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  timedOut: boolean
  aborted: boolean
  spawnErrorCode?: string
}

export type DiscoveryFs = {
  lstatSync(path: string): Stats
  statSync(path: string): Stats
  realpathSync(path: string): string
  accessSync(path: string, mode?: number): void
  readdirSync(path: string): Dirent[]
}

export type DiscoveryDeps = {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  uid?: number
  fs?: DiscoveryFs
}

export function scannerDisplayName(id: MalwareScannerId): string {
  return id === 'defender' ? 'Windows Defender' : 'ClamAV'
}

export function readDownloadMalwareScanSettings(path: string): DownloadMalwareScanSettings {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
      return { ...defaultDownloadMalwareScanSettings }
    throw new Error('Download malware scan settings could not be read.', { cause: error })
  }
  try {
    return Schema.decodeUnknownSync(downloadMalwareScanSettingsSchema)(JSON.parse(raw))
  } catch (error) {
    throw new Error('Download malware scan settings could not be read.', { cause: error })
  }
}

export function writeDownloadMalwareScanSettings(
  path: string,
  settings: DownloadMalwareScanSettings,
): DownloadMalwareScanSettings {
  const validated = Schema.decodeUnknownSync(downloadMalwareScanSettingsSchema)(settings)
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  writeFileSync(temporary, JSON.stringify(validated), { mode: 0o600 })
  renameSync(temporary, path)
  return validated
}

const defaultDiscoveryFs: DiscoveryFs = {
  lstatSync: (path) => lstatSync(path),
  statSync: (path) => statSync(path),
  realpathSync: (path) => realpathSync(path),
  accessSync: (path, mode) => accessSync(path, mode),
  readdirSync: (path) => readdirSync(path, { withFileTypes: true }),
}

function isWithinRoot(candidate: string, root: string, platform: NodeJS.Platform): boolean {
  if (platform === 'win32') {
    const normalizedCandidate = win32.normalize(candidate).toLowerCase()
    const normalizedRoot = win32.normalize(root).replace(/\\+$/, '').toLowerCase()
    return (
      normalizedCandidate === normalizedRoot ||
      normalizedCandidate.startsWith(`${normalizedRoot}\\`)
    )
  }
  const normalizedCandidate = posix.normalize(candidate)
  const normalizedRoot = posix.normalize(root).replace(/\/+$/, '')
  return (
    normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(`${normalizedRoot}/`)
  )
}

function trustedWindowsRoot(value: string | undefined, fallback: string): string {
  if (!value) return fallback
  const trimmed = value.trim()
  if (!/^[A-Za-z]:\\/.test(trimmed)) return fallback
  const segments = trimmed.slice(3).split(/[\\/]+/)
  if (segments.some((segment) => segment === '..')) return fallback
  return win32.normalize(trimmed)
}

function compareDefenderPlatformVersion(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .split(/[.-]/)
      .map((part) => Number.parseInt(part, 10))
      .map((part) => (Number.isFinite(part) ? part : 0))
  const left = parse(a)
  const right = parse(b)
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i++) {
    const diff = (right[i] ?? 0) - (left[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function verifyTrustedWindowsExecutable(
  candidate: string,
  trustedRoot: string,
  fs: DiscoveryFs,
): string | undefined {
  try {
    const linkInfo = fs.lstatSync(candidate)
    if (linkInfo.isSymbolicLink() || !linkInfo.isFile()) return undefined
    const resolved = fs.realpathSync(candidate)
    if (!isWithinRoot(resolved, trustedRoot, 'win32')) return undefined
    const targetInfo = fs.statSync(resolved)
    if (!targetInfo.isFile()) return undefined
    return resolved
  } catch {
    return undefined
  }
}

function verifyTrustedPosixExecutable(
  candidate: string,
  trustedRoots: readonly string[],
  platform: 'linux' | 'darwin',
  currentUid: number | undefined,
  fs: DiscoveryFs,
): string | undefined {
  try {
    const linkInfo = fs.lstatSync(candidate)
    if (!linkInfo.isFile() && !linkInfo.isSymbolicLink()) return undefined
    const resolved = fs.realpathSync(candidate)
    if (!trustedRoots.some((root) => isWithinRoot(resolved, root, platform))) return undefined
    const info = fs.statSync(resolved)
    if (!info.isFile()) return undefined
    // Executable by someone and never world-writable.
    if ((info.mode & 0o111) === 0 || (info.mode & 0o002) !== 0) return undefined
    const parentInfo = fs.statSync(posix.dirname(resolved))
    if ((parentInfo.mode & 0o002) !== 0) return undefined
    if (platform === 'linux') {
      // System ClamAV packages on Linux are root-owned and not group-writable.
      if (info.uid !== 0 || (info.mode & 0o020) !== 0) return undefined
      if (parentInfo.uid !== 0 || (parentInfo.mode & 0o020) !== 0) return undefined
    } else {
      // Homebrew installations on macOS are owned by root or the installing local user.
      const trustedOwner = info.uid === 0 || (currentUid !== undefined && info.uid === currentUid)
      const trustedParentOwner =
        parentInfo.uid === 0 || (currentUid !== undefined && parentInfo.uid === currentUid)
      if (!trustedOwner || !trustedParentOwner) return undefined
    }
    fs.accessSync(resolved, constants.X_OK)
    return resolved
  } catch {
    return undefined
  }
}

export function discoverTrustedMalwareScanners(deps: DiscoveryDeps = {}): DetectedMalwareScanner[] {
  const platform = deps.platform ?? process.platform
  const env = deps.env ?? process.env
  const fs = deps.fs ?? defaultDiscoveryFs
  const found: DetectedMalwareScanner[] = []
  const seen = new Set<MalwareScannerId>()

  const record = (id: MalwareScannerId, path: string | undefined) => {
    if (!path || seen.has(id)) return
    seen.add(id)
    found.push({ id, name: scannerDisplayName(id), path })
  }

  if (platform === 'win32') {
    const programFiles = trustedWindowsRoot(
      env.ProgramFiles ?? env.ProgramW6432,
      'C:\\Program Files',
    )
    const programFilesX86 = trustedWindowsRoot(env['ProgramFiles(x86)'], 'C:\\Program Files (x86)')
    const programData = trustedWindowsRoot(env.ProgramData, 'C:\\ProgramData')

    // Prefer the newest active Defender Platform binary when present, then fall back to Program Files.
    const platformDir = win32.join(programData, 'Microsoft', 'Windows Defender', 'Platform')
    try {
      const versions = fs
        .readdirSync(platformDir)
        .filter((entry) => entry.isDirectory() && /^\d+\.\d+\.\d+\.\d+-\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort(compareDefenderPlatformVersion)
      for (const version of versions) {
        const verified = verifyTrustedWindowsExecutable(
          win32.join(platformDir, version, 'MpCmdRun.exe'),
          platformDir,
          fs,
        )
        if (verified) {
          record('defender', verified)
          break
        }
      }
    } catch {
      // Fall through to the standard Program Files Defender path.
    }

    if (!seen.has('defender')) {
      const defenderRoot = win32.join(programFiles, 'Windows Defender')
      record(
        'defender',
        verifyTrustedWindowsExecutable(win32.join(defenderRoot, 'MpCmdRun.exe'), defenderRoot, fs),
      )
    }

    for (const root of [programFiles, programFilesX86]) {
      if (seen.has('clamav')) break
      const clamRoot = win32.join(root, 'ClamAV')
      record(
        'clamav',
        verifyTrustedWindowsExecutable(win32.join(clamRoot, 'clamscan.exe'), clamRoot, fs),
      )
    }
    return found
  }

  const currentUid =
    deps.uid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined)

  if (platform === 'darwin') {
    const trustedRoots = ['/opt/homebrew', '/usr/local', '/opt/local', '/usr']
    const candidates = [
      '/opt/homebrew/bin/clamscan',
      '/usr/local/bin/clamscan',
      '/opt/local/bin/clamscan',
      '/usr/bin/clamscan',
    ]
    for (const candidate of candidates) {
      const verified = verifyTrustedPosixExecutable(
        candidate,
        trustedRoots,
        'darwin',
        currentUid,
        fs,
      )
      if (verified) {
        record('clamav', verified)
        break
      }
    }
    return found
  }

  if (platform === 'linux') {
    const trustedRoots = ['/usr', '/bin']
    const candidates = ['/usr/bin/clamscan', '/usr/local/bin/clamscan']
    for (const candidate of candidates) {
      const verified = verifyTrustedPosixExecutable(
        candidate,
        trustedRoots,
        'linux',
        currentUid,
        fs,
      )
      if (verified) {
        record('clamav', verified)
        break
      }
    }
  }

  return found
}

export function selectTrustedMalwareScanner(
  preference: MalwareScannerPreference,
  available: readonly DetectedMalwareScanner[],
  platform: NodeJS.Platform = process.platform,
):
  | { ok: true; scanner: DetectedMalwareScanner }
  | { ok: false; scanner?: MalwareScannerId; message: string } {
  if (preference === 'defender') {
    const match = available.find((scanner) => scanner.id === 'defender')
    if (match) return { ok: true, scanner: match }
    return {
      ok: false,
      scanner: 'defender',
      message:
        platform === 'win32'
          ? 'Windows Defender (MpCmdRun.exe) was not found in a trusted system installation path.'
          : 'Windows Defender is only available on Windows.',
    }
  }
  if (preference === 'clamav') {
    const match = available.find((scanner) => scanner.id === 'clamav')
    if (match) return { ok: true, scanner: match }
    return {
      ok: false,
      scanner: 'clamav',
      message: 'ClamAV (clamscan) was not found in a trusted system installation path.',
    }
  }
  const preferredOrder: MalwareScannerId[] =
    platform === 'win32' ? ['defender', 'clamav'] : ['clamav']
  for (const id of preferredOrder) {
    const match = available.find((scanner) => scanner.id === id)
    if (match) return { ok: true, scanner: match }
  }
  return {
    ok: false,
    message:
      platform === 'win32'
        ? 'No trusted local malware scanner (Windows Defender or ClamAV) is available on this device.'
        : 'No trusted local malware scanner (ClamAV) is installed in a trusted system path on this device.',
  }
}

export function buildScannerCommand(
  scanner: DetectedMalwareScanner,
  targetPath: string,
): ScannerCommand {
  if (scanner.id === 'defender') {
    return {
      id: 'defender',
      executable: scanner.path,
      // -DisableRemediation keeps scanning read-only so Studio can report threats clearly.
      args: ['-Scan', '-ScanType', '3', '-File', targetPath, '-DisableRemediation'],
    }
  }
  return {
    id: 'clamav',
    executable: scanner.path,
    // --alert-exceeds-max=yes prevents ClamAV from silently reporting OK when a file exceeds limits.
    args: [
      '--no-summary',
      '--stdout',
      '--max-filesize=100M',
      '--max-scansize=200M',
      '--alert-exceeds-max=yes',
      '--',
      targetPath,
    ],
  }
}

export function buildSanitizedScannerEnv(
  platform: NodeJS.Platform = process.platform,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  if (platform === 'win32') {
    const allowed = [
      'SystemRoot',
      'WINDIR',
      'ProgramFiles',
      'ProgramFiles(x86)',
      'ProgramW6432',
      'ProgramData',
      'LOCALAPPDATA',
      'TEMP',
      'TMP',
    ]
    const env: NodeJS.ProcessEnv = {}
    for (const key of allowed) {
      const value = sourceEnv[key]
      if (value !== undefined) env[key] = value
    }
    return env
  }
  return {
    PATH: '/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
  }
}

function sanitizeThreatName(value: string): string | undefined {
  const cleaned = Array.from(value, (character) => {
    const code = character.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : character
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return undefined
  return cleaned.length > MAX_THREAT_NAME_LENGTH
    ? `${cleaned.slice(0, MAX_THREAT_NAME_LENGTH - 1)}…`
    : cleaned
}

function matchClamScanLine(
  line: string,
  targetPath: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform === 'win32') {
    const normalizedLine = line.replace(/\//g, '\\')
    const normalizedPrefix = `${targetPath.replace(/\//g, '\\')}: `
    if (normalizedLine.toLowerCase().startsWith(normalizedPrefix.toLowerCase()))
      return normalizedLine.slice(normalizedPrefix.length).trim()
    return undefined
  }
  const prefix = `${targetPath}: `
  return line.startsWith(prefix) ? line.slice(prefix.length).trim() : undefined
}

export function parseClamScanOutput(
  targetPath: string,
  exitCode: number | null,
  signal: NodeJS.Signals | null,
  stdout: string,
  stderr: string,
  checkedAt: string,
  platform: NodeJS.Platform = process.platform,
): LocalMalwareScanResult {
  const combined = `${stdout}\n${stderr}`
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const matchedResults = lines.flatMap((line) => {
    const rest = matchClamScanLine(line, targetPath, platform)
    return rest === undefined ? [] : [rest]
  })

  for (const result of matchedResults) {
    if (result.endsWith(' FOUND')) {
      const threat = sanitizeThreatName(result.slice(0, -' FOUND'.length))
      if (threat && /^Heuristics\.Limits\.Exceeded\b/i.test(threat)) {
        return {
          status: 'error',
          scanner: 'clamav',
          checkedAt,
          message:
            'File exceeded ClamAV scan size or archive limits and could not be fully scanned.',
        }
      }
      return {
        status: 'infected',
        scanner: 'clamav',
        checkedAt,
        ...(threat ? { threat } : {}),
        message: threat
          ? `ClamAV detected a threat (${threat}).`
          : 'ClamAV detected a threat in this file.',
      }
    }
  }

  if (exitCode === 1) {
    if (/Heuristics\.Limits\.Exceeded\b/i.test(combined)) {
      return {
        status: 'error',
        scanner: 'clamav',
        checkedAt,
        message: 'File exceeded ClamAV scan size or archive limits and could not be fully scanned.',
      }
    }
    return {
      status: 'infected',
      scanner: 'clamav',
      checkedAt,
      message: 'ClamAV detected a threat in this file.',
    }
  }

  if (signal) {
    return {
      status: 'error',
      scanner: 'clamav',
      checkedAt,
      message: `ClamAV scan terminated unexpectedly (${signal}).`,
    }
  }

  if (exitCode === 0) {
    // Require positive per-file confirmation and reject any skipped/error markers.
    if (
      matchedResults.length === 1 &&
      (matchedResults[0] === 'OK' || matchedResults[0] === 'Empty file')
    ) {
      return {
        status: 'clean',
        scanner: 'clamav',
        checkedAt,
      }
    }
    return {
      status: 'error',
      scanner: 'clamav',
      checkedAt,
      message: 'ClamAV did not return a verified clean result for this file.',
    }
  }

  if (/No supported database files found/i.test(combined)) {
    return {
      status: 'unavailable',
      scanner: 'clamav',
      checkedAt,
      message:
        'ClamAV signature database is missing. Update ClamAV definitions (for example with freshclam) before scanning.',
    }
  }

  return {
    status: 'error',
    scanner: 'clamav',
    checkedAt,
    message: 'ClamAV could not complete the local scan.',
  }
}

export function parseDefenderOutput(
  exitCode: number | null,
  signal: NodeJS.Signals | null,
  stdout: string,
  stderr: string,
  checkedAt: string,
): LocalMalwareScanResult {
  const combined = `${stdout}\n${stderr}`

  if (signal) {
    return {
      status: 'error',
      scanner: 'defender',
      checkedAt,
      message: `Windows Defender scan terminated unexpectedly (${signal}).`,
    }
  }

  if (
    /0x8050800c|0x80070422|service (?:is not running|cannot be started)|windows defender.*disabled/i.test(
      combined,
    )
  ) {
    return {
      status: 'unavailable',
      scanner: 'defender',
      checkedAt,
      message: 'Windows Defender is unavailable or disabled on this device.',
    }
  }

  if (
    /CmdTool:\s*Failed/i.test(combined) ||
    /\bwas skipped\b/i.test(combined) ||
    /\b0\s+files?\s+scanned\b/i.test(combined) ||
    /MpCmdRun:\s*Command Line/i.test(combined)
  ) {
    return {
      status: 'error',
      scanner: 'defender',
      checkedAt,
      message: 'Windows Defender skipped the file or could not complete the scan.',
    }
  }

  const threatMatch = /^\s*Threat\s*:\s*(.+)$/im.exec(combined)
  const threat = threatMatch?.[1] ? sanitizeThreatName(threatMatch[1]) : undefined

  if (
    exitCode === 2 ||
    /\bfound\s+[1-9]\d*\s+threats?\b/i.test(combined) ||
    /LIST OF DETECTED THREATS/i.test(combined)
  ) {
    return {
      status: 'infected',
      scanner: 'defender',
      checkedAt,
      ...(threat ? { threat } : {}),
      message: threat
        ? `Windows Defender detected a threat (${threat}).`
        : 'Windows Defender detected a threat in this file.',
    }
  }

  if (exitCode === 0) {
    // Anchor to its own line so a filename containing "found no threats" cannot spoof a clean result.
    if (/^\s*found\s+no\s+threats\.?\s*$/im.test(stdout)) {
      return {
        status: 'clean',
        scanner: 'defender',
        checkedAt,
      }
    }
    return {
      status: 'error',
      scanner: 'defender',
      checkedAt,
      message: 'Windows Defender did not return a verified clean result for this file.',
    }
  }

  return {
    status: 'error',
    scanner: 'defender',
    checkedAt,
    message: 'Windows Defender could not complete the local scan.',
  }
}

export function runScannerProcess(
  executable: string,
  args: readonly string[],
  options: {
    timeoutMs: number
    signal?: AbortSignal
    env?: NodeJS.ProcessEnv
    platform?: NodeJS.Platform
  },
): Promise<ScannerProcessResult> {
  const platform = options.platform ?? process.platform
  const env = options.env ?? buildSanitizedScannerEnv(platform)

  return new Promise<ScannerProcessResult>((resolve) => {
    if (options.signal?.aborted) {
      resolve({
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        aborted: true,
      })
      return
    }

    const child = spawn(executable, [...args], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env,
    })

    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let settled = false
    let timedOut = false
    let aborted = false
    let killTimer: ReturnType<typeof setTimeout> | undefined
    let forceResolveTimer: ReturnType<typeof setTimeout> | undefined

    const collect = (chunk: Buffer, chunks: Buffer[], currentBytes: number): number => {
      if (currentBytes >= MAX_OUTPUT_BYTES) return currentBytes
      const remaining = MAX_OUTPUT_BYTES - currentBytes
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
      chunks.push(slice)
      return currentBytes + slice.length
    }

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes = collect(chunk, stdoutChunks, stdoutBytes)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes = collect(chunk, stderrChunks, stderrBytes)
    })

    const cleanup = () => {
      clearTimeout(timeoutTimer)
      if (killTimer) clearTimeout(killTimer)
      if (forceResolveTimer) clearTimeout(forceResolveTimer)
      options.signal?.removeEventListener('abort', onAbort)
    }

    const finish = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
      spawnErrorCode?: string,
    ) => {
      if (settled) return
      settled = true
      cleanup()
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut,
        aborted,
        ...(spawnErrorCode ? { spawnErrorCode } : {}),
      })
    }

    const terminate = () => {
      if (settled) return
      try {
        child.kill('SIGTERM')
      } catch {
        // Process may already have exited.
      }
      killTimer = setTimeout(() => {
        if (settled) return
        try {
          child.kill('SIGKILL')
        } catch {
          // Process may already have exited.
        }
        forceResolveTimer = setTimeout(() => finish(null, 'SIGKILL'), 250)
        forceResolveTimer.unref()
      }, KILL_GRACE_MS)
      killTimer.unref()
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      terminate()
    }, options.timeoutMs)
    timeoutTimer.unref()

    const onAbort = () => {
      aborted = true
      terminate()
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    child.once('error', (error: NodeJS.ErrnoException) => {
      finish(null, null, typeof error.code === 'string' ? error.code : 'SPAWN_ERROR')
    })

    child.once('close', (exitCode, signal) => {
      finish(exitCode, signal)
    })
  })
}

type FileSnapshot = {
  realPath: string
  fingerprint: string
}

function captureFileSnapshot(filePath: string): FileSnapshot | undefined {
  let info: BigIntStats | undefined
  try {
    info = lstatSync(filePath, { bigint: true, throwIfNoEntry: false })
  } catch {
    return undefined
  }
  if (!info?.isFile()) return undefined
  try {
    const realPath = realpathSync(filePath)
    const realInfo = lstatSync(realPath, { bigint: true, throwIfNoEntry: false })
    if (!realInfo?.isFile()) return undefined
    const fingerprint = [
      realInfo.dev,
      realInfo.ino,
      realInfo.birthtimeNs,
      realInfo.mtimeNs,
      realInfo.ctimeNs,
      realInfo.size,
    ].join(':')
    return { realPath, fingerprint }
  } catch {
    return undefined
  }
}

export type LocalMalwareScannerOptions = {
  platform?: NodeJS.Platform
  now?: () => Date
  detect?: () => DetectedMalwareScanner[]
  buildCommand?: (scanner: DetectedMalwareScanner, targetPath: string) => ScannerCommand
  runProcess?: typeof runScannerProcess
}

export function createLocalMalwareScanner(
  options: LocalMalwareScannerOptions = {},
): DownloadMalwareScanner {
  const platform = options.platform ?? process.platform
  const now = options.now ?? (() => new Date())
  const detect = options.detect ?? (() => discoverTrustedMalwareScanners({ platform }))
  const buildCommand = options.buildCommand ?? buildScannerCommand
  const runProcess = options.runProcess ?? runScannerProcess

  return {
    detect,
    async scanFile(request: ScanFileRequest): Promise<LocalMalwareScanResult> {
      const checkedAt = () => now().toISOString()

      if (!request.filePath || !isAbsolute(request.filePath) || /[\0\r\n]/.test(request.filePath)) {
        return {
          status: 'error',
          checkedAt: checkedAt(),
          message: 'Download file path is invalid and could not be scanned.',
        }
      }

      const before = captureFileSnapshot(request.filePath)
      if (!before) {
        return {
          status: 'error',
          checkedAt: checkedAt(),
          fileChanged: true,
          message: 'The original downloaded file is missing or not a regular file.',
        }
      }

      const available = detect()
      const selected = selectTrustedMalwareScanner(request.preference, available, platform)
      if (!selected.ok) {
        return {
          status: 'unavailable',
          ...(selected.scanner ? { scanner: selected.scanner } : {}),
          checkedAt: checkedAt(),
          message: selected.message,
        }
      }

      const command = buildCommand(selected.scanner, before.realPath)
      const outcome = await runProcess(command.executable, command.args, {
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        platform,
      })
      const finishedAt = checkedAt()

      if (outcome.aborted) {
        return {
          status: 'error',
          scanner: command.id,
          checkedAt: finishedAt,
          message: 'Local malware scan was canceled.',
        }
      }

      if (outcome.timedOut) {
        const duration =
          request.timeoutMs >= 1_000
            ? `${Math.round(request.timeoutMs / 1_000)}s`
            : `${request.timeoutMs}ms`
        return {
          status: 'timeout',
          scanner: command.id,
          checkedAt: finishedAt,
          message: `${scannerDisplayName(command.id)} scan timed out after ${duration}.`,
        }
      }

      if (outcome.spawnErrorCode) {
        const missing = outcome.spawnErrorCode === 'ENOENT'
        return {
          status: missing ? 'unavailable' : 'error',
          scanner: command.id,
          checkedAt: finishedAt,
          message: missing
            ? `${scannerDisplayName(command.id)} executable is no longer available.`
            : `${scannerDisplayName(command.id)} could not be started (${outcome.spawnErrorCode}).`,
        }
      }

      const parsed =
        command.id === 'defender'
          ? parseDefenderOutput(
              outcome.exitCode,
              outcome.signal,
              outcome.stdout,
              outcome.stderr,
              finishedAt,
            )
          : parseClamScanOutput(
              before.realPath,
              outcome.exitCode,
              outcome.signal,
              outcome.stdout,
              outcome.stderr,
              finishedAt,
              platform,
            )

      // Never downgrade an infected verdict if real-time protection moved the file.
      if (parsed.status === 'infected') return parsed

      // Re-verify the exact regular file after scanning to catch TOCTOU replacement.
      const after = captureFileSnapshot(request.filePath)
      if (
        !after ||
        after.realPath !== before.realPath ||
        after.fingerprint !== before.fingerprint
      ) {
        return {
          status: 'error',
          scanner: command.id,
          checkedAt: finishedAt,
          fileChanged: true,
          message:
            'The original downloaded file changed during scanning and could not be verified.',
        }
      }

      return parsed
    },
  }
}
