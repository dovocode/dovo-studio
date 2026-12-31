import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import {
  tinyAsrModelRevision,
  tinyAsrRevision,
  tinyAsrSourceFiles,
  tinyAsrStarterAssets,
} from './dictation-engine.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const moduleRoot = join(root, 'apps/mobile/modules/dovo-tinyasr')
const wrapperSource = join(moduleRoot, 'native/lib.rs')

function augmentedEnv() {
  const home = homedir()
  const extraPaths = [join(home, '.cargo/bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter(
    (entry) => existsSync(entry),
  )
  const current = process.env.PATH ?? ''
  const path = [...extraPaths, ...current.split(':').filter(Boolean)].join(':')
  return { ...process.env, PATH: path }
}

function findCommand(name, env) {
  try {
    return execFileSync('which', [name], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

function fileHash(path) {
  return readFile(path).then((buf) => createHash('sha256').update(buf).digest('hex'))
}

async function fetchVerifiedBytes(url, expectedSha256, { expectedBytes, label }) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`${label} download failed: ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (expectedBytes !== undefined && bytes.byteLength !== expectedBytes) {
    throw new Error(`${label} size mismatch: expected ${expectedBytes}, got ${bytes.byteLength}`)
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
    throw new Error(`${label} integrity check failed.`)
  }
  return bytes
}

async function ensureStarterModels(modelsDir) {
  await mkdir(modelsDir, { recursive: true })
  const manifestPath = join(modelsDir, 'manifest.json')
  let existing = null
  try {
    existing = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch {
    existing = null
  }

  let allValid = existing?.revision === tinyAsrModelRevision
  if (allValid) {
    for (const asset of tinyAsrStarterAssets) {
      const dest = join(modelsDir, asset.filename)
      try {
        await access(dest)
        const digest = await fileHash(dest)
        if (digest !== existing.assets?.[asset.filename]) {
          allValid = false
          break
        }
      } catch {
        allValid = false
        break
      }
    }
  }
  if (allValid) return existing.assets

  const assetHashes = {}
  await Promise.all(
    tinyAsrStarterAssets.map(async (asset) => {
      const url = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${tinyAsrModelRevision}/${asset.remotePath}`
      const compressed = await fetchVerifiedBytes(url, asset.sha256, {
        expectedBytes: asset.bytes,
        label: `TinyASR model (${asset.filename})`,
      })
      const uncompressed = gunzipSync(compressed)
      await writeFile(join(modelsDir, asset.filename), uncompressed)
      assetHashes[asset.filename] = createHash('sha256').update(uncompressed).digest('hex')
    }),
  )
  await writeFile(
    manifestPath,
    JSON.stringify({ revision: tinyAsrModelRevision, assets: assetHashes }, null, 2) + '\n',
  )
  return assetHashes
}

async function prepareCrateSource(workDir, crateType) {
  const sourceDir = join(workDir, `tinyasr-${tinyAsrRevision}`)
  await rm(sourceDir, { recursive: true, force: true })
  await mkdir(sourceDir, { recursive: true })

  await Promise.all(
    tinyAsrSourceFiles.map(async ([relPath, expectedSha256]) => {
      const url = `https://raw.githubusercontent.com/dkaraush/tinyasr/${tinyAsrRevision}/${relPath}`
      const bytes = await fetchVerifiedBytes(url, expectedSha256, {
        label: `TinyASR source (${relPath})`,
      })
      const dest = join(sourceDir, relPath)
      await mkdir(dirname(dest), { recursive: true })
      await writeFile(dest, bytes)
    }),
  )

  const wrapperDir = join(workDir, 'dovo-tinyasr-mobile')
  await rm(wrapperDir, { recursive: true, force: true })
  await mkdir(wrapperDir, { recursive: true })
  const sourcePosix = sourceDir.replaceAll('\\', '/')
  const wrapperPosix = wrapperSource.replaceAll('\\', '/')
  const manifest = `[package]
name = "dovo-tinyasr-mobile"
version = "0.1.0"
edition = "2021"

[lib]
name = "dovo_tinyasr_mobile"
path = "${wrapperPosix}"
crate-type = ["${crateType}"]

[dependencies]
tinyasr = { path = "${sourcePosix}" }

[profile.release]
opt-level = 3
lto = "thin"
codegen-units = 1
`
  const manifestPath = join(wrapperDir, 'Cargo.toml')
  await writeFile(manifestPath, manifest)
  return { sourceDir, manifestPath }
}

