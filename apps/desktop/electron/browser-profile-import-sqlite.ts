import { constants } from 'node:fs'
import { chmod, lstat, mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { browserWebLink } from '@dovo/protocol'
import { visitLimit } from '@dovo/studio-core/shared-browser-tabs'

export const MAX_CHROME_HISTORY_SQLITE_BYTES = 64 * 1024 * 1024
export const MAX_SQLITE_ROWS_SCANNED = 50_000
export const CHROME_HISTORY_LIMIT = visitLimit

const SQLITE_HEADER_MAGIC = Buffer.from('SQLite format 3\0', 'ascii')
const MIN_SQLITE_HEADER_BYTES = 100
const SNAPSHOT_CHUNK_BYTES = 256 * 1024
const CHROME_WEBKIT_EPOCH_OFFSET_USEC = 11_644_473_600_000_000n

export const SECRET_SQLITE_ERROR =
  'This SQLite file appears to contain credentials, cookies, or secret browser data and was not imported.'

const BLOCKED_SQLITE_TABLES = new Set([
  'logins',
  'insecure_credentials',
  'compromised_credentials',
  'password_notes',
  'cookies',
  'autofill',
  'autofill_profiles',
  'autofill_profile_names',
  'autofill_profile_emails',
  'autofill_profile_phones',
  'contact_info',
  'server_addresses',
  'credit_cards',
  'masked_credit_cards',
  'unmasked_credit_cards',
  'server_card_metadata',
  'local_stored_cvc',
  'server_stored_cvc',
  'ibans',
  'local_ibans',
  'payments_customer_data',
  'token_service',
  'trust_tokens',
  'webauthn_credentials',
])

export type ChromeProfileHistoryEntry = {
  url: string
  title: string
  visitedAt?: number
}

export type ChromeHistorySqliteResult = {
  history: ChromeProfileHistoryEntry[]
  skipped: number
  warnings: string[]
  bytesRead: number
}

export type ChromeHistorySqliteOptions = {
  now?: number
  maxBytes?: number
  maxRowsScanned?: number
  historyLimit?: number
  tempRoot?: string
}

/**
 * Convert a Chrome SQLite timestamp (`BigInt` WebKit microseconds since 1601-01-01 UTC,
 * or Unix microseconds/milliseconds/seconds) into Unix epoch milliseconds without losing
 * precision above `Number.MAX_SAFE_INTEGER`.
 */
export function parseChromeSqliteTimestamp(value: unknown, now = Date.now()): number | undefined {
  const maxAllowed = BigInt(Math.floor(now + 365 * 86_400_000))
  let numeric: bigint | undefined
  if (typeof value === 'bigint') {
    numeric = value
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    numeric = BigInt(Math.trunc(value))
  } else if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      numeric = BigInt(trimmed)
    }
  }
  if (numeric === undefined || numeric <= 0n) return undefined

  let ms: bigint
  if (numeric >= CHROME_WEBKIT_EPOCH_OFFSET_USEC) {
    ms = (numeric - CHROME_WEBKIT_EPOCH_OFFSET_USEC) / 1000n
  } else if (numeric >= 100_000_000_000_000n) {
    ms = numeric / 1000n
  } else if (numeric >= 100_000_000_000n) {
    ms = numeric
  } else if (numeric >= 100_000_000n) {
    ms = numeric * 1000n
  } else {
    return undefined
  }
  if (ms <= 0n || ms > maxAllowed) return undefined
  return Number(ms)
}

function formatSizeLimit(bytes: number): string {
  const mb = Math.max(1, Math.round(bytes / (1024 * 1024)))
  return `${mb} MB`
}

