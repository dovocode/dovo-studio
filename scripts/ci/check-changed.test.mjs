import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changedFiles } from './check-changed.mjs'

await test('selects branch, staged, unstaged and new files, but not deleted or upstream ones', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dovo-check-changed-'))
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  for (const name of Object.keys(env))
    if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE)$/.test(name)) delete env[name]
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=Dovo', '-c', 'user.email=dovo@example.invalid', ...args],
      {
        cwd,
        env,
      },
    )
  const write = (name, text) => writeFile(join(cwd, name), text)
  try {
    git('init', '-q', '-b', 'main')
    for (const name of [
      'same.ts',
      'committed.ts',
      'staged.ts',
      'edited.ts',
      'deleted.ts',
      'upstream.ts',
    ])
      await write(name, 'one')
    await write('.gitignore', 'ignored.ts')
    git('add', '.')
    git('commit', '-qm', 'start')
    git('switch', '-qc', 'feature')
    await write('committed.ts', 'two')
    git('rm', '-q', 'deleted.ts')
    git('commit', '-qam', 'feature')
    git('switch', '-q', 'main')
    await write('upstream.ts', 'two')
    git('commit', '-qam', 'upstream')
    git('switch', '-q', 'feature')
    await write('staged.ts', 'two')
    git('add', 'staged.ts')
    await write('edited.ts', 'two')
    await write('new file.ts', 'one')
    await write('ignored.ts', 'one')
    assert.deepEqual(changedFiles(cwd, 'main'), [
      'committed.ts',
      'edited.ts',
      'new file.ts',
      'staged.ts',
    ])
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
