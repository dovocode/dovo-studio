import { browserWebLink, isPrivateBrowserProfile, type BrowserTabGroupColor } from '@dovo/protocol'
import {
  normalizeBrowserTabGroupColor,
  profileLinks,
  readBookmarkHtml,
  tabLimit,
  type BookmarkLink,
  type BrowserHistoryEntry,
  type RestorableBrowserLink,
} from './bookmark-transfer'
import { bookmarkLimit, visitLimit, type BrowserTab } from './shared-browser-tabs'

export type { BookmarkLink, BrowserHistoryEntry, RestorableBrowserLink }

export const DOVO_MIGRATION_FORMAT = 'dovo-browser-migration' as const
export const DOVO_MIGRATION_VERSION = 1 as const
export const MAX_MIGRATION_FILE_BYTES = 15 * 1024 * 1024
export const MAX_MIGRATION_BATCH_BYTES = 25 * 1024 * 1024

export type BrowserMigrationTab = RestorableBrowserLink

export type DovoMigrationBundle = {
  format: typeof DOVO_MIGRATION_FORMAT
  version: typeof DOVO_MIGRATION_VERSION
  exportedAt: string
  source?: {
    profileName?: string
  }
  bookmarks: BookmarkLink[]
  history: BrowserHistoryEntry[]
  tabs: BrowserMigrationTab[]
}

export type BrowserMigrationSourceKind =
  | 'chrome-history-sqlite'
  | 'chrome-session-snss'
  | 'chrome-tabs-snss'
  | 'chrome-bookmarks-json'
  | 'chrome-history-json'
  | 'chrome-history-csv'
  | 'chrome-tabs-json'
  | 'bookmark-html'
  | 'dovo-migration'

export type BrowserMigrationImport = {
  sources: BrowserMigrationSourceKind[]
  bookmarks: BookmarkLink[]
  history: BrowserHistoryEntry[]
  tabs: BrowserMigrationTab[]
  skipped: {
    bookmarks: number
    history: number
    tabs: number
  }
  warnings: string[]
}

export type MigrationFileInput = {
  name?: string
  text: string
}

export type MigrationParseOptions = {
  now?: number
  parseHtml?: (html: string) => { links: BookmarkLink[]; skipped: number }
}

const SECRET_FILE_ERROR =
  'Dovo does not import login data, passwords, cookies, or browser secret files.'
const SECRET_CONTENT_ERROR =
  'This file appears to contain credentials, cookies, or secret browser data and was not imported.'

