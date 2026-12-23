import { getSharedBrowserPolicyController } from './browser-policy.js'
import { spawn, type SpawnOptions } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { app } from 'electron'
import { isPrivateBrowserProfile } from '@dovo/protocol'

export type ChromePlatform = 'darwin' | 'win32' | 'linux'

export type ChromeLaunchMode = 'browser' | 'app'

export type ChromeLaunchRequest = {
  profileId: string
  url: string
  mode?: ChromeLaunchMode
}

export type ChromeAppLaunchRequest = Omit<ChromeLaunchRequest, 'mode'>

export type ChromeLaunchPlan = {
  executable: string
  args: string[]
  userDataDir: string
  url: string
  profileId: string
  mode?: ChromeLaunchMode
}

export type ChromeFsAdapter = {
  access: (path: string, mode?: number) => Promise<void>
  lstat: (path: string) => Promise<{
    isDirectory: () => boolean
    isFile: () => boolean
    isSymbolicLink: () => boolean
    mode: number
  }>
  stat: (
    path: string,
  ) => Promise<{ isDirectory: () => boolean; isFile: () => boolean; mode: number }>
  realpath: (path: string) => Promise<string>
  mkdir: (
    path: string,
    options?: { recursive?: boolean; mode?: number },
  ) => Promise<string | undefined>
}

export type ChromeSpawnedChild = {
  once(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'spawn', listener: () => void): unknown
  unref(): void
}

export type ChromeSpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChromeSpawnedChild

export type ChromeLaunchDeps = {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  homeDir?: string
  userDataRoot?: string
  /** Test-only POSIX root prefix for fixture filesystems; never sourced from IPC or env. */
  posixRootPrefix?: string
  fs?: ChromeFsAdapter
  spawn?: ChromeSpawnFn
  /** Re-validate main-process ownership and URL immediately before spawning Chrome. */
  assertStillValid?: () => void
}

const PROFILE_ID = /^[a-zA-Z0-9_-]{1,100}$/
const MAX_URL_LENGTH = 4096
const CONTROL_CHARS = /\p{Cc}/u
const WORLD_WRITABLE_BIT = 0o002

const LINUX_CHROME_CANDIDATES = [
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/opt/google/chrome/google-chrome',
  '/opt/google/chrome/chrome',
  '/usr/local/bin/google-chrome-stable',
  '/usr/local/bin/google-chrome',
] as const

const LINUX_CHROME_ALLOWED_TARGETS = [
  '/opt/google/chrome/google-chrome',
  '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/local/bin/google-chrome-stable',
  '/usr/local/bin/google-chrome',
  '/usr/lib/google-chrome/google-chrome',
  '/usr/lib/google-chrome/chrome',
] as const

const STRIPPED_ENV_KEYS = new Set([
  'DOVO_OWNER_TOKEN',
  'DOVO_CUA_HOST_TOKEN',
  'DOVO_CUA_HOST_URL',
  'DOVO_CUA_HOST_FILE',
  'DOVO_NOTIFICATION_RELAY_TOKEN',
  'DOVO_DEVICE_TOKEN',
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'CHROME_USER_DATA_DIR',
  'CHROME_REMOTE_DEBUGGING_PORT',
])

const defaultFs: ChromeFsAdapter = {
  access,
  lstat,
  stat,
  realpath,
  mkdir,
}

function asSupportedPlatform(platform: NodeJS.Platform): ChromePlatform {
  if (platform === 'darwin' || platform === 'win32' || platform === 'linux') return platform
  throw new Error('Opening pages in Google Chrome is only supported on macOS, Windows, and Linux.')
}

function pathApiFor(platform: ChromePlatform) {
  return platform === 'win32' ? win32 : posix
}

function normalizeForCompare(pathValue: string, platform: ChromePlatform): string {
  const api = pathApiFor(platform)
  const normalized = api.normalize(pathValue).replace(/[\\/]+$/, '')
  return platform === 'linux' ? normalized : normalized.toLowerCase()
}

