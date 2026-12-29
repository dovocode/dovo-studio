import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants as fsConstants, realpathSync, type Stats } from 'node:fs'
import { access, lstat, open as openFileHandle, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import {
  basename,
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  posix,
  resolve,
  win32,
} from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export type SupportedPlatform = 'linux' | 'darwin' | 'win32'

export interface FileSearchResult {
  id: string
  name: string
  path: string
}

export type FileAction = 'preview' | 'reveal' | 'open' | 'copy'

export type SystemAction = 'volume-up' | 'volume-down' | 'mute' | 'display-settings'

export type LauncherFilesErrorCode =
  | 'invalid-query'
  | 'invalid-id'
  | 'invalid-action'
  | 'not-found'
  | 'blocked'
  | 'private'
  | 'unsupported'
  | 'permission-denied'
  | 'failed'

export class LauncherFilesError extends Error {
  readonly code: LauncherFilesErrorCode

  constructor(code: LauncherFilesErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'LauncherFilesError'
    this.code = code
  }
}

export interface FileSearchPrivacySettings {
  readonly enabled: boolean
  readonly allowPreview: boolean
  readonly allowReveal: boolean
  readonly allowOpen: boolean
  readonly allowSystemActions: boolean
  readonly includeHidden: boolean
  readonly allowedRoots: readonly string[]
  readonly excludedPaths: readonly string[]
}

export interface LauncherCapabilityAvailability {
  readonly available: boolean
  readonly backend?: string
  readonly reason?: string
}

export interface LauncherFilesAvailability {
  readonly platform: NodeJS.Platform
  readonly supported: boolean
  readonly fileSearch: LauncherCapabilityAvailability
  readonly filePreview: LauncherCapabilityAvailability
  readonly fileReveal: LauncherCapabilityAvailability
  readonly fileOpen: LauncherCapabilityAvailability
  readonly systemActions: Record<SystemAction, LauncherCapabilityAvailability>
}

interface RegisteredFile {
  readonly canonicalPath: string
  readonly name: string
  readonly platform: SupportedPlatform
  readonly registeredAt: number
}

const FILE_ID_PREFIX = 'dovo-file:'
const FILE_ID_RE = /^dovo-file:[A-Za-z0-9_-]{16,64}$/
const MAX_FILE_REGISTRY_ENTRIES = 500
const MAX_QUERY_LENGTH = 200
const MAX_QUERY_TOKENS = 8
const MAX_SEARCH_RESULTS = 25
const MAX_NATIVE_CANDIDATES = 120
const MAX_WALK_DEPTH = 6
const MAX_WALK_DIRS = 1500
const MAX_WALK_ENTRIES = 15000
const WALK_TIMEOUT_MS = 2500
const SEARCH_COMMAND_TIMEOUT_MS = 4500
const ACTION_COMMAND_TIMEOUT_MS = 5000
const WIN32_COMMAND_TIMEOUT_MS = 8000
const MAX_COMMAND_BUFFER_BYTES = 512 * 1024
const MAX_PREVIEW_READ_BYTES = 16 * 1024
const MAX_PREVIEW_CHARS = 4000
const MAX_PREVIEW_LINES = 60

const FILE_ACTIONS: ReadonlySet<FileAction> = new Set(['preview', 'reveal', 'open', 'copy'])
const SYSTEM_ACTIONS: ReadonlySet<SystemAction> = new Set([
  'volume-up',
  'volume-down',
  'mute',
  'display-settings',
])

const DEFAULT_PRIVACY_SETTINGS: FileSearchPrivacySettings = Object.freeze({
  enabled: true,
  allowPreview: true,
  allowReveal: true,
  allowOpen: true,
  allowSystemActions: true,
  includeHidden: false,
  allowedRoots: Object.freeze([]),
  excludedPaths: Object.freeze([]),
})

/**
 * Only non-executable document, text, data, media, and ebook extensions may be
 * handed to the OS default opener. Executable formats, scripts, shortcuts,
 * installers, disk images, and macro-enabled documents are intentionally excluded.
 */
const SAFE_OPEN_EXTENSIONS: ReadonlySet<string> = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.rst',
  '.adoc',
  '.log',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.xml',
  '.css',
  '.scss',
  '.less',
  '.sql',
  '.graphql',
  '.gql',
  '.proto',
  '.diff',
  '.patch',
  '.tex',
  '.bib',
  '.ics',
  '.vcf',
  '.rtf',
  '.pdf',
  '.epub',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.pages',
  '.numbers',
  '.key',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
  '.avif',
  '.mp3',
  '.wav',
  '.flac',
  '.aac',
  '.ogg',
  '.m4a',
  '.opus',
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.m4v',
])

const KNOWN_BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
  '.avif',
  '.mp3',
  '.wav',
  '.flac',
  '.aac',
  '.ogg',
  '.m4a',
  '.opus',
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.m4v',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.7z',
  '.rar',
  '.zst',
  '.wasm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.elf',
  '.appimage',
  '.dmg',
  '.pkg',
  '.msi',
  '.deb',
  '.rpm',
  '.iso',
  '.img',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.pages',
  '.numbers',
  '.key',
  '.epub',
  '.sqlite',
  '.sqlite3',
  '.db',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
])

const WALK_SKIP_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.cache',
  'cache',
  'caches',
  '__pycache__',
  '.venv',
  'venv',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  '.next',
  '.nuxt',
  '.turbo',
  '.parcel-cache',
  '.gradle',
  '.m2',
  '.cargo',
  'target',
  'library',
  'appdata',
  'programdata',
  '$recycle.bin',
  'system volume information',
])

const SENSITIVE_DIR_SEGMENTS: ReadonlySet<string> = new Set([
  '.ssh',
  '.gnupg',
  '.gpg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.password-store',
  '.pki',
  '.mozilla',
  '.trash',
  'keychains',
  '1password',
  'onepassword',
  'bitwarden',
  'keepass',
  'keepass2',
  'keepassxc',
  'dashlane',
  'lastpass',
  'protonpass',
  'enpass',
  'nordpass',
  '$recycle.bin',
  'system volume information',
])

const SENSITIVE_SUBPATHS: readonly string[] = [
  'library/keychains',
  'library/cookies',
  'library/accounts',
  'library/mail',
  'library/messages',
  'library/safari',
  'library/application support/google/chrome',
  'library/application support/firefox',
  'library/application support/microsoft edge',
  'library/application support/bravesoftware',
  'appdata/local/microsoft/credentials',
  'appdata/roaming/microsoft/protect',
  'appdata/local/microsoft/vault',
  'appdata/local/google/chrome/user data',
  'appdata/local/microsoft/edge/user data',
  'appdata/roaming/mozilla/firefox',
  '.local/share/keyrings',
  '.local/share/kwalletd',
  '.local/share/trash',
  '.config/google-chrome',
  '.config/chromium',
  '.config/bravesoftware',
  '.config/microsoft-edge',
  '.config/1password',
  '.config/bitwarden',
  '.config/keepassxc',
]

const SENSITIVE_EXACT_FILENAMES: ReadonlySet<string> = new Set([
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'authorized_keys',
  'known_hosts',
  '.netrc',
  '_netrc',
  '.npmrc',
  '.pypirc',
  '.git-credentials',
  '.pgpass',
  '.my.cnf',
  '.htpasswd',
  'cookies.sqlite',
  'logins.json',
  'key4.db',
  'key3.db',
  'login data',
  'web data',
  'wallet.dat',
  'shadow',
  'gshadow',
  'master.passwd',
  'sam',
  'ntuser.dat',
  'credentials',
  'credentials.json',
])

const SAFE_ENV_TEMPLATE_NAMES: ReadonlySet<string> = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
])

const SENSITIVE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.pem',
  '.key',
  '.p8',
  '.p12',
  '.pfx',
  '.pkcs12',
  '.jks',
  '.keystore',
  '.jwk',
  '.kdbx',
  '.kdb',
  '.1pux',
  '.keychain',
  '.keychain-db',
  '.gpg',
  '.pgp',
  '.age',
  '.ppk',
  '.ovpn',
])

const DANGEROUS_POSIX_SYSTEM_ROOTS: ReadonlySet<string> = new Set([
  '/',
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/root',
  '/sbin',
  '/bin',
  '/usr',
  '/lib',
  '/lib64',
  '/system',
  '/private/etc',
  '/private/var/db',
  '/library',
])

const PRIVATE_KEY_CONTENT_RE =
  /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|OPENSSH PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----/