function ensureRustTarget(rustup, target, env) {
  const installed = execFileSync(rustup, ['target', 'list', '--installed'], {
    env,
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .map((line) => line.trim())
  if (!installed.includes(target)) {
    console.log(`[mobile-tinyasr] Installing Rust target ${target}...`)
    execFileSync(rustup, ['target', 'add', target], { env, stdio: 'inherit' })
  }
}

async function computeFingerprint({ platform, target, rustcVersion }) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        platform,
        target,
        rustcVersion,
        tinyAsrRevision,
        tinyAsrModelRevision,
        wrapperHash: await fileHash(wrapperSource),
        recipeHash: await fileHash(fileURLToPath(import.meta.url)),
      }),
    )
    .digest('hex')
}

export async function prepareIosTinyAsr({ sdk = 'iphoneos' } = {}) {
  const env = augmentedEnv()
  const cargo = findCommand('cargo', env)
  const rustc = findCommand('rustc', env)
  const rustup = findCommand('rustup', env)
  if (!cargo || !rustc) {
    throw new Error(
      'Rust (cargo/rustc) is required to bundle TinyASR in the iOS app. Install rustup or add ~/.cargo/bin to PATH.',
    )
  }

  const target =
    sdk === 'iphonesimulator'
      ? process.arch === 'arm64'
        ? 'aarch64-apple-ios-sim'
        : 'x86_64-apple-ios'
      : 'aarch64-apple-ios'

  if (rustup) ensureRustTarget(rustup, target, env)

  const rustcVersion = execFileSync(rustc, ['--version'], { env, encoding: 'utf8' }).trim()
  const fingerprint = await computeFingerprint({ platform: 'ios', target, rustcVersion })

  const cacheDir = join(root, 'work/mobile-tinyasr', `ios-${target}`)
  const cachedLib = join(cacheDir, 'libdovo_tinyasr_mobile.a')
  const cachedStamp = join(cacheDir, 'build.json')
  const sharedModelsCache = join(root, 'work/mobile-tinyasr/models')

  const prebuiltDir = join(moduleRoot, 'ios/Prebuilt')
  const prebuiltModelsDir = join(prebuiltDir, 'models')
  await mkdir(cacheDir, { recursive: true })

  let needBuild = true
  try {
    const stamp = JSON.parse(await readFile(cachedStamp, 'utf8'))
    if (stamp?.fingerprint === fingerprint && (await fileHash(cachedLib)) === stamp.sha256) {
      needBuild = false
    }
  } catch {
    needBuild = true
  }

  if (needBuild) {
    console.log(`[mobile-tinyasr] Building TinyASR static library for ${target}...`)
    const { manifestPath } = await prepareCrateSource(cacheDir, 'staticlib')
    const targetDir = join(cacheDir, 'target')
    const buildEnv = {
      ...env,
      IPHONEOS_DEPLOYMENT_TARGET: '16.0',
    }
    execFileSync(
      cargo,
      [
        'build',
        '--release',
        '--offline',
        '--manifest-path',
        manifestPath,
        '--target-dir',
        targetDir,
        '--target',
        target,
      ],
      { env: buildEnv, stdio: 'inherit' },
    )
    const built = join(targetDir, target, 'release/libdovo_tinyasr_mobile.a')
    await cp(built, cachedLib)
    await writeFile(
      cachedStamp,
      JSON.stringify({ fingerprint, target, sha256: await fileHash(cachedLib) }, null, 2) + '\n',
    )
  } else {
    console.log(`[mobile-tinyasr] Reusing cached TinyASR static library for ${target}.`)
  }

  await ensureStarterModels(sharedModelsCache)
  await rm(prebuiltDir, { recursive: true, force: true })
  await mkdir(prebuiltModelsDir, { recursive: true })
  await cp(cachedLib, join(prebuiltDir, 'libdovo_tinyasr_mobile.a'))
  for (const asset of tinyAsrStarterAssets) {
    await cp(join(sharedModelsCache, asset.filename), join(prebuiltModelsDir, asset.filename))
  }
  console.log(`[mobile-tinyasr] Ready for iOS (${target}) in ${prebuiltDir}.`)
}

