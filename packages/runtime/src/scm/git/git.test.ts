import { expect, it, vi } from 'vite-plus/test'
import { readFile, writeFile, symlink, chmod, rm, mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixture } from '../../testing/fixture'
import { commandsSchema, decode } from '@dovo/protocol'
import { GitService } from './git'
it('normalizes GHE clone path case only on a configured GitHub host', async () => {
  const f = await fixture()
  const git = new GitService(undefined, undefined, undefined, undefined, undefined, (identity) =>
    identity.startsWith('github.internal/') ? 'github' : undefined,
  )
  try {
    await git.command(f.directory, [
      'remote',
      'add',
      'origin',
      'git@github.internal:Team/Project.git',
    ])
    expect(await git.repositoryIdentity(f.directory)).toBe('github.internal/team/project')
    await git.command(f.directory, [
      'remote',
      'set-url',
      'origin',
      'https://git.internal/Team/Project.git',
    ])
    expect(await git.repositoryIdentity(f.directory, true)).toBe('git.internal/Team/Project')
    git.confirmGithubHost('git.internal')
    expect(await git.repositoryIdentity(f.directory)).toBe('git.internal/team/project')
  } finally {
    await f.cleanup()
  }
})
it('serializes concurrent draft saves through canonical paths across service instances', async () => {
  const f = await fixture()
  try {
    await symlink('hello.txt', join(f.directory, 'alias.txt'))
    const results = await Promise.allSettled(
      Array.from({ length: 24 }, (_, index) =>
        new GitService().save(
          f.directory,
          index % 2 ? 'alias.txt' : 'hello.txt',
          'original\n',
          `draft ${index}\n`,
        ),
      ),
    )
    const winners = results.flatMap((result, index) =>
      result.status === 'fulfilled' ? [index] : [],
    )
    expect(winners).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toEqual(
      Array.from({ length: 23 }, () => ({
        status: 'rejected',
        reason: expect.objectContaining({ status: 409 }),
      })),
    )
    expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe(`draft ${winners[0]}\n`)
    await new GitService().save(f.directory, 'hello.txt', `draft ${winners[0]}\n`, 'next\n')
    expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('next\n')
  } finally {
    await f.cleanup()
  }
})
it('reads real diffs and applies edits without overwriting changed disk contents', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    await writeFile(join(f.directory, 'hello.txt'), 'changed\n')
    const files = await git.changes(f.directory)
    expect(files).toEqual([
      expect.objectContaining({ path: 'hello.txt', before: 'original\n', after: 'changed\n' }),
    ])
    await expect(git.save(f.directory, 'hello.txt', 'stale', 'lost')).rejects.toThrow(
      'File changed on disk',
    )
    await git.save(f.directory, 'hello.txt', 'changed\n', 'accepted\n')
    expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('accepted\n')
    await git.stage(f.directory, ['hello.txt'])
    expect(await git.commit(f.directory, 'Verified edit')).toMatch(/^[0-9a-f]{40}$/)
    expect(await git.changes(f.directory)).toEqual([])
  } finally {
    await f.cleanup()
  }
})
it('retains index and working tree membership for text, empty, binary and mode-only changes', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    for (const name of ['index-delete.txt', 'working-delete.txt', 'mode.txt', 'net-zero.txt'])
      await writeFile(join(f.directory, name), 'original\n')
    await writeFile(join(f.directory, 'binary.dat'), Buffer.from([0, 1, 2]))
    await git.stage(f.directory, [
      'index-delete.txt',
      'working-delete.txt',
      'mode.txt',
      'net-zero.txt',
      'binary.dat',
    ])
    await git.commit(f.directory, 'Status fixtures')
    await git.command(f.directory, ['config', 'core.filemode', 'true'])

    await writeFile(join(f.directory, 'hello.txt'), 'staged\n')
    await writeFile(join(f.directory, 'net-zero.txt'), 'staged\n')
    await writeFile(join(f.directory, 'added.txt'), 'added\n')
    await writeFile(join(f.directory, 'added-deleted.txt'), 'added\n')
    await writeFile(join(f.directory, 'binary.dat'), Buffer.from([0, 2, 3]))
    await rm(join(f.directory, 'index-delete.txt'))
    await git.stage(f.directory, [
      'hello.txt',
      'net-zero.txt',
      'added.txt',
      'added-deleted.txt',
      'binary.dat',
      'index-delete.txt',
    ])
    await writeFile(join(f.directory, 'hello.txt'), 'unstaged\n')
    await writeFile(join(f.directory, 'net-zero.txt'), 'original\n')
    await rm(join(f.directory, 'working-delete.txt'))
    await rm(join(f.directory, 'added-deleted.txt'))
    await chmod(join(f.directory, 'mode.txt'), 0o755)
    await writeFile(join(f.directory, 'untracked space\nname.txt'), '')

    const files = await git.changes(f.directory)
    const byPath = new Map(files.map((file) => [file.path, file]))
    expect(Object.fromEntries(files.map((file) => [file.path, file.gitStatus]))).toEqual({
      'hello.txt': { index: 'modified', workingTree: 'modified' },
      'net-zero.txt': { index: 'modified', workingTree: 'modified' },
      'added.txt': { index: 'added', workingTree: 'unchanged' },
      'added-deleted.txt': { index: 'added', workingTree: 'deleted' },
      'index-delete.txt': { index: 'deleted', workingTree: 'unchanged' },
      'working-delete.txt': { index: 'unchanged', workingTree: 'deleted' },
      'binary.dat': { index: 'modified', workingTree: 'unchanged' },
      'mode.txt': { index: 'unchanged', workingTree: 'modified' },
      'untracked space\nname.txt': { index: 'unchanged', workingTree: 'untracked' },
    })
    expect(byPath.get('hello.txt')).toMatchObject({ before: 'original\n', after: 'unstaged\n' })
    expect(byPath.get('net-zero.txt')).toMatchObject({ before: 'original\n', after: 'original\n' })
    expect(byPath.get('mode.txt')).toMatchObject({ before: 'original\n', after: 'original\n' })
    expect(byPath.get('binary.dat')?.preview?.kind).toBe('binary')
    // Staging remaining changes changes membership even when the working contents stay the same.
    await git.stage(f.directory, ['hello.txt'])
    expect(
      (await git.changes(f.directory)).find((file) => file.path === 'hello.txt')?.gitStatus,
    ).toEqual({ index: 'modified', workingTree: 'unchanged' })
  } finally {
    await f.cleanup()
  }
})
it('unstages literal scoped paths without changing partial working contents or other staged files', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    await writeFile(join(f.directory, 'hello.txt'), 'staged contents\n')
    await writeFile(join(f.directory, 'a[1].txt'), 'literal\n')
    await writeFile(join(f.directory, 'a1.txt'), 'other staged\n')
    await git.stage(f.directory, ['hello.txt', 'a[1].txt', 'a1.txt'])
    await writeFile(join(f.directory, 'hello.txt'), 'working contents\n')
    await git.unstage(f.directory, ['hello.txt', 'a[1].txt'])
    expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('working contents\n')
    expect(await readFile(join(f.directory, 'a[1].txt'), 'utf8')).toBe('literal\n')
    expect((await git.command(f.directory, ['diff', '--cached', '--name-only'])).trim()).toBe(
      'a1.txt',
    )
    expect(await git.command(f.directory, ['show', ':hello.txt'])).toBe('original\n')
    const index = await readFile(join(f.directory, '.git', 'index'))
    await git.unstage(f.directory, [])
    expect(await readFile(join(f.directory, '.git', 'index'))).toEqual(index)
    await expect(git.unstage(f.directory, ['../escape'])).rejects.toThrow('outside the repository')
    await expect(git.unstage(f.directory, ['.git/config'])).rejects.toThrow('Invalid file path')
    await symlink('/tmp', join(f.directory, 'outside'))
    await expect(git.unstage(f.directory, ['outside/escape'])).rejects.toThrow(
      'Symlink points outside',
    )
    expect(await readFile(join(f.directory, '.git', 'index'))).toEqual(index)
  } finally {
    await f.cleanup()
  }
})
it('unstages added and deleted paths in an unborn checkout without touching working files', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    await git.command(f.directory, ['checkout', '--orphan', 'unborn-unstage'])
    await writeFile(join(f.directory, 'hello.txt'), 'new working contents\n')
    await writeFile(join(f.directory, 'added.txt'), 'keep me\n')
    await writeFile(join(f.directory, 'missing.txt'), 'staged then removed\n')
    await git.stage(f.directory, ['hello.txt', 'added.txt', 'missing.txt'])
    await rm(join(f.directory, 'missing.txt'))
    await git.unstage(f.directory, ['added.txt', 'missing.txt'])
    expect(await readFile(join(f.directory, 'added.txt'), 'utf8')).toBe('keep me\n')
    await expect(readFile(join(f.directory, 'missing.txt'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect((await git.command(f.directory, ['ls-files'])).trim()).toBe('hello.txt')
    expect(await git.command(f.directory, ['show', ':hello.txt'])).toBe('new working contents\n')
    expect(await readFile(join(f.directory, 'hello.txt'), 'utf8')).toBe('new working contents\n')
  } finally {
    await f.cleanup()
  }
})
it('reports an add/add merge conflict without claiming a staged addition', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    const originalBranch = (await git.command(f.directory, ['branch', '--show-current'])).trim()
    await git.command(f.directory, ['checkout', '-b', 'status-conflict'])
    await writeFile(join(f.directory, 'conflict.txt'), 'other branch\n')
    await git.stage(f.directory, ['conflict.txt'])
    await git.commit(f.directory, 'Other addition')
    await git.command(f.directory, ['checkout', originalBranch])
    await writeFile(join(f.directory, 'conflict.txt'), 'original branch\n')
    await git.stage(f.directory, ['conflict.txt'])
    await git.commit(f.directory, 'Original addition')
    await expect(git.command(f.directory, ['merge', 'status-conflict'])).rejects.toMatchObject({
      code: 1,
    })
    expect(
      (await git.changes(f.directory)).find((file) => file.path === 'conflict.txt')?.gitStatus,
    ).toEqual({ index: 'unmerged', workingTree: 'unmerged' })
  } finally {
    await f.cleanup()
  }
})
it('rejects path traversal and symlinks escaping a repository', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    await expect(git.save(f.directory, '../escape', '', 'bad')).rejects.toThrow(
      'outside the repository',
    )
    await symlink('/tmp', join(f.directory, 'outside'))
    await expect(git.save(f.directory, 'outside/dovo-invalid', '', 'bad')).rejects.toThrow(
      'Symlink points outside',
    )
    await expect(git.save(f.directory, '.git/config', '', 'bad')).rejects.toThrow(
      'Invalid file path',
    )
  } finally {
    await f.cleanup()
  }
})
it('reads and stages files after their entire parent directory is deleted', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    const { mkdir, rm } = await import('node:fs/promises')
    await mkdir(join(f.directory, 'nested'))
    await writeFile(join(f.directory, 'nested/file.txt'), 'before\n')
    await git.stage(f.directory, ['nested/file.txt'])
    await git.commit(f.directory, 'Nested fixture')
    await rm(join(f.directory, 'nested'), { recursive: true })
    expect(await git.changes(f.directory)).toEqual([
      expect.objectContaining({ path: 'nested/file.txt', before: 'before\n', after: '' }),
    ])
    await git.stage(f.directory, ['nested/file.txt'])
    await git.commit(f.directory, 'Remove nested file')
    expect(await git.changes(f.directory)).toEqual([])
  } finally {
    await f.cleanup()
  }
})
it('matches equivalent non-origin remotes but keeps forks and ambiguous remotes separate', async () => {
  const f = await fixture()
  const git = new GitService()
  const { exec } = await import('../../process')
  const command = (args: string[]) => exec('git', args, { cwd: f.directory })
  try {
    await command(['remote', 'add', 'fetch', 'git@github.com:owner/repo.git'])
    await command(['remote', 'add', 'backup', 'https://github.com/Owner/Repo'])
    expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/repo')
    await command(['remote', 'set-url', 'backup', 'https://github.com/another/repo'])
    expect(await git.repositoryIdentity(f.directory, true)).toBeUndefined()
    await command(['remote', 'add', 'origin', 'https://github.com/fork/repo'])
    expect(await git.repositoryIdentity(f.directory, true)).toBe('github.com/fork/repo')
    await command(['config', 'url.https://github.com/.insteadOf', 'https://git-alias/'])
    await command(['remote', 'set-url', 'origin', 'https://git-alias/owner/repo'])
    expect(await git.repositoryIdentity(f.directory, true)).toBe('github.com/owner/repo')
  } finally {
    await f.cleanup()
  }
})
it('retains every live path and bounds previews without changing Git refs or the index', async () => {
  const f = await fixture(),
    git = new GitService()
  try {
    const index = await readFile(join(f.directory, '.git', 'index'))
    const refs = await git.command(f.directory, ['show-ref'])
    await Promise.all(
      Array.from({ length: 205 }, (_, i) =>
        writeFile(join(f.directory, `new-${String(i).padStart(3, '0')}.txt`), 'new text\n'),
      ),
    )
    await writeFile(join(f.directory, 'binary.bin'), Buffer.from([0, 1, 2]))
    await writeFile(join(f.directory, 'large.txt'), 'x'.repeat(3 * 1024 * 1024))
    await symlink('/tmp', join(f.directory, 'external-link'))
    const files = await git.changes(f.directory)
    expect(files).toHaveLength(208)
    expect(files.find((file) => file.path === 'binary.bin')?.preview?.kind).toBe('binary')
    expect(files.find((file) => file.path === 'large.txt')?.preview?.kind).toBe('large')
    expect(files.find((file) => file.path === 'external-link')?.preview?.kind).toBe('symlink')
    expect(files.find((file) => file.path === 'new-204.txt')?.preview?.kind).toBe('deferred')
    const large = await git.workingFilePreview(f.directory, 'large.txt')
    expect(large.after).toMatchObject({ kind: 'text', size: 3 * 1024 * 1024, truncated: true })
    const full = await git.workingFilePreview(f.directory, 'large.txt', undefined, true)
    expect(full.after).toMatchObject({ kind: 'text', truncated: false })
    expect(full.after?.text).toHaveLength(3 * 1024 * 1024)
    expect(large.after?.text?.length).toBe(64 * 1024)
    expect((await git.workingFilePreview(f.directory, 'new-204.txt')).after?.text).toBe(
      'new text\n',
    )
    expect((await git.workingFilePreview(f.directory, 'external-link')).after?.text).toBe('/tmp')
    await expect(git.workingFilePreview(f.directory, '../escape')).rejects.toMatchObject({
      status: 400,
    })
    expect(await readFile(join(f.directory, '.git', 'index'))).toEqual(index)
    expect(await git.command(f.directory, ['show-ref'])).toBe(refs)
  } finally {
    await f.cleanup()
  }
})