const INLINE_SECRET_TOKEN_RE =
  /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~-]{12,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g

const INLINE_SECRET_ASSIGNMENT_RE =
  /(\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|auth[_-]?token)\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s#;]+)/gi

function stripAnsiEscapes(value: string): string {
  let out = ''
  let i = 0
  while (i < value.length) {
    if (value.charCodeAt(i) === 0x1b) {
      const next = value[i + 1]
      if (next === '[') {
        i += 2
        while (i < value.length) {
          const code = value.charCodeAt(i)
          i++
          if (code >= 0x40 && code <= 0x7e) break
        }
        continue
      }
      if (next === ']') {
        i += 2
        while (i < value.length) {
          const code = value.charCodeAt(i)
          if (code === 0x07) {
            i++
            break
          }
          if (code === 0x1b && value[i + 1] === '\\') {
            i += 2
            break
          }
          i++
        }
        continue
      }
      i += 2
      continue
    }
    out += value[i]
    i++
  }
  return out
}

function stripUnsafePreviewChars(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    const isUnsafeControl =
      (code <= 0x08 || (code >= 0x0b && code <= 0x1f) || (code >= 0x7f && code <= 0x9f)) &&
      code !== 0x09 &&
      code !== 0x0a
    const isBidiOverride = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)
    if (isUnsafeControl || isBidiOverride) continue
    out += value[i]
  }
  return out
}

const idToEntry = new Map<string, RegisteredFile>()
const canonicalToId = new Map<string, string>()

let privacySettings: FileSearchPrivacySettings = DEFAULT_PRIVACY_SETTINGS

function getSupportedPlatform(): SupportedPlatform {
  const platform = process.platform
  if (platform === 'linux' || platform === 'darwin' || platform === 'win32') {
    return platform
  }
  throw new LauncherFilesError(
    'unsupported',
    `Local launcher file and system actions are not supported on platform "${platform}".`,
  )
}

function isErrnoCode(error: unknown, ...codes: string[]): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false
  }
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && codes.includes(code)
}

function hasControlChars(value: string, allowTab = false): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (allowTab && code === 0x09) continue
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isWindowsDrivePath(filePath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('\\\\')
}

function normalizeForComparison(filePath: string, platform: SupportedPlatform): string {
  if (platform === 'win32' || isWindowsDrivePath(filePath)) {
    const normalized = win32.normalize(filePath).replace(/[\\/]+$/, '')
    return /^[A-Za-z]:$/.test(normalized)
      ? normalized.toLowerCase() + '\\'
      : normalized.toLowerCase()
  }
  const normalized = posix.normalize(filePath).replace(/\/+$/, '')
  return normalized || '/'
}

function isPathInsideRoot(candidate: string, root: string, platform: SupportedPlatform): boolean {
  const normCandidate = normalizeForComparison(candidate, platform)
  const normRoot = normalizeForComparison(root, platform)
  if (normCandidate === normRoot) return true
  const sep = platform === 'win32' || isWindowsDrivePath(normRoot) ? '\\' : '/'
  const prefix = normRoot.endsWith(sep) ? normRoot : normRoot + sep
  return normCandidate.startsWith(prefix)
}

function splitPathSegments(filePath: string): string[] {
  return filePath
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0 && !/^[A-Za-z]:$/.test(segment))
}

function pathBasename(filePath: string): string {
  return isWindowsDrivePath(filePath) ? win32.basename(filePath) : basename(filePath)
}

function pathDirname(filePath: string): string {
  return isWindowsDrivePath(filePath) ? win32.dirname(filePath) : dirname(filePath)
}

function isDangerousSystemRoot(rawPath: string, platform: SupportedPlatform): boolean {
  const normalized = normalizeForComparison(rawPath, platform)
  if (platform === 'win32' || isWindowsDrivePath(rawPath)) {
    if (/^[a-z]:\\?$/.test(normalized)) return true
    const winRoot = normalizeForComparison(process.env.SystemRoot || 'C:\\Windows', 'win32')
    if (isPathInsideRoot(normalized, winRoot, 'win32')) return true
    const programData = normalizeForComparison(
      process.env.ProgramData || 'C:\\ProgramData',
      'win32',
    )
    if (normalized === programData) return true
    return false
  }
  const lower = normalized.toLowerCase()
  if (DANGEROUS_POSIX_SYSTEM_ROOTS.has(lower)) return true
  return (
    lower.startsWith('/etc/') ||
    lower.startsWith('/proc/') ||
    lower.startsWith('/sys/') ||
    lower.startsWith('/dev/') ||
    lower.startsWith('/system/') ||
    lower.startsWith('/private/etc/') ||
    lower.startsWith('/private/var/db/')
  )
}

function isSensitivePath(filePath: string, platform: SupportedPlatform): boolean {
  const segments = splitPathSegments(filePath)
  const lowerSegments = segments.map((segment) => segment.toLowerCase())
  for (const segment of lowerSegments) {
    if (SENSITIVE_DIR_SEGMENTS.has(segment)) return true
  }

  const slashPath = '/' + lowerSegments.join('/')
  for (const subpath of SENSITIVE_SUBPATHS) {
    if (slashPath.includes('/' + subpath + '/') || slashPath.endsWith('/' + subpath)) {
      return true
    }
  }

  const name = lowerSegments[lowerSegments.length - 1]
  if (!name) return true

  if (SENSITIVE_EXACT_FILENAMES.has(name)) return true
  if ((name === '.env' || name.startsWith('.env.')) && !SAFE_ENV_TEMPLATE_NAMES.has(name)) {
    return true
  }

  const ext = extname(name).toLowerCase()
  if (SENSITIVE_EXTENSIONS.has(ext) && !(platform === 'darwin' && ext === '.key')) return true

  if (isDangerousSystemRoot(filePath, platform)) return true

  return false
}

function isHiddenRelativeToRoots(
  filePath: string,
  roots: readonly string[],
  platform: SupportedPlatform,
): boolean {
  for (const root of roots) {
    if (!isPathInsideRoot(filePath, root, platform)) continue
    const normCandidate = normalizeForComparison(filePath, platform)
    const normRoot = normalizeForComparison(root, platform)
    const relative = normCandidate.slice(normRoot.length).replace(/^[\\/]+/, '')
    if (!relative) return false
    const segments = relative.split(/[\\/]+/)
    return segments.some((segment) => segment.startsWith('.'))
  }
  const segments = splitPathSegments(filePath)
  return segments.some((segment) => segment.startsWith('.'))
}

function isExcludedByUserPolicy(
  filePath: string,
  excludedPaths: readonly string[],
  platform: SupportedPlatform,
): boolean {
  if (excludedPaths.length === 0) return false
  const lowerSegments = new Set(splitPathSegments(filePath).map((segment) => segment.toLowerCase()))
  for (const raw of excludedPaths) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (isAbsolute(trimmed) || isWindowsDrivePath(trimmed)) {
      if (isPathInsideRoot(filePath, trimmed, platform)) return true
    } else if (lowerSegments.has(trimmed.toLowerCase())) {
      return true
    }
  }
  return false
}

async function resolveAllowedRoots(platform: SupportedPlatform): Promise<string[]> {
  const configured = privacySettings.allowedRoots
  const rawRoots = configured.length > 0 ? [...configured] : [homedir()]
  const resolved: string[] = []
  const seen = new Set<string>()

  for (const rawRoot of rawRoots) {
    if (!rawRoot || hasControlChars(rawRoot)) continue
    const candidate = isWindowsDrivePath(rawRoot) ? win32.normalize(rawRoot) : resolve(rawRoot)
    if (isDangerousSystemRoot(candidate, platform)) continue

    let canonical = candidate
    try {
      canonical = await realpath(candidate)
    } catch {
      // Keep normalized path when running on a mocked platform or unreachable root.
    }
    if (isDangerousSystemRoot(canonical, platform)) continue

    const key = normalizeForComparison(canonical, platform)
    if (!seen.has(key)) {
      seen.add(key)
      resolved.push(canonical)
    }
  }

  return resolved
}

function isPathAllowedByPolicy(
  canonicalPath: string,
  roots: readonly string[],
  platform: SupportedPlatform,
): boolean {
  if (!privacySettings.enabled) return false
  if (roots.length === 0) return false
  if (!roots.some((root) => isPathInsideRoot(canonicalPath, root, platform))) return false
  if (isSensitivePath(canonicalPath, platform)) return false
  if (isExcludedByUserPolicy(canonicalPath, privacySettings.excludedPaths, platform)) return false
  if (!privacySettings.includeHidden && isHiddenRelativeToRoots(canonicalPath, roots, platform)) {
    return false
  }
  return true
}

function deleteRegistryEntry(id: string): void {
  const existing = idToEntry.get(id)
  if (!existing) return
  idToEntry.delete(id)
  const key = `${existing.platform}:${normalizeForComparison(existing.canonicalPath, existing.platform)}`
  if (canonicalToId.get(key) === id) {
    canonicalToId.delete(key)
  }
}

