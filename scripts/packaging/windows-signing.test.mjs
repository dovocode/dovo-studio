import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { windowsSigningOptions, windowsArtifactSigningOptions } from './windows-signing.mjs'
import { jsignArgs, signFileWithJsign, signFilesWithJsign } from './windows-jsign.mjs'
import {
  finalizeWindowsSigningCache,
  isCacheableWindowsBinary,
  signingCacheScope,
} from './windows-signing-cache.mjs'
import { computePeAuthenticodeDigest } from './verify-windows-signature.mjs'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder'))
const { WindowsSignToolManager } = builderRequire(
  'app-builder-lib/out/codeSign/windowsSignToolManager.js',
)
const samplePePath = join(
  dirname(
    require.resolve('better-sqlite3/package.json', {
      paths: [join(process.cwd(), 'packages/runtime')],
    }),
  ),
  'prebuilds/win32-x64.node',
)

const environment = {
  AZURE_SIGNING_ENDPOINT: 'https://weu.codesigning.azure.net/',
  AZURE_SIGNING_ACCOUNT: 'studio',
  AZURE_SIGNING_PROFILE: 'public',
  AZURE_SIGNING_PUBLISHER: 'Verified Publisher',
}

await test('signing requires every resource identifier and the publisher used for update verification', () => {
  for (const name of Object.keys(environment)) {
    assert.throws(() => windowsSigningOptions({ ...environment, [name]: '' }), new RegExp(name))
  }
  assert.deepEqual(windowsSigningOptions(environment), {
    endpoint: environment.AZURE_SIGNING_ENDPOINT,
    codeSigningAccountName: 'studio',
    certificateProfileName: 'public',
    publisherName: 'Verified Publisher',
  })
})

await test('signing rejects insecure and non-Azure service endpoints', () => {
  for (const endpoint of [
    'http://weu.codesigning.azure.net/',
    'https://codesigning.azure.net.example.com/',
  ]) {
    assert.throws(() => windowsSigningOptions({ ...environment, AZURE_SIGNING_ENDPOINT: endpoint }))
  }
})

function signingManager(options) {
  return new WindowsSignToolManager({
    platformSpecificBuildOptions: { signtoolOptions: options },
    appInfo: {
      type: 'module',
      productName: 'Dovo Studio',
      computePackageUrl: async () => 'https://dovo.studio',
    },
    info: { getWorkspaceRoot: async () => process.cwd() },
    getCscLink: () => null,
  })
}

await test('electron-builder signs helpers, uninstallers and installers once on Windows with Artifact Signing and SHA256', async () => {
  const calls = []
  const options = windowsArtifactSigningOptions(
    windowsSigningOptions(environment),
    (...args) => {
      calls.push(args)
    },
    { platform: 'win32' },
  )
  const manager = signingManager(options)
  assert.deepEqual(await manager.computedPublisherName.value, ['Verified Publisher'])
  for (const path of [
    'C:\\Dovo Studio\\resources\\elevate.exe',
    "C:\\O'Brien\\$(not-code); uninstaller.exe",
    'C:\\release\\Dovo-Studio-Nightly-windows-arm64.exe',
  ]) {
    const before = calls.length
    assert.equal(await manager.signFile({ path, options: { signtoolOptions: options } }), true)
    assert.equal(calls.length, before + 1, 'Do not dual-sign or repeat a signing request')
    const [command, args, execution] = calls.at(-1)
    assert.equal(command, 'pwsh.exe')
    assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
    assert.match(args[4], /Import-Module ArtifactSigning -MinimumVersion 0\.1\.8/)
    assert.match(args[4], /Invoke-ArtifactSigning @parameters/)
    assert.doesNotMatch(args[4], /Invoke-TrustedSigning|Install-Module/)
    assert.ok(!args.includes(path) && !args[4].includes(path), 'Paths remain data')
    assert.deepEqual(JSON.parse(execution.env.DOVO_ARTIFACT_SIGNING_REQUEST), {
      Endpoint: environment.AZURE_SIGNING_ENDPOINT,
      CodeSigningAccountName: environment.AZURE_SIGNING_ACCOUNT,
      CertificateProfileName: environment.AZURE_SIGNING_PROFILE,
      Files: path,
      FileDigest: 'SHA256',
      TimestampRfc3161: 'http://timestamp.acs.microsoft.com',
      TimestampDigest: 'SHA256',
    })
    assert.equal(execution.timeout, 360000)
    assert.equal(execution.stdio, 'inherit')
  }
})

