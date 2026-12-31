import type Database from 'better-sqlite3'
import { statSync } from 'node:fs'
import { decode, turnSchema } from '@dovo/protocol'
import { z } from 'zod'
import { CheckpointBlobs } from './checkpoint-blobs.js'
import { openBlobStoreForDatabase, type FileBlobStore } from './blob-store.js'
import { compressText, decompressText } from './compression.js'
import { compactRuntimeDatabase, storageCompactionStats } from './database-compaction.js'
import { getTelemetryDatabase } from './telemetry-db.js'

const options = z.strictObject({
  dryRun: z.boolean().default(true),
  pruneToolPayloadsOlderThanDays: z.int().min(1).max(36500).optional(),
  pruneSupersededArtifactRevisionsOlderThanDays: z.int().min(1).max(36500).optional(),
  pruneArchivedCheckpointsOlderThanDays: z.int().min(1).max(36500).optional(),
  compact: z.boolean().optional(),
  vacuum: z.boolean().optional(),
})

const PRUNED_TOOL_KEYS = [
  'output',
  'input',
  'result',
  'event',
  'args',
  'arguments',
  'content',
  'stdout',
  'stderr',
] as const

function sizes(db: Database.Database) {
  const dbBytes = db.memory
    ? Number(db.pragma('page_count', { simple: true })) *
      Number(db.pragma('page_size', { simple: true }))
    : statSync(db.name).size
  const walBytes = db.memory
    ? 0
    : (statSync(db.name + '-wal', { throwIfNoEntry: false })?.size ?? 0)
  return { dbBytes, walBytes, totalBytes: dbBytes + walBytes }
}

function combinedSizes(
  db: Database.Database,
  telemetryDb: Database.Database,
  blobStore: FileBlobStore | undefined,
) {
  const core = sizes(db)
  const telemetry =
    telemetryDb !== db ? sizes(telemetryDb) : { dbBytes: 0, walBytes: 0, totalBytes: 0 }
  const blobs = blobStore ? blobStore.stats() : { files: 0, bytes: 0 }
  return {
    dbBytes: core.dbBytes,
    walBytes: core.walBytes,
    telemetryDbBytes: telemetry.dbBytes,
    telemetryWalBytes: telemetry.walBytes,
    blobsBytes: blobs.bytes,
    blobsFiles: blobs.files,
    totalBytes: core.totalBytes + telemetry.totalBytes + blobs.bytes,
  }
}