function pathsOverlap(first: string, second: string, platform: ChromePlatform): boolean {
  const api = pathApiFor(platform)
  const a = normalizeForCompare(first, platform)
  const b = normalizeForCompare(second, platform)
  if (!a || !b) return false
  const aInB = api.relative(b, a)
  if (aInB === '' || (!aInB.startsWith('..') && !api.isAbsolute(aInB))) return true
  const bInA = api.relative(a, b)
  return bInA === '' || (!bInA.startsWith('..') && !api.isAbsolute(bInA))
}

function isCleanWindowsRoot(value: string | undefined): value is string {
  if (!value || CONTROL_CHARS.test(value)) return false
  const trimmed = value.trim()
  if (!/^[A-Za-z]:\\/.test(trimmed)) return false
  const parts = trimmed.split(/[\\/]+/)
  return !parts.includes('..')
}

function isCleanPosixAbsolute(value: string | undefined): value is string {
  if (!value || CONTROL_CHARS.test(value)) return false
  const trimmed = value.trim()
  if (!trimmed.startsWith('/')) return false
  const parts = trimmed.split('/')
  return !parts.includes('..')
}

function prefixPosixPath(target: string, rootPrefix?: string): string {
  if (!rootPrefix) return target
  return posix.join(rootPrefix, target.replace(/^\/+/, ''))
}

/** Validate a non-private Dovo browser profile ID suitable for a dedicated Chrome directory. */
export function validateChromeProfileId(profileId: string): string {
  if (typeof profileId !== 'string' || !PROFILE_ID.test(profileId))
    throw new Error('Invalid browser profile.')
  if (isPrivateBrowserProfile(profileId))
    throw new Error('Private tabs cannot be opened in Google Chrome.')
  return profileId
}

/**
 * Validate a real page URL for Google Chrome handoff: absolute HTTP(S) only, never file://,
 * extension/internal schemes, embedded credentials, or control characters.
 */
export function validateChromePageUrl(input: string): string {
  if (typeof input !== 'string')
    throw new Error(
      'Only HTTP and HTTPS web pages without credentials can be opened in Google Chrome.',
    )
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_CHARS.test(trimmed))
    throw new Error(
      'Only HTTP and HTTPS web pages without credentials can be opened in Google Chrome.',
    )
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(
      'Only HTTP and HTTPS web pages without credentials can be opened in Google Chrome.',
    )
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    !parsed.hostname ||
    parsed.origin === 'null'
  ) {
    throw new Error(
      'Only HTTP and HTTPS web pages without credentials can be opened in Google Chrome.',
    )
  }
  const href = parsed.href
  if (
    href.length > MAX_URL_LENGTH ||
    CONTROL_CHARS.test(href) ||
    (!href.startsWith('http://') && !href.startsWith('https://'))
  ) {
    throw new Error(
      'Only HTTP and HTTPS web pages without credentials can be opened in Google Chrome.',
    )
  }
  return href
}

/** Standard personal Google Chrome user-data directories that Dovo must never target. */
export function personalChromeUserDataDirs(
  platform: ChromePlatform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
): string[] {
  if (platform === 'darwin') {
    if (!isCleanPosixAbsolute(homeDir)) return []
    const base = posix.join(homeDir.trim(), 'Library', 'Application Support', 'Google')
    return [
      posix.join(base, 'Chrome'),
      posix.join(base, 'Chrome Beta'),
      posix.join(base, 'Chrome Dev'),
      posix.join(base, 'Chrome Canary'),
    ]
  }
  if (platform === 'win32') {
    const roots = [env.LOCALAPPDATA]
    if (isCleanWindowsRoot(homeDir)) roots.push(win32.join(homeDir.trim(), 'AppData', 'Local'))
    const result: string[] = []
    const seen = new Set<string>()
    for (const root of roots) {
      if (!isCleanWindowsRoot(root)) continue
      for (const channel of ['Chrome', 'Chrome Beta', 'Chrome Dev', 'Chrome SxS']) {
        const dir = win32.join(root.trim(), 'Google', channel, 'User Data')
        const key = dir.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          result.push(dir)
        }
      }
    }
    return result
  }
  const configRoots: string[] = []
  if (isCleanPosixAbsolute(env.XDG_CONFIG_HOME)) configRoots.push(env.XDG_CONFIG_HOME.trim())
  if (isCleanPosixAbsolute(homeDir)) configRoots.push(posix.join(homeDir.trim(), '.config'))
  const result: string[] = []
  const seen = new Set<string>()
  for (const root of configRoots) {
    for (const channel of ['google-chrome', 'google-chrome-beta', 'google-chrome-unstable']) {
      const dir = posix.join(root, channel)
      if (!seen.has(dir)) {
        seen.add(dir)
        result.push(dir)
      }
    }
  }
  return result
}