async function copyRegularSqliteToSnapshot(
  sourcePath: string,
  tempDir: string,
  maxBytes: number,
): Promise<{ snapshotPath: string; bytesRead: number }> {
  const entryStat = await lstat(sourcePath)
  if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
    throw new Error('Choose a regular Chrome History file (symlinks and folders are not allowed).')
  }
  if (entryStat.size < MIN_SQLITE_HEADER_BYTES) {
    throw new Error('This file is too small to be a Chrome History SQLite database.')
  }
  if (entryStat.size > maxBytes) {
    throw new Error(`Choose a Chrome History file up to ${formatSizeLimit(maxBytes)}.`)
  }

  const openFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  const sourceHandle = await open(sourcePath, openFlags)
  const snapshotPath = join(tempDir, 'history-snapshot.sqlite')
  let destHandle: Awaited<ReturnType<typeof open>> | undefined

  try {
    const fdStat = await sourceHandle.stat()
    if (!fdStat.isFile()) {
      throw new Error('Choose a regular Chrome History file.')
    }
    if (fdStat.size < MIN_SQLITE_HEADER_BYTES) {
      throw new Error('This file is too small to be a Chrome History SQLite database.')
    }
    if (fdStat.size > maxBytes) {
      throw new Error(`Choose a Chrome History file up to ${formatSizeLimit(maxBytes)}.`)
    }

    const buffer = Buffer.allocUnsafe(SNAPSHOT_CHUNK_BYTES)
    let totalBytes = 0
    let headerChecked = false

    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      totalBytes += bytesRead
      if (totalBytes > maxBytes) {
        throw new Error(`Choose a Chrome History file up to ${formatSizeLimit(maxBytes)}.`)
      }
      if (!headerChecked) {
        if (
          bytesRead < SQLITE_HEADER_MAGIC.length ||
          !buffer.subarray(0, SQLITE_HEADER_MAGIC.length).equals(SQLITE_HEADER_MAGIC)
        ) {
          throw new Error('This file is not a valid SQLite database.')
        }
        headerChecked = true
        destHandle = await open(
          snapshotPath,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
          0o600,
        )
      }
      let written = 0
      while (written < bytesRead) {
        const result = await destHandle!.write(buffer, written, bytesRead - written)
        written += result.bytesWritten
      }
    }

    if (!headerChecked || totalBytes < MIN_SQLITE_HEADER_BYTES) {
      throw new Error('This file is too small to be a Chrome History SQLite database.')
    }

    return { snapshotPath, bytesRead: totalBytes }
  } finally {
    await Promise.allSettled([sourceHandle.close(), destHandle?.close()])
  }
}