it('bounds identity retention, expires unused paths and coalesces pending reads', async () => {
  const git = new GitService()
  const command = vi
    .spyOn(git, 'command')
    .mockImplementation(async (_cwd, args) =>
      args.length === 1 ? 'origin\n' : 'https://github.com/owner/repository\n',
    )
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  try {
    await git.repositoryIdentity('first')
    for (let index = 0; index < 256; index++) await git.repositoryIdentity(`repository-${index}`)
    command.mockClear()
    await git.repositoryIdentity('repository-255')
    expect(command).not.toHaveBeenCalled()
    await git.repositoryIdentity('first')
    expect(command).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(302000)
    command.mockClear()
    await git.repositoryIdentity('repository-255')
    expect(command).toHaveBeenCalledTimes(2)
    let resolve!: (value: string) => void
    command.mockImplementationOnce(
      () =>
        new Promise<string>((done) => {
          resolve = done
        }),
    )
    const pending = git.repositoryIdentity('pending')
    clock.mockReturnValue(610000)
    expect(git.repositoryIdentity('pending')).toBe(pending)
    resolve('origin\n')
    expect(await pending).toBe('github.com/owner/repository')
  } finally {
    command.mockRestore()
    clock.mockRestore()
  }
})
it('reuses identity across minute polls while bounding external retarget staleness', async () => {
  const f = await fixture()
  const git = new GitService()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  const { exec } = await import('../../process')
  try {
    await git.command(f.directory, ['remote', 'add', 'origin', 'https://github.com/owner/first'])
    expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/first')
    const command = vi.spyOn(git, 'command')
    try {
      clock.mockReturnValue(61_001)
      expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/first')
      expect(command).not.toHaveBeenCalled()
      await exec('git', ['remote', 'set-url', 'origin', 'https://github.com/owner/external'], {
        cwd: f.directory,
      })
      clock.mockReturnValue(301_001)
      expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/external')
      expect(command).toHaveBeenCalledTimes(2)
      await git.command(f.directory, [
        'remote',
        'set-url',
        'origin',
        'https://github.com/owner/local',
      ])
      expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/local')
      await exec('git', ['remote', 'set-url', 'origin', 'https://github.com/owner/explicit'], {
        cwd: f.directory,
      })
      expect(await git.repositoryIdentity(f.directory, true)).toBe('github.com/owner/explicit')
    } finally {
      command.mockRestore()
    }
  } finally {
    clock.mockRestore()
    await f.cleanup()
  }
})

