import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { formatProofSummary, type RevisionCheckRecord, type Task } from '@dovo/protocol'

export class RevisionCheckStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS revision_checks (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      command TEXT NOT NULL,
      status TEXT NOT NULL,
      exit_code INTEGER,
      log_ref TEXT,
      verified_at TEXT NOT NULL
    )`)
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_revision_checks_task ON revision_checks (task_id, verified_at DESC)',
    )
  }

  record(
    taskId: string,
    record: Omit<RevisionCheckRecord, 'id'> & { id?: string },
  ): RevisionCheckRecord {
    const id = record.id ?? randomUUID()
    this.db
      .prepare(
        `INSERT OR REPLACE INTO revision_checks
         (id, task_id, revision, command, status, exit_code, log_ref, verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        taskId,
        record.revision,
        record.command,
        record.status,
        record.exitCode ?? null,
        record.logRef ?? null,
        record.verifiedAt,
      )
    return { ...record, id }
  }

  listForTask(taskId: string, limit = 20): RevisionCheckRecord[] {
    const rows = this.db
      .prepare<
        [string, number],
        {
          id: string
          revision: string
          command: string
          status: 'passed' | 'failed'
          exit_code: number | null
          log_ref: string | null
          verified_at: string
        }
      >(
        `SELECT id, revision, command, status, exit_code, log_ref, verified_at
         FROM revision_checks
         WHERE task_id = ?
         ORDER BY verified_at DESC
         LIMIT ?`,
      )
      .all(taskId, limit)
    return rows.map((row) => ({
      id: row.id,
      revision: row.revision,
      command: row.command,
      status: row.status,
      ...(row.exit_code !== null ? { exitCode: row.exit_code } : {}),
      ...(row.log_ref ? { logRef: row.log_ref } : {}),
      verifiedAt: row.verified_at,
    }))
  }

  /** Build a compact revision-bound proof summary for a task's current checkpoint revision. */
  proofSummaryFor(
    taskId: string,
    revision: string | undefined,
    visualCaptures = 0,
  ): Task['proofSummary'] {
    const records = this.listForTask(taskId)
    if (!records.length) return undefined
    const matching = revision ? records.filter((r) => r.revision === revision) : records
    const stale = Boolean(revision && matching.length === 0)
    const checksPassed = matching.filter((r) => r.status === 'passed').length
    const checksFailed = matching.filter((r) => r.status === 'failed').length
    const status = stale
      ? 'stale'
      : checksFailed > 0
        ? 'failed'
        : checksPassed > 0
          ? 'passed'
          : 'missing'
    const label = formatProofSummary({
      verificationState: status,
      checksPassed,
      checksFailed,
      visualCaptures,
      revision,
    })
    return {
      status,
      checksPassed,
      checksFailed,
      visualCaptures,
      ...(revision ? { revision } : {}),
      label,
    }
  }
}
