import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { statfsSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  openBlobStoreForDatabase,
  pruneUnreferencedBlobFiles,
  type FileBlobStore,
} from './blob-store.js'
import { CheckpointBlobs } from './checkpoint-blobs.js'
import { compressFramedBlob, compressText, decompressText } from './compression.js'
import { getTelemetryDatabase, migrateLegacyTelemetryTables } from './telemetry-db.js'
import { compactThreadReplicationStorage } from './thread-replication-journal.js'

const EMPTY_BLOB = Buffer.alloc(0)
const ARTIFACT_BLOB_THRESHOLD = 4096
const ACTIVITY_PAYLOAD_TRIGGER_SQL = `
  CREATE TRIGGER IF NOT EXISTS activity_tool_index_payload_update AFTER UPDATE OF payload ON activity
  WHEN OLD.kind = 'tool' BEGIN
    DELETE FROM activity_tool_index WHERE id = OLD.id;
  END;`

export interface CompactionOptions {
  /** Companion telemetry database (defaults to `getTelemetryDatabase(db)`). */
  telemetryDb?: Database.Database
  /** Companion content-addressed blob store (defaults to `openBlobStoreForDatabase(db)`). */
  blobStore?: FileBlobStore
  /** Reclaim freed pages on disk (`VACUUM` when upgrading `auto_vacuum`, else `incremental_vacuum`). */
  vacuum?: boolean
  /** Upgrade legacy `auto_vacuum = 0` databases to `INCREMENTAL` via a one-time `VACUUM` when `vacuum` is true. */
  upgradeAutoVacuum?: boolean
  /** Minimum extra free disk headroom multiplier required before running `VACUUM`. Default: 1.35. */
  vacuumFreeSpaceMultiplier?: number
  /** Minimum extra free disk bytes required beyond `liveBytes * multiplier`. Default: 64 MiB. */
  vacuumMinExtraFreeBytes?: number
  maxTurns?: number
  maxTurnMetadataRows?: number
  maxTaskFileRows?: number
  maxArtifactRows?: number
  maxActivityRows?: number
  maxAttachmentRows?: number
  maxBlobMigrationRows?: number
  maxReplicationRows?: number
  pruneBlobs?: boolean
  pruneBlobFiles?: boolean
  blobGcGraceMs?: number
}

export interface CompactionResult {
  migratedTelemetryTables: string[]
  migratedTurns: number
  externalizedCheckpointBlobs: number
  externalizedAttachmentBlobs: number
  externalizedArtifacts: number
  compressedTurnMetadata: number
  compressedTaskFiles: number
  compressedArtifacts: number
  compressedActivity: number
  deduplicatedAttachments: number
  compressedReplicationVersions: number
  compressedReplicationRegisters: number
  deduplicatedReplicationStateLog: number
  removedCheckpointRefs: number
  removedCheckpointBlobs: number
  removedAttachmentBlobs: number
  removedBlobFiles: number
  reclaimedBlobFileBytes: number
  autoVacuumBefore: number
  autoVacuumAfter: number
  freelistBytesBefore: number
  freelistBytesAfter: number
  vacuumed: boolean
  incrementalVacuumed: boolean
  skippedVacuumLowDisk: boolean
  done: boolean
}