const BLOCKED_SECRET_STEMS = new Set([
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
  'chrome passwords',
  'google passwords',
  'edge passwords',
  'firefox passwords',
  'safari passwords',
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

const BLOCKED_DATABASE_EXTENSIONS = new Set(['.sqlite', '.sqlite3', '.db'])

const BLOCKED_SECRET_KEYS = new Set([
  'password',
  'passwords',
  'passwordvalue',
  'passwd',
  'logins',
  'credentials',
  'credential',
  'cookies',
  'cookie',
  'oscrypt',
  'encryptedkey',
  'encryptedvalue',
  'privatekey',
  'secret',
  'secretkey',
  'accesstoken',
  'refreshtoken',
  'sessiontoken',
  'authtoken',
  'idtoken',
  'creditcards',
  'paymentmethods',
  'autofillprofiles',
  'syncauth',
  'accountinfo',
  'credentialsenableservice',
  'passwordmanager',
])

const BLOCKED_CSV_HEADERS = new Set([
  'password',
  'passwords',
  'passwd',
  'pass',
  'secret',
  'cookie',
  'cookies',
  'token',
  'accesstoken',
  'refreshtoken',
  'authtoken',
  'otp',
  'totp',
  'cvv',
  'cardnumber',
  'privatekey',
  'sessionid',
  'encryptedvalue',
])

const CHROME_WEBKIT_EPOCH_OFFSET_USEC = 11_644_473_600_000_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeIdentifier(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, '')
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

function stripKnownFileSuffixes(baseName: string): string {
  let stem = baseName.toLowerCase().trim()
  for (const suffix of ['-journal', '-wal', '-shm']) {
    if (stem.endsWith(suffix)) stem = stem.slice(0, -suffix.length)
  }
  const ext = fileExtension(stem)
  if (
    ext &&
    [
      '.json',
      '.csv',
      '.txt',
      '.html',
      '.htm',
      '.xml',
      '.bak',
      '.old',
      '.tmp',
      '.db',
      '.sqlite',
      '.sqlite3',
    ].includes(ext)
  ) {
    stem = stem.slice(0, -ext.length)
  }
  return stem.trim()
}

export function assertSafeMigrationFileName(fileName: string) {
  const normalized = fileName.replaceAll('\\', '/').trim()
  if (!normalized) return
  const lower = normalized.toLowerCase()
  const baseName = lower.split('/').at(-1) ?? lower
  const ext = fileExtension(baseName)
  const stem = stripKnownFileSuffixes(baseName)

  if (
    BLOCKED_SECRET_EXTENSIONS.has(ext) ||
    BLOCKED_SECRET_STEMS.has(baseName) ||
    BLOCKED_SECRET_STEMS.has(stem) ||
    /(?:^|\/)(?:network\/cookies|sync data|local storage|session storage|indexeddb)(?:\/|$)/.test(
      lower,
    ) ||
    /\b(?:password|passwords|credential|credentials|cookie|cookies|login data|local state|keychain)\b/.test(
      stem.replaceAll(/[_-]+/g, ' '),
    )
  ) {
    throw new Error(SECRET_FILE_ERROR)
  }

  if (BLOCKED_DATABASE_EXTENSIONS.has(ext)) {
    throw new Error(
      'For a Chrome History file use the desktop History picker. Export bookmarks as JSON or HTML, history as JSON or CSV, or use a Dovo migration export.',
    )
  }
}

export function assertSafeMigrationContent(text: string) {
  const head = text.slice(0, 4096)
  if (head.startsWith('SQLite format 3')) {
    throw new Error(
      'Raw SQLite database files require the desktop History picker. Export history as JSON (for example Google Takeout BrowserHistory.json) or CSV instead.',
    )
  }
  if (head.startsWith('SNSS')) {
    throw new Error(
      'Raw Chrome binary session files require the desktop Session picker. Export open tabs as JSON or save them as bookmarks instead.',
    )
  }
  if (head.includes('\0')) {
    throw new Error(
      'Binary files are not supported. Choose exported JSON, HTML, or CSV browser data.',
    )
  }
  if (/^\s*#\s*(?:netscape\s+)?http\s+cookie\s+file\b/i.test(head)) {
    throw new Error(SECRET_FILE_ERROR)
  }
}

export function assertSafeParsedJson(value: unknown) {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }]
  let inspected = 0
  const maxNodes = 250_000
  while (stack.length && inspected < maxNodes) {
    const current = stack.pop()!
    inspected++
    if (current.depth > 32) continue
    if (Array.isArray(current.node)) {
      for (let i = current.node.length - 1; i >= 0; i--) {
        const entry = current.node[i]
        if (entry && typeof entry === 'object') {
          stack.push({ node: entry, depth: current.depth + 1 })
        }
      }
      continue
    }
    if (!isRecord(current.node)) continue
    for (const [key, child] of Object.entries(current.node)) {
      if (BLOCKED_SECRET_KEYS.has(normalizeIdentifier(key))) {
        throw new Error(SECRET_CONTENT_ERROR)
      }
      if (child && typeof child === 'object') {
        stack.push({ node: child, depth: current.depth + 1 })
      }
    }
  }
}

export function assertSafeCsvHeaders(headers: readonly string[]) {
  const normalized = headers.map(normalizeIdentifier)
  for (const header of normalized) {
    if (BLOCKED_CSV_HEADERS.has(header)) {
      throw new Error(SECRET_CONTENT_ERROR)
    }
  }
  const hasUser = normalized.some((h) => ['username', 'user', 'login', 'account'].includes(h))
  const hasLoginMeta = normalized.some((h) =>
    ['originurl', 'actionurl', 'realm', 'note', 'notes'].includes(h),
  )
  const hasHistoryTime = normalized.some((h) =>
    ['lastvisittime', 'visittime', 'timeusec', 'visitedat', 'visitcount', 'date'].includes(h),
  )
  if (hasUser && hasLoginMeta && !hasHistoryTime) {
    throw new Error(SECRET_CONTENT_ERROR)
  }
}

export function parseExportTimestamp(value: unknown, now = Date.now()): number | undefined {
  const maxAllowed = now + 365 * 86_400_000
  let numeric: number | undefined
  if (typeof value === 'number' && Number.isFinite(value)) {
    numeric = value
  } else if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      numeric = Number(trimmed)
    } else {
      const parsed = Date.parse(trimmed)
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= maxAllowed) return Math.floor(parsed)
      return undefined
    }
  }
  if (numeric === undefined || !Number.isFinite(numeric) || numeric <= 0) return undefined
  let ms: number
  if (numeric >= CHROME_WEBKIT_EPOCH_OFFSET_USEC) {
    ms = Math.floor((numeric - CHROME_WEBKIT_EPOCH_OFFSET_USEC) / 1000)
  } else if (numeric >= 1e14) {
    ms = Math.floor(numeric / 1000)
  } else if (numeric >= 1e11) {
    ms = Math.floor(numeric)
  } else if (numeric >= 1e8) {
    ms = Math.floor(numeric * 1000)
  } else {
    return undefined
  }
  return ms > 0 && ms <= maxAllowed ? ms : undefined
}

