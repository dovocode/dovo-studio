import type Database from 'better-sqlite3'
import type { McpActionReceipt } from '@dovo/protocol'

type ReceiptRow = {
  action_id: string
  task_id: string
  server: string
  tool: string
  status: McpActionReceipt['status']
  summary: string | null
  error: string | null
  created_at: string
  updated_at: string
}

export class McpActionReceiptStore {
  private readonly stmtDeleteReviewsByTask: Database.Statement<[string]>
  private readonly stmtDeleteReceiptsByTask: Database.Statement<[string]>
  private readonly stmtReconcilePending: Database.Statement<[string]>
  private readonly stmtInsertPending: Database.Statement<
    [string, string, string, string, string, string]
  >
  private readonly stmtComplete: Database.Statement<[string | null, string, string]>
  private readonly stmtFail: Database.Statement<[string, string, string]>
  private readonly stmtMarkUnknown: Database.Statement<[string, string, string]>
  private readonly stmtGet: Database.Statement<[string], ReceiptRow>
  private readonly stmtUnresolvedCount: Database.Statement<[string], { count: number }>
  private readonly stmtReviewedFiltered: Database.Statement<[string, string], { action_id: string }>
  private readonly stmtReviewedAll: Database.Statement<[string], { action_id: string }>
  private readonly stmtInsertReview: Database.Statement<[string, string, string]>
  private readonly stmtDeleteReview: Database.Statement<[string, string]>
  private readonly stmtListForTask: Database.Statement<[string, number], ReceiptRow>
  private readonly deleteByTaskTx: (taskId: string) => void
  private readonly recordPendingTx: (input: {
    actionId: string
    taskId: string
    server: string
    tool: string
  }) => McpActionReceipt
  private readonly setReviewedTx: (taskId: string, actionId: string, reviewed: boolean) => boolean

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS mcp_receipt_reviews (
      action_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, reviewed_at TEXT NOT NULL
    )`)
    db.exec('CREATE INDEX IF NOT EXISTS mcp_reviews_task ON mcp_receipt_reviews(task_id)')
    db.exec(`CREATE TABLE IF NOT EXISTS mcp_action_receipts (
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
    db.exec(
      "CREATE INDEX IF NOT EXISTS mcp_unknown_task ON mcp_action_receipts(task_id,action_id) WHERE status='outcome_unknown'",
    )
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_mcp_action_receipts_task ON mcp_action_receipts (task_id, updated_at DESC)',
    )
    this.stmtDeleteReviewsByTask = db.prepare('DELETE FROM mcp_receipt_reviews WHERE task_id=?')
    this.stmtDeleteReceiptsByTask = db.prepare('DELETE FROM mcp_action_receipts WHERE task_id=?')
    this.stmtReconcilePending = db.prepare(
      `UPDATE mcp_action_receipts
       SET status = 'outcome_unknown',
           error = COALESCE(error, 'Runtime restarted before action reply was recorded'),
           updated_at = ?
       WHERE status = 'pending'`,
    )
    this.stmtInsertPending = db.prepare(
      `INSERT OR IGNORE INTO mcp_action_receipts
       (action_id, task_id, server, tool, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    )
    this.stmtComplete = db.prepare(
      `UPDATE mcp_action_receipts
       SET status = 'completed', summary = ?, error = NULL, updated_at = ?
       WHERE action_id = ?`,
    )
    this.stmtFail = db.prepare(
      `UPDATE mcp_action_receipts
       SET status = 'failed', error = ?, updated_at = ?
       WHERE action_id = ?`,
    )
    this.stmtMarkUnknown = db.prepare(
      `UPDATE mcp_action_receipts
       SET status = 'outcome_unknown', error = ?, updated_at = ?
       WHERE action_id = ?`,
    )
    this.stmtGet = db.prepare('SELECT * FROM mcp_action_receipts WHERE action_id = ?')
    this.stmtUnresolvedCount = db.prepare(`
      SELECT count(*) AS count FROM mcp_action_receipts a
      WHERE task_id=? AND status='outcome_unknown' AND NOT EXISTS (
        SELECT 1 FROM mcp_receipt_reviews r WHERE r.action_id=a.action_id
      )`)
    this.stmtReviewedFiltered = db.prepare(`
      SELECT action_id FROM mcp_receipt_reviews
      WHERE task_id=? AND action_id IN (SELECT value FROM json_each(?))`)
    this.stmtReviewedAll = db.prepare('SELECT action_id FROM mcp_receipt_reviews WHERE task_id=?')
    this.stmtInsertReview = db.prepare('INSERT OR IGNORE INTO mcp_receipt_reviews VALUES (?,?,?)')
    this.stmtDeleteReview = db.prepare(
      'DELETE FROM mcp_receipt_reviews WHERE action_id=? AND task_id=?',
    )
    this.stmtListForTask = db.prepare(
      `SELECT * FROM mcp_action_receipts
       WHERE task_id = ?
       ORDER BY updated_at DESC, rowid DESC
       LIMIT ?`,
    )
    this.deleteByTaskTx = db.transaction((taskId: string) => {
      this.stmtDeleteReviewsByTask.run(taskId)
      this.stmtDeleteReceiptsByTask.run(taskId)
    })
    this.recordPendingTx = db.transaction(
      (input: { actionId: string; taskId: string; server: string; tool: string }) => {
        const now = new Date().toISOString()
        const result = this.stmtInsertPending.run(
          input.actionId,
          input.taskId,
          input.server,
          input.tool,
          now,
          now,
        )
        if (result.changes === 0) {
          const existing = this.stmtGet.get(input.actionId)
          if (existing) return toReceipt(existing)
        }
        return {
          actionId: input.actionId,
          taskId: input.taskId,
          server: input.server,
          tool: input.tool,
          status: 'pending' as const,
          createdAt: now,
          updatedAt: now,
        }
      },
    )
    this.setReviewedTx = db.transaction((taskId: string, actionId: string, reviewed: boolean) => {
      const row = this.stmtGet.get(actionId)
      if (row?.task_id !== taskId || row.status !== 'outcome_unknown') return false
      if (reviewed) this.stmtInsertReview.run(actionId, taskId, new Date().toISOString())
      else this.stmtDeleteReview.run(actionId, taskId)
      return true
    })
  }

  deleteByTask(taskId: string) {
    this.deleteByTaskTx(taskId)
  }

  /** Any action still pending across a runtime restart has an unknown external outcome. */
  reconcilePendingOnStartup(): number {
    const result = this.stmtReconcilePending.run(new Date().toISOString())
    return result.changes
  }

  recordPending(input: {
    actionId: string
    taskId: string
    server: string
    tool: string
  }): McpActionReceipt {
    return this.recordPendingTx(input)
  }

  complete(actionId: string, summary?: string): void {
    this.stmtComplete.run(summary ?? null, new Date().toISOString(), actionId)
  }

  fail(actionId: string, error: string): void {
    this.stmtFail.run(error, new Date().toISOString(), actionId)
  }

  markUnknown(actionId: string, error?: string): void {
    this.stmtMarkUnknown.run(
      error ?? 'External write outcome could not be confirmed',
      new Date().toISOString(),
      actionId,
    )
  }

  get(actionId: string): McpActionReceipt | undefined {
    const row = this.stmtGet.get(actionId)
    return row ? toReceipt(row) : undefined
  }

  unresolvedCount(taskId: string) {
    return this.stmtUnresolvedCount.get(taskId)!.count
  }

  reviewed(taskId: string, receipts?: readonly McpActionReceipt[]) {
    if (receipts) {
      const ids = receipts.filter((r) => r.status === 'outcome_unknown').map((r) => r.actionId)
      if (!ids.length) return []
      return this.stmtReviewedFiltered.all(taskId, JSON.stringify(ids)).map((r) => r.action_id)
    }
    return this.stmtReviewedAll.all(taskId).map((row) => row.action_id)
  }

  setReviewed(taskId: string, actionId: string, reviewed: boolean) {
    return this.setReviewedTx(taskId, actionId, reviewed)
  }

  listForTask(taskId: string, limit = 50): McpActionReceipt[] {
    return this.stmtListForTask.all(taskId, limit).map(toReceipt)
  }
}

function toReceipt(row: ReceiptRow): McpActionReceipt {
  return {
    actionId: row.action_id,
    taskId: row.task_id,
    server: row.server,
    tool: row.tool,
    status: row.status,
    ...(row.summary ? { summary: row.summary } : {}),
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}