function hasTable(db: Database.Database, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

function hasEnoughFreeDiskForVacuum(db: Database.Database, multiplier: number, extraBytes: number) {
  if (db.memory) return false
  const pageSize = Number(db.pragma('page_size', { simple: true }))
  const pageCount = Number(db.pragma('page_count', { simple: true }))
  const freeCount = Number(db.pragma('freelist_count', { simple: true }))
  const liveBytes = Math.max(0, pageCount - freeCount) * pageSize
  try {
    const fsStats = statfsSync(dirname(db.name))
    const availBytes = Number(fsStats.bavail) * Number(fsStats.bsize)
    return availBytes >= liveBytes * multiplier + extraBytes
  } catch {
    return false
  }
}

function compressTextColumnByRowId(
  db: Database.Database,
  table: string,
  column: string,
  maxRows: number,
  batchSize: number,
  wrapBatch?: (run: () => void) => void,
) {
  if (!hasTable(db, table) || maxRows <= 0) return { compressed: 0, done: true }
  const selectStmt = db.prepare(
    `SELECT rowid AS row, ${column} AS val FROM ${table}
     WHERE rowid > ? AND typeof(${column}) = 'text' AND octet_length(${column}) >= 512
     ORDER BY rowid ASC LIMIT ?`,
  )
  const updateStmt = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`)
  let afterRowId = 0
  let scanned = 0
  let compressed = 0
  let done = false
  while (scanned < maxRows) {
    const limit = Math.min(batchSize, maxRows - scanned)
    const rows = selectStmt.all(afterRowId, limit) as Array<{ row: number; val: string }>
    if (!rows.length) {
      done = true
      break
    }
    const runBatch = () => {
      for (const row of rows) {
        afterRowId = row.row
        scanned++
        const encoded = compressText(row.val, 512)
        if (Buffer.isBuffer(encoded)) {
          updateStmt.run(encoded, row.row)
          compressed++
        }
      }
    }
    if (wrapBatch) wrapBatch(runBatch)
    else db.transaction(runBatch)()
    if (rows.length < limit) {
      done = true
      break
    }
  }
  return { compressed, done }
}

function compactArtifacts(
  db: Database.Database,
  blobStore: FileBlobStore | undefined,
  maxRows: number,
) {
  if (!hasTable(db, 'artifacts') || maxRows <= 0) {
    return { compressed: 0, externalized: 0, done: true }
  }
  if (!blobStore) {
    const inline = compressTextColumnByRowId(db, 'artifacts', 'value', maxRows, 50)
    return { compressed: inline.compressed, externalized: 0, done: inline.done }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS artifact_blob_refs (
      artifact_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      blob_hash TEXT NOT NULL,
      PRIMARY KEY (artifact_id, revision)
    );
    CREATE INDEX IF NOT EXISTS artifact_blob_refs_hash ON artifact_blob_refs(blob_hash);
  `)
  const selectStmt = db.prepare(`
    SELECT a.rowid AS row, a.id, a.revision, a.value
    FROM artifacts AS a
    LEFT JOIN artifact_blob_refs AS r ON r.artifact_id = a.id AND r.revision = a.revision
    WHERE a.rowid > ?
      AND octet_length(a.value) > 0
      AND (
        r.blob_hash IS NULL
        AND (
          (typeof(a.value) = 'text' AND octet_length(a.value) >= 512)
          OR typeof(a.value) = 'blob'
        )
      )
    ORDER BY a.rowid ASC
    LIMIT ?
  `)
  const updateValueStmt = db.prepare('UPDATE artifacts SET value = ? WHERE rowid = ?')
  const upsertRefStmt = db.prepare(
    'INSERT INTO artifact_blob_refs (artifact_id, revision, blob_hash) VALUES (?, ?, ?) ON CONFLICT(artifact_id, revision) DO UPDATE SET blob_hash = excluded.blob_hash',
  )

  let afterRowId = 0
  let scanned = 0
  let compressed = 0
  let externalized = 0
  let done = false
  while (scanned < maxRows) {
    const limit = Math.min(50, maxRows - scanned)
    const rows = selectStmt.all(afterRowId, limit) as Array<{
      row: number
      id: string
      revision: number
      value: string | Buffer
    }>
    if (!rows.length) {
      done = true
      break
    }
    const staged: Array<
      | { kind: 'external'; row: number; id: string; revision: number; hash: string }
      | { kind: 'inline'; row: number; value: Buffer }
    > = []
    for (const row of rows) {
      afterRowId = row.row
      scanned++
      const text = decompressText(row.value)
      const raw = Buffer.from(text, 'utf8')
      if (raw.length >= ARTIFACT_BLOB_THRESHOLD) {
        const hash = createHash('sha256').update(raw).digest('base64url')
        blobStore.put(hash, compressFramedBlob(raw).encoded)
        staged.push({ kind: 'external', row: row.row, id: row.id, revision: row.revision, hash })
      } else if (typeof row.value === 'string') {
        const encoded = compressText(text, 512)
        if (Buffer.isBuffer(encoded)) {
          staged.push({ kind: 'inline', row: row.row, value: encoded })
        }
      }
    }
    if (staged.length) {
      db.transaction(() => {
        for (const item of staged) {
          if (item.kind === 'external') {
            upsertRefStmt.run(item.id, item.revision, item.hash)
            updateValueStmt.run('', item.row)
            externalized++
          } else {
            updateValueStmt.run(item.value, item.row)
            compressed++
          }
        }
      })()
    }
    if (rows.length < limit) {
      done = true
      break
    }
  }
  return { compressed, externalized, done }
}