function sanitizeFolderSegment(name: string): string {
  return name.trim().replaceAll('/', '∕')
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function parseChromeBookmarkNode(
  node: unknown,
  folders: readonly string[],
  out: BookmarkLink[],
  seen: Set<string>,
  counts: { skipped: number; omittedLimit: number },
) {
  if (!isRecord(node)) return
  const type = readString(node.type).toLowerCase()
  const name = readString(node.name) || readString(node.title)
  const rawUrl = readString(node.url)
  if (type === 'url' || (!type && rawUrl)) {
    const link = browserWebLink({
      url: rawUrl,
      title: name,
      folder: folders.join('/'),
    })
    if (!link) {
      counts.skipped++
      return
    }
    if (seen.has(link.url)) return
    seen.add(link.url)
    if (out.length >= bookmarkLimit) {
      counts.omittedLimit++
      return
    }
    out.push(link)
    return
  }
  if (Array.isArray(node.children)) {
    const segment = sanitizeFolderSegment(name)
    const nextFolders = segment && folders.length < 20 ? [...folders, segment] : folders
    for (const child of node.children) {
      parseChromeBookmarkNode(child, nextFolders, out, seen, counts)
    }
  }
}

export function isChromeBookmarksJson(data: unknown): boolean {
  if (!isRecord(data) || !isRecord(data.roots)) return false
  return Object.values(data.roots).some((root) => isRecord(root) && Array.isArray(root.children))
}

export function parseChromeBookmarksJson(data: unknown): {
  bookmarks: BookmarkLink[]
  skipped: number
  warnings: string[]
} {
  if (!isChromeBookmarksJson(data)) {
    throw new Error('This file is not a valid Chrome Bookmarks JSON export.')
  }
  const roots = (data as { roots: Record<string, unknown> }).roots
  const bookmarks: BookmarkLink[] = []
  const seen = new Set<string>()
  const counts = { skipped: 0, omittedLimit: 0 }
  for (const root of Object.values(roots)) {
    if (!isRecord(root) || !Array.isArray(root.children)) continue
    parseChromeBookmarkNode(root, [], bookmarks, seen, counts)
  }
  const warnings =
    counts.omittedLimit > 0
      ? [
          `Kept the first ${bookmarkLimit} unique bookmarks (${counts.omittedLimit} additional bookmarks omitted).`,
        ]
      : []
  return { bookmarks, skipped: counts.skipped, warnings }
}

function extractHistoryTimestamp(item: Record<string, unknown>, now: number): number | undefined {
  for (const key of [
    'time_usec',
    'visitedAt',
    'visited_at',
    'lastVisitTime',
    'last_visit_time',
    'visitTime',
    'visit_time',
    'timestamp',
    'date',
  ]) {
    if (key in item) {
      const ts = parseExportTimestamp(item[key], now)
      if (ts !== undefined) return ts
    }
  }
  return undefined
}

function sanitizeHistoryEntries(
  items: readonly unknown[],
  now: number,
): {
  history: BrowserHistoryEntry[]
  skipped: number
  warnings: string[]
} {
  const byUrl = new Map<string, BrowserHistoryEntry>()
  let skipped = 0
  for (const raw of items) {
    if (!isRecord(raw)) {
      skipped++
      continue
    }
    const url = readString(raw.url) || readString(raw.href) || readString(raw.page_url)
    const title = readString(raw.title) || readString(raw.name)
    const link = browserWebLink({ url, title })
    if (!link) {
      skipped++
      continue
    }
    const visitedAt = extractHistoryTimestamp(raw, now)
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
        title: title.trim() ? link.title : existing.title,
        ...(visitedAt !== undefined ? { visitedAt } : {}),
      })
    }
  }
  const sorted = [...byUrl.values()].sort((a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0))
  const truncated = Math.max(0, sorted.length - visitLimit)
  const history = sorted.slice(0, visitLimit)
  const warnings =
    truncated > 0
      ? [
          `Kept the ${visitLimit} most recent unique history visits (${truncated} older entries omitted).`,
        ]
      : []
  return { history, skipped, warnings }
}

function getHistoryArrayFromObject(data: Record<string, unknown>): unknown[] | undefined {
  for (const key of ['Browser History', 'BrowserHistory', 'history', 'visits']) {
    if (Array.isArray(data[key])) return data[key]
  }
  return undefined
}