it('invalidates identities across shared config writes affecting linked worktrees', async () => {
  const f = await fixture()
  const git = new GitService()
  try {
    await git.command(f.directory, ['remote', 'add', 'origin', 'https://git-alias/owner/repo'])
    expect(await git.repositoryIdentity(f.directory)).toBe('git-alias/owner/repo')
    await git.sharedConfigCommand(f.directory, [
      'config',
      'url.https://github.com/.insteadOf',
      'https://git-alias/',
    ])
    expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/repo')
  } finally {
    await f.cleanup()
  }
})

it('refreshes conditional remote identities after a branch switch', async () => {
  const f = await fixture()
  const git = new GitService()
  try {
    await git.command(f.directory, ['remote', 'add', 'origin', 'https://git-alias/owner/base'])
    const include = join(f.directory, 'branch.gitconfig')
    await writeFile(
      include,
      '[url "https://github.com/owner/conditional"]\n  insteadOf = https://git-alias/owner/base\n',
    )
    await git.command(f.directory, ['config', 'includeIf.onbranch:conditional.path', include])
    expect(await git.repositoryIdentity(f.directory)).toBe('git-alias/owner/base')
    await git.checkoutCommand(f.directory, ['checkout', '-b', 'conditional'])
    expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/conditional')
  } finally {
    await f.cleanup()
  }
})

