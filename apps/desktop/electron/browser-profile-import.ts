import {
  dialog,
  type BrowserWindow,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
} from 'electron'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import type { BrowserLink } from '@dovo/protocol'
import {
  CHROME_SNSS_TAB_LIMIT,
  MAX_SNSS_COMMANDS,
  parseChromeSnssBuffer,
  type ChromeProfileTabEntry,
} from './browser-profile-import-snss.js'
import {
  CHROME_HISTORY_LIMIT,
  importChromeHistorySqliteFile,
  MAX_CHROME_HISTORY_SQLITE_BYTES,
  MAX_SQLITE_ROWS_SCANNED,
  type ChromeProfileHistoryEntry,
} from './browser-profile-import-sqlite.js'

export {
  CHROME_HISTORY_LIMIT,
  CHROME_SNSS_TAB_LIMIT as CHROME_TAB_LIMIT,
  MAX_CHROME_HISTORY_SQLITE_BYTES,
  MAX_SNSS_COMMANDS,
  MAX_SQLITE_ROWS_SCANNED,
  parseChromeSnssBuffer,
  type ChromeProfileHistoryEntry,
  type ChromeProfileTabEntry,
}

export const MAX_CHROME_PROFILE_FILES = 8
export const MAX_CHROME_SESSION_SNSS_BYTES = 16 * 1024 * 1024
export const MAX_CHROME_IMPORT_BATCH_BYTES = 128 * 1024 * 1024

export type ChromeProfileImportSourceKind =
  | 'chrome-history-sqlite'
  | 'chrome-session-snss'
  | 'chrome-tabs-snss'

/**
 * Result returned by desktop main-process Chrome profile import.
 * Matches `BrowserMigrationImport` field-for-field (with `bookmarks` always empty)
 * plus `canceled` so the caller can distinguish dialog cancellation from an empty import.
 */
export type ChromeProfileImportResult = {
  canceled: boolean
  sources: ChromeProfileImportSourceKind[]
  bookmarks: BrowserLink[]
  history: ChromeProfileHistoryEntry[]
  tabs: ChromeProfileTabEntry[]
  skipped: {
    bookmarks: number
    history: number
    tabs: number
  }
  warnings: string[]
}

export type ChromeProfileImportOptions = {
  now?: number
  maxFiles?: number
  maxHistoryBytes?: number
  maxSessionBytes?: number
  maxBatchBytes?: number
  maxRowsScanned?: number
  maxSnssCommands?: number
  historyLimit?: number
  tabLimit?: number
  tempRoot?: string
}

export type ChromeProfileDialogOpener = (
  window: BrowserWindow,
  options: OpenDialogOptions,
) => Promise<OpenDialogReturnValue>

export type ChromeProfilePickOptions = ChromeProfileImportOptions & {
  showOpenDialog?: ChromeProfileDialogOpener
}

const SECRET_FILE_ERROR =
  'Dovo does not import login data, passwords, cookies, or browser secret files.'
const SIDECAR_FILE_ERROR =
  'Choose the main Chrome History file rather than a SQLite journal or WAL sidecar file.'
const DISALLOWED_FILE_ERROR =
  'Choose only Chrome History (SQLite) or Sessions/Session_* or Tabs_* files.'

const BLOCKED_SECRET_NAMES = new Set([
  'login data',
  'login data for account',
  'cookies',
  'extension cookies',
  'web data',
  'account web data',
  'local state',
  'preferences',
  'secure preferences',
  'affiliation database',
  'network action predictor',
  'transportsecurity',
  'trust tokens',
  'sync data',
  'sync_data',
  'logins',
  'key4',
  'key3',
  'cert9',
  'signons',
  'formhistory',
  'passwords',
  'autofill',
  'credit cards',
  'payment methods',
  'wallet',
])

const BLOCKED_SECRET_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.kdbx',
  '.1pux',
  '.env',
  '.ldb',
  '.sst',
])

