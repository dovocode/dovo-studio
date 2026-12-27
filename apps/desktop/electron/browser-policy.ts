import { dirname, posix, win32 } from 'node:path'
import { isPrivateBrowserProfile } from '@dovo/protocol'
import { Schema } from 'effect'
import {
  defaultMacOsPreferenceDomains,
  defaultNativePolicyStore,
  NATIVE_POLICY_PATH_VALUE_NAME,
  WINDOWS_POLICY_REGISTRY_KEY,
  type NativePolicyStoreAdapter,
} from './browser-policy-native.js'
import {
  compileUrlPattern,
  findMatchingPattern,
  normalizeUrlForPolicy,
  type CompiledUrlPattern,
  type NormalizedUrl,
} from './browser-policy-patterns.js'
import {
  defaultPolicyFs,
  fingerprintFile,
  fingerprintsMatch,
  loadOfflineReputationIndex,
  readSafeLocalFile,
  reputationFeedConfigSchema,
  type FileFingerprint,
  type LoadedFeedSummary,
  type OfflineReputationIndex,
  type PolicyFsAdapter,
  type ReputationCategory,
} from './browser-policy-reputation.js'

export const BROWSER_POLICY_ENV_VAR = 'DOVO_BROWSER_POLICY_PATH'
export const MAX_POLICY_FILE_BYTES = 1 * 1024 * 1024
export const DEFAULT_POLICY_RELOAD_CHECK_INTERVAL_MS = 5_000

