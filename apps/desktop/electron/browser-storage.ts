import { DatabaseSync } from 'node:sqlite'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { stripOAuthSensitiveParams } from '@dovo/protocol'

export const BROWSER_STORAGE_SCHEMA_VERSION = 1
export const DEFAULT_FRECENCY_HALF_LIFE_DAYS = 10

export type StoredBrowserTab = {
  id: string
  windowId: string
  url: string
  title: string
  profileId: string
  pinned: boolean
  groupId?: string
  position: number
  visitedAt: number
  extra?: Record<string, unknown>
  payloadJson?: string
}

export type StoredBrowserHistoryRow = {
  url: string
  title: string
  visitCount: number
  lastVisitMs: number
  frecency: number
}

export type StoredBrowserBookmark = {
  id: string
  url: string
  title: string
  folder?: string
  position: number
  updatedAt: number
  extra?: Record<string, unknown>
  payloadJson?: string
}

function safeText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function safeNullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function safeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export type BrowserStorageSnapshot = {
  schemaVersion: number
  appliedSeq: number
  activeWindowId: string | null
  windows: Array<{ id: string; activeTabId: string | null; updatedAt: number }>
  tabs: StoredBrowserTab[]
  bookmarks: StoredBrowserBookmark[]
}

export type TieredBootSnapshot = {
  boot: {
    schemaVersion: number
    appliedSeq: number
    activeWindowId: string | null
    activeWindow: { id: string; activeTabId: string | null; updatedAt: number } | null
    tabs: StoredBrowserTab[]
  }
  deferred: {
    windows: Array<{ id: string; activeTabId: string | null; updatedAt: number }>
    tabs: StoredBrowserTab[]
    bookmarks: StoredBrowserBookmark[]
  }
}

export type LegacyMigrationPayload = {
  activeWindowId?: string
  windows?: Array<{ id: string; activeTabId?: string | null; updatedAt?: number }>
  tabs?: Array<Partial<StoredBrowserTab> & { id: string; url: string }>
  history?: Array<{ url: string; title?: string; visitCount?: number; lastVisitMs?: number }>
  bookmarks?: Array<Partial<StoredBrowserBookmark> & { id: string; url: string }>
}

/**
 * Zero-recompute exponential-decay frecency key:
 * `ln(visits) + (lastVisitMs / halfLifeMs) * ln(2)`
 * Adding a constant offset to all timestamps preserves relative order, so older rows
 * never need periodic background re-scoring.
 */
export function computeZeroRecomputeFrecency(
  visitCount: number,
  lastVisitMs: number,
  halfLifeDays = DEFAULT_FRECENCY_HALF_LIFE_DAYS,
): number {
  const safeVisits = Math.max(1, Math.floor(visitCount))
  const halfLifeMs = Math.max(1, halfLifeDays) * 86_400_000
  return Math.log(safeVisits) + (lastVisitMs / halfLifeMs) * Math.LN2
}

function escapeFtsPrefixQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["'*():^]/g, '').trim())
    .filter((t) => t.length > 0)
  if (!tokens.length) return ''
  return tokens.map((t) => `"${t}"*`).join(' AND ')
}

function encodeExtraJson(extra?: Record<string, unknown>, payloadJson?: string): string {
  if (!extra && !payloadJson) return '{}'
  const out: Record<string, unknown> = extra ? { ...extra } : {}
  if (typeof payloadJson === 'string' && payloadJson.length > 0) {
    out.__payloadJson = payloadJson
  }
  return JSON.stringify(out)
}