function findAndroidNdk(env) {
  const candidates = [
    env.ANDROID_NDK_HOME,
    env.ANDROID_NDK_ROOT,
    env.ANDROID_HOME ? join(env.ANDROID_HOME, 'ndk') : null,
    env.ANDROID_SDK_ROOT ? join(env.ANDROID_SDK_ROOT, 'ndk') : null,
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    if (existsSync(join(candidate, 'toolchains/llvm/prebuilt'))) return candidate
  }
  return null
}

async function resolveNdkRoot(env) {
  const direct = findAndroidNdk(env)
  if (direct) return direct
  const ndkParent = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]
    .filter(Boolean)
    .map((sdk) => join(sdk, 'ndk'))
    .find((dir) => existsSync(dir))
  if (!ndkParent) return null
  const versions = (await readdir(ndkParent)).sort().reverse()
  for (const version of versions) {
    const dir = join(ndkParent, version)
    if (existsSync(join(dir, 'toolchains/llvm/prebuilt'))) return dir
  }
  return null
}

const androidAbiToTarget = {
  'arm64-v8a': { target: 'aarch64-linux-android', clangPrefix: 'aarch64-linux-android24-clang' },
  x86_64: { target: 'x86_64-linux-android', clangPrefix: 'x86_64-linux-android24-clang' },
}

export function androidTinyAsrRustflags(existingRustflags = '') {
  return [
    existingRustflags,
    '-Clink-arg=-Wl,-soname,libdovo_tinyasr_mobile.so',
    '-Clink-arg=-Wl,-z,max-page-size=16384',
  ]
    .filter(Boolean)
    .join(' ')
}

