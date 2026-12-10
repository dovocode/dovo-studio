import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import {
  DEFAULT_MONTHLY_SIGNING_LIMIT,
  DEFAULT_PAUSED_SIGNING_MONTHS,
  WindowsSigningBudgetExceededError,
  effectiveLedgerActions,
  estimatePlannedSigningActions,
  extractSingleZipFile,
  finalizeBudgetFile,
  formatBudgetSummary,
  isSigningMonthPaused,
  ledgerArtifactName,
  loadMonthlyLedgersFromGitHub,
  openSigningBudget,
  parseMonthSigningOffset,
  parseMonthlySigningLimit,
  parsePausedSigningMonths,
  readBudgetFile,
  reserveMonthlySigningBudget,
  summarizeMonthlyLedgers,
  utcMonthKey,
} from './windows-signing-budget.mjs'
import { signFileWithJsign, signFilesWithJsign } from './windows-jsign.mjs'
import { computePeAuthenticodeDigest } from './verify-windows-signature.mjs'
import { windowsSigningOptions } from './windows-signing.mjs'

const require = createRequire(import.meta.url)
const samplePePath = join(
  dirname(
    require.resolve('better-sqlite3/package.json', {
      paths: [join(process.cwd(), 'packages/runtime')],
    }),
  ),
  'prebuilds/win32-x64.node',
)

const signing = windowsSigningOptions({
  AZURE_SIGNING_ENDPOINT: 'https://weu.codesigning.azure.net/',
  AZURE_SIGNING_ACCOUNT: 'studio',
  AZURE_SIGNING_PROFILE: 'public',
  AZURE_SIGNING_PUBLISHER: 'Verified Publisher',
})

/** Build a valid single-file ZIP buffer (optionally using streaming data-descriptor flag bit 3). */
function buildZip(filename, content, { deflate = true, streaming = false } = {}) {
  const nameBytes = Buffer.from(filename, 'utf8')
  const rawBytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  const compressed = deflate ? deflateRawSync(rawBytes) : rawBytes
  const method = deflate ? 8 : 0
  const flags = streaming ? 0x08 : 0x00

  const localHeader = Buffer.alloc(30 + nameBytes.length)
  localHeader.writeUInt32LE(0x04034b50, 0)
  localHeader.writeUInt16LE(20, 4)
  localHeader.writeUInt16LE(flags, 6)
  localHeader.writeUInt16LE(method, 8)
  localHeader.writeUInt32LE(streaming ? 0 : compressed.length, 18)
  localHeader.writeUInt32LE(streaming ? 0 : rawBytes.length, 22)
  localHeader.writeUInt16LE(nameBytes.length, 26)
  nameBytes.copy(localHeader, 30)

  const descriptor = streaming ? Buffer.alloc(16) : Buffer.alloc(0)
  if (streaming) {
    descriptor.writeUInt32LE(0x08074b50, 0)
    descriptor.writeUInt32LE(compressed.length, 8)
    descriptor.writeUInt32LE(rawBytes.length, 12)
  }

  const centralOffset = localHeader.length + compressed.length + descriptor.length
  const centralHeader = Buffer.alloc(46 + nameBytes.length)
  centralHeader.writeUInt32LE(0x02014b50, 0)
  centralHeader.writeUInt16LE(20, 4)
  centralHeader.writeUInt16LE(20, 6)
  centralHeader.writeUInt16LE(flags, 8)
  centralHeader.writeUInt16LE(method, 10)
  centralHeader.writeUInt32LE(compressed.length, 20)
  centralHeader.writeUInt32LE(rawBytes.length, 24)
  centralHeader.writeUInt16LE(nameBytes.length, 28)
  centralHeader.writeUInt32LE(0, 42)
  nameBytes.copy(centralHeader, 46)

  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(centralHeader.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)

  return Buffer.concat([localHeader, compressed, descriptor, centralHeader, eocd])
}

