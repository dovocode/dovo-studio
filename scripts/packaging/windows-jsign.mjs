import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { windowsSigningFiles } from './windows-signing-files.mjs'
import {
  isCacheableWindowsBinary,
  restoreSignedPeFromCache,
  signedPeCacheKey,
  storeSignedPeInCache,
} from './windows-signing-cache.mjs'
import { openSigningBudget } from './windows-signing-budget.mjs'
import { windowsSigningOptions } from './windows-signing.mjs'

export const JSIGN_VERSION = '7.6'
export const JSIGN_SHA256 = '6cf58aa080e7ff82656f320cff8d4a3bff30408df8766806dcba3740dd839fa5'

// Upstream failures worth another attempt: Azure InternalError (seen on certificate chain and sign
// calls), HTTP 429/5xx, and dropped sockets. Credential, permission, and input errors never match.
export const TRANSIENT_JSIGN_ERROR =
  /\bInternalError - |HTTP Error (?:429|5\d\d)\b|java\.net\.(?:SocketTimeoutException|ConnectException)\b|Connection reset\b/

const JSIGN_RETRIES = 3
const JSIGN_BASE_DELAY_MS = 5_000
const STDERR_TAIL_CHARS = 64 * 1024

export function jsignArgs(signing, filePath, env = process.env) {
  const hasOidcToken = Boolean(env.AZURE_SIGNING_ACCESS_TOKEN?.trim())
  const hasServicePrincipal =
    Boolean(env.AZURE_TENANT_ID?.trim()) &&
    Boolean(env.AZURE_CLIENT_ID?.trim()) &&
    Boolean(env.AZURE_CLIENT_SECRET?.trim())
  if (!hasOidcToken && !hasServicePrincipal)
    throw new Error(
      'Missing Azure signing credentials: set AZURE_SIGNING_ACCESS_TOKEN (OIDC) or AZURE_TENANT_ID/AZURE_CLIENT_ID/AZURE_CLIENT_SECRET',
    )
  return [
    '--storetype',
    'TRUSTEDSIGNING',
    '--keystore',
    new URL(signing.endpoint).host,
    '--alias',
    `${signing.codeSigningAccountName}/${signing.certificateProfileName}`,
    '--alg',
    'SHA-256',
    '--tsaurl',
    'http://timestamp.acs.microsoft.com',
    '--tsmode',
    'RFC3161',
    // jsign appends a nested signature by default; signtool replaces.
    '--replace',
    // Read the OIDC access token from the environment so it never appears in process arguments.
    ...(hasOidcToken ? ['--storepass', 'env:AZURE_SIGNING_ACCESS_TOKEN'] : []),
    filePath,
  ]
}

function defaultSpawnProcess(command, args, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'inherit', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk)
      stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARS)
    })
    child.once('error', rejectPromise)
    child.once('close', (code, signal) => {
      resolvePromise({ exitCode: code ?? (signal ? 1 : 0), stderr })
    })
  })
}

function resolveCacheDir(cacheDir, env) {
  if (cacheDir === false || env.DOVO_SKIP_SIGNING_CACHE === 'true') return null
  const dir = typeof cacheDir === 'string' ? cacheDir : env.DOVO_SIGNED_PE_CACHE?.trim()
  return dir ? resolve(dir) : null
}

export async function signFileWithJsign(
  filePath,
  signing,
  {
    command,
    env = process.env,
    spawnProcess = defaultSpawnProcess,
    retries = JSIGN_RETRIES,
    baseDelayMs = JSIGN_BASE_DELAY_MS,
    cacheDir,
    verifySignature,
    requireTimestamp,
    budgetFile,
    requireBudget,
  } = {},
) {
  const executable = command || env.DOVO_JSIGN?.trim() || 'jsign'
  const resolved = resolve(filePath)
  const budget = openSigningBudget(budgetFile, { requireBudget, env })
  const activeCacheDir = resolveCacheDir(cacheDir, env)
  const cacheOptions = {
    cacheDir: activeCacheDir,
    ...(verifySignature ? { verifySignature } : {}),
    ...(requireTimestamp !== undefined ? { requireTimestamp } : {}),
  }

  let cacheEntry = null
  if (activeCacheDir && isCacheableWindowsBinary(resolved)) {
    const restored = await restoreSignedPeFromCache(resolved, signing, cacheOptions)
    if (restored) {
      await budget.recordCacheReuse(resolved)
      console.log(`[jsign] Reused cached signed binary: ${basename(resolved)}`)
      return { cached: true }
    }
    cacheEntry = await signedPeCacheKey(resolved, signing)
  }

  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    // jsign rewrites its input in place; sign a fresh copy in the same directory so failures never
    // leave a half-written binary and replacement is an atomic rename.
    const directory = await mkdtemp(join(dirname(resolved), '.jsign-'))
    const copy = join(directory, basename(resolved))
    try {
      await copyFile(resolved, copy)
      const args = jsignArgs(signing, copy, env)
      const action = await budget.acquireAction({ file: resolved, attempt })
      let exitCode
      let stderr
      try {
        ;({ exitCode, stderr } = await spawnProcess(executable, args, env))
      } catch (error) {
        await budget.recordOutcome(action.index, 'failed')
        throw error
      }
      if (exitCode === 0) {
        await budget.recordOutcome(action.index, 'success')
        await rename(copy, resolved)
        if (cacheEntry) await storeSignedPeInCache(resolved, cacheEntry, signing, cacheOptions)
        return { cached: false }
      }
      await budget.recordOutcome(action.index, 'failed')
      const transient = TRANSIENT_JSIGN_ERROR.test(stderr)
      if (transient && attempt <= retries) {
        const delayMs = baseDelayMs * 2 ** (attempt - 1)
        console.warn(
          `[jsign] Transient Azure Artifact Signing error signing ${resolved} (attempt ${attempt} of ${retries + 1}); retrying in ${delayMs}ms.`,
        )
        await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
        continue
      }
      throw new Error(
        `jsign exited with code ${exitCode} signing ${resolved}${transient ? ' (transient Azure Artifact Signing error)' : ''}`,
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}

export async function signFilesWithJsign(files, signing, { concurrency = 4, ...options } = {}) {
  const queue = [...files]
  const limit = Math.max(1, Math.min(concurrency, queue.length || 1))
  let failure
  let reused = 0
  let signed = 0
  const workers = Array.from({ length: limit }, async () => {
    while (queue.length && !failure) {
      const next = queue.shift()
      if (!next) break
      try {
        const result = await signFileWithJsign(next, signing, options)
        if (result?.cached) reused++
        else signed++
      } catch (error) {
        failure ??= error
        throw error
      }
    }
  })
  await Promise.allSettled(workers)
  if (failure) throw failure
  return { reused, signed }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2]
  if (!target) throw new Error('Usage: windows-jsign.mjs <files-json|directory>')
  const signing = windowsSigningOptions()
  const files = target.endsWith('.json')
    ? JSON.parse(await readFile(resolve(target), 'utf8'))
    : await windowsSigningFiles(resolve(target))
  if (!Array.isArray(files) || !files.length)
    throw new Error('No Windows PE binaries found to sign')
  console.log(`Signing ${files.length} Windows PE binaries with jsign...`)
  const { reused, signed } = await signFilesWithJsign(files, signing)
  console.log(
    `Windows PE signing complete: ${signed} signed, ${reused} reused from verified cache (${files.length} total).`,
  )
}
