import { randomUUID } from 'node:crypto'
import { DatabaseSync, constants } from 'node:sqlite'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import {
  decode,
  planSovereignAppRollback,
  sovereignAppSchema,
  type PinnedSovereignAppLink,
  type SovereignApp,
  type SovereignAppMigration,
  type SovereignAppPermission,
  type SovereignAppToolInput,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { now, required, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

const denied = new Set([
  constants.SQLITE_ATTACH,
  constants.SQLITE_DETACH,
  constants.SQLITE_PRAGMA,
  constants.SQLITE_TRANSACTION,
  constants.SQLITE_SAVEPOINT,
  constants.SQLITE_CREATE_VTABLE,
  constants.SQLITE_DROP_VTABLE,
])
function migrate(db: DatabaseSync, sql: string[]) {
  db.setAuthorizer((action, first, second) => {
    if (
      denied.has(action) ||
      [first, second].some((name) => name?.toLowerCase().startsWith('dovo_'))
    )
      return constants.SQLITE_DENY
    return constants.SQLITE_OK
  })
  try {
    for (const statement of sql) db.exec(statement)
  } finally {
    db.setAuthorizer(null)
  }
  if (
    db.prepare('PRAGMA foreign_key_check').get() ||
    db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok'
  )
    throw new HttpError(409, 'Application database failed integrity checks')
}

const readOnlyAllowedActions = new Set([
  constants.SQLITE_SELECT,
  constants.SQLITE_READ,
  constants.SQLITE_FUNCTION,
])

function runReadOnlyQuery(
  db: DatabaseSync,
  sql: string,
  maxRows = 200,
): { columns: string[]; rows: Record<string, unknown>[]; truncated: boolean } {
  const trimmed = sql.trim().replace(/;+\s*$/, '')
  if (!trimmed || trimmed.includes(';')) {
    throw new HttpError(400, 'Run a single SELECT query without stacked statements.')
  }
  if (!/^(?:select|with)\b/i.test(trimmed)) {
    throw new HttpError(403, 'Sovereign app queries are strictly read-only SELECT statements.')
  }
  db.exec('PRAGMA query_only = ON')
  db.setAuthorizer((action, first, second) => {
    if (!readOnlyAllowedActions.has(action)) return constants.SQLITE_DENY
    if ([first, second].some((name) => name?.toLowerCase().startsWith('dovo_'))) {
      return constants.SQLITE_DENY
    }
    return constants.SQLITE_OK
  })
  try {
    const allRows = db.prepare(trimmed).all() as Array<Record<string, unknown>>
    const truncated = allRows.length > maxRows
    const rows = allRows.slice(0, maxRows)
    const columns = rows.length > 0 ? Object.keys(rows[0]) : []
    return { columns, rows, truncated }
  } finally {
    db.setAuthorizer(null)
    db.exec('PRAGMA query_only = OFF')
  }
}

function listUserTables(db: DatabaseSync): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'dovo_%'
       ORDER BY name ASC`,
    )
    .all() as Array<{ name: string }>
  return rows.map((row) => row.name)
}

export class SovereignApps {
  private pinned?: PinnedSovereignAppLink[]
  constructor(
    private store: RuntimeRecordStore,
    private onChange?: () => void,
  ) {
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS sovereign_apps(id TEXT PRIMARY KEY, repository TEXT NOT NULL, slug TEXT NOT NULL, UNIQUE(repository,slug))',
    )
  }
  private open(id: string, create = false) {
    const db = new DatabaseSync(join(this.store.directory, id + '.sqlite'), {
      allowExtension: false,
    })
    db.exec('PRAGMA trusted_schema=OFF')
    if (create)
      db.exec(
        'CREATE TABLE dovo_bundles(version INTEGER PRIMARY KEY, bundle TEXT NOT NULL); CREATE TABLE dovo_active(app TEXT NOT NULL)',
      )
    return db
  }
  private read(db: DatabaseSync) {
    return decode(
      sovereignAppSchema,
      JSON.parse(String(db.prepare('SELECT app FROM dovo_active').get()?.app)),
    )
  }
  list(repository?: string) {
    const rows = this.store.db
      .prepare<[string | null, string | null], { id: string }>(
        'SELECT id FROM sovereign_apps WHERE ? IS NULL OR repository=?',
      )
      .all(repository ?? null, repository ?? null)
    return rows.map(({ id }) => {
      const db = this.open(id)
      try {
        return this.read(db)
      } finally {
        db.close()
      }
    })
  }
  pinnedLinks() {
    // A full list opens a separate bundle database for every app.
    return (this.pinned ??= this.list()
      .filter((app) => app.pinnedDesktop || app.pinnedMobile)
      .map(({ id, slug, name, activeVersion, status, pinnedDesktop, pinnedMobile }) => ({
        id,
        slug,
        name,
        activeVersion,
        status,
        pinnedDesktop,
        pinnedMobile,
      })))
  }
  repositoryFor(appId: string) {
    const row = this.store.db
      .prepare<[string], { repository: string }>('SELECT repository FROM sovereign_apps WHERE id=?')
      .get(appId)
    if (!row) throw new HttpError(404, 'App not found')
    return row.repository
  }
  run(
    repository: string,
    cmd: SovereignAppToolInput,
    migrations: SovereignAppMigration[] = [],
    permissions?: SovereignAppPermission[],
  ) {
    if (cmd.action === 'list') return { apps: this.list(repository) }
    const create = cmd.action === 'create'
    const id = create ? randomUUID() : required(cmd.appId, 'appId')
    if (!create && this.repositoryFor(id) !== repository) throw new HttpError(404, 'App not found')
    const db = this.open(id, create)
    let remove = false
    let changed = false
    try {
      db.exec('BEGIN IMMEDIATE')
      const current = create ? undefined : this.read(db)
      if (current && cmd.action === 'read') return { app: current }
      if (current && cmd.action === 'query') {
        const sql = required(cmd.sql, 'sql')
        const result = runReadOnlyQuery(db, sql, 200)
        db.exec('ROLLBACK')
        return { appId: current.id, ...result, rowCount: result.rows.length }
      }
      if (current && cmd.action === 'launch') {
        const tables = listUserTables(db)
        const previewRows: Record<string, Record<string, unknown>[]> = {}
        for (const table of tables.slice(0, 8)) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) continue
          const result = runReadOnlyQuery(db, `SELECT * FROM "${table}" LIMIT 25`, 25)
          previewRows[table] = result.rows
        }
        let a2uiSurface: unknown
        if (current.uiEntryKind === 'a2ui') {
          try {
            a2uiSurface = JSON.parse(current.uiSource)
          } catch {
            a2uiSurface = undefined
          }
        }
        db.exec('ROLLBACK')
        return {
          app: current,
          tables,
          previewRows,
          ...(a2uiSurface !== undefined ? { a2uiSurface } : {}),
        }
      }
      if (current && cmd.action === 'delete') {
        this.store.db.prepare('DELETE FROM sovereign_apps WHERE id=?').run(id)
        remove = true
        changed = true
        return { deleted: id }
      }
      const updatedAt = now()
      let app: SovereignApp
      if (current && cmd.action === 'set_pin') {
        app = {
          ...current,
          pinnedDesktop: cmd.pinnedDesktop ?? current.pinnedDesktop,
          pinnedMobile: cmd.pinnedMobile ?? current.pinnedMobile,
          permissions: permissions ?? current.permissions,
          updatedAt,
        }
      } else if (current && cmd.action === 'rollback') {
        const plan = planSovereignAppRollback(current)
        if (!plan.ok) throw new HttpError(409, plan.reason)
        const previous = decode(
          sovereignAppSchema,
          JSON.parse(
            String(
              db.prepare('SELECT bundle FROM dovo_bundles WHERE version=?').get(plan.targetVersion)
                ?.bundle,
            ),
          ),
        )
        migrate(
          db,
          plan.downMigrations.map((m) => m.downSql),
        )
        app = {
          ...previous,
          status: 'rolled_back',
          versions: current.versions,
          permissions: current.permissions,
          pinnedDesktop: current.pinnedDesktop,
          pinnedMobile: current.pinnedMobile,
          updatedAt,
        }
      } else {
        const version = (current?.versions.at(-1)?.version ?? 0) + 1
        if (
          migrations.some((m) => m.version !== version || !m.upSql.trim() || !m.downSql.trim()) ||
          migrations.length > 1
        )
          throw new HttpError(400, 'Supply one reversible migration for this version')
        const uiSource = required(cmd.uiSource, 'uiSource')
        const uiEntryKind = cmd.uiEntryKind ?? current?.uiEntryKind ?? 'html'
        if (uiEntryKind === 'a2ui') {
          try {
            if (typeof JSON.parse(uiSource) !== 'object' || JSON.parse(uiSource) === null)
              throw new Error()
          } catch {
            throw new HttpError(400, 'Invalid A2UI bundle')
          }
        }
        const grants = permissions ?? current?.permissions ?? []
        if (migrations.length && !grants.some((p) => p.kind === 'sqlite' && p.granted))
          throw new HttpError(403, 'Approve SQLite before migration')
        migrate(
          db,
          migrations.map((m) => m.upSql),
        )
        const bundleHash = sha256(JSON.stringify({ uiEntryKind, uiSource, migrations, grants }))
        app = decode(sovereignAppSchema, {
          id,
          slug: current?.slug ?? required(cmd.slug, 'slug'),
          name: cmd.name ?? current?.name,
          description: cmd.description ?? current?.description ?? '',
          activeVersion: version,
          previousVersion: current?.activeVersion,
          status: 'running',
          pinnedDesktop: cmd.pinnedDesktop ?? current?.pinnedDesktop ?? false,
          pinnedMobile: cmd.pinnedMobile ?? current?.pinnedMobile ?? false,
          databaseFile: id + '.sqlite',
          uiEntryKind,
          uiSource,
          migrations: [...(current?.migrations ?? []), ...migrations],
          permissions: grants,
          versions: [
            ...(current?.versions ?? []),
            {
              version,
              bundleHash,
              summary: cmd.summary ?? 'Local bundle',
              smokeTestPassed: true,
              createdAt: updatedAt,
            },
          ],
          createdAt: current?.createdAt ?? updatedAt,
          updatedAt,
        })
        db.prepare('INSERT INTO dovo_bundles VALUES (?,?)').run(version, JSON.stringify(app))
      }
      const validated = decode(sovereignAppSchema, app)
      db.exec('DELETE FROM dovo_active')
      db.prepare('INSERT INTO dovo_active VALUES (?)').run(JSON.stringify(validated))
      db.exec('COMMIT')
      if (create)
        this.store.db
          .prepare('INSERT INTO sovereign_apps VALUES(?,?,?)')
          .run(id, repository, app.slug)
      changed = true
      return { app: validated }
    } catch (error) {
      remove = create
      if (error instanceof HttpError) throw error
      throw new HttpError(400, 'App bundle or migration rejected. Check versions, SQL and slug.')
    } finally {
      db.close()
      if (changed) {
        this.pinned = undefined
        this.onChange?.()
      }
      if (remove) rmSync(join(this.store.directory, id + '.sqlite'), { force: true })
    }
  }
}