await test('month keys, limits, offsets, and artifact names validate inputs cleanly', () => {
  assert.equal(utcMonthKey(new Date('2026-12-31T23:59:59Z')), '2026-12')
  assert.equal(utcMonthKey(new Date('2027-01-01T00:00:00Z')), '2027-01')
  assert.equal(ledgerArtifactName('x64', '2026-12'), 'windows-signing-ledger-x64-2026-12')
  assert.throws(() => ledgerArtifactName('ia32', '2026-12'))
  assert.throws(() => ledgerArtifactName('x64', '2026-13'))

  assert.equal(parseMonthlySigningLimit({}), DEFAULT_MONTHLY_SIGNING_LIMIT)
  assert.equal(parseMonthlySigningLimit({ WINDOWS_SIGNING_MONTHLY_LIMIT: '5000' }), 5000)
  assert.equal(parseMonthlySigningLimit({ WINDOWS_SIGNING_MONTHLY_LIMIT: '2500' }), 2500)
  assert.throws(() => parseMonthlySigningLimit({ WINDOWS_SIGNING_MONTHLY_LIMIT: '0' }))
  assert.throws(() => parseMonthlySigningLimit({ WINDOWS_SIGNING_MONTHLY_LIMIT: '-5' }))
  assert.throws(() => parseMonthlySigningLimit({ WINDOWS_SIGNING_MONTHLY_LIMIT: '5000.5' }))

  assert.equal(parseMonthSigningOffset('2026-12', {}), 0)
  assert.equal(
    parseMonthSigningOffset('2026-12', { WINDOWS_SIGNING_MONTH_OFFSET: '2026-12:125' }),
    125,
  )
  assert.equal(
    parseMonthSigningOffset('2027-01', { WINDOWS_SIGNING_MONTH_OFFSET: '2026-12:125' }),
    0,
    'Prior month offset resets automatically on month rollover',
  )
  assert.equal(
    parseMonthSigningOffset('2026-12', {
      WINDOWS_SIGNING_MONTH_OFFSET: '2026-11:900, 2026-12:125',
    }),
    125,
  )
  assert.throws(() =>
    parseMonthSigningOffset('2026-12', { WINDOWS_SIGNING_MONTH_OFFSET: 'bad-format' }),
  )

  assert.deepEqual(DEFAULT_PAUSED_SIGNING_MONTHS, ['2026-12'])
  assert.deepEqual(parsePausedSigningMonths({}), ['2026-12'])
  assert.equal(isSigningMonthPaused('2026-12', {}), true)
  assert.equal(isSigningMonthPaused('2027-01', {}), false)
  assert.equal(isSigningMonthPaused('2026-12', { WINDOWS_SIGNING_PAUSED_MONTHS: 'none' }), false)
  assert.equal(
    isSigningMonthPaused('2027-02', { WINDOWS_SIGNING_PAUSED_MONTHS: '2026-12, 2027-02' }),
    true,
  )
  assert.throws(() => parsePausedSigningMonths({ WINDOWS_SIGNING_PAUSED_MONTHS: 'invalid' }))
})

await test('extractSingleZipFile reads stored, deflated, and streaming data-descriptor ZIPs', () => {
  const payload = JSON.stringify({ version: 1, month: '2026-12', executedActions: 43 })
  for (const options of [
    { deflate: false, streaming: false },
    { deflate: true, streaming: false },
    { deflate: true, streaming: true },
  ]) {
    const zip = buildZip('windows-signing-budget.json', payload, options)
    assert.equal(extractSingleZipFile(zip).toString('utf8'), payload)
  }
  assert.throws(() => extractSingleZipFile(Buffer.from('not-a-zip')), /Invalid ZIP/)
})

await test('monthly ledger aggregation counts finalized runs, crash-reserved runs, re-run attempts, and multi-arch runs', () => {
  assert.equal(
    effectiveLedgerActions({ status: 'completed', executedActions: 3, reservedActions: 43 }),
    3,
  )
  assert.equal(
    effectiveLedgerActions({ status: 'failed', executedActions: 12, reservedActions: 43 }),
    12,
  )
  assert.equal(
    effectiveLedgerActions({ status: 'in_progress', executedActions: 0, reservedActions: 43 }),
    43,
    'Unfinalized crashed run falls back to its reserved count',
  )
  assert.equal(
    effectiveLedgerActions({
      status: 'completed',
      priorAttemptActions: 15,
      executedActions: 3,
      reservedActions: 3,
    }),
    18,
  )

  const summary = summarizeMonthlyLedgers(
    [
      // Other month ignored
      {
        month: '2026-11',
        arch: 'x64',
        runId: '1',
        runAttempt: 1,
        status: 'completed',
        executedActions: 4000,
      },
      // Completed x64 run
      {
        month: '2026-12',
        arch: 'x64',
        runId: '10',
        runAttempt: 1,
        status: 'completed',
        executedActions: 43,
        reservedActions: 43,
      },
      // Crashed run that never finalized
      {
        month: '2026-12',
        arch: 'x64',
        runId: '11',
        runAttempt: 1,
        status: 'in_progress',
        executedActions: 0,
        reservedActions: 5,
      },
      // Separate arm64 run shares the same monthly bucket
      {
        month: '2026-12',
        arch: 'arm64',
        runId: '10',
        runAttempt: 1,
        status: 'completed',
        executedActions: 4,
        reservedActions: 4,
      },
      // Earlier attempt of current run (run 12 attempt 1 failed after 2 signs)
      {
        month: '2026-12',
        arch: 'x64',
        runId: '12',
        runAttempt: 1,
        status: 'failed',
        executedActions: 2,
        reservedActions: 3,
      },
    ],
    {
      month: '2026-12',
      currentRunId: '12',
      currentArch: 'x64',
      currentAttempt: 2,
      offset: 100,
    },
  )
  assert.equal(summary.otherRunsUsed, 43 + 5 + 4)
  assert.equal(summary.priorAttemptActions, 2)
  assert.equal(summary.monthBaseUsed, 100 + 52 + 2)
})