it.each(['app', 'external'] as const)(
  'does not let a pre-write identity read replace the refreshed identity after an %s write',
  async (writer) => {
    const f = await fixture()
    const git = new GitService()
    const run = git['run']
    let release!: () => void
    let captured!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const ready = new Promise<void>((resolve) => {
      captured = resolve
    })
    let hold = true
    try {
      await git.command(f.directory, ['remote', 'add', 'origin', 'https://github.com/owner/before'])
      git['run'] = async (...args) => {
        const result = await run.apply(git, args)
        if (args[2][0] === 'remote' && args[2][1] === 'get-url' && hold) {
          hold = false
          captured()
          await held
        }
        return result
      }
      const before = git.repositoryIdentity(f.directory)
      await ready
      const args = ['remote', 'set-url', 'origin', 'https://github.com/owner/after']
      if (writer === 'app') await git.command(f.directory, args)
      else {
        const { exec } = await import('../../process')
        await exec('git', args, { cwd: f.directory })
      }
      expect(await git.repositoryIdentity(f.directory, writer === 'external')).toBe(
        'github.com/owner/after',
      )
      release()
      expect(await before).toBe('github.com/owner/before')
      expect(await git.repositoryIdentity(f.directory)).toBe('github.com/owner/after')
    } finally {
      release()
      git['run'] = run
      await f.cleanup()
    }
  },
)
it('retains unavailable identities briefly while allowing explicit recovery immediately', async () => {
  const git = new GitService()
  const command = vi.spyOn(git, 'command').mockRejectedValue(new Error('Checkout unavailable'))
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  try {
    await expect(git.repositoryIdentity('/unavailable')).rejects.toThrow('Checkout unavailable')
    await expect(git.cachedRepositoryIdentity('/unavailable')).rejects.toThrow(
      'Checkout unavailable',
    )
    await expect(git.repositoryIdentity('/unavailable')).rejects.toThrow('Checkout unavailable')
    expect(command).toHaveBeenCalledOnce()
    command.mockImplementation(async (_cwd, args) =>
      args.length === 1 ? 'origin\n' : 'https://github.com/team/app',
    )
    expect(await git.repositoryIdentity('/unavailable', true)).toBe('github.com/team/app')
    command.mockRejectedValue(new Error('Offline again'))
    await expect(git.repositoryIdentity('/unavailable', true)).rejects.toThrow('Offline again')
    clock.mockReturnValue(16001)
    await expect(git.repositoryIdentity('/unavailable')).rejects.toThrow('Offline again')
    expect(command).toHaveBeenCalledTimes(5)
  } finally {
    command.mockRestore()
    clock.mockRestore()
  }
})