const HISTORY_FILE_PATTERN = /^history(?:\.(?:sqlite3?|db))?$/i
const HISTORY_SIDECAR_PATTERN = /^history(?:\.(?:sqlite3?|db))?(?:-wal|-shm|-journal)$/i
const SESSION_SNSS_PATTERN = /^(?:session_\d{1,32}|(?:current|last) session)$/i
const TABS_SNSS_PATTERN = /^(?:tabs_\d{1,32}|(?:current|last) tabs)$/i

const READ_CHUNK_BYTES = 256 * 1024

function fileExtension(baseName: string): string {
  const dot = baseName.lastIndexOf('.')
  return dot > 0 ? baseName.slice(dot).toLowerCase() : ''
}

function stripKnownSuffixes(baseName: string): string {
  let stem = baseName.toLowerCase().trim()
  for (const suffix of ['-journal', '-wal', '-shm']) {
    if (stem.endsWith(suffix)) stem = stem.slice(0, -suffix.length)
  }
  const ext = fileExtension(stem)
  if (
    ext &&
    ['.db', '.sqlite', '.sqlite3', '.bak', '.old', '.tmp', '.json', '.csv'].includes(ext)
  ) {
    stem = stem.slice(0, -ext.length)
  }
  return stem.trim()
}

function formatSizeLimit(bytes: number): string {
  const mb = Math.max(1, Math.round(bytes / (1024 * 1024)))
  return `${mb} MB`
}

/**
 * Validate a user-chosen file path against the strict desktop Chrome raw-file allowlist.
 * Fails closed on secret files, SQLite sidecars, and any non-allowlisted filename.
 */
export function classifyChromeProfileFilePath(filePath: string): ChromeProfileImportSourceKind {
  const normalized = filePath.replaceAll('\\', '/').trim()
  if (!normalized || normalized.endsWith('/')) {
    throw new Error(DISALLOWED_FILE_ERROR)
  }
  const lower = normalized.toLowerCase()
  const baseName = lower.split('/').at(-1) ?? lower
  const ext = fileExtension(baseName)
  const stem = stripKnownSuffixes(baseName)

  if (
    BLOCKED_SECRET_EXTENSIONS.has(ext) ||
    BLOCKED_SECRET_NAMES.has(baseName) ||
    BLOCKED_SECRET_NAMES.has(stem) ||
    /(?:^|\/)(?:network\/cookies|sync data|local storage|session storage|indexeddb)(?:\/|$)/.test(
      lower,
    ) ||
    /\b(?:password|passwords|credential|credentials|cookie|cookies|login data|local state|keychain)\b/.test(
      stem.replaceAll(/[_-]+/g, ' '),
    )
  ) {
    throw new Error(SECRET_FILE_ERROR)
  }

  if (HISTORY_SIDECAR_PATTERN.test(baseName)) {
    throw new Error(SIDECAR_FILE_ERROR)
  }
  if (HISTORY_FILE_PATTERN.test(baseName)) {
    return 'chrome-history-sqlite'
  }
  if (SESSION_SNSS_PATTERN.test(baseName)) {
    return 'chrome-session-snss'
  }
  if (TABS_SNSS_PATTERN.test(baseName)) {
    return 'chrome-tabs-snss'
  }

  throw new Error(DISALLOWED_FILE_ERROR)
}

async function readRegularFileBounded(
  filePath: string,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
  const entryStat = await lstat(filePath)
  if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
    throw new Error(`Choose a regular ${label} file (symlinks and folders are not allowed).`)
  }
  if (entryStat.size === 0) {
    throw new Error(`This ${label} file is empty.`)
  }
  if (entryStat.size > maxBytes) {
    throw new Error(`Choose a ${label} file up to ${formatSizeLimit(maxBytes)}.`)
  }

  const openFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  const handle = await open(filePath, openFlags)
  try {
    const fdStat = await handle.stat()
    if (!fdStat.isFile()) {
      throw new Error(`Choose a regular ${label} file.`)
    }
    if (fdStat.size === 0) {
      throw new Error(`This ${label} file is empty.`)
    }
    if (fdStat.size > maxBytes) {
      throw new Error(`Choose a ${label} file up to ${formatSizeLimit(maxBytes)}.`)
    }

    const chunks: Buffer[] = []
    let totalBytes = 0
    while (true) {
      const chunk = Buffer.allocUnsafe(READ_CHUNK_BYTES)
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
      if (bytesRead === 0) break
      totalBytes += bytesRead
      if (totalBytes > maxBytes) {
        throw new Error(`Choose a ${label} file up to ${formatSizeLimit(maxBytes)}.`)
      }
      chunks.push(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead))
    }
    if (totalBytes === 0) {
      throw new Error(`This ${label} file is empty.`)
    }
    return chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, totalBytes)
  } finally {
    await handle.close()
  }
}

