import Database from 'better-sqlite3'
import { chmodSync, existsSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { compressText } from './compression.js'
import { prepareDatabaseDirectory } from './database-directory.js'

const companionMap = new WeakMap<Database.Database, Database.Database>()
const wrappedClose = new WeakSet<Database.Database>()

export function telemetryDatabasePath(coreDbPath: string): string {
  return join(dirname(resolve(coreDbPath)), 'telemetry.sqlite')
}

function hasTable(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

function bindCloseLifecycle(coreDb: Database.Database, companion: Database.Database) {
  if (wrappedClose.has(coreDb)) return
  wrappedClose.add(coreDb)
  const originalClose = coreDb.close.bind(coreDb)
  coreDb.close = function closeWithTelemetry() {
    try {
      if (companion.open) companion.close()
    } catch {
      // Best-effort close of companion telemetry database.
    }
    return originalClose()
  }
}

function isCorruptSqliteError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const code = 'code' in error ? String(error.code) : ''
  return (
    code === 'SQLITE_CORRUPT' ||
    code === 'SQLITE_NOTADB' ||
    /database disk image is malformed|file is not a database/i.test(error.message)
  )
}

function quarantineCorruptTelemetryFiles(path: string) {
  const stamp = Date.now()
  for (const suffix of ['', '-wal', '-shm']) {
    const source = `${path}${suffix}`
    if (!existsSync(source)) continue
    try {
      renameSync(source, `${path}.corrupt.${stamp}${suffix}`)
    } catch {
      // Best-effort quarantine; leave untouched if another handle prevents rename.
    }
  }
}

function configureTelemetryDatabase(path: string): Database.Database {
  const db = new Database(path)
  try {
    if (Number(db.pragma('page_count', { simple: true })) === 0) {
      db.pragma('auto_vacuum = INCREMENTAL')
    }
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('busy_timeout = 5000')
    db.pragma('temp_store = MEMORY')
    db.pragma('cache_size = -16000')
    // Keep mmap disabled by default so external truncation or FUSE/I/O errors cannot SIGBUS.
    const rawMmap = Number(process.env.DOVO_SQLITE_MMAP_BYTES ?? 0)
    const mmapBytes = Number.isSafeInteger(rawMmap) && rawMmap > 0 ? rawMmap : 0
    db.pragma(`mmap_size = ${mmapBytes}`)
    db.exec('CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
    chmodSync(path, 0o600)
    db.pragma('optimize = 0x10002')
    return db
  } catch (error) {
    try {
      db.close()
    } catch {
      // Ignore secondary close error on a damaged database handle.
    }
    throw error
  }
}

/** Opens (or returns the cached) companion `telemetry.sqlite` database for high-churn logs
 * and rebuildable caches. For `:memory:` databases, returns `coreDb` itself so in-memory
 * tests stay self-contained with zero filesystem side effects. */
export function openTelemetryDatabase(coreDb: Database.Database): Database.Database {
  if (coreDb.memory || coreDb.name === ':memory:') return coreDb
  const existing = companionMap.get(coreDb)
  if (existing && existing.open) return existing

  const path = telemetryDatabasePath(coreDb.name)
  if (coreDb.readonly) {
    if (!existsSync(path)) return coreDb
    const ro = new Database(path, { readonly: true, fileMustExist: true })
    companionMap.set(coreDb, ro)
    bindCloseLifecycle(coreDb, ro)
    return ro
  }

  prepareDatabaseDirectory(dirname(path))
  let db: Database.Database
  try {
    db = configureTelemetryDatabase(path)
  } catch (error) {
    if (!isCorruptSqliteError(error)) throw error
    console.error(
      'Quarantining corrupt telemetry database and recreating fresh companion DB:',
      error,
    )
    quarantineCorruptTelemetryFiles(path)
    db = configureTelemetryDatabase(path)
  }

  companionMap.set(coreDb, db)
  bindCloseLifecycle(coreDb, db)
  return db
}

/** Returns the companion telemetry database for `coreDb`, opening it lazily if needed. */
export function getTelemetryDatabase(coreDb: Database.Database): Database.Database {
  return openTelemetryDatabase(coreDb)
}

export interface TelemetryMigrationResult {
  movedActivityRows: number
  movedActivityToolIndexRows: number
  movedPullCacheRows: number
  movedPeerCacheRows: number
  droppedLegacyTables: string[]
}

/** Expand-contract migration: moves legacy `activity`, `activity_tool_index`, `pull_cache`,
 * `pull_cache_aliases`, `peer_pull_cache`, `shared_retrieval`, `pull_owners`, and `thread_search`
 * out of `runtime.sqlite` into `telemetry.sqlite`, then drops the legacy copies from `runtime.sqlite`.
 * Safe to call repeatedly; already-migrated or `:memory:` databases return zeros immediately. */
export function migrateLegacyTelemetryTables(
  coreDb: Database.Database,
  telemetryDb: Database.Database,
): TelemetryMigrationResult {
  const result: TelemetryMigrationResult = {
    movedActivityRows: 0,
    movedActivityToolIndexRows: 0,
    movedPullCacheRows: 0,
    movedPeerCacheRows: 0,
    droppedLegacyTables: [],
  }
  if (coreDb === telemetryDb || coreDb.readonly || telemetryDb.readonly) return result

  // 1. Migrate activity + activity_tool_index (+ redaction marker so Activity skips re-redacting).
  if (hasTable(coreDb, 'activity')) {
    telemetryDb.exec(`
      CREATE TABLE IF NOT EXISTS activity (
        id TEXT PRIMARY KEY,
        time TEXT NOT NULL,
        kind TEXT NOT NULL,
        scope TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS activity_tool_index (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        turn_id TEXT,
        tool_id TEXT,
        has_blocks INTEGER NOT NULL DEFAULT 0,
        terminal_input TEXT,
        provider_tool INTEGER NOT NULL DEFAULT 0,
        provider_session_id TEXT
      );
    `)
    if (
      hasTable(coreDb, 'documents') &&
      coreDb.prepare("SELECT 1 FROM documents WHERE id = 'activity-redaction-v4'").get()
    ) {
      telemetryDb
        .prepare(
          "INSERT OR IGNORE INTO documents (id, value) VALUES ('activity-redaction-v4', 'done')",
        )
        .run()
    }

    const selectActivity = coreDb.prepare(
      'SELECT rowid AS row, id, time, kind, scope, summary, payload FROM activity WHERE rowid > ? ORDER BY rowid ASC LIMIT 1000',
    )
    const insertActivity = telemetryDb.prepare(
      'INSERT OR IGNORE INTO activity (id, time, kind, scope, summary, payload) VALUES (?, ?, ?, ?, ?, ?)',
    )
    let afterRowId = 0
    for (;;) {
      const batch = selectActivity.all(afterRowId) as Array<{
        row: number
        id: string
        time: string
        kind: string
        scope: string
        summary: string
        payload: string | Buffer
      }>
      if (!batch.length) break
      telemetryDb.transaction(() => {
        for (const row of batch) {
          afterRowId = row.row
          const storedPayload =
            typeof row.payload === 'string' ? compressText(row.payload, 512) : row.payload
          const info = insertActivity.run(
            row.id,
            row.time,
            row.kind,
            row.scope,
            row.summary,
            storedPayload,
          )
          result.movedActivityRows += info.changes
        }
      })()
      if (batch.length < 1000) break
    }

    if (hasTable(coreDb, 'activity_tool_index')) {
      const selectIdx = coreDb.prepare(
        `SELECT rowid AS row, id, scope, turn_id, tool_id, has_blocks, terminal_input, provider_tool, provider_session_id
         FROM activity_tool_index WHERE rowid > ? ORDER BY rowid ASC LIMIT 2000`,
      )
      const insertIdx = telemetryDb.prepare(
        `INSERT OR IGNORE INTO activity_tool_index
         (id, scope, turn_id, tool_id, has_blocks, terminal_input, provider_tool, provider_session_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      let idxRowId = 0
      for (;;) {
        const batch = selectIdx.all(idxRowId) as Array<{
          row: number
          id: string
          scope: string
          turn_id: string | null
          tool_id: string | null
          has_blocks: number
          terminal_input: string | null
          provider_tool: number
          provider_session_id: string | null
        }>
        if (!batch.length) break
        telemetryDb.transaction(() => {
          for (const row of batch) {
            idxRowId = row.row
            const info = insertIdx.run(
              row.id,
              row.scope,
              row.turn_id,
              row.tool_id,
              row.has_blocks,
              row.terminal_input,
              row.provider_tool,
              row.provider_session_id,
            )
            result.movedActivityToolIndexRows += info.changes
          }
        })()
        if (batch.length < 2000) break
      }
    }

    coreDb.transaction(() => {
      coreDb.exec(`
        DROP TRIGGER IF EXISTS activity_tool_index_delete;
        DROP TRIGGER IF EXISTS activity_tool_index_update;
        DROP TRIGGER IF EXISTS activity_tool_index_payload_update;
        DROP TABLE IF EXISTS activity_tool_index;
        DROP TABLE IF EXISTS activity;
      `)
    })()
    result.droppedLegacyTables.push('activity', 'activity_tool_index')
  }

  // 2. Migrate pull_cache + pull_cache_aliases.
  if (hasTable(coreDb, 'pull_cache') || hasTable(coreDb, 'pull_cache_aliases')) {
    telemetryDb.exec(`
      CREATE TABLE IF NOT EXISTS pull_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pull_cache_aliases (cwd TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY(cwd, scope));
    `)
    if (hasTable(coreDb, 'pull_cache')) {
      const rows = coreDb.prepare('SELECT key, value, updated FROM pull_cache').all() as Array<{
        key: string
        value: string
        updated: number
      }>
      if (rows.length) {
        const insert = telemetryDb.prepare(
          'INSERT OR IGNORE INTO pull_cache (key, value, updated) VALUES (?, ?, ?)',
        )
        telemetryDb.transaction(() => {
          for (const row of rows) {
            result.movedPullCacheRows += insert.run(row.key, row.value, row.updated).changes
          }
        })()
      }
    }
    if (hasTable(coreDb, 'pull_cache_aliases')) {
      const aliases = coreDb.prepare('SELECT cwd, scope FROM pull_cache_aliases').all() as Array<{
        cwd: string
        scope: string
      }>
      if (aliases.length) {
        const insert = telemetryDb.prepare(
          'INSERT OR IGNORE INTO pull_cache_aliases (cwd, scope) VALUES (?, ?)',
        )
        telemetryDb.transaction(() => {
          for (const row of aliases) insert.run(row.cwd, row.scope)
        })()
      }
    }
    coreDb.transaction(() => {
      coreDb.exec('DROP TABLE IF EXISTS pull_cache; DROP TABLE IF EXISTS pull_cache_aliases;')
    })()
    result.droppedLegacyTables.push('pull_cache', 'pull_cache_aliases')
  }

  // 3. Migrate retrieval caches (peer_pull_cache, shared_retrieval, pull_owners).
  for (const table of ['peer_pull_cache', 'shared_retrieval'] as const) {
    if (!hasTable(coreDb, table)) continue
    telemetryDb.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (key TEXT PRIMARY KEY, scope TEXT NOT NULL, value TEXT NOT NULL, fetched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS ${table}_scope ON ${table}(scope);
      CREATE INDEX IF NOT EXISTS ${table}_fetched ON ${table}(fetched DESC);
    `)
    const rows = coreDb.prepare(`SELECT key, scope, value, fetched FROM ${table}`).all() as Array<{
      key: string
      scope: string
      value: string
      fetched: number
    }>
    if (rows.length) {
      const insert = telemetryDb.prepare(
        `INSERT OR IGNORE INTO ${table} (key, scope, value, fetched) VALUES (?, ?, ?, ?)`,
      )
      telemetryDb.transaction(() => {
        for (const row of rows) {
          result.movedPeerCacheRows += insert.run(
            row.key,
            row.scope,
            row.value,
            row.fetched,
          ).changes
        }
      })()
    }
    coreDb.exec(`DROP TABLE IF EXISTS ${table}`)
    result.droppedLegacyTables.push(table)
  }
  if (hasTable(coreDb, 'pull_owners')) {
    telemetryDb.exec(
      'CREATE TABLE IF NOT EXISTS pull_owners (scope TEXT PRIMARY KEY, host TEXT NOT NULL)',
    )
    const rows = coreDb.prepare('SELECT scope, host FROM pull_owners').all() as Array<{
      scope: string
      host: string
    }>
    if (rows.length) {
      const insert = telemetryDb.prepare(
        'INSERT OR IGNORE INTO pull_owners (scope, host) VALUES (?, ?)',
      )
      telemetryDb.transaction(() => {
        for (const row of rows) insert.run(row.scope, row.host)
      })()
    }
    coreDb.exec('DROP TABLE IF EXISTS pull_owners')
    result.droppedLegacyTables.push('pull_owners')
  }

  // 3b. Migrate remote_mcp_events (owned by Activity).
  if (hasTable(coreDb, 'remote_mcp_events')) {
    telemetryDb.exec(`
      CREATE TABLE IF NOT EXISTS remote_mcp_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        value TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS remote_mcp_events_name_seq ON remote_mcp_events(name, sequence);
    `)
    if (hasTable(coreDb, 'documents')) {
      const epoch = coreDb
        .prepare("SELECT value FROM documents WHERE id = 'remote-mcp-events-epoch'")
        .pluck()
        .get() as string | undefined
      if (epoch !== undefined) {
        telemetryDb
          .prepare(
            "INSERT OR IGNORE INTO documents (id, value) VALUES ('remote-mcp-events-epoch', ?)",
          )
          .run(epoch)
      }
    }
    const rows = coreDb
      .prepare('SELECT sequence, id, name, value FROM remote_mcp_events ORDER BY sequence ASC')
      .all() as Array<{ sequence: number; id: string; name: string; value: string }>
    if (rows.length) {
      const insert = telemetryDb.prepare(
        'INSERT OR IGNORE INTO remote_mcp_events (sequence, id, name, value) VALUES (?, ?, ?, ?)',
      )
      telemetryDb.transaction(() => {
        for (const row of rows) insert.run(row.sequence, row.id, row.name, row.value)
      })()
    }
    coreDb.exec('DROP TABLE IF EXISTS remote_mcp_events')
    result.droppedLegacyTables.push('remote_mcp_events')
  }

  // 4. Drop legacy rebuildable thread_search from coreDb (ThreadReplicationJournal owns it in telemetryDb).
  if (hasTable(coreDb, 'thread_search')) {
    telemetryDb.exec(
      'CREATE TABLE IF NOT EXISTS thread_search (key TEXT PRIMARY KEY, search_text TEXT NOT NULL)',
    )
    const selectSearch = coreDb.prepare(
      'SELECT rowid AS row, key, search_text FROM thread_search WHERE rowid > ? ORDER BY rowid ASC LIMIT 2000',
    )
    const insertSearch = telemetryDb.prepare(
      'INSERT OR IGNORE INTO thread_search (key, search_text) VALUES (?, ?)',
    )
    let searchRowId = 0
    for (;;) {
      const batch = selectSearch.all(searchRowId) as Array<{
        row: number
        key: string
        search_text: string
      }>
      if (!batch.length) break
      telemetryDb.transaction(() => {
        for (const row of batch) {
          searchRowId = row.row
          insertSearch.run(row.key, row.search_text)
        }
      })()
      if (batch.length < 2000) break
    }
    if (
      hasTable(coreDb, 'documents') &&
      coreDb.prepare("SELECT 1 FROM documents WHERE id = 'thread-search:v1'").get()
    ) {
      telemetryDb
        .prepare("INSERT OR IGNORE INTO documents (id, value) VALUES ('thread-search:v1', 'true')")
        .run()
    }
    coreDb.exec('DROP TABLE IF EXISTS thread_search')
    result.droppedLegacyTables.push('thread_search')
  }

  return result
}
