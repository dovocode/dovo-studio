import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  formatProofSummary,
  resolveRevisionChecks,
  type LinkedCheckout,
  type SignedProofLedgerCheckDigest,
  type RevisionCheckRecord,
  type RevisionCheckRerunPolicy,
  type Task,
} from '@dovo/protocol'

type RevisionCheckRow = {
  id: string
  revision: string
  command: string
  status: 'passed' | 'failed'
  exit_code: number | null
  log_ref: string | null
  verified_at: string
}

const matchingFailures = `FROM check_failure_paths p JOIN revision_checks c ON c.id=p.check_id
  WHERE p.project=? AND p.path IN (SELECT value FROM json_each(?)) AND c.status='failed'`

function mapRevisionCheckRow(row: RevisionCheckRow): RevisionCheckRecord {
  return {
    id: row.id,
    revision: row.revision,
    command: row.command,
    status: row.status,
    ...(row.exit_code !== null ? { exitCode: row.exit_code } : {}),
    ...(row.log_ref ? { logRef: row.log_ref } : {}),
    verifiedAt: row.verified_at,
  }
}

export type ProofSummaryOptions = {
  /**
   * Policy for multiple runs of the same command on the same revision:
   * - `'latest'` (default): the latest run supersedes earlier runs of that command on that revision.
   * - `'strict'`: any failure on that revision remains failed even if a later rerun passes.
   */
  rerunPolicy?: RevisionCheckRerunPolicy
}

export type ListRevisionChecksOptions = {
  rerunPolicy?: RevisionCheckRerunPolicy
  /** Deduplicate reruns per command for this revision (defaults to `true` when `rerunPolicy` is set). */
  resolveReruns?: boolean
}