export async function prepareAndroidTinyAsr({ abis = ['arm64-v8a', 'x86_64'] } = {}) {
  const env = augmentedEnv()
  const cargo = findCommand('cargo', env)
  const rustc = findCommand('rustc', env)
  const rustup = findCommand('rustup', env)
  const ndkRoot = await resolveNdkRoot(env)
  if (!cargo || !rustc || !ndkRoot) {
    console.warn(
      '[mobile-tinyasr] Skipping Android native TinyASR build (cargo/rustc or Android NDK not available).',
    )
    return false
  }

  const hostTag =
    process.platform === 'darwin'
      ? existsSync(join(ndkRoot, 'toolchains/llvm/prebuilt/darwin-arm64'))
        ? 'darwin-arm64'
        : 'darwin-x86_64'
      : 'linux-x86_64'
  const toolchainBin = join(ndkRoot, 'toolchains/llvm/prebuilt', hostTag, 'bin')
  const rustcVersion = execFileSync(rustc, ['--version'], { env, encoding: 'utf8' }).trim()

  const jniLibsRoot = join(moduleRoot, 'android/src/main/jniLibs')
  const assetsModelsDir = join(moduleRoot, 'android/src/main/assets/tinyasr')
  const sharedModelsCache = join(root, 'work/mobile-tinyasr/models')
  const builtLibs = []

  for (const abi of abis) {
    const spec = androidAbiToTarget[abi]
    if (!spec) throw new Error(`Unsupported Android ABI: ${abi}`)
    if (rustup) ensureRustTarget(rustup, spec.target, env)

    const fingerprint = await computeFingerprint({
      platform: 'android',
      target: spec.target,
      rustcVersion,
    })
    const cacheDir = join(root, 'work/mobile-tinyasr', `android-${abi}`)
    const cachedLib = join(cacheDir, 'libdovo_tinyasr_mobile.so')
    const cachedStamp = join(cacheDir, 'build.json')
    await mkdir(cacheDir, { recursive: true })

    let needBuild = true
    try {
      const stamp = JSON.parse(await readFile(cachedStamp, 'utf8'))
      if (stamp?.fingerprint === fingerprint && (await fileHash(cachedLib)) === stamp.sha256) {
        needBuild = false
      }
    } catch {
      needBuild = true
    }

    if (needBuild) {
      console.log(`[mobile-tinyasr] Building TinyASR shared library for Android ${abi}...`)
      const { manifestPath } = await prepareCrateSource(cacheDir, 'cdylib')
      const targetDir = join(cacheDir, 'target')
      const linker = join(toolchainBin, spec.clangPrefix)
      const targetEnvPrefix = `CARGO_TARGET_${spec.target.toUpperCase().replaceAll('-', '_')}`
      const linkerEnvKey = `${targetEnvPrefix}_LINKER`
      const rustflagsEnvKey = `${targetEnvPrefix}_RUSTFLAGS`
      execFileSync(
        cargo,
        [
          'build',
          '--release',
          '--offline',
          '--manifest-path',
          manifestPath,
          '--target-dir',
          targetDir,
          '--target',
          spec.target,
        ],
        {
          env: {
            ...env,
            [linkerEnvKey]: linker,
            [rustflagsEnvKey]: androidTinyAsrRustflags(env[rustflagsEnvKey]),
          },
          stdio: 'inherit',
        },
      )
      const built = join(targetDir, spec.target, 'release/libdovo_tinyasr_mobile.so')
      await cp(built, cachedLib)
      await writeFile(
        cachedStamp,
        JSON.stringify(
          { fingerprint, target: spec.target, sha256: await fileHash(cachedLib) },
          null,
          2,
        ) + '\n',
      )
    }

    builtLibs.push({ abi, cachedLib })
  }

  await rm(jniLibsRoot, { recursive: true, force: true })
  for (const { abi, cachedLib } of builtLibs) {
    const destDir = join(jniLibsRoot, abi)
    await mkdir(destDir, { recursive: true })
    await cp(cachedLib, join(destDir, 'libdovo_tinyasr_mobile.so'))
  }

  await ensureStarterModels(sharedModelsCache)
  await rm(assetsModelsDir, { recursive: true, force: true })
  await mkdir(assetsModelsDir, { recursive: true })
  for (const asset of tinyAsrStarterAssets) {
    await cp(join(sharedModelsCache, asset.filename), join(assetsModelsDir, asset.filename))
  }
  console.log(`[mobile-tinyasr] Ready for Android (${abis.join(', ')}).`)
  return true
}

export async function prepareHostTinyAsrSmoke() {
  const env = augmentedEnv()
  const cargo = findCommand('cargo', env)
  if (!cargo) throw new Error('Rust (cargo) is required for host TinyASR smoke build.')
  const cacheDir = join(root, 'work/mobile-tinyasr/host-smoke')
  await mkdir(cacheDir, { recursive: true })
  const { manifestPath } = await prepareCrateSource(cacheDir, 'staticlib')
  const targetDir = join(cacheDir, 'target')
  execFileSync(
    cargo,
    ['build', '--release', '--offline', '--manifest-path', manifestPath, '--target-dir', targetDir],
    { env, stdio: 'inherit' },
  )
  const libPath = join(targetDir, 'release/libdovo_tinyasr_mobile.a')
  const sharedModelsCache = join(root, 'work/mobile-tinyasr/models')
  await ensureStarterModels(sharedModelsCache)
  console.log(`[mobile-tinyasr] Host staticlib ready: ${libPath}`)
  return { libPath, modelsDir: sharedModelsCache }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const value = (flag, fallback) => {
    const idx = args.indexOf(flag)
    return idx >= 0 ? args[idx + 1] : fallback
  }
  const platform = value('--platform', '')
  if (platform === 'ios') {
    await prepareIosTinyAsr({ sdk: value('--sdk', 'iphoneos') })
  } else if (platform === 'android') {
    const abis = value('--abis', 'arm64-v8a,x86_64')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    await prepareAndroidTinyAsr({ abis })
  } else if (platform === 'host') {
    await prepareHostTinyAsrSmoke()
  } else {
    throw new Error(
      'Usage: node scripts/packaging/mobile-tinyasr.mjs --platform ios|android|host [--sdk iphoneos|iphonesimulator] [--abis arm64-v8a,x86_64]',
    )
  }
}