function looksLikeHistoryArray(items: readonly unknown[]): boolean {
  const sample = items.find((item) => isRecord(item) && typeof item.url === 'string')
  if (!isRecord(sample)) return false
  return [
    'time_usec',
    'lastVisitTime',
    'last_visit_time',
    'visitTime',
    'visit_time',
    'visitedAt',
    'visited_at',
    'visitCount',
    'typedCount',
    'page_transition',
  ].some((key) => key in sample)
}

export function parseChromeHistoryJson(
  data: unknown,
  now = Date.now(),
): {
  history: BrowserHistoryEntry[]
  skipped: number
  warnings: string[]
} {
  const items = Array.isArray(data)
    ? data
    : isRecord(data)
      ? getHistoryArrayFromObject(data)
      : undefined
  if (!items) {
    throw new Error('This file is not a recognized Chrome history JSON export.')
  }
  return sanitizeHistoryEntries(items, now)
}

function parseCsvRows(text: string): string[][] {
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++
      row.push(field)
      if (row.some((cell) => cell.trim() !== '')) rows.push(row)
      row = []
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      if (row.some((cell) => cell.trim() !== '')) rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    if (row.some((cell) => cell.trim() !== '')) rows.push(row)
  }
  return rows
}

export function parseChromeHistoryCsv(
  text: string,
  now = Date.now(),
): {
  history: BrowserHistoryEntry[]
  skipped: number
  warnings: string[]
} {
  const rows = parseCsvRows(text)
  if (rows.length < 2) {
    throw new Error('Choose a CSV history export with a header row and at least one visit.')
  }
  const headers = rows[0]!
  assertSafeCsvHeaders(headers)
  const normalized = headers.map(normalizeIdentifier)
  const urlIndex = normalized.findIndex((h) =>
    ['url', 'pageurl', 'address', 'href', 'link'].includes(h),
  )
  if (urlIndex === -1) {
    throw new Error('This CSV file does not contain a recognizable URL column for history import.')
  }
  const titleIndex = normalized.findIndex((h) => ['title', 'pagetitle', 'name'].includes(h))
  const timestampIndex = normalized.findIndex((h) =>
    [
      'lastvisittime',
      'visittime',
      'timeusec',
      'visitedat',
      'timestamp',
      'datetime',
      'lastvisited',
    ].includes(h),
  )
  const dateIndex = normalized.findIndex((h) => h === 'date')
  const timeIndex = normalized.findIndex((h) => h === 'time')

  const records: Record<string, unknown>[] = []
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i]!
    const url = cells[urlIndex] ?? ''
    const title = titleIndex >= 0 ? (cells[titleIndex] ?? '') : ''
    let rawTime: string | undefined
    if (timestampIndex >= 0 && cells[timestampIndex]?.trim()) {
      rawTime = cells[timestampIndex]!.trim()
    } else if (dateIndex >= 0 && cells[dateIndex]?.trim()) {
      const datePart = cells[dateIndex]!.trim()
      const timePart = timeIndex >= 0 ? (cells[timeIndex]?.trim() ?? '') : ''
      rawTime = timePart ? `${datePart} ${timePart}` : datePart
    }
    records.push({ url, title, ...(rawTime ? { visitedAt: rawTime } : {}) })
  }
  return sanitizeHistoryEntries(records, now)
}

type GroupMeta = { name: string; color: BrowserTabGroupColor }

function readGroupId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value !== -1) return String(value)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed && trimmed !== '-1') return trimmed
  }
  return undefined
}

function collectTabGroups(container: Record<string, unknown>, target: Map<string, GroupMeta>) {
  for (const key of ['tabGroups', 'groups', 'tab_groups']) {
    const rawGroups = container[key]
    if (Array.isArray(rawGroups)) {
      for (const item of rawGroups) {
        if (!isRecord(item)) continue
        const id = readGroupId(item.id ?? item.groupId ?? item.group_id)
        const name = (readString(item.title) || readString(item.name)).trim().slice(0, 60)
        if (!id || !name) continue
        target.set(id, {
          name,
          color: normalizeBrowserTabGroupColor(
            readString(item.color) || readString(item.groupColor),
          ),
        })
      }
    } else if (isRecord(rawGroups)) {
      for (const [id, item] of Object.entries(rawGroups)) {
        if (!isRecord(item)) continue
        const name = (readString(item.title) || readString(item.name)).trim().slice(0, 60)
        if (!name) continue
        target.set(id, {
          name,
          color: normalizeBrowserTabGroupColor(
            readString(item.color) || readString(item.groupColor),
          ),
        })
      }
    }
  }
}