export class RevisionCheckStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS check_failure_paths (
      project TEXT NOT NULL, path TEXT NOT NULL, check_id TEXT NOT NULL,
      PRIMARY KEY(project,path,check_id)
    )`)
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
      'CREATE TABLE IF NOT EXISTS revision_check_outputs(check_id TEXT PRIMARY KEY REFERENCES revision_checks(id) ON DELETE CASCADE,digest TEXT NOT NULL)',
    )
    // Older runtimes treat all revision_checks as evidence for the primary checkout.
    db.exec(`CREATE TABLE IF NOT EXISTS linked_proof_checks (
      task_id TEXT NOT NULL, checkout_id TEXT NOT NULL, repository_id TEXT NOT NULL,
      revision TEXT NOT NULL, command TEXT NOT NULL, status TEXT NOT NULL,
      exit_code INTEGER NOT NULL, digest TEXT NOT NULL, verified_at TEXT NOT NULL,
      PRIMARY KEY(task_id, checkout_id, repository_id, revision, command)
    )`)
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_revision_checks_task ON revision_checks (task_id, verified_at DESC)',
    )
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_revision_checks_task_revision ON revision_checks (task_id, revision, verified_at DESC)',
    )
  }

  recordOutput(checkId: string, digest: string) {
    this.db.prepare('INSERT INTO revision_check_outputs VALUES(?,?)').run(checkId, digest)
  }
  recordLinkedProofCheck(
    taskId: string,
    link: LinkedCheckout,
    revision: string,
    check: SignedProofLedgerCheckDigest,
  ) {
    this.db
      .prepare('INSERT OR REPLACE INTO linked_proof_checks VALUES(?,?,?,?,?,?,?,?,?)')
      .run(
        taskId,
        link.id,
        link.repositoryId,
        revision,
        check.command,
        check.status,
        check.exitCode,
        check.outputSha256,
        check.verifiedAt,
      )
  }
  proofDigests(
    taskId: string,
    revision: string,
    link?: LinkedCheckout,
  ): SignedProofLedgerCheckDigest[] {
    if (link)
      return this.db
        .prepare<[string, string, string, string], SignedProofLedgerCheckDigest>(
          `SELECT command, status, exit_code AS exitCode, digest AS outputSha256, verified_at AS verifiedAt
           FROM linked_proof_checks
           WHERE task_id=? AND checkout_id=? AND repository_id=? AND revision=?
           ORDER BY verified_at DESC, rowid DESC`,
        )
        .all(taskId, link.id, link.repositoryId, revision)
    const digest = this.db.prepare<[string], { digest: string }>(
      'SELECT digest FROM revision_check_outputs WHERE check_id=?',
    )
    return this.listForRevision(taskId, revision, { resolveReruns: true }).flatMap((check) => {
      const output = check.id && digest.get(check.id)
      if (!output || check.exitCode === undefined) return []
      return [
        {
          command: check.command,
          status: check.status,
          exitCode: check.exitCode,
          outputSha256: output.digest,
          verifiedAt: check.verifiedAt,
        },
      ]
    })
  }
  deleteByTask(taskId: string) {
    this.db.prepare('DELETE FROM linked_proof_checks WHERE task_id=?').run(taskId)
    this.db
      .prepare(
        'DELETE FROM revision_check_outputs WHERE check_id IN (SELECT id FROM revision_checks WHERE task_id=?)',
      )
      .run(taskId)
    this.db
      .prepare(
        'DELETE FROM check_failure_paths WHERE check_id IN (SELECT id FROM revision_checks WHERE task_id=?)',
      )
      .run(taskId)
    this.db.prepare('DELETE FROM revision_checks WHERE task_id=?').run(taskId)
  }

  record(
    taskId: string,
    record: Omit<RevisionCheckRecord, 'id'> & { id?: string },
  ): RevisionCheckRecord & { id: string } {
    const revision = record.revision.trim()
    const command = record.command.trim()
    if (!revision) throw new Error('Revision check requires a non-empty revision')
    if (!command) throw new Error('Revision check requires a non-empty command')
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
        revision,
        command,
        record.status,
        record.exitCode ?? null,
        record.logRef ?? null,
        record.verifiedAt,
      )
    return { ...record, id, revision, command }
  }

  rememberFailures(project: string, checkId: string, paths: readonly string[]) {
    if (!project || !paths.length) return
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO check_failure_paths(project,path,check_id) VALUES(?,?,?)',
    )
    for (const path of new Set(paths)) insert.run(project, path, checkId)
  }

  priorFailures(project: string, paths: readonly string[]) {
    if (!project || !paths.length) return []
    return this.db
      .prepare<
        [string, string],
        { path: string; command: string; count: number; lastFailure: string }
      >(
        `SELECT p.path,c.command,count(*) AS count,max(c.verified_at) AS lastFailure
       ${matchingFailures}
       GROUP BY p.path,c.command ORDER BY count DESC,lastFailure DESC,p.path,c.command LIMIT 20`,
      )
      .all(project, JSON.stringify(paths))
  }

  countPriorFailures(project: string, paths: readonly string[]) {
    if (!project || !paths.length) return 0
    return this.db
      .prepare<[string, string], { count: number }>(
        `SELECT count(DISTINCT p.check_id) AS count ${matchingFailures}`,
      )
      .get(project, JSON.stringify(paths))!.count
  }

  listForTask(taskId: string, limit: number | null = 20): RevisionCheckRecord[] {
    const rows =
      limit === null
        ? this.db
            .prepare<[string], RevisionCheckRow>(
              `SELECT id, revision, command, status, exit_code, log_ref, verified_at
               FROM revision_checks
               WHERE task_id = ?
               ORDER BY verified_at DESC, rowid DESC`,
            )
            .all(taskId)
        : this.db
            .prepare<[string, number], RevisionCheckRow>(
              `SELECT id, revision, command, status, exit_code, log_ref, verified_at
               FROM revision_checks
               WHERE task_id = ?
               ORDER BY verified_at DESC, rowid DESC
               LIMIT ?`,
            )
            .all(taskId, limit)
    return rows.map(mapRevisionCheckRow)
  }

  listForRevision(
    taskId: string,
    revision: string,
    options: ListRevisionChecksOptions = {},
  ): RevisionCheckRecord[] {
    const normalizedRevision = revision.trim()
    if (!normalizedRevision) return []
    const rows = this.db
      .prepare<[string, string], RevisionCheckRow>(
        `SELECT id, revision, command, status, exit_code, log_ref, verified_at
         FROM revision_checks
         WHERE task_id = ? AND revision = ?
         ORDER BY verified_at DESC, rowid DESC`,
      )
      .all(taskId, normalizedRevision)
      .map(mapRevisionCheckRow)
    const shouldResolve = options.resolveReruns ?? options.rerunPolicy !== undefined
    return shouldResolve
      ? resolveRevisionChecks(rows, {
          rerunPolicy: options.rerunPolicy,
          tieBreaker: 'first',
        })
      : rows
  }

  /**
   * Build a compact revision-bound proof summary for a task's current checkpoint revision.
   * Queries all checks for the revision (not capped at 20) and resolves reruns according to
   * `options.rerunPolicy` (default `'latest'`).
   */
  proofSummaryFor(
    taskId: string,
    revision: string | undefined,
    visualCaptures = 0,
    options: ProofSummaryOptions = {},
  ): Task['proofSummary'] {
    const normalizedRevision = revision?.trim() || undefined
    let resolved: RevisionCheckRecord[]
    let stale = false

    if (normalizedRevision) {
      const matchingRows = this.listForRevision(taskId, normalizedRevision)
      if (matchingRows.length === 0) {
        const hasAnyCheck = this.db
          .prepare<[string], { found: number }>(
            'SELECT 1 AS found FROM revision_checks WHERE task_id = ? LIMIT 1',
          )
          .get(taskId)
        if (!hasAnyCheck) return undefined
        resolved = []
        stale = true
      } else {
        resolved = resolveRevisionChecks(matchingRows, {
          rerunPolicy: options.rerunPolicy,
          tieBreaker: 'first',
        })
      }
    } else {
      const allRows = this.listForTask(taskId, null)
      if (allRows.length === 0) return undefined
      resolved = resolveRevisionChecks(allRows, {
        rerunPolicy: options.rerunPolicy,
        tieBreaker: 'first',
      })
    }

    const checksPassed = resolved.filter((r) => r.status === 'passed').length
    const checksFailed = resolved.filter((r) => r.status === 'failed').length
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
      revision: normalizedRevision,
    })
    return {
      status,
      checksPassed,
      checksFailed,
      visualCaptures,
      ...(normalizedRevision ? { revision: normalizedRevision } : {}),
      label,
    }
  }
}