function deduplicateLegacyAttachments(
  db: Database.Database,
  blobStore: FileBlobStore | undefined,
  maxRows: number,
) {
  if (!hasTable(db, 'attachments') || maxRows <= 0) return { migrated: 0, done: true }
  db.exec(`
    CREATE TABLE IF NOT EXISTS attachment_blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS attachment_blob_refs (attachment_id TEXT PRIMARY KEY, blob_hash TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS attachment_blob_refs_hash ON attachment_blob_refs(blob_hash);
  `)
  const selectStmt = db.prepare(`
    SELECT a.rowid AS row, a.id, a.data
    FROM attachments AS a
    LEFT JOIN attachment_blob_refs AS r ON r.attachment_id = a.id
    WHERE a.rowid > ? AND r.attachment_id IS NULL
    ORDER BY a.rowid ASC
    LIMIT ?
  `)
  const hasBlobStmt = db.prepare('SELECT 1 FROM attachment_blobs WHERE hash = ?')
  const insertBlobStmt = db.prepare(
    'INSERT OR IGNORE INTO attachment_blobs (hash, data) VALUES (?, ?)',
  )
  const insertRefStmt = db.prepare(
    'INSERT INTO attachment_blob_refs (attachment_id, blob_hash) VALUES (?, ?) ON CONFLICT(attachment_id) DO UPDATE SET blob_hash = excluded.blob_hash',
  )
  const updateStmt = db.prepare('UPDATE attachments SET data = ? WHERE id = ?')

  let afterRowId = 0
  let migrated = 0
  let done = false
  while (migrated < maxRows) {
    const limit = Math.min(50, maxRows - migrated)
    const rows = selectStmt.all(afterRowId, limit) as Array<{
      row: number
      id: string
      data: Buffer
    }>
    if (!rows.length) {
      done = true
      break
    }
    db.transaction(() => {
      for (const row of rows) {
        afterRowId = row.row
        const raw = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data)
        const hash = createHash('sha256').update(raw).digest('base64url')
        if (!hasBlobStmt.get(hash)) {
          const encoded = compressFramedBlob(raw).encoded
          if (blobStore) {
            blobStore.put(hash, encoded)
            insertBlobStmt.run(hash, EMPTY_BLOB)
          } else {
            insertBlobStmt.run(hash, encoded)
          }
        }
        insertRefStmt.run(row.id, hash)
        updateStmt.run(EMPTY_BLOB, row.id)
        migrated++
      }
    })()
    if (rows.length < limit) {
      done = true
      break
    }
  }
  return { migrated, done }
}