await test('loadMonthlyLedgersFromGitHub paginates, skips expired artifacts, and extracts streaming ZIP ledgers', async () => {
  const ledgerA = {
    version: 1,
    month: '2026-12',
    arch: 'x64',
    runId: '100',
    runAttempt: 1,
    status: 'completed',
    executedActions: 41,
  }
  const ledgerB = {
    version: 1,
    month: '2026-12',
    arch: 'arm64',
    runId: '100',
    runAttempt: 1,
    status: 'completed',
    executedActions: 3,
  }
  const zipA = buildZip('budget.json', JSON.stringify(ledgerA), { deflate: true, streaming: true })
  const zipB = buildZip('budget.json', JSON.stringify(ledgerB), { deflate: true, streaming: true })

  const ghApi = async (args) => {
    const endpoint = args[0]
    if (endpoint.includes('windows-signing-ledger-x64-2026-12')) {
      return JSON.stringify({
        artifacts: [
          { id: 1, name: 'windows-signing-ledger-x64-2026-12', expired: false },
          { id: 2, name: 'windows-signing-ledger-x64-2026-12', expired: true },
        ],
      })
    }
    if (endpoint.includes('windows-signing-ledger-arm64-2026-12')) {
      return JSON.stringify({
        artifacts: [{ id: 3, name: 'windows-signing-ledger-arm64-2026-12', expired: false }],
      })
    }
    if (endpoint.endsWith('/artifacts/1/zip')) return zipA
    if (endpoint.endsWith('/artifacts/3/zip')) return zipB
    throw new Error(`Unexpected API call: ${endpoint}`)
  }

  const ledgers = await loadMonthlyLedgersFromGitHub({
    repo: 'dovocode/dovo-studio',
    month: '2026-12',
    ghApi,
  })
  assert.equal(ledgers.length, 2)
  assert.deepEqual(
    ledgers.map((entry) => entry.executedActions).sort((a, b) => a - b),
    [3, 41],
  )
})

