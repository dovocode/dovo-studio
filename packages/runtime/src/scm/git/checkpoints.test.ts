import { afterEach, expect, it } from 'vite-plus/test'
import {
  chmod,
  mkdir,
  lstat,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fixture } from '../../testing/fixture'
import { GitService } from './git'
import sharp from 'sharp'
import { safeFile } from '../repositories/paths.js'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
it('detects terminal Git commits and staging only in their own checkout', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const temporary = await mkdtemp(join(tmpdir(), 'dovo-checkout-revision-'))
  cleanups.push(() => rm(temporary, { recursive: true, force: true }))
  const git = new GitService()
  const linked = join(temporary, 'linked')
  await git.command(f.directory, ['worktree', 'add', '-b', 'revision-fixture', linked])
  const main = await git.checkoutChangesRevision(f.directory)
  const initial = await git.checkoutChangesRevision(linked)
  await writeFile(join(linked, 'hello.txt'), 'changed\n')
  await git.command(linked, ['add', 'hello.txt'])
  const staged = await git.checkoutChangesRevision(linked)
  expect(staged).not.toBe(initial)
  const head = await git.command(linked, ['symbolic-ref', 'HEAD'])
  await git.command(linked, ['commit', '-m', 'Commit from terminal'])
  expect(await git.command(linked, ['symbolic-ref', 'HEAD'])).toBe(head)
  expect(await git.checkoutChangesRevision(linked)).not.toBe(staged)
  expect(await git.checkoutChangesRevision(f.directory)).toBe(main)
})
it('keeps repository-root checkpoint paths from subfolders with diff.relative enabled', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const nested = join(f.directory, 'nested')
  await mkdir(nested)
  await writeFile(join(nested, 'inside.txt'), 'before\n')
  await git.command(f.directory, ['add', '.'])
  await git.commit(f.directory, 'Add nested file')
  await git.command(f.directory, ['config', 'diff.relative', 'true'])
  const before = await git.snapshot(nested, 'refs/dovo/checkpoints/relative/before')
  await writeFile(join(f.directory, 'hello.txt'), 'outside edit\n')
  await writeFile(join(nested, 'inside.txt'), 'inside edit\n')
  const after = await git.snapshot(nested, 'refs/dovo/checkpoints/relative/after')
  const changes = await git.checkpointChanges(nested, before, after)
  expect(changes.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: 'hello.txt', before: 'original\n', after: 'outside edit\n' }),
      expect.objectContaining({
        path: 'nested/inside.txt',
        before: 'before\n',
        after: 'inside edit\n',
      }),
    ]),
  )
  expect(changes.files).toHaveLength(2)
  await git.restoreSnapshot(nested, before, 'refs/dovo/checkpoints/relative/undo')
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('original\n')
  expect(await readFile(join(nested, 'inside.txt'), 'utf8')).toBe('before\n')
  expect(
    (await git.checkpointFilePreview(nested, before, after, 'nested/inside.txt')).after,
  ).toMatchObject({ kind: 'text', text: 'inside edit\n' })
})
it('keeps later directory contents when restoring a single file', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const file = join(f.directory, 'hello.txt')
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/directory/before')
  await rm(file)
  await mkdir(file)
  await writeFile(join(file, 'later.txt'), 'keep me')
  await expect(
    git.restoreSnapshot(f.directory, before, 'refs/dovo/file-restore/directory', ['hello.txt']),
  ).rejects.toThrow('directory')
  expect(await readFile(join(file, 'later.txt'), 'utf8')).toBe('keep me')
  await writeFile(join(f.directory, '.gitignore'), 'later.txt\n')
  await expect(
    git.restoreSnapshot(f.directory, before, 'refs/dovo/file-restore/ignored', ['hello.txt']),
  ).rejects.toThrow('directory')
  expect(await readFile(join(file, 'later.txt'), 'utf8')).toBe('keep me')
})
it('preserves ignored local settings even if the target tree has no entry', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const head = await git.headTree(f.directory)
  await git.command(f.directory, ['rm', '--cached', 'hello.txt'])
  await writeFile(join(f.directory, '.gitignore'), 'hello.txt\n')
  await writeFile(join(f.directory, 'hello.txt'), 'local settings')
  const withoutFile = await git.snapshot(f.directory, 'refs/dovo/test/without-file')
  for (const tree of [head, withoutFile]) {
    await expect(
      git.restoreSnapshot(f.directory, tree, 'refs/dovo/file-restore/ignored', ['hello.txt']),
    ).rejects.toThrow('missing from the backup')
    expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('local settings')
  }
  expect(
    await git.command(f.directory, [
      'ls-tree',
      '-r',
      '--name-only',
      'refs/dovo/file-restore/ignored',
    ]),
  ).not.toContain('hello.txt')
})
it('captures same-size edits when the source index considers the file racily clean', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const file = join(f.directory, 'hello.txt')
  const index = join(f.directory, '.git/index')
  // Model a filesystem whose timestamps cannot distinguish two rapid writes.
  const timestamp = new Date('2026-01-01T00:00:00Z')
  await git.command(f.directory, ['config', 'core.trustctime', 'false'])
  await writeFile(file, 'child edit\n')
  await utimes(file, timestamp, timestamp)
  await git.command(f.directory, ['add', 'hello.txt'])
  await utimes(index, timestamp, timestamp)
  const staged = await readFile(index)
  const indexTime = (await stat(index)).mtimeMs
  await writeFile(file, 'later edit\n')
  await utimes(file, timestamp, timestamp)

  const snapshot = await git.snapshot(f.directory, 'refs/dovo/checkpoints/racy/after')
  expect(await git.command(f.directory, ['show', `${snapshot}:hello.txt`])).toBe('later edit\n')
  expect(await readFile(index)).toEqual(staged)
  expect((await stat(index)).mtimeMs).toBe(indexTime)
})
it('undoes external and dangling symlink creation without following their targets', async () => {
  const f = await fixture()
  const outside = await fixture()
  cleanups.push(f.cleanup, outside.cleanup)
  const git = new GitService()
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/symlinks/before')
  await symlink(join(outside.directory, 'hello.txt'), join(f.directory, 'external'))
  await symlink(join(outside.directory, 'missing.txt'), join(f.directory, 'dangling'))
  const after = await git.snapshot(f.directory, 'refs/dovo/checkpoints/symlinks/after')
  await git.restoreSnapshot(f.directory, before, 'refs/dovo/checkpoints/symlinks/undo')
  for (const name of ['external', 'dangling'])
    await expect(lstat(join(f.directory, name))).rejects.toHaveProperty('code', 'ENOENT')
  expect(await readFile(join(outside.directory, 'hello.txt'), 'utf8')).toBe('original\n')
  await git.restoreSnapshot(f.directory, after, 'refs/dovo/checkpoints/symlinks/redo')
  expect((await lstat(join(f.directory, 'external'))).isSymbolicLink()).toBe(true)
  expect((await lstat(join(f.directory, 'dangling'))).isSymbolicLink()).toBe(true)
  await symlink(outside.directory, join(f.directory, 'parent'))
  await expect(
    safeFile(f.directory, 'parent/hello.txt', { followFinalSymlink: false }),
  ).rejects.toThrow('Symlink points outside')
  await expect(safeFile(f.directory, '.git/config', { followFinalSymlink: false })).rejects.toThrow(
    'Invalid file path',
  )
})
it('captures each turn against dirty starting contents and preserves HEAD, staging and ignored files', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService(),
    cwd = f.directory
  await writeFile(join(cwd, 'hello.txt'), 'staged\n')
  await git.command(cwd, ['add', 'hello.txt'])
  await writeFile(join(cwd, 'hello.txt'), 'user edits\n')
  await writeFile(join(cwd, '.gitignore'), 'secret\n')
  await writeFile(join(cwd, 'secret'), 'private')
  await writeFile(join(cwd, 'new.txt'), 'existing untracked\n')
  const index = await readFile(join(cwd, '.git/index'))
  const head = await git.command(cwd, ['rev-parse', 'HEAD'])
  const before = await git.snapshot(cwd, 'refs/dovo/checkpoints/one/before')
  await writeFile(join(cwd, 'hello.txt'), 'agent edits\n')
  await rename(join(cwd, 'new.txt'), join(cwd, 'renamed.txt'))
  await writeFile(join(cwd, 'empty.txt'), '')
  await writeFile(join(cwd, 'binary'), Buffer.from([0, 1, 2]))
  await symlink('/etc/passwd', join(cwd, 'external'))
  const after = await git.snapshot(cwd, 'refs/dovo/checkpoints/one/after')
  const diff = await git.checkpointChanges(cwd, before, after)
  expect(diff.files).toEqual(
    expect.arrayContaining([
      { path: 'hello.txt', before: 'user edits\n', after: 'agent edits\n', viewed: false },
      { path: 'new.txt', before: 'existing untracked\n', after: '', viewed: false },
      { path: 'renamed.txt', before: '', after: 'existing untracked\n', viewed: false },
      { path: 'empty.txt', before: '', after: '', viewed: false },
    ]),
  )
  expect(diff.omitted).toEqual([])
  expect(diff.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: 'binary',
        preview: expect.objectContaining({ kind: 'binary' }),
      }),
      expect.objectContaining({
        path: 'external',
        preview: expect.objectContaining({ kind: 'symlink' }),
      }),
    ]),
  )
  expect(await git.checkpointFilePreview(cwd, before, after, 'external')).toMatchObject({
    after: { kind: 'text', text: '/etc/passwd', truncated: false },
  })
  expect(await readFile(join(cwd, '.git/index'))).toEqual(index)
  expect(await git.command(cwd, ['rev-parse', 'HEAD'])).toBe(head)
  expect(await git.command(cwd, ['ls-tree', after, '--', 'secret'])).toBe('')
  await writeFile(join(cwd, 'hello.txt'), 'second turn\n')
  const next = await git.snapshot(cwd, 'refs/dovo/checkpoints/two/after')
  expect((await git.checkpointChanges(cwd, after, next)).files).toEqual([
    { path: 'hello.txt', before: 'agent edits\n', after: 'second turn\n', viewed: false },
  ])
  expect(await git.checkpointChanges(cwd, before, after)).toEqual(diff)
})
it('lists every changed file while keeping inline text and on-demand previews bounded', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  let blobReads = 0
  const git = new GitService(undefined, (_cwd, args, result) => {
      if (!result && args[1] === 'cat-file' && args[2] === '--batch') blobReads++
    }),
    cwd = f.directory
  const before = await git.snapshot(cwd, 'refs/dovo/checkpoints/bounded/before')
  await Promise.all(
    Array.from({ length: 205 }, (_, n) =>
      writeFile(join(cwd, `file-${String(n).padStart(3, '0')}.txt`), 'new text\n'),
    ),
  )
  await writeFile(join(cwd, 'large.txt'), 'x'.repeat(3 * 1024 * 1024))
  await writeFile(join(cwd, 'binary.dat'), Buffer.from([0, 1, 2]))
  await writeFile(
    join(cwd, 'image.png'),
    await sharp({ create: { width: 800, height: 600, channels: 4, background: '#123456' } })
      .png()
      .toBuffer(),
  )
  await git.command(cwd, ['worktree', 'add', '--detach', 'module', 'HEAD'])
  const after = await git.snapshot(cwd, 'refs/dovo/checkpoints/bounded/after')
  const result = await git.checkpointChanges(cwd, before, after)
  // All inline blobs share one process; duplicate hashes reuse bounded immutable content.
  expect(blobReads).toBe(1)
  expect(result.omitted).toEqual([])
  expect(result.files).toHaveLength(209)
  expect(result.files.filter((file) => !file.preview)).toHaveLength(200)
  expect(result.files.find((file) => file.path === 'large.txt')?.preview).toMatchObject({
    kind: 'large',
    after: { size: 3 * 1024 * 1024 },
  })
  expect(result.files.find((file) => file.path === 'module')?.preview?.kind).toBe('submodule')
  expect(JSON.stringify(result).length).toBeLessThan(100000)
  const large = await git.checkpointFilePreview(cwd, before, after, 'large.txt')
  expect(large.after).toMatchObject({ kind: 'text', truncated: true, size: 3 * 1024 * 1024 })
  expect(large.after?.text).toHaveLength(64 * 1024)
  const full = await git.checkpointFilePreview(cwd, before, after, 'large.txt', true)
  expect(full.after).toMatchObject({ kind: 'text', truncated: false })
  expect(full.after?.text).toHaveLength(3 * 1024 * 1024)
  const image = await git.checkpointFilePreview(cwd, before, after, 'image.png')
  expect(image.after?.kind).toBe('image')
  const thumbnail = Buffer.from(image.after?.image?.split(',')[1] ?? '', 'base64')
  expect(await sharp(thumbnail).metadata()).toMatchObject({ width: 512, height: 384 })
  expect(thumbnail.length).toBeLessThan(192 * 1024)
  expect(await git.checkpointFilePreview(cwd, before, after, 'binary.dat')).toMatchObject({
    after: { kind: 'binary', size: 3 },
  })
  expect(await git.checkpointFilePreview(cwd, before, after, 'module')).toMatchObject({
    after: { kind: 'submodule' },
  })
  await expect(git.checkpointFilePreview(cwd, before, after, 'missing')).rejects.toThrow(
    'not in the saved snapshots',
  )
})
it('supports unborn repositories and records deletions and mode-only changes', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService(),
    cwd = f.directory
  await git.command(cwd, ['checkout', '--orphan', 'unborn'])
  await git.command(cwd, ['rm', '--cached', '-r', '.'])
  const before = await git.snapshot(cwd, 'refs/dovo/checkpoints/unborn/before')
  await chmod(join(cwd, 'hello.txt'), 0o755)
  const mode = await git.snapshot(cwd, 'refs/dovo/checkpoints/unborn/mode')
  expect((await git.checkpointChanges(cwd, before, mode)).files[0]?.path).toBe('hello.txt')
  await rm(join(cwd, 'hello.txt'))
  const after = await git.snapshot(cwd, 'refs/dovo/checkpoints/unborn/after')
  expect((await git.checkpointChanges(cwd, before, after)).files).toEqual([
    { path: 'hello.txt', before: 'original\n', after: '', viewed: false },
  ])
})
it('defers previews once the combined byte budget is used without dropping files', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/budget/before')
  await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      writeFile(join(f.directory, `${index}.txt`), 'a'.repeat(180 * 1024)),
    ),
  )
  const after = await git.snapshot(f.directory, 'refs/dovo/checkpoints/budget/after')
  const result = await git.checkpointChanges(f.directory, before, after)
  expect(result.files).toHaveLength(8)
  expect(result.omitted).toEqual([])
  expect(result.files.filter((file) => file.preview?.kind === 'deferred')).toHaveLength(3)
  expect(
    result.files.reduce(
      (size, file) => size + Buffer.byteLength(file.before) + Buffer.byteLength(file.after),
      0,
    ),
  ).toBeLessThanOrEqual(1024 * 1024)
})
it('compares committed branch changes against the default branch without including working edits', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  await git.command(f.directory, ['branch', '-M', 'main'])
  await git.command(f.directory, ['checkout', '-b', 'feature'])
  await writeFile(join(f.directory, 'hello.txt'), 'committed change\n')
  await git.command(f.directory, ['add', 'hello.txt'])
  await git.command(f.directory, ['commit', '-m', 'Feature change'])
  await writeFile(join(f.directory, 'hello.txt'), 'uncommitted change\n')
  const result = await git.branchChangesFiles(f.directory)
  expect(result.base).toBe('refs/heads/main')
  expect(result.files).toEqual([
    { path: 'hello.txt', before: 'original\n', after: 'committed change\n', viewed: false },
  ])
  expect(result.omitted).toEqual([])
})
it('captures whole-branch review scope without changing HEAD or the user index', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  await git.command(f.directory, ['branch', '-M', 'main'])
  await git.command(f.directory, ['checkout', '-b', 'review-scope'])
  await writeFile(join(f.directory, 'hello.txt'), 'committed\n')
  await git.command(f.directory, ['add', 'hello.txt'])
  await git.command(f.directory, ['commit', '-m', 'Committed change'])
  await writeFile(join(f.directory, 'hello.txt'), 'local edit\n')
  await writeFile(join(f.directory, 'untracked.txt'), 'new\n')
  const head = await git.command(f.directory, ['rev-parse', 'HEAD'])
  const index = await git.command(f.directory, ['ls-files', '--stage'])
  const result = await git.reviewBranchChangesFiles(f.directory)
  expect(result.files).toEqual([
    { path: 'hello.txt', before: 'original\n', after: 'local edit\n', viewed: false },
    { path: 'untracked.txt', before: '', after: 'new\n', viewed: false },
  ])
  expect(await git.command(f.directory, ['rev-parse', 'HEAD'])).toBe(head)
  expect(await git.command(f.directory, ['ls-files', '--stage'])).toBe(index)
})