/** A Git wrapper that records each invocation and can fail commands matching a shell pattern. */
async function recordingGit(fail = '') {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-recording-git-'))
  const executable = join(directory, 'git'),
    log = join(directory, 'log')
  await writeFile(log, '')
  await writeFile(
    executable,
    `#!/bin/sh\necho "$*" >> '${log}'\n${fail ? `case "$*" in ${fail}) exit 1;; esac\n` : ''}exec git "$@"\n`,
  )
  await chmod(executable, 0o755)
  return {
    git: new GitService(() => decode(commandsSchema, { git: executable })),
    commands: async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean),
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}
const blobReads = (commands: string[]) => commands.filter((line) => line.startsWith('cat-file'))

it.skipIf(process.platform === 'win32')(
  'reads every embedded old side through one batch process and keeps order, classification and budget',
  async () => {
    const f = await fixture(),
      recorded = await recordingGit(),
      git = recorded.git
    try {
      const boundary = 'b'.repeat(64 * 1024)
      const committed: Record<string, string | Buffer> = {
        'a-utf8.txt': 'héllo → wörld\n',
        'b-binary.dat': Buffer.from([1, 0, 2]),
        'c-invalid-utf8.txt': Buffer.from([0x66, 0xff, 0xfe, 0x0a]),
        'd-picture.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]),
        'e-boundary.txt': boundary,
        'f-large.txt': 'l'.repeat(64 * 1024 + 1),
        'g-deleted.txt': 'deleted\n',
        'h-empty.txt': '',
        'i-link-target.txt': 'target\n',
      }
      // Each pair uses 120 KiB of the 1 MiB budget, so only some of these can be embedded.
      for (let i = 0; i < 10; i++) committed[`z-budget-${i}.txt`] = `${i}`.repeat(60 * 1024)
      for (const [name, contents] of Object.entries(committed))
        await writeFile(join(f.directory, name), contents)
      await git.stage(f.directory, Object.keys(committed))
      await git.commit(f.directory, 'Old sides')
      for (const name of Object.keys(committed))
        if (name !== 'g-deleted.txt' && name !== 'i-link-target.txt')
          await writeFile(join(f.directory, name), 'next\n')
      for (let i = 0; i < 10; i++)
        await writeFile(join(f.directory, `z-budget-${i}.txt`), 'n'.repeat(60 * 1024))
      await rm(join(f.directory, 'g-deleted.txt'))
      await rm(join(f.directory, 'i-link-target.txt'))
      await symlink('hello.txt', join(f.directory, 'i-link-target.txt'))
      await writeFile(join(f.directory, 'hello.txt'), 'changed\n')
      const before = (await recorded.commands()).length

      const files = await git.changes(f.directory)
      const commands = (await recorded.commands()).slice(before)
      expect(blobReads(commands)).toEqual(['cat-file --batch'])
      expect(files.map((file) => file.path)).toEqual(
        [...Object.keys(committed), 'hello.txt'].sort(),
      )
      const byPath = new Map(files.map((file) => [file.path, file]))
      expect(byPath.get('a-utf8.txt')).toMatchObject({ before: 'héllo → wörld\n', after: 'next\n' })
      expect(byPath.get('hello.txt')).toMatchObject({ before: 'original\n', after: 'changed\n' })
      expect(byPath.get('e-boundary.txt')).toMatchObject({ before: boundary, after: 'next\n' })
      expect(byPath.get('g-deleted.txt')).toMatchObject({ before: 'deleted\n', after: '' })
      expect(byPath.get('g-deleted.txt')?.preview).toBeUndefined()
      expect(byPath.get('h-empty.txt')).toMatchObject({ before: '', after: 'next\n' })
      expect(byPath.get('h-empty.txt')?.preview).toBeUndefined()
      for (const [name, kind] of [
        ['b-binary.dat', 'binary'],
        ['c-invalid-utf8.txt', 'binary'],
        ['d-picture.png', 'image'],
        ['f-large.txt', 'large'],
        ['i-link-target.txt', 'symlink'],
      ])
        expect(byPath.get(name)).toMatchObject({ before: '', after: '', preview: { kind } })
      const budget = files.filter((file) => file.path.startsWith('z-budget-'))
      const embedded = budget.filter((file) => !file.preview)
      expect(embedded.length).toBeGreaterThan(0)
      expect(embedded.length).toBeLessThan(10)
      expect(budget.slice(0, embedded.length)).toEqual(embedded)
      for (const [i, file] of embedded.entries())
        expect(file).toMatchObject({
          before: `${i}`.repeat(60 * 1024),
          after: 'n'.repeat(60 * 1024),
        })
      for (const file of budget.slice(embedded.length))
        expect(file.preview).toMatchObject({ kind: 'deferred', before: { size: 60 * 1024 } })
      const total = files
        .filter((file) => !file.preview)
        .reduce(
          (sum, file) => sum + Buffer.byteLength(file.before) + Buffer.byteLength(file.after),
          0,
        )
      expect(total).toBeLessThanOrEqual(1024 * 1024)
      // Opening one file keeps its bounded single-blob read.
      const large = await git.workingFilePreview(f.directory, 'f-large.txt')
      expect(large.before).toMatchObject({ kind: 'text', truncated: true })
      expect(large.before?.text).toHaveLength(64 * 1024)
    } finally {
      await recorded.cleanup()
      await f.cleanup()
    }
  },
)

