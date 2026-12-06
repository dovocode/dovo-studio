import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  createRaceGate,
  evaluatePrecedents,
  holdRaceRequest,
  releaseRaceRequest,
  type PrecedentEvaluation,
  type PrecedentRule,
  type RaceGateState,
  type ThreadTreaty,
} from '@dovo/protocol'

export class MoonshotStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS trust_precedents (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      weekday INTEGER,
      rationale TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      applied_count INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS thread_treaties (
      id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS race_gates (
      gate_id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  }

  // --- Precedents ---

  addPrecedent(input: {
    category: PrecedentRule['category']
    weekday?: number
    rationale: string
    source: PrecedentRule['source']
  }): PrecedentRule {
    const rule: PrecedentRule = {
      id: randomUUID(),
      category: input.category,
      ...(input.weekday !== undefined ? { weekday: input.weekday } : {}),
      rationale: input.rationale,
      source: input.source,
      createdAt: new Date().toISOString(),
      appliedCount: 0,
    }
    this.db
      .prepare(
        `INSERT INTO trust_precedents
         (id, category, weekday, rationale, source, created_at, applied_count)
         VALUES (?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        rule.id,
        rule.category,
        rule.weekday ?? null,
        rule.rationale,
        rule.source,
        rule.createdAt,
      )
    return rule
  }

  listPrecedents(includeRevoked = false): PrecedentRule[] {
    const sql = includeRevoked
      ? 'SELECT * FROM trust_precedents ORDER BY created_at DESC'
      : 'SELECT * FROM trust_precedents WHERE revoked_at IS NULL ORDER BY created_at DESC'
    const rows = this.db
      .prepare<
        [],
        {
          id: string
          category: PrecedentRule['category']
          weekday: number | null
          rationale: string
          source: PrecedentRule['source']
          created_at: string
          applied_count: number
          revoked_at: string | null
        }
      >(sql)
      .all()
    return rows.map((row) => ({
      id: row.id,
      category: row.category,
      ...(row.weekday !== null ? { weekday: row.weekday } : {}),
      rationale: row.rationale,
      source: row.source,
      createdAt: row.created_at,
      appliedCount: row.applied_count,
      ...(row.revoked_at ? { revokedAt: row.revoked_at } : {}),
    }))
  }

  revokePrecedent(id: string): boolean {
    const result = this.db
      .prepare('UPDATE trust_precedents SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id)
    return result.changes > 0
  }

  evaluatePrecedentsFor(context: {
    category: PrecedentRule['category']
    weekday: number
  }): PrecedentEvaluation {
    const result = evaluatePrecedents(this.listPrecedents(false), context)
    if (result.action === 'deny') {
      this.db
        .prepare('UPDATE trust_precedents SET applied_count = applied_count + 1 WHERE id = ?')
        .run(result.rule.id)
    }
    return result
  }

  // --- Treaties ---

  proposeTreaty(input: {
    threadAId: string
    threadBId: string
    filePath: string
    threadAOwnedPaths: string[]
    threadBOwnedPaths: string[]
    summary: string
  }): ThreadTreaty {
    const now = new Date().toISOString()
    const treaty: ThreadTreaty = {
      id: randomUUID(),
      ...input,
      status: 'proposed',
      createdAt: now,
      updatedAt: now,
    }
    this.db
      .prepare('INSERT INTO thread_treaties (id, value, updated_at) VALUES (?, ?, ?)')
      .run(treaty.id, JSON.stringify(treaty), now)
    return treaty
  }

  listTreaties(): ThreadTreaty[] {
    const rows = this.db
      .prepare<[], { value: string }>('SELECT value FROM thread_treaties ORDER BY updated_at DESC')
      .all()
    return rows.map((row) => JSON.parse(row.value) as ThreadTreaty)
  }

  updateTreatyStatus(id: string, status: ThreadTreaty['status']): ThreadTreaty | undefined {
    const row = this.db
      .prepare<[string], { value: string }>('SELECT value FROM thread_treaties WHERE id = ?')
      .get(id)
    if (!row) return undefined
    const next: ThreadTreaty = {
      ...(JSON.parse(row.value) as ThreadTreaty),
      status,
      updatedAt: new Date().toISOString(),
    }
    this.db
      .prepare('UPDATE thread_treaties SET value = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(next), next.updatedAt, id)
    return next
  }

  // --- On-Command Real-Phone Race Gates ---

  saveRaceGate(state: RaceGateState): RaceGateState {
    const now = new Date().toISOString()
    this.db
      .prepare('INSERT OR REPLACE INTO race_gates (gate_id, value, updated_at) VALUES (?, ?, ?)')
      .run(state.gateId, JSON.stringify(state), now)
    return state
  }

  getRaceGate(gateId: string): RaceGateState | undefined {
    const row = this.db
      .prepare<[string], { value: string }>('SELECT value FROM race_gates WHERE gate_id = ?')
      .get(gateId)
    return row ? (JSON.parse(row.value) as RaceGateState) : undefined
  }

  createGate(gateId: string, resource: string): RaceGateState {
    return this.saveRaceGate(createRaceGate(gateId, resource))
  }

  holdOnGate(
    gateId: string,
    input: { requestId: string; deviceId: string; label: string },
  ): RaceGateState | undefined {
    const current = this.getRaceGate(gateId)
    if (!current) return undefined
    return this.saveRaceGate(holdRaceRequest(current, input))
  }

  releaseOnGate(gateId: string, requestId: string, releaseId: string): RaceGateState | undefined {
    const current = this.getRaceGate(gateId)
    if (!current) return undefined
    return this.saveRaceGate(releaseRaceRequest(current, requestId, releaseId))
  }

  resetGate(gateId: string): RaceGateState | undefined {
    const current = this.getRaceGate(gateId)
    if (!current) return undefined
    return this.saveRaceGate(createRaceGate(current.gateId, current.resource))
  }
}