const CONTROL_CHARS = /\p{Cc}/u
const PROFILE_ID = /^[a-zA-Z0-9_-]{1,100}$/
const EXTENSION_TOKEN = /^\.?[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/

export const downloadRestrictionsSchema = Schema.Literals(['none', 'block_dangerous', 'block_all'])
export type DownloadRestrictions = Schema.Schema.Type<typeof downloadRestrictionsSchema>

export const chromeLaunchPolicySchema = Schema.Literals(['allow', 'block_app_mode', 'block_all'])
export type ChromeLaunchPolicy = Schema.Schema.Type<typeof chromeLaunchPolicySchema>

export const reputationFailModeSchema = Schema.Literals(['closed', 'open'])
export type ReputationFailMode = Schema.Schema.Type<typeof reputationFailModeSchema>

const navigationPolicySchema = Schema.Struct({
  urlBlocklist: Schema.optional(Schema.Array(Schema.String)),
  urlAllowlist: Schema.optional(Schema.Array(Schema.String)),
  allowLocalFiles: Schema.optional(Schema.Boolean),
  allowPrivateProfiles: Schema.optional(Schema.Boolean),
})

const downloadsPolicySchema = Schema.Struct({
  restrictions: Schema.optional(downloadRestrictionsSchema),
  urlBlocklist: Schema.optional(Schema.Array(Schema.String)),
  urlAllowlist: Schema.optional(Schema.Array(Schema.String)),
  inheritNavigationPolicy: Schema.optional(Schema.Boolean),
  blockedExtensions: Schema.optional(Schema.Array(Schema.String)),
  allowedExtensions: Schema.optional(Schema.Array(Schema.String)),
  requireMalwareScan: Schema.optional(Schema.Boolean),
})

const chromeLaunchSectionSchema = Schema.Struct({
  policy: Schema.optional(chromeLaunchPolicySchema),
  urlBlocklist: Schema.optional(Schema.Array(Schema.String)),
  urlAllowlist: Schema.optional(Schema.Array(Schema.String)),
  inheritNavigationPolicy: Schema.optional(Schema.Boolean),
  allowedProfiles: Schema.optional(Schema.Array(Schema.String)),
  blockedProfiles: Schema.optional(Schema.Array(Schema.String)),
})

const reputationApplyToSchema = Schema.Struct({
  navigation: Schema.optional(Schema.Boolean),
  downloads: Schema.optional(Schema.Boolean),
  chromeLaunch: Schema.optional(Schema.Boolean),
})

const reputationPolicySchema = Schema.Struct({
  enabled: Schema.Boolean,
  failMode: Schema.optional(reputationFailModeSchema),
  applyTo: Schema.optional(reputationApplyToSchema),
  feeds: Schema.optional(Schema.Array(reputationFeedConfigSchema)),
  allowlist: Schema.optional(Schema.Array(Schema.String)),
})

export const browserPolicySchema = Schema.Struct({
  version: Schema.Literals([1]),
  managedBy: Schema.optional(Schema.String),
  navigation: Schema.optional(navigationPolicySchema),
  downloads: Schema.optional(downloadsPolicySchema),
  chromeLaunch: Schema.optional(chromeLaunchSectionSchema),
  reputation: Schema.optional(reputationPolicySchema),
})
export type BrowserPolicyConfig = Schema.Schema.Type<typeof browserPolicySchema>

export type PolicySurface = 'navigation' | 'download' | 'chrome_launch'

export type PolicyBlockCode =
  | 'policy_invalid'
  | 'reputation_unavailable'
  | 'private_profile_blocked'
  | 'local_file_blocked'
  | 'url_blocked'
  | 'reputation_blocked'
  | 'download_blocked_all'
  | 'download_blocked_dangerous'
  | 'download_extension_blocked'
  | 'chrome_launch_blocked'
  | 'chrome_app_mode_blocked'
  | 'chrome_profile_blocked'
  | 'invalid_url'

export type PolicyBlockedDecision = {
  allowed: false
  code: PolicyBlockCode
  surface: PolicySurface
  message: string
  url?: string
  matchedRule?: string
  feedId?: string
  category?: ReputationCategory
  managedBy?: string
}

export type PolicyDecision = { allowed: true } | PolicyBlockedDecision

export class BrowserPolicyBlockedError extends Error {
  readonly code: PolicyBlockCode
  readonly decision: PolicyBlockedDecision

  constructor(decision: PolicyBlockedDecision) {
    super(decision.message)
    this.name = 'BrowserPolicyBlockedError'
    this.code = decision.code
    this.decision = decision
  }
}

export type MainFramePolicyContext = {
  profileId?: string
  source?: 'show' | 'navigate' | 'redirect' | 'popup' | 'request'
  isExtensionUrl?: boolean
}

export type DownloadPolicyInput = {
  url?: string
  urlChain?: readonly string[]
  filename?: string
  danger?: string
  profileId?: string
}

export type ChromeLaunchPolicyInput = {
  profileId: string
  url: string
  mode?: 'browser' | 'app'
}

export type BrowserPolicyLocationSource =
  | 'explicit'
  | 'windows_registry'
  | 'macos_managed_preference'
  | 'env'
  | 'default'

export type BrowserPolicyLocation =
  | { ok: true; path: string; explicit: boolean; source: BrowserPolicyLocationSource }
  | { ok: false; path: string; error: string; source: BrowserPolicyLocationSource }

export type BrowserPolicySnapshot = {
  status: 'unmanaged' | 'active' | 'invalid'
  source: BrowserPolicyLocationSource
  sourcePath: string
  explicitPath: boolean
  managedBy?: string
  loadedAt: string
  error?: string
  reputation: {
    enabled: boolean
    failMode: ReputationFailMode
    status: 'disabled' | 'ready' | 'degraded' | 'unavailable'
    feeds: LoadedFeedSummary[]
    entryCount: number
    errors: string[]
  }
  requireDownloadMalwareScan: boolean
}

export type BrowserPolicyControllerOptions = {
  /** Explicit path to the policy JSON file. Takes precedence over native OS stores, env, and OS default paths. */
  policyPath?: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  fs?: PolicyFsAdapter
  /** Optional injected OS native policy store adapter (Windows Registry / macOS managed preferences). */
  nativePolicyStore?: NativePolicyStoreAdapter
  /** Optional macOS managed preference domains to query (defaults to Dovo Studio's bundle ID). */
  macOsPreferenceDomains?: readonly string[]
  now?: () => number
  /** Automatically stat-check policy and feed files for operator edits. Default `true`. */
  autoReload?: boolean
  /** Minimum interval between stat-based freshness checks in milliseconds. Default `5000`. */
  reloadCheckIntervalMs?: number
}

export type PolicyNavigationEvent = {
  preventDefault: () => void
}

export type PolicyGuardedWebContents = {
  on(event: 'will-navigate', listener: (event: PolicyNavigationEvent, url: string) => void): unknown
  on(event: 'will-redirect', listener: (event: PolicyNavigationEvent, url: string) => void): unknown
  off?: (
    event: 'will-navigate' | 'will-redirect',
    listener: (event: PolicyNavigationEvent, url: string) => void,
  ) => unknown
  removeListener?: (
    event: 'will-navigate' | 'will-redirect',
    listener: (event: PolicyNavigationEvent, url: string) => void,
  ) => unknown
}

export type PolicyDownloadItemLike = {
  getURL(): string
  getURLChain(): string[]
  getFilename(): string
  getSavePath(): string
  getMimeType?(): string
  cancel(): void
}

export type BrowserPolicyController = {
  getSnapshot(): BrowserPolicySnapshot
  reload(): BrowserPolicySnapshot
  evaluateMainFrameUrl(url: string, context?: MainFramePolicyContext): PolicyDecision
  evaluateWindowOpenUrl(
    url: string,
    context?: Omit<MainFramePolicyContext, 'source'>,
  ): PolicyDecision
  assertMainFrameNavigationAllowed(url: string, context?: MainFramePolicyContext): void
  attachMainFramePolicyGuards(
    contents: PolicyGuardedWebContents,
    options?: {
      profileId?: string
      isExtensionUrl?: (url: string) => boolean
      onBlocked?: (decision: PolicyBlockedDecision, kind: 'navigate' | 'redirect') => void
    },
  ): () => void
  evaluateDownload(input: DownloadPolicyInput): PolicyDecision
  assertDownloadAllowed(input: DownloadPolicyInput): void
  enforceWillDownloadPolicy(
    item: PolicyDownloadItemLike,
    context?: {
      profileId?: string
      filename?: string
      danger?: string
    },
  ): PolicyDecision
  evaluateChromeLaunch(input: ChromeLaunchPolicyInput): PolicyDecision
  assertChromeLaunchAllowed(input: ChromeLaunchPolicyInput): void
  isDownloadMalwareScanRequired(): boolean
}

type CompiledPolicy = {
  managedBy?: string
  navigation: {
    urlBlocklist: CompiledUrlPattern[]
    urlAllowlist: CompiledUrlPattern[]
    allowLocalFiles: boolean
    allowPrivateProfiles: boolean
  }
  downloads: {
    restrictions: DownloadRestrictions
    urlBlocklist: CompiledUrlPattern[]
    urlAllowlist: CompiledUrlPattern[]
    inheritNavigationPolicy: boolean
    blockedExtensions: Set<string>
    allowedExtensions?: Set<string>
    requireMalwareScan: boolean
  }
  chromeLaunch: {
    policy: ChromeLaunchPolicy
    urlBlocklist: CompiledUrlPattern[]
    urlAllowlist: CompiledUrlPattern[]
    inheritNavigationPolicy: boolean
    allowedProfiles?: Set<string>
    blockedProfiles: Set<string>
  }
  reputation: {
    enabled: boolean
    failMode: ReputationFailMode
    applyTo: {
      navigation: boolean
      downloads: boolean
      chromeLaunch: boolean
    }
    index?: OfflineReputationIndex
  }
}

type LoadedState = {
  status: 'unmanaged' | 'active' | 'invalid'
  source: BrowserPolicyLocationSource
  sourcePath: string
  explicitPath: boolean
  loadedAt: string
  error?: string
  compiled?: CompiledPolicy
  fingerprints: FileFingerprint[]
}

function isCleanWindowsRoot(value: string | undefined): value is string {
  if (!value || CONTROL_CHARS.test(value)) return false
  const trimmed = value.trim()
  if (!/^[A-Za-z]:\\/.test(trimmed)) return false
  return !trimmed.split(/[\\/]+/).includes('..')
}

function isCleanAbsolutePolicyPath(filePath: string, platform: NodeJS.Platform): boolean {
  if (!filePath || CONTROL_CHARS.test(filePath)) return false
  const trimmed = filePath.trim()
  if (!trimmed) return false
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(trimmed)) return false
    if (trimmed.slice(2).includes(':')) return false
    return !trimmed.split(/[\\/]+/).includes('..')
  }
  if (!trimmed.startsWith('/')) return false
  return !trimmed.split('/').includes('..')
}

