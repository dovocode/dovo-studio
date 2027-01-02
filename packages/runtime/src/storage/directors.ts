import type Database from 'better-sqlite3'
import { Schema } from 'effect'
import {
  decode,
  captainSchema,
  type TaskSummary,
  type DirectorNotesRequest,
  type DirectorNotesResult,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

// Only subagent_spawn supplies this context. Ordinary Studio threads can also have a spawnParent.
export const crewContextSchema = Schema.Struct({
  enabled: Schema.Boolean,
  active: Schema.Boolean,
  rules: captainSchema.fields.rules,
})
export type CrewContext = typeof crewContextSchema.Type
export function crewContext(parent: TaskSummary): CrewContext {
  const enabled = !!parent.captain?.enabled
  return {
    enabled,
    active:
      enabled &&
      !parent.archived &&
      !parent.archivedAt &&
      !parent.queuePaused &&
      !['done', 'cancelled', 'failed'].includes(parent.status),
    rules: enabled ? parent.captain?.rules : undefined,
  }
}

export class DirectorStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS director_targeted_crew (
        task_id TEXT PRIMARY KEY, runtime_id TEXT NOT NULL, parent_id TEXT NOT NULL, context TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS director_notes (
        task_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, markdown TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS director_claims (
        task_id TEXT PRIMARY KEY, generation INTEGER NOT NULL, claim_id TEXT
      );
    `)
  }

  bindCrew(child: Pick<TaskSummary, 'id' | 'spawnParent'>, context: CrewContext) {
    const parent = child.spawnParent
    if (!parent) return
    this.db
      .prepare(
        'INSERT INTO director_targeted_crew(task_id,runtime_id,parent_id,context) VALUES (?,?,?,?)',
      )
      .run(child.id, parent.runtimeId, parent.threadId, JSON.stringify(context))
  }

  targetedCrew(
    child: Pick<TaskSummary, 'id' | 'spawnParent'>,
    localRuntimeId: string,
    tasks: readonly TaskSummary[],
  ) {
    const parent = child.spawnParent
    if (!parent) return
    const row = this.db
      .prepare(
        'SELECT context FROM director_targeted_crew WHERE task_id=? AND runtime_id=? AND parent_id=?',
      )
      .get(child.id, parent.runtimeId, parent.threadId) as { context: string } | undefined
    if (!row) return
    if (parent.runtimeId === localRuntimeId) {
      const current = tasks.find((t) => t.id === parent.threadId)
      return current ? crewContext(current) : { enabled: false, active: false, rules: undefined }
    }
    return decode(crewContextSchema, JSON.parse(row.context))
  }

  refreshCrew(id: string, context: CrewContext) {
    const json = JSON.stringify(context)
    this.db
      .prepare('UPDATE director_targeted_crew SET context=? WHERE task_id=? AND context<>?')
      .run(json, id, json)
  }

  nextGeneration(taskId: string, claimId: string, previous = 0) {
    const row = this.db
      .prepare(`INSERT INTO director_claims(task_id,generation,claim_id) VALUES(?,?,?)
      ON CONFLICT(task_id) DO UPDATE SET generation=max(generation+1,excluded.generation),claim_id=excluded.claim_id
      RETURNING generation`)
      .get(taskId, previous + 1, claimId) as { generation: number }
    return row.generation
  }

  release(taskId: string, claimId: string) {
    this.db
      .prepare('UPDATE director_claims SET claim_id=NULL WHERE task_id=? AND claim_id=?')
      .run(taskId, claimId)
  }

  forget(taskId: string) {
    this.db.prepare('DELETE FROM director_targeted_crew WHERE task_id=?').run(taskId)
    this.db.prepare('DELETE FROM director_notes WHERE task_id=?').run(taskId)
    this.db.prepare('DELETE FROM director_claims WHERE task_id=?').run(taskId)
  }

  notes(input: DirectorNotesRequest, briefId?: string): DirectorNotesResult {
    const { taskId, expectedRevision, markdown } = input
    return this.db.transaction(() => {
      const current = this.db
        .prepare('SELECT revision,markdown FROM director_notes WHERE task_id=?')
        .get(taskId) as { revision: number; markdown: string } | undefined
      const result = {
        ok: true as const,
        taskId,
        briefId,
        revision: current?.revision ?? 0,
        markdown: current?.markdown ?? '',
      }
      if (input.action === 'read') return result
      if (markdown === undefined || Buffer.byteLength(markdown) > 65536)
        throw new HttpError(400, 'Provide markdown up to 64 KiB.')
      if ((expectedRevision ?? 0) !== result.revision)
        throw new HttpError(409, 'Director notes changed. Read the latest revision and retry.')
      const revision = result.revision + 1
      this.db
        .prepare('INSERT OR REPLACE INTO director_notes(task_id,revision,markdown) VALUES(?,?,?)')
        .run(taskId, revision, markdown)
      return { ...result, revision, markdown }
    })()
  }
}