it('reads distinct UTF-8 blobs in path order using one batch process', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  let processes = 0
  const git = new GitService(undefined, (_cwd, args, result) => {
    if (!result && args[1] === 'cat-file') processes++
  })
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/batch/before')
  const names = Array.from(
    { length: 100 },
    (_, index) => `utf8-${String(index).padStart(3, '0')}.txt`,
  )
  await Promise.all(
    names.map((name, index) => writeFile(join(f.directory, name), `${index}: café 🙂\n`)),
  )
  await writeFile(join(f.directory, 'invalid-utf8.dat'), Buffer.from([0xc3, 0x28]))
  const after = await git.snapshot(f.directory, 'refs/dovo/checkpoints/batch/after')
  const result = await git.checkpointChanges(f.directory, before, after)
  expect(processes).toBe(1)
  expect(result.files.filter((file) => !file.preview)).toEqual(
    names.map((path, index) => ({
      path,
      before: '',
      after: `${index}: café 🙂\n`,
      viewed: false,
    })),
  )
  expect(result.files.find((file) => file.path === 'invalid-utf8.dat')?.preview?.kind).toBe(
    'binary',
  )
})

it('caches immutable branch comparison previews and skips redundant ls-tree lookups', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  let lsTreeCalls = 0
  let diffCalls = 0
  const git = new GitService(undefined, (_cwd, args, result) => {
    if (!result && args.includes('ls-tree')) lsTreeCalls++
    if (!result && args.includes('diff')) diffCalls++
  })
  await git.command(f.directory, ['branch', '-M', 'main'])
  await git.command(f.directory, ['checkout', '-b', 'preview-cache'])
  const baseLines = Array.from({ length: 1200 }, (_, i) => `export const row_${i} = ${i}\n`).join(
    '',
  )
  await writeFile(join(f.directory, 'big.ts'), baseLines)
  await git.command(f.directory, ['add', 'big.ts'])
  await git.command(f.directory, ['commit', '-m', 'Add big file'])
  await git.command(f.directory, ['branch', '-f', 'main', 'HEAD'])
  await writeFile(
    join(f.directory, 'big.ts'),
    baseLines.replace('export const row_600 = 600', 'export const row_600 = 999'),
  )
  const branch = await git.reviewBranchChangesFiles(f.directory, { ref: 'refs/heads/main' }, true)
  const comparison = git.rememberBranchComparison(f.directory, 'task-cache', branch)
  lsTreeCalls = 0
  diffCalls = 0
  const first = await git.branchComparisonPreview(
    f.directory,
    'task-cache',
    comparison,
    'big.ts',
    false,
    false,
    true,
  )
  expect(first.patch).toContain('+export const row_600 = 999')
  expect(lsTreeCalls).toBe(0)
  const afterFirstDiffCalls = diffCalls
  const second = await git.branchComparisonPreview(
    f.directory,
    'task-cache',
    comparison,
    'big.ts',
    false,
    false,
    true,
  )
  expect(second).toEqual(first)
  expect(lsTreeCalls).toBe(0)
  expect(diffCalls).toBe(afterFirstDiffCalls)
})

