import type Database from 'better-sqlite3'
import type { McpActionReceipt } from '@dovo/protocol'

export class McpActionReceiptStore {
  constructor(private readonly db: Database.Database) {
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
      'CREATE INDEX IF NOT EXISTS idx_mcp_action_receipts_task ON mcp_action_receipts (task_id, updated_at DESC)',
    )
  }

  /** Any action still pending across a runtime restart has an unknown external outcome. */
  reconcilePendingOnStartup(): number {
    const now = new Date().toISOString()
    const result = this.db
      .prepare(
        `UPDATE mcp_action_receipts
         SET status = 'outcome_unknown',
             error = COALESCE(error, 'Runtime restarted before action reply was recorded'),
             updated_at = ?
         WHERE status = 'pending'`,
      )
      .run(now)
    return result.changes
  }

  recordPending(input: {
    actionId: string
    taskId: string
    server: string
    tool: string
  }): McpActionReceipt {
    const existing = this.get(input.actionId)
    if (existing) return existing
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO mcp_action_receipts
         (action_id, task_id, server, tool, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(input.actionId, input.taskId, input.server, input.tool, now, now)
    return {
      actionId: input.actionId,
      taskId: input.taskId,
      server: input.server,
      tool: input.tool,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    }
  }

  complete(actionId: string, summary?: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE mcp_action_receipts
         SET status = 'completed', summary = ?, error = NULL, updated_at = ?
         WHERE action_id = ?`,
      )
      .run(summary ?? null, now, actionId)
  }

  fail(actionId: string, error: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE mcp_action_receipts
         SET status = 'failed', error = ?, updated_at = ?
         WHERE action_id = ?`,
      )
      .run(error, now, actionId)
  }

  markUnknown(actionId: string, error?: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE mcp_action_receipts
         SET status = 'outcome_unknown', error = ?, updated_at = ?
         WHERE action_id = ?`,
      )
      .run(error ?? 'External write outcome could not be confirmed', now, actionId)
  }

  get(actionId: string): McpActionReceipt | undefined {
    const row = this.db
      .prepare<
        [string],
        {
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
      >('SELECT * FROM mcp_action_receipts WHERE action_id = ?')
      .get(actionId)
    return row ? toReceipt(row) : undefined
  }

  listForTask(taskId: string, limit = 50): McpActionReceipt[] {
    const rows = this.db
      .prepare<
        [string, number],
        {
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
      >(
        `SELECT * FROM mcp_action_receipts
         WHERE task_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(taskId, limit)
    return rows.map(toReceipt)
  }
}

function toReceipt(row: {
  action_id: string
  task_id: string
  server: string
  tool: string
  status: McpActionReceipt['status']
  summary: string | null
  error: string | null
  created_at: string
  updated_at: string
}): McpActionReceipt {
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