/** Standard OS-managed location for Dovo Studio's local browser policy file. */
export function defaultManagedBrowserPolicyPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform === 'darwin') {
    return '/Library/Application Support/Dovo Studio/browser-policy.json'
  }
  if (platform === 'win32') {
    const programData = isCleanWindowsRoot(env.PROGRAMDATA)
      ? win32.normalize(env.PROGRAMDATA.trim())
      : 'C:\\ProgramData'
    return win32.join(programData, 'Dovo Studio', 'browser-policy.json')
  }
  return '/etc/dovo-studio/browser-policy.json'
}

export function resolveBrowserPolicyLocation(
  options: {
    policyPath?: string
    platform?: NodeJS.Platform
    env?: NodeJS.ProcessEnv
    nativePolicyStore?: NativePolicyStoreAdapter
    macOsPreferenceDomains?: readonly string[]
  } = {},
): BrowserPolicyLocation {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const api = platform === 'win32' ? win32 : posix

  if (options.policyPath !== undefined) {
    const trimmed = options.policyPath.trim()
    if (!isCleanAbsolutePolicyPath(options.policyPath, platform)) {
      return {
        ok: false,
        path: trimmed,
        error: 'Configured browser policy path must be a clean absolute path.',
        source: 'explicit',
      }
    }
    return { ok: true, path: api.normalize(trimmed), explicit: true, source: 'explicit' }
  }

  const nativeStore = options.nativePolicyStore ?? defaultNativePolicyStore
  if (platform === 'win32') {
    const nativeResult = nativeStore.readWindowsRegistryPolicyPath?.({
      key: WINDOWS_POLICY_REGISTRY_KEY,
      valueName: NATIVE_POLICY_PATH_VALUE_NAME,
      env,
    }) ?? { kind: 'none' as const }
    if (nativeResult.kind === 'error') {
      return {
        ok: false,
        path: '',
        error: nativeResult.error,
        source: 'windows_registry',
      }
    }
    if (nativeResult.kind === 'value') {
      const trimmed = nativeResult.value.trim()
      if (!isCleanAbsolutePolicyPath(nativeResult.value, platform)) {
        return {
          ok: false,
          path: trimmed,
          error: `${WINDOWS_POLICY_REGISTRY_KEY}\\${NATIVE_POLICY_PATH_VALUE_NAME} must be a clean absolute path without traversal.`,
          source: 'windows_registry',
        }
      }
      return {
        ok: true,
        path: api.normalize(trimmed),
        explicit: true,
        source: 'windows_registry',
      }
    }
  } else if (platform === 'darwin') {
    const domains = options.macOsPreferenceDomains ?? defaultMacOsPreferenceDomains()
    const nativeResult = nativeStore.readMacOsManagedPolicyPath?.({
      domains,
      key: NATIVE_POLICY_PATH_VALUE_NAME,
      env,
    }) ?? { kind: 'none' as const }
    if (nativeResult.kind === 'error') {
      return {
        ok: false,
        path: '',
        error: nativeResult.error,
        source: 'macos_managed_preference',
      }
    }
    if (nativeResult.kind === 'value') {
      const trimmed = nativeResult.value.trim()
      if (!isCleanAbsolutePolicyPath(nativeResult.value, platform)) {
        return {
          ok: false,
          path: trimmed,
          error: `Forced macOS managed preference ${NATIVE_POLICY_PATH_VALUE_NAME} must be a clean absolute path without traversal.`,
          source: 'macos_managed_preference',
        }
      }
      return {
        ok: true,
        path: api.normalize(trimmed),
        explicit: true,
        source: 'macos_managed_preference',
      }
    }
  }

  const fromEnv = env[BROWSER_POLICY_ENV_VAR]
  if (fromEnv !== undefined && fromEnv.trim() !== '') {
    const trimmed = fromEnv.trim()
    if (!isCleanAbsolutePolicyPath(fromEnv, platform)) {
      return {
        ok: false,
        path: trimmed,
        error: `${BROWSER_POLICY_ENV_VAR} must be a clean absolute path without traversal.`,
        source: 'env',
      }
    }
    return { ok: true, path: api.normalize(trimmed), explicit: true, source: 'env' }
  }

  return {
    ok: true,
    path: defaultManagedBrowserPolicyPath(platform, env),
    explicit: false,
    source: 'default',
  }
}

function compilePatternList(
  patterns: readonly string[] | undefined,
  fieldName: string,
): { ok: true; compiled: CompiledUrlPattern[] } | { ok: false; error: string } {
  if (!patterns || patterns.length === 0) return { ok: true, compiled: [] }
  const compiled: CompiledUrlPattern[] = []
  for (const raw of patterns) {
    const parsed = compileUrlPattern(raw)
    if (!parsed) {
      return { ok: false, error: `Invalid URL pattern in ${fieldName}: ${JSON.stringify(raw)}` }
    }
    compiled.push(parsed)
  }
  return { ok: true, compiled }
}

function normalizeExtensionList(
  values: readonly string[] | undefined,
  fieldName: string,
): { ok: true; set: Set<string> } | { ok: false; error: string } {
  const set = new Set<string>()
  if (!values) return { ok: true, set }
  for (const raw of values) {
    const trimmed = raw.trim().toLowerCase()
    if (!trimmed || !EXTENSION_TOKEN.test(trimmed)) {
      return {
        ok: false,
        error: `Invalid file extension in ${fieldName}: ${JSON.stringify(raw)}`,
      }
    }
    set.add(trimmed.startsWith('.') ? trimmed : `.${trimmed}`)
  }
  return { ok: true, set }
}