/** Allowlisted official Google Chrome executable candidates for the given OS. */
export function chromeExecutableCandidates(
  platform: ChromePlatform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
  posixRootPrefix?: string,
): { root: string; executable: string }[] {
  if (platform === 'darwin') {
    const roots = [prefixPosixPath('/Applications', posixRootPrefix)]
    if (isCleanPosixAbsolute(homeDir)) {
      const userApps = posix.join(homeDir.trim(), 'Applications')
      if (!roots.includes(userApps)) roots.push(userApps)
    }
    return roots.map((root) => ({
      root,
      executable: posix.join(root, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    }))
  }
  if (platform === 'win32') {
    const rawRoots = [
      env.PROGRAMFILES ?? 'C:\\Program Files',
      env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)',
      env.LOCALAPPDATA,
    ]
    const seen = new Set<string>()
    const candidates: { root: string; executable: string }[] = []
    for (const raw of rawRoots) {
      if (!isCleanWindowsRoot(raw)) continue
      const root = win32.normalize(raw.trim()).replace(/\\+$/, '')
      const key = root.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push({
        root,
        executable: win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      })
    }
    return candidates
  }
  return LINUX_CHROME_CANDIDATES.map((candidate) => ({
    root: posixRootPrefix ? posix.normalize(posixRootPrefix) : '/',
    executable: prefixPosixPath(candidate, posixRootPrefix),
  }))
}

async function resolveSafePath(fs: ChromeFsAdapter, target: string): Promise<string | undefined> {
  try {
    return await fs.realpath(target)
  } catch {
    return undefined
  }
}

/**
 * Locate and strictly validate an official installed Google Chrome executable.
 * Never searches PATH, never accepts arbitrary env overrides, and rejects symlinks to untrusted targets.
 */
export async function findInstalledChromeExecutable(
  deps: Pick<ChromeLaunchDeps, 'platform' | 'env' | 'homeDir' | 'posixRootPrefix' | 'fs'> = {},
): Promise<string> {
  const platform = asSupportedPlatform(deps.platform ?? process.platform)
  const env = deps.env ?? process.env
  const homeDir = deps.homeDir ?? homedir()
  const fs = deps.fs ?? defaultFs
  const candidates = chromeExecutableCandidates(platform, env, homeDir, deps.posixRootPrefix)

  let linuxAllowedTargets: Set<string> | undefined
  if (platform === 'linux') {
    const realPrefix = deps.posixRootPrefix
      ? await resolveSafePath(fs, deps.posixRootPrefix)
      : undefined
    const effectivePrefix = realPrefix ?? deps.posixRootPrefix
    linuxAllowedTargets = new Set(
      LINUX_CHROME_ALLOWED_TARGETS.map((target) =>
        normalizeForCompare(prefixPosixPath(target, effectivePrefix), 'linux'),
      ),
    )
  }

  for (const candidate of candidates) {
    let linkInfo: Awaited<ReturnType<ChromeFsAdapter['lstat']>>
    try {
      linkInfo = await fs.lstat(candidate.executable)
    } catch {
      continue
    }

    if (platform === 'win32' && linkInfo.isSymbolicLink()) continue

    const realExec = await resolveSafePath(fs, candidate.executable)
    if (!realExec) continue

    if (platform === 'darwin') {
      const realRoot = await resolveSafePath(fs, candidate.root)
      if (!realRoot) continue
      const expected = posix.join(
        realRoot,
        'Google Chrome.app',
        'Contents',
        'MacOS',
        'Google Chrome',
      )
      if (normalizeForCompare(realExec, 'darwin') !== normalizeForCompare(expected, 'darwin'))
        continue
    } else if (platform === 'win32') {
      const realRoot = await resolveSafePath(fs, candidate.root)
      if (!realRoot) continue
      const expected = win32.join(realRoot, 'Google', 'Chrome', 'Application', 'chrome.exe')
      if (normalizeForCompare(realExec, 'win32') !== normalizeForCompare(expected, 'win32'))
        continue
    } else if (!linuxAllowedTargets?.has(normalizeForCompare(realExec, 'linux'))) {
      continue
    }

    let fileInfo: Awaited<ReturnType<ChromeFsAdapter['stat']>>
    try {
      fileInfo = await fs.stat(realExec)
    } catch {
      continue
    }
    if (!fileInfo.isFile()) continue

    if (platform !== 'win32') {
      if ((fileInfo.mode & WORLD_WRITABLE_BIT) !== 0) continue
      try {
        await fs.access(realExec, constants.X_OK)
      } catch {
        continue
      }
    } else {
      try {
        await fs.access(realExec, constants.F_OK)
      } catch {
        continue
      }
    }

    return realExec
  }

  throw new Error(
    'Google Chrome was not found in a standard installation location on this computer.',
  )
}

