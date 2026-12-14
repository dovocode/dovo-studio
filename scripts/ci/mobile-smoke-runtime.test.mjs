import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { mobileSmokeRuntime } from './mobile-smoke-runtime.mjs'

await test('mobile smoke builds the app and fixture server without runtime release downloads', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-mobile-build-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { scripts } = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  )
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, scripts }))
  await writeFile(join(root, 'pnpm-workspace.yaml'), "packages: ['packages/*']\n")
  for (const name of ['mobile', 'runtime', 'server-dependency']) {
    const directory = join(root, 'packages', name)
    await mkdir(directory, { recursive: true })
    const build = name === 'runtime' ? 'node -e "process.exit(1)"' : 'node --version > built'
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({
        name: `@dovo/${name}`,
        version: '1.0.0',
        type: 'module',
        scripts: { build },
        dependencies: name === 'runtime' ? { '@dovo/server-dependency': 'workspace:*' } : {},
      }),
    )
  }
  const runtime = join(root, 'packages/runtime')
  await writeFile(join(runtime, 'tsconfig.build.json'), '{"compilerOptions":{"outDir":"dist"}}')
  await writeFile(join(runtime, 'index.ts'), 'export function startRuntime() {}')
  const bin = join(import.meta.dirname, '../../node_modules/.bin')
  execFileSync('pnpm', ['run', 'build:mobile-smoke'], {
    cwd: root,
    env: { ...process.env, PATH: [bin, process.env.PATH].join(delimiter) },
    stdio: 'pipe',
  })
  await access(join(root, 'packages/mobile/built'))
  await access(join(root, 'packages/server-dependency/built'))
  assert.equal(typeof (await mobileSmokeRuntime(root)).startRuntime, 'function')
})

await test('installed mobile smoke loads a separate previous checkout and rejects invalid baselines', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-mobile-runtime-smoke-'))
  try {
    const current = join(directory, 'current')
    const previous = join(directory, 'previous')
    await mkdir(current)
    const git = (cwd, ...args) =>
      execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    git(current, 'init', '--quiet')
    git(current, 'config', 'user.name', 'Mobile smoke fixture')
    git(current, 'config', 'user.email', 'mobile@example.test')
    await writeFile(join(current, 'package.json'), '{"type":"module"}')
    git(current, 'add', 'package.json')
    git(current, 'commit', '--quiet', '-m', 'First runtime')
    git(current, 'worktree', 'add', '--detach', previous, 'HEAD')
    await assert.rejects(mobileSmokeRuntime(current, previous), /different commit/)
    git(current, 'commit', '--quiet', '--allow-empty', '-m', 'New client')

    await assert.rejects(mobileSmokeRuntime(current, previous), /Build the previous/)
    for (const [checkout, value] of [
      [current, 'current'],
      [previous, 'previous'],
    ]) {
      const dist = join(checkout, 'packages/runtime/dist')
      await mkdir(dist, { recursive: true })
      await writeFile(
        join(dist, 'index.js'),
        `export function startRuntime() { return '${value}' }`,
      )
    }
    assert.equal((await mobileSmokeRuntime(current)).startRuntime(), 'current')
    assert.equal((await mobileSmokeRuntime(current, previous)).startRuntime(), 'previous')
    await writeFile(join(previous, 'package.json'), '{"type":"module","name":"dirty"}')
    await assert.rejects(mobileSmokeRuntime(current, previous), /clean checkout/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