function parseExtraJson(raw: unknown): {
  extra?: Record<string, unknown>
  payloadJson?: string
} {
  const rawExtra = typeof raw === 'string' ? raw : '{}'
  if (!rawExtra || rawExtra === '{}') return {}
  try {
    const parsed = JSON.parse(rawExtra)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = { ...(parsed as Record<string, unknown>) }
      const payloadJson =
        typeof record.__payloadJson === 'string' ? record.__payloadJson : undefined
      delete record.__payloadJson
      return {
        ...(Object.keys(record).length > 0 ? { extra: record } : {}),
        ...(payloadJson ? { payloadJson } : {}),
      }
    }
  } catch {
    /* Ignore corrupt extra_json on individual row while preserving core fields. */
  }
  return {}
}

function parseTabRow(row: Record<string, unknown>): StoredBrowserTab {
  const { extra, payloadJson } = parseExtraJson(row.extra_json)
  return {
    id: String(row.id),
    windowId: String(row.window_id),
    url: String(row.url),
    title: String(row.title),
    profileId: String(row.profile_id),
    pinned: Number(row.pinned) === 1,
    ...(typeof row.group_id === 'string' && row.group_id ? { groupId: row.group_id } : {}),
    position: Number(row.position),
    visitedAt: Number(row.visited_at),
    ...(extra ? { extra } : {}),
    ...(payloadJson ? { payloadJson } : {}),
  }
}

function parseBookmarkRow(row: Record<string, unknown>): StoredBrowserBookmark {
  const { extra, payloadJson } = parseExtraJson(row.extra_json)
  return {
    id: String(row.id),
    url: String(row.url),
    title: String(row.title),
    folder: String(row.folder),
    position: Number(row.position),
    updatedAt: Number(row.updated_at),
    ...(extra ? { extra } : {}),
    ...(payloadJson ? { payloadJson } : {}),
  }
}

/** Merge a tiered boot snapshot into the exact same shape returned by `loadFullSnapshot()`. */
export function mergeTieredSnapshots(tiered: TieredBootSnapshot): BrowserStorageSnapshot {
  const windows = [
    ...(tiered.boot.activeWindow ? [tiered.boot.activeWindow] : []),
    ...tiered.deferred.windows,
  ].sort((a, b) => a.id.localeCompare(b.id))
  const tabs = [...tiered.boot.tabs, ...tiered.deferred.tabs].sort(
    (a, b) =>
      a.windowId.localeCompare(b.windowId) || a.position - b.position || a.id.localeCompare(b.id),
  )
  const bookmarks = [...tiered.deferred.bookmarks].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  )
  return {
    schemaVersion: tiered.boot.schemaVersion,
    appliedSeq: tiered.boot.appliedSeq,
    activeWindowId: tiered.boot.activeWindowId,
    windows,
    tabs,
    bookmarks,
  }
}

function findPremigrationBackups(dbPath: string): string[] {
  const dir = dirname(dbPath)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.includes('.premigration-') && name.endsWith('.bak'))
    .sort()
    .reverse()
    .map((name) => join(dir, name))
}

function runQuickCheck(db: DatabaseSync): boolean {
  try {
    const rows = db.prepare('PRAGMA quick_check').all() as Array<Record<string, unknown>>
    return rows.length === 1 && Object.values(rows[0] ?? {})[0] === 'ok'
  } catch {
    return false
  }
}

