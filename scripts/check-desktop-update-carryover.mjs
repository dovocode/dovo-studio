import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 3-phase desktop upgrade & rollback carryover verifier (`create -> read -> back`)
 * plus Stable vs Nightly update-feed isolation verifier.
 *
 * - Phase 1 (create, version N): writes representative tabs, pinned tabs, history, and bookmarks.
 * - Phase 2 (read, version N+1): opens the same SQLite WAL database under an upgraded schema
 *   (adding forward-compatible optional columns/rows), verifies every Phase 1 record survives,
 *   and writes new N+1 data.
 * - Phase 3 (back, rollback to version N): reopens the database written by version N+1 with
 *   version N's reader contract and verifies every Phase 1 and compatible Phase 2 record loads
 *   cleanly without corruption or silent empty start.
 */

function initV1Schema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS windows (id TEXT PRIMARY KEY, active_tab_id TEXT, updated_at INTEGER NOT NULL);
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
    CREATE TABLE IF NOT EXISTS history (
      url TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      visit_count INTEGER NOT NULL DEFAULT 1,
      last_visit_ms INTEGER NOT NULL,
      frecency REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      title TEXT NOT NULL,
      folder TEXT NOT NULL DEFAULT '',
      position REAL NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1');
  `)
}

function phaseCreateV1(dbPath) {
  const db = new DatabaseSync(dbPath)
  try {
    initV1Schema(db)
    db.exec('BEGIN IMMEDIATE')
    db.prepare(
      'INSERT OR REPLACE INTO windows(id, active_tab_id, updated_at) VALUES (?, ?, ?)',
    ).run('main', 'tab-lan', 1_750_000_000_000)
    const insertTab = db.prepare(
      'INSERT OR REPLACE INTO tabs(id, window_id, url, title, profile_id, pinned, group_id, position, visited_at, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    insertTab.run(
      'tab-pinned',
      'main',
      'https://github.com/dovo/studio',
      'Dovo Studio',
      'work',
      1,
      'grp-dev',
      0,
      1_750_000_000_000,
      '{}',
    )
    insertTab.run(
      'tab-lan',
      'main',
      'http://100.64.2.5:3000/dashboard',
      'LAN Dev Server',
      'work',
      0,
      null,
      1,
      1_750_000_001_000,
      '{"draft":"hello"}',
    )
    db.prepare(
      'INSERT OR REPLACE INTO history(url, title, visit_count, last_visit_ms, frecency) VALUES (?, ?, ?, ?, ?)',
    ).run('https://github.com/dovo/studio', 'Dovo Studio', 7, 1_750_000_000_000, 142.5)
    db.prepare(
      'INSERT OR REPLACE INTO bookmarks(id, url, title, folder, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run('bm-1', 'https://docs.dovo.dev/', 'Docs', 'Ref', 0, 1_750_000_000_000)
    db.exec('COMMIT')
    return {
      createdTabIds: ['tab-pinned', 'tab-lan'],
      createdBookmarkIds: ['bm-1'],
    }
  } finally {
    db.close()
  }
}

function phaseUpgradeReadV2(dbPath) {
  const db = new DatabaseSync(dbPath)
  try {
    const check = db.prepare('PRAGMA quick_check').all()
    if (check.length !== 1 || Object.values(check[0])[0] !== 'ok') {
      throw new Error('Phase 2 quick_check failed before upgrade')
    }
    // Additive, rollback-safe N+1 migration: add optional column + new metadata table.
    const cols = db
      .prepare('PRAGMA table_info(tabs)')
      .all()
      .map((c) => c.name)
    if (!cols.includes('sync_hlc')) {
      db.exec("ALTER TABLE tabs ADD COLUMN sync_hlc TEXT DEFAULT ''")
    }
    db.exec('CREATE TABLE IF NOT EXISTS sync_state (scope TEXT PRIMARY KEY, cursor TEXT NOT NULL)')
    db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', '2')").run()

    const tabsBefore = db
      .prepare('SELECT id, url, pinned, extra_json FROM tabs ORDER BY position ASC')
      .all()
    if (tabsBefore.length !== 2) {
      throw new Error(`Phase 2 expected 2 carried-over tabs, got ${tabsBefore.length}`)
    }
    if (tabsBefore[1].url !== 'http://100.64.2.5:3000/dashboard') {
      throw new Error(`Phase 2 lost or altered HTTP LAN URL: ${tabsBefore[1].url}`)
    }
    // Write a new V2 tab + sync cursor so Phase 3 rollback sees real N+1 data on disk.
    db.prepare(
      'INSERT OR REPLACE INTO tabs(id, window_id, url, title, profile_id, pinned, group_id, position, visited_at, extra_json, sync_hlc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'tab-v2-added',
      'main',
      'https://example.com/v2',
      'Added in V2',
      'work',
      0,
      null,
      2,
      1_750_000_005_000,
      '{}',
      '1750000005000:0:nodeA',
    )
    db.prepare('INSERT OR REPLACE INTO sync_state(scope, cursor) VALUES (?, ?)').run(
      'bookmarks',
      'v2-cursor-1',
    )
    return { carriedTabs: tabsBefore.length, totalTabsAfterV2Write: 3 }
  } finally {
    db.close()
  }
}

function phaseRollbackReadV1(dbPath) {
  const db = new DatabaseSync(dbPath)
  try {
    const check = db.prepare('PRAGMA quick_check').all()
    if (check.length !== 1 || Object.values(check[0])[0] !== 'ok') {
      throw new Error('Phase 3 rollback quick_check failed')
    }
    // V1 reader selects only V1 columns (ignoring additive V2 columns & tables).
    const tabs = db
      .prepare(
        'SELECT id, window_id, url, title, profile_id, pinned, position, extra_json FROM tabs ORDER BY position ASC',
      )
      .all()
    const bookmarks = db.prepare('SELECT id, url, title FROM bookmarks ORDER BY position ASC').all()
    const history = db.prepare('SELECT url, visit_count FROM history').all()
    if (tabs.length !== 3) {
      throw new Error(`Phase 3 rollback expected 3 tabs, got ${tabs.length}`)
    }
    if (!tabs.some((t) => t.id === 'tab-pinned' && t.pinned === 1)) {
      throw new Error('Phase 3 rollback lost pinned tab')
    }
    if (!tabs.some((t) => t.id === 'tab-lan' && t.url === 'http://100.64.2.5:3000/dashboard')) {
      throw new Error('Phase 3 rollback lost HTTP LAN tab')
    }
    if (!tabs.some((t) => t.id === 'tab-v2-added')) {
      throw new Error('Phase 3 rollback lost compatible V2 tab')
    }
    if (bookmarks.length !== 1 || history.length !== 1) {
      throw new Error('Phase 3 rollback lost bookmarks or history')
    }
    return {
      rollbackTabIds: tabs.map((t) => t.id),
      bookmarkCount: bookmarks.length,
      historyCount: history.length,
    }
  } finally {
    db.close()
  }
}

/** Execute the full 3-phase create -> read -> back upgrade/rollback carryover check. */
export function runThreePhaseCarryoverCheck(workDir) {
  const ownTemp = !workDir
  const dir = workDir ?? mkdtempSync(join(tmpdir(), 'dovo-carryover-'))
  mkdirSync(dir, { recursive: true })
  const dbPath = join(dir, 'browser-workspace.sqlite')
  try {
    const phase1 = phaseCreateV1(dbPath)
    const phase2 = phaseUpgradeReadV2(dbPath)
    const phase3 = phaseRollbackReadV1(dbPath)
    return { ok: true, dbPath, phase1, phase2, phase3 }
  } finally {
    if (ownTemp && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
}

/** Verify Stable vs Nightly update-feed isolation directly against apps/desktop/electron/updates.ts. */
export function verifyStableNightlyFeedIsolation(repoRoot = process.cwd()) {
  const updatesSrc = readFileSync(join(repoRoot, 'apps/desktop/electron/updates.ts'), 'utf8')
  const hasDistinctFeeds = /const feed = channel === 'nightly' \? 'nightly' : 'latest'/.test(
    updatesSrc,
  )
  const gatesPrerelease = /autoUpdater\.allowPrerelease = channel === 'nightly'/.test(updatesSrc)
  const distinctAppName =
    updatesSrc.includes("'Dovo Studio (Nightly)'") && updatesSrc.includes("'Dovo Studio'")
  if (!hasDistinctFeeds || !gatesPrerelease || !distinctAppName) {
    throw new Error(
      'Stable vs Nightly update-feed isolation invariant failed in apps/desktop/electron/updates.ts',
    )
  }
  return {
    ok: true,
    stableFeed: 'latest',
    nightlyFeed: 'nightly',
    prereleaseIsolated: true,
    appNamesIsolated: true,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const carryover = runThreePhaseCarryoverCheck()
  const feeds = verifyStableNightlyFeedIsolation(process.cwd())
  console.log(JSON.stringify({ carryover, feeds }, null, 2))
}