function registerOpaqueFile(
  canonicalPath: string,
  name: string,
  platform: SupportedPlatform,
): string {
  const canonicalKey = `${platform}:${normalizeForComparison(canonicalPath, platform)}`
  const existingId = canonicalToId.get(canonicalKey)
  if (existingId && idToEntry.has(existingId)) {
    const existing = idToEntry.get(existingId)!
    idToEntry.delete(existingId)
    idToEntry.set(existingId, {
      ...existing,
      canonicalPath,
      name,
      registeredAt: Date.now(),
    })
    return existingId
  }

  const id = FILE_ID_PREFIX + randomBytes(16).toString('base64url')
  idToEntry.set(id, {
    canonicalPath,
    name,
    platform,
    registeredAt: Date.now(),
  })
  canonicalToId.set(canonicalKey, id)

  while (idToEntry.size > MAX_FILE_REGISTRY_ENTRIES) {
    const oldestId = idToEntry.keys().next().value
    if (oldestId === undefined) break
    deleteRegistryEntry(oldestId)
  }

  return id
}

function pruneDisallowedRegistryEntries(platform?: SupportedPlatform): void {
  if (!privacySettings.enabled) {
    clearFileRegistry()
    return
  }

  const currentPlatform =
    platform ??
    (process.platform === 'linux' || process.platform === 'darwin' || process.platform === 'win32'
      ? process.platform
      : undefined)

  for (const [id, entry] of [...idToEntry.entries()]) {
    if (currentPlatform && entry.platform !== currentPlatform) continue
    const rawRoots = (
      privacySettings.allowedRoots.length > 0 ? privacySettings.allowedRoots : [homedir()]
    ).map((root) => {
      try {
        return realpathSync(root)
      } catch {
        return root
      }
    })
    const allowed =
      rawRoots.some((root) => isPathInsideRoot(entry.canonicalPath, root, entry.platform)) &&
      !isSensitivePath(entry.canonicalPath, entry.platform) &&
      !isExcludedByUserPolicy(entry.canonicalPath, privacySettings.excludedPaths, entry.platform) &&
      (privacySettings.includeHidden ||
        !isHiddenRelativeToRoots(entry.canonicalPath, rawRoots, entry.platform))
    if (!allowed) {
      deleteRegistryEntry(id)
    }
  }
}

export function clearFileRegistry(): void {
  idToEntry.clear()
  canonicalToId.clear()
}

export function getLauncherFilesPrivacy(): FileSearchPrivacySettings {
  return {
    ...privacySettings,
    allowedRoots: [...privacySettings.allowedRoots],
    excludedPaths: [...privacySettings.excludedPaths],
  }
}

export function configureLauncherFilesPrivacy(
  patch: Partial<FileSearchPrivacySettings>,
): FileSearchPrivacySettings {
  const platform =
    process.platform === 'linux' || process.platform === 'darwin' || process.platform === 'win32'
      ? process.platform
      : 'linux'

  let nextAllowedRoots = privacySettings.allowedRoots
  if (patch.allowedRoots !== undefined) {
    const validated: string[] = []
    for (const root of patch.allowedRoots) {
      if (typeof root !== 'string' || !root.trim() || hasControlChars(root)) {
        throw new LauncherFilesError('invalid-query', 'Allowed search roots must be valid paths.')
      }
      const trimmed = root.trim()
      if (!isAbsolute(trimmed) && !isWindowsDrivePath(trimmed)) {
        throw new LauncherFilesError(
          'invalid-query',
          `Allowed search root must be an absolute path: ${trimmed}`,
        )
      }
      if (isDangerousSystemRoot(trimmed, platform)) {
        throw new LauncherFilesError(
          'blocked',
          `System root cannot be added to allowed search roots: ${trimmed}`,
        )
      }
      validated.push(trimmed)
    }
    nextAllowedRoots = Object.freeze(validated)
  }

  let nextExcludedPaths = privacySettings.excludedPaths
  if (patch.excludedPaths !== undefined) {
    const validated: string[] = []
    for (const entry of patch.excludedPaths) {
      if (typeof entry !== 'string' || !entry.trim() || hasControlChars(entry)) {
        throw new LauncherFilesError('invalid-query', 'Excluded paths must be non-empty strings.')
      }
      validated.push(entry.trim())
    }
    nextExcludedPaths = Object.freeze(validated)
  }

  privacySettings = Object.freeze({
    enabled: patch.enabled ?? privacySettings.enabled,
    allowPreview: patch.allowPreview ?? privacySettings.allowPreview,
    allowReveal: patch.allowReveal ?? privacySettings.allowReveal,
    allowOpen: patch.allowOpen ?? privacySettings.allowOpen,
    allowSystemActions: patch.allowSystemActions ?? privacySettings.allowSystemActions,
    includeHidden: patch.includeHidden ?? privacySettings.includeHidden,
    allowedRoots: nextAllowedRoots,
    excludedPaths: nextExcludedPaths,
  })

  pruneDisallowedRegistryEntries()
  return getLauncherFilesPrivacy()
}

export function resetLauncherFilesPrivacy(): FileSearchPrivacySettings {
  privacySettings = DEFAULT_PRIVACY_SETTINGS
  clearFileRegistry()
  return getLauncherFilesPrivacy()
}

function windowsPowerShellPath(): string {
  return win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
}

function hasLinuxGraphicalSession(): boolean {
  return Boolean(process.env.DISPLAY?.trim() || process.env.WAYLAND_DISPLAY?.trim())
}

function execCommand(
  file: string,
  args: string[],
  options: { timeout: number; stdin?: string },
): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = execFile(
      file,
      args,
      {
        timeout: options.timeout,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: MAX_COMMAND_BUFFER_BYTES,
      },
      (error, stdout) => {
        if (error) {
          rejectPromise(error)
          return
        }
        resolvePromise(stdout)
      },
    )
    if (options.stdin !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(options.stdin)
    }
  })
}

function spawnDetachedCommand(file: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const child = spawn(file, args, {
      detached: true,
      stdio: 'ignore',
      shell: false,
      windowsHide: false,
    })

    child.once('error', (error) => {
      if (settled) return
      settled = true
      rejectPromise(error)
    })

    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolvePromise()
    })
  })
}