it('refuses missing trees and a locked index before publishing the restore backup', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const ref = 'refs/dovo/restore/preflight'
  const before = await git.snapshot(f.directory, ref + '-target')
  await writeFile(join(f.directory, 'hello.txt'), 'mine')
  await expect(git.restoreSnapshot(f.directory, 'f'.repeat(40), ref)).rejects.toThrow(
    /checkpoint.*unavailable/i,
  )
  await writeFile(join(f.directory, '.git', 'index.lock'), 'locked')
  await expect(git.restoreSnapshot(f.directory, before, ref)).rejects.toThrow(/index.*locked/i)
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('mine')
  await expect(git.command(f.directory, ['rev-parse', '--verify', ref])).rejects.toThrow(
    /revision|reference|fatal/i,
  )
})
it('can recover a newly staged previously ignored file after restore', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const local = join(f.directory, 'overrides.local')
  await writeFile(join(f.directory, '.gitignore'), 'overrides.local\n')
  await writeFile(local, 'personal\n')
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/ignored/before')
  await writeFile(join(f.directory, '.gitignore'), '')
  await git.command(f.directory, ['add', 'overrides.local'])
  const backup = await git.restoreSnapshot(
    f.directory,
    before,
    'refs/dovo/checkpoints/ignored/undo',
  )
  expect(await git.command(f.directory, ['show', backup + ':overrides.local'])).toBe('personal\n')
})
it.each(['lf', 'crlf'])('restores bytes using target %s attributes', async (eol) => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const attributes = join(f.directory, '.gitattributes'),
    file = join(f.directory, 'hello.txt')
  const original = eol === 'lf' ? 'before\n' : 'before\r\n'
  await writeFile(attributes, 'hello.txt text eol=' + eol + '\n')
  await writeFile(file, original)
  await git.command(f.directory, ['add', '.'])
  await git.commit(f.directory, 'Set line endings')
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/eol/before')
  await writeFile(attributes, 'hello.txt text eol=' + (eol === 'lf' ? 'crlf' : 'lf') + '\n')
  await writeFile(file, 'changed\n')
  await git.restoreSnapshot(f.directory, before, 'refs/dovo/checkpoints/eol/undo')
  expect(await readFile(file, 'utf8')).toBe(original)
  expect(await git.command(f.directory, ['status', '--porcelain'])).toBe('')
})

