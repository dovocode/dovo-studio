import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { dirname, join } from 'node:path'
import { targetPlatform } from './target-platform.mjs'
import { expectedNodeArchiveSha256 } from './prepare-target-node.mjs'
import { isWindowsIllegalName, pruneWindowsIllegalPaths } from './prepared-runtime.mjs'
import { verifyDictationHelper, verifyTinyAsrHelper } from './verify-windows-release.mjs'
import {
  inspectPeAuthenticode,
  verifyAuthenticodePkcs7,
  verifyWindowsSignatureLinux,
} from './verify-windows-signature.mjs'

await test('targetPlatform allows native builds and Linux-to-Windows cross builds only', () => {
  assert.deepEqual(targetPlatform({}, { platform: 'linux', arch: 'x64' }), {
    platform: 'linux',
    arch: 'x64',
    cross: false,
    hostPlatform: 'linux',
    hostArch: 'x64',
  })
  assert.deepEqual(
    targetPlatform(
      { DOVO_TARGET_PLATFORM: 'win32', DOVO_TARGET_ARCH: 'x64' },
      { platform: 'linux', arch: 'x64' },
    ),
    {
      platform: 'win32',
      arch: 'x64',
      cross: true,
      hostPlatform: 'linux',
      hostArch: 'x64',
    },
  )
  assert.throws(
    () =>
      targetPlatform(
        { DOVO_TARGET_PLATFORM: 'darwin', DOVO_TARGET_ARCH: 'arm64' },
        { platform: 'linux', arch: 'x64' },
      ),
    /Unsupported cross-target packaging/,
  )
  assert.throws(
    () =>
      targetPlatform(
        { DOVO_TARGET_PLATFORM: 'win32', DOVO_TARGET_ARCH: 'x64' },
        { platform: 'darwin', arch: 'arm64' },
      ),
    /Unsupported cross-target packaging/,
  )
})

await test('expectedNodeArchiveSha256 extracts the pinned checksum for the requested archive', () => {
  const shasums = [
    `${'a'.repeat(64)}  node-v26.13.1-win-arm64.zip`,
    `${'b'.repeat(64)}  node-v26.13.1-win-x64.zip`,
  ].join('\n')
  assert.equal(expectedNodeArchiveSha256(shasums, 'node-v26.13.1-win-x64.zip'), 'b'.repeat(64))
  assert.throws(
    () => expectedNodeArchiveSha256(shasums, 'node-v26.13.1-win-ia32.zip'),
    /does not list/,
  )
})

await test('verifyDictationHelper accepts a model-load diagnostic and rejects missing-DLL crashes', () => {
  verifyDictationHelper('dovo-dictation.exe', () => ({
    status: 1,
    stderr: 'Could not load speech model: file not found\n',
  }))
  assert.throws(
    () =>
      verifyDictationHelper('dovo-dictation.exe', () => ({
        status: 3221225781,
        stderr: '',
      })),
    /Dictation helper smoke failed/,
  )
  verifyTinyAsrHelper('dovo-tinyasr.exe', () => ({
    status: 1,
    stderr: 'Could not load TinyASR models: no TinyASR model directories found\n',
  }))
  assert.throws(
    () =>
      verifyTinyAsrHelper('dovo-tinyasr.exe', () => ({
        status: 3221225781,
        stderr: '',
      })),
    /TinyASR helper smoke failed/,
  )
})

await test('Linux PE Authenticode verifier rejects unsigned Windows binaries and non-PE buffers', async () => {
  assert.throws(() => inspectPeAuthenticode(Buffer.from('not a pe')), /missing MZ header/)
  const runtimeRequire = createRequire(
    new URL('../../packages/runtime/package.json', import.meta.url),
  )
  const sqliteWinPe = join(
    dirname(runtimeRequire.resolve('better-sqlite3/package.json')),
    'prebuilds/win32-x64.node',
  )
  await assert.rejects(
    verifyWindowsSignatureLinux(sqliteWinPe, { expectedPublisher: 'Dovocode' }),
    /no embedded Authenticode signature/,
  )
  assert.throws(
    () => verifyAuthenticodePkcs7(Buffer.from([0x30, 0x00]), { expectedPublisher: 'Dovocode' }),
    /Unexpected end of DER|Expected ASN\.1|not a PKCS#7/,
  )
  assert.throws(
    () =>
      verifyAuthenticodePkcs7(Buffer.from([0x30, 0x06, 0x06, 0x02, 0x2a, 0x03, 0x05, 0x00]), {
        expectedPublisher: 'Dovocode',
      }),
    /not a PKCS#7 SignedData container/,
  )
})

await test('pruneWindowsIllegalPaths removes NTFS-illegal filenames while preserving valid files', async () => {
  assert.equal(isWindowsIllegalName('package-json:version.d.ts'), true)
  assert.equal(isWindowsIllegalName('con.txt'), true)
  assert.equal(isWindowsIllegalName('trailing.'), true)
  assert.equal(isWindowsIllegalName('valid-file.d.ts'), false)
  if (process.platform === 'win32') return
  const root = await mkdtemp(join(tmpdir(), 'dovo-ntfs-prune-'))
  try {
    const mocks = join(root, 'node_modules/redos-detector/dist/__mocks__')
    await mkdir(mocks, { recursive: true })
    await writeFile(join(mocks, 'package-json:version.d.ts'), 'export {}\n')
    await writeFile(join(mocks, 'valid.d.ts'), 'export {}\n')
    const removed = await pruneWindowsIllegalPaths(root)
    assert.deepEqual(removed, [
      'node_modules/redos-detector/dist/__mocks__/package-json:version.d.ts',
    ])
    assert.deepEqual(await pruneWindowsIllegalPaths(root), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
