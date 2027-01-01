import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, copyFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { safeFile } from '../repositories/paths.js'

const exec = promisify(execFile)

export interface CowCapability {
  supported: boolean
  /** True only when the OS/filesystem supports O(1) directory-level CoW cloning (macOS APFS clonefile). */
  directoryClone: boolean
  sameVolume: boolean
  method: 'apfs' | 'reflink' | 'none'
  reason?: string
}

export interface FilesystemCowStatus {
  supported: boolean
  method: 'apfs' | 'reflink' | 'none'
  reason?: string
}

/** Heavy gitignored dependency and build cache directories safe to clone via CoW reflinks. */
const COW_CACHE_DIRS = ['node_modules', '.next/cache', '.turbo', '.venv', 'Pods', 'target'] as const

const LOCKFILE_CANDIDATES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
] as const

const probeCache = new Map<string, Promise<CowCapability>>()
const devCapabilityCache = new Map<number, Omit<CowCapability, 'sameVolume'>>()
const DEFINITIVE_UNSUPPORTED_COW_CODES = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'ENOTTY'])

function missing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

function existingDeviceSync(target: string): number | undefined {
  let cursor = target
  for (let depth = 0; depth < 8; depth++) {
    try {
      return statSync(cursor).dev
    } catch {
      const parent = dirname(cursor)
      if (parent === cursor) return undefined
      cursor = parent
    }
  }
  return undefined
}

/**
 * Synchronously probe (and cache per filesystem device) whether `targetDir`'s volume supports
 * Copy-on-Write reflinks. Never creates `targetDir` or writes into user repositories: prefers
 * `tmpdir()` when it shares `stat.dev`, otherwise probes inside an already-existing `targetDir`.
 */
export function probeFilesystemCopyOnWriteSync(targetDir: string): FilesystemCowStatus | undefined {
  if (process.platform === 'win32') {
    return { supported: false, method: 'none', reason: 'platform-unsupported' }
  }
  const targetDev = existingDeviceSync(targetDir)
  if (targetDev === undefined) return undefined
  const cached = devCapabilityCache.get(targetDev)
  if (cached) {
    return {
      supported: cached.supported,
      method: cached.method,
      ...(cached.reason ? { reason: cached.reason } : {}),
    }
  }
  let probeDir: string | undefined
  try {
    const tmp = tmpdir()
    if (statSync(tmp).dev === targetDev) probeDir = tmp
  } catch {
    // Fall through to checking targetDir directly.
  }
  if (!probeDir) {
    try {
      const info = statSync(targetDir)
      if (info.isDirectory() && info.dev === targetDev) probeDir = targetDir
    } catch {
      return undefined
    }
  }
  if (!probeDir) return undefined
  const id = randomUUID()
  const probeSrc = join(probeDir, `.dovo-cow-probe-src-${id}`)
  const probeDst = join(probeDir, `.dovo-cow-probe-dst-${id}`)
  try {
    try {
      writeFileSync(probeSrc, 'dovo-cow-probe', { encoding: 'utf8', flag: 'wx' })
    } catch {
      // Do not cache permission or read-only errors as filesystem CoW incapability.
      return undefined
    }
    try {
      copyFileSync(probeSrc, probeDst, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE)
      const apfs = process.platform === 'darwin'
      const cap: Omit<CowCapability, 'sameVolume'> = {
        supported: true,
        directoryClone: apfs,
        method: apfs ? 'apfs' : 'reflink',
      }
      devCapabilityCache.set(targetDev, cap)
      return { supported: true, method: cap.method }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'unsupported'
      const cap: Omit<CowCapability, 'sameVolume'> = {
        supported: false,
        directoryClone: false,
        method: 'none',
        reason: code,
      }
      if (DEFINITIVE_UNSUPPORTED_COW_CODES.has(code)) {
        devCapabilityCache.set(targetDev, cap)
      }
      return { supported: false, method: 'none', reason: code }
    }
  } finally {
    try {
      unlinkSync(probeSrc)
    } catch {
      // Ignore cleanup races.
    }
    try {
      unlinkSync(probeDst)
    } catch {
      // Ignore cleanup races.
    }
  }
}