function resolveTabGroup(
  item: Record<string, unknown>,
  groups: ReadonlyMap<string, GroupMeta>,
): GroupMeta | undefined {
  const inlineName = (
    readString(item.groupName) ||
    readString(item.groupTitle) ||
    readString(item.group_name) ||
    (typeof item.group === 'string' ? item.group : '')
  )
    .trim()
    .slice(0, 60)
  if (inlineName) {
    return {
      name: inlineName,
      color: normalizeBrowserTabGroupColor(
        readString(item.groupColor) || readString(item.group_color) || readString(item.color),
      ),
    }
  }
  if (isRecord(item.group)) {
    const nestedName = (readString(item.group.title) || readString(item.group.name))
      .trim()
      .slice(0, 60)
    if (nestedName) {
      return {
        name: nestedName,
        color: normalizeBrowserTabGroupColor(
          readString(item.group.color) || readString(item.group.groupColor),
        ),
      }
    }
  }
  const groupId = readGroupId(item.groupId ?? item.group_id)
  if (groupId) {
    return groups.get(groupId)
  }
  return undefined
}

function sanitizeTabEntries(
  items: readonly { item: unknown; groups: ReadonlyMap<string, GroupMeta> }[],
): {
  tabs: BrowserMigrationTab[]
  skipped: number
  warnings: string[]
} {
  const byUrl = new Map<string, BrowserMigrationTab>()
  let skipped = 0
  for (const { item, groups } of items) {
    if (!isRecord(item)) {
      skipped++
      continue
    }
    const rawUrl = readString(item.url) || readString(item.href)
    const rawTitle = readString(item.title) || readString(item.name)
    const link = browserWebLink({ url: rawUrl, title: rawTitle })
    if (!link) {
      skipped++
      continue
    }
    const pinned = item.pinned === true
    const rawHomeUrl = readString(item.homeUrl) || readString(item.home_url)
    const homeUrl = pinned
      ? (browserWebLink({ url: rawHomeUrl || link.url, title: '' })?.url ?? link.url)
      : undefined
    const group = !pinned ? resolveTabGroup(item, groups) : undefined
    const candidate: BrowserMigrationTab = {
      url: link.url,
      title: link.title,
      ...(pinned ? { pinned: true, homeUrl } : {}),
      ...(group ? { groupName: group.name, groupColor: group.color } : {}),
    }
    const existing = byUrl.get(link.url)
    if (!existing) {
      byUrl.set(link.url, candidate)
    } else if (!existing.pinned && candidate.pinned) {
      byUrl.set(link.url, candidate)
    } else if (!existing.pinned && !existing.groupName && candidate.groupName) {
      byUrl.set(link.url, candidate)
    }
  }
  // Keep pinned tabs ahead of regular tabs if the export exceeds the 100-tab cap.
  const ordered = [...byUrl.values()].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  const truncated = Math.max(0, ordered.length - tabLimit)
  const tabs = ordered.slice(0, tabLimit)
  const warnings =
    truncated > 0
      ? [`Kept ${tabLimit} unique open tabs (${truncated} additional tabs omitted).`]
      : []
  return { tabs, skipped, warnings }
}

function extractTabsWithGroups(
  data: unknown,
): { item: unknown; groups: ReadonlyMap<string, GroupMeta> }[] | undefined {
  if (Array.isArray(data)) {
    const empty = new Map<string, GroupMeta>()
    return data.map((item) => ({ item, groups: empty }))
  }
  if (!isRecord(data)) return undefined
  const topGroups = new Map<string, GroupMeta>()
  collectTabGroups(data, topGroups)
  const collected: { item: unknown; groups: ReadonlyMap<string, GroupMeta> }[] = []
  let matched = false
  if (Array.isArray(data.windows)) {
    matched = true
    for (const win of data.windows) {
      if (!isRecord(win) || !Array.isArray(win.tabs)) continue
      const winGroups = new Map(topGroups)
      collectTabGroups(win, winGroups)
      for (const tab of win.tabs) collected.push({ item: tab, groups: winGroups })
    }
  }
  for (const key of ['tabs', 'Tabs', 'openTabs']) {
    if (Array.isArray(data[key])) {
      matched = true
      for (const tab of data[key]) collected.push({ item: tab, groups: topGroups })
    }
  }
  return matched ? collected : undefined
}

function looksLikeTabsArray(items: readonly unknown[]): boolean {
  const sample = items.find((item) => isRecord(item) && typeof item.url === 'string')
  if (!isRecord(sample)) return false
  return [
    'pinned',
    'groupId',
    'groupName',
    'groupColor',
    'homeUrl',
    'windowId',
    'active',
    'index',
  ].some((key) => key in sample)
}

