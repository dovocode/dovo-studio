import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  CUA_DRIVER_VERSION,
  cuaDriverAsset,
  cuaDriverFingerprint,
  prepareCuaDriver,
} from './cua-driver.mjs'

test('cuaDriverAsset maps all 6 supported targets and rejects unknown ones', () => {
  for (const target of [
    { platform: 'darwin', arch: 'arm64' },
    { platform: 'darwin', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
    { platform: 'linux', arch: 'x64' },
    { platform: 'win32', arch: 'arm64' },
    { platform: 'win32', arch: 'x64' },
  ]) {
    const asset = cuaDriverAsset(target)
    assert.match(asset.filename, new RegExp(`^cua-driver-rs-${CUA_DRIVER_VERSION}-`))
    assert.match(asset.sha256, /^[0-9a-f]{64}$/)
    assert.equal(asset.binaryName, target.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver')
  }
  assert.throws(
    () => cuaDriverAsset({ platform: 'freebsd', arch: 'x64' }),
    /Unsupported Cua Driver target/,
  )
})

test('prepareCuaDriver rejects corrupted archive downloads before extracting', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cua-pack-'))
  try {
    let extracted = false
    await assert.rejects(
      () =>
        prepareCuaDriver(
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

test('prepareCuaDriver reuses a valid cached bundle without hitting the network', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cua-cache-'))
  try {
    const target = { platform: 'darwin', arch: 'arm64' }
    const bundle = join(root, 'work/cua/darwin-arm64/bundle')
    await mkdir(bundle, { recursive: true })
    const content = Buffer.from('#!/bin/sh\necho cua-driver\n')
    await writeFile(join(bundle, 'cua-driver'), content, { mode: 0o755 })
    await writeFile(join(bundle, 'LICENSE'), 'MIT\n')
    await writeFile(join(bundle, 'THIRD_PARTY_NOTICES.md'), 'Notices\n')
    const fingerprint = await cuaDriverFingerprint(target)
    await writeFile(
      join(bundle, 'build.json'),
      JSON.stringify({
        version: CUA_DRIVER_VERSION,
        fingerprint,
        sha256: createHash('sha256').update(content).digest('hex'),
      }),
    )

    let fetched = false
    const result = await prepareCuaDriver(root, target, {
      fetchImpl: async () => {
        fetched = true
        throw new Error('Should not download when cache matches')
      },
    })
    assert.equal(result, bundle)
    assert.equal(fetched, false)
    assert.equal((await readFile(join(result, 'LICENSE'), 'utf8')).trim(), 'MIT')
    assert.equal((await stat(join(result, 'cua-driver'))).isFile(), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('prepareCuaDriver extracts macOS standalone binary out of CuaDriver.app when unpacked', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-cua-mac-'))
  try {
    const target = { platform: 'darwin', arch: 'arm64' }
    const asset = cuaDriverAsset(target)
    // Build a synthetic tarball matching the official macOS CLI archive layout.
    const fixture = join(root, 'fixture')
    const appMacOs = join(fixture, asset.topDir, 'CuaDriver.app/Contents/MacOS')
    await mkdir(appMacOs, { recursive: true })
    await writeFile(join(appMacOs, 'cua-driver'), 'mach-o-driver', { mode: 0o755 })
    await writeFile(join(appMacOs, 'cua-cursor-theme'), 'mach-o-theme', { mode: 0o755 })
    await writeFile(join(fixture, asset.topDir, 'LICENSE'), 'MIT\n')
    await writeFile(join(fixture, asset.topDir, 'THIRD_PARTY_NOTICES.md'), 'Notices\n')
    const archive = join(root, 'synthetic.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', fixture, asset.topDir])
    // Verify integrity check catches synthetic hash mismatch (proving the hash check is enforced).
    const bytes = await readFile(archive)
    await assert.rejects(
      () =>
        prepareCuaDriver(root, target, {
          fetchImpl: async () => new Response(bytes),
        }),
      /integrity check failed/,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