/**
 * Probe whether Copy-on-Write reflinks (APFS clonefile or Linux Btrfs/XFS FICLONE) are supported
 * between `sourceDir` and `targetDir`. Never writes into `sourceDir` (the user's git repository):
 * checks `stat.dev` equality and probes inside `targetDir` (Dovo's worktrees root).
 */
export async function probeCopyOnWrite(
  sourceDir: string,
  targetDir: string,
): Promise<CowCapability> {
  if (process.platform === 'win32') {
    return {
      supported: false,
      directoryClone: false,
      sameVolume: false,
      method: 'none',
      reason: 'platform-unsupported',
    }
  }
  try {
    await mkdir(targetDir, { recursive: true })
    const [srcStat, dstStat] = await Promise.all([stat(sourceDir), stat(targetDir)])
    if (srcStat.dev !== dstStat.dev) {
      return {
        supported: false,
        directoryClone: false,
        sameVolume: false,
        method: 'none',
        reason: 'different-volume',
      }
    }
    const cachedDev = devCapabilityCache.get(dstStat.dev)
    if (cachedDev) return { ...cachedDev, sameVolume: true }
    const cacheKey = `${srcStat.dev}:${dstStat.dev}`
    const cached = probeCache.get(cacheKey)
    if (cached) return cached
    const run = (async (): Promise<CowCapability> => {
      const id = randomUUID()
      const probeSrc = join(targetDir, `.dovo-cow-probe-src-${id}`)
      const probeDst = join(targetDir, `.dovo-cow-probe-dst-${id}`)
      try {
        await writeFile(probeSrc, 'dovo-cow-probe', 'utf8')
        await copyFile(
          probeSrc,
          probeDst,
          constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE,
        )
        const apfs = process.platform === 'darwin'
        const cap: Omit<CowCapability, 'sameVolume'> = {
          supported: true,
          directoryClone: apfs,
          method: apfs ? 'apfs' : 'reflink',
        }
        devCapabilityCache.set(dstStat.dev, cap)
        return { ...cap, sameVolume: true }
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? String(error.code) : 'unsupported'
        const cap: Omit<CowCapability, 'sameVolume'> = {
          supported: false,
          directoryClone: false,
          method: 'none',
          reason: code,
        }
        if (DEFINITIVE_UNSUPPORTED_COW_CODES.has(code)) {
          devCapabilityCache.set(dstStat.dev, cap)
        }
        return { ...cap, sameVolume: true }
      } finally {
        await Promise.allSettled([rm(probeSrc, { force: true }), rm(probeDst, { force: true })])
      }
    })()
    probeCache.set(cacheKey, run)
    const result = await run
    if (!result.supported && !DEFINITIVE_UNSUPPORTED_COW_CODES.has(result.reason ?? ''))
      probeCache.delete(cacheKey)
    return result
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'stat-failed'
    return {
      supported: false,
      directoryClone: false,
      sameVolume: false,
      method: 'none',
      reason: code,
    }
  }
}

/** Copy a file preferring instant CoW reflink (`COPYFILE_FICLONE`) with automatic OS fallback. */
export async function copyFileWithReflink(
  source: string,
  destination: string,
  exclusive = true,
  preferReflink = true,
): Promise<void> {
  const mode =
    (preferReflink ? constants.COPYFILE_FICLONE : 0) | (exclusive ? constants.COPYFILE_EXCL : 0)
  await copyFile(source, destination, mode)
}

/**
 * Clone heavy gitignored dependency/build cache directories from `sourceRoot` into `worktreeDir`
 * using Copy-on-Write reflinks (`cp -cRp` APFS `clonefile(2)` on macOS, `cp --reflink=always -a`
 * on Linux Btrfs/XFS). Never follows top-level symlinks and never overwrites directories already
 * present in `worktreeDir`.
 */