it.skipIf(process.platform === 'win32')(
  'starts no blob process without old sides and reads blobs singly when the batch fails',
  async () => {
    const f = await fixture(),
      recorded = await recordingGit(),
      failing = await recordingGit("'cat-file --batch'")
    try {
      await writeFile(join(f.directory, 'added.txt'), 'added\n')
      expect(await recorded.git.changes(f.directory)).toMatchObject([
        { path: 'added.txt', before: '', after: 'added\n' },
      ])
      await rm(join(f.directory, '.git', 'refs', 'heads'), { recursive: true })
      await recorded.git.command(f.directory, ['rm', '-q', '--cached', 'hello.txt'])
      expect(
        (await recorded.git.changes(f.directory)).map((file) => [file.path, file.after]),
      ).toEqual([
        ['added.txt', 'added\n'],
        ['hello.txt', 'original\n'],
      ])
      expect(blobReads(await recorded.commands())).toEqual([])
    } finally {
      await recorded.cleanup()
      await f.cleanup()
    }
    const g = await fixture()
    try {
      await writeFile(join(g.directory, 'second.txt'), 'second\n')
      await failing.git.stage(g.directory, ['second.txt'])
      await failing.git.commit(g.directory, 'Second')
      await writeFile(join(g.directory, 'hello.txt'), 'changed\n')
      await writeFile(join(g.directory, 'second.txt'), 'changed too\n')
      expect(await failing.git.changes(g.directory)).toMatchObject([
        { path: 'hello.txt', before: 'original\n', after: 'changed\n' },
        { path: 'second.txt', before: 'second\n', after: 'changed too\n' },
      ])
      expect(blobReads(await failing.commands()).sort()).toEqual([
        expect.stringMatching(/^cat-file --batch$/),
        expect.stringMatching(/^cat-file blob [0-9a-f]{40}$/),
        expect.stringMatching(/^cat-file blob [0-9a-f]{40}$/),
      ])
    } finally {
      await failing.cleanup()
      await g.cleanup()
    }
  },
)