function migrateInlineAttachmentBlobsToStore(
  db: Database.Database,
  blobStore: FileBlobStore | undefined,
  maxBlobs: number,
) {
  if (!blobStore || !hasTable(db, 'attachment_blobs') || maxBlobs <= 0) {
    return { migrated: 0, done: true }
  }
  const selectStmt = db.prepare(
    'SELECT rowid AS row, hash, data FROM attachment_blobs WHERE rowid > ? AND octet_length(data) > 0 ORDER BY rowid ASC LIMIT ?',
  )
  const clearStmt = db.prepare('UPDATE attachment_blobs SET data = ? WHERE hash = ?')
  let afterRowId = 0
  let migrated = 0
  let done = false
  while (migrated < maxBlobs) {
    const limit = Math.min(200, maxBlobs - migrated)
    const rows = selectStmt.all(afterRowId, limit) as Array<{
      row: number
      hash: string
      data: Buffer
    }>
    if (!rows.length) {
      done = true
      break
    }
    for (const row of rows) {
      const bytes = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data)
      blobStore.put(row.hash, bytes)
    }
    db.transaction(() => {
      for (const row of rows) {
        afterRowId = row.row
        clearStmt.run(EMPTY_BLOB, row.hash)
        migrated++
      }
    })()
    if (rows.length < limit) {
      done = true
      break
    }
  }
  return { migrated, done }
}

function reclaimDatabasePages(
  targetDb: Database.Database,
  options: {
    upgradeAutoVacuum: boolean
    multiplier: number
    extraBytes: number
  },
) {
  if (targetDb.memory || targetDb.readonly) {
    return { vacuumed: false, incrementalVacuumed: false, skippedVacuumLowDisk: false }
  }
  let vacuumed = false
  let incrementalVacuumed = false
  let skippedVacuumLowDisk = false
  const currentAutoVacuum = Number(targetDb.pragma('auto_vacuum', { simple: true }))
  const currentFreeCount = Number(targetDb.pragma('freelist_count', { simple: true }))
  const shouldUpgrade = options.upgradeAutoVacuum && currentAutoVacuum !== 2
  if (shouldUpgrade) {
    if (hasEnoughFreeDiskForVacuum(targetDb, options.multiplier, options.extraBytes)) {
      targetDb.pragma('auto_vacuum = INCREMENTAL')
      targetDb.exec('VACUUM')
      vacuumed = true
    } else {
      skippedVacuumLowDisk = true
    }
  } else if (currentAutoVacuum === 2 && currentFreeCount > 0) {
    targetDb.pragma('incremental_vacuum')
    incrementalVacuumed = true
  }
  targetDb.pragma('optimize')
  try {
    targetDb.pragma('wal_checkpoint(TRUNCATE)')
  } catch {
    targetDb.pragma('wal_checkpoint(PASSIVE)')
  }
  return { vacuumed, incrementalVacuumed, skippedVacuumLowDisk }
}

/** Losslessly migrates legacy databases to the 3-tier storage layout:
 * 1. Companion `telemetry.sqlite` for high-churn activity logs and rebuildable caches
 * 2. Content-addressed `<dataDir>/blobs/` store for immutable checkpoints, attachments, and artifacts
 * 3. Indexed, compressed, deduplicated replication logs + `auto_vacuum = INCREMENTAL`
 * Safe to rerun at any time; `:memory:` databases stay completely self-contained. */
