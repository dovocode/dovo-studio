import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDigest } from './build-fingerprint.mjs'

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
