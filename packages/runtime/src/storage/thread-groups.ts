import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  createThreadGroupSchema,
  decode,
  threadGroupSchema,
  updateThreadGroupSchema,
  type CreateThreadGroup,
  type ThreadGroup,
  type UpdateThreadGroup,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

/** SQLite-backed store for pinnable cross-project / cross-computer thread groups. */
export class ThreadGroupStore {
  private _revision = 0
  private cache?: ThreadGroup[]

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.cache = undefined
    this._revision++
  }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS thread_groups (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  }

  list(): ThreadGroup[] {
    if (!this.cache) {
      const rows = this.db
        .prepare<[], { payload: string }>(
          'SELECT payload FROM thread_groups ORDER BY updated_at DESC',
        )
        .all()
      this.cache = rows
        .map((row) => decode(threadGroupSchema, JSON.parse(row.payload)))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))
    }
    return this.cache
  }

  get(id: string): ThreadGroup | undefined {
    const row = this.db
      .prepare<[string], { payload: string }>('SELECT payload FROM thread_groups WHERE id = ?')
      .get(id)
    return row ? decode(threadGroupSchema, JSON.parse(row.payload)) : undefined
  }

  private dedupeMembers(members: ThreadGroup['members']): ThreadGroup['members'] {
    const seen = new Set<string>()
    const result: ThreadGroup['members'] = []
    for (const member of members) {
      const key = `${member.runtimeId ?? ''}:${member.taskId}`
      if (seen.has(key)) continue
      seen.add(key)
      result.push(member)
    }
    return result
  }

  create(input: CreateThreadGroup): ThreadGroup {
    const parsed = decode(createThreadGroupSchema, input)
    const now = new Date().toISOString()
    const group = decode(threadGroupSchema, {
      id: randomUUID(),
      name: parsed.name,
      pinned: parsed.pinned ?? false,
      members: this.dedupeMembers(parsed.members),
      createdAt: now,
      updatedAt: now,
    })
    this.db
      .prepare('INSERT INTO thread_groups (id, payload, updated_at) VALUES (?, ?, ?)')
      .run(group.id, JSON.stringify(group), now)
    this.invalidate()
    return group
  }

  update(input: UpdateThreadGroup): ThreadGroup {
    const parsed = decode(updateThreadGroupSchema, input)
    const existing = this.get(parsed.id)
    if (!existing) throw new HttpError(404, 'Thread group not found.')
    const now = new Date().toISOString()
    const updated = decode(threadGroupSchema, {
      ...existing,
      ...(parsed.name !== undefined ? { name: parsed.name } : {}),
      ...(parsed.pinned !== undefined ? { pinned: parsed.pinned } : {}),
      ...(parsed.members !== undefined ? { members: this.dedupeMembers(parsed.members) } : {}),
      updatedAt: now,
    })
    this.db
      .prepare('UPDATE thread_groups SET payload = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(updated), now, updated.id)
    this.invalidate()
    return updated
  }

  remove(id: string): boolean {
    const res = this.db.prepare('DELETE FROM thread_groups WHERE id = ?').run(id)
    if (res.changes > 0) this.invalidate()
    return res.changes > 0
  }

  /** Remove a deleted local thread from all groups cleanly without deleting the group itself. */
  removeTask(taskId: string): void {
    const groups = this.list()
    for (const group of groups) {
      const remaining = group.members.filter((m) => m.runtimeId || m.taskId !== taskId)
      if (remaining.length !== group.members.length) {
        this.update({ id: group.id, members: remaining })
      }
    }
  }
}
