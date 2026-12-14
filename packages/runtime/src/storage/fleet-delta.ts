import type Database from 'better-sqlite3'
import type { FleetDeltaEvent, FleetDeltaResponse } from '@dovo/protocol'

const RETAINED_DELTAS = 2000

export class FleetDeltaLog {
  private readonly insertStmt: Database.Statement
  private readonly pruneStmt: Database.Statement
  private readonly latestStmt: Database.Statement<[], { latest: number | null }>
  private readonly boundsStmt: Database.Statement<
    [],
    { oldest: number | null; latest: number | null }
  >
  private readonly sinceStmt: Database.Statement<
    [number, number],
    {
      cursor: number
      kind: FleetDeltaEvent['kind']
      entity_id: string
      task_id: string | null
      status: string | null
      summary: string | null
      at: string
    }
  >

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS fleet_delta_events (
      cursor INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      task_id TEXT,
      status TEXT,
      summary TEXT,
      at TEXT NOT NULL
    )`)
    this.insertStmt = db.prepare(
      `INSERT INTO fleet_delta_events (kind, entity_id, task_id, status, summary, at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    this.pruneStmt = db.prepare('DELETE FROM fleet_delta_events WHERE cursor <= ?')
    this.latestStmt = db.prepare<[], { latest: number | null }>(
      'SELECT MAX(cursor) AS latest FROM fleet_delta_events',
    )
    this.boundsStmt = db.prepare<[], { oldest: number | null; latest: number | null }>(
      'SELECT MIN(cursor) AS oldest, MAX(cursor) AS latest FROM fleet_delta_events',
    )
    this.sinceStmt = db.prepare<
      [number, number],
      {
        cursor: number
        kind: FleetDeltaEvent['kind']
        entity_id: string
        task_id: string | null
        status: string | null
        summary: string | null
        at: string
      }
    >(
      `SELECT cursor, kind, entity_id, task_id, status, summary, at
       FROM fleet_delta_events
       WHERE cursor > ?
       ORDER BY cursor ASC
       LIMIT ?`,
    )
  }

  record(input: {
    kind: FleetDeltaEvent['kind']
    entityId: string
    taskId?: string
    status?: string
    summary?: string
    at?: string
  }): number {
    const at = input.at ?? new Date().toISOString()
    const info = this.insertStmt.run(
      input.kind,
      input.entityId,
      input.taskId ?? null,
      input.status ?? null,
      input.summary ?? null,
      at,
    )
    const cursor = Number(info.lastInsertRowid)
    if (cursor > RETAINED_DELTAS && cursor % 100 === 0) {
      this.pruneStmt.run(cursor - RETAINED_DELTAS)
    }
    return cursor
  }

  latestCursor(): number {
    const row = this.latestStmt.get()
    return row?.latest ?? 0
  }

  since(afterCursor: number, runtimeId: string, limit = 200): FleetDeltaResponse {
    const bounds = this.boundsStmt.get()
    const latest = bounds?.latest ?? 0
    const oldest = bounds?.oldest ?? 0
    if (afterCursor > latest) {
      return { runtimeId, cursor: latest, resetRequired: true, events: [] }
    }
    if (afterCursor > 0 && oldest > 0 && afterCursor < oldest - 1) {
      return { runtimeId, cursor: latest, resetRequired: true, events: [] }
    }
    const rows = this.sinceStmt.all(afterCursor, Math.max(1, Math.min(limit, 500)))
    const events: FleetDeltaEvent[] = rows.map((row) => ({
      cursor: row.cursor,
      runtimeId,
      kind: row.kind,
      entityId: row.entity_id,
      ...(row.task_id ? { taskId: row.task_id } : {}),
      ...(row.status ? { status: row.status } : {}),
      ...(row.summary ? { summary: row.summary } : {}),
      at: row.at,
    }))
    const cursor = events.length ? events[events.length - 1]!.cursor : latest
    return { runtimeId, cursor, resetRequired: false, events }
  }
}
