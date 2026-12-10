import { createHash, randomBytes } from 'node:crypto'
import {
  appendFile,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  computePeAuthenticodeDigest,
  verifyWindowsSignatureLinux,
} from './verify-windows-signature.mjs'
import { windowsSigningOptions } from './windows-signing.mjs'

const CACHE_SCHEMA_VERSION = 'v1'

export function signingCacheScope(signing) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        endpoint: signing.endpoint,
        account: signing.codeSigningAccountName,
        profile: signing.certificateProfileName,
        publisher: signing.publisherName,
      }),
    )
    .digest('hex')
    .slice(0, 16)
}

/**
 * Only cache reusable PE binaries (Electron DLLs, Node.exe, native addons, dictation helper,
 * elevate.exe). Skip per-release unique artifacts whose version resource changes every build.
 */
export function isCacheableWindowsBinary(filePath) {
  const name = basename(filePath)
  const lower = name.toLowerCase()
  if (lower.endsWith('__uninstaller.exe')) return false
  if (lower.startsWith('uninstall') && lower.endsWith('.exe')) return false
  if (/^dovo-studio.*-windows-.*\.exe$/i.test(name)) return false
  if (/^dovo studio.*\.exe$/i.test(name)) return false
  return true
}

export async function signedPeCacheKey(filePath, signing) {
  const bytes = await readFile(filePath)
  const rawSha256 = createHash('sha256').update(bytes).digest('hex')
  const peDigest = computePeAuthenticodeDigest(bytes)
  const key = `${signingCacheScope(signing)}-${rawSha256}`
  return { key, peDigest }
}

function entriesDir(cacheDir) {
  return join(cacheDir, 'entries')
}

function usedDir(cacheDir) {
  return join(cacheDir, 'used')
}

async function markUsed(cacheDir, key, state) {
  await mkdir(usedDir(cacheDir), { recursive: true })
  await writeFile(join(usedDir(cacheDir), key), state)
}

/**
 * Attempt to replace an unsigned PE file with a previously signed cached copy.
 * Verifies the cached copy's cryptographic PKCS#7 signature, RFC 3161 timestamp, publisher CN,
 * and exact Authenticode PE SHA-256 match against the unsigned file before using it.
 */
export async function restoreSignedPeFromCache(
  filePath,
  signing,
  { cacheDir, verifySignature = verifyWindowsSignatureLinux, requireTimestamp = true } = {},
) {
  if (!cacheDir || !isCacheableWindowsBinary(filePath)) return null
  const { key, peDigest } = await signedPeCacheKey(filePath, signing)
  const cachedPath = join(entriesDir(cacheDir), `${key}.bin`)
  try {
    const verified = await verifySignature(cachedPath, {
      expectedPublisher: signing.publisherName,
      requireTimestamp,
    })
    if (verified.digest !== peDigest)
      throw new Error(
        `Cached signed PE digest mismatch (cached=${verified.digest}, expected=${peDigest})`,
      )
    const staged = join(
      dirname(filePath),
      `.signed-cache-${randomBytes(6).toString('hex')}-${basename(filePath)}`,
    )
    await copyFile(cachedPath, staged)
    try {
      await rename(staged, filePath)
    } catch (error) {
      await rm(staged, { force: true })
      throw error
    }
    await markUsed(cacheDir, key, 'hit')
    return { key, peDigest }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(
        `[signing-cache] Ignoring invalid cached signature for ${basename(filePath)}: ${error.message}`,
      )
      await rm(cachedPath, { force: true })
    }
    return null
  }
}

/**
 * Store a freshly signed PE file in the cache under its pre-signing content key.
 * Verifies the signed file before caching so an invalid or untimestamped binary is never stored.
 */
export async function storeSignedPeInCache(
  signedFilePath,
  { key, peDigest },
  signing,
  { cacheDir, verifySignature = verifyWindowsSignatureLinux, requireTimestamp = true } = {},
) {
  if (!cacheDir || !key) return false
  const verified = await verifySignature(signedFilePath, {
    expectedPublisher: signing.publisherName,
    requireTimestamp,
  })
  if (verified.digest !== peDigest)
    throw new Error(
      `Freshly signed PE digest mismatch for ${signedFilePath} (signed=${verified.digest}, expected=${peDigest})`,
    )
  const dir = entriesDir(cacheDir)
  await mkdir(dir, { recursive: true })
  const destination = join(dir, `${key}.bin`)
  const staged = join(dir, `.store-${randomBytes(6).toString('hex')}-${key}.tmp`)
  await copyFile(signedFilePath, staged)
  try {
    await rename(staged, destination)
  } catch (error) {
    await rm(staged, { force: true })
    throw error
  }
  await markUsed(cacheDir, key, 'signed')
  return true
}

/**
 * Prune stale cache entries unused by the current release and compute a deterministic cache key.
 */
export async function finalizeWindowsSigningCache(cacheDir, signing, arch) {
  const scope = signingCacheScope(signing)
  const used = new Map()
  try {
    for (const name of (await readdir(usedDir(cacheDir))).sort((a, b) => a.localeCompare(b))) {
      const state = (await readFile(join(usedDir(cacheDir), name), 'utf8')).trim()
      used.set(name, state)
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  let pruned = 0
  try {
    for (const name of await readdir(entriesDir(cacheDir))) {
      const key = name.endsWith('.bin') ? name.slice(0, -4) : null
      if (!key || !used.has(key)) {
        await rm(join(entriesDir(cacheDir), name), { recursive: true, force: true })
        pruned++
      }
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  await rm(usedDir(cacheDir), { recursive: true, force: true })

  let hits = 0
  let signed = 0
  for (const state of used.values()) {
    if (state === 'hit') hits++
    else signed++
  }
  const usedKeys = [...used.keys()].sort((a, b) => a.localeCompare(b))
  const manifestDigest = createHash('sha256').update(usedKeys.join('\n')).digest('hex').slice(0, 16)
  const key = `windows-signed-pe-${CACHE_SCHEMA_VERSION}-${scope}-${arch}-${manifestDigest}`
  const changed = usedKeys.length > 0 && (signed > 0 || pruned > 0)
  return { scope, key, hits, signed, pruned, changed }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, arch = 'x64'] = process.argv.slice(2)
  const signing = windowsSigningOptions()
  if (command === 'scope') {
    const scope = signingCacheScope(signing)
    const prefix = `windows-signed-pe-${CACHE_SCHEMA_VERSION}-${scope}-${arch}-`
    if (process.env.GITHUB_OUTPUT)
      await appendFile(process.env.GITHUB_OUTPUT, `scope=${scope}\nprefix=${prefix}\n`)
    console.log(prefix)
  } else if (command === 'finalize') {
    const cacheDir = process.env.DOVO_SIGNED_PE_CACHE?.trim()
    if (!cacheDir) throw new Error('Missing DOVO_SIGNED_PE_CACHE')
    const summary = await finalizeWindowsSigningCache(resolve(cacheDir), signing, arch)
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(
        process.env.GITHUB_OUTPUT,
        [
          `key=${summary.key}`,
          `changed=${summary.changed}`,
          `hits=${summary.hits}`,
          `signed=${summary.signed}`,
          `pruned=${summary.pruned}`,
          '',
        ].join('\n'),
      )
    }
    const line = `Windows signing cache (${arch}): ${summary.hits} reused, ${summary.signed} newly cached, ${summary.pruned} pruned (save=${summary.changed}, key=${summary.key})`
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
    console.log(line)
  } else {
    throw new Error('Usage: windows-signing-cache.mjs <scope|finalize> [x64|arm64]')
  }
}
