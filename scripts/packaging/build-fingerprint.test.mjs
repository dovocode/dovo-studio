import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDigest } from './build-fingerprint.mjs'

await test('running the browser fixture check leaves the Desktop build stamp valid', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-script-cache-'))
  try {
    await mkdir(join(root, 'scripts'))
    await writeFile(join(root, 'scripts/check-browser-fixtures.mjs'), 'check()')
    const initial = await buildDigest(root, ['scripts'])
    await mkdir(join(root, 'scripts/node_modules/.cache'), { recursive: true })
    await writeFile(join(root, 'scripts/node_modules/.cache/browser-fixtures.json'), '{}')
    assert.equal(await buildDigest(root, ['scripts']), initial)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

await test('a build digest follows shipped files and ignores the TypeScript build cache', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-build-digest-'))
  try {
    await mkdir(join(root, 'dist'))
    await writeFile(join(root, 'dist/index.js'), 'one')
    const initial = await buildDigest(root, ['dist'])
    await writeFile(join(root, 'dist/build.tsbuildinfo'), '{}')
    assert.equal(await buildDigest(root, ['dist']), initial)
    await writeFile(join(root, 'dist/index.js'), 'two')
    assert.notEqual(await buildDigest(root, ['dist']), initial)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