function normalizeProfileList(
  values: readonly string[] | undefined,
  fieldName: string,
): { ok: true; set: Set<string> } | { ok: false; error: string } {
  const set = new Set<string>()
  if (!values) return { ok: true, set }
  for (const raw of values) {
    const trimmed = raw.trim()
    if (!PROFILE_ID.test(trimmed)) {
      return {
        ok: false,
        error: `Invalid browser profile ID in ${fieldName}: ${JSON.stringify(raw)}`,
      }
    }
    set.add(trimmed)
  }
  return { ok: true, set }
}

/** Validate and parse raw JSON text into a typed `BrowserPolicyConfig`. */
export function parseBrowserPolicyJson(
  rawJson: string,
): { ok: true; config: BrowserPolicyConfig } | { ok: false; error: string } {
  let decoded: unknown
  try {
    decoded = JSON.parse(rawJson)
  } catch {
    return { ok: false, error: 'Browser policy file contains invalid JSON.' }
  }
  try {
    const config = Schema.decodeUnknownSync(browserPolicySchema, {
      errors: 'all',
      onExcessProperty: 'error',
    })(decoded)
    return { ok: true, config }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, error: `Browser policy failed schema validation: ${detail}` }
  }
}

function compilePolicyConfig(
  config: BrowserPolicyConfig,
  policyPath: string,
  platform: NodeJS.Platform,
  fs: PolicyFsAdapter,
):
  | { ok: true; compiled: CompiledPolicy; feedFingerprints: FileFingerprint[] }
  | { ok: false; error: string } {
  const managedBy = config.managedBy?.trim() || undefined
  if (managedBy && CONTROL_CHARS.test(managedBy)) {
    return { ok: false, error: 'Policy managedBy field must not contain control characters.' }
  }

  const navBlock = compilePatternList(config.navigation?.urlBlocklist, 'navigation.urlBlocklist')
  if (!navBlock.ok) return navBlock
  const navAllow = compilePatternList(config.navigation?.urlAllowlist, 'navigation.urlAllowlist')
  if (!navAllow.ok) return navAllow

  const dlBlock = compilePatternList(config.downloads?.urlBlocklist, 'downloads.urlBlocklist')
  if (!dlBlock.ok) return dlBlock
  const dlAllow = compilePatternList(config.downloads?.urlAllowlist, 'downloads.urlAllowlist')
  if (!dlAllow.ok) return dlAllow
  const dlBlockedExt = normalizeExtensionList(
    config.downloads?.blockedExtensions,
    'downloads.blockedExtensions',
  )
  if (!dlBlockedExt.ok) return dlBlockedExt
  const dlAllowedExt = normalizeExtensionList(
    config.downloads?.allowedExtensions,
    'downloads.allowedExtensions',
  )
  if (!dlAllowedExt.ok) return dlAllowedExt

  const chromeBlock = compilePatternList(
    config.chromeLaunch?.urlBlocklist,
    'chromeLaunch.urlBlocklist',
  )
  if (!chromeBlock.ok) return chromeBlock
  const chromeAllow = compilePatternList(
    config.chromeLaunch?.urlAllowlist,
    'chromeLaunch.urlAllowlist',
  )
  if (!chromeAllow.ok) return chromeAllow
  const chromeAllowedProfiles = normalizeProfileList(
    config.chromeLaunch?.allowedProfiles,
    'chromeLaunch.allowedProfiles',
  )
  if (!chromeAllowedProfiles.ok) return chromeAllowedProfiles
  const chromeBlockedProfiles = normalizeProfileList(
    config.chromeLaunch?.blockedProfiles,
    'chromeLaunch.blockedProfiles',
  )
  if (!chromeBlockedProfiles.ok) return chromeBlockedProfiles

  const repAllow = compilePatternList(config.reputation?.allowlist, 'reputation.allowlist')
  if (!repAllow.ok) return repAllow

  const repEnabled = config.reputation?.enabled === true
  const repFailMode: ReputationFailMode = config.reputation?.failMode ?? 'closed'
  const repFeeds = config.reputation?.feeds ?? []
  if (repEnabled && repFeeds.length === 0) {
    return {
      ok: false,
      error:
        'reputation.feeds must contain at least one local blocklist file when reputation.enabled is true.',
    }
  }

  const baseDir = (platform === 'win32' ? win32 : posix).dirname(policyPath) || dirname(policyPath)
  const repIndex = repEnabled
    ? loadOfflineReputationIndex(repFeeds, {
        baseDir,
        platform,
        fs,
        allowlist: repAllow.compiled,
      })
    : undefined

  return {
    ok: true,
    feedFingerprints: repIndex?.fingerprints ?? [],
    compiled: {
      ...(managedBy ? { managedBy } : {}),
      navigation: {
        urlBlocklist: navBlock.compiled,
        urlAllowlist: navAllow.compiled,
        allowLocalFiles: config.navigation?.allowLocalFiles ?? true,
        allowPrivateProfiles: config.navigation?.allowPrivateProfiles ?? true,
      },
      downloads: {
        restrictions: config.downloads?.restrictions ?? 'none',
        urlBlocklist: dlBlock.compiled,
        urlAllowlist: dlAllow.compiled,
        inheritNavigationPolicy: config.downloads?.inheritNavigationPolicy ?? true,
        blockedExtensions: dlBlockedExt.set,
        ...(config.downloads?.allowedExtensions !== undefined
          ? { allowedExtensions: dlAllowedExt.set }
          : {}),
        requireMalwareScan: config.downloads?.requireMalwareScan ?? false,
      },
      chromeLaunch: {
        policy: config.chromeLaunch?.policy ?? 'allow',
        urlBlocklist: chromeBlock.compiled,
        urlAllowlist: chromeAllow.compiled,
        inheritNavigationPolicy: config.chromeLaunch?.inheritNavigationPolicy ?? true,
        ...(config.chromeLaunch?.allowedProfiles !== undefined
          ? { allowedProfiles: chromeAllowedProfiles.set }
          : {}),
        blockedProfiles: chromeBlockedProfiles.set,
      },
      reputation: {
        enabled: repEnabled,
        failMode: repFailMode,
        applyTo: {
          navigation: config.reputation?.applyTo?.navigation ?? true,
          downloads: config.reputation?.applyTo?.downloads ?? true,
          chromeLaunch: config.reputation?.applyTo?.chromeLaunch ?? true,
        },
        ...(repIndex ? { index: repIndex } : {}),
      },
    },
  }
}