function ensureSchema(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS windows (
      id TEXT PRIMARY KEY,
      active_tab_id TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tabs (
      id TEXT PRIMARY KEY,
      window_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      group_id TEXT,
      position REAL NOT NULL,
      visited_at INTEGER NOT NULL DEFAULT 0,
      extra_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_tabs_window_pos ON tabs(window_id, position, id);

    CREATE TABLE IF NOT EXISTS history (
      url TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      visit_count INTEGER NOT NULL DEFAULT 1,
      last_visit_ms INTEGER NOT NULL,
      frecency REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_history_frecency ON history(frecency DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS history_fts USING fts5(
      url,
      title,
      content='history',
      content_rowid='rowid'
    );

    CREATE TRIGGER IF NOT EXISTS history_ai AFTER INSERT ON history BEGIN
      INSERT INTO history_fts(rowid, url, title) VALUES (new.rowid, new.url, new.title);
    END;
    CREATE TRIGGER IF NOT EXISTS history_ad AFTER DELETE ON history BEGIN
      INSERT INTO history_fts(history_fts, rowid, url, title) VALUES ('delete', old.rowid, old.url, old.title);
    END;
    CREATE TRIGGER IF NOT EXISTS history_au AFTER UPDATE ON history BEGIN
      INSERT INTO history_fts(history_fts, rowid, url, title) VALUES ('delete', old.rowid, old.url, old.title);
      INSERT INTO history_fts(rowid, url, title) VALUES (new.rowid, new.url, new.title);
    END;

    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT '',
      position REAL NOT NULL,
      updated_at INTEGER NOT NULL,
      extra_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_bookmarks_pos ON bookmarks(position, id);

    INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '${BROWSER_STORAGE_SCHEMA_VERSION}');
    INSERT OR IGNORE INTO meta(key, value) VALUES ('applied_seq', '0');
  `)
  const bookmarkCols = db.prepare('PRAGMA table_info(bookmarks)').all() as Array<{ name?: string }>
  if (!bookmarkCols.some((c) => c.name === 'extra_json')) {
    db.exec("ALTER TABLE bookmarks ADD COLUMN extra_json TEXT NOT NULL DEFAULT '{}'")
  }
}

export type BrowserStorageStats = {
  reads: number
  writes: number
  appliedSeq: number
  quarantinedCorruptPath: string | null
  recoveredFromBackup: string | null
}

/**
 * SQLite WAL browser workspace store with tiered snapshot boot, zero-recompute FTS5 frecency,
 * corruption quarantine, byte-verified migration backup, and never-start-empty invariant.
 */
export function openBrowserStorage(
  dbPath: string,
  options?: { allowSilentEmptyOnBackup?: boolean },
) {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
  let quarantinedCorruptPath: string | null = null
  let recoveredFromBackup: string | null = null
  let reads = 0
  let writes = 0

  const quarantineAndReopen = (): DatabaseSync => {
    const stamp = Date.now()
    const corruptPath = `${dbPath}.corrupt-${stamp}`
    if (existsSync(dbPath)) {
      renameSync(dbPath, corruptPath)
      quarantinedCorruptPath = corruptPath
    }
    for (const suffix of ['-wal', '-shm']) {
      if (existsSync(`${dbPath}${suffix}`)) {
        renameSync(`${dbPath}${suffix}`, `${corruptPath}${suffix}`)
      }
    }
    const fresh = new DatabaseSync(dbPath)
    ensureSchema(fresh)
    return fresh
  }

  let db: DatabaseSync
  let corrupted = false
  try {
    db = new DatabaseSync(dbPath)
    if (!runQuickCheck(db)) {
      corrupted = true
      db.close()
    }
  } catch {
    corrupted = true
    db = null as unknown as DatabaseSync
  }

  if (corrupted) {
    db = quarantineAndReopen()
  } else {
    ensureSchema(db)
  }
  db.exec('PRAGMA optimize = 0x10002;')

  const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?')
  const setMetaStmt = db.prepare(
    'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
  const historyLookupStmt = db.prepare('SELECT visit_count, title FROM history WHERE url = ?')
  const historyUpsertStmt = db.prepare(`
    INSERT INTO history(url, title, visit_count, last_visit_ms, frecency)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET
      title = excluded.title,
      visit_count = excluded.visit_count,
      last_visit_ms = excluded.last_visit_ms,
      frecency = excluded.frecency
  `)
  const searchHistoryFtsStmt = db.prepare(`
    SELECT h.url, h.title, h.visit_count, h.last_visit_ms, h.frecency
    FROM history_fts f
    JOIN history h ON h.rowid = f.rowid
    WHERE history_fts MATCH ?
    ORDER BY h.frecency DESC
    LIMIT ?
  `)
  const searchHistoryRecentStmt = db.prepare(`
    SELECT url, title, visit_count, last_visit_ms, frecency
    FROM history
    ORDER BY frecency DESC
    LIMIT ?
  `)

  const getMeta = (key: string): string | null => {
    const row = getMetaStmt.get(key) as { value?: string } | undefined
    return row?.value ?? null
  }
  const setMeta = (key: string, value: string) => {
    setMetaStmt.run(key, value)
  }
  const bumpAppliedSeq = (): number => {
    const next = Number(getMeta('applied_seq') ?? '0') + 1
    setMeta('applied_seq', String(next))
    return next
  }

  const runTransaction = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* ignore rollback failure */
      }
      throw error
    }
  }

  const importLegacyPayload = (
    payload: LegacyMigrationPayload,
  ): { tabs: number; history: number; bookmarks: number } => {
    const tabs = payload.tabs ?? []
    const history = payload.history ?? []
    const bookmarks = payload.bookmarks ?? []
    const windows = payload.windows ?? []
    const now = Date.now()

    const counts = runTransaction(() => {
      if (payload.activeWindowId) setMeta('active_window_id', payload.activeWindowId)
      const upsertWindow = db.prepare(
        'INSERT INTO windows(id, active_tab_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET active_tab_id = excluded.active_tab_id, updated_at = excluded.updated_at',
      )
      for (const win of windows) {
        upsertWindow.run(
          safeText(win.id, 'main'),
          safeNullableText(win.activeTabId),
          safeNumber(win.updatedAt, now),
        )
      }
      const upsertTab = db.prepare(`
        INSERT INTO tabs(id, window_id, url, title, profile_id, pinned, group_id, position, visited_at, extra_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          window_id = excluded.window_id,
          url = excluded.url,
          title = excluded.title,
          profile_id = excluded.profile_id,
          pinned = excluded.pinned,
          group_id = excluded.group_id,
          position = excluded.position,
          visited_at = excluded.visited_at,
          extra_json = excluded.extra_json
      `)
      tabs.forEach((tab, index) => {
        const winId = safeText(tab.windowId ?? payload.activeWindowId, 'main')
        upsertWindow.run(winId, null, now)
        upsertTab.run(
          safeText(tab.id),
          winId,
          stripOAuthSensitiveParams(safeText(tab.url)),
          safeText(tab.title),
          safeText(tab.profileId, 'default'),
          tab.pinned ? 1 : 0,
          safeNullableText(tab.groupId),
          safeNumber(tab.position, index),
          safeNumber(tab.visitedAt, 0),
          encodeExtraJson(tab.extra, tab.payloadJson),
        )
      })
      const upsertHistory = db.prepare(`
        INSERT INTO history(url, title, visit_count, last_visit_ms, frecency)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(url) DO UPDATE SET
          title = CASE WHEN excluded.title != '' THEN excluded.title ELSE history.title END,
          visit_count = MAX(history.visit_count, excluded.visit_count),
          last_visit_ms = MAX(history.last_visit_ms, excluded.last_visit_ms),
          frecency = MAX(history.frecency, excluded.frecency)
      `)
      for (const item of history) {
        const cleanUrl = stripOAuthSensitiveParams(safeText(item.url))
        const visitCount = Math.max(1, safeNumber(item.visitCount, 1))
        const lastVisitMs = safeNumber(item.lastVisitMs, now)
        upsertHistory.run(
          cleanUrl,
          safeText(item.title),
          visitCount,
          lastVisitMs,
          computeZeroRecomputeFrecency(visitCount, lastVisitMs),
        )
      }
      const upsertBookmark = db.prepare(`
        INSERT INTO bookmarks(id, url, title, folder, position, updated_at, extra_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          url = excluded.url,
          title = excluded.title,
          folder = excluded.folder,
          position = excluded.position,
          updated_at = excluded.updated_at,
          extra_json = excluded.extra_json
      `)
      bookmarks.forEach((bm, index) => {
        upsertBookmark.run(
          safeText(bm.id),
          stripOAuthSensitiveParams(safeText(bm.url)),
          safeText(bm.title),
          safeText(bm.folder),
          safeNumber(bm.position, index),
          safeNumber(bm.updatedAt, now),
          encodeExtraJson(bm.extra, bm.payloadJson),
        )
      })
      bumpAppliedSeq()
      writes++
      return { tabs: tabs.length, history: history.length, bookmarks: bookmarks.length }
    })
    return counts
  }

  // Never-start-empty invariant: if DB has zero tabs/bookmarks/history AND a readable
  // premigration backup exists (e.g., after corruption quarantine or partial upgrade), recover it!
  const tabCount = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM tabs').get() as { c?: number } | undefined)?.c ?? 0,
  )
  const bmCount = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM bookmarks').get() as { c?: number } | undefined)?.c ?? 0,
  )
  if (tabCount === 0 && bmCount === 0 && !options?.allowSilentEmptyOnBackup) {
    for (const bakPath of findPremigrationBackups(dbPath)) {
      try {
        const parsed = JSON.parse(readFileSync(bakPath, 'utf8')) as LegacyMigrationPayload
        if ((parsed.tabs?.length ?? 0) > 0 || (parsed.bookmarks?.length ?? 0) > 0) {
          importLegacyPayload(parsed)
          recoveredFromBackup = bakPath
          break
        }
      } catch {
        /* Try next backup if one is unreadable. */
      }
    }
  }

  const saveWindowTabs = (
    windowId: string,
    activeTabId: string | null,
    tabs: readonly StoredBrowserTab[],
    options?: { markActiveWindow?: boolean },
  ): number => {
    const now = Date.now()
    const safeWindowId = safeText(windowId, 'main')
    return runTransaction(() => {
      db.prepare(
        'INSERT INTO windows(id, active_tab_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET active_tab_id = excluded.active_tab_id, updated_at = excluded.updated_at',
      ).run(safeWindowId, safeNullableText(activeTabId), now)
      if (options?.markActiveWindow) setMeta('active_window_id', safeWindowId)
      db.prepare('DELETE FROM tabs WHERE window_id = ?').run(safeWindowId)
      const insertTab = db.prepare(`
        INSERT INTO tabs(id, window_id, url, title, profile_id, pinned, group_id, position, visited_at, extra_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      tabs.forEach((tab, index) => {
        insertTab.run(
          safeText(tab.id),
          safeWindowId,
          stripOAuthSensitiveParams(safeText(tab.url)),
          safeText(tab.title),
          safeText(tab.profileId, 'default'),
          tab.pinned ? 1 : 0,
          safeNullableText(tab.groupId),
          safeNumber(tab.position, index),
          safeNumber(tab.visitedAt, 0),
          encodeExtraJson(tab.extra, tab.payloadJson),
        )
      })
      const seq = bumpAppliedSeq()
      writes++
      return seq
    })
  }

  const saveBookmarks = (bookmarks: readonly StoredBrowserBookmark[]): number => {
    const now = Date.now()
    return runTransaction(() => {
      db.prepare('DELETE FROM bookmarks').run()
      const insert = db.prepare(
        'INSERT INTO bookmarks(id, url, title, folder, position, updated_at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      bookmarks.forEach((bm, index) => {
        insert.run(
          safeText(bm.id),
          stripOAuthSensitiveParams(safeText(bm.url)),
          safeText(bm.title),
          safeText(bm.folder),
          safeNumber(bm.position, index),
          safeNumber(bm.updatedAt, now),
          encodeExtraJson(bm.extra, bm.payloadJson),
        )
      })
      const seq = bumpAppliedSeq()
      writes++
      return seq
    })
  }

  const recordVisit = (url: string, title = '', now = Date.now()): StoredBrowserHistoryRow => {
    const cleanUrl = stripOAuthSensitiveParams(safeText(url))
    const safeTitle = safeText(title)
    const safeNow = safeNumber(now, Date.now())
    return runTransaction(() => {
      const existing = historyLookupStmt.get(cleanUrl) as
        | { visit_count?: number; title?: string }
        | undefined
      const visitCount = (existing?.visit_count ?? 0) + 1
      const finalTitle = safeTitle || existing?.title || ''
      const frecency = computeZeroRecomputeFrecency(visitCount, safeNow)
      historyUpsertStmt.run(cleanUrl, finalTitle, visitCount, safeNow, frecency)
      bumpAppliedSeq()
      writes++
      return { url: cleanUrl, title: finalTitle, visitCount, lastVisitMs: safeNow, frecency }
    })
  }

  const searchHistory = (query: string, limit = 20): StoredBrowserHistoryRow[] => {
    reads++
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const ftsQuery = escapeFtsPrefixQuery(query)
    const rows = ftsQuery
      ? (searchHistoryFtsStmt.all(ftsQuery, clampedLimit) as Array<Record<string, unknown>>)
      : (searchHistoryRecentStmt.all(clampedLimit) as Array<Record<string, unknown>>)
    return rows.map((row) => ({
      url: String(row.url),
      title: String(row.title),
      visitCount: Number(row.visit_count),
      lastVisitMs: Number(row.last_visit_ms),
      frecency: Number(row.frecency),
    }))
  }

  /**
   * Tiered boot in a SINGLE consistent SQLite snapshot transaction:
   * - `boot` loads only the active window + its tabs (fast path for first paint)
   * - `deferred` loads remaining windows, background tabs, and bookmarks
   * Invariant: `mergeTieredSnapshots(loadTieredSnapshot(win))` === `loadFullSnapshot()`.
   */
  const loadTieredSnapshot = (requestedActiveWindowId?: string): TieredBootSnapshot => {
    reads++
    db.exec('BEGIN DEFERRED')
    try {
      const schemaVersion = Number(
        getMeta('schema_version') ?? String(BROWSER_STORAGE_SCHEMA_VERSION),
      )
      const appliedSeq = Number(getMeta('applied_seq') ?? '0')
      const activeWindowId = requestedActiveWindowId ?? getMeta('active_window_id')

      const activeWinRow = activeWindowId
        ? (db
            .prepare('SELECT id, active_tab_id, updated_at FROM windows WHERE id = ?')
            .get(activeWindowId) as Record<string, unknown> | undefined)
        : undefined
      const bootTabs = activeWindowId
        ? (
            db
              .prepare('SELECT * FROM tabs WHERE window_id = ? ORDER BY position ASC, id ASC')
              .all(activeWindowId) as Array<Record<string, unknown>>
          ).map(parseTabRow)
        : []

      const otherWinRows = activeWindowId
        ? (db
            .prepare(
              'SELECT id, active_tab_id, updated_at FROM windows WHERE id != ? ORDER BY id ASC',
            )
            .all(activeWindowId) as Array<Record<string, unknown>>)
        : (db
            .prepare('SELECT id, active_tab_id, updated_at FROM windows ORDER BY id ASC')
            .all() as Array<Record<string, unknown>>)
      const deferredTabs = activeWindowId
        ? (
            db
              .prepare(
                'SELECT * FROM tabs WHERE window_id != ? ORDER BY window_id ASC, position ASC, id ASC',
              )
              .all(activeWindowId) as Array<Record<string, unknown>>
          ).map(parseTabRow)
        : (
            db
              .prepare('SELECT * FROM tabs ORDER BY window_id ASC, position ASC, id ASC')
              .all() as Array<Record<string, unknown>>
          ).map(parseTabRow)
      const bookmarks = (
        db.prepare('SELECT * FROM bookmarks ORDER BY position ASC, id ASC').all() as Array<
          Record<string, unknown>
        >
      ).map(parseBookmarkRow)

      db.exec('COMMIT')
      return {
        boot: {
          schemaVersion,
          appliedSeq,
          activeWindowId,
          activeWindow: activeWinRow
            ? {
                id: String(activeWinRow.id),
                activeTabId:
                  typeof activeWinRow.active_tab_id === 'string'
                    ? activeWinRow.active_tab_id
                    : null,
                updatedAt: Number(activeWinRow.updated_at),
              }
            : null,
          tabs: bootTabs,
        },
        deferred: {
          windows: otherWinRows.map((row) => ({
            id: String(row.id),
            activeTabId: typeof row.active_tab_id === 'string' ? row.active_tab_id : null,
            updatedAt: Number(row.updated_at),
          })),
          tabs: deferredTabs,
          bookmarks,
        },
      }
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* ignore */
      }
      throw error
    }
  }

  const loadFullSnapshot = (): BrowserStorageSnapshot => {
    reads++
    db.exec('BEGIN DEFERRED')
    try {
      const schemaVersion = Number(
        getMeta('schema_version') ?? String(BROWSER_STORAGE_SCHEMA_VERSION),
      )
      const appliedSeq = Number(getMeta('applied_seq') ?? '0')
      const activeWindowId = getMeta('active_window_id')
      const windows = (
        db
          .prepare('SELECT id, active_tab_id, updated_at FROM windows ORDER BY id ASC')
          .all() as Array<Record<string, unknown>>
      ).map((row) => ({
        id: String(row.id),
        activeTabId: typeof row.active_tab_id === 'string' ? row.active_tab_id : null,
        updatedAt: Number(row.updated_at),
      }))
      const tabs = (
        db
          .prepare('SELECT * FROM tabs ORDER BY window_id ASC, position ASC, id ASC')
          .all() as Array<Record<string, unknown>>
      ).map(parseTabRow)
      const bookmarks = (
        db.prepare('SELECT * FROM bookmarks ORDER BY position ASC, id ASC').all() as Array<
          Record<string, unknown>
        >
      ).map(parseBookmarkRow)
      db.exec('COMMIT')
      return { schemaVersion, appliedSeq, activeWindowId, windows, tabs, bookmarks }
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* ignore */
      }
      throw error
    }
  }

  /**
   * Crash-safe migration from legacy JSON state:
   * 1. Copies raw JSON to `<dir>/<base>.premigration-<ts>.bak` and verifies byte-for-byte equality.
   * 2. Imports all tabs, history, and bookmarks in a single transaction.
   * 3. Verifies round-trip row counts match before marking migration complete.
   */
  const migrateFromLegacyJson = (legacyJsonPath: string) => {
    const sourceBytes = readFileSync(legacyJsonPath)
    const bakPath = `${dbPath}.premigration-${Date.now()}.bak`
    const tmpBak = `${bakPath}.tmp`
    writeFileSync(tmpBak, sourceBytes, { mode: 0o600 })
    renameSync(tmpBak, bakPath)
    const verifiedBytes = readFileSync(bakPath)
    if (Buffer.compare(sourceBytes, verifiedBytes) !== 0) {
      throw new Error('Premigration backup byte verification failed; aborting migration.')
    }
    const payload = JSON.parse(sourceBytes.toString('utf8')) as LegacyMigrationPayload
    const imported = importLegacyPayload(payload)
    const full = loadFullSnapshot()
    if (full.tabs.length < imported.tabs || full.bookmarks.length < imported.bookmarks) {
      throw new Error(
        `Migration round-trip count mismatch: expected >= ${imported.tabs} tabs / ${imported.bookmarks} bookmarks, got ${full.tabs.length} / ${full.bookmarks.length}`,
      )
    }
    return { backupPath: bakPath, imported }
  }

  const createBackupCopy = (targetPath: string) => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const tmp = `${targetPath}.tmp`
    copyFileSync(dbPath, tmp)
    renameSync(tmp, targetPath)
    return targetPath
  }

  return {
    dbPath,
    saveWindowTabs,
    saveBookmarks,
    recordVisit,
    searchHistory,
    loadTieredSnapshot,
    loadFullSnapshot,
    migrateFromLegacyJson,
    createBackupCopy,
    stats: (): BrowserStorageStats => ({
      reads,
      writes,
      appliedSeq: Number(getMeta('applied_seq') ?? '0'),
      quarantinedCorruptPath,
      recoveredFromBackup,
    }),
    close: () => db.close(),
  }
}