export function parseChromeTabsJson(data: unknown): {
  tabs: BrowserMigrationTab[]
  skipped: number
  warnings: string[]
} {
  const entries = extractTabsWithGroups(data)
  if (!entries) {
    throw new Error('This file is not a recognized Chrome tabs JSON export.')
  }
  return sanitizeTabEntries(entries)
}

export function buildDovoMigrationBundle({
  bookmarks,
  visits,
  tabs,
  target,
  profileName,
  exportedAt = new Date().toISOString(),
}: {
  bookmarks: readonly BrowserTab[]
  visits: readonly BrowserTab[]
  tabs: readonly BrowserTab[]
  target: BrowserTab
  profileName?: string
  exportedAt?: string
}): DovoMigrationBundle {
  if (isPrivateBrowserProfile(target.profileId)) {
    throw new Error('Choose a regular browser profile before exporting.')
  }
  const matchesTarget = (tab: BrowserTab) =>
    !tab.previewOf &&
    !isPrivateBrowserProfile(tab.profileId) &&
    tab.profileId === target.profileId &&
    tab.kind === target.kind &&
    (target.kind !== 'remote' || tab.runtimeId === target.runtimeId)

  const exportedBookmarks = profileLinks(bookmarks, target)

  const historyMap = new Map<string, BrowserHistoryEntry>()
  for (const visit of visits) {
    if (!matchesTarget(visit)) continue
    const link = browserWebLink({ url: visit.url, title: visit.title })
    if (!link) continue
    const visitedAt =
      typeof visit.visitedAt === 'number' && Number.isFinite(visit.visitedAt) && visit.visitedAt > 0
        ? Math.floor(visit.visitedAt)
        : undefined
    const existing = historyMap.get(link.url)
    if (!existing || (visitedAt ?? 0) > (existing.visitedAt ?? 0)) {
      historyMap.set(link.url, {
        url: link.url,
        title: link.title,
        ...(visitedAt !== undefined ? { visitedAt } : {}),
      })
    }
  }
  const exportedHistory = [...historyMap.values()]
    .sort((a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0))
    .slice(0, visitLimit)

  const tabMap = new Map<string, BrowserMigrationTab>()
  for (const tab of tabs) {
    if (!matchesTarget(tab)) continue
    const link = browserWebLink({ url: tab.url, title: tab.title })
    if (!link || tabMap.has(link.url)) continue
    const pinned = tab.pinned === true
    const homeUrl = pinned
      ? (browserWebLink({ url: tab.homeUrl ?? link.url, title: '' })?.url ?? link.url)
      : undefined
    const groupName = !pinned ? tab.groupName?.trim().slice(0, 60) || undefined : undefined
    const groupColor = groupName ? normalizeBrowserTabGroupColor(tab.groupColor) : undefined
    tabMap.set(link.url, {
      url: link.url,
      title: link.title,
      ...(pinned ? { pinned: true, homeUrl } : {}),
      ...(groupName ? { groupName, groupColor } : {}),
    })
  }
  const exportedTabs = [...tabMap.values()].slice(0, tabLimit)

  return {
    format: DOVO_MIGRATION_FORMAT,
    version: DOVO_MIGRATION_VERSION,
    exportedAt,
    ...(profileName?.trim() ? { source: { profileName: profileName.trim().slice(0, 80) } } : {}),
    bookmarks: exportedBookmarks,
    history: exportedHistory,
    tabs: exportedTabs,
  }
}

export function serializeDovoMigrationBundle(bundle: DovoMigrationBundle): string {
  return JSON.stringify(bundle, null, 2) + '\n'
}