export async function cloneWorktreeCaches(
  sourceRoot: string,
  worktreeDir: string,
  signal?: AbortSignal,
  candidates: readonly string[] = COW_CACHE_DIRS,
): Promise<{ cloned: string[]; capability: CowCapability; lockfiles: LockfileHashes }> {
  signal?.throwIfAborted()
  const capability = await probeCopyOnWrite(sourceRoot, dirname(worktreeDir))
  if (!capability.supported) return { cloned: [], capability, lockfiles: {} }
  // Read before cloning: the source can install newer dependencies while a standby worktree waits.
  const lockfiles = await lockfileHashes(sourceRoot)

  const results = await Promise.all(
    candidates.map(async (rel): Promise<string | null> => {
      signal?.throwIfAborted()
      if (rel.split(/[\\/]/).some((part) => part === '..' || part === '.git')) return null
      let srcStat: Awaited<ReturnType<typeof lstat>>
      try {
        srcStat = await lstat(join(sourceRoot, rel))
      } catch (error) {
        if (missing(error)) return null
        throw error
      }
      if (!srcStat.isDirectory() || srcStat.isSymbolicLink()) return null

      // Preserve any existing tracked or pre-created directory in the target worktree.
      try {
        await lstat(join(worktreeDir, rel))
        return null
      } catch (error) {
        if (!missing(error)) throw error
      }

      const sourcePath = await safeFile(sourceRoot, rel)
      const targetPath = await safeFile(worktreeDir, rel)
      await mkdir(dirname(targetPath), { recursive: true })
      try {
        if (capability.method === 'apfs') {
          await exec('cp', ['-cRp', sourcePath, targetPath], { signal, timeout: 60_000 })
        } else {
          await exec('cp', ['--reflink=always', '-a', sourcePath, targetPath], {
            signal,
            timeout: 120_000,
          })
        }
        return rel
      } catch (error) {
        if (signal?.aborted) throw error
        // Remove any partial target on reflink error and continue safely without failing checkout.
        await rm(targetPath, { recursive: true, force: true }).catch(() => undefined)
        return null
      }
    }),
  )
  return {
    cloned: results.filter((item): item is string => item !== null),
    capability,
    lockfiles,
  }
}

async function fileSha256(path: string): Promise<string | null> {
  try {
    const content = await readFile(path)
    return createHash('sha256').update(content).digest('hex')
  } catch (error) {
    if (missing(error)) return null
    throw error
  }
}

/** SHA-256 per JS lockfile present in a checkout. */
export type LockfileHashes = Readonly<Record<string, string>>

export async function lockfileHashes(root: string): Promise<LockfileHashes> {
  const entries = await Promise.all(
    LOCKFILE_CANDIDATES.map(async (name) => [name, await fileSha256(join(root, name))] as const),
  )
  return Object.fromEntries(
    entries.filter((entry): entry is readonly [(typeof entry)[0], string] => entry[1] !== null),
  )
}

/** Whether a checkout has exactly the lockfiles its cloned dependencies were installed from. */
export function lockfilesMatch(installed: LockfileHashes, checkout: LockfileHashes) {
  const names = Object.keys(installed)
  return (
    names.length > 0 &&
    names.length === Object.keys(checkout).length &&
    names.every((name) => installed[name] === checkout[name])
  )
}

const PURE_JS_INSTALL_PATTERN =
  /^\s*(?:pnpm|npm|yarn|bun)\s+(?:install|i|ci)(?:\s+--(?:frozen-lockfile|prefer-offline|offline|ignore-scripts|no-audit|no-fund|silent|quiet))*\s*$/

/**
 * True only when `setupCommand` is a single pure JavaScript dependency install command with no
 * shell chaining (`&&`, `||`, `;`, `|`, subshells, redirects, or newlines).
 */