export type BrowserStorage = ReturnType<typeof openBrowserStorage>

/**
 * Coalescing bounded writer mailbox for `BrowserStorage`.
 * Collapses bursty per-window tab saves so rapid typing/tab switching never saturates disk,
 * while tracking monotonic `appliedSeq` and exact queued/coalesced/flushed counters.
 */
export function createCoalescingStorageWriter(
  store: BrowserStorage,
  options?: { maxQueueSize?: number; debounceMs?: number; onError?: (error: unknown) => void },
) {
  const maxQueueSize = Math.max(1, Math.floor(options?.maxQueueSize ?? 128))
  const debounceMs = Math.max(0, Math.floor(options?.debounceMs ?? 25))
  const onError =
    options?.onError ??
    ((error: unknown) => {
      console.error('[browser-storage] Failed to flush queued writes:', error)
    })
  const pendingWindows = new Map<
    string,
    { activeTabId: string | null; tabs: readonly StoredBrowserTab[]; markActiveWindow?: boolean }
  >()
  let pendingBookmarks: readonly StoredBrowserBookmark[] | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let queuedWrites = 0
  let coalescedWrites = 0
  let flushedWrites = 0
  let appliedSeq = store.stats().appliedSeq

  const flush = (): number => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    const windowsToFlush = [...pendingWindows.entries()]
    pendingWindows.clear()
    const bookmarksToFlush = pendingBookmarks
    pendingBookmarks = null
    for (const [windowId, entry] of windowsToFlush) {
      appliedSeq = store.saveWindowTabs(windowId, entry.activeTabId, entry.tabs, {
        markActiveWindow: entry.markActiveWindow,
      })
      flushedWrites++
    }
    if (bookmarksToFlush !== null) {
      appliedSeq = store.saveBookmarks(bookmarksToFlush)
      flushedWrites++
    }
    return appliedSeq
  }

  const flushSafely = () => {
    try {
      flush()
    } catch (error) {
      onError(error)
    }
  }

  const scheduleFlush = () => {
    if (pendingWindows.size >= maxQueueSize) {
      flush()
      return
    }
    if (timer) return
    if (debounceMs === 0) {
      timer = setTimeout(flushSafely, 0)
    } else {
      timer = setTimeout(flushSafely, debounceMs)
    }
  }

  return {
    enqueueWindowTabs(
      windowId: string,
      activeTabId: string | null,
      tabs: readonly StoredBrowserTab[],
      opts?: { markActiveWindow?: boolean },
    ) {
      queuedWrites++
      if (pendingWindows.has(windowId)) coalescedWrites++
      pendingWindows.set(windowId, {
        activeTabId,
        tabs,
        markActiveWindow: opts?.markActiveWindow,
      })
      scheduleFlush()
    },
    enqueueBookmarks(bookmarks: readonly StoredBrowserBookmark[]) {
      queuedWrites++
      if (pendingBookmarks !== null) coalescedWrites++
      pendingBookmarks = bookmarks
      scheduleFlush()
    },
    flush,
    stats: () => ({
      queuedWrites,
      coalescedWrites,
      flushedWrites,
      pendingCount: pendingWindows.size + (pendingBookmarks ? 1 : 0),
      appliedSeq,
    }),
  }
}