export function compactRuntimeDatabase(
  db: Database.Database,
  options: CompactionOptions = {},
): CompactionResult {
  const pageSize = Number(db.pragma('page_size', { simple: true }))
  const autoVacuumBefore = Number(db.pragma('auto_vacuum', { simple: true }))
  const freelistBytesBefore = Number(db.pragma('freelist_count', { simple: true })) * pageSize

  if (db.readonly) {
    return {
      migratedTelemetryTables: [],
      migratedTurns: 0,
      externalizedCheckpointBlobs: 0,
      externalizedAttachmentBlobs: 0,
      externalizedArtifacts: 0,
      compressedTurnMetadata: 0,
      compressedTaskFiles: 0,
      compressedArtifacts: 0,
      compressedActivity: 0,
      deduplicatedAttachments: 0,
      compressedReplicationVersions: 0,
      compressedReplicationRegisters: 0,
      deduplicatedReplicationStateLog: 0,
      removedCheckpointRefs: 0,
      removedCheckpointBlobs: 0,
      removedAttachmentBlobs: 0,
      removedBlobFiles: 0,
      reclaimedBlobFileBytes: 0,
      autoVacuumBefore,
      autoVacuumAfter: autoVacuumBefore,
      freelistBytesBefore,
      freelistBytesAfter: freelistBytesBefore,
      vacuumed: false,
      incrementalVacuumed: false,
      skippedVacuumLowDisk: false,
      done: true,
    }
  }

  const telemetryDb = options.telemetryDb ?? getTelemetryDatabase(db)
  const blobStore = options.blobStore ?? openBlobStoreForDatabase(db)

  const telemetryMigration = migrateLegacyTelemetryTables(db, telemetryDb)

  let done = true
  let migratedTurns = 0
  let externalizedCheckpointBlobs = 0
  let removedCheckpointRefs = 0
  let removedCheckpointBlobs = 0
  if (hasTable(db, 'conversation_items')) {
    const checkpoints = new CheckpointBlobs(db, blobStore)
    const turnResult = checkpoints.migrateInlineTurns({
      maxTurns: options.maxTurns ?? Infinity,
      batchSize: 200,
    })
    migratedTurns = turnResult.migrated
    if (!turnResult.done) done = false

    const inlineBlobMigration = checkpoints.migrateInlineBlobsToStore({
      maxBlobs: options.maxBlobMigrationRows ?? Infinity,
      batchSize: 250,
    })
    externalizedCheckpointBlobs = inlineBlobMigration.migrated
    if (!inlineBlobMigration.done) done = false

    if (options.pruneBlobs !== false) {
      const pruned = checkpoints.pruneUnreferenced()
      removedCheckpointRefs = pruned.removedRefs
      removedCheckpointBlobs = pruned.removedBlobs
    }
  }

  const turnMeta = compressTextColumnByRowId(
    db,
    'conversation_turn_metadata',
    'value',
    options.maxTurnMetadataRows ?? Infinity,
    500,
  )
  if (!turnMeta.done) done = false

  const taskFiles = compressTextColumnByRowId(
    db,
    'workspace_task_files',
    'value',
    options.maxTaskFileRows ?? Infinity,
    50,
  )
  if (!taskFiles.done) done = false

  const artifacts = compactArtifacts(db, blobStore, options.maxArtifactRows ?? Infinity)
  if (!artifacts.done) done = false

  const hasActivityPayloadTrigger = !!telemetryDb
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'activity_tool_index_payload_update'",
    )
    .get()
  const activity = compressTextColumnByRowId(
    telemetryDb,
    'activity',
    'payload',
    options.maxActivityRows ?? Infinity,
    500,
    hasActivityPayloadTrigger
      ? (runBatch) => {
          // Lossless payload compression does not change decoded JSON; preserve `activity_tool_index`.
          telemetryDb.transaction(() => {
            telemetryDb.exec('DROP TRIGGER IF EXISTS activity_tool_index_payload_update')
            runBatch()
            telemetryDb.exec(ACTIVITY_PAYLOAD_TRIGGER_SQL)
          })()
        }
      : undefined,
  )
  if (!activity.done) done = false

  const attachments = deduplicateLegacyAttachments(
    db,
    blobStore,
    options.maxAttachmentRows ?? Infinity,
  )
  if (!attachments.done) done = false

  const inlineAttachmentMigration = migrateInlineAttachmentBlobsToStore(
    db,
    blobStore,
    options.maxBlobMigrationRows ?? Infinity,
  )
  if (!inlineAttachmentMigration.done) done = false

  let removedAttachmentBlobs = 0
  if (
    options.pruneBlobs !== false &&
    hasTable(db, 'attachment_blobs') &&
    hasTable(db, 'attachment_blob_refs')
  ) {
    db.prepare(
      'DELETE FROM attachment_blob_refs WHERE attachment_id NOT IN (SELECT id FROM attachments)',
    ).run()
    removedAttachmentBlobs = db
      .prepare(
        'DELETE FROM attachment_blobs WHERE hash NOT IN (SELECT blob_hash FROM attachment_blob_refs)',
      )
      .run().changes
  }

  if (
    options.pruneBlobs !== false &&
    hasTable(db, 'artifact_blob_refs') &&
    hasTable(db, 'artifacts')
  ) {
    db.prepare(
      `DELETE FROM artifact_blob_refs
       WHERE NOT EXISTS (
         SELECT 1 FROM artifacts AS a
         WHERE a.id = artifact_blob_refs.artifact_id AND a.revision = artifact_blob_refs.revision
       )`,
    ).run()
  }

  const replication = compactThreadReplicationStorage(db, {
    maxRows: options.maxReplicationRows ?? Infinity,
  })
  if (!replication.done) done = false

  let removedBlobFiles = 0
  let reclaimedBlobFileBytes = 0
  if (options.pruneBlobs !== false && options.pruneBlobFiles !== false && blobStore) {
    const gc = pruneUnreferencedBlobFiles(db, blobStore, {
      graceMs: options.blobGcGraceMs,
    })
    removedBlobFiles = gc.removedFiles
    reclaimedBlobFileBytes = gc.reclaimedBytes
  }

  let vacuumed = false
  let incrementalVacuumed = false
  let skippedVacuumLowDisk = false

  if (options.vacuum && !db.memory) {
    const coreReclaim = reclaimDatabasePages(db, {
      upgradeAutoVacuum: options.upgradeAutoVacuum !== false,
      multiplier: options.vacuumFreeSpaceMultiplier ?? 1.35,
      extraBytes: options.vacuumMinExtraFreeBytes ?? 64 * 1024 * 1024,
    })
    vacuumed = coreReclaim.vacuumed
    incrementalVacuumed = coreReclaim.incrementalVacuumed
    skippedVacuumLowDisk = coreReclaim.skippedVacuumLowDisk

    if (telemetryDb !== db) {
      reclaimDatabasePages(telemetryDb, {
        upgradeAutoVacuum: options.upgradeAutoVacuum !== false,
        multiplier: options.vacuumFreeSpaceMultiplier ?? 1.35,
        extraBytes: options.vacuumMinExtraFreeBytes ?? 64 * 1024 * 1024,
      })
    }
  }

  const autoVacuumAfter = Number(db.pragma('auto_vacuum', { simple: true }))
  const freelistBytesAfter = Number(db.pragma('freelist_count', { simple: true })) * pageSize

  return {
    migratedTelemetryTables: telemetryMigration.droppedLegacyTables,
    migratedTurns,
    externalizedCheckpointBlobs,
    externalizedAttachmentBlobs: inlineAttachmentMigration.migrated,
    externalizedArtifacts: artifacts.externalized,
    compressedTurnMetadata: turnMeta.compressed,
    compressedTaskFiles: taskFiles.compressed,
    compressedArtifacts: artifacts.compressed,
    compressedActivity: activity.compressed,
    deduplicatedAttachments: attachments.migrated,
    compressedReplicationVersions: replication.compressedVersions,
    compressedReplicationRegisters: replication.compressedRegisters,
    deduplicatedReplicationStateLog: replication.deduplicatedStateLog,
    removedCheckpointRefs,
    removedCheckpointBlobs,
    removedAttachmentBlobs,
    removedBlobFiles,
    reclaimedBlobFileBytes,
    autoVacuumBefore,
    autoVacuumAfter,
    freelistBytesBefore,
    freelistBytesAfter,
    vacuumed,
    incrementalVacuumed,
    skippedVacuumLowDisk,
    done,
  }
}