await test('electron-builder signs with jsign and OIDC access token on Linux using atomic copy and transient retries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-jsign-test-'))
  try {
    const target = join(directory, 'Dovo-Studio-0.0.1-windows-x64.exe')
    await writeFile(target, 'unsigned-binary')
    const signing = windowsSigningOptions(environment)
    const calls = []
    let attempts = 0
    const options = windowsArtifactSigningOptions(signing, undefined, {
      platform: 'linux',
      jsign: {
        command: '/tmp/fake-jsign',
        env: { AZURE_SIGNING_ACCESS_TOKEN: 'oidc-token-value' },
        cacheDir: false,
        baseDelayMs: 1,
        spawnProcess: async (command, args, env) => {
          attempts++
          calls.push({ command, args, env })
          const copyPath = args.at(-1)
          assert.notEqual(copyPath, target, 'jsign must sign an isolated copy, not mutate in place')
          assert.ok(
            !args.includes('oidc-token-value'),
            'OIDC token must be referenced via env:, never passed directly on argv',
          )
          if (attempts === 1) {
            await writeFile(copyPath, 'corrupted-partial-write')
            return { exitCode: 1, stderr: 'InternalError - transient failure' }
          }
          assert.equal(await readFile(copyPath, 'utf8'), 'unsigned-binary')
          await writeFile(copyPath, 'signed-binary')
          return { exitCode: 0, stderr: '' }
        },
      },
    })

    const manager = signingManager(options)
    assert.deepEqual(await manager.computedPublisherName.value, ['Verified Publisher'])
    assert.equal(
      await manager.signFile({ path: target, options: { signtoolOptions: options } }),
      true,
    )
    assert.equal(attempts, 2)
    assert.equal(await readFile(target, 'utf8'), 'signed-binary')
    assert.equal(calls[0].command, '/tmp/fake-jsign')
    assert.deepEqual(calls[0].args.slice(0, -1), [
      '--storetype',
      'TRUSTEDSIGNING',
      '--keystore',
      'weu.codesigning.azure.net',
      '--alias',
      'studio/public',
      '--alg',
      'SHA-256',
      '--tsaurl',
      'http://timestamp.acs.microsoft.com',
      '--tsmode',
      'RFC3161',
      '--replace',
      '--storepass',
      'env:AZURE_SIGNING_ACCESS_TOKEN',
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await test('signed PE cache reuses verified binaries across builds, skips per-release exes, and prunes stale entries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-jsign-cache-'))
  try {
    const signing = windowsSigningOptions(environment)
    const cacheDir = join(directory, 'cache')
    const sampleDigest = computePeAuthenticodeDigest(await readFile(samplePePath))

    // Verify cacheability rules skip per-release unique artifacts and keep reusable binaries.
    assert.equal(isCacheableWindowsBinary('/work/Dovo Studio.exe'), false)
    assert.equal(isCacheableWindowsBinary('/work/Dovo Studio (Nightly).exe'), false)
    assert.equal(isCacheableWindowsBinary('/release/Dovo-Studio-0.0.8-windows-x64.exe'), false)
    assert.equal(isCacheableWindowsBinary('/release/Dovo-Studio__uninstaller.exe'), false)
    assert.equal(isCacheableWindowsBinary('/work/Uninstall Dovo Studio.exe'), false)
    assert.equal(isCacheableWindowsBinary('/work/ffmpeg.dll'), true)
    assert.equal(isCacheableWindowsBinary('/work/resources/runtime/bin/node.exe'), true)
    assert.equal(isCacheableWindowsBinary('/work/resources/dictation/dovo-dictation.exe'), true)
    assert.equal(isCacheableWindowsBinary('/work/resources/dictation/dovo-tinyasr.exe'), true)
    assert.equal(isCacheableWindowsBinary('/work/resources/elevate.exe'), true)

    // Changing any signing config attribute changes the cache namespace.
    assert.notEqual(
      signingCacheScope(signing),
      signingCacheScope({ ...signing, publisherName: 'Different Publisher' }),
    )

    // Mock jsign appends a sentinel marker and mock verifier validates that marker + PE digest.
    const marker = Buffer.from('DOVO_MOCK_SIGNED_OK')
    let jsignCalls = 0
    const spawnProcess = async (_command, args) => {
      jsignCalls++
      const file = args.at(-1)
      const bytes = await readFile(file)
      await writeFile(file, Buffer.concat([bytes, marker]))
      return { exitCode: 0, stderr: '' }
    }
    const verifySignature = async (filePath, { expectedPublisher }) => {
      const bytes = await readFile(filePath)
      if (!bytes.subarray(-marker.length).equals(marker))
        throw new Error('Mock signature missing or tampered')
      const original = bytes.subarray(0, bytes.length - marker.length)
      return {
        digest: computePeAuthenticodeDigest(original),
        publisher: expectedPublisher,
      }
    }

    // Run 1: cold cache signs reusable native addon and per-release app exe.
    const run1Addon = join(directory, 'run1-win32-x64.node')
    const run1App = join(directory, 'Dovo Studio.exe')
    await copyFile(samplePePath, run1Addon)
    await copyFile(samplePePath, run1App)
    const first = await signFilesWithJsign([run1Addon, run1App], signing, {
      command: '/tmp/fake-jsign',
      env: { AZURE_SIGNING_ACCESS_TOKEN: 'token' },
      cacheDir,
      spawnProcess,
      verifySignature,
    })
    assert.deepEqual(first, { reused: 0, signed: 2 })
    assert.equal(jsignCalls, 2)
    const summary1 = await finalizeWindowsSigningCache(cacheDir, signing, 'x64')
    assert.equal(summary1.hits, 0)
    assert.equal(summary1.signed, 1, 'Only reusable binary is cached, not Dovo Studio.exe')
    assert.equal(summary1.changed, true)
    assert.equal((await readdir(join(cacheDir, 'entries'))).length, 1)

    // Run 2: warm cache reuses the signed addon with 0 jsign calls for it; only Dovo Studio.exe signs.
    const run2Addon = join(directory, 'run2-win32-x64.node')
    await copyFile(samplePePath, run2Addon)
    await copyFile(samplePePath, run1App)
    const second = await signFilesWithJsign([run2Addon, run1App], signing, {
      command: '/tmp/fake-jsign',
      env: { AZURE_SIGNING_ACCESS_TOKEN: 'token' },
      cacheDir,
      spawnProcess,
      verifySignature,
    })
    assert.deepEqual(second, { reused: 1, signed: 1 })
    assert.equal(jsignCalls, 3)
    const verifiedRun2 = await verifySignature(run2Addon, {
      expectedPublisher: signing.publisherName,
    })
    assert.equal(verifiedRun2.digest, sampleDigest)
    const summary2 = await finalizeWindowsSigningCache(cacheDir, signing, 'x64')
    assert.equal(summary2.hits, 1)
    assert.equal(summary2.signed, 0)
    assert.equal(summary2.pruned, 0)
    assert.equal(summary2.changed, false, 'Skip cache save when nothing new was signed or pruned')

    // Run 3: tampered cache entry is rejected and freshly re-signed.
    const [cachedEntry] = await readdir(join(cacheDir, 'entries'))
    await writeFile(join(cacheDir, 'entries', cachedEntry), Buffer.from('tampered'))
    const run3Addon = join(directory, 'run3-win32-x64.node')
    await copyFile(samplePePath, run3Addon)
    const third = await signFileWithJsign(run3Addon, signing, {
      command: '/tmp/fake-jsign',
      env: { AZURE_SIGNING_ACCESS_TOKEN: 'token' },
      cacheDir,
      spawnProcess,
      verifySignature,
    })
    assert.deepEqual(third, { cached: false })
    assert.equal(jsignCalls, 4)

    // Run 4: stale entry in cache/entries is pruned on finalize.
    await writeFile(join(cacheDir, 'entries', 'stale-old-version.bin'), Buffer.from('stale'))
    const summary4 = await finalizeWindowsSigningCache(cacheDir, signing, 'x64')
    assert.equal(summary4.pruned, 1)
    assert.equal(summary4.changed, true)
    assert.equal((await readdir(join(cacheDir, 'entries'))).length, 1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await test('jsign rejects missing credentials and fails immediately on non-transient errors without mutating the target', async () => {
  const signing = windowsSigningOptions(environment)
  assert.throws(() => jsignArgs(signing, '/tmp/app.exe', {}), /Missing Azure signing credentials/)

  const directory = await mkdtemp(join(tmpdir(), 'dovo-jsign-fail-'))
  try {
    const target = join(directory, 'app.exe')
    await writeFile(target, 'original-bytes')
    let attempts = 0
    await assert.rejects(
      signFileWithJsign(target, signing, {
        command: '/tmp/fake-jsign',
        env: { AZURE_SIGNING_ACCESS_TOKEN: 'token' },
        cacheDir: false,
        baseDelayMs: 1,
        spawnProcess: async (_command, args) => {
          attempts++
          await writeFile(args.at(-1), 'broken')
          return { exitCode: 1, stderr: 'HTTP Error 403 - Forbidden' }
        },
      }),
      /jsign exited with code 1/,
    )
    assert.equal(attempts, 1, 'Non-transient errors must not be retried')
    assert.equal(await readFile(target, 'utf8'), 'original-bytes')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await test('a provider signing failure rejects packaging instead of producing an unsigned release', async () => {
  let calls = 0
  const failure = new Error('Artifact Signing rejected the request')
  const options = windowsArtifactSigningOptions(
    windowsSigningOptions(environment),
    () => {
      calls++
      throw failure
    },
    { platform: 'win32' },
  )
  await assert.rejects(
    signingManager(options).signFile({
      path: 'C:\\release\\installer.exe',
      options: { signtoolOptions: options },
    }),
    (error) => error === failure,
  )
  assert.equal(calls, 1)
})