function loadStateFromLocation(
  location: BrowserPolicyLocation,
  options: {
    platform: NodeJS.Platform
    fs: PolicyFsAdapter
    now: () => number
  },
): LoadedState {
  const loadedAt = new Date(options.now()).toISOString()
  if (!location.ok) {
    return {
      status: 'invalid',
      source: location.source,
      sourcePath: location.path,
      explicitPath: true,
      loadedAt,
      error: location.error,
      fingerprints: [],
    }
  }

  const policyFingerprint = fingerprintFile(location.path, options.fs)
  const fileRead = readSafeLocalFile(location.path, {
    maxBytes: MAX_POLICY_FILE_BYTES,
    platform: options.platform,
    fs: options.fs,
    label: 'Browser policy file',
  })

  if (!fileRead.ok) {
    if (!location.explicit && fileRead.code === 'ENOENT') {
      return {
        status: 'unmanaged',
        source: location.source,
        sourcePath: location.path,
        explicitPath: false,
        loadedAt,
        fingerprints: [policyFingerprint],
      }
    }
    return {
      status: 'invalid',
      source: location.source,
      sourcePath: location.path,
      explicitPath: location.explicit,
      loadedAt,
      error: fileRead.error,
      fingerprints: [policyFingerprint],
    }
  }

  const parsed = parseBrowserPolicyJson(fileRead.content)
  if (!parsed.ok) {
    return {
      status: 'invalid',
      source: location.source,
      sourcePath: location.path,
      explicitPath: location.explicit,
      loadedAt,
      error: parsed.error,
      fingerprints: [policyFingerprint],
    }
  }

  const compiled = compilePolicyConfig(parsed.config, location.path, options.platform, options.fs)
  if (!compiled.ok) {
    return {
      status: 'invalid',
      source: location.source,
      sourcePath: location.path,
      explicitPath: location.explicit,
      loadedAt,
      error: compiled.error,
      fingerprints: [policyFingerprint],
    }
  }

  return {
    status: 'active',
    source: location.source,
    sourcePath: location.path,
    explicitPath: location.explicit,
    loadedAt,
    compiled: compiled.compiled,
    fingerprints: [policyFingerprint, ...compiled.feedFingerprints],
  }
}

function managedSuffix(managedBy?: string): string {
  return managedBy ? ` (${managedBy})` : ''
}

function extractFilenameExtension(filename: string | undefined): string | undefined {
  if (!filename) return undefined
  const base = filename
    .trim()
    .split(/[\\/]/)
    .pop()
    ?.replace(/[. ]+$/, '')
  if (!base) return undefined
  const dotIndex = base.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === base.length - 1) return undefined
  return base.slice(dotIndex).toLowerCase()
}

function evaluateReputationForUrl(
  compiled: CompiledPolicy,
  url: NormalizedUrl,
  surface: PolicySurface,
): PolicyDecision {
  const rep = compiled.reputation
  if (!rep.enabled) return { allowed: true }
  const applies =
    surface === 'navigation'
      ? rep.applyTo.navigation
      : surface === 'download'
        ? rep.applyTo.downloads
        : rep.applyTo.chromeLaunch
  if (!applies) return { allowed: true }

  const index = rep.index
  if (!index) {
    if (rep.failMode === 'open') return { allowed: true }
    return {
      allowed: false,
      code: 'reputation_unavailable',
      surface,
      url: url.raw,
      managedBy: compiled.managedBy,
      message: `Blocked because the offline reputation blocklist is unavailable${managedSuffix(compiled.managedBy)}.`,
    }
  }

  if (index.errors.length > 0 && rep.failMode === 'closed') {
    return {
      allowed: false,
      code: 'reputation_unavailable',
      surface,
      url: url.raw,
      managedBy: compiled.managedBy,
      message: `Blocked because a required offline reputation blocklist failed to load${managedSuffix(compiled.managedBy)}.`,
    }
  }

  const hit = index.match(url)
  if (!hit) return { allowed: true }

  const label =
    surface === 'download'
      ? 'This download'
      : surface === 'chrome_launch'
        ? 'Opening this page in Google Chrome'
        : 'This page'
  const detail = hit.reason ? `: ${hit.reason}` : ` (${hit.category})`
  return {
    allowed: false,
    code: 'reputation_blocked',
    surface,
    url: url.raw,
    matchedRule: hit.matchedEntry,
    feedId: hit.feedId,
    category: hit.category,
    managedBy: compiled.managedBy,
    message: `${label} is blocked by the offline reputation blocklist${detail}${managedSuffix(compiled.managedBy)}.`,
  }
}

function evaluateScopedUrlLists(
  url: NormalizedUrl,
  surface: PolicySurface,
  lists: {
    allowlist: readonly CompiledUrlPattern[]
    blocklist: readonly CompiledUrlPattern[]
    inheritNavigation?: {
      allowlist: readonly CompiledUrlPattern[]
      blocklist: readonly CompiledUrlPattern[]
    }
  },
  managedBy?: string,
): PolicyDecision {
  if (findMatchingPattern(lists.allowlist, url)) {
    return { allowed: true }
  }
  const directBlock = findMatchingPattern(lists.blocklist, url)
  if (directBlock) {
    const label =
      surface === 'download'
        ? 'This download URL'
        : surface === 'chrome_launch'
          ? 'Opening this URL in Google Chrome'
          : 'This URL'
    return {
      allowed: false,
      code: 'url_blocked',
      surface,
      url: url.raw,
      matchedRule: directBlock.raw,
      managedBy,
      message: `${label} is blocked by browser policy${managedSuffix(managedBy)}.`,
    }
  }

  if (lists.inheritNavigation) {
    if (findMatchingPattern(lists.inheritNavigation.allowlist, url)) {
      return { allowed: true }
    }
    const inheritedBlock = findMatchingPattern(lists.inheritNavigation.blocklist, url)
    if (inheritedBlock) {
      const label =
        surface === 'download'
          ? 'This download URL'
          : surface === 'chrome_launch'
            ? 'Opening this URL in Google Chrome'
            : 'This URL'
      return {
        allowed: false,
        code: 'url_blocked',
        surface,
        url: url.raw,
        matchedRule: inheritedBlock.raw,
        managedBy,
        message: `${label} is blocked by browser policy${managedSuffix(managedBy)}.`,
      }
    }
  }
  return { allowed: true }
}

