import type Database from 'better-sqlite3'
import { statSync } from 'node:fs'
import { z } from 'zod'

const options = z.strictObject({
  dryRun: z.boolean().default(true),
  pruneToolPayloadsOlderThanDays: z.int().min(1).max(36500).optional(),
  vacuum: z.boolean().optional(),
})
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

export function storageMaintenance(
  db: Database.Database,
  action: 'breakdown' | 'cleanup',
  value: unknown,
  now = Date.now(),
) {
  const { dryRun, pruneToolPayloadsOlderThanDays: days, vacuum } = options.parse(value)
  const before = sizes(db)
  const cutoff = new Date(now - (days ?? 30) * 86400000).toISOString()
  // Preserve message history, tool identity, and artifact and image payloads.
  const candidate = `kind='tool' AND id NOT GLOB 'artifact:*' AND time < ? AND json_valid(payload)
 AND json_type(payload)='object' AND payload NOT LIKE '%data:image/%' AND json_extract(payload,'$.pruned') IS NULL`
  const replacement = `json_set(json_remove(payload,'$.output','$.input','$.result','$.event','$.args','$.arguments','$.content','$.stdout','$.stderr'),'$.pruned',1)`
  const condition = candidate + ' AND octet_length(payload)>octet_length(' + replacement + ')'
  const counts = db
    .prepare(
      'SELECT count(*) AS rows,coalesce(sum(octet_length(payload)-octet_length(' +
        replacement +
        ')),0) AS bytes FROM activity WHERE ' +
        condition,
    )
    .get(cutoff) as { rows: number; bytes: number }
  if (action === 'breakdown') {
    const tables = db
      .prepare('SELECT name,sum(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC')
      .all()
    return {
      ...before,
      tables,
      prunableToolPayloadBytes: counts.bytes,
      prunableToolPayloadRows: counts.rows,
    }
  }
  if (!dryRun) {
    if (days !== undefined)
      db.prepare('UPDATE activity SET payload=' + replacement + ' WHERE ' + condition).run(cutoff)
    if (vacuum && !db.memory) {
      db.pragma('incremental_vacuum(4096)')
      db.pragma('wal_checkpoint(PASSIVE)')
    }
  }
  return {
    ok: true,
    dryRun,
    prunedRows: days ? counts.rows : 0,
    estimatedReclaimedBytes: days ? counts.bytes : 0,
    beforeBytes: before.totalBytes,
    afterBytes: sizes(db).totalBytes,
  }
}
