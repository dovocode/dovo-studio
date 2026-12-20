import type Database from 'better-sqlite3'
import {
  decode,
  agentThreadEventSchema,
  type AgentThreadEvent,
  type AgentThreadPage,
} from '@dovo/protocol'

type RawEventRow = {
  seq: number
  id: string
  payload: string
}

type CountRow = {
  total: number
  revision: number | null
}

/**
 * Durable, independently paginated SQLite log of Agent-lane coordination events
 * (child completions, child questions, delegated watch updates, intermediate wakeup
 * references, and mid-turn fork receipts). Stored outside `Task.messages` so provider
 * replay, transcripts, and Try Again never see internal subagent notifications.
 */
export class AgentThreadStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_thread_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        task_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS agent_thread_events_task_seq
        ON agent_thread_events(task_id, seq DESC);
    `)
  }

  /** Idempotently append one coordination event and return updated task counters. */
  append(event: AgentThreadEvent): { inserted: boolean; total: number; revision: number } {
    const validated = decode(agentThreadEventSchema, event)
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO agent_thread_events (id, task_id, created_at, payload)
         VALUES (?, ?, ?, ?)`,
      )
      .run(validated.id, validated.taskId, validated.createdAt, JSON.stringify(validated))
    const counts = this.summary(validated.taskId)
    return { inserted: info.changes > 0, ...counts }
  }

  summary(taskId: string): { total: number; revision: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total, COALESCE(MAX(seq), 0) AS revision
         FROM agent_thread_events WHERE task_id = ?`,
      )
      .get(taskId) as CountRow | undefined
    return {
      total: Number(row?.total ?? 0),
      revision: Number(row?.revision ?? 0),
    }
  }

  /** Page chronological Agent-thread events newest-window-first using opaque cursor `seq`. */
  page(taskId: string, before?: string, limit = 60): AgentThreadPage {
    const bounded = Math.max(1, Math.min(200, Math.floor(limit)))
    const cursorSeq = before ? Number.parseInt(before, 10) : undefined
    const hasCursor = cursorSeq !== undefined && Number.isFinite(cursorSeq) && cursorSeq > 0
    const rows = (
      hasCursor
        ? this.db
            .prepare(
              `SELECT seq, id, payload FROM agent_thread_events
               WHERE task_id = ? AND seq < ?
               ORDER BY seq DESC LIMIT ?`,
            )
            .all(taskId, cursorSeq, bounded + 1)
        : this.db
            .prepare(
              `SELECT seq, id, payload FROM agent_thread_events
               WHERE task_id = ?
               ORDER BY seq DESC LIMIT ?`,
            )
            .all(taskId, bounded + 1)
    ) as RawEventRow[]

    const hasMore = rows.length > bounded
    const pageRows = (hasMore ? rows.slice(0, bounded) : rows).reverse()
    const events: AgentThreadEvent[] = []
    for (const row of pageRows) {
      try {
        events.push(decode(agentThreadEventSchema, JSON.parse(row.payload)))
      } catch {
        // Ignore corrupted legacy rows rather than failing the whole pane.
      }
    }
    const { total, revision } = this.summary(taskId)
    const oldest = pageRows[0]
    return {
      events,
      ...(hasMore && oldest ? { before: String(oldest.seq) } : {}),
      revision,
      total,
    }
  }

  deleteTask(taskId: string): void {
    this.db.prepare(`DELETE FROM agent_thread_events WHERE task_id = ?`).run(taskId)
  }
}