export function isPurePackageInstallCommand(setupCommand: string | undefined): boolean {
  if (!setupCommand) return false
  const trimmed = setupCommand.trim()
  if (!trimmed || /[\r\n;&|`$<>()]/.test(trimmed)) return false
  return PURE_JS_INSTALL_PATTERN.test(trimmed)
}

export interface StatusExclusions {
  cleanTracked: boolean
  excludedPaths: Set<string>
  excludedAncestors: Set<string>
  dirtyTrackedPaths: Set<string>
}

export interface DiffNameStatus {
  changedPaths: Set<string>
  checkoutPaths: string[]
}

export function addExcludedPath(
  rel: string,
  excludedPaths: Set<string>,
  excludedAncestors: Set<string>,
): string | undefined {
  const normalized = rel.replace(/\/+$/, '')
  if (!normalized) return undefined
  excludedPaths.add(normalized)
  const parts = normalized.split('/')
  for (let depth = 1; depth < parts.length; depth++) {
    excludedAncestors.add(parts.slice(0, depth).join('/'))
  }
  return normalized
}

/**
 * Parse `git status --porcelain=v1 --ignored=matching --no-optional-locks -z` into:
 * - `cleanTracked`: true only when zero tracked files are modified, staged, or deleted.
 * - `excludedPaths`: untracked (`??`), gitignored (`!!`), and dirty tracked paths that must NOT be
 *   copied from the source checkout into a CoW worktree.
 * - `excludedAncestors`: parent directories containing any excluded path, which must be walked
 *   entry-by-entry instead of cloned as a single directory reflink.
 * - `dirtyTrackedPaths`: tracked paths with working-tree or index differences that must be
 *   materialized from Git when present in the target commit.
 */
export function parseStatusExclusions(porcelainZ: string): StatusExclusions {
  const excludedPaths = new Set<string>()
  const excludedAncestors = new Set<string>()
  const dirtyTrackedPaths = new Set<string>()
  let cleanTracked = true
  const tokens = porcelainZ.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token) continue
    const code = token.slice(0, 2)
    const rel = token.slice(3)
    if (code === '??' || code === '!!') {
      addExcludedPath(rel, excludedPaths, excludedAncestors)
      continue
    }
    cleanTracked = false
    const normalized = addExcludedPath(rel, excludedPaths, excludedAncestors)
    if (normalized) dirtyTrackedPaths.add(normalized)
    // Renamed / copied entries carry a second NUL-terminated path for the original filename.
    if (code.includes('R') || code.includes('C')) {
      i += 1
      const original = tokens[i]
      if (original) {
        const normalizedOriginal = addExcludedPath(original, excludedPaths, excludedAncestors)
        if (normalizedOriginal) dirtyTrackedPaths.add(normalizedOriginal)
      }
    }
  }
  return { cleanTracked, excludedPaths, excludedAncestors, dirtyTrackedPaths }
}

/**
 * Parse `git diff --name-status -z --no-renames <sourceHead> <targetCommit>` into:
 * - `changedPaths`: every path that differs between source and target (must not be CoW-copied).
 * - `checkoutPaths`: paths present in `<targetCommit>` that must be materialized from Git.
 */
export function parseDiffNameStatus(diffZ: string): DiffNameStatus {
  const changedPaths = new Set<string>()
  const checkoutPaths: string[] = []
  const tokens = diffZ.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i]
    if (!status) continue
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = tokens[i + 1]?.replace(/\/+$/, '')
      const newPath = tokens[i + 2]?.replace(/\/+$/, '')
      i += 2
      if (oldPath) changedPaths.add(oldPath)
      if (newPath) {
        changedPaths.add(newPath)
        checkoutPaths.push(newPath)
      }
      continue
    }
    const filePath = tokens[i + 1]?.replace(/\/+$/, '')
    i += 1
    if (!filePath) continue
    changedPaths.add(filePath)
    if (!status.startsWith('D')) checkoutPaths.push(filePath)
  }
  return { changedPaths, checkoutPaths }
}

async function runPool<T>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal | undefined,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (!items.length) return
  let next = 0
  let failed = false
  let failure: unknown
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (!failed && next < items.length) {
        const item = items[next++]!
        try {
          signal?.throwIfAborted()
          await fn(item)
        } catch (error) {
          if (!failed) failure = error
          failed = true
        }
      }
    }),
  )
  if (failed) throw failure
}

/**
 * Populate a `--no-checkout` worktree from a source checkout using Copy-on-Write reflinks for pure
 * unchanged tracked subtrees and files. Optionally seeds its Git index from `sourceGitDir/index`
 * when the source checkout cleanly matches the target commit. Never copies `.git`, excluded paths,
 * untracked files, or gitignored files, and never creates empty directories for excluded subtrees.
 */
export async function cloneWorktreeTreeCoW(
  sourceRoot: string,
  worktreeDir: string,
  options: {
    excludedPaths: ReadonlySet<string>
    excludedAncestors: ReadonlySet<string>
    sourceGitDir: string
    signal?: AbortSignal
    /** Copy `sourceGitDir/index` when source cleanly matches the target commit. Defaults to true. */
    seedIndex?: boolean
    /** Set false only in tests on non-CoW filesystems; production uses strict CoW reflinks. */
    forceReflink?: boolean
  },
): Promise<{ clonedSubtrees: number; clonedFiles: number; seededIndex: boolean }> {
  const {
    excludedPaths,
    excludedAncestors,
    sourceGitDir,
    signal,
    seedIndex = true,
    forceReflink = true,
  } = options
  signal?.throwIfAborted()

  const gitFile = (await readFile(join(worktreeDir, '.git'), 'utf8')).trim()
  const gitDirMatch = /^gitdir:\s*(.+)$/.exec(gitFile)
  if (!gitDirMatch) throw new Error('Expected linked worktree .git pointer file')
  const rawGitDir = gitDirMatch[1].trim()
  const worktreeGitDir = isAbsolute(rawGitDir) ? rawGitDir : resolve(worktreeDir, rawGitDir)

  const dirJobs: Array<readonly [string, string]> = []
  const fileJobs: Array<readonly [string, string]> = []
  const linkJobs: Array<readonly [string, string]> = []
  const dirsToMake = new Set<string>()

  const collect = async (relDir: string): Promise<void> => {
    signal?.throwIfAborted()
    const currentSrc = relDir ? join(sourceRoot, relDir) : sourceRoot
    const entries = await readdir(currentSrc, { withFileTypes: true })
    const subwalks: Promise<void>[] = []
    for (const entry of entries) {
      signal?.throwIfAborted()
      if (entry.name === '.git') continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (excludedPaths.has(rel)) continue
      const srcPath = join(sourceRoot, rel)
      const dstPath = join(worktreeDir, rel)
      if (entry.isSymbolicLink()) {
        if (relDir) dirsToMake.add(dirname(dstPath))
        linkJobs.push([srcPath, dstPath])
      } else if (entry.isDirectory()) {
        if (!excludedAncestors.has(rel)) {
          if (relDir) dirsToMake.add(dirname(dstPath))
          dirJobs.push([srcPath, dstPath])
        } else {
          subwalks.push(collect(rel))
        }
      } else if (entry.isFile()) {
        if (relDir) dirsToMake.add(dirname(dstPath))
        fileJobs.push([srcPath, dstPath])
      }
    }
    if (subwalks.length) await Promise.all(subwalks)
  }

  await collect('')
  await runPool([...dirsToMake], 16, signal, async (dir) => {
    await mkdir(dir, { recursive: true })
  })

  const fileCopyFlags = forceReflink
    ? constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE
    : constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE

  await Promise.all([
    runPool(dirJobs, 8, signal, async ([src, dst]) => {
      if (forceReflink) {
        if (process.platform === 'darwin') {
          await exec('cp', ['-cRp', src, dst], { signal, timeout: 60_000 })
        } else {
          await exec('cp', ['--reflink=always', '-a', src, dst], { signal, timeout: 60_000 })
        }
      } else {
        await exec('cp', ['-a', src, dst], { signal, timeout: 60_000 })
      }
    }),
    runPool(fileJobs, 32, signal, async ([src, dst]) => {
      await copyFile(src, dst, fileCopyFlags)
    }),
    runPool(linkJobs, 32, signal, async ([src, dst]) => {
      const target = await readlink(src)
      await symlink(target, dst)
    }),
  ])

  if (seedIndex) {
    await copyFile(
      join(sourceGitDir, 'index'),
      join(worktreeGitDir, 'index'),
      constants.COPYFILE_FICLONE,
    )
  }
  return {
    clonedSubtrees: dirJobs.length,
    clonedFiles: fileJobs.length + linkJobs.length,
    seededIndex: seedIndex,
  }
}
