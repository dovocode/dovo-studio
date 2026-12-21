import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { RIPGREP_VERSION, ripgrepAsset, ripgrepFingerprint, prepareRipgrep } from './ripgrep.mjs'

await test('ripgrepAsset maps all 6 supported targets and rejects unknown ones', () => {
  for (const target of [
    { platform: 'darwin', arch: 'arm64' },
    { platform: 'darwin', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
    { platform: 'linux', arch: 'x64' },
    { platform: 'win32', arch: 'arm64' },
    { platform: 'win32', arch: 'x64' },
  ]) {
    const asset = ripgrepAsset(target)
    assert.match(asset.filename, new RegExp(`^ripgrep-${RIPGREP_VERSION}-`))
    assert.match(asset.sha256, /^[0-9a-f]{64}$/)
    assert.equal(asset.binaryName, target.platform === 'win32' ? 'rg.exe' : 'rg')
  }
  assert.throws(
    () => ripgrepAsset({ platform: 'freebsd', arch: 'x64' }),
    /Unsupported ripgrep target/,
  )
})

await test('prepareRipgrep rejects corrupted archive downloads before extracting', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-rg-pack-'))
  try {
    let extracted = false
    await assert.rejects(
      () =>
        prepareRipgrep(
          root,
          { platform: 'linux', arch: 'x64' },
          {
            fetchImpl: async () => new Response(Buffer.from('corrupted-archive')),
            run: () => {
              extracted = true
            },
          },
        ),
      /integrity check failed/,
    )
    assert.equal(extracted, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

await test('prepareRipgrep reuses a valid cached bundle without hitting the network', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-rg-cache-'))
  try {
    const target = { platform: 'linux', arch: 'x64' }
    const bundle = join(root, 'work/ripgrep/linux-x64/bundle')
    await mkdir(bundle, { recursive: true })
    const content = Buffer.from('#!/bin/sh\necho ripgrep 16.0.0\n')
    await writeFile(join(bundle, 'rg'), content, { mode: 0o755 })
    await writeFile(join(bundle, 'COPYING'), 'Dual-licensed\n')
    await writeFile(join(bundle, 'LICENSE-MIT'), 'MIT\n')
    await writeFile(join(bundle, 'UNLICENSE'), 'Unlicense\n')
    const fingerprint = await ripgrepFingerprint(target)
    await writeFile(
      join(bundle, 'build.json'),
      JSON.stringify({
        version: RIPGREP_VERSION,
        fingerprint,
        sha256: createHash('sha256').update(content).digest('hex'),
      }),
    )

    let fetched = false
    const result = await prepareRipgrep(root, target, {
      fetchImpl: async () => {
        fetched = true
        throw new Error('Should not download when cache matches')
      },
    })
    assert.equal(result, bundle)
    assert.equal(fetched, false)
    assert.equal((await readFile(join(result, 'LICENSE-MIT'), 'utf8')).trim(), 'MIT')
    assert.equal((await stat(join(result, 'rg'))).isFile(), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

await test('prepareRipgrep enforces SHA-256 verification on archives', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-rg-hash-'))
  try {
    const target = { platform: 'darwin', arch: 'arm64' }
    const asset = ripgrepAsset(target)
    const fixture = join(root, 'fixture')
    await mkdir(join(fixture, asset.topDir), { recursive: true })
    await writeFile(join(fixture, asset.topDir, 'rg'), 'mach-o-rg', { mode: 0o755 })
    await writeFile(join(fixture, asset.topDir, 'COPYING'), 'Dual\n')
    await writeFile(join(fixture, asset.topDir, 'LICENSE-MIT'), 'MIT\n')
    await writeFile(join(fixture, asset.topDir, 'UNLICENSE'), 'Unlicense\n')
    const archive = join(root, 'synthetic.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', fixture, asset.topDir])
    const bytes = await readFile(archive)
    await assert.rejects(
      () =>
        prepareRipgrep(root, target, {
          fetchImpl: async () => new Response(bytes),
        }),
      /integrity check failed/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