async function isExecutableFile(targetPath: string, platform: SupportedPlatform): Promise<boolean> {
  try {
    await access(targetPath, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function findExecutableOnPath(
  commands: readonly string[],
  platform: SupportedPlatform,
): Promise<string | undefined> {
  const pathEnv = process.env.PATH || ''
  const dirs = pathEnv.split(delimiter).filter(Boolean)
  for (const command of commands) {
    if (isAbsolute(command) || isWindowsDrivePath(command)) {
      if (await isExecutableFile(command, platform)) return command
      continue
    }
    for (const dir of dirs) {
      if (await isExecutableFile(join(dir, command), platform)) {
        return command
      }
    }
  }
  return undefined
}

function linuxDisplaySettingsCandidates(): Array<{ command: string; args: string[] }> {
  const desktopTokens = new Set(
    (process.env.XDG_CURRENT_DESKTOP || '')
      .toLowerCase()
      .split(/[:;,\s]+/)
      .filter(Boolean),
  )

  const ordered: Array<{ command: string; args: string[] }> = []
  const seen = new Set<string>()
  const add = (command: string, args: string[]) => {
    const key = `${command}\0${args.join('\0')}`
    if (seen.has(key)) return
    seen.add(key)
    ordered.push({ command, args })
  }

  if (
    desktopTokens.has('gnome') ||
    desktopTokens.has('ubuntu') ||
    desktopTokens.has('pop') ||
    desktopTokens.has('unity') ||
    desktopTokens.has('budgie')
  ) {
    add('gnome-control-center', ['display'])
  }
  if (desktopTokens.has('kde') || desktopTokens.has('plasma')) {
    add('systemsettings', ['kcm_kscreen'])
    add('systemsettings5', ['kcm_kscreen'])
    add('kcmshell6', ['kcm_kscreen'])
  }
  if (desktopTokens.has('xfce')) {
    add('xfce4-display-settings', [])
  }
  if (desktopTokens.has('x-cinnamon') || desktopTokens.has('cinnamon')) {
    add('cinnamon-settings', ['display'])
  }
  if (desktopTokens.has('mate')) {
    add('mate-display-properties', [])
  }
  if (desktopTokens.has('lxqt')) {
    add('lxqt-config-monitor', [])
  }

  add('gnome-control-center', ['display'])
  add('systemsettings', ['kcm_kscreen'])
  add('systemsettings5', ['kcm_kscreen'])
  add('kcmshell6', ['kcm_kscreen'])
  add('xfce4-display-settings', [])
  add('cinnamon-settings', ['display'])
  add('mate-display-properties', [])
  add('lxqt-config-monitor', [])
  add('arandr', [])

  return ordered
}

export async function getLauncherFilesAvailability(): Promise<LauncherFilesAvailability> {
  const platform = process.platform
  if (platform !== 'linux' && platform !== 'darwin' && platform !== 'win32') {
    const unavailable: LauncherCapabilityAvailability = {
      available: false,
      reason: `Unsupported platform "${platform}".`,
    }
    return {
      platform,
      supported: false,
      fileSearch: unavailable,
      filePreview: unavailable,
      fileReveal: unavailable,
      fileOpen: unavailable,
      systemActions: {
        'volume-up': unavailable,
        'volume-down': unavailable,
        mute: unavailable,
        'display-settings': unavailable,
      },
    }
  }

  const disabledReason = 'Disabled by privacy settings.'
  const fileEnabled = privacySettings.enabled

  let fileSearch: LauncherCapabilityAvailability
  if (!fileEnabled) {
    fileSearch = { available: false, reason: disabledReason }
  } else if (platform === 'darwin') {
    const hasSpotlight = await isExecutableFile('/usr/bin/mdfind', 'darwin')
    fileSearch = { available: true, backend: hasSpotlight ? 'spotlight' : 'filesystem' }
  } else if (platform === 'win32') {
    const hasPowerShell = await isExecutableFile(windowsPowerShellPath(), 'win32')
    fileSearch = { available: true, backend: hasPowerShell ? 'windows-search' : 'filesystem' }
  } else {
    const indexer = await findExecutableOnPath(
      ['localsearch', 'tracker3', 'baloosearch6', 'baloosearch', 'plocate'],
      'linux',
    )
    fileSearch = { available: true, backend: indexer ?? 'filesystem' }
  }

  const filePreview: LauncherCapabilityAvailability =
    !fileEnabled || !privacySettings.allowPreview
      ? { available: false, reason: disabledReason }
      : { available: true, backend: 'builtin' }

  let fileReveal: LauncherCapabilityAvailability
  if (!fileEnabled || !privacySettings.allowReveal) {
    fileReveal = { available: false, reason: disabledReason }
  } else if (platform === 'darwin') {
    const hasOpen = await isExecutableFile('/usr/bin/open', 'darwin')
    fileReveal = hasOpen
      ? { available: true, backend: 'finder' }
      : { available: false, reason: '/usr/bin/open is not available.' }
  } else if (platform === 'win32') {
    const hasPowerShell = await isExecutableFile(windowsPowerShellPath(), 'win32')
    fileReveal = hasPowerShell
      ? { available: true, backend: 'explorer' }
      : { available: false, reason: 'Windows PowerShell is not available.' }
  } else if (!hasLinuxGraphicalSession()) {
    fileReveal = { available: false, reason: 'Requires an active graphical desktop session.' }
  } else {
    const tool = await findExecutableOnPath(['gdbus', 'xdg-open'], 'linux')
    fileReveal = tool
      ? { available: true, backend: tool }
      : { available: false, reason: 'Neither gdbus nor xdg-open is installed.' }
  }

  let fileOpen: LauncherCapabilityAvailability
  if (!fileEnabled || !privacySettings.allowOpen) {
    fileOpen = { available: false, reason: disabledReason }
  } else if (platform === 'darwin') {
    const hasOpen = await isExecutableFile('/usr/bin/open', 'darwin')
    fileOpen = hasOpen
      ? { available: true, backend: 'open' }
      : { available: false, reason: '/usr/bin/open is not available.' }
  } else if (platform === 'win32') {
    const hasPowerShell = await isExecutableFile(windowsPowerShellPath(), 'win32')
    fileOpen = hasPowerShell
      ? { available: true, backend: 'shell-execute' }
      : { available: false, reason: 'Windows PowerShell is not available.' }
  } else if (!hasLinuxGraphicalSession()) {
    fileOpen = { available: false, reason: 'Requires an active graphical desktop session.' }
  } else {
    const tool = await findExecutableOnPath(['xdg-open', 'gio'], 'linux')
    fileOpen = tool
      ? { available: true, backend: tool }
      : { available: false, reason: 'Neither xdg-open nor gio is installed.' }
  }

  let volumeAvail: LauncherCapabilityAvailability
  let displayAvail: LauncherCapabilityAvailability

  if (!privacySettings.allowSystemActions) {
    volumeAvail = { available: false, reason: disabledReason }
    displayAvail = { available: false, reason: disabledReason }
  } else if (platform === 'darwin') {
    const hasOsascript = await isExecutableFile('/usr/bin/osascript', 'darwin')
    volumeAvail = hasOsascript
      ? { available: true, backend: 'osascript' }
      : { available: false, reason: '/usr/bin/osascript is not available.' }
    const hasOpen = await isExecutableFile('/usr/bin/open', 'darwin')
    displayAvail = hasOpen
      ? { available: true, backend: 'system-settings' }
      : { available: false, reason: '/usr/bin/open is not available.' }
  } else if (platform === 'win32') {
    const hasPowerShell = await isExecutableFile(windowsPowerShellPath(), 'win32')
    volumeAvail = hasPowerShell
      ? { available: true, backend: 'win32-media-key' }
      : { available: false, reason: 'Windows PowerShell is not available.' }
    displayAvail = hasPowerShell
      ? { available: true, backend: 'ms-settings' }
      : { available: false, reason: 'Windows PowerShell is not available.' }
  } else {
    const audioTool = await findExecutableOnPath(['wpctl', 'pactl', 'amixer'], 'linux')
    volumeAvail = audioTool
      ? { available: true, backend: audioTool }
      : { available: false, reason: 'No audio control tool (wpctl, pactl, amixer) found.' }
    if (!hasLinuxGraphicalSession()) {
      displayAvail = { available: false, reason: 'Requires an active graphical desktop session.' }
    } else {
      const displayCommands = linuxDisplaySettingsCandidates().map((item) => item.command)
      const displayTool = await findExecutableOnPath(displayCommands, 'linux')
      displayAvail = displayTool
        ? { available: true, backend: displayTool }
        : { available: false, reason: 'No supported desktop display settings application found.' }
    }
  }

  return {
    platform,
    supported: true,
    fileSearch,
    filePreview,
    fileReveal,
    fileOpen,
    systemActions: {
      'volume-up': volumeAvail,
      'volume-down': volumeAvail,
      mute: volumeAvail,
      'display-settings': displayAvail,
    },
  }
}

function parseSearchQuery(raw: string): { normalized: string; tokens: string[] } | null {
  if (typeof raw !== 'string') {
    throw new LauncherFilesError('invalid-query', 'Search query must be a string.')
  }
  if (hasControlChars(raw, true)) {
    throw new LauncherFilesError('invalid-query', 'Search query cannot contain control characters.')
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_QUERY_LENGTH) {
    throw new LauncherFilesError(
      'invalid-query',
      `Search query must be at most ${MAX_QUERY_LENGTH} characters.`,
    )
  }
  const normalized = trimmed.toLowerCase()
  const tokens = normalized.split(/\s+/).filter(Boolean).slice(0, MAX_QUERY_TOKENS)
  if (tokens.length === 0) return null
  return { normalized, tokens }
}

function pickPrimarySearchToken(tokens: readonly string[]): string {
  let longest = tokens[0]!
  for (const token of tokens) {
    if (token.length > longest.length) {
      longest = token
    }
  }
  return longest
}

function scoreCandidate(
  canonicalPath: string,
  roots: readonly string[],
  normalizedQuery: string,
  tokens: readonly string[],
  platform: SupportedPlatform,
): number | null {
  const name = pathBasename(canonicalPath)
  const lowerName = name.toLowerCase()
  const stem = extname(lowerName) ? lowerName.slice(0, -extname(lowerName).length) : lowerName

  let relative = canonicalPath
  const normCandidate = normalizeForComparison(canonicalPath, platform)
  for (const root of roots) {
    if (isPathInsideRoot(canonicalPath, root, platform)) {
      const normRoot = normalizeForComparison(root, platform)
      relative = normCandidate.slice(normRoot.length).replace(/^[\\/]+/, '')
      break
    }
  }
  const lowerRelative = relative.toLowerCase()

  const allInName = tokens.every((token) => lowerName.includes(token))
  const allInRelative = allInName || tokens.every((token) => lowerRelative.includes(token))
  if (!allInRelative) return null

  const depthPenalty = splitPathSegments(relative).length * 2
  if (lowerName === normalizedQuery || stem === normalizedQuery) return 1000 - depthPenalty
  if (lowerName.startsWith(normalizedQuery)) return 850 - depthPenalty
  if (lowerName.includes(normalizedQuery)) return 700 - depthPenalty
  if (allInName) return 550 - depthPenalty
  return 300 - depthPenalty
}

function parseLinuxFileList(stdout: string, nulSeparated: boolean): string[] {
  const rawItems = nulSeparated ? stdout.split('\0') : stdout.split(/\r?\n/)
  const paths: string[] = []
  for (const rawLine of rawItems) {
    const cleaned = stripAnsiEscapes(rawLine).trim()
    if (!cleaned) continue
    if (cleaned.startsWith('file://')) {
      const token = cleaned.split(/\s+/)[0]
      if (!token) continue
      try {
        paths.push(fileURLToPath(token))
      } catch {
        // Ignore malformed file URIs.
      }
      continue
    }
    const uriMatch = /\bfile:\/\/[^\s"'<>]+/.exec(cleaned)
    if (uriMatch) {
      try {
        paths.push(fileURLToPath(uriMatch[0]))
      } catch {
        // Ignore malformed file URIs.
      }
      continue
    }
    if (cleaned.startsWith('/')) {
      paths.push(cleaned)
    }
  }
  return paths
}

async function searchDarwinNative(
  roots: readonly string[],
  tokens: readonly string[],
): Promise<string[]> {
  const primary = pickPrimarySearchToken(tokens)
  const args = ['-0']
  for (const root of roots) {
    args.push('-onlyin', root)
  }
  args.push('-name', primary)

  try {
    const stdout = await execCommand('/usr/bin/mdfind', args, {
      timeout: SEARCH_COMMAND_TIMEOUT_MS,
    })
    return stdout
      .split('\0')
      .map((entry) => entry.trim())
      .filter((entry) => entry.startsWith('/'))
      .slice(0, MAX_NATIVE_CANDIDATES)
  } catch {
    return []
  }
}

async function searchLinuxNative(tokens: readonly string[]): Promise<string[]> {
  const primary = pickPrimarySearchToken(tokens)
  const strategies: Array<{ command: string; args: string[]; nulSeparated: boolean }> = [
    {
      command: 'localsearch',
      args: ['search', '--files', '--limit', String(MAX_NATIVE_CANDIDATES), '--', primary],
      nulSeparated: false,
    },
    {
      command: 'tracker3',
      args: ['search', '--files', '--limit', String(MAX_NATIVE_CANDIDATES), '--', primary],
      nulSeparated: false,
    },
    {
      command: 'baloosearch6',
      args: ['-l', String(MAX_NATIVE_CANDIDATES), '--', primary],
      nulSeparated: false,
    },
    {
      command: 'baloosearch',
      args: ['-l', String(MAX_NATIVE_CANDIDATES), '--', primary],
      nulSeparated: false,
    },
    {
      command: 'plocate',
      args: ['-i', '-l', String(MAX_NATIVE_CANDIDATES), '-0', '--', primary],
      nulSeparated: true,
    },
  ]

  for (const strategy of strategies) {
    try {
      const stdout = await execCommand(strategy.command, strategy.args, {
        timeout: SEARCH_COMMAND_TIMEOUT_MS,
      })
      const parsed = parseLinuxFileList(stdout, strategy.nulSeparated).slice(
        0,
        MAX_NATIVE_CANDIDATES,
      )
      if (parsed.length > 0) return parsed
      return []
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) continue
      return []
    }
  }
  return []
}

const WIN32_SEARCH_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
if (-not $req -or -not $req.token -or -not $req.roots) {
  Write-Output '[]'
  exit 0
}
function Escape-SqlLike([string]$value) {
  return $value.Replace("'", "''").Replace('[', '[[]').Replace('%', '[%]').Replace('_', '[_]')
}
$escapedToken = Escape-SqlLike ([string]$req.token)
$scopeClauses = @()
foreach ($root in @($req.roots)) {
  if (-not $root) { continue }
  $uriRoot = ([string]$root).Replace('\', '/').TrimEnd('/')
  $escapedRoot = $uriRoot.Replace("'", "''")
  $scopeClauses += "SCOPE='file:$escapedRoot'"
}
if ($scopeClauses.Count -eq 0) {
  Write-Output '[]'
  exit 0
}
$limit = [Math]::Min(120, [Math]::Max(1, [int]$req.limit))
$whereScopes = '(' + ($scopeClauses -join ' OR ') + ')'
$sql = "SELECT TOP $limit System.ItemPathDisplay FROM SystemIndex WHERE $whereScopes AND System.ItemNameDisplay LIKE '%$escapedToken%' AND System.ItemType <> 'Directory'"
$conn = New-Object -ComObject ADODB.Connection
$rs = New-Object -ComObject ADODB.Recordset
$results = New-Object System.Collections.Generic.List[string]
try {
  $conn.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';")
  $rs.Open($sql, $conn)
  while (-not $rs.EOF) {
    $path = [string]$rs.Fields.Item('System.ItemPathDisplay').Value
    if ($path) { [void]$results.Add($path) }
    $rs.MoveNext()
  }
} finally {
  if ($rs.State -ne 0) { $rs.Close() }
  if ($conn.State -ne 0) { $conn.Close() }
}
ConvertTo-Json -Compress -InputObject @($results)
`

async function searchWin32Native(
  roots: readonly string[],
  tokens: readonly string[],
): Promise<string[]> {
  const primary = pickPrimarySearchToken(tokens)
  try {
    const stdout = await execCommand(
      windowsPowerShellPath(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN32_SEARCH_SCRIPT],
      {
        timeout: WIN32_COMMAND_TIMEOUT_MS,
        stdin: JSON.stringify({
          token: primary,
          roots,
          limit: MAX_NATIVE_CANDIDATES,
        }),
      },
    )
    const cleaned = stdout.replace(/^\uFEFF/, '').trim()
    if (!cleaned) return []
    const parsed: unknown = JSON.parse(cleaned)
    if (typeof parsed === 'string') return [parsed]
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_NATIVE_CANDIDATES)
  } catch {
    return []
  }
}

async function searchFilesystemFallback(
  roots: readonly string[],
  normalizedQuery: string,
  tokens: readonly string[],
  platform: SupportedPlatform,
): Promise<string[]> {
  const matches: string[] = []
  const queue: Array<{ dir: string; depth: number }> = roots.map((root) => ({
    dir: root,
    depth: 0,
  }))
  const visitedDirs = new Set<string>()
  const deadline = Date.now() + WALK_TIMEOUT_MS
  let dirsVisited = 0
  let entriesScanned = 0

  while (
    queue.length > 0 &&
    dirsVisited < MAX_WALK_DIRS &&
    entriesScanned < MAX_WALK_ENTRIES &&
    matches.length < MAX_NATIVE_CANDIDATES &&
    Date.now() < deadline
  ) {
    const current = queue.shift()!
    const dirKey = normalizeForComparison(current.dir, platform)
    if (visitedDirs.has(dirKey)) continue
    visitedDirs.add(dirKey)
    dirsVisited++

    let entries
    try {
      entries = await readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (entriesScanned >= MAX_WALK_ENTRIES || matches.length >= MAX_NATIVE_CANDIDATES) break
      entriesScanned++

      const entryName = entry.name
      if (!entryName) continue
      if (!privacySettings.includeHidden && entryName.startsWith('.')) continue

      const fullPath = join(current.dir, entryName)
      const lowerName = entryName.toLowerCase()

      if (entry.isSymbolicLink()) {
        // Never traverse symlinked directories or follow unverified symlinks during walk.
        continue
      }

      if (entry.isDirectory()) {
        if (current.depth >= MAX_WALK_DEPTH) continue
        if (WALK_SKIP_DIRECTORIES.has(lowerName) || SENSITIVE_DIR_SEGMENTS.has(lowerName)) continue
        if (isSensitivePath(fullPath, platform)) continue
        if (isExcludedByUserPolicy(fullPath, privacySettings.excludedPaths, platform)) continue
        queue.push({ dir: fullPath, depth: current.depth + 1 })
        continue
      }

      if (!entry.isFile()) continue
      if (scoreCandidate(fullPath, roots, normalizedQuery, tokens, platform) !== null) {
        matches.push(fullPath)
      }
    }
  }

  return matches
}

// Modern Keynote documents are ZIP archives. Keep private keys out of search and actions.
async function isKeynoteDocument(path: string) {
  try {
    const file = await openFileHandle(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW)
    try {
      const header = Buffer.alloc(4)
      await file.read(header, 0, header.length, 0)
      return header.readUInt32LE() === 0x04034b50
    } finally {
      await file.close()
    }
  } catch {
    return false
  }
}

async function validateSearchCandidates(
  candidates: readonly string[],
  roots: readonly string[],
  normalizedQuery: string,
  tokens: readonly string[],
  platform: SupportedPlatform,
): Promise<Array<{ canonicalPath: string; name: string; score: number }>> {
  const validated: Array<{ canonicalPath: string; name: string; score: number }> = []
  const seen = new Set<string>()

  for (const candidate of candidates) {
    if (!candidate || hasControlChars(candidate)) continue
    if (!isAbsolute(candidate) && !isWindowsDrivePath(candidate)) continue

    let canonicalPath: string
    try {
      canonicalPath = await realpath(candidate)
    } catch {
      continue
    }

    const key = normalizeForComparison(canonicalPath, platform)
    if (seen.has(key)) continue
    seen.add(key)

    if (!isPathAllowedByPolicy(canonicalPath, roots, platform)) continue

    let fileStat
    try {
      fileStat = await stat(canonicalPath)
    } catch {
      continue
    }
    if (!fileStat.isFile()) continue
    if (
      platform === 'darwin' &&
      key.toLowerCase().endsWith('.key') &&
      !(await isKeynoteDocument(canonicalPath))
    )
      continue

    const score = scoreCandidate(canonicalPath, roots, normalizedQuery, tokens, platform)
    if (score === null) continue

    validated.push({
      canonicalPath,
      name: pathBasename(canonicalPath),
      score,
    })
  }

  validated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.canonicalPath.length !== b.canonicalPath.length) {
      return a.canonicalPath.length - b.canonicalPath.length
    }
    return a.name.localeCompare(b.name)
  })

  return validated.slice(0, MAX_SEARCH_RESULTS)
}

export async function searchFiles(query: string): Promise<Array<FileSearchResult>> {
  const platform = getSupportedPlatform()
  const parsed = parseSearchQuery(query)
  if (!parsed) return []
  if (!privacySettings.enabled) return []

  const roots = await resolveAllowedRoots(platform)
  if (roots.length === 0) return []

  let rawCandidates: string[]
  if (platform === 'darwin') {
    rawCandidates = await searchDarwinNative(roots, parsed.tokens)
  } else if (platform === 'win32') {
    rawCandidates = await searchWin32Native(roots, parsed.tokens)
  } else {
    rawCandidates = await searchLinuxNative(parsed.tokens)
  }

  let validated = await validateSearchCandidates(
    rawCandidates,
    roots,
    parsed.normalized,
    parsed.tokens,
    platform,
  )

  if (validated.length === 0) {
    const fallbackCandidates = await searchFilesystemFallback(
      roots,
      parsed.normalized,
      parsed.tokens,
      platform,
    )
    validated = await validateSearchCandidates(
      fallbackCandidates,
      roots,
      parsed.normalized,
      parsed.tokens,
      platform,
    )
  }

  return validated.map((item) => ({
    id: registerOpaqueFile(item.canonicalPath, item.name, platform),
    name: item.name,
    path: item.canonicalPath,
  }))
}

async function resolveVerifiedFileForAction(
  id: string,
  action: FileAction,
  platform: SupportedPlatform,
): Promise<{ canonicalPath: string; name: string; stats: Stats }> {
  if (!FILE_ACTIONS.has(action)) {
    throw new LauncherFilesError('invalid-action', `Unsupported file action "${String(action)}".`)
  }
  if (typeof id !== 'string' || !FILE_ID_RE.test(id)) {
    throw new LauncherFilesError('invalid-id', 'Invalid or unrecognized file identifier.')
  }

  if (!privacySettings.enabled) {
    throw new LauncherFilesError('private', 'Local file actions are disabled by privacy settings.')
  }
  if (action === 'preview' && !privacySettings.allowPreview) {
    throw new LauncherFilesError('private', 'File previews are disabled by privacy settings.')
  }
  if ((action === 'reveal' || action === 'copy') && !privacySettings.allowReveal) {
    throw new LauncherFilesError('private', 'Revealing files is disabled by privacy settings.')
  }
  if (action === 'open' && !privacySettings.allowOpen) {
    throw new LauncherFilesError('private', 'Opening files is disabled by privacy settings.')
  }

  const entry = idToEntry.get(id)
  if (!entry || entry.platform !== platform) {
    throw new LauncherFilesError(
      'invalid-id',
      'File identifier is unknown or expired. Search for the file again.',
    )
  }

  const roots = await resolveAllowedRoots(platform)
  if (!isPathAllowedByPolicy(entry.canonicalPath, roots, platform)) {
    deleteRegistryEntry(id)
    throw new LauncherFilesError('private', 'Access to this file is blocked by privacy controls.')
  }

  let linkStats
  let liveCanonicalPath: string
  try {
    linkStats = await lstat(entry.canonicalPath)
    liveCanonicalPath = await realpath(entry.canonicalPath)
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT', 'ENOTDIR')) {
      deleteRegistryEntry(id)
      throw new LauncherFilesError('not-found', 'The file no longer exists on disk.')
    }
    if (isErrnoCode(error, 'EACCES', 'EPERM')) {
      throw new LauncherFilesError('permission-denied', 'Permission denied accessing this file.')
    }
    throw new LauncherFilesError('failed', 'Unable to inspect the target file.', { cause: error })
  }

  if (
    linkStats.isSymbolicLink() ||
    normalizeForComparison(liveCanonicalPath, platform) !==
      normalizeForComparison(entry.canonicalPath, platform)
  ) {
    deleteRegistryEntry(id)
    throw new LauncherFilesError(
      'blocked',
      'File path changed after search and was blocked for safety.',
    )
  }

  if (!linkStats.isFile()) {
    deleteRegistryEntry(id)
    throw new LauncherFilesError('blocked', 'Only regular files are supported for this action.')
  }

  if (
    !isPathAllowedByPolicy(liveCanonicalPath, roots, platform) ||
    (platform === 'darwin' &&
      liveCanonicalPath.toLowerCase().endsWith('.key') &&
      !(await isKeynoteDocument(liveCanonicalPath)))
  ) {
    deleteRegistryEntry(id)
    throw new LauncherFilesError('private', 'Access to this file is blocked by privacy controls.')
  }

  return {
    canonicalPath: liveCanonicalPath,
    name: pathBasename(liveCanonicalPath),
    stats: linkStats,
  }
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function isLikelyBinaryBuffer(buffer: Buffer): boolean {
  if (buffer.length === 0) return false
  let suspicious = 0
  for (let i = 0; i < buffer.length; i++) {
    const byte = buffer[i]!
    if (byte === 0x00) return true
    const isAllowedControl = byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x0c
    if ((byte < 0x20 && !isAllowedControl) || byte === 0x7f) {
      suspicious++
    }
  }
  return suspicious / buffer.length > 0.1
}

function sanitizePreviewText(raw: string, truncatedByBytes: boolean): string {
  const withoutBom = raw.replace(/^\uFEFF/, '')
  if (PRIVATE_KEY_CONTENT_RE.test(withoutBom)) {
    throw new LauncherFilesError(
      'private',
      'Files containing private keys are excluded from previews.',
    )
  }

  const normalized = stripUnsafePreviewChars(stripAnsiEscapes(withoutBom.replace(/\r\n?/g, '\n')))
    .replace(INLINE_SECRET_TOKEN_RE, '[REDACTED]')
    .replace(INLINE_SECRET_ASSIGNMENT_RE, '$1[REDACTED]')

  const lines = normalized.split('\n')
  let truncated = truncatedByBytes
  let selected = lines
  if (lines.length > MAX_PREVIEW_LINES) {
    selected = lines.slice(0, MAX_PREVIEW_LINES)
    truncated = true
  }

  let output = selected.join('\n')
  if (output.length > MAX_PREVIEW_CHARS) {
    output = output.slice(0, MAX_PREVIEW_CHARS).trimEnd()
    truncated = true
  }

  return truncated ? `${output}\n… (truncated)` : output
}

async function previewFile(
  canonicalPath: string,
  name: string,
  platform: SupportedPlatform,
): Promise<string> {
  const flags = fsConstants.O_RDONLY | (platform === 'win32' ? 0 : (fsConstants.O_NOFOLLOW ?? 0))

  let handle: Awaited<ReturnType<typeof openFileHandle>>
  try {
    handle = await openFileHandle(canonicalPath, flags)
  } catch (error) {
    if (isErrnoCode(error, 'ELOOP')) {
      throw new LauncherFilesError('blocked', 'Symlink swap detected while opening file preview.')
    }
    if (isErrnoCode(error, 'ENOENT')) {
      throw new LauncherFilesError('not-found', 'The file no longer exists on disk.')
    }
    if (isErrnoCode(error, 'EACCES', 'EPERM')) {
      throw new LauncherFilesError('permission-denied', 'Permission denied reading file preview.')
    }
    throw new LauncherFilesError('failed', 'Could not open file for preview.', { cause: error })
  }

  try {
    const fileStats = await handle.stat()
    if (!fileStats.isFile()) {
      throw new LauncherFilesError('blocked', 'Only regular files can be previewed.')
    }

    const modified = fileStats.mtime.toISOString().slice(0, 10)
    const ext = extname(name).toLowerCase()

    if (fileStats.size === 0) {
      return `Empty file (0 B, modified ${modified})`
    }

    if (ext && KNOWN_BINARY_EXTENSIONS.has(ext)) {
      const label = ext.slice(1).toUpperCase()
      return `Binary file (${label}, ${formatByteSize(fileStats.size)}, modified ${modified})`
    }

    const bytesToRead = Math.min(fileStats.size, MAX_PREVIEW_READ_BYTES)
    const buffer = Buffer.alloc(bytesToRead)
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, 0)
    const slice = buffer.subarray(0, bytesRead)

    if (isLikelyBinaryBuffer(slice)) {
      const label = ext ? ext.slice(1).toUpperCase() : 'binary'
      return `Binary file (${label}, ${formatByteSize(fileStats.size)}, modified ${modified})`
    }

    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice)
    return sanitizePreviewText(decoded, fileStats.size > bytesRead)
  } finally {
    await handle.close().catch(() => {})
  }
}

function encodeGVariantFileUri(canonicalPath: string): string {
  const uri = pathToFileURL(canonicalPath).href
  return uri
    .replace(/\\/g, '%5C')
    .replace(/'/g, '%27')
    .replace(/"/g, '%22')
    .replace(/\[/g, '%5B')
    .replace(/\]/g, '%5D')
}

const WIN32_REVEAL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
if (-not $req -or -not $req.path -or -not (Test-Path -LiteralPath $req.path -PathType Leaf)) {
  throw 'File not found'
}
Add-Type -Namespace Dovo -Name ShellReveal -MemberDefinition '
[System.Runtime.InteropServices.DllImport("shell32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern System.IntPtr ILCreateFromPathW(string pszPath);
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern int SHOpenFolderAndSelectItems(System.IntPtr pidlFolder, uint cidl, System.IntPtr apidl, uint dwFlags);
[System.Runtime.InteropServices.DllImport("shell32.dll")]
public static extern void ILFree(System.IntPtr pidl);
'
$pidl = [Dovo.ShellReveal]::ILCreateFromPathW([string]$req.path)
if ($pidl -eq [System.IntPtr]::Zero) { throw 'Unable to resolve shell item' }
try {
  $hr = [Dovo.ShellReveal]::SHOpenFolderAndSelectItems($pidl, 0, [System.IntPtr]::Zero, 0)
  if ($hr -ne 0) { throw "SHOpenFolderAndSelectItems failed: $hr" }
} finally {
  [Dovo.ShellReveal]::ILFree($pidl)
}
`

const WIN32_OPEN_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
if (-not $req -or -not $req.path -or -not (Test-Path -LiteralPath $req.path -PathType Leaf)) {
  throw 'File not found'
}
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = [string]$req.path
$psi.UseShellExecute = $true
$psi.Verb = 'open'
[void][System.Diagnostics.Process]::Start($psi)
`

async function revealFile(
  canonicalPath: string,
  name: string,
  platform: SupportedPlatform,
): Promise<string> {
  if (platform === 'darwin') {
    try {
      await execCommand('/usr/bin/open', ['-R', canonicalPath], {
        timeout: ACTION_COMMAND_TIMEOUT_MS,
      })
      return `Revealed ${name}`
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) {
        throw new LauncherFilesError('unsupported', '/usr/bin/open is not available on this Mac.')
      }
      throw new LauncherFilesError('failed', `Could not reveal ${name} in Finder.`, {
        cause: error,
      })
    }
  }

  if (platform === 'win32') {
    try {
      await execCommand(
        windowsPowerShellPath(),
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', WIN32_REVEAL_SCRIPT],
        {
          timeout: WIN32_COMMAND_TIMEOUT_MS,
          stdin: JSON.stringify({ path: canonicalPath }),
        },
      )
      return `Revealed ${name}`
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) {
        throw new LauncherFilesError('unsupported', 'Windows PowerShell is not available.')
      }
      throw new LauncherFilesError('failed', `Could not reveal ${name} in File Explorer.`, {
        cause: error,
      })
    }
  }

  if (!hasLinuxGraphicalSession()) {
    throw new LauncherFilesError(
      'unsupported',
      'Revealing files requires an active graphical desktop session.',
    )
  }

  const fileUri = encodeGVariantFileUri(canonicalPath)
  try {
    await execCommand(
      'gdbus',
      [
        'call',
        '--session',
        '--dest',
        'org.freedesktop.FileManager1',
        '--object-path',
        '/org/freedesktop/FileManager1',
        '--method',
        'org.freedesktop.FileManager1.ShowItems',
        `['${fileUri}']`,
        '',
      ],
      { timeout: ACTION_COMMAND_TIMEOUT_MS },
    )
    return `Revealed ${name}`
  } catch {
    // Fall back to opening the parent directory when FileManager1 D-Bus service is unavailable.
  }

  const parentDir = pathDirname(canonicalPath)
  try {
    await execCommand('xdg-open', [parentDir], { timeout: ACTION_COMMAND_TIMEOUT_MS })
    return `Revealed ${name}`
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new LauncherFilesError(
        'unsupported',
        'No Linux file manager launcher (gdbus or xdg-open) is available.',
      )
    }
    throw new LauncherFilesError('failed', `Could not reveal ${name} in file manager.`, {
      cause: error,
    })
  }
}

function assertSafeToOpen(
  canonicalPath: string,
  name: string,
  stats: Stats,
  platform: SupportedPlatform,
): void {
  if (name.includes(':') || (platform === 'win32' && /[. ]$/.test(name))) {
    throw new LauncherFilesError(
      'blocked',
      `Opening "${name}" is blocked for safety. Use preview or reveal instead.`,
    )
  }

  const ext = extname(name).toLowerCase()
  if (!ext || !SAFE_OPEN_EXTENSIONS.has(ext)) {
    throw new LauncherFilesError(
      'blocked',
      `Opening "${name}" is blocked for safety. Use preview or reveal instead.`,
    )
  }

  if (platform !== 'win32' && (stats.mode & 0o111) !== 0) {
    throw new LauncherFilesError(
      'blocked',
      `Opening executable file "${name}" is blocked for safety. Use preview or reveal instead.`,
    )
  }

  if (platform !== 'win32' && !canonicalPath.startsWith('/')) {
    throw new LauncherFilesError('blocked', 'Only absolute local file paths can be opened.')
  }
}

async function openSafeFile(
  canonicalPath: string,
  name: string,
  stats: Stats,
  platform: SupportedPlatform,
): Promise<string> {
  assertSafeToOpen(canonicalPath, name, stats, platform)

  if (platform === 'darwin') {
    try {
      await execCommand('/usr/bin/open', [canonicalPath], {
        timeout: ACTION_COMMAND_TIMEOUT_MS,
      })
      return `Opened ${name}`
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) {
        throw new LauncherFilesError('unsupported', '/usr/bin/open is not available on this Mac.')
      }
      throw new LauncherFilesError('failed', `Could not open ${name}.`, { cause: error })
    }
  }

  if (platform === 'win32') {
    try {
      await execCommand(
        windowsPowerShellPath(),
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN32_OPEN_SCRIPT],
        {
          timeout: WIN32_COMMAND_TIMEOUT_MS,
          stdin: JSON.stringify({ path: canonicalPath }),
        },
      )
      return `Opened ${name}`
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) {
        throw new LauncherFilesError('unsupported', 'Windows PowerShell is not available.')
      }
      throw new LauncherFilesError('failed', `Could not open ${name}.`, { cause: error })
    }
  }

  if (!hasLinuxGraphicalSession()) {
    throw new LauncherFilesError(
      'unsupported',
      'Opening files requires an active graphical desktop session.',
    )
  }

  const openers: Array<{ command: string; args: string[] }> = [
    { command: 'xdg-open', args: [canonicalPath] },
    { command: 'gio', args: ['open', canonicalPath] },
  ]

  let lastError: unknown
  let allMissing = true
  for (const opener of openers) {
    try {
      await execCommand(opener.command, opener.args, { timeout: ACTION_COMMAND_TIMEOUT_MS })
      return `Opened ${name}`
    } catch (error) {
      lastError = error
      if (isErrnoCode(error, 'ENOENT')) continue
      allMissing = false
      break
    }
  }

  if (allMissing) {
    throw new LauncherFilesError(
      'unsupported',
      'No Linux desktop file opener (xdg-open or gio) is available.',
    )
  }
  throw new LauncherFilesError('failed', `Could not open ${name}.`, { cause: lastError })
}

export async function fileAction(id: string, action: FileAction): Promise<string> {
  const platform = getSupportedPlatform()
  const verified = await resolveVerifiedFileForAction(id, action, platform)

  switch (action) {
    case 'copy':
      await writeFileClipboard(verified.canonicalPath, platform)
      return `Copied ${verified.name}`
    case 'preview':
      return previewFile(verified.canonicalPath, verified.name, platform)
    case 'reveal':
      return revealFile(verified.canonicalPath, verified.name, platform)
    case 'open':
      return openSafeFile(verified.canonicalPath, verified.name, verified.stats, platform)
  }
}

const DARWIN_VOLUME_SCRIPTS: Record<'volume-up' | 'volume-down' | 'mute', string> = {
  'volume-up': [
    'set currentVol to output volume of (get volume settings)',
    'set nextVol to currentVol + 5',
    'if nextVol > 100 then set nextVol to 100',
    'set volume output volume nextVol',
  ].join('\n'),
  'volume-down': [
    'set currentVol to output volume of (get volume settings)',
    'set nextVol to currentVol - 5',
    'if nextVol < 0 then set nextVol to 0',
    'set volume output volume nextVol',
  ].join('\n'),
  mute: [
    'set isMuted to output muted of (get volume settings)',
    'set volume output muted (not isMuted)',
  ].join('\n'),
}

const WIN32_VOLUME_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
$vk = switch ([string]$req.action) {
  'volume-up' { [byte]0xAF }
  'volume-down' { [byte]0xAE }
  'mute' { [byte]0xAD }
  default { throw 'Invalid system action' }
}
Add-Type -Namespace Dovo -Name VolumeKey -MemberDefinition '
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, System.UIntPtr dwExtraInfo);
'
$repeats = if ([string]$req.action -eq 'mute') { 1 } else { 2 }
for ($i = 0; $i -lt $repeats; $i++) {
  [Dovo.VolumeKey]::keybd_event($vk, 0, 0, [System.UIntPtr]::Zero)
  [Dovo.VolumeKey]::keybd_event($vk, 0, 2, [System.UIntPtr]::Zero)
}
`

const WIN32_DISPLAY_SETTINGS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Start-Process -FilePath 'ms-settings:display'
`

async function runDarwinSystemAction(action: SystemAction): Promise<void> {
  if (action === 'display-settings') {
    const uris = [
      'x-apple.systempreferences:com.apple.Displays-Settings.extension',
      'x-apple.systempreferences:com.apple.preference.displays',
    ]
    let lastError: unknown
    for (const uri of uris) {
      try {
        await execCommand('/usr/bin/open', [uri], { timeout: ACTION_COMMAND_TIMEOUT_MS })
        return
      } catch (error) {
        lastError = error
        if (isErrnoCode(error, 'ENOENT')) {
          throw new LauncherFilesError('unsupported', '/usr/bin/open is not available on this Mac.')
        }
      }
    }
    throw new LauncherFilesError('failed', 'Could not open macOS Display Settings.', {
      cause: lastError,
    })
  }

  try {
    await execCommand('/usr/bin/osascript', ['-e', DARWIN_VOLUME_SCRIPTS[action]], {
      timeout: ACTION_COMMAND_TIMEOUT_MS,
    })
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new LauncherFilesError(
        'unsupported',
        '/usr/bin/osascript is not available on this Mac.',
      )
    }
    throw new LauncherFilesError('failed', `Could not run macOS system action "${action}".`, {
      cause: error,
    })
  }
}

async function runWin32SystemAction(action: SystemAction): Promise<void> {
  if (action === 'display-settings') {
    try {
      await execCommand(
        windowsPowerShellPath(),
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN32_DISPLAY_SETTINGS_SCRIPT],
        { timeout: WIN32_COMMAND_TIMEOUT_MS },
      )
      return
    } catch (error) {
      if (isErrnoCode(error, 'ENOENT')) {
        throw new LauncherFilesError('unsupported', 'Windows PowerShell is not available.')
      }
      throw new LauncherFilesError('failed', 'Could not open Windows Display Settings.', {
        cause: error,
      })
    }
  }

  try {
    await execCommand(
      windowsPowerShellPath(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WIN32_VOLUME_SCRIPT],
      {
        timeout: WIN32_COMMAND_TIMEOUT_MS,
        stdin: JSON.stringify({ action }),
      },
    )
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT')) {
      throw new LauncherFilesError('unsupported', 'Windows PowerShell is not available.')
    }
    throw new LauncherFilesError('failed', `Could not run Windows system action "${action}".`, {
      cause: error,
    })
  }
}

async function runLinuxSystemAction(action: SystemAction): Promise<void> {
  if (action === 'display-settings') {
    if (!hasLinuxGraphicalSession()) {
      throw new LauncherFilesError(
        'unsupported',
        'Display settings require an active graphical desktop session.',
      )
    }

    const candidates = linuxDisplaySettingsCandidates()
    let lastError: unknown
    let allMissing = true
    for (const candidate of candidates) {
      try {
        await spawnDetachedCommand(candidate.command, candidate.args)
        return
      } catch (error) {
        lastError = error
        if (isErrnoCode(error, 'ENOENT')) continue
        allMissing = false
        break
      }
    }

    if (allMissing) {
      throw new LauncherFilesError(
        'unsupported',
        'No supported Linux display settings application is installed.',
      )
    }
    throw new LauncherFilesError('failed', 'Could not open Linux display settings.', {
      cause: lastError,
    })
  }

  const volumeCommands: Record<
    'volume-up' | 'volume-down' | 'mute',
    Array<{ command: string; args: string[] }>
  > = {
    'volume-up': [
      { command: 'wpctl', args: ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'] },
      { command: 'pactl', args: ['set-sink-volume', '@DEFAULT_SINK@', '+5%'] },
      { command: 'amixer', args: ['set', 'Master', '5%+'] },
    ],
    'volume-down': [
      { command: 'wpctl', args: ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%-'] },
      { command: 'pactl', args: ['set-sink-volume', '@DEFAULT_SINK@', '-5%'] },
      { command: 'amixer', args: ['set', 'Master', '5%-'] },
    ],
    mute: [
      { command: 'wpctl', args: ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'] },
      { command: 'pactl', args: ['set-sink-mute', '@DEFAULT_SINK@', 'toggle'] },
      { command: 'amixer', args: ['set', 'Master', 'toggle'] },
    ],
  }

  let lastError: unknown
  let allMissing = true
  for (const backend of volumeCommands[action]) {
    try {
      await execCommand(backend.command, backend.args, { timeout: ACTION_COMMAND_TIMEOUT_MS })
      return
    } catch (error) {
      lastError = error
      if (!isErrnoCode(error, 'ENOENT')) {
        allMissing = false
      }
      // Try next audio backend when tool is absent or its daemon is inactive.
    }
  }

  if (allMissing) {
    throw new LauncherFilesError(
      'unsupported',
      'No supported Linux audio control tool (wpctl, pactl, or amixer) is available.',
    )
  }
  throw new LauncherFilesError('failed', `Could not run Linux audio action "${action}".`, {
    cause: lastError,
  })
}

export async function systemAction(action: SystemAction): Promise<void> {
  if (!SYSTEM_ACTIONS.has(action)) {
    throw new LauncherFilesError('invalid-action', `Unsupported system action "${String(action)}".`)
  }

  const platform = getSupportedPlatform()

  if (!privacySettings.allowSystemActions) {
    throw new LauncherFilesError(
      'private',
      'System utility actions are disabled by privacy settings.',
    )
  }

  if (platform === 'darwin') {
    await runDarwinSystemAction(action)
    return
  }
  if (platform === 'win32') {
    await runWin32SystemAction(action)
    return
  }
  await runLinuxSystemAction(action)
}

function assertLocalFile(path: string, platform: SupportedPlatform) {
  const local =
    platform === 'win32'
      ? /^[A-Za-z]:[\\/]/.test(path) && !path.slice(2).includes(':')
      : posix.isAbsolute(path) && !path.startsWith('//')
  if (
    !local ||
    hasControlChars(path) ||
    path.split(/[\\/]/).some((part) => part === '..' || part === '.')
  )
    throw new LauncherFilesError('blocked', 'Expected an absolute local file path.')
}

export async function copyLocalFile(path: string) {
  const platform = getSupportedPlatform()
  assertLocalFile(path, platform)
  const id = registerOpaqueFile(path, pathBasename(path), platform)
  return fileAction(id, 'copy')
}

export function fileClipboardFormats(path: string, platform: 'linux' | 'darwin') {
  assertLocalFile(path, platform)
  const uri = pathToFileURL(path).href
  const raw = (name: string) => 'electron application/osclipboard;format="' + name + '"'
  if (platform === 'darwin') {
    const escaped = path.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    return {
      [raw('NSFilenamesPboardType')]:
        '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><array><string>' +
        escaped +
        '</string></array></plist>',
      [raw('public.file-url')]: uri,
    }
  }
  return {
    [raw('text/uri-list')]: uri + '\r\n',
    [raw('x-special/gnome-copied-files')]: 'copy\n' + uri,
  }
}

export function windowsFileDrop(path: string) {
  assertLocalFile(path, 'win32')
  // FileDrop uses the predefined CF_HDROP format. Registering "CF_HDROP" by name creates a different format.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    '$path = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))',
    '$data = New-Object System.Windows.Forms.DataObject',
    '$data.SetData([Windows.Forms.DataFormats]::FileDrop, [string[]]@($path))',
    "$data.SetData('FileNameW', [string[]]@($path))",
    '[Windows.Forms.Clipboard]::SetDataObject($data, $true)',
  ].join('\n')
  return { script, stdin: Buffer.from(path).toString('base64') }
}

async function writeFileClipboard(path: string, platform: SupportedPlatform) {
  if (platform === 'win32') {
    const { script, stdin } = windowsFileDrop(path)
    await execCommand(
      windowsPowerShellPath(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', script],
      {
        timeout: WIN32_COMMAND_TIMEOUT_MS,
        stdin,
      },
    )
    return
  }
  const { clipboard, ClipboardItem } = await import('electron')
  await clipboard.write([new ClipboardItem(fileClipboardFormats(path, platform))])
}