/**
 * Create and validate the dedicated per-profile Dovo Chrome user-data directory under Electron's
 * userData directory. Rejects private profiles, symlinks, containment escapes, and personal Chrome paths.
 */
export async function ensureChromeUserDataDir(
  profileId: string,
  deps: Pick<ChromeLaunchDeps, 'platform' | 'env' | 'homeDir' | 'userDataRoot' | 'fs'> = {},
  directory: 'profiles' | 'web-apps' = 'profiles',
): Promise<string> {
  const safeProfileId = validateChromeProfileId(profileId)
  const platform = asSupportedPlatform(deps.platform ?? process.platform)
  const env = deps.env ?? process.env
  const homeDir = deps.homeDir ?? homedir()
  const fs = deps.fs ?? defaultFs
  const api = pathApiFor(platform)

  const userDataRoot = deps.userDataRoot ?? app.getPath('userData')
  if (
    typeof userDataRoot !== 'string' ||
    !userDataRoot.trim() ||
    CONTROL_CHARS.test(userDataRoot) ||
    !api.isAbsolute(userDataRoot) ||
    (platform === 'win32' && !isCleanWindowsRoot(userDataRoot))
  ) {
    throw new Error('The dedicated Chrome profile directory is unavailable.')
  }

  const normalizedRoot = api.normalize(userDataRoot.trim())
  const chromeRoot = api.join(normalizedRoot, 'browser-chrome')
  const profilesRoot = api.join(chromeRoot, directory)
  const folderName = `profile-${safeProfileId}`
  const profileDir = api.join(profilesRoot, folderName)

  const personalDirs = personalChromeUserDataDirs(platform, env, homeDir)
  for (const personal of personalDirs) {
    if (
      pathsOverlap(profileDir, personal, platform) ||
      pathsOverlap(normalizedRoot, personal, platform)
    ) {
      throw new Error('Refusing to use a personal Google Chrome profile directory.')
    }
  }

  await fs.mkdir(normalizedRoot, { recursive: true })

  for (const dir of [chromeRoot, profilesRoot, profileDir]) {
    let info: Awaited<ReturnType<ChromeFsAdapter['lstat']>> | undefined
    try {
      info = await fs.lstat(dir)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    }
    if (!info) {
      try {
        await fs.mkdir(dir, { recursive: false, mode: 0o700 })
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
      }
      info = await fs.lstat(dir)
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error('The dedicated Chrome profile directory must be a local folder, not a link.')
    }
  }

  const [realProfilesRoot, realProfileDir] = await Promise.all([
    fs.realpath(profilesRoot),
    fs.realpath(profileDir),
  ])

  if (
    normalizeForCompare(api.dirname(realProfileDir), platform) !==
      normalizeForCompare(realProfilesRoot, platform) ||
    normalizeForCompare(api.basename(realProfileDir), platform) !==
      normalizeForCompare(folderName, platform)
  ) {
    throw new Error('The dedicated Chrome profile directory resolved outside Dovo storage.')
  }

  for (const personal of personalDirs) {
    if (pathsOverlap(realProfileDir, personal, platform)) {
      throw new Error('Refusing to use a personal Google Chrome profile directory.')
    }
    const realPersonal = await resolveSafePath(fs, personal)
    if (realPersonal && pathsOverlap(realProfileDir, realPersonal, platform)) {
      throw new Error('Refusing to use a personal Google Chrome profile directory.')
    }
  }

  return realProfileDir
}