it('coalesces concurrent preview scans, caches unchanged files by workingRevision, and invalidates on disk edits', async () => {
  const f = await fixture()
  const git = new GitService()
  try {
    await mkdir(join(f.directory, 'src', 'a'), { recursive: true })
    await mkdir(join(f.directory, 'src', 'b'), { recursive: true })
    await Promise.all(
      Array.from({ length: 220 }, (_, i) =>
        writeFile(
          join(f.directory, 'src', i % 2 ? 'b' : 'a', `f-${String(i).padStart(3, '0')}.ts`),
          `export const v = ${i}\n`,
        ),
      ),
    )
    const commandSpy = vi.spyOn(git, 'command')
    const previewSpy = vi.spyOn(git, 'workingFilePreview')
    try {
      // Three concurrent preview scans coalesce onto one git status + one workingFilePreview pass.
      const [r1, r2, r3] = await Promise.all([
        git.changes(f.directory, true),
        git.changes(f.directory, true),
        git.changes(f.directory, true),
      ])
      expect(r1).toHaveLength(220)
      expect(r2).toHaveLength(220)
      expect(r3).toHaveLength(220)
      expect(commandSpy.mock.calls.filter(([, args]) => args[0] === 'status')).toHaveLength(1)
      expect(previewSpy.mock.calls.length).toBe(200)
      expect(r1.filter((file) => !file.preview)).toHaveLength(200)
      expect(r1.filter((file) => file.preview?.kind === 'deferred')).toHaveLength(20)

      // Repeat scan hits per-file workingRevision cache with zero preview reads.
      previewSpy.mockClear()
      const repeat = await git.changes(f.directory, true)
      expect(repeat).toEqual(r1)
      expect(previewSpy).not.toHaveBeenCalled()

      // Editing one file invalidates only that file's cache entry.
      await writeFile(join(f.directory, 'src', 'a', 'f-000.ts'), 'export const v = 999999\n')
      const updated = await git.changes(f.directory, true)
      expect(previewSpy).toHaveBeenCalledTimes(1)
      expect(updated.find((file) => file.path === 'src/a/f-000.ts')?.after).toBe(
        'export const v = 999999\n',
      )
    } finally {
      commandSpy.mockRestore()
      previewSpy.mockRestore()
    }
  } finally {
    await f.cleanup()
  }
})