function buildSnapshot(state: LoadedState): BrowserPolicySnapshot {
  const rep = state.compiled?.reputation
  const repErrors = rep?.index?.errors ?? []
  const repStatus: BrowserPolicySnapshot['reputation']['status'] = !rep?.enabled
    ? 'disabled'
    : repErrors.length === 0
      ? 'ready'
      : rep.failMode === 'closed'
        ? 'unavailable'
        : 'degraded'
  return {
    status: state.status,
    source: state.source,
    sourcePath: state.sourcePath,
    explicitPath: state.explicitPath,
    ...(state.compiled?.managedBy ? { managedBy: state.compiled.managedBy } : {}),
    loadedAt: state.loadedAt,
    ...(state.error ? { error: state.error } : {}),
    reputation: {
      enabled: rep?.enabled ?? false,
      failMode: rep?.failMode ?? 'closed',
      status: repStatus,
      feeds: rep?.index?.feeds ?? [],
      entryCount: rep?.index?.entryCount ?? 0,
      errors: repErrors,
    },
    requireDownloadMalwareScan: state.compiled?.downloads.requireMalwareScan ?? false,
  }
}

/**
 * Create a managed enterprise browser policy + opt-in offline reputation controller.
 * Loads only from local operator-provided files and never sends URLs anywhere.
 */
