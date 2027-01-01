import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decompressText } from './compression.js'
import { openDatabase } from './database.js'
import {
  migrateLegacyTelemetryTables,
  openTelemetryDatabase,
  telemetryDatabasePath,
} from './telemetry-db.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('telemetry companion database', () => {
  it('shares the same handle for :memory: databases', () => {
    const db = openDatabase(':memory:')
    try {
      expect(openTelemetryDatabase(db)).toBe(db)
    } finally {
      db.close()
    }
  })

  it('opens sibling telemetry.sqlite with INCREMENTAL auto_vacuum, migrates legacy tables, and closes with core db', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-telemetry-'))
    tempDirs.push(dir)
    const corePath = join(dir, 'runtime.sqlite')
    const coreDb = openDatabase(corePath)
    coreDb.exec(`
      CREATE TABLE activity (id TEXT PRIMARY KEY, time TEXT NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE activity_tool_index (id TEXT PRIMARY KEY, scope TEXT NOT NULL, turn_id TEXT, tool_id TEXT, has_blocks INTEGER NOT NULL DEFAULT 0, terminal_input TEXT, provider_tool INTEGER NOT NULL DEFAULT 0, provider_session_id TEXT);
      CREATE TABLE pull_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE pull_cache_aliases (cwd TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY(cwd, scope));
      CREATE TABLE peer_pull_cache (key TEXT PRIMARY KEY, scope TEXT NOT NULL, value TEXT NOT NULL, fetched INTEGER NOT NULL);
      CREATE TABLE thread_search (key TEXT PRIMARY KEY, search_text TEXT NOT NULL);
    `)
    const largePayload = JSON.stringify({ output: 'hello telemetry '.repeat(100) })
    coreDb
      .prepare('INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?)')
      .run('a1', '2026-01-01T00:00:00.000Z', 'tool', 'task-1', 'Run tool', largePayload)
    coreDb
      .prepare('INSERT INTO activity_tool_index VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('a1', 'task-1', 't1', 'call-1', 0, null, 0, null)
    coreDb.prepare('INSERT INTO pull_cache VALUES (?, ?, ?)').run('k1', '{"ok":true}', 123)
    coreDb.prepare('INSERT INTO pull_cache_aliases VALUES (?, ?)').run('/repo', 'scope-1')
    coreDb
      .prepare('INSERT INTO peer_pull_cache VALUES (?, ?, ?, ?)')
      .run('pk1', 'scope-1', '{"pr":1}', 456)
    coreDb.prepare('INSERT INTO thread_search VALUES (?, ?)').run('msg-1', 'searchable text')

    const telemetryDb = openTelemetryDatabase(coreDb)
    expect(telemetryDb).not.toBe(coreDb)
    expect(existsSync(telemetryDatabasePath(corePath))).toBe(true)
    expect(telemetryDb.pragma('auto_vacuum', { simple: true })).toBe(2)

    const migrated = migrateLegacyTelemetryTables(coreDb, telemetryDb)
    expect(migrated.movedActivityRows).toBe(1)
    expect(migrated.movedActivityToolIndexRows).toBe(1)
    expect(migrated.movedPullCacheRows).toBe(1)
    expect(migrated.movedPeerCacheRows).toBe(1)

    // Legacy tables dropped from core runtime.sqlite.
    for (const table of [
      'activity',
      'activity_tool_index',
      'pull_cache',
      'pull_cache_aliases',
      'peer_pull_cache',
      'thread_search',
    ]) {
      expect(
        coreDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table),
      ).toBeUndefined()
    }

    // Activity payload moved and zstd-compressed losslessly.
    const row = telemetryDb.prepare('SELECT payload FROM activity WHERE id = ?').get('a1') as {
      payload: string | Buffer
    }
    expect(Buffer.isBuffer(row.payload)).toBe(true)
    expect(decompressText(row.payload)).toBe(largePayload)

    // Rerunning migration is a no-op.
    expect(migrateLegacyTelemetryTables(coreDb, telemetryDb).movedActivityRows).toBe(0)

    // Closing coreDb automatically closes telemetryDb.
    coreDb.close()
    expect(telemetryDb.open).toBe(false)
  })

  it('disables SQLite mmap by default and quarantines a corrupt telemetry.sqlite on startup', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-telemetry-corrupt-'))
    tempDirs.push(dir)
    const corePath = join(dir, 'runtime.sqlite')
    const coreDb = openDatabase(corePath)
    try {
      expect(coreDb.pragma('mmap_size', { simple: true })).toBe(0)
      const telemetryPath = telemetryDatabasePath(corePath)
      writeFileSync(telemetryPath, 'not-a-valid-sqlite-database-header')

      const telemetryDb = openTelemetryDatabase(coreDb)
      expect(telemetryDb).not.toBe(coreDb)
      expect(telemetryDb.pragma('mmap_size', { simple: true })).toBe(0)
      expect(telemetryDb.pragma('quick_check', { simple: true })).toBe('ok')
      const files = readdirSync(dir)
      expect(files.some((file) => file.startsWith('telemetry.sqlite.corrupt.'))).toBe(true)
    } finally {
      coreDb.close()
    }
  })
})
