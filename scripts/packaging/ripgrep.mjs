import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { access, chmod, cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { archiveTool } from './archive-tool.mjs'
import { isWindowsPe, targetPlatform } from './target-platform.mjs'

const MANIFEST_PATH = fileURLToPath(new URL('./ripgrep-manifest.json', import.meta.url))
const RIPGREP_MANIFEST = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))

export const RIPGREP_VERSION = RIPGREP_MANIFEST.version

const RELEASE_BASE_URL = `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}`
const RIPGREP_ASSETS = RIPGREP_MANIFEST.assets
const NOTICES = ['COPYING', 'LICENSE-MIT', 'UNLICENSE']

const fileHash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

export function ripgrepAsset(target = targetPlatform()) {
  const key = `${target.platform}-${target.arch}`
  const asset = RIPGREP_ASSETS[key]
  if (!asset) throw new Error(`Unsupported ripgrep target platform: ${key}`)
  const baseUrl = (process.env.DOVO_RIPGREP_DOWNLOAD_BASE_URL || RELEASE_BASE_URL).replace(
    /\/+$/,
    '',
  )
  return {
    ...asset,
    key,
    url: `${baseUrl}/${asset.filename}`,
  }
}

export async function ripgrepFingerprint(target = targetPlatform()) {
  const asset = ripgrepAsset(target)
  return createHash('sha256')
    .update(
      JSON.stringify({
        version: RIPGREP_VERSION,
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
    for (const notice of NOTICES) await access(join(bundle, notice))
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

/**
 * Download and verify the pinned ripgrep CLI binary for the target platform so Dovo Studio
 * ships it outside ASAR in `extraResources/ripgrep` (desktop) and `libexec/ripgrep` (server).
 */
export async function prepareRipgrep(
  root,
  target = targetPlatform(),
  { fetchImpl = fetch, run = execFileSync } = {},
) {
  const { platform, arch } = target
  const asset = ripgrepAsset(target)
  const directory = join(root, 'work/ripgrep', `${platform}-${arch}`)
  const bundle = join(directory, 'bundle')
  const fingerprint = await ripgrepFingerprint(target)
  if (await cachedBundle(bundle, asset.binaryName, fingerprint)) return bundle

  const staging = join(directory, `staging-${process.pid}-${randomUUID()}`)
  const extractDir = join(staging, 'extract')
  const stagingBundle = join(staging, 'bundle')
  const archivePath = join(staging, asset.filename)
  await mkdir(extractDir, { recursive: true })
  await mkdir(stagingBundle, { recursive: true })

  try {
    const response = await fetchImpl(asset.url, { signal: AbortSignal.timeout(180_000) })
    if (!response.ok) throw new Error(`ripgrep download failed (${asset.url}): ${response.status}`)
    const bytes = Buffer.from(await response.arrayBuffer())
    const actualHash = createHash('sha256').update(bytes).digest('hex')
    if (actualHash !== asset.sha256)
      throw new Error(
        `ripgrep integrity check failed for ${asset.filename}: expected ${asset.sha256}, got ${actualHash}`,
      )

    await writeFile(archivePath, bytes)
    extractArchive(archivePath, extractDir, asset.format, run)

    const extractedRoot = asset.topDir ? join(extractDir, asset.topDir) : extractDir
    const destBinary = join(stagingBundle, asset.binaryName)
    await cp(join(extractedRoot, asset.binaryName), destBinary)
    if (platform === 'win32') {
      if (!(await isWindowsPe(destBinary)))
        throw new Error(`Extracted ${asset.binaryName} is not a valid Windows PE executable`)
    } else {
      await chmod(destBinary, 0o755)
    }

    for (const notice of NOTICES) {
      await cp(join(extractedRoot, notice), join(stagingBundle, notice))
    }

    const binarySha256 = await fileHash(destBinary)
    await writeFile(
      join(stagingBundle, 'build.json'),
      JSON.stringify(
        {
          version: RIPGREP_VERSION,
          platform,
          arch,
          fingerprint,
          sha256: binarySha256,
        },
        null,
        2,
      ),
    )

    // Atomically publish the staged bundle so parallel desktop + server builds never collide.
    if (await cachedBundle(bundle, asset.binaryName, fingerprint)) return bundle
    try {
      await rename(stagingBundle, bundle)
    } catch (error) {
      if (await cachedBundle(bundle, asset.binaryName, fingerprint)) return bundle
      await rm(bundle, { recursive: true, force: true })
      try {
        await rename(stagingBundle, bundle)
      } catch (retryError) {
        if (await cachedBundle(bundle, asset.binaryName, fingerprint)) return bundle
        throw retryError
      }
      error
    }
    return bundle
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  console.log(await prepareRipgrep(root))
}