await test('pre-flight reservation blocks before signing when projected actions exceed 5000, and accounts for verified PE cache hits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-budget-reserve-'))
  try {
    const cacheDir = join(directory, 'cache')
    const budgetFile = join(directory, 'budget.json')
    const addon = join(directory, 'better_sqlite3.node')
    const appExe = join(directory, 'Dovo Studio (Nightly).exe')
    await copyFile(samplePePath, addon)
    await copyFile(samplePePath, appExe)

    // Cold cache: 2 uncached app PEs + 3 packaging signs (elevate + uninstaller + installer) = 5 planned.
    const cold = await estimatePlannedSigningActions([addon, appExe], signing, { cacheDir })
    assert.deepEqual(cold, {
      cachedHits: 0,
      uncachedAppFiles: 2,
      packagingSigns: 3,
      plannedActions: 5,
    })

    // Month already at 4996 / 5000 -> cold run needing 5 is blocked BEFORE Azure OIDC / jsign!
    await assert.rejects(
      reserveMonthlySigningBudget({
        arch: 'x64',
        files: [addon, appExe],
        signing,
        budgetFile,
        cacheDir,
        repo: 'dovocode/dovo-studio',
        runId: '200',
        env: { WINDOWS_SIGNING_PAUSED_MONTHS: 'none' },
        now: () => new Date('2026-12-10T02:17:00Z'),
        loadLedgers: async () => [
          {
            version: 1,
            month: '2026-12',
            arch: 'x64',
            runId: '199',
            runAttempt: 1,
            status: 'completed',
            executedActions: 4996,
          },
        ],
      }),
      (error) => error instanceof WindowsSigningBudgetExceededError,
    )
    await assert.rejects(readFile(budgetFile), { code: 'ENOENT' })

    // Paused month (default 2026-12) refuses BEFORE querying GitHub artifacts or reserving quota!
    let queriedArtifacts = false
    await assert.rejects(
      reserveMonthlySigningBudget({
        arch: 'x64',
        files: [addon, appExe],
        signing,
        budgetFile,
        cacheDir,
        repo: 'dovocode/dovo-studio',
        runId: '200',
        env: {},
        now: () => new Date('2026-12-10T02:17:00Z'),
        loadLedgers: async () => {
          queriedArtifacts = true
          return []
        },
      }),
      /Windows signing is paused for 2026-12/,
    )
    assert.equal(queriedArtifacts, false)

    // Warm cache where addon is verified cached: 1 uncached app PE + 3 packaging = 4 planned -> 4996 + 4 = 5000 allowed!
    const marker = Buffer.from('MOCK_SIGNED')
    const verifySignature = async (filePath, { expectedPublisher }) => {
      const bytes = await readFile(filePath)
      if (!bytes.subarray(-marker.length).equals(marker)) throw new Error('missing marker')
      return {
        digest: computePeAuthenticodeDigest(bytes.subarray(0, bytes.length - marker.length)),
        publisher: expectedPublisher,
      }
    }
    const { storeSignedPeInCache, signedPeCacheKey } = await import('./windows-signing-cache.mjs')
    const cacheEntry = await signedPeCacheKey(addon, signing)
    const signedCopy = join(directory, 'addon-signed.node')
    await writeFile(signedCopy, Buffer.concat([await readFile(addon), marker]))
    await storeSignedPeInCache(signedCopy, cacheEntry, signing, { cacheDir, verifySignature })

    const reserved = await reserveMonthlySigningBudget({
      arch: 'x64',
      files: [addon, appExe],
      signing,
      budgetFile,
      cacheDir,
      repo: 'dovocode/dovo-studio',
      runId: '201',
      env: { WINDOWS_SIGNING_PAUSED_MONTHS: 'none' },
      now: () => new Date('2026-12-10T02:17:00Z'),
      loadLedgers: async () => [
        {
          version: 1,
          month: '2026-12',
          arch: 'x64',
          runId: '199',
          runAttempt: 1,
          status: 'completed',
          executedActions: 4996,
        },
      ],
      verifySignature,
    })
    assert.equal(reserved.estimate.cachedHits, 1)
    assert.equal(reserved.estimate.plannedActions, 4)
    assert.equal(reserved.state.status, 'in_progress')
    assert.equal(reserved.state.monthBaseUsed, 4996)
    assert.equal(reserved.state.reservedActions, 4)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await test('every individual jsign invocation (including retries, across concurrent workers, excluding cache hits) counts and hard-stops at 5000', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-budget-enforce-'))
  try {
    const cacheDir = join(directory, 'cache')
    const budgetFile = join(directory, 'budget.json')
    const cachedAddon = join(directory, 'cached.node')
    const appExe = join(directory, 'Dovo Studio (Nightly).exe')
    const dll1 = join(directory, 'a.dll')
    const dll2 = join(directory, 'b.dll')
    const dll3 = join(directory, 'c.dll')
    for (const file of [cachedAddon, appExe, dll1, dll2, dll3]) await copyFile(samplePePath, file)

    const marker = Buffer.from('MOCK_SIGNED_OK')
    const verifySignature = async (filePath, { expectedPublisher }) => {
      const bytes = await readFile(filePath)
      if (!bytes.subarray(-marker.length).equals(marker)) throw new Error('missing marker')
      return {
        digest: computePeAuthenticodeDigest(bytes.subarray(0, bytes.length - marker.length)),
        publisher: expectedPublisher,
      }
    }
    const { storeSignedPeInCache, signedPeCacheKey } = await import('./windows-signing-cache.mjs')
    const cacheEntry = await signedPeCacheKey(cachedAddon, signing)
    const signedCopy = join(directory, 'cached-signed.node')
    await writeFile(signedCopy, Buffer.concat([await readFile(cachedAddon), marker]))
    await storeSignedPeInCache(signedCopy, cacheEntry, signing, { cacheDir, verifySignature })

    // Seed budget at 4997 / 5000 (3 actions remaining).
    await writeFile(
      budgetFile,
      JSON.stringify({
        version: 1,
        month: '2026-12',
        arch: 'x64',
        runId: '300',
        runAttempt: 1,
        limit: 5000,
        status: 'in_progress',
        startedAt: '2026-12-10T02:17:00Z',
        updatedAt: '2026-12-10T02:17:00Z',
        monthBaseUsed: 4997,
        priorAttemptActions: 0,
        reservedActions: 3,
        executedActions: 0,
        succeededActions: 0,
        failedActions: 0,
        cachedReuses: 0,
        actions: [],
      }),
    )

    // 1) cachedAddon hits cache -> 0 signing actions!
    // 2) appExe fails once transiently, then succeeds on retry -> 2 signing actions (4998, 4999)!
    // 3) dll1 succeeds -> 1 signing action (5000)!
    // 4) dll2 & dll3 attempt to sign -> MUST BE REFUSED BEFORE SPAWNING jsign!
    let jsignSpawns = 0
    let appAttempts = 0
    const spawnProcess = async (_command, args) => {
      jsignSpawns++
      const targetCopy = args.at(-1)
      if (targetCopy.includes('Dovo Studio')) {
        appAttempts++
        if (appAttempts === 1) return { exitCode: 1, stderr: 'InternalError - transient failure' }
      }
      const bytes = await readFile(targetCopy)
      await writeFile(targetCopy, Buffer.concat([bytes, marker]))
      return { exitCode: 0, stderr: '' }
    }

    // Sequential test of cache hit + retry accounting
    const hit = await signFileWithJsign(cachedAddon, signing, {
      command: '/tmp/fake-jsign',
      env: { AZURE_SIGNING_ACCESS_TOKEN: 'token', WINDOWS_SIGNING_PAUSED_MONTHS: 'none' },
      cacheDir,
      verifySignature,
      budgetFile,
      spawnProcess,
      baseDelayMs: 1,
    })
    assert.deepEqual(hit, { cached: true })
    assert.equal(jsignSpawns, 0)

    await signFileWithJsign(appExe, signing, {
      command: '/tmp/fake-jsign',
      env: { AZURE_SIGNING_ACCESS_TOKEN: 'token', WINDOWS_SIGNING_PAUSED_MONTHS: 'none' },
      cacheDir,
      verifySignature,
      budgetFile,
      spawnProcess,
      baseDelayMs: 1,
    })
    assert.equal(jsignSpawns, 2, 'Initial failed attempt and retry both count as signing actions')

    // Concurrent workers with only 1 action left in the 5000 bucket: exactly 1 succeeds, rest rejected BEFORE spawn!
    await assert.rejects(
      signFilesWithJsign([dll1, dll2, dll3], signing, {
        concurrency: 3,
        command: '/tmp/fake-jsign',
        env: { AZURE_SIGNING_ACCESS_TOKEN: 'token', WINDOWS_SIGNING_PAUSED_MONTHS: 'none' },
        cacheDir: false,
        budgetFile,
        spawnProcess,
        baseDelayMs: 1,
      }),
      (error) => error instanceof WindowsSigningBudgetExceededError,
    )
    assert.equal(jsignSpawns, 3, 'Never spawns jsign once 5000/5000 actions are consumed')

    // Paused month (default 2026-12) also blocks acquireAction directly before spawning jsign.
    await assert.rejects(
      signFileWithJsign(dll2, signing, {
        command: '/tmp/fake-jsign',
        env: { AZURE_SIGNING_ACCESS_TOKEN: 'token' },
        cacheDir: false,
        budgetFile,
        spawnProcess,
        baseDelayMs: 1,
      }),
      /Windows signing is paused for 2026-12/,
    )
    assert.equal(jsignSpawns, 3)

    const finalized = await finalizeBudgetFile(budgetFile, { status: 'failed' })
    assert.equal(finalized.status, 'failed')
    assert.equal(finalized.executedActions, 3)
    assert.equal(finalized.succeededActions, 2)
    assert.equal(finalized.failedActions, 1)
    assert.equal(finalized.cachedReuses, 1)
    assert.equal(finalized.monthBaseUsed + finalized.executedActions, 5000)

    const summaryText = formatBudgetSummary(finalized)
    assert.match(summaryText, /5000 \/ 5000 \(0 remaining\)/)
    assert.match(summaryText, /3 \(2 succeeded, 1 failed\/retried\)/)
    assert.match(summaryText, /cache reuses \(0 signs\):\*\* 1/)
    assert.equal((await readBudgetFile(budgetFile)).status, 'failed')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

await test('DOVO_REQUIRE_SIGNING_BUDGET=true refuses to sign when budget file is absent', () => {
  assert.throws(
    () => openSigningBudget(undefined, { env: { DOVO_REQUIRE_SIGNING_BUDGET: 'true' } }),
    /Missing DOVO_SIGNING_BUDGET_FILE/,
  )
})
