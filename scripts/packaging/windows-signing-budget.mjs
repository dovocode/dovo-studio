import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { inflateRawSync } from 'node:zlib'
import { verifyWindowsSignatureLinux } from './verify-windows-signature.mjs'
import { isCacheableWindowsBinary, signedPeCacheKey } from './windows-signing-cache.mjs'
import { windowsSigningOptions } from './windows-signing.mjs'

const execFileAsync = promisify(execFile)

export const DEFAULT_MONTHLY_SIGNING_LIMIT = 5000
export const DEFAULT_PAUSED_SIGNING_MONTHS = ['2026-12']
export const LEDGER_SCHEMA_VERSION = 1
export const LEDGER_ARCHES = ['x64', 'arm64']
export const LEDGER_ARTIFACT_PREFIX = 'windows-signing-ledger'

const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/
const API_RETRIES = 3
const API_BASE_DELAY_MS = 1_500
const DOWNLOAD_CONCURRENCY = 8

export class WindowsSigningBudgetExceededError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'WindowsSigningBudgetExceededError'
    this.details = details
  }
}

export function utcMonthKey(date = new Date()) {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

export function ledgerArtifactName(arch, month) {
  if (!LEDGER_ARCHES.includes(arch)) throw new Error(`Unsupported Windows signing arch: ${arch}`)
  if (!MONTH_PATTERN.test(month)) throw new Error(`Invalid UTC month key: ${month}`)
  return `${LEDGER_ARTIFACT_PREFIX}-${arch}-${month}`
}

export function parseMonthlySigningLimit(env = process.env) {
  const raw = env.WINDOWS_SIGNING_MONTHLY_LIMIT?.trim()
  if (!raw) return DEFAULT_MONTHLY_SIGNING_LIMIT
  if (!/^[1-9]\d*$/.test(raw))
    throw new Error(`Invalid WINDOWS_SIGNING_MONTHLY_LIMIT (expected positive integer): ${raw}`)
  const limit = Number(raw)
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error(`Invalid WINDOWS_SIGNING_MONTHLY_LIMIT: ${raw}`)
  return limit
}

export function parseMonthSigningOffset(month, env = process.env) {
  if (!MONTH_PATTERN.test(month)) throw new Error(`Invalid UTC month key: ${month}`)
  const raw = env.WINDOWS_SIGNING_MONTH_OFFSET?.trim()
  if (!raw) return 0
  let total = 0
  for (const part of raw.split(',')) {
    const entry = part.trim()
    if (!entry) continue
    const match = /^(\d{4}-(?:0[1-9]|1[0-2])):(\d+)$/.exec(entry)
    if (!match)
      throw new Error(
        `Invalid WINDOWS_SIGNING_MONTH_OFFSET entry "${entry}" (expected YYYY-MM:COUNT)`,
      )
    const count = Number(match[2])
    if (!Number.isSafeInteger(count) || count < 0)
      throw new Error(`Invalid WINDOWS_SIGNING_MONTH_OFFSET count: ${entry}`)
    if (match[1] === month) total += count
  }
  return total
}

export function parsePausedSigningMonths(env = process.env) {
  const raw = env.WINDOWS_SIGNING_PAUSED_MONTHS?.trim()
  if (!raw) return [...DEFAULT_PAUSED_SIGNING_MONTHS]
  if (/^none$/i.test(raw)) return []
  const months = []
  for (const part of raw.split(',')) {
    const entry = part.trim()
    if (!entry) continue
    if (!MONTH_PATTERN.test(entry))
      throw new Error(`Invalid WINDOWS_SIGNING_PAUSED_MONTHS entry "${entry}" (expected YYYY-MM)`)
    months.push(entry)
  }
  return months
}

export function isSigningMonthPaused(month, env = process.env) {
  if (!MONTH_PATTERN.test(month)) throw new Error(`Invalid UTC month key: ${month}`)
  return parsePausedSigningMonths(env).includes(month)
}

/**
 * Extract the single file stored inside a ZIP archive (including streaming ZIPs with data
 * descriptors, as created by actions/upload-artifact).
 */
export function extractSingleZipFile(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  if (bytes.length < 22) throw new Error('Invalid ZIP archive: too short')

  // Locate End of Central Directory record (PK\x05\x06) from the end of the archive.
  const minOffset = Math.max(0, bytes.length - 22 - 0xffff)
  let eocdOffset = -1
  for (let offset = bytes.length - 22; offset >= minOffset; offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) {
      const commentLength = bytes.readUInt16LE(offset + 20)
      if (offset + 22 + commentLength === bytes.length) {
        eocdOffset = offset
        break
      }
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP archive: missing End of Central Directory')

  const totalEntries = bytes.readUInt16LE(eocdOffset + 10)
  const centralDirOffset = bytes.readUInt32LE(eocdOffset + 16)
  if (totalEntries < 1) throw new Error('Invalid ZIP archive: no entries')
  if (centralDirOffset + 46 > bytes.length || bytes.readUInt32LE(centralDirOffset) !== 0x02014b50)
    throw new Error('Invalid ZIP archive: invalid Central Directory header')

  const method = bytes.readUInt16LE(centralDirOffset + 10)
  const compressedSize = bytes.readUInt32LE(centralDirOffset + 20)
  const localHeaderOffset = bytes.readUInt32LE(centralDirOffset + 42)
  if (localHeaderOffset + 30 > bytes.length || bytes.readUInt32LE(localHeaderOffset) !== 0x04034b50)
    throw new Error('Invalid ZIP archive: invalid Local File header')

  const nameLength = bytes.readUInt16LE(localHeaderOffset + 26)
  const extraLength = bytes.readUInt16LE(localHeaderOffset + 28)
  const dataStart = localHeaderOffset + 30 + nameLength + extraLength
  const dataEnd = dataStart + compressedSize
  if (dataEnd > bytes.length) throw new Error('Invalid ZIP archive: entry exceeds archive length')

  const compressed = bytes.subarray(dataStart, dataEnd)
  if (method === 0) return Buffer.from(compressed)
  if (method === 8) return inflateRawSync(compressed)
  throw new Error(`Unsupported ZIP compression method: ${method}`)
}

function nonNegativeInt(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0
}

/**
 * Count the signing actions represented by a stored ledger entry.
 * Finalized runs use exact executedActions (+ priorAttemptActions); crashed/in-progress runs fall
 * back to max(executedActions, reservedActions) so a killed runner never leaks uncounted quota.
 */
export function effectiveLedgerActions(ledger) {
  if (!ledger || typeof ledger !== 'object') throw new Error('Invalid Windows signing ledger entry')
  const prior = nonNegativeInt(ledger.priorAttemptActions)
  const executed = nonNegativeInt(ledger.executedActions)
  const reserved = nonNegativeInt(ledger.reservedActions)
  if (ledger.status === 'in_progress') return prior + Math.max(executed, reserved)
  return prior + executed
}

/**
 * Aggregate monthly ledger artifacts across all runs and architectures.
 * Deduplicates by (runId, arch) keeping the newest attempt, and separates prior attempts of the
 * current run so overwriting this run's artifact preserves earlier attempts' counts.
 */
export function summarizeMonthlyLedgers(
  ledgers,
  { month, currentRunId = '', currentArch = 'x64', currentAttempt = 1, offset = 0 },
) {
  if (!MONTH_PATTERN.test(month)) throw new Error(`Invalid UTC month key: ${month}`)
  const byRunArch = new Map()
  for (const ledger of ledgers) {
    if (!ledger || typeof ledger !== 'object' || ledger.month !== month) continue
    const runId = String(ledger.runId ?? '').trim()
    const arch = String(ledger.arch ?? 'x64').trim()
    if (!runId) continue
    const key = `${runId}:${arch}`
    const attempt = nonNegativeInt(ledger.runAttempt) || 1
    const existing = byRunArch.get(key)
    if (
      !existing ||
      attempt > existing.attempt ||
      (attempt === existing.attempt &&
        effectiveLedgerActions(ledger) > effectiveLedgerActions(existing.ledger))
    ) {
      byRunArch.set(key, { attempt, ledger })
    }
  }

  let otherRunsUsed = 0
  let priorAttemptActions = 0
  const currentKey = currentRunId ? `${String(currentRunId)}:${currentArch}` : ''
  for (const [key, { attempt, ledger }] of byRunArch) {
    const actions = effectiveLedgerActions(ledger)
    if (currentKey && key === currentKey) {
      if (attempt < currentAttempt) priorAttemptActions = Math.max(priorAttemptActions, actions)
      else if (attempt === currentAttempt) {
        // Re-running reserve within the same attempt keeps prior attempts only.
        priorAttemptActions = Math.max(
          priorAttemptActions,
          nonNegativeInt(ledger.priorAttemptActions),
        )
      }
    } else {
      otherRunsUsed += actions
    }
  }

  const normalizedOffset = nonNegativeInt(offset)
  return {
    month,
    offset: normalizedOffset,
    otherRunsUsed,
    priorAttemptActions,
    monthBaseUsed: normalizedOffset + otherRunsUsed + priorAttemptActions,
    runCount: byRunArch.size,
  }
}

/**
 * Estimate how many fresh Azure Artifact Signing calls a run will need after reusing verified
 * cached PE binaries. Adds installer/uninstaller (and elevate.exe when absent from the app list).
 */
export async function estimatePlannedSigningActions(
  files,
  signing,
  {
    cacheDir,
    verifySignature = verifyWindowsSignatureLinux,
    requireTimestamp = true,
    installerSignCount,
  } = {},
) {
  let cachedHits = 0
  let uncachedAppFiles = 0
  let hasElevate = false
  for (const file of files) {
    const resolved = resolve(file)
    if (basename(resolved).toLowerCase() === 'elevate.exe') hasElevate = true
    if (cacheDir && isCacheableWindowsBinary(resolved)) {
      const { key, peDigest } = await signedPeCacheKey(resolved, signing)
      const cachedPath = join(resolve(cacheDir), 'entries', `${key}.bin`)
      let valid = false
      try {
        const verified = await verifySignature(cachedPath, {
          expectedPublisher: signing.publisherName,
          requireTimestamp,
        })
        valid = verified.digest === peDigest
      } catch {
        valid = false
      }
      if (valid) {
        cachedHits++
        continue
      }
    }
    uncachedAppFiles++
  }

  // NSIS packaging signs the uninstaller + installer, and may also sign elevate.exe if not already
  // present in the unpacked directory (though elevate.exe is cacheable on warm runs).
  const packagingSigns = installerSignCount ?? (hasElevate ? 2 : 3)
  return {
    cachedHits,
    uncachedAppFiles,
    packagingSigns,
    plannedActions: uncachedAppFiles + packagingSigns,
  }
}

async function atomicWriteJson(filePath, data) {
  const resolved = resolve(filePath)
  await mkdir(dirname(resolved), { recursive: true })
  const temp = join(
    dirname(resolved),
    `.${basename(resolved)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`,
  )
  await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  try {
    await rename(temp, resolved)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

export async function readBudgetFile(filePath) {
  const content = await readFile(resolve(filePath), 'utf8')
  const parsed = JSON.parse(content)
  if (!parsed || typeof parsed !== 'object' || parsed.version !== LEDGER_SCHEMA_VERSION)
    throw new Error(`Invalid Windows signing budget file: ${filePath}`)
  return parsed
}

/**
 * In-process serialized tracker backed by an atomic JSON budget file.
 * Multiple concurrent jsign workers share the same tracker instance per file path so they never
 * race past the monthly signing limit, and sequential steps (windows-jsign -> package-windows-signed)
 * share the same persisted file.
 */
const trackers = new Map()

export function openSigningBudget(
  budgetFile,
  { requireBudget = false, env = process.env, now = () => new Date() } = {},
) {
  const resolvedPath =
    typeof budgetFile === 'string' && budgetFile.trim()
      ? resolve(budgetFile.trim())
      : env.DOVO_SIGNING_BUDGET_FILE?.trim()
        ? resolve(env.DOVO_SIGNING_BUDGET_FILE.trim())
        : null
  const required = requireBudget || env.DOVO_REQUIRE_SIGNING_BUDGET === 'true'
  if (!resolvedPath) {
    if (required)
      throw new Error(
        'Missing DOVO_SIGNING_BUDGET_FILE while DOVO_REQUIRE_SIGNING_BUDGET=true; refusing to sign without monthly bucket enforcement',
      )
    return {
      enabled: false,
      acquireAction: async () => ({ index: -1 }),
      recordOutcome: async () => {},
      recordCacheReuse: async () => {},
    }
  }

  const serialized = (fn) => {
    const prev = trackers.get(resolvedPath) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    trackers.set(
      resolvedPath,
      next.catch(() => {}),
    )
    return next
  }

  return {
    enabled: true,
    filePath: resolvedPath,
    acquireAction({ file, attempt = 1 }) {
      return serialized(async () => {
        const state = await readBudgetFile(resolvedPath)
        if (isSigningMonthPaused(state.month, env)) {
          throw new WindowsSigningBudgetExceededError(
            `Windows signing is paused for ${state.month}; refusing to sign ${basename(file)} (attempt ${attempt}).`,
            { month: state.month, paused: true, file: basename(file), attempt },
          )
        }
        const usedBefore =
          nonNegativeInt(state.monthBaseUsed) + nonNegativeInt(state.executedActions)
        const limit = nonNegativeInt(state.limit) || DEFAULT_MONTHLY_SIGNING_LIMIT
        if (usedBefore + 1 > limit) {
          throw new WindowsSigningBudgetExceededError(
            `Windows signing monthly bucket exhausted for ${state.month}: ${usedBefore}/${limit} signing actions used; refusing to sign ${basename(file)} (attempt ${attempt}).`,
            { month: state.month, used: usedBefore, limit, file: basename(file), attempt },
          )
        }
        const timestamp = now().toISOString()
        const actions = Array.isArray(state.actions) ? state.actions : []
        const index = actions.length
        actions.push({
          at: timestamp,
          file: basename(file),
          attempt,
          outcome: 'pending',
        })
        const updated = {
          ...state,
          updatedAt: timestamp,
          executedActions: nonNegativeInt(state.executedActions) + 1,
          actions,
        }
        await atomicWriteJson(resolvedPath, updated)
        return {
          index,
          usedAfter: usedBefore + 1,
          limit,
          remaining: limit - (usedBefore + 1),
        }
      })
    },
    recordOutcome(index, outcome) {
      return serialized(async () => {
        const state = await readBudgetFile(resolvedPath)
        const actions = Array.isArray(state.actions) ? state.actions : []
        if (index >= 0 && index < actions.length) {
          actions[index] = { ...actions[index], outcome }
        }
        const updated = {
          ...state,
          updatedAt: now().toISOString(),
          succeededActions:
            nonNegativeInt(state.succeededActions) + (outcome === 'success' ? 1 : 0),
          failedActions: nonNegativeInt(state.failedActions) + (outcome === 'failed' ? 1 : 0),
          actions,
        }
        await atomicWriteJson(resolvedPath, updated)
      })
    },
    recordCacheReuse(_file) {
      return serialized(async () => {
        const state = await readBudgetFile(resolvedPath)
        const updated = {
          ...state,
          updatedAt: now().toISOString(),
          cachedReuses: nonNegativeInt(state.cachedReuses) + 1,
        }
        await atomicWriteJson(resolvedPath, updated)
      })
    },
  }
}

export async function finalizeBudgetFile(
  filePath,
  { status = 'completed', now = () => new Date() } = {},
) {
  const state = await readBudgetFile(filePath)
  const timestamp = now().toISOString()
  const finalStatus = state.status === 'blocked' ? 'blocked' : status
  const updated = {
    ...state,
    status: finalStatus,
    updatedAt: timestamp,
    finishedAt: timestamp,
  }
  await atomicWriteJson(filePath, updated)
  return updated
}

export function formatBudgetSummary(state) {
  const usedBefore = nonNegativeInt(state.monthBaseUsed)
  const executed = nonNegativeInt(state.executedActions)
  const succeeded = nonNegativeInt(state.succeededActions)
  const failed = nonNegativeInt(state.failedActions)
  const cached = nonNegativeInt(state.cachedReuses)
  const limit = nonNegativeInt(state.limit) || DEFAULT_MONTHLY_SIGNING_LIMIT
  const total = usedBefore + executed
  const remaining = Math.max(0, limit - total)
  return [
    `### Windows signing monthly bucket (${state.month} UTC)`,
    '',
    `- **Status:** ${state.status}`,
    `- **Used before this run:** ${usedBefore} / ${limit}`,
    `- **Signing actions this run:** ${executed} (${succeeded} succeeded, ${failed} failed/retried)`,
    `- **Verified PE cache reuses (0 signs):** ${cached}`,
    `- **Month total:** ${total} / ${limit} (${remaining} remaining)`,
    '',
  ].join('\n')
}

async function runGhApi(args, { encoding = 'utf8', env = process.env } = {}) {
  let lastError
  for (let attempt = 1; attempt <= API_RETRIES; attempt++) {
    try {
      const { stdout } = await execFileAsync('gh', ['api', ...args], {
        encoding,
        env,
        maxBuffer: 16 * 1024 * 1024,
      })
      return stdout
    } catch (error) {
      lastError = error
      const stderr = String(error?.stderr ?? error?.message ?? '')
      const retryable = /\bHTTP (?:429|5\d\d)\b|ETIMEDOUT|ECONNRESET|socket hang up/i.test(stderr)
      if (!retryable || attempt === API_RETRIES) throw error
      await new Promise((resolveDelay) => setTimeout(resolveDelay, API_BASE_DELAY_MS * attempt))
    }
  }
  throw lastError
}

export async function loadMonthlyLedgersFromGitHub({
  repo,
  month,
  arches = LEDGER_ARCHES,
  ghApi = runGhApi,
} = {}) {
  if (!repo) throw new Error('GH_REPO is required to read Windows signing budget ledgers')
  const artifacts = []
  for (const arch of arches) {
    const name = ledgerArtifactName(arch, month)
    for (let page = 1; ; page++) {
      const responseText = await ghApi([
        `repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100&page=${page}`,
      ])
      const payload = JSON.parse(responseText)
      const items = Array.isArray(payload?.artifacts) ? payload.artifacts : []
      for (const item of items) {
        if (!item || item.expired) continue
        artifacts.push(item)
      }
      if (items.length < 100) break
    }
  }

  const ledgers = []
  const queue = [...artifacts]
  const limit = Math.max(1, Math.min(DOWNLOAD_CONCURRENCY, queue.length || 1))
  const workers = Array.from({ length: limit }, async () => {
    while (queue.length) {
      const item = queue.shift()
      if (!item) break
      const zipBytes = await ghApi([`repos/${repo}/actions/artifacts/${item.id}/zip`], {
        encoding: 'buffer',
      })
      const jsonBytes = extractSingleZipFile(zipBytes)
      const parsed = JSON.parse(jsonBytes.toString('utf8'))
      if (!parsed || typeof parsed !== 'object' || parsed.version !== LEDGER_SCHEMA_VERSION)
        throw new Error(`Invalid Windows signing ledger artifact ${item.id} (${item.name})`)
      ledgers.push(parsed)
    }
  })
  await Promise.all(workers)
  return ledgers
}

export async function reserveMonthlySigningBudget({
  arch = 'x64',
  files,
  signing,
  budgetFile,
  cacheDir,
  repo,
  tag = '',
  runId = 'local',
  runAttempt = 1,
  env = process.env,
  now = () => new Date(),
  loadLedgers = loadMonthlyLedgersFromGitHub,
  verifySignature,
  requireTimestamp,
} = {}) {
  const month = utcMonthKey(now())
  const limit = parseMonthlySigningLimit(env)
  if (isSigningMonthPaused(month, env)) {
    throw new WindowsSigningBudgetExceededError(
      `Windows signing is paused for ${month}; refusing to reserve or sign any Windows binaries.`,
      { month, paused: true, limit },
    )
  }
  const offset = parseMonthSigningOffset(month, env)
  const ledgers = await loadLedgers({ repo, month })
  const summary = summarizeMonthlyLedgers(ledgers, {
    month,
    currentRunId: String(runId),
    currentArch: arch,
    currentAttempt: Number(runAttempt) || 1,
    offset,
  })
  const estimate = await estimatePlannedSigningActions(files, signing, {
    cacheDir,
    ...(verifySignature ? { verifySignature } : {}),
    ...(requireTimestamp !== undefined ? { requireTimestamp } : {}),
  })
  const timestamp = now().toISOString()
  const projected = summary.monthBaseUsed + estimate.plannedActions
  if (projected > limit) {
    const blocked = {
      version: LEDGER_SCHEMA_VERSION,
      month,
      arch,
      runId: String(runId),
      runAttempt: Number(runAttempt) || 1,
      tag,
      limit,
      status: 'blocked',
      startedAt: timestamp,
      updatedAt: timestamp,
      finishedAt: timestamp,
      monthBaseUsed: summary.monthBaseUsed,
      priorAttemptActions: summary.priorAttemptActions,
      reservedActions: 0,
      executedActions: 0,
      succeededActions: 0,
      failedActions: 0,
      cachedReuses: 0,
      plannedActions: estimate.plannedActions,
      actions: [],
    }
    throw new WindowsSigningBudgetExceededError(
      `Windows signing monthly bucket exceeded for ${month}: ${summary.monthBaseUsed}/${limit} signing actions already used, and this run needs an estimated ${estimate.plannedActions} signing actions (${estimate.uncachedAppFiles} uncached PE files + ${estimate.packagingSigns} installer/packaging signs; ${estimate.cachedHits} verified cache hits).`,
      { blocked, summary, estimate, limit },
    )
  }

  const state = {
    version: LEDGER_SCHEMA_VERSION,
    month,
    arch,
    runId: String(runId),
    runAttempt: Number(runAttempt) || 1,
    tag,
    limit,
    status: 'in_progress',
    startedAt: timestamp,
    updatedAt: timestamp,
    monthBaseUsed: summary.monthBaseUsed,
    priorAttemptActions: summary.priorAttemptActions,
    reservedActions: estimate.plannedActions,
    executedActions: 0,
    succeededActions: 0,
    failedActions: 0,
    cachedReuses: 0,
    actions: [],
  }
  await atomicWriteJson(budgetFile, state)
  return {
    state,
    summary,
    estimate,
    artifactName: ledgerArtifactName(arch, month),
    remainingBeforeRun: limit - summary.monthBaseUsed,
  }
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`)
    const eq = arg.indexOf('=')
    if (eq >= 0) {
      options[arg.slice(2, eq)] = arg.slice(eq + 1)
    } else {
      const value = rest[++index]
      if (value === undefined) throw new Error(`Missing value for ${arg}`)
      options[arg.slice(2)] = value
    }
  }
  return { command, options }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { command, options } = parseCliArgs(process.argv.slice(2))
  if (command === 'reserve') {
    const arch = options.arch || 'x64'
    const filesPath = options.files
    const budgetFile = options['budget-file'] || process.env.DOVO_SIGNING_BUDGET_FILE?.trim()
    if (!filesPath || !budgetFile)
      throw new Error(
        'Usage: windows-signing-budget.mjs reserve --arch <x64|arm64> --files <json> --budget-file <path> [--tag <tag>]',
      )
    const files = JSON.parse(await readFile(resolve(filesPath), 'utf8'))
    const signing = windowsSigningOptions()
    const cacheDir = process.env.DOVO_SIGNED_PE_CACHE?.trim() || undefined
    const repo = process.env.GH_REPO || process.env.GITHUB_REPOSITORY
    try {
      const result = await reserveMonthlySigningBudget({
        arch,
        files,
        signing,
        budgetFile,
        cacheDir,
        repo,
        tag: options.tag || '',
        runId: process.env.GITHUB_RUN_ID || 'local',
        runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT || '1'),
      })
      if (process.env.GITHUB_OUTPUT) {
        await appendFile(
          process.env.GITHUB_OUTPUT,
          [
            `month=${result.state.month}`,
            `artifact=${result.artifactName}`,
            `file=${resolve(budgetFile)}`,
            `used_before=${result.state.monthBaseUsed}`,
            `planned=${result.estimate.plannedActions}`,
            `limit=${result.state.limit}`,
            `remaining=${result.remainingBeforeRun}`,
            '',
          ].join('\n'),
        )
      }
      console.log(
        `Windows signing monthly bucket (${result.state.month}): ${result.state.monthBaseUsed}/${result.state.limit} used before run; reserved ${result.estimate.plannedActions} planned signing actions (${result.estimate.cachedHits} verified PE cache hits, ${result.remainingBeforeRun} remaining before run).`,
      )
    } catch (error) {
      if (error instanceof WindowsSigningBudgetExceededError && error.details?.blocked) {
        if (process.env.GITHUB_STEP_SUMMARY)
          await appendFile(
            process.env.GITHUB_STEP_SUMMARY,
            formatBudgetSummary(error.details.blocked),
          )
        console.error(`::error title=Windows signing monthly bucket exceeded::${error.message}`)
      }
      throw error
    }
  } else if (command === 'finalize') {
    const budgetFile = options['budget-file'] || process.env.DOVO_SIGNING_BUDGET_FILE?.trim()
    if (!budgetFile)
      throw new Error(
        'Usage: windows-signing-budget.mjs finalize --budget-file <path> --status <completed|failed>',
      )
    const status = options.status === 'failed' ? 'failed' : 'completed'
    const updated = await finalizeBudgetFile(budgetFile, { status })
    const summaryMarkdown = formatBudgetSummary(updated)
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown)
    console.log(
      `Windows signing monthly bucket finalized (${updated.month}): ${updated.monthBaseUsed + updated.executedActions}/${updated.limit} total (${updated.executedActions} actions this run: ${updated.succeededActions} succeeded, ${updated.failedActions} failed/retried; ${updated.cachedReuses} cache reuses).`,
    )
  } else if (command === 'paused') {
    const month = options.month || utcMonthKey()
    process.stdout.write(String(isSigningMonthPaused(month)))
  } else {
    throw new Error('Usage: windows-signing-budget.mjs <reserve|finalize|paused> ...')
  }
}
