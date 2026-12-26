import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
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

/** Heavy gitignored dependency and build cache directories safe to clone via O(1) CoW reflinks. */
const COW_CACHE_DIRS = ['node_modules', '.next/cache', '.turbo', '.venv', 'Pods', 'target'] as const

const LOCKFILE_CANDIDATES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
] as const

const probeCache = new Map<string, Promise<CowCapability>>()

function missing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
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
        return {
          supported: true,
          directoryClone: apfs,
          sameVolume: true,
          method: apfs ? 'apfs' : 'reflink',
        }
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? String(error.code) : 'unsupported'
        return {
          supported: false,
          directoryClone: false,
          sameVolume: true,
          method: 'none',
          reason: code,
        }
      } finally {
        await Promise.allSettled([rm(probeSrc, { force: true }), rm(probeDst, { force: true })])
      }
    })()
    probeCache.set(cacheKey, run)
    return run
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
): Promise<void> {
  const mode = constants.COPYFILE_FICLONE | (exclusive ? constants.COPYFILE_EXCL : 0)
  await copyFile(source, destination, mode)
}

/**
 * Clone heavy gitignored dependency/build cache directories from `sourceRoot` into `worktreeDir`
 * using O(1) directory-level Copy-on-Write cloning (`cp -cRp` APFS `clonefile(2)` on macOS).
 * Intentionally skips Linux per-file `FICLONE` directory walks because walking 100k+ files in
 * `node_modules` takes >15s on XFS/Btrfs, slower than offline package installs or skipping setup.
 * Never follows top-level symlinks and never overwrites directories already present in `worktreeDir`.
 */
export async function cloneWorktreeCaches(
  sourceRoot: string,
  worktreeDir: string,
  signal?: AbortSignal,
  candidates: readonly string[] = COW_CACHE_DIRS,
): Promise<{ cloned: string[]; capability: CowCapability; lockfiles: LockfileHashes }> {
  signal?.throwIfAborted()
  const capability = await probeCopyOnWrite(sourceRoot, dirname(worktreeDir))
  if (!capability.directoryClone) return { cloned: [], capability, lockfiles: {} }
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
        await exec('cp', ['-cRp', sourcePath, targetPath], { signal, timeout: 60_000 })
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
}

/**
 * Parse `git status --porcelain=v1 --ignored=matching --no-optional-locks -z` into:
 * - `cleanTracked`: true only when zero tracked files are modified, staged, or deleted.
 * - `excludedPaths`: untracked (`??`) and gitignored (`!!`) paths that must NOT be copied into a
 *   full-tree CoW worktree checkout.
 * - `excludedAncestors`: parent directories containing any excluded path, which must be walked
 *   entry-by-entry instead of cloned as a single O(1) directory reflink.
 */
export function parseStatusExclusions(porcelainZ: string): StatusExclusions {
  const excludedPaths = new Set<string>()
  const excludedAncestors = new Set<string>()
  let cleanTracked = true
  const tokens = porcelainZ.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token) continue
    const code = token.slice(0, 2)
    let rel = token.slice(3)
    // Renamed / copied entries carry a second NUL-terminated path for the original filename.
    if (code.includes('R') || code.includes('C')) i += 1
    if (code !== '??' && code !== '!!') {
      cleanTracked = false
      continue
    }
    rel = rel.replace(/\/+$/, '')
    if (!rel) continue
    excludedPaths.add(rel)
    const parts = rel.split('/')
    for (let depth = 1; depth < parts.length; depth++) {
      excludedAncestors.add(parts.slice(0, depth).join('/'))
    }
  }
  return { cleanTracked, excludedPaths, excludedAncestors }
}

/**
 * Populate a `--no-checkout` worktree directly from a clean source checkout at the identical commit
 * using Copy-on-Write reflinks for pure tracked subtrees and files, then seed its Git index from
 * `sourceGitDir/index`. Never copies `.git`, untracked files, or gitignored files.
 */
export async function cloneWorktreeTreeCoW(
  sourceRoot: string,
  worktreeDir: string,
  options: {
    excludedPaths: ReadonlySet<string>
    excludedAncestors: ReadonlySet<string>
    sourceGitDir: string
    signal?: AbortSignal
    /** Set false only in tests on non-CoW filesystems; production uses strict CoW reflinks. */
    forceReflink?: boolean
  },
): Promise<{ clonedSubtrees: number; clonedFiles: number; seededIndex: boolean }> {
  const { excludedPaths, excludedAncestors, sourceGitDir, signal, forceReflink = true } = options
  signal?.throwIfAborted()

  const gitFile = (await readFile(join(worktreeDir, '.git'), 'utf8')).trim()
  const gitDirMatch = /^gitdir:\s*(.+)$/.exec(gitFile)
  if (!gitDirMatch) throw new Error('Expected linked worktree .git pointer file')
  const rawGitDir = gitDirMatch[1].trim()
  const worktreeGitDir = isAbsolute(rawGitDir) ? rawGitDir : resolve(worktreeDir, rawGitDir)

  let clonedSubtrees = 0
  let clonedFiles = 0

  const copyDirCoW = async (src: string, dst: string) => {
    if (forceReflink) {
      if (process.platform === 'darwin') {
        await exec('cp', ['-cRp', src, dst], { signal, timeout: 60_000 })
      } else {
        await exec('cp', ['--reflink=always', '-a', src, dst], { signal, timeout: 60_000 })
      }
    } else {
      await exec('cp', ['-a', src, dst], { signal, timeout: 60_000 })
    }
    clonedSubtrees += 1
  }

  const fileCopyFlags = forceReflink
    ? constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE
    : constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE

  const walk = async (relDir: string) => {
    signal?.throwIfAborted()
    const currentSrc = relDir ? join(sourceRoot, relDir) : sourceRoot
    const entries = await readdir(currentSrc, { withFileTypes: true })
    for (const entry of entries) {
      signal?.throwIfAborted()
      if (entry.name === '.git') continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (excludedPaths.has(rel)) continue
      const srcPath = join(sourceRoot, rel)
      const dstPath = join(worktreeDir, rel)
      if (entry.isSymbolicLink()) {
        const target = await readlink(srcPath)
        await symlink(target, dstPath)
        clonedFiles += 1
      } else if (entry.isDirectory()) {
        if (!excludedAncestors.has(rel)) {
          await copyDirCoW(srcPath, dstPath)
        } else {
          await mkdir(dstPath, { recursive: true })
          await walk(rel)
        }
      } else if (entry.isFile()) {
        await copyFile(srcPath, dstPath, fileCopyFlags)
        clonedFiles += 1
      }
    }
  }

  await walk('')
  await copyFile(
    join(sourceGitDir, 'index'),
    join(worktreeGitDir, 'index'),
    constants.COPYFILE_FICLONE,
  )
  return { clonedSubtrees, clonedFiles, seededIndex: true }
}