/** Reports counts of legacy uncompressed rows, inline blobs, and dead freelist pages without mutating the database. */
export function storageCompactionStats(
  db: Database.Database,
  telemetryDb: Database.Database = getTelemetryDatabase(db),
  blobStore: FileBlobStore | undefined = openBlobStoreForDatabase(db),
) {
  const pageSize = Number(db.pragma('page_size', { simple: true }))
  const freelistPages = Number(db.pragma('freelist_count', { simple: true }))
  const autoVacuum = Number(db.pragma('auto_vacuum', { simple: true }))
  const countOn = (target: Database.Database, sql: string) =>
    Number((target.prepare(sql).pluck().get() as number | undefined) ?? 0)
  const blobStats = blobStore ? blobStore.stats() : { files: 0, bytes: 0 }

  return {
    autoVacuum,
    freelistBytes: freelistPages * pageSize,
    blobsFiles: blobStats.files,
    blobsBytes: blobStats.bytes,
    uncompactedTurns: hasTable(db, 'conversation_items')
      ? countOn(
          db,
          hasTable(db, 'checkpoint_turn_files')
            ? `SELECT COUNT(*) FROM conversation_items AS item
               WHERE item.kind = 'turn' AND octet_length(item.value) >= 1024
                 AND instr(item.value, '"checkpoint"') > 0
                 AND NOT EXISTS (
                   SELECT 1 FROM checkpoint_turn_files AS ref
                   WHERE ref.task_id = item.task_id AND ref.turn_id = item.item_id
                 )`
            : `SELECT COUNT(*) FROM conversation_items
               WHERE kind = 'turn' AND octet_length(value) >= 1024 AND instr(value, '"checkpoint"') > 0`,
        )
      : 0,
    uncompactedActivityRows:
      (hasTable(telemetryDb, 'activity')
        ? countOn(
            telemetryDb,
            "SELECT COUNT(*) FROM activity WHERE typeof(payload) = 'text' AND octet_length(payload) >= 512",
          )
        : 0) +
      (db !== telemetryDb && hasTable(db, 'activity')
        ? countOn(
            db,
            "SELECT COUNT(*) FROM activity WHERE typeof(payload) = 'text' AND octet_length(payload) >= 512",
          )
        : 0),
    uncompactedArtifactRows: hasTable(db, 'artifacts')
      ? countOn(
          db,
          "SELECT COUNT(*) FROM artifacts WHERE typeof(value) = 'text' AND octet_length(value) >= 512",
        )
      : 0,
    uncompactedTaskFileRows: hasTable(db, 'workspace_task_files')
      ? countOn(
          db,
          "SELECT COUNT(*) FROM workspace_task_files WHERE typeof(value) = 'text' AND octet_length(value) >= 512",
        )
      : 0,
    uncompactedAttachmentRows:
      hasTable(db, 'attachments') && hasTable(db, 'attachment_blob_refs')
        ? countOn(
            db,
            `SELECT COUNT(*) FROM attachments AS a
             LEFT JOIN attachment_blob_refs AS r ON r.attachment_id = a.id
             WHERE r.attachment_id IS NULL`,
          )
        : hasTable(db, 'attachments')
          ? countOn(db, 'SELECT COUNT(*) FROM attachments')
          : 0,
    uncompactedReplicationRows:
      (hasTable(db, 'thread_versions')
        ? countOn(
            db,
            "SELECT COUNT(*) FROM thread_versions WHERE typeof(value) = 'text' AND octet_length(value) >= 256",
          )
        : 0) +
      (hasTable(db, 'thread_registers')
        ? countOn(
            db,
            "SELECT COUNT(*) FROM thread_registers WHERE typeof(value) = 'text' AND octet_length(value) >= 256",
          )
        : 0) +
      (hasTable(db, 'thread_state_log')
        ? countOn(
            db,
            "SELECT COUNT(*) FROM thread_state_log WHERE typeof(value) = 'text' AND substr(value, 1, 3) != '@v:'",
          )
        : 0),
    inlineBlobRows: blobStore
      ? (hasTable(db, 'checkpoint_blobs')
          ? countOn(db, 'SELECT COUNT(*) FROM checkpoint_blobs WHERE octet_length(data) > 0')
          : 0) +
        (hasTable(db, 'attachment_blobs')
          ? countOn(db, 'SELECT COUNT(*) FROM attachment_blobs WHERE octet_length(data) > 0')
          : 0)
      : 0,
  }
}