/** Validate a Chrome launch mode: ordinary browser window/tab ('browser') or standalone app window ('app'). */
export function validateChromeLaunchMode(mode: ChromeLaunchMode = 'browser'): ChromeLaunchMode {
  if (mode === 'browser' || mode === 'app') return mode
  throw new Error('Invalid Google Chrome launch mode.')
}

function validateChromeUserDataDirArg(userDataDir: string): string {
  if (
    typeof userDataDir !== 'string' ||
    !userDataDir ||
    userDataDir !== userDataDir.trim() ||
    CONTROL_CHARS.test(userDataDir) ||
    (!isCleanPosixAbsolute(userDataDir) && !isCleanWindowsRoot(userDataDir))
  ) {
    throw new Error('The dedicated Chrome profile directory is invalid.')
  }
  return userDataDir
}

/** Build shell-free Google Chrome CLI arguments with an isolated user-data directory and no debug flags. */
export function buildChromeLaunchArgs(
  userDataDir: string,
  url: string,
  mode: ChromeLaunchMode = 'browser',
): string[] {
  const safeMode = validateChromeLaunchMode(mode)
  const safeUrl = validateChromePageUrl(url)
  const safeUserDataDir = validateChromeUserDataDirArg(userDataDir)
  const baseArgs = [
    `--user-data-dir=${safeUserDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ]
  if (safeMode === 'app') {
    return [...baseArgs, `--app=${safeUrl}`]
  }
  return [...baseArgs, '--', safeUrl]
}

/** Build shell-free Google Chrome CLI arguments for opening a validated site in its own app window (--app=...). */
export function buildChromeAppLaunchArgs(userDataDir: string, url: string): string[] {
  return buildChromeLaunchArgs(userDataDir, url, 'app')
}

export function sanitizedChromeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env }
  for (const key of Object.keys(next)) {
    if (STRIPPED_ENV_KEYS.has(key) || key.toUpperCase() === 'META_API_KEY') {
      delete next[key]
    }
  }
  return next
}

/**
 * Open a validated HTTP(S) web page in installed Google Chrome inside Dovo's dedicated per-profile
 * user-data directory, without a shell, debug ports, or access to any personal Chrome profile.
 */
export async function openBrowserPageInChrome(
  request: ChromeLaunchRequest,
  deps: ChromeLaunchDeps = {},
): Promise<ChromeLaunchPlan> {
  const mode = validateChromeLaunchMode(request?.mode)
  const profileId = validateChromeProfileId(request?.profileId)
  const url = validateChromePageUrl(request?.url)
  getSharedBrowserPolicyController().assertChromeLaunchAllowed({ profileId, url, mode })
  const executable = await findInstalledChromeExecutable(deps)
  const userDataDir = await ensureChromeUserDataDir(profileId, deps)
  deps.assertStillValid?.()
  getSharedBrowserPolicyController().assertChromeLaunchAllowed({ profileId, url, mode })
  const args = buildChromeLaunchArgs(userDataDir, url, mode)
  const env = sanitizedChromeEnvironment(deps.env)
  const spawnProcess: ChromeSpawnFn =
    deps.spawn ?? ((command, argv, options) => spawn(command, argv, options))

  await new Promise<void>((resolve, reject) => {
    const child = spawnProcess(executable, args, {
      cwd: userDataDir,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      shell: false,
    })
    child.once('error', (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      reject(new Error(`Could not launch Google Chrome: ${message}`))
    })
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })

  return { executable, args, userDataDir, url, profileId, mode }
}

/**
 * Open a validated HTTP(S) web page in its own Google Chrome app window (--app=...) inside Dovo's
 * dedicated per-profile user-data directory, preserving all isolation and input-validation guarantees.
 */
export async function openBrowserPageInChromeApp(
  request: ChromeAppLaunchRequest,
  deps: ChromeLaunchDeps = {},
): Promise<ChromeLaunchPlan> {
  return openBrowserPageInChrome(
    {
      profileId: request?.profileId,
      url: request?.url,
      mode: 'app',
    },
    deps,
  )
}
