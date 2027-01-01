import { decode, mutableStruct, type RuntimeBackupProgress } from '@dovo/protocol'
import { Schema } from 'effect'
import Database from 'better-sqlite3'
import { mkdir, readdir, stat, rm, rename, readFile, writeFile, statfs } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { backupRuntimeDatabase, verifyRuntimeBackup } from './backup.js'
import { telemetryDatabasePath } from './telemetry-db.js'
import { acquireProcessLock } from './process-lock.js'
import { errorMessage } from '../errors.js'
import { carryTransferOwnership } from '../scm/repositories/project-transfer-fences.js'
import { preserveSourcePolicies } from '../studio/source-policies.js'

export { verifyRuntimeBackup } from './backup.js'

const DEFAULT_MAX_BACKUPS = 5
const DEFAULT_MAX_BYTES = 512 * 1024 * 1024
const AUTOMATIC_RETRY_MS = 60 * 60 * 1000
const retentionBytes = (maxBytes: number, newestSize = 0) => Math.max(maxBytes, newestSize * 2)

export interface BackupRetentionLimits {
  maxCount?: number
  maxBytes?: number
}
const failureSchema = Schema.NullOr(mutableStruct({ at: Schema.String, message: Schema.String }))
function preserveCurrentState(staged: Database.Database, databasePath: string) {
  let current: Database.Database
  try {
    current = new Database(databasePath, { readonly: true, fileMustExist: true })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'SQLITE_CANTOPEN') return
    throw error
  }
  try {
    const identity = current
      .prepare("SELECT value FROM documents WHERE id='runtime-identity'")
      .pluck()
      .get()
    if (
      identity === undefined ||
      identity !==
        staged.prepare("SELECT value FROM documents WHERE id='runtime-identity'").pluck().get()
    )
      return
    // A restore keeps the current thread moves, returns and activations.
    carryTransferOwnership(staged, current)
    preserveSourcePolicies(staged, current)
    // Device access is current security state, not workspace content to roll back.
    const devices = decode(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          name: Schema.String,
          token_hash: Schema.String,
          created_at: Schema.String,
          revoked_at: Schema.NullOr(Schema.String),
        }),
      ),
      current.prepare('SELECT * FROM devices').all(),
    )
    staged.exec('DELETE FROM devices')
    const insert = staged.prepare('INSERT INTO devices VALUES (?,?,?,?,?)')
    for (const row of devices)
      insert.run(row.id, row.name, row.token_hash, row.created_at, row.revoked_at)
    staged.exec(
      'CREATE TABLE IF NOT EXISTS provisional_devices (device_id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL); DELETE FROM provisional_devices',
    )
    if (
      current
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='provisional_devices'")
        .get()
    ) {
      const provisional = decode(
        Schema.Array(Schema.Struct({ device_id: Schema.String, expires_at: Schema.Int })),
        current.prepare('SELECT * FROM provisional_devices').all(),
      )
      const add = staged.prepare('INSERT INTO provisional_devices VALUES (?,?)')
      for (const row of provisional) add.run(row.device_id, row.expires_at)
    }
    for (const table of ['retrieval_peers', 'studio_peer_grants', 'studio_remote_peer_grants']) {
      if (!current.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
        continue
      const registrations = decode(
        Schema.Array(Schema.Struct({ device: Schema.String, value: Schema.String })),
        current.prepare(`SELECT device,value FROM ${table}`).all(),
      )
      staged.exec(
        `CREATE TABLE IF NOT EXISTS ${table} (device TEXT PRIMARY KEY, value TEXT NOT NULL); DELETE FROM ${table}`,
      )
      const add = staged.prepare(`INSERT INTO ${table} VALUES (?,?)`)
      for (const row of registrations) add.run(row.device, row.value)
    }
    if (
      current
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='peer_connections'")
        .get()
    ) {
      const peers = decode(
        Schema.Array(Schema.Struct({ device_id: Schema.String, config: Schema.String })),
        current.prepare('SELECT device_id,config FROM peer_connections').all(),
      )
      staged.exec(
        'CREATE TABLE IF NOT EXISTS peer_connections (device_id TEXT PRIMARY KEY, config TEXT NOT NULL); DELETE FROM peer_connections',
      )
      const add = staged.prepare('INSERT INTO peer_connections VALUES (?,?)')
      for (const row of peers) add.run(row.device_id, row.config)
    }
    // Preserve newer side-effect operation journals and receipts so restoring an older backup
    // never drops in-flight unknown operations or allows duplicate external side effects.
    if (
      current
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mcp_action_receipts'")
        .get()
    ) {
      const cols = new Set(
        (
          current.prepare('PRAGMA table_info(mcp_action_receipts)').all() as Array<{ name: string }>
        ).map((c) => c.name),
      )
      if (cols.has('action_id') && cols.has('server') && cols.has('tool')) {
        const receipts = current
          .prepare(
            'SELECT action_id, task_id, server, tool, status, summary, error, created_at, updated_at FROM mcp_action_receipts',
          )
          .all() as Array<{
          action_id: string
          task_id: string
          server: string
          tool: string
          status: string
          summary: string | null
          error: string | null
          created_at: string
          updated_at: string
        }>
        staged.exec(`CREATE TABLE IF NOT EXISTS mcp_action_receipts (
          action_id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          server TEXT NOT NULL,
          tool TEXT NOT NULL,
          status TEXT NOT NULL,
          summary TEXT,
          error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`)
        const upsert = staged.prepare(
          `INSERT INTO mcp_action_receipts (action_id, task_id, server, tool, status, summary, error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(action_id) DO UPDATE SET
             status = CASE WHEN excluded.updated_at >= mcp_action_receipts.updated_at THEN excluded.status ELSE mcp_action_receipts.status END,
             summary = CASE WHEN excluded.updated_at >= mcp_action_receipts.updated_at THEN excluded.summary ELSE mcp_action_receipts.summary END,
             error = CASE WHEN excluded.updated_at >= mcp_action_receipts.updated_at THEN excluded.error ELSE mcp_action_receipts.error END,
             updated_at = CASE WHEN excluded.updated_at >= mcp_action_receipts.updated_at THEN excluded.updated_at ELSE mcp_action_receipts.updated_at END`,
        )
        for (const r of receipts) {
          upsert.run(
            r.action_id,
            r.task_id,
            r.server,
            r.tool,
            r.status,
            r.summary,
            r.error,
            r.created_at,
            r.updated_at,
          )
        }
      }
    }
    if (
      current
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='operation_journal'")
        .get()
    ) {
      const ops = current
        .prepare(
          'SELECT id, action_key, idempotency_key, task_id, state, payload, digest, receipt_id, created_at, updated_at FROM operation_journal',
        )
        .all() as Array<{
        id: string
        action_key: string
        idempotency_key: string | null
        task_id: string | null
        state: string
        payload: string
        digest: string | null
        receipt_id: string | null
        created_at: string
        updated_at: string
      }>
      staged.exec(`CREATE TABLE IF NOT EXISTS operation_journal (
        id TEXT PRIMARY KEY,
        action_key TEXT NOT NULL,
        idempotency_key TEXT,
        task_id TEXT,
        state TEXT NOT NULL,
        payload TEXT NOT NULL,
        digest TEXT,
        receipt_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      const upsertOp = staged.prepare(
        `INSERT INTO operation_journal (id, action_key, idempotency_key, task_id, state, payload, digest, receipt_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           state = CASE WHEN excluded.updated_at >= operation_journal.updated_at THEN excluded.state ELSE operation_journal.state END,
           payload = CASE WHEN excluded.updated_at >= operation_journal.updated_at THEN excluded.payload ELSE operation_journal.payload END,
           receipt_id = COALESCE(excluded.receipt_id, operation_journal.receipt_id),
           updated_at = CASE WHEN excluded.updated_at >= operation_journal.updated_at THEN excluded.updated_at ELSE operation_journal.updated_at END`,
      )
      for (const op of ops) {
        upsertOp.run(
          op.id,
          op.action_key,
          op.idempotency_key,
          op.task_id,
          op.state,
          op.payload,
          op.digest,
          op.receipt_id,
          op.created_at,
          op.updated_at,
        )
      }
    }
  } finally {
    current.close()
  }
}
// Verification can create WAL sidecars even for a read-only staged snapshot. Only use this
// for temporary databases owned by this operation, after all SQLite handles have closed.
async function removeStagedDatabase(path: string, primaryError?: unknown) {
  const results = await Promise.allSettled(
    ['', '-wal', '-shm', '-journal'].map((suffix) => rm(path + suffix, { force: true })),
  )
  const errors = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
  if (errors.length)
    throw new AggregateError(
      primaryError === undefined ? errors : [primaryError, ...errors],
      `${primaryError === undefined ? '' : `${errorMessage(primaryError)}. `}Could not clean staged database files`,
    )
}
/** Verified SQLite snapshots include committed WAL data and attachment BLOBs. */
export class RuntimeBackups {
  private active?: Promise<{ path: string; size: number; createdAt: string }>
  private progress?: RuntimeBackupProgress
  private failure: { at: string; message: string } | null = null
  readonly directory: string
  constructor(
    readonly databasePath: string,
    private readonly limits?: () => BackupRetentionLimits,
  ) {
    this.directory = join(dirname(resolve(databasePath)), 'backups')
  }
  private resolvedLimits() {
    const raw = this.limits?.()
    const maxCount =
      typeof raw?.maxCount === 'number' && Number.isFinite(raw.maxCount) && raw.maxCount >= 1
        ? Math.min(50, Math.floor(raw.maxCount))
        : DEFAULT_MAX_BACKUPS
    const maxBytes =
      typeof raw?.maxBytes === 'number' &&
      Number.isFinite(raw.maxBytes) &&
      raw.maxBytes >= 64 * 1024 * 1024
        ? Math.floor(raw.maxBytes)
        : DEFAULT_MAX_BYTES
    return { maxCount, maxBytes }
  }
  async settle() {
    await this.active?.catch(() => undefined)
  }
  async list() {
    const names = await readdir(this.directory).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
      throw error
    })
    const entries = await Promise.all(
      names
        .filter((name) => /^runtime-(backup|before)-.*\.sqlite$/.test(name))
        .map(async (name) => {
          const path = join(this.directory, name)
          const info = await stat(path).catch((error: unknown) => {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
              return undefined
            throw error
          })
          return info ? { path, size: info.size, createdAt: info.mtime.toISOString() } : undefined
        }),
    )
    return entries
      .filter((entry) => entry !== undefined)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.path.localeCompare(a.path))
  }
  private async savedFailure() {
    if (this.failure) return this.failure
    if (this.databasePath === ':memory:') return null
    try {
      return decode(
        failureSchema,
        JSON.parse(await readFile(join(this.directory, 'status.json'), 'utf8')),
      )
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
      throw error
    }
  }
  private async saveFailure() {
    const path = join(this.directory, 'status.json'),
      temporary = path + `.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(this.failure), { mode: 0o600 })
      await rename(temporary, path)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  async status() {
    const entries = await this.list()
    const { maxCount, maxBytes } = this.resolvedLimits()
    return {
      entries,
      failure: await this.savedFailure(),
      active: !!this.active,
      progress: this.progress,
      maxCount,
      maxBytes: retentionBytes(maxBytes, entries[0]?.size),
    }
  }
  create() {
    if (this.databasePath === ':memory:')
      return Promise.reject(new Error('An in-memory runtime cannot create persistent backups'))
    if (this.active) return this.active
    const startedAt = new Date().toISOString()
    this.progress = { startedAt, phase: 'preparing' }
    this.active = this.withLock(() => this.write(startedAt))
      .catch(async (error) => {
        this.failure = {
          at: new Date().toISOString(),
          message: error instanceof Error ? error.message : String(error),
        }
        try {
          await this.saveFailure()
        } catch (statusError) {
          console.error('Could not persist backup failure status', statusError)
        }
        throw error
      })
      .finally(() => {
        this.active = undefined
        this.progress = undefined
      })
    return this.active
  }
  private async withLock<A>(run: () => Promise<A>) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const release = acquireProcessLock(join(this.directory, 'backup-operation.lock'))
    try {
      return await run()
    } finally {
      release()
    }
  }
  private async write(startedAt: string) {
    // A killed writer may leave partial snapshots. The OS lock proves none is still active.
    for (const name of await readdir(this.directory))
      if (/^runtime-backup-.*\.sqlite\.partial(?:-wal|-shm|-journal)?$/.test(name))
        await rm(join(this.directory, name), { force: true })
    // Keep the last verified backup intact if the replacement cannot fit.
    const source = await stat(this.databasePath)
    const wal = await stat(this.databasePath + '-wal').catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    const space = await statfs(this.directory)
    if (space.bavail * space.bsize < source.size + (wal?.size ?? 0) + 16 * 1024 * 1024)
      throw new Error(
        'Not enough free disk space for a runtime backup. Free space and try again; existing backups are preserved.',
      )
    const path = join(this.directory, `runtime-backup-${Date.now()}-${randomUUID()}.sqlite`)
    const temporary = path + '.partial'
    let failure: unknown
    try {
      await backupRuntimeDatabase(this.databasePath, temporary, {
        verify: true,
        onProgress: (progress) => {
          this.progress = { ...progress, startedAt }
        },
      })
      this.progress = { startedAt, phase: 'publishing' }
      const info = await stat(temporary)
      await rename(temporary, path)
      this.failure = null
      await this.pruneEntries()
      await this.saveFailure()
      return { path, size: info.size, createdAt: info.mtime.toISOString() }
    } catch (error) {
      failure = error
      throw error
    } finally {
      await removeStagedDatabase(temporary, failure)
    }
  }
  async prune() {
    return this.withLock(() => this.pruneEntries())
  }
  private async pruneEntries() {
    let bytes = 0,
      count = 0
    const entries = await this.list()
    const { maxCount, maxBytes } = this.resolvedLimits()
    const budget = retentionBytes(maxBytes, entries[0]?.size)
    for (const entry of entries) {
      if (count >= maxCount || (count > 0 && bytes + entry.size > budget)) await rm(entry.path)
      else {
        bytes += entry.size
        count++
      }
    }
  }
  async automatic(now = Date.now()) {
    if (this.databasePath === ':memory:') return
    const latest = (await this.list())[0]
    const failure = await this.savedFailure()
    if (failure && now - Date.parse(failure.at) < AUTOMATIC_RETRY_MS) return
    if (!latest || now - Date.parse(latest.createdAt) >= 86_400_000) await this.create()
    else await this.prune()
  }
}
/** Offline only: the same OS-backed lock used by every runtime launcher prevents concurrent writes. */
export async function restoreRuntimeBackup(databasePath: string, source: string) {
  if (resolve(databasePath) === resolve(source)) throw new Error('Select a separate backup file')
  verifyRuntimeBackup(source)
  const release = acquireProcessLock(join(dirname(resolve(databasePath)), 'runtime-process.lock'))
  const temporary = databasePath + `.restore-${randomUUID()}`
  let failure: unknown
  try {
    // Stage the selected source before retention can remove an older in-directory backup.
    await backupRuntimeDatabase(source, temporary)
    // A restored journal has a new sequence history. Keep runtime identity and credentials,
    // but give both replication channels a new actor and restart their receive checkpoints.
    const staged = new Database(temporary)
    try {
      staged.transaction(() => {
        preserveCurrentState(staged, databasePath)
        staged
          .prepare(
            'INSERT INTO documents VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
          )
          .run('replication-generation:v1', JSON.stringify(randomUUID()))
        staged
          .prepare(
            "DELETE FROM documents WHERE id IN ('thread-state-checkpoints:v1','shared-state-checkpoints:v1','remote-mcp-events-epoch')",
          )
          .run()
      })()
    } finally {
      staged.close()
    }
    verifyRuntimeBackup(temporary)
    const backups = new RuntimeBackups(databasePath)
    // Keep the pre-restore database even if its conversation records cannot hydrate.
    const existing = await stat(databasePath).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    if (existing) {
      await backups.create()
      // SQLite publishes the replacement in a transaction. Leave the live WAL intact until it commits.
      const snapshot = new Database(temporary, { readonly: true, fileMustExist: true })
      try {
        await snapshot.backup(databasePath)
      } finally {
        snapshot.close()
      }
    } else {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        const sidecar = await stat(databasePath + suffix).catch((error: unknown) => {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
          throw error
        })
        if (sidecar)
          throw new Error(
            `Cannot restore while ${databasePath + suffix} exists without its database.`,
          )
      }
      await rename(temporary, databasePath)
    }
    // Clear remote-mcp-events-epoch and stale rebuildable caches in companion telemetry.sqlite
    // so restored databases never inherit mismatched sequence epochs from the pre-restore host.
    const telemetryPath = telemetryDatabasePath(databasePath)
    const telemetryExists = await stat(telemetryPath).catch(() => undefined)
    if (telemetryExists) {
      const telemetryDb = new Database(telemetryPath)
      try {
        telemetryDb.transaction(() => {
          if (
            telemetryDb
              .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='documents'")
              .get()
          ) {
            telemetryDb
              .prepare(
                "DELETE FROM documents WHERE id IN ('remote-mcp-events-epoch','thread-search:v1')",
              )
              .run()
          }
          if (
            telemetryDb
              .prepare(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='remote_mcp_events'",
              )
              .get()
          ) {
            telemetryDb.exec('DELETE FROM remote_mcp_events')
          }
          if (
            telemetryDb
              .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='thread_search'")
              .get()
          ) {
            telemetryDb.exec('DELETE FROM thread_search')
          }
        })()
      } finally {
        telemetryDb.close()
      }
    }
    return { restored: databasePath, backup: source }
  } catch (error) {
    failure = error
    throw error
  } finally {
    try {
      await removeStagedDatabase(temporary, failure)
    } finally {
      release()
    }
  }
}