export function createBrowserPolicyController(
  options: BrowserPolicyControllerOptions = {},
): BrowserPolicyController {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const fs = options.fs ?? defaultPolicyFs
  const now = options.now ?? (() => Date.now())
  const autoReload = options.autoReload ?? true
  const reloadCheckIntervalMs = Math.max(
    0,
    options.reloadCheckIntervalMs ?? DEFAULT_POLICY_RELOAD_CHECK_INTERVAL_MS,
  )

  const resolveLocation = () =>
    resolveBrowserPolicyLocation({
      policyPath: options.policyPath,
      platform,
      env,
      nativePolicyStore: options.nativePolicyStore,
      macOsPreferenceDomains: options.macOsPreferenceDomains,
    })

  // Native location discovery can start a system process. Only check file fingerprints during navigation.
  let location = resolveLocation()
  const loadPolicy = () => {
    const loaded = loadStateFromLocation(location, { platform, fs, now })
    if (loaded.error) console.error('Managed browser policy refused:', loaded.error)
    const feedErrors = loaded.compiled?.reputation?.index?.errors
    if (feedErrors?.length) console.warn('Browser reputation feed errors:', feedErrors)
    return loaded
  }
  let state = loadPolicy()
  let lastCheckedAt = now()

  const ensureFreshState = (): LoadedState => {
    if (!autoReload) return state
    const current = now()
    if (current - lastCheckedAt < reloadCheckIntervalMs) return state
    lastCheckedAt = current

    if (!location.ok) return state
    if (state.status === 'invalid' && state.fingerprints.length === 0) {
      state = loadPolicy()
      return state
    }

    const currentFingerprints = state.fingerprints.map((fp) => fingerprintFile(fp.path, fs))
    if (!fingerprintsMatch(state.fingerprints, currentFingerprints)) {
      state = loadPolicy()
    }
    return state
  }

  const evaluateMainFrameUrl = (
    url: string,
    context: MainFramePolicyContext = {},
  ): PolicyDecision => {
    const current = ensureFreshState()
    if (current.status === 'unmanaged') return { allowed: true }

    const trimmed = typeof url === 'string' ? url.trim() : ''
    if (trimmed === 'about:blank' && current.status === 'invalid') {
      return { allowed: true }
    }
    if (current.status === 'invalid' || !current.compiled) {
      return {
        allowed: false,
        code: 'policy_invalid',
        surface: 'navigation',
        url: trimmed || undefined,
        message: 'Navigation is blocked because the managed browser policy file is invalid.',
      }
    }

    const compiled = current.compiled
    if (
      !compiled.navigation.allowPrivateProfiles &&
      context.profileId &&
      isPrivateBrowserProfile(context.profileId)
    ) {
      return {
        allowed: false,
        code: 'private_profile_blocked',
        surface: 'navigation',
        url: trimmed || undefined,
        managedBy: compiled.managedBy,
        message: `Private browser profiles are disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    const normalized = normalizeUrlForPolicy(trimmed)
    if (!normalized) {
      return {
        allowed: false,
        code: 'invalid_url',
        surface: 'navigation',
        url: trimmed || undefined,
        managedBy: compiled.managedBy,
        message: `This URL could not be validated against browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    if (normalized.protocol === 'file:' && !compiled.navigation.allowLocalFiles) {
      return {
        allowed: false,
        code: 'local_file_blocked',
        surface: 'navigation',
        url: normalized.raw,
        managedBy: compiled.managedBy,
        message: `Opening local files is disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    const urlDecision = evaluateScopedUrlLists(
      normalized,
      'navigation',
      {
        allowlist: compiled.navigation.urlAllowlist,
        blocklist: compiled.navigation.urlBlocklist,
      },
      compiled.managedBy,
    )
    if (!urlDecision.allowed) return urlDecision

    // Skip reputation on internal extension pages and about:blank.
    if (
      context.isExtensionUrl ||
      normalized.protocol === 'chrome-extension:' ||
      normalized.canonical === 'about:blank'
    ) {
      return { allowed: true }
    }

    return evaluateReputationForUrl(compiled, normalized, 'navigation')
  }

  const evaluateWindowOpenUrl = (
    url: string,
    context: Omit<MainFramePolicyContext, 'source'> = {},
  ): PolicyDecision => {
    const trimmed = typeof url === 'string' ? url.trim() : ''
    if (trimmed === '') {
      return evaluateMainFrameUrl('about:blank', { ...context, source: 'popup' })
    }
    return evaluateMainFrameUrl(trimmed, { ...context, source: 'popup' })
  }

  const evaluateDownload = (input: DownloadPolicyInput): PolicyDecision => {
    const current = ensureFreshState()
    if (current.status === 'unmanaged') return { allowed: true }
    if (current.status === 'invalid' || !current.compiled) {
      return {
        allowed: false,
        code: 'policy_invalid',
        surface: 'download',
        url: input.url,
        message: 'Downloads are blocked because the managed browser policy file is invalid.',
      }
    }

    const compiled = current.compiled
    if (
      !compiled.navigation.allowPrivateProfiles &&
      input.profileId &&
      isPrivateBrowserProfile(input.profileId)
    ) {
      return {
        allowed: false,
        code: 'private_profile_blocked',
        surface: 'download',
        url: input.url,
        managedBy: compiled.managedBy,
        message: `Downloads in private browser profiles are disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    if (compiled.downloads.restrictions === 'block_all') {
      return {
        allowed: false,
        code: 'download_blocked_all',
        surface: 'download',
        url: input.url,
        managedBy: compiled.managedBy,
        message: `Downloads are disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    if (
      compiled.downloads.restrictions === 'block_dangerous' &&
      input.danger &&
      input.danger !== 'safe' &&
      input.danger !== 'unverified'
    ) {
      return {
        allowed: false,
        code: 'download_blocked_dangerous',
        surface: 'download',
        url: input.url,
        managedBy: compiled.managedBy,
        message: `Potentially dangerous downloads are blocked by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    if (input.filename) {
      const ext = extractFilenameExtension(input.filename)
      if (compiled.downloads.allowedExtensions !== undefined) {
        if (!ext || !compiled.downloads.allowedExtensions.has(ext)) {
          return {
            allowed: false,
            code: 'download_extension_blocked',
            surface: 'download',
            url: input.url,
            matchedRule: ext ?? '(no extension)',
            managedBy: compiled.managedBy,
            message: `Downloading this file type is not permitted by browser policy${managedSuffix(compiled.managedBy)}.`,
          }
        }
      }
      if (ext && compiled.downloads.blockedExtensions.has(ext)) {
        return {
          allowed: false,
          code: 'download_extension_blocked',
          surface: 'download',
          url: input.url,
          matchedRule: ext,
          managedBy: compiled.managedBy,
          message: `Downloading ${ext} files is blocked by browser policy${managedSuffix(compiled.managedBy)}.`,
        }
      }
    }

    const candidates: string[] = []
    const seen = new Set<string>()
    for (const raw of [input.url, ...(input.urlChain ?? [])]) {
      if (typeof raw !== 'string') continue
      const trimmed = raw.trim()
      if (!trimmed || seen.has(trimmed)) continue
      seen.add(trimmed)
      candidates.push(trimmed)
    }

    for (const candidate of candidates) {
      const normalized = normalizeUrlForPolicy(candidate)
      if (!normalized) {
        return {
          allowed: false,
          code: 'invalid_url',
          surface: 'download',
          url: candidate,
          managedBy: compiled.managedBy,
          message: `This download URL could not be validated against browser policy${managedSuffix(compiled.managedBy)}.`,
        }
      }

      const urlDecision = evaluateScopedUrlLists(
        normalized,
        'download',
        {
          allowlist: compiled.downloads.urlAllowlist,
          blocklist: compiled.downloads.urlBlocklist,
          ...(compiled.downloads.inheritNavigationPolicy
            ? {
                inheritNavigation: {
                  allowlist: compiled.navigation.urlAllowlist,
                  blocklist: compiled.navigation.urlBlocklist,
                },
              }
            : {}),
        },
        compiled.managedBy,
      )
      if (!urlDecision.allowed) return urlDecision

      const repDecision = evaluateReputationForUrl(compiled, normalized, 'download')
      if (!repDecision.allowed) return repDecision
    }

    return { allowed: true }
  }

  const evaluateChromeLaunch = (input: ChromeLaunchPolicyInput): PolicyDecision => {
    const current = ensureFreshState()
    if (current.status === 'unmanaged') return { allowed: true }
    if (current.status === 'invalid' || !current.compiled) {
      return {
        allowed: false,
        code: 'policy_invalid',
        surface: 'chrome_launch',
        url: input.url,
        message:
          'Opening pages in Google Chrome is blocked because the managed browser policy file is invalid.',
      }
    }

    const compiled = current.compiled
    const mode = input.mode ?? 'browser'
    if (compiled.chromeLaunch.policy === 'block_all') {
      return {
        allowed: false,
        code: 'chrome_launch_blocked',
        surface: 'chrome_launch',
        url: input.url,
        managedBy: compiled.managedBy,
        message: `Opening pages in Google Chrome is disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }
    if (compiled.chromeLaunch.policy === 'block_app_mode' && mode === 'app') {
      return {
        allowed: false,
        code: 'chrome_app_mode_blocked',
        surface: 'chrome_launch',
        url: input.url,
        managedBy: compiled.managedBy,
        message: `Opening standalone Chrome app windows is disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    if (
      compiled.chromeLaunch.blockedProfiles.has(input.profileId) ||
      (compiled.chromeLaunch.allowedProfiles !== undefined &&
        !compiled.chromeLaunch.allowedProfiles.has(input.profileId))
    ) {
      return {
        allowed: false,
        code: 'chrome_profile_blocked',
        surface: 'chrome_launch',
        url: input.url,
        matchedRule: input.profileId,
        managedBy: compiled.managedBy,
        message: `Opening Google Chrome from this browser profile is disabled by browser policy${managedSuffix(compiled.managedBy)}.`,
      }
    }

    const normalized = normalizeUrlForPolicy(input.url)
    if (!normalized) {
      return {
        allowed: false,
        code: 'invalid_url',
        surface: 'chrome_launch',
        url: input.url,
        managedBy: compiled.managedBy,
        message: `This URL could not be validated for Google Chrome launch${managedSuffix(compiled.managedBy)}.`,
      }
    }

    const urlDecision = evaluateScopedUrlLists(
      normalized,
      'chrome_launch',
      {
        allowlist: compiled.chromeLaunch.urlAllowlist,
        blocklist: compiled.chromeLaunch.urlBlocklist,
        ...(compiled.chromeLaunch.inheritNavigationPolicy
          ? {
              inheritNavigation: {
                allowlist: compiled.navigation.urlAllowlist,
                blocklist: compiled.navigation.urlBlocklist,
              },
            }
          : {}),
      },
      compiled.managedBy,
    )
    if (!urlDecision.allowed) return urlDecision

    return evaluateReputationForUrl(compiled, normalized, 'chrome_launch')
  }

  return {
    getSnapshot() {
      return buildSnapshot(ensureFreshState())
    },
    reload() {
      lastCheckedAt = now()
      location = resolveLocation()
      state = loadPolicy()
      return buildSnapshot(state)
    },
    evaluateMainFrameUrl,
    evaluateWindowOpenUrl,
    assertMainFrameNavigationAllowed(url, context) {
      const decision = evaluateMainFrameUrl(url, context)
      if (!decision.allowed) throw new BrowserPolicyBlockedError(decision)
    },
    attachMainFramePolicyGuards(contents, guardOptions = {}) {
      const onNavigate = (event: PolicyNavigationEvent, url: string) => {
        const decision = evaluateMainFrameUrl(url, {
          profileId: guardOptions.profileId,
          source: 'navigate',
          isExtensionUrl: guardOptions.isExtensionUrl?.(url),
        })
        if (!decision.allowed) {
          event.preventDefault()
          guardOptions.onBlocked?.(decision, 'navigate')
        }
      }
      const onRedirect = (event: PolicyNavigationEvent, url: string) => {
        const decision = evaluateMainFrameUrl(url, {
          profileId: guardOptions.profileId,
          source: 'redirect',
          isExtensionUrl: guardOptions.isExtensionUrl?.(url),
        })
        if (!decision.allowed) {
          event.preventDefault()
          guardOptions.onBlocked?.(decision, 'redirect')
        }
      }
      contents.on('will-navigate', onNavigate)
      contents.on('will-redirect', onRedirect)
      return () => {
        if (typeof contents.off === 'function') {
          contents.off('will-navigate', onNavigate)
          contents.off('will-redirect', onRedirect)
        } else if (typeof contents.removeListener === 'function') {
          contents.removeListener('will-navigate', onNavigate)
          contents.removeListener('will-redirect', onRedirect)
        }
      }
    },
    evaluateDownload,
    assertDownloadAllowed(input) {
      const decision = evaluateDownload(input)
      if (!decision.allowed) throw new BrowserPolicyBlockedError(decision)
    },
    enforceWillDownloadPolicy(item, context = {}) {
      const filename = context.filename ?? (item.getSavePath() || item.getFilename())
      const decision = evaluateDownload({
        url: item.getURL(),
        urlChain: item.getURLChain(),
        filename,
        danger: context.danger,
        profileId: context.profileId,
      })
      if (!decision.allowed) {
        try {
          item.cancel()
        } catch {
          // Best-effort cancellation when Electron has already finalized the item.
        }
      }
      return decision
    },
    evaluateChromeLaunch,
    assertChromeLaunchAllowed(input) {
      const decision = evaluateChromeLaunch(input)
      if (!decision.allowed) throw new BrowserPolicyBlockedError(decision)
    },
    isDownloadMalwareScanRequired() {
      const current = ensureFreshState()
      return current.status === 'active' && Boolean(current.compiled?.downloads.requireMalwareScan)
    },
  }
}

let sharedController: BrowserPolicyController | undefined

/** Shared process-wide policy controller for coordinating `browser.ts` and `browser-downloads.ts`. */
export function getSharedBrowserPolicyController(): BrowserPolicyController {
  sharedController ??= createBrowserPolicyController()
  return sharedController
}

/** Reset the shared controller (intended for tests or explicit re-initialization). */
export function resetSharedBrowserPolicyController(): void {
  sharedController = undefined
}

export {
  buildMacOsForcedPreferenceScript,
  createOsNativePolicyStore,
  defaultMacOsPreferenceDomains,
  defaultNativePolicyStore,
  MACOS_NIGHTLY_POLICY_PREFERENCE_DOMAIN,
  MACOS_POLICY_PREFERENCE_DOMAIN,
  NATIVE_POLICY_PATH_VALUE_NAME,
  parseMacOsForcedPreferenceOutput,
  parseWindowsRegistryQueryOutput,
  resolveWindowsRegExePath,
  WINDOWS_POLICY_REGISTRY_KEY,
  type NativeCommandResult,
  type NativeCommandRunner,
  type NativePolicyReadResult,
  type NativePolicyStoreAdapter,
} from './browser-policy-native.js'
export type {
  LoadedFeedSummary,
  PolicyFileStat,
  PolicyFsAdapter,
  ReputationCategory,
  ReputationFeedConfig,
  ReputationFeedFormat,
} from './browser-policy-reputation.js'
export {
  MAX_REPUTATION_ENTRIES,
  MAX_REPUTATION_FILE_BYTES,
  sha256Hex,
} from './browser-policy-reputation.js'
export {
  compileUrlPattern,
  matchesUrlPattern,
  normalizeUrlForPolicy,
  type CompiledUrlPattern,
  type NormalizedUrl,
} from './browser-policy-patterns.js'