function readChromeHistorySnapshot(
  snapshotPath: string,
  options: { now: number; maxRowsScanned: number; historyLimit: number },
): Omit<ChromeHistorySqliteResult, 'bytesRead'> {
  const snapshotUrl = pathToFileURL(snapshotPath)
  snapshotUrl.searchParams.set('immutable', '1')

  const db = new DatabaseSync(snapshotUrl, {
    readOnly: true,
    allowExtension: false,
    defensive: true,
    readBigInts: true,
    limits: {
      attach: 0,
      sqlLength: 16_384,
      exprDepth: 100,
    },
  })

  try {
    db.exec('PRAGMA query_only = ON;')
    db.exec('PRAGMA trusted_schema = OFF;')

    const masterRows = db.prepare('SELECT type, name, sql FROM sqlite_master').all() as Array<{
      type: unknown
      name: unknown
      sql: unknown
    }>

    let urlsTableFound = false
    for (const row of masterRows) {
      const name = typeof row.name === 'string' ? row.name.toLowerCase() : ''
      const type = typeof row.type === 'string' ? row.type.toLowerCase() : ''
      const sql = typeof row.sql === 'string' ? row.sql : ''
      if (BLOCKED_SQLITE_TABLES.has(name)) {
        throw new Error(SECRET_SQLITE_ERROR)
      }
      if (type === 'table' && name === 'urls') {
        if (/^\s*create\s+virtual\s+table\b/i.test(sql)) {
          throw new Error('This SQLite file is not a recognized Chrome History database.')
        }
        urlsTableFound = true
      }
    }

    if (!urlsTableFound) {
      throw new Error('This SQLite file does not contain a Chrome History urls table.')
    }

    const columns = db.prepare('PRAGMA table_info("urls")').all() as Array<{ name: unknown }>
    const columnNames = new Set(
      columns
        .map((column) => (typeof column.name === 'string' ? column.name.toLowerCase() : ''))
        .filter(Boolean),
    )

    if (!columnNames.has('url')) {
      throw new Error('This SQLite file does not contain a valid Chrome History urls table.')
    }

    const titleExpr = columnNames.has('title') ? '"title"' : "''"
    const timeExpr = columnNames.has('last_visit_time') ? '"last_visit_time"' : '0'
    const whereClause = columnNames.has('hidden') ? 'WHERE COALESCE("hidden", 0) = 0' : ''
    const orderClause = columnNames.has('last_visit_time') ? 'ORDER BY "last_visit_time" DESC' : ''

    const stmt = db.prepare(
      `SELECT "url" AS url, ${titleExpr} AS title, ${timeExpr} AS last_visit_time FROM "urls" ${whereClause} ${orderClause} LIMIT ?`,
    )

    const byUrl = new Map<string, ChromeProfileHistoryEntry>()
    let skipped = 0
    let scanned = 0
    let hitRowScanLimit = false

    for (const raw of stmt.iterate(options.maxRowsScanned + 1) as Iterable<{
      url: unknown
      title: unknown
      last_visit_time: unknown
    }>) {
      scanned++
      if (scanned > options.maxRowsScanned) {
        hitRowScanLimit = true
        break
      }
      const rawUrl = typeof raw.url === 'string' ? raw.url : ''
      const rawTitle = typeof raw.title === 'string' ? raw.title : ''
      const link = browserWebLink({ url: rawUrl, title: rawTitle })
      if (!link) {
        skipped++
        continue
      }
      const visitedAt = parseChromeSqliteTimestamp(raw.last_visit_time, options.now)
      const existing = byUrl.get(link.url)
      if (!existing) {
        byUrl.set(link.url, {
          url: link.url,
          title: link.title,
          ...(visitedAt !== undefined ? { visitedAt } : {}),
        })
      } else if ((visitedAt ?? 0) > (existing.visitedAt ?? 0)) {
        byUrl.set(link.url, {
          url: link.url,
          title: rawTitle.trim() ? link.title : existing.title,
          ...(visitedAt !== undefined ? { visitedAt } : {}),
        })
      }
    }

    const sorted = [...byUrl.values()].sort((a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0))
    const omitted = Math.max(0, sorted.length - options.historyLimit)
    const history = sorted.slice(0, options.historyLimit)

    const warnings: string[] = []
    if (omitted > 0) {
      warnings.push(
        `Kept the ${options.historyLimit} most recent unique history visits (${omitted} older entries omitted).`,
      )
    } else if (hitRowScanLimit) {
      warnings.push(
        `Scanned the ${options.maxRowsScanned.toLocaleString()} most recent Chrome history rows; older rows were omitted.`,
      )
    }

    return { history, skipped, warnings }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === SECRET_SQLITE_ERROR ||
        error.message.includes('Chrome History') ||
        error.message.includes('SQLite file'))
    ) {
      throw error
    }
    throw new Error('Could not read Chrome History SQLite database (the file may be corrupted).', {
      cause: error,
    })
  } finally {
    db.close()
  }
}

/**
 * Copy a user-selected Chrome `History` SQLite file into an isolated private temporary snapshot,
 * open it read-only (`immutable=1`, `defensive=true`, `allowExtension=false`, `readBigInts=true`),
 * extract only public HTTP(S) `urls` rows, and delete the snapshot before returning.
 */
export async function importChromeHistorySqliteFile(
  filePath: string,
  options: ChromeHistorySqliteOptions = {},
): Promise<ChromeHistorySqliteResult> {
  const now = options.now ?? Date.now()
  const maxBytes = options.maxBytes ?? MAX_CHROME_HISTORY_SQLITE_BYTES
  const maxRowsScanned = options.maxRowsScanned ?? MAX_SQLITE_ROWS_SCANNED
  const historyLimit = options.historyLimit ?? CHROME_HISTORY_LIMIT
  const tempDir = await mkdtemp(join(options.tempRoot ?? tmpdir(), 'dovo-chrome-import-'))
  try {
    await chmod(tempDir, 0o700).catch(() => {})
    const { snapshotPath, bytesRead } = await copyRegularSqliteToSnapshot(
      filePath,
      tempDir,
      maxBytes,
    )
    const parsed = readChromeHistorySnapshot(snapshotPath, {
      now,
      maxRowsScanned,
      historyLimit,
    })
    return { ...parsed, bytesRead }
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}