it('restores a line-ending-only change when Git normalized the same blob in both trees', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  const attributes = join(f.directory, '.gitattributes'),
    file = join(f.directory, 'hello.txt')
  await writeFile(attributes, 'hello.txt text eol=lf\n')
  await writeFile(file, 'hello\n')
  await git.command(f.directory, ['add', '.'])
  await git.commit(f.directory, 'Set LF')
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/eol/same')
  await writeFile(attributes, 'hello.txt text eol=crlf\n')
  await writeFile(file, 'hello\r\n')
  await git.restoreSnapshot(f.directory, before, 'refs/dovo/checkpoints/eol/backup')
  expect(await readFile(file, 'utf8')).toBe('hello\n')
  expect(await git.command(f.directory, ['status', '--porcelain'])).toBe('')
})

it('restores a removed CRLF rule without normalizing unrelated local line endings', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const git = new GitService()
  await git.command(f.directory, ['config', 'core.autocrlf', 'false'])
  const attributes = join(f.directory, '.gitattributes')
  const file = join(f.directory, 'hello.txt')
  const unrelated = join(f.directory, 'settings.txt')
  const rule = 'settings.txt text eol=lf\n'
  await writeFile(attributes, rule)
  await writeFile(file, 'hello\n')
  await writeFile(unrelated, 'personal\r\n')
  await git.command(f.directory, ['add', '.'])
  await git.commit(f.directory, 'Set LF for settings')
  const before = await git.snapshot(f.directory, 'refs/dovo/checkpoints/eol/initial')
  await writeFile(attributes, rule + 'hello.txt text eol=crlf\n')
  await writeFile(file, 'hello\r\n')
  await git.restoreSnapshot(f.directory, before, 'refs/dovo/checkpoints/eol/saved')
  expect.soft(await readFile(file, 'utf8')).toBe('hello\n')
  expect.soft(await readFile(unrelated, 'utf8')).toBe('personal\r\n')
  expect(await git.command(f.directory, ['status', '--porcelain'])).toBe('')
})