function hasTable(db: Database.Database, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

function storedByteLength(value: string | Buffer) {
  return Buffer.isBuffer(value) ? value.length : Buffer.byteLength(value, 'utf8')
}

function scanAndPruneToolPayloads(
  db: Database.Database,
  cutoffIso: string,
  apply: boolean,
): { rows: number; bytes: number } {
  if (!hasTable(db, 'activity')) return { rows: 0, bytes: 0 }
  const select = db.prepare(
    `SELECT rowid AS row, id, payload FROM activity
     WHERE rowid > ? AND kind = 'tool' AND id NOT GLOB 'artifact:*' AND time < ?
     ORDER BY rowid ASC LIMIT 500`,
  )
  const update = apply ? db.prepare('UPDATE activity SET payload = ? WHERE id = ?') : undefined
  let rows = 0
  let bytes = 0
  let afterRowId = 0
  for (;;) {
    const batch = select.all(afterRowId, cutoffIso) as Array<{
      row: number
      id: string
      payload: string | Buffer
    }>
    if (!batch.length) break
    const pending: Array<{ id: string; stored: string | Buffer }> = []
    for (const row of batch) {
      afterRowId = row.row
      const text = decompressText(row.payload)
      if (text.includes('data:image/')) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        continue
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      const obj = parsed as Record<string, unknown>
      if (obj.pruned !== undefined) continue
      const stripped: Record<string, unknown> = { ...obj, pruned: 1 }
      for (const key of PRUNED_TOOL_KEYS) delete stripped[key]
      const nextJson = JSON.stringify(stripped)
      const nextStored = compressText(nextJson, 512)
      const beforeBytes = storedByteLength(row.payload)
      const afterBytes = storedByteLength(nextStored)
      if (afterBytes >= beforeBytes) continue
      rows++
      bytes += beforeBytes - afterBytes
      if (apply) pending.push({ id: row.id, stored: nextStored })
    }
    if (apply && pending.length && update) {
      db.transaction(() => {
        for (const item of pending) update.run(item.stored, item.id)
      })()
    }
    if (batch.length < 500) break
  }
  return { rows, bytes }
}

function scanAndPruneSupersededArtifacts(
  db: Database.Database,
  telemetryDb: Database.Database,
  cutoffIso: string,
  apply: boolean,
): { rows: number; bytes: number } {
  if (!hasTable(db, 'artifacts')) return { rows: 0, bytes: 0 }
  const rows = db
    .prepare(
      `SELECT id, revision, metadata, octet_length(value) AS bytes FROM artifacts AS a
       WHERE revision < (SELECT MAX(b.revision) FROM artifacts AS b WHERE b.id = a.id)`,
    )
    .all() as Array<{ id: string; revision: number; metadata: string; bytes: number }>
  const targets: Array<{ id: string; revision: number; bytes: number }> = []
  for (const row of rows) {
    try {
      const meta = JSON.parse(row.metadata) as { updatedAt?: unknown; createdAt?: unknown }
      const stamp = typeof meta.updatedAt === 'string' ? meta.updatedAt : meta.createdAt
      if (typeof stamp === 'string' && stamp < cutoffIso) {
        targets.push({ id: row.id, revision: row.revision, bytes: Number(row.bytes) })
      }
    } catch {
      continue
    }
  }
  if (apply && targets.length) {
    const deleteArtifact = db.prepare('DELETE FROM artifacts WHERE id = ? AND revision = ?')
    const deleteBlobRef = hasTable(db, 'artifact_blob_refs')
      ? db.prepare('DELETE FROM artifact_blob_refs WHERE artifact_id = ? AND revision = ?')
      : undefined
    const deleteActivity = hasTable(telemetryDb, 'activity')
      ? telemetryDb.prepare("DELETE FROM activity WHERE kind = 'tool' AND id = ?")
      : undefined
    db.transaction(() => {
      for (const target of targets) {
        deleteBlobRef?.run(target.id, target.revision)
        deleteArtifact.run(target.id, target.revision)
      }
    })()
    if (deleteActivity) {
      telemetryDb.transaction(() => {
        for (const target of targets) {
          deleteActivity.run(`artifact:${target.id}:${target.revision}`)
        }
      })()
    }
  }
  return {
    rows: targets.length,
    bytes: targets.reduce((sum, item) => sum + item.bytes, 0),
  }
}

function scanAndPruneArchivedCheckpoints(
  db: Database.Database,
  cutoffIso: string,
  apply: boolean,
): { rows: number; bytes: number } {
  if (!hasTable(db, 'workspace_tasks') || !hasTable(db, 'conversation_items'))
    return { rows: 0, bytes: 0 }
  const hasArchivedAtColumn = (
    db.prepare('PRAGMA table_info(workspace_tasks)').all() as Array<{ name: string }>
  ).some((col) => col.name === 'archived_at')
  const archivedTaskRows = (
    hasArchivedAtColumn
      ? db
          .prepare(
            `SELECT task_id FROM workspace_tasks
             WHERE (archived_at IS NOT NULL AND archived_at < ?)
                OR (archived_at IS NULL AND json_valid(value)
                    AND json_extract(value, '$.archivedAt') IS NOT NULL
                    AND json_extract(value, '$.archivedAt') < ?)`,
          )
          .all(cutoffIso, cutoffIso)
      : db
          .prepare(
            `SELECT task_id FROM workspace_tasks
             WHERE json_valid(value)
               AND json_extract(value, '$.archivedAt') IS NOT NULL
               AND json_extract(value, '$.archivedAt') < ?`,
          )
          .all(cutoffIso)
  ) as Array<{ task_id: string }>
  if (!archivedTaskRows.length) return { rows: 0, bytes: 0 }
  const taskIdsJson = JSON.stringify(archivedTaskRows.map((row) => row.task_id))
  const hasRefTable = hasTable(db, 'checkpoint_turn_files')
  const turnRows = db
    .prepare(
      `SELECT task_id, item_id, value FROM conversation_items
       WHERE kind = 'turn' AND task_id IN (SELECT value FROM json_each(?))
         AND instr(value, '"checkpoint"') > 0`,
    )
    .all(taskIdsJson) as Array<{ task_id: string; item_id: string; value: string }>
  const refLookup = hasRefTable
    ? db.prepare('SELECT 1 FROM checkpoint_turn_files WHERE task_id = ? AND turn_id = ?')
    : undefined
  let rows = 0
  let bytes = 0
  const updateTurn = apply
    ? db.prepare(
        "UPDATE conversation_items SET value = ? WHERE task_id = ? AND kind = 'turn' AND item_id = ?",
      )
    : undefined
  const deleteRef =
    apply && hasRefTable
      ? db.prepare('DELETE FROM checkpoint_turn_files WHERE task_id = ? AND turn_id = ?')
      : undefined
  const run = () => {
    for (const row of turnRows) {
      let parsed: ReturnType<typeof decode<typeof turnSchema>>
      try {
        parsed = decode(turnSchema, JSON.parse(row.value))
      } catch {
        continue
      }
      const checkpoint = parsed.checkpoint
      if (!checkpoint) continue
      const hasExternal = !!refLookup?.get(row.task_id, row.item_id)
      const hasInline =
        checkpoint.files.some(
          (f) => f.before !== '' || f.after !== '' || f.diskContents !== undefined,
        ) ||
        !!checkpoint.linked?.some((link) =>
          link.files.some((f) => f.before !== '' || f.after !== '' || f.diskContents !== undefined),
        )
      if (!hasExternal && !hasInline) continue
      rows++
      if (hasInline) {
        const strip = (files: typeof checkpoint.files) =>
          files.map((f) => ({
            ...f,
            before: '',
            after: '',
            ...(f.diskContents !== undefined ? { diskContents: undefined } : {}),
          }))
        const nextTurn = {
          ...parsed,
          checkpoint: {
            ...checkpoint,
            files: strip(checkpoint.files),
            ...(checkpoint.linked
              ? { linked: checkpoint.linked.map((link) => ({ ...link, files: strip(link.files) })) }
              : {}),
          },
        }
        const nextJson = JSON.stringify(nextTurn)
        bytes += Math.max(0, Buffer.byteLength(row.value) - Buffer.byteLength(nextJson))
        updateTurn?.run(nextJson, row.task_id, row.item_id)
      }
      if (hasExternal) {
        deleteRef?.run(row.task_id, row.item_id)
      }
    }
  }
  if (apply) {
    db.transaction(run)()
    if (hasRefTable) new CheckpointBlobs(db).pruneUnreferenced()
  } else {
    run()
  }
  return { rows, bytes }
}

export interface StorageBreakdownResult extends ReturnType<typeof storageCompactionStats> {
  dbBytes: number
  walBytes: number
  telemetryDbBytes: number
  telemetryWalBytes: number
  totalBytes: number
  tables: unknown[]
  prunableToolPayloadBytes: number
  prunableToolPayloadRows: number
}

export interface StorageCleanupResult {
  ok: true
  dryRun: boolean
  prunedRows: number
  estimatedReclaimedBytes: number
  prunedArtifactRevisions?: number
  estimatedReclaimedArtifactBytes?: number
  prunedArchivedCheckpointTurns?: number
  estimatedReclaimedCheckpointBytes?: number
  compaction?: ReturnType<typeof compactRuntimeDatabase>
  beforeBytes: number
  afterBytes: number
}

export function storageMaintenance(
  db: Database.Database,
  action: 'breakdown',
  value: unknown,
  now?: number,
): StorageBreakdownResult
export function storageMaintenance(
  db: Database.Database,
  action: 'cleanup',
  value: unknown,
  now?: number,
): StorageCleanupResult
export function storageMaintenance(
  db: Database.Database,
  action: 'breakdown' | 'cleanup',
  value: unknown,
  now?: number,
): StorageBreakdownResult | StorageCleanupResult
export function storageMaintenance(
  db: Database.Database,
  action: 'breakdown' | 'cleanup',
  value: unknown,
  now = Date.now(),
): StorageBreakdownResult | StorageCleanupResult {
  const {
    dryRun,
    pruneToolPayloadsOlderThanDays: days,
    pruneSupersededArtifactRevisionsOlderThanDays: artifactDays,
    pruneArchivedCheckpointsOlderThanDays: checkpointDays,
    compact,
    vacuum,
  } = options.parse(value)
  const telemetryDb = getTelemetryDatabase(db)
  const blobStore = openBlobStoreForDatabase(db)
  const before = combinedSizes(db, telemetryDb, blobStore)
  const cutoff = new Date(now - (days ?? 30) * 86400000).toISOString()

  if (action === 'breakdown') {
    const toolCounts = scanAndPruneToolPayloads(telemetryDb, cutoff, false)
    const coreTables = db
      .prepare('SELECT name,sum(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC')
      .all() as Array<{ name: string; bytes: number }>
    const merged = new Map<string, number>()
    for (const row of coreTables)
      merged.set(row.name, (merged.get(row.name) ?? 0) + Number(row.bytes))
    if (telemetryDb !== db) {
      const telemetryTables = telemetryDb
        .prepare('SELECT name,sum(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC')
        .all() as Array<{ name: string; bytes: number }>
      for (const row of telemetryTables)
        merged.set(row.name, (merged.get(row.name) ?? 0) + Number(row.bytes))
    }
    if (before.blobsBytes > 0) {
      merged.set('blobs_store', (merged.get('blobs_store') ?? 0) + before.blobsBytes)
    }
    const tables = [...merged.entries()]
      .map(([name, bytes]) => ({ name, bytes }))
      .sort((a, b) => b.bytes - a.bytes)
    const stats = storageCompactionStats(db, telemetryDb, blobStore)
    return {
      ...stats,
      ...before,
      tables,
      prunableToolPayloadBytes: toolCounts.bytes,
      prunableToolPayloadRows: toolCounts.rows,
    }
  }

  const toolResult =
    days !== undefined
      ? scanAndPruneToolPayloads(telemetryDb, cutoff, !dryRun)
      : scanAndPruneToolPayloads(telemetryDb, cutoff, false)
  const artifactCutoff =
    artifactDays !== undefined ? new Date(now - artifactDays * 86400000).toISOString() : undefined
  const artifactResult = artifactCutoff
    ? scanAndPruneSupersededArtifacts(db, telemetryDb, artifactCutoff, !dryRun)
    : undefined
  const checkpointCutoff =
    checkpointDays !== undefined
      ? new Date(now - checkpointDays * 86400000).toISOString()
      : undefined
  const checkpointResult = checkpointCutoff
    ? scanAndPruneArchivedCheckpoints(db, checkpointCutoff, !dryRun)
    : undefined

  let compaction: ReturnType<typeof compactRuntimeDatabase> | undefined
  if (!dryRun) {
    if (compact) {
      compaction = compactRuntimeDatabase(db, {
        telemetryDb,
        blobStore,
        vacuum: Boolean(vacuum),
        upgradeAutoVacuum: true,
      })
    } else if (vacuum && !db.memory) {
      const autoVacuum = Number(db.pragma('auto_vacuum', { simple: true }))
      const freePages = Number(db.pragma('freelist_count', { simple: true }))
      if (autoVacuum !== 2 && freePages > 0) {
        compaction = compactRuntimeDatabase(db, {
          telemetryDb,
          blobStore,
          maxTurns: 0,
          maxTurnMetadataRows: 0,
          maxTaskFileRows: 0,
          maxArtifactRows: 0,
          maxActivityRows: 0,
          maxAttachmentRows: 0,
          maxBlobMigrationRows: 0,
          maxReplicationRows: 0,
          pruneBlobs: false,
          vacuum: true,
          upgradeAutoVacuum: true,
        })
      } else {
        db.pragma('incremental_vacuum(4096)')
        db.pragma('optimize')
        try {
          db.pragma('wal_checkpoint(TRUNCATE)')
        } catch {
          db.pragma('wal_checkpoint(PASSIVE)')
        }
        if (telemetryDb !== db && !telemetryDb.memory && !telemetryDb.readonly) {
          telemetryDb.pragma('incremental_vacuum(4096)')
          telemetryDb.pragma('optimize')
          try {
            telemetryDb.pragma('wal_checkpoint(TRUNCATE)')
          } catch {
            telemetryDb.pragma('wal_checkpoint(PASSIVE)')
          }
        }
      }
    }
  }

  return {
    ok: true,
    dryRun,
    prunedRows: days ? toolResult.rows : 0,
    estimatedReclaimedBytes: days ? toolResult.bytes : 0,
    ...(artifactResult
      ? {
          prunedArtifactRevisions: artifactResult.rows,
          estimatedReclaimedArtifactBytes: artifactResult.bytes,
        }
      : {}),
    ...(checkpointResult
      ? {
          prunedArchivedCheckpointTurns: checkpointResult.rows,
          estimatedReclaimedCheckpointBytes: checkpointResult.bytes,
        }
      : {}),
    ...(compaction ? { compaction } : {}),
    beforeBytes: before.totalBytes,
    afterBytes: combinedSizes(db, telemetryDb, blobStore).totalBytes,
  }
}