export function parseDovoMigrationJson(data: unknown, now = Date.now()): BrowserMigrationImport {
  if (!isRecord(data) || data.format !== DOVO_MIGRATION_FORMAT) {
    throw new Error('This file is not a valid Dovo migration export.')
  }
  if (data.version !== DOVO_MIGRATION_VERSION) {
    throw new Error(
      `Unsupported Dovo migration version (${String(data.version)}). Update Dovo to import this file.`,
    )
  }
  assertSafeParsedJson(data)

  const bookmarks: BookmarkLink[] = []
  const seenBookmarks = new Set<string>()
  let skippedBookmarks = 0
  let omittedBookmarks = 0
  if (Array.isArray(data.bookmarks)) {
    for (const raw of data.bookmarks) {
      if (!isRecord(raw)) {
        skippedBookmarks++
        continue
      }
      const link = browserWebLink({
        url: readString(raw.url),
        title: readString(raw.title),
        ...(typeof raw.folder === 'string' ? { folder: raw.folder } : {}),
      })
      if (!link) {
        skippedBookmarks++
        continue
      }
      if (seenBookmarks.has(link.url)) continue
      seenBookmarks.add(link.url)
      if (bookmarks.length >= bookmarkLimit) {
        omittedBookmarks++
        continue
      }
      bookmarks.push(link)
    }
  }

  const parsedHistory = Array.isArray(data.history)
    ? sanitizeHistoryEntries(data.history, now)
    : { history: [], skipped: 0, warnings: [] }

  const emptyGroups = new Map<string, GroupMeta>()
  const parsedTabs = Array.isArray(data.tabs)
    ? sanitizeTabEntries(data.tabs.map((item) => ({ item, groups: emptyGroups })))
    : { tabs: [], skipped: 0, warnings: [] }

  const warnings = [
    ...(omittedBookmarks > 0
      ? [
          `Kept the first ${bookmarkLimit} unique bookmarks (${omittedBookmarks} additional bookmarks omitted).`,
        ]
      : []),
    ...parsedHistory.warnings,
    ...parsedTabs.warnings,
  ]

  return {
    sources: ['dovo-migration'],
    bookmarks,
    history: parsedHistory.history,
    tabs: parsedTabs.tabs,
    skipped: {
      bookmarks: skippedBookmarks,
      history: parsedHistory.skipped,
      tabs: parsedTabs.skipped,
    },
    warnings,
  }
}

function emptyImport(): BrowserMigrationImport {
  return {
    sources: [],
    bookmarks: [],
    history: [],
    tabs: [],
    skipped: { bookmarks: 0, history: 0, tabs: 0 },
    warnings: [],
  }
}

function isLikelyHtml(text: string, name?: string): boolean {
  const ext = name ? fileExtension(name) : ''
  if (ext === '.htm' || ext === '.html') return true
  const trimmed = text.trimStart()
  return (
    /^<!doctype\s+netscape-bookmark-file-1>/i.test(trimmed) ||
    /^<(?:!doctype\s+html|html|dl|meta|title|h1|dt)\b/i.test(trimmed)
  )
}

function isLikelyCsv(text: string, name?: string): boolean {
  const ext = name ? fileExtension(name) : ''
  if (ext === '.csv') return true
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  return firstLine.includes(',') && /\burl\b/i.test(firstLine)
}

export function parseMigrationFile(
  file: MigrationFileInput,
  options: MigrationParseOptions = {},
): BrowserMigrationImport {
  if (file.name) assertSafeMigrationFileName(file.name)
  assertSafeMigrationContent(file.text)
  const now = options.now ?? Date.now()
  const trimmed = file.text.trim()
  if (!trimmed) {
    throw new Error('Choose a non-empty Chrome export or Dovo migration file.')
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error('Could not read JSON from this file.')
    }
    assertSafeParsedJson(parsed)

    if (isRecord(parsed) && parsed.format === DOVO_MIGRATION_FORMAT) {
      return parseDovoMigrationJson(parsed, now)
    }

    const result = emptyImport()
    let recognized = false

    if (isChromeBookmarksJson(parsed)) {
      const chromeBookmarks = parseChromeBookmarksJson(parsed)
      result.sources.push('chrome-bookmarks-json')
      result.bookmarks = chromeBookmarks.bookmarks
      result.skipped.bookmarks += chromeBookmarks.skipped
      result.warnings.push(...chromeBookmarks.warnings)
      recognized = true
    }

    if (isRecord(parsed) && getHistoryArrayFromObject(parsed)) {
      const chromeHistory = parseChromeHistoryJson(parsed, now)
      result.sources.push('chrome-history-json')
      result.history = chromeHistory.history
      result.skipped.history += chromeHistory.skipped
      result.warnings.push(...chromeHistory.warnings)
      recognized = true
    } else if (Array.isArray(parsed) && looksLikeHistoryArray(parsed)) {
      const chromeHistory = parseChromeHistoryJson(parsed, now)
      result.sources.push('chrome-history-json')
      result.history = chromeHistory.history
      result.skipped.history += chromeHistory.skipped
      result.warnings.push(...chromeHistory.warnings)
      recognized = true
    }

    if (
      (isRecord(parsed) && extractTabsWithGroups(parsed)) ||
      (Array.isArray(parsed) && !recognized && looksLikeTabsArray(parsed))
    ) {
      const chromeTabs = parseChromeTabsJson(parsed)
      result.sources.push('chrome-tabs-json')
      result.tabs = chromeTabs.tabs
      result.skipped.tabs += chromeTabs.skipped
      result.warnings.push(...chromeTabs.warnings)
      recognized = true
    }

    if (!recognized) {
      throw new Error(
        'Unsupported JSON file. Choose Chrome Bookmarks JSON, Chrome history export JSON (such as Google Takeout BrowserHistory.json), Chrome tabs JSON, or a Dovo migration export.',
      )
    }
    return result
  }

  if (isLikelyHtml(trimmed, file.name)) {
    const parseHtml = options.parseHtml ?? readBookmarkHtml
    const html = parseHtml(trimmed)
    return {
      sources: ['bookmark-html'],
      bookmarks: html.links,
      history: [],
      tabs: [],
      skipped: { bookmarks: html.skipped, history: 0, tabs: 0 },
      warnings: [],
    }
  }

  if (isLikelyCsv(trimmed, file.name)) {
    const csv = parseChromeHistoryCsv(trimmed, now)
    return {
      sources: ['chrome-history-csv'],
      bookmarks: [],
      history: csv.history,
      tabs: [],
      skipped: { bookmarks: 0, history: csv.skipped, tabs: 0 },
      warnings: csv.warnings,
    }
  }

  throw new Error(
    'Unsupported file format. Choose Chrome Bookmarks JSON, Bookmark HTML, Chrome history JSON/CSV, Chrome tabs JSON, or a Dovo migration file.',
  )
}