function emptyResult(canceled: boolean): ChromeProfileImportResult {
  return {
    canceled,
    sources: [],
    bookmarks: [],
    history: [],
    tabs: [],
    skipped: { bookmarks: 0, history: 0, tabs: 0 },
    warnings: [],
  }
}

/**
 * Import one or more manually chosen raw Chrome `History` SQLite and/or
 * `Sessions/Session_*` / `Tabs_*` SNSS files.
 *
 * Fail-closed: all file names and batch bounds are validated before reading any file.
 */
export async function importChromeProfileFiles(
  filePaths: readonly string[],
  options: ChromeProfileImportOptions = {},
): Promise<ChromeProfileImportResult> {
  const maxFiles = options.maxFiles ?? MAX_CHROME_PROFILE_FILES
  const maxHistoryBytes = options.maxHistoryBytes ?? MAX_CHROME_HISTORY_SQLITE_BYTES
  const maxSessionBytes = options.maxSessionBytes ?? MAX_CHROME_SESSION_SNSS_BYTES
  const maxBatchBytes = options.maxBatchBytes ?? MAX_CHROME_IMPORT_BATCH_BYTES
  const historyLimit = options.historyLimit ?? CHROME_HISTORY_LIMIT
  const tabLimit = options.tabLimit ?? CHROME_SNSS_TAB_LIMIT
  const now = options.now ?? Date.now()

  if (filePaths.length === 0) {
    throw new Error('Choose at least one Chrome History or Session file.')
  }
  if (filePaths.length > maxFiles) {
    throw new Error(`Choose up to ${maxFiles} Chrome profile files at once.`)
  }

  // Fail closed across the entire selection before opening any file.
  const classified = filePaths.map((filePath) => ({
    filePath,
    kind: classifyChromeProfileFilePath(filePath),
  }))

  let expectedBatchBytes = 0
  for (const item of classified) {
    const entryStat = await lstat(item.filePath)
    if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
      throw new Error(
        'Choose regular Chrome History or Session files (symlinks and folders are not allowed).',
      )
    }
    const perFileMax = item.kind === 'chrome-history-sqlite' ? maxHistoryBytes : maxSessionBytes
    if (entryStat.size > perFileMax) {
      const label = item.kind === 'chrome-history-sqlite' ? 'Chrome History' : 'Chrome session'
      throw new Error(`Choose a ${label} file up to ${formatSizeLimit(perFileMax)}.`)
    }
    expectedBatchBytes += entryStat.size
    if (expectedBatchBytes > maxBatchBytes) {
      throw new Error(
        `Choose up to ${formatSizeLimit(maxBatchBytes)} of Chrome profile files at once.`,
      )
    }
  }

  const sources = new Set<ChromeProfileImportSourceKind>()
  const historyMap = new Map<string, ChromeProfileHistoryEntry>()
  const tabMap = new Map<string, ChromeProfileTabEntry>()
  const warnings: string[] = []
  const skipped = { bookmarks: 0, history: 0, tabs: 0 }
  let totalBatchBytes = 0

  const addWarning = (warning: string) => {
    if (!warnings.includes(warning)) warnings.push(warning)
  }

  for (const item of classified) {
    const remainingBatchBytes = maxBatchBytes - totalBatchBytes
    if (remainingBatchBytes <= 0) {
      throw new Error(
        `Choose up to ${formatSizeLimit(maxBatchBytes)} of Chrome profile files at once.`,
      )
    }

    if (item.kind === 'chrome-history-sqlite') {
      const effectiveMax = Math.min(maxHistoryBytes, remainingBatchBytes)
      const parsed = await importChromeHistorySqliteFile(item.filePath, {
        now,
        maxBytes: effectiveMax,
        maxRowsScanned: options.maxRowsScanned ?? MAX_SQLITE_ROWS_SCANNED,
        historyLimit,
        tempRoot: options.tempRoot,
      })
      totalBatchBytes += parsed.bytesRead
      if (totalBatchBytes > maxBatchBytes) {
        throw new Error(
          `Choose up to ${formatSizeLimit(maxBatchBytes)} of Chrome profile files at once.`,
        )
      }
      sources.add('chrome-history-sqlite')
      skipped.history += parsed.skipped
      for (const warning of parsed.warnings) addWarning(warning)
      for (const entry of parsed.history) {
        const existing = historyMap.get(entry.url)
        if (!existing || (entry.visitedAt ?? 0) > (existing.visitedAt ?? 0)) {
          historyMap.set(entry.url, entry)
        }
      }
      continue
    }

    const effectiveMax = Math.min(maxSessionBytes, remainingBatchBytes)
    const buffer = await readRegularFileBounded(item.filePath, effectiveMax, 'Chrome session')
    totalBatchBytes += buffer.byteLength
    if (totalBatchBytes > maxBatchBytes) {
      throw new Error(
        `Choose up to ${formatSizeLimit(maxBatchBytes)} of Chrome profile files at once.`,
      )
    }
    const snssKind = item.kind === 'chrome-session-snss' ? 'session' : 'tabs'
    const parsed = parseChromeSnssBuffer(buffer, snssKind, {
      tabLimit,
      maxCommands: options.maxSnssCommands ?? MAX_SNSS_COMMANDS,
    })
    sources.add(item.kind)
    skipped.tabs += parsed.skipped
    for (const warning of parsed.warnings) addWarning(warning)
    for (const tab of parsed.tabs) {
      const existing = tabMap.get(tab.url)
      if (!existing) {
        tabMap.set(tab.url, tab)
      } else if (!existing.pinned && tab.pinned) {
        tabMap.set(tab.url, tab)
      } else if (!existing.pinned && !existing.groupName && tab.groupName) {
        tabMap.set(tab.url, tab)
      }
    }
  }

  const allHistory = [...historyMap.values()].sort(
    (a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0),
  )
  const history = allHistory.slice(0, historyLimit)
  if (allHistory.length > historyLimit) {
    addWarning(
      `Kept the ${historyLimit} most recent unique history visits (${allHistory.length - historyLimit} older entries omitted).`,
    )
  }

  const allTabs = [...tabMap.values()].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  const tabs = allTabs.slice(0, tabLimit)
  if (allTabs.length > tabLimit) {
    addWarning(
      `Kept ${tabLimit} unique open tabs (${allTabs.length - tabLimit} additional tabs omitted).`,
    )
  }

  return {
    canceled: false,
    sources: [...sources],
    bookmarks: [],
    history,
    tabs,
    skipped,
    warnings,
  }
}

/**
 * Main-process, user-initiated Electron file picker for raw Chrome `History` SQLite and
 * `Sessions/Session_*` or `Tabs_*` SNSS files. Never scans or reads host Chrome profile
 * directories automatically.
 */
export async function pickAndImportChromeProfileFiles(
  window: BrowserWindow,
  options: ChromeProfilePickOptions = {},
): Promise<ChromeProfileImportResult> {
  const openDialog =
    options.showOpenDialog ??
    ((targetWindow: BrowserWindow, dialogOptions: OpenDialogOptions) =>
      dialog.showOpenDialog(targetWindow, dialogOptions))

  const choice = await openDialog(window, {
    title: 'Import Chrome History or Session files',
    buttonLabel: 'Import',
    properties: ['openFile', 'multiSelections', 'showHiddenFiles'],
  })

  if (choice.canceled || choice.filePaths.length === 0) {
    return emptyResult(true)
  }

  return importChromeProfileFiles(choice.filePaths, options)
}
