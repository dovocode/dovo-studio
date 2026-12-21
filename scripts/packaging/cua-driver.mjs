import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { access, chmod, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { archiveTool } from './archive-tool.mjs'
import { isWindowsPe, targetPlatform } from './target-platform.mjs'

const MANIFEST_PATH = fileURLToPath(new URL('./cua-driver-manifest.json', import.meta.url))
const CUA_MANIFEST = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))

export const CUA_DRIVER_VERSION = CUA_MANIFEST.version
export const CUA_DRIVER_TAG = CUA_MANIFEST.tag

const RELEASE_BASE_URL = `https://github.com/trycua/cua/releases/download/${CUA_DRIVER_TAG}`

const CUA_ASSETS = CUA_MANIFEST.assets

const fileHash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

export function cuaDriverAsset(target = targetPlatform()) {
  const key = `${target.platform}-${target.arch}`
  const asset = CUA_ASSETS[key]
  if (!asset) throw new Error(`Unsupported Cua Driver target platform: ${key}`)
  const baseUrl = (process.env.DOVO_CUA_DOWNLOAD_BASE_URL || RELEASE_BASE_URL).replace(/\/+$/, '')
  return {
    ...asset,
    key,
    url: `${baseUrl}/${asset.filename}`,
  }
}

export async function cuaDriverFingerprint(target = targetPlatform()) {
  const asset = cuaDriverAsset(target)
  return createHash('sha256')
    .update(
      JSON.stringify({
        version: CUA_DRIVER_VERSION,
        tag: CUA_DRIVER_TAG,
        platform: target.platform,
        arch: target.arch,
        filename: asset.filename,
        sha256: asset.sha256,
        recipe: await fileHash(fileURLToPath(import.meta.url)),
        manifest: await fileHash(MANIFEST_PATH),
      }),
    )
    .digest('hex')
}

async function cachedBundle(bundle, binaryName, fingerprint) {
  try {
    const manifest = JSON.parse(await readFile(join(bundle, 'build.json'), 'utf8'))
    if (manifest?.fingerprint !== fingerprint) return false
    if (manifest.sha256 !== (await fileHash(join(bundle, binaryName)))) return false
    for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await access(join(bundle, notice))
    return true
  } catch (error) {
    if (error instanceof SyntaxError || error?.code === 'ENOENT') return false
    throw error
  }
}

function extractArchive(archivePath, extractDir, format, run = execFileSync) {
  if (format === 'zip') {
    const tool = archiveTool(process.platform, undefined, { format: 'zip' })
    try {
      run(tool, ['-xf', archivePath, '-C', extractDir], { stdio: 'inherit' })
      return
    } catch (error) {
      if (process.platform === 'win32' || error?.code !== 'ENOENT') throw error
      run('unzip', ['-q', archivePath, '-d', extractDir], { stdio: 'inherit' })
      return
    }
  }
  run(archiveTool(), ['-xzf', archivePath, '-C', extractDir], { stdio: 'inherit' })
}

async function copyIfPresent(from, to) {
  try {
    await access(from)
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
  await cp(from, to, { recursive: true })
  return true
}

/**
 * Download and verify the pinned Cua Driver CLI binary for the target platform so Dovo Studio
 * ships it outside ASAR in `extraResources/cua`, ready for `EmbeddedCuaDriverHost`.
 */
export async function prepareCuaDriver(
  root,
  target = targetPlatform(),
  { fetchImpl = fetch, run = execFileSync } = {},
) {
  const { platform, arch } = target
  const asset = cuaDriverAsset(target)
  const directory = join(root, 'work/cua', `${platform}-${arch}`)
  const bundle = join(directory, 'bundle')
  const fingerprint = await cuaDriverFingerprint(target)
  if (await cachedBundle(bundle, asset.binaryName, fingerprint)) return bundle

  const extractDir = join(directory, 'extract')
  const archivePath = join(directory, asset.filename)
  for (const path of [bundle, extractDir, archivePath])
    await rm(path, { recursive: true, force: true })
  await mkdir(extractDir, { recursive: true })
  await mkdir(bundle, { recursive: true })

  const response = await fetchImpl(asset.url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`Cua Driver download failed (${asset.url}): ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const actualHash = createHash('sha256').update(bytes).digest('hex')
  if (actualHash !== asset.sha256)
    throw new Error(
      `Cua Driver integrity check failed for ${asset.filename}: expected ${asset.sha256}, got ${actualHash}`,
    )

  await writeFile(archivePath, bytes)
  extractArchive(archivePath, extractDir, asset.format, run)

  const extractedRoot = asset.topDir ? join(extractDir, asset.topDir) : extractDir
  if (platform === 'darwin') {
    // Ship the raw Mach-O binaries inside Resources/cua rather than nesting a third-party .app
    // bundle with its own signature/provisioning profile, so Dovo signs & notarizes them directly.
    const macOsBinDir = join(extractedRoot, 'CuaDriver.app/Contents/MacOS')
    await cp(join(macOsBinDir, 'cua-driver'), join(bundle, 'cua-driver'))
    await chmod(join(bundle, 'cua-driver'), 0o755)
    if (
      await copyIfPresent(join(macOsBinDir, 'cua-cursor-theme'), join(bundle, 'cua-cursor-theme'))
    )
      await chmod(join(bundle, 'cua-cursor-theme'), 0o755)
  } else if (platform === 'linux') {
    await cp(join(extractedRoot, 'cua-driver'), join(bundle, 'cua-driver'))
    await chmod(join(bundle, 'cua-driver'), 0o755)
    if (
      await copyIfPresent(join(extractedRoot, 'cua-cursor-theme'), join(bundle, 'cua-cursor-theme'))
    )
      await chmod(join(bundle, 'cua-cursor-theme'), 0o755)
    await copyIfPresent(join(extractedRoot, 'wayland-helper'), join(bundle, 'wayland-helper'))
  } else if (platform === 'win32') {
    for (const exe of ['cua-driver.exe', 'cua-driver-uia.exe', 'cua-cursor-theme.exe']) {
      const dest = join(bundle, exe)
      const copied = await copyIfPresent(join(extractedRoot, exe), dest)
      if (!copied && exe === 'cua-driver.exe')
        throw new Error(`Missing ${exe} in ${asset.filename}`)
      if (copied && !(await isWindowsPe(dest)))
        throw new Error(`Extracted ${exe} is not a valid Windows PE executable`)
    }
  }

  for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    await cp(join(extractedRoot, notice), join(bundle, notice))
  }

  const binarySha256 = await fileHash(join(bundle, asset.binaryName))
  await writeFile(
    join(bundle, 'build.json'),
    JSON.stringify(
      {
        version: CUA_DRIVER_VERSION,
        tag: CUA_DRIVER_TAG,
        platform,
        arch,
        fingerprint,
        sha256: binarySha256,
      },
      null,
      2,
    ),
  )

  for (const path of [extractDir, archivePath]) await rm(path, { recursive: true, force: true })
  return bundle
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  console.log(await prepareCuaDriver(root))
}