it('restores a mode 160000 commit after .gitmodules was removed and leaves unrelated edits alone', async () => {
  const f = await fixture(),
    sub = await fixture()
  cleanups.push(f.cleanup, sub.cleanup)
  const git = new GitService()
  const at = join(f.directory, 'module')
  await git.command(f.directory, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    sub.directory,
    'module',
  ])
  await git.command(f.directory, ['commit', '-m', 'Link submodule'])
  const original = await git.command(at, ['rev-parse', 'HEAD'])
  const before = await git.snapshot(f.directory, 'refs/dovo/links/before')
  await rm(join(f.directory, '.gitmodules'))
  await writeFile(join(at, 'hello.txt'), 'second')
  await git.command(at, [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.org',
    'commit',
    '-am',
    'Change module',
  ])
  await writeFile(join(f.directory, 'hello.txt'), 'unrelated')
  const after = await git.snapshot(f.directory, 'refs/dovo/links/after')
  expect(await git.command(f.directory, ['ls-tree', after, 'module'])).toContain(
    '160000 commit ' + (await git.command(at, ['rev-parse', 'HEAD'])).trim(),
  )
  await git.restoreSnapshot(f.directory, before, 'refs/dovo/links/backup', [
    'module',
    '.gitmodules',
  ])
  expect(await git.command(at, ['rev-parse', 'HEAD'])).toBe(original)
  expect(await readFile(join(f.directory, '.gitmodules'), 'utf8')).toContain('module')
  expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('unrelated')
})
