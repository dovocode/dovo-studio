import { chmod, mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { GitService } from './git.js'
import {
  cloneWorktreeCaches,
  cloneWorktreeTreeCoW,
  copyFileWithReflink,
  isPurePackageInstallCommand,
  lockfileHashes,
  lockfilesMatch,
  parseDiffNameStatus,
  parseStatusExclusions,
  probeCopyOnWrite,
  probeFilesystemCopyOnWriteSync,
} from './cow-clone.js'
import { StandbyWorktreePool } from '../tasks/standby-worktrees.js'

async function initRepo(root: string) {
  const git = new GitService()
  await git.command(root, ['init', '-b', 'main'])
  await git.command(root, ['config', 'user.email', 'test@dovo.test'])
  await git.command(root, ['config', 'user.name', 'Dovo Test'])
  await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
  await git.command(root, ['add', 'README.md'])
  await git.command(root, ['commit', '-m', 'init'])
  return git
}

it('probes CoW capability without writing into the source repo and copies via reflink fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cow-test-'))
  try {
    const srcDir = join(root, 'repo')
    const dstDir = join(root, 'worktrees')
    await mkdir(srcDir, { recursive: true })
    await writeFile(join(srcDir, 'hello.txt'), 'hello cow', 'utf8')

    const cap = await probeCopyOnWrite(srcDir, dstDir)
    expect(typeof cap.supported).toBe('boolean')
    expect(cap.sameVolume).toBe(true)

    const copied = join(dstDir, 'hello.txt')
    await copyFileWithReflink(join(srcDir, 'hello.txt'), copied, true)
    expect(await readFile(copied, 'utf8')).toBe('hello cow')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('validates pure package install commands and lockfile SHA-256 matching safely', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-lock-test-'))
  try {
    const a = join(root, 'a')
    const b = join(root, 'b')
    await mkdir(a, { recursive: true })
    await mkdir(b, { recursive: true })

    const match = async () => lockfilesMatch(await lockfileHashes(a), await lockfileHashes(b))
    expect(await match()).toBe(false)

    await writeFile(join(a, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8')
    await writeFile(join(b, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8')
    expect(await match()).toBe(true)

    await writeFile(join(b, 'pnpm-lock.yaml'), 'lockfileVersion: 9.1\n', 'utf8')
    expect(await match()).toBe(false)

    expect(isPurePackageInstallCommand('pnpm install')).toBe(true)
    expect(isPurePackageInstallCommand('pnpm install --frozen-lockfile')).toBe(true)
    expect(isPurePackageInstallCommand('npm ci --prefer-offline')).toBe(true)
    expect(isPurePackageInstallCommand('bun install --frozen-lockfile')).toBe(true)
    expect(isPurePackageInstallCommand('pnpm install && pnpm build')).toBe(false)
    expect(isPurePackageInstallCommand('pnpm install; echo hi')).toBe(false)
    expect(isPurePackageInstallCommand('echo ok > setup.txt')).toBe(false)
    expect(isPurePackageInstallCommand('')).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('never copies symlinks or overwrites existing directories in cloneWorktreeCaches', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cow-cache-'))
  try {
    const src = join(root, 'src')
    const dst = join(root, 'dst')
    const external = join(root, 'external')
    await mkdir(src, { recursive: true })
    await mkdir(dst, { recursive: true })
    await mkdir(external, { recursive: true })
    await writeFile(join(external, 'secret.txt'), 'secret', 'utf8')
    await symlink(external, join(src, 'node_modules'))

    const result = await cloneWorktreeCaches(src, dst)
    expect(result.cloned).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('uses the clean-tree fast path in git.snapshot and produces the exact HEAD tree SHA', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-fast-snap-'))
  try {
    const git = await initRepo(root)
    const headTree = (await git.command(root, ['rev-parse', 'HEAD^{tree}'])).trim()
    const checkoutSpy = vi.spyOn(git, 'checkoutCommand')

    const cleanSnap = await git.snapshot(root, 'refs/dovo/checkpoints/clean/before')
    expect(cleanSnap).toBe(headTree)
    // Clean fast path skips `git add -A` and `git write-tree` completely.
    expect(checkoutSpy).not.toHaveBeenCalled()

    // Unchanged checkpoints short-circuit in 0ms without spawning git diff.
    const cmdSpy = vi.spyOn(git, 'command')
    const unchanged = await git.checkpointChanges(root, cleanSnap, cleanSnap)
    expect(unchanged).toEqual({ files: [], omitted: [] })
    expect(cmdSpy).not.toHaveBeenCalled()

    // Dirty tree falls back to private-index snapshot and captures the new file.
    await writeFile(join(root, 'dirty.txt'), 'changed\n', 'utf8')
    // Backdate mtime past the 1.5s racy-clean guard so a subsequent unchanged follow-up reuses the cached tree.
    const { utimes } = await import('node:fs/promises')
    const past = new Date(Date.now() - 5000)
    await utimes(join(root, 'dirty.txt'), past, past)
    const dirtySnap = await git.snapshot(root, 'refs/dovo/checkpoints/dirty/after')
    expect(dirtySnap).not.toBe(headTree)
    expect(checkoutSpy).toHaveBeenCalled()

    // Unchanged follow-up snapshot reuses the exact cached tree without re-running git add/write-tree.
    checkoutSpy.mockClear()
    const followupSnap = await git.snapshot(root, 'refs/dovo/checkpoints/dirty/followup-before')
    expect(followupSnap).toBe(dirtySnap)
    expect(checkoutSpy).not.toHaveBeenCalled()

    // Editing the dirty file immediately invalidates the cache and computes a new tree SHA.
    await writeFile(join(root, 'dirty.txt'), 'changed again\n', 'utf8')
    const editedSnap = await git.snapshot(root, 'refs/dovo/checkpoints/dirty/after-edit')
    expect(editedSnap).not.toBe(dirtySnap)
    expect(checkoutSpy).toHaveBeenCalled()

    const diff = await git.checkpointChanges(root, cleanSnap, dirtySnap)
    expect(diff.files.map((f) => f.path)).toEqual(['dirty.txt'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('warms and atomically claims a standby worktree and disposes cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-standby-'))
  try {
    const repo = join(root, 'repo')
    const worktrees = join(root, 'worktrees')
    await mkdir(repo, { recursive: true })
    const git = await initRepo(repo)
    const commonDir = (
      await git.command(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    ).trim()
    const head = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()

    const pool = new StandbyWorktreePool(git, () => worktrees)
    await pool.warm(commonDir, repo, head)
    expect(pool.has(commonDir)).toBe(true)

    const targetDir = join(worktrees, 'claimed-task')
    const claimed = await pool.claim(commonDir, repo, targetDir, 'dovo/fast-branch', head)
    expect(claimed).toBe(true)
    expect(pool.has(commonDir)).toBe(false)
    expect((await git.command(targetDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()).toBe(
      'dovo/fast-branch',
    )
    expect(await readFile(join(targetDir, 'README.md'), 'utf8')).toBe('# demo\n')

    // Warm another slot, advance main by a commit, and verify delta claim still succeeds.
    await pool.warm(commonDir, repo, head)
    expect(pool.size()).toBe(1)
    await writeFile(join(repo, 'NEW.md'), 'delta commit\n', 'utf8')
    await git.command(repo, ['add', 'NEW.md'])
    await git.command(repo, ['commit', '-m', 'second'])
    const head2 = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()
    const deltaDir = join(worktrees, 'claimed-delta')
    const claimedDelta = await pool.claim(commonDir, repo, deltaDir, 'dovo/delta-branch', head2)
    expect(claimedDelta).toBe(true)
    expect(await readFile(join(deltaDir, 'NEW.md'), 'utf8')).toBe('delta commit\n')
    expect((await git.command(deltaDir, ['rev-parse', 'HEAD'])).trim()).toBe(head2)

    // Warm another slot and verify dispose cleans it up completely.
    await pool.warm(commonDir, repo, head2)
    expect(pool.size()).toBe(1)
    await pool.dispose()
    expect(pool.size()).toBe(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('appends checkout.workers=0 via GIT_CONFIG_COUNT without clobbering existing entries', () => {
  const git = new GitService()
  const baseEnv = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: 'x',
  }
  const env = git.parallelCheckoutEnv(baseEnv)
  expect(env.GIT_CONFIG_COUNT).toBe('2')
  expect(env.GIT_CONFIG_KEY_0).toBe('http.extraHeader')
  expect(env.GIT_CONFIG_KEY_1).toBe('checkout.workers')
  expect(env.GIT_CONFIG_VALUE_1).toBe('0')
})

it('parses git status exclusions and clones only clean tracked subtrees without leaking untracked or ignored files', async () => {
  const dirty = parseStatusExclusions(' M src/a.ts\0?? untracked.txt\0!! .env\0')
  expect(dirty.cleanTracked).toBe(false)

  const clean = parseStatusExclusions('?? untracked.txt\0!! apps/web/node_modules/\0!! .env\0')
  expect(clean.cleanTracked).toBe(true)
  expect([...clean.excludedPaths].sort()).toEqual([
    '.env',
    'apps/web/node_modules',
    'untracked.txt',
  ])
  expect([...clean.excludedAncestors].sort()).toEqual(['apps', 'apps/web'])

  const root = await mkdtemp(join(tmpdir(), 'dovo-cow-tree-'))
  try {
    const repo = join(root, 'repo')
    const target = join(root, 'wt')
    await mkdir(join(repo, 'packages', 'core'), { recursive: true })
    await mkdir(join(repo, 'apps', 'web', 'src'), { recursive: true })
    await mkdir(join(repo, 'apps', 'web', 'node_modules', 'pkg'), { recursive: true })
    const git = await initRepo(repo)
    await writeFile(join(repo, '.gitignore'), '.env\nnode_modules/\n', 'utf8')
    await writeFile(join(repo, 'packages', 'core', 'index.ts'), 'export const ok = 1\n', 'utf8')
    await writeFile(join(repo, 'apps', 'web', 'src', 'main.ts'), 'export const app = 2\n', 'utf8')
    await git.command(repo, ['add', '.gitignore', 'packages/core/index.ts', 'apps/web/src/main.ts'])
    await git.command(repo, ['commit', '-m', 'add tracked tree'])

    // Add untracked and gitignored files that MUST NOT leak into the new worktree.
    await writeFile(join(repo, '.env'), 'SECRET=do-not-copy\n', 'utf8')
    await writeFile(join(repo, 'scratch.tmp'), 'untracked\n', 'utf8')
    await writeFile(
      join(repo, 'apps', 'web', 'node_modules', 'pkg', 'index.js'),
      'ignored\n',
      'utf8',
    )

    await git.command(repo, ['worktree', 'add', '--no-checkout', '-b', 'cow-tree', target, 'HEAD'])
    const statusZ = await git.command(repo, [
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '--ignored=matching',
      '-z',
    ])
    const exclusions = parseStatusExclusions(statusZ)
    expect(exclusions.cleanTracked).toBe(true)
    const sourceGitDir = (
      await git.command(repo, ['rev-parse', '--path-format=absolute', '--git-dir'])
    ).trim()

    const result = await cloneWorktreeTreeCoW(repo, target, {
      ...exclusions,
      sourceGitDir,
      forceReflink: false,
    })
    expect(result.seededIndex).toBe(true)
    expect(result.clonedSubtrees).toBeGreaterThanOrEqual(1) // packages/ cloned as whole subtree

    // Tracked files exist and match exactly.
    expect(await readFile(join(target, 'packages', 'core', 'index.ts'), 'utf8')).toBe(
      'export const ok = 1\n',
    )
    expect(await readFile(join(target, 'apps', 'web', 'src', 'main.ts'), 'utf8')).toBe(
      'export const app = 2\n',
    )
    // Untracked and gitignored files were NOT leaked.
    await expect(readFile(join(target, '.env'), 'utf8')).rejects.toThrow()
    await expect(readFile(join(target, 'scratch.tmp'), 'utf8')).rejects.toThrow()
    await expect(
      readFile(join(target, 'apps', 'web', 'node_modules', 'pkg', 'index.js'), 'utf8'),
    ).rejects.toThrow()

    // Seeded index reports a completely clean worktree against HEAD.
    await git.command(target, ['update-index', '-q', '--refresh'])
    const wtStatus = await git.command(target, ['status', '--porcelain=v1', '-z'])
    expect(wtStatus).toBe('')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('StandbyWorktreePool keeps 2 warm slots for parallel claims and disposes every slot cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-standby-multi-'))
  try {
    const repo = join(root, 'repo')
    const worktrees = join(root, 'worktrees')
    await mkdir(repo, { recursive: true })
    const git = await initRepo(repo)
    const commonDir = (
      await git.command(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    ).trim()
    const head = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()

    const pool = new StandbyWorktreePool(git, () => worktrees, 2)
    await pool.ensureTarget(commonDir, repo, head, 2)
    expect(pool.size()).toBe(2)

    const [claimedA, claimedB] = await Promise.all([
      pool.claim(commonDir, repo, join(worktrees, 'wt-a'), 'dovo/slot-a', head),
      pool.claim(commonDir, repo, join(worktrees, 'wt-b'), 'dovo/slot-b', head),
    ])
    expect(claimedA).toBe(true)
    expect(claimedB).toBe(true)
    expect(pool.size()).toBe(0)

    await pool.ensureTarget(commonDir, repo, head, 2)
    expect(pool.size()).toBe(2)
    await pool.dispose()
    expect(pool.size()).toBe(0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('StandbyWorktreePool prevents double-claiming a single non-matching slot and aborts in-flight waits promptly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-standby-race-'))
  try {
    const repo = join(root, 'repo')
    const worktrees = join(root, 'worktrees')
    await mkdir(repo, { recursive: true })
    const git = await initRepo(repo)
    const commonDir = (
      await git.command(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    ).trim()
    const firstHead = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()
    await writeFile(join(repo, 'second.txt'), 'two\n', 'utf8')
    await git.command(repo, ['add', 'second.txt'])
    await git.command(repo, ['commit', '-m', 'second'])
    const secondHead = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()

    const pool = new StandbyWorktreePool(git, () => worktrees, 2)
    await pool.warm(commonDir, repo, firstHead)
    expect(pool.size()).toBe(1)

    const results = await Promise.all([
      pool.claim(commonDir, repo, join(worktrees, 'race-a'), 'dovo/race-a', secondHead),
      pool.claim(commonDir, repo, join(worktrees, 'race-b'), 'dovo/race-b', secondHead),
    ])
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(pool.size()).toBe(0)

    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let releaseWarm: (() => void) | undefined
    const warmGate = new Promise<void>((resolve) => {
      releaseWarm = resolve
    })
    const blockingGit = Object.assign(Object.create(Object.getPrototypeOf(git)), git, {
      addWorktree: () => {
        markStarted?.()
        return warmGate
      },
    })
    const waitPool = new StandbyWorktreePool(blockingGit, () => worktrees, 1)
    const warming = waitPool.warm(commonDir, repo, secondHead)
    await started
    const controller = new AbortController()
    const pendingClaim = waitPool.claim(
      commonDir,
      repo,
      join(worktrees, 'aborted'),
      'dovo/aborted',
      secondHead,
      controller.signal,
    )
    controller.abort(new Error('cancelled'))
    await expect(pendingClaim).rejects.toThrow('cancelled')
    releaseWarm?.()
    await warming
    await waitPool.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('parses dirty tracked paths, renames, and git diff --name-status deltas accurately', () => {
  const dirty = parseStatusExclusions(
    ' M src/a.ts\0A  src/staged.ts\0 D gone.txt\0R  dst/new.ts\0src/old.ts\0?? scratch.tmp\0',
  )
  expect(dirty.cleanTracked).toBe(false)
  expect([...dirty.dirtyTrackedPaths].sort()).toEqual([
    'dst/new.ts',
    'gone.txt',
    'src/a.ts',
    'src/old.ts',
    'src/staged.ts',
  ])
  expect(dirty.excludedPaths.has('src/a.ts')).toBe(true)
  expect(dirty.excludedPaths.has('dst/new.ts')).toBe(true)
  expect(dirty.excludedPaths.has('src/old.ts')).toBe(true)
  expect(dirty.excludedPaths.has('scratch.tmp')).toBe(true)
  expect(dirty.excludedAncestors.has('src')).toBe(true)
  expect(dirty.excludedAncestors.has('dst')).toBe(true)

  const diff = parseDiffNameStatus(
    'M\0src/app.ts\0A\0src/new.ts\0D\0legacy/old.ts\0T\0bin/link\0R100\0a.txt\0b.txt\0',
  )
  expect([...diff.changedPaths].sort()).toEqual([
    'a.txt',
    'b.txt',
    'bin/link',
    'legacy/old.ts',
    'src/app.ts',
    'src/new.ts',
  ])
  expect([...diff.checkoutPaths].sort()).toEqual(['b.txt', 'bin/link', 'src/app.ts', 'src/new.ts'])
})

it('probes filesystem CoW synchronously without creating missing directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cow-sync-probe-'))
  try {
    const nonexistent = join(root, 'nested', 'not-created-yet')
    const status = probeFilesystemCopyOnWriteSync(nonexistent)
    expect(existsSync(nonexistent)).toBe(false)
    expect(
      process.platform !== 'win32' ||
        (status?.supported === false &&
          status.method === 'none' &&
          status.reason === 'platform-unsupported'),
    ).toBe(true)
    expect(
      status === undefined ||
        (typeof status.supported === 'boolean' &&
          ['apfs', 'reflink', 'none'].includes(status.method)),
    ).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('uses CoW by default on small repos, dirty checkouts, delta commits, and caches, and respects opt-out', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cow-e2e-'))
  try {
    const repo = join(root, 'repo')
    const worktrees = join(root, 'worktrees')
    await mkdir(join(repo, 'scripts'), { recursive: true })
    await mkdir(worktrees, { recursive: true })
    const git = await initRepo(repo)
    await writeFile(join(repo, '.gitignore'), '.env\nnode_modules/\n', 'utf8')
    await writeFile(join(repo, 'keep.txt'), 'v1\n', 'utf8')
    await writeFile(join(repo, 'deleted-in-source.txt'), 'original\n', 'utf8')
    await writeFile(join(repo, 'flip'), 'file-content\n', 'utf8')
    await writeFile(join(repo, 'scripts', 'run.sh'), '#!/bin/sh\necho ok\n', 'utf8')
    await chmod(join(repo, 'scripts', 'run.sh'), 0o755)
    await git.command(repo, ['add', '.'])
    await git.command(repo, ['commit', '-m', 'c1'])
    const c1 = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()

    // Second commit modifies a file, deletes one, adds one, and flips a file into a directory.
    await writeFile(join(repo, 'keep.txt'), 'v2\n', 'utf8')
    await writeFile(join(repo, 'added-in-c2.txt'), 'second\n', 'utf8')
    await rm(join(repo, 'flip'))
    await mkdir(join(repo, 'flip'), { recursive: true })
    await writeFile(join(repo, 'flip', 'nested.txt'), 'dir-content\n', 'utf8')
    await git.command(repo, ['add', '-A'])
    await git.command(repo, ['commit', '-m', 'c2'])
    const c2 = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()

    // Add untracked, secret ignored, and cache directory in the source checkout.
    await writeFile(join(repo, '.env'), 'SECRET=stay-in-source\n', 'utf8')
    await writeFile(join(repo, 'scratch.tmp'), 'untracked\n', 'utf8')
    await mkdir(join(repo, 'node_modules', 'demo-pkg'), { recursive: true })
    await writeFile(
      join(repo, 'node_modules', 'demo-pkg', 'index.js'),
      'module.exports = 42\n',
      'utf8',
    )

    // Dirty the source checkout (modify, stage, delete tracked files).
    await writeFile(join(repo, 'README.md'), '# dirty source\n', 'utf8')
    await writeFile(join(repo, 'staged-only.txt'), 'not committed\n', 'utf8')
    await git.command(repo, ['add', 'staged-only.txt'])
    await rm(join(repo, 'deleted-in-source.txt'))

    const cap = await probeCopyOnWrite(repo, worktrees)
    const checkoutSpy = vi.spyOn(git, 'checkoutCommand')

    // 1. Default CoW from dirty source checkout at c2.
    const dirtyTarget = join(worktrees, 'wt-dirty-c2')
    await git.addWorktree(repo, dirtyTarget, ['-b', 'dovo/cow-dirty-c2', dirtyTarget, c2])
    expect(await readFile(join(dirtyTarget, 'README.md'), 'utf8')).toBe('# demo\n')
    expect(await readFile(join(dirtyTarget, 'deleted-in-source.txt'), 'utf8')).toBe('original\n')
    expect(await readFile(join(dirtyTarget, 'flip', 'nested.txt'), 'utf8')).toBe('dir-content\n')
    expect((await stat(join(dirtyTarget, 'scripts', 'run.sh'))).mode & 0o111).not.toBe(0)
    expect(existsSync(join(dirtyTarget, 'staged-only.txt'))).toBe(false)
    expect(existsSync(join(dirtyTarget, '.env'))).toBe(false)
    expect(existsSync(join(dirtyTarget, 'scratch.tmp'))).toBe(false)
    expect(await git.command(dirtyTarget, ['status', '--porcelain=v1', '-z'])).toBe('')
    const clonedPkg = cap.supported
      ? await readFile(join(dirtyTarget, 'node_modules', 'demo-pkg', 'index.js'), 'utf8')
      : null
    expect(clonedPkg).toBe(cap.supported ? 'module.exports = 42\n' : null)
    expect(
      cap.supported &&
        checkoutSpy.mock.calls.some(
          ([, args]) => args[0] === 'read-tree' && args.includes('--reset'),
        ),
    ).toBe(false)

    // 2. Default CoW targeting a different commit (c1 while source HEAD is c2, dir -> file transition).
    checkoutSpy.mockClear()
    const deltaTarget = join(worktrees, 'wt-delta-c1')
    await git.addWorktree(repo, deltaTarget, ['-b', 'dovo/cow-delta-c1', deltaTarget, c1])
    expect(await readFile(join(deltaTarget, 'keep.txt'), 'utf8')).toBe('v1\n')
    expect(await readFile(join(deltaTarget, 'flip'), 'utf8')).toBe('file-content\n')
    expect(await readFile(join(deltaTarget, 'deleted-in-source.txt'), 'utf8')).toBe('original\n')
    expect(existsSync(join(deltaTarget, 'added-in-c2.txt'))).toBe(false)
    expect(await git.command(deltaTarget, ['status', '--porcelain=v1', '-z'])).toBe('')
    expect(
      cap.supported &&
        checkoutSpy.mock.calls.some(
          ([, args]) => args[0] === 'read-tree' && args.includes('--reset'),
        ),
    ).toBe(false)

    // 3. Opt-out via preference callback skips CoW tree and cache cloning.
    const noCowGit = new GitService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => false,
    )
    const noCowTarget = join(worktrees, 'wt-no-cow')
    await noCowGit.addWorktree(repo, noCowTarget, ['-b', 'dovo/no-cow-c2', noCowTarget, c2])
    expect(await readFile(join(noCowTarget, 'keep.txt'), 'utf8')).toBe('v2\n')
    expect(await git.command(noCowTarget, ['status', '--porcelain=v1', '-z'])).toBe('')
    expect(existsSync(join(noCowTarget, 'node_modules', 'demo-pkg', 'index.js'))).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('recovers a complete clean worktree via read-tree --reset when post-CoW verification fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cow-fallback-'))
  try {
    const repo = join(root, 'repo')
    const worktrees = join(root, 'worktrees')
    await mkdir(repo, { recursive: true })
    await mkdir(worktrees, { recursive: true })
    const git = await initRepo(repo)
    const head = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()
    const cap = await probeCopyOnWrite(repo, worktrees)

    const originalCheckout = git.checkoutCommand.bind(git)
    let forcedMismatch = false
    let resetCalled = false
    vi.spyOn(git, 'checkoutCommand').mockImplementation(
      (cwd, args, signal, env, timeout, input) => {
        if (!forcedMismatch && args[0] === 'status' && args.includes('--porcelain=v1')) {
          forcedMismatch = true
          return Promise.resolve(' M README.md\0')
        }
        if (args[0] === 'read-tree' && args.includes('--reset')) resetCalled = true
        return originalCheckout(cwd, args, signal, env, timeout, input)
      },
    )

    const target = join(worktrees, 'wt-fallback')
    await git.addWorktree(repo, target, ['-b', 'dovo/fallback-reset', target, head])
    expect(forcedMismatch).toBe(cap.supported)
    expect(resetCalled).toBe(cap.supported)
    expect(await readFile(join(target, 'README.md'), 'utf8')).toBe('# demo\n')
    expect(await git.command(target, ['status', '--porcelain=v1', '-z'])).toBe('')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('StandbyWorktreePool ignores and disposes slots warmed under a different CoW preference', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-standby-cow-pref-'))
  try {
    const repo = join(root, 'repo')
    const worktrees = join(root, 'worktrees')
    await mkdir(repo, { recursive: true })
    let cowEnabled = true
    const git = new GitService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => cowEnabled,
    )
    await git.command(repo, ['init', '-b', 'main'])
    await git.command(repo, ['config', 'user.email', 'test@dovo.test'])
    await git.command(repo, ['config', 'user.name', 'Dovo Test'])
    await writeFile(join(repo, 'README.md'), '# standby\n', 'utf8')
    await git.command(repo, ['add', 'README.md'])
    await git.command(repo, ['commit', '-m', 'init'])
    const commonDir = (
      await git.command(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    ).trim()
    const head = (await git.command(repo, ['rev-parse', 'HEAD'])).trim()

    const pool = new StandbyWorktreePool(git, () => worktrees)
    await pool.warm(commonDir, repo, head)
    expect(pool.has(commonDir)).toBe(true)
    expect(pool.size()).toBe(1)

    // Flipping the preference invalidates slots warmed under the old mode.
    cowEnabled = false
    expect(pool.has(commonDir)).toBe(false)
    const claimed = await pool.claim(
      commonDir,
      repo,
      join(worktrees, 'wt-after-toggle'),
      'dovo/after-toggle',
      head,
    )
    expect(claimed).toBe(false)
    expect(pool.size()).toBe(0)
    await pool.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