export function parseMigrationFiles(
  files: readonly MigrationFileInput[],
  options: MigrationParseOptions = {},
): BrowserMigrationImport {
  if (!files.length) {
    throw new Error('Choose at least one Chrome export or Dovo migration file.')
  }
  // Fail closed across the entire selection if any chosen file is a secret or database file.
  for (const file of files) {
    if (file.name) assertSafeMigrationFileName(file.name)
    assertSafeMigrationContent(file.text)
  }

  const parts = files.map((file) => parseMigrationFile(file, options))
  if (parts.length === 1) return parts[0]!

  const sources = new Set<BrowserMigrationSourceKind>()
  const bookmarks: BookmarkLink[] = []
  const seenBookmarks = new Set<string>()
  const historyMap = new Map<string, BrowserHistoryEntry>()
  const tabMap = new Map<string, BrowserMigrationTab>()
  const warnings: string[] = []
  const skipped = { bookmarks: 0, history: 0, tabs: 0 }
  let omittedBookmarks = 0

  for (const part of parts) {
    for (const source of part.sources) sources.add(source)
    skipped.bookmarks += part.skipped.bookmarks
    skipped.history += part.skipped.history
    skipped.tabs += part.skipped.tabs
    for (const warning of part.warnings) {
      if (!warnings.includes(warning)) warnings.push(warning)
    }

    for (const link of part.bookmarks) {
      if (seenBookmarks.has(link.url)) continue
      seenBookmarks.add(link.url)
      if (bookmarks.length >= bookmarkLimit) {
        omittedBookmarks++
        continue
      }
      bookmarks.push(link)
    }

    for (const entry of part.history) {
      const existing = historyMap.get(entry.url)
      if (!existing || (entry.visitedAt ?? 0) > (existing.visitedAt ?? 0)) {
        historyMap.set(entry.url, entry)
      }
    }

    for (const tab of part.tabs) {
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
  const history = allHistory.slice(0, visitLimit)
  if (allHistory.length > visitLimit) {
    warnings.push(
      `Kept the ${visitLimit} most recent unique history visits (${allHistory.length - visitLimit} older entries omitted).`,
    )
  }

  const allTabs = [...tabMap.values()].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  const tabs = allTabs.slice(0, tabLimit)
  if (allTabs.length > tabLimit) {
    warnings.push(
      `Kept ${tabLimit} unique open tabs (${allTabs.length - tabLimit} additional tabs omitted).`,
    )
  }

  if (omittedBookmarks > 0) {
    warnings.push(
      `Kept the first ${bookmarkLimit} unique bookmarks (${omittedBookmarks} additional bookmarks omitted).`,
    )
  }

  return {
    sources: [...sources],
    bookmarks,
    history,
    tabs,
    skipped,
    warnings,
  }
}

export function migrationSourceLabel(source: BrowserMigrationSourceKind): string {
  switch (source) {
    case 'chrome-history-sqlite':
      return 'Chrome History database'
    case 'chrome-session-snss':
      return 'Chrome session'
    case 'chrome-tabs-snss':
      return 'Chrome tabs'
    case 'chrome-bookmarks-json':
      return 'Chrome Bookmarks JSON'
    case 'chrome-history-json':
      return 'Chrome history JSON'
    case 'chrome-history-csv':
      return 'Chrome history CSV'
    case 'chrome-tabs-json':
      return 'Chrome open tabs JSON'
    case 'bookmark-html':
      return 'Bookmark HTML'
    case 'dovo-migration':
      return 'Dovo migration backup'
  }
}
