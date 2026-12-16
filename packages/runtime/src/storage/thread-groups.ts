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
  private byIdCache?: Map<string, ThreadGroup>
  private readonly listStmt: Database.Statement<[], { payload: string }>
  private readonly getStmt: Database.Statement<[string], { payload: string }>
  private readonly insertStmt: Database.Statement<[string, string, string]>
  private readonly updateStmt: Database.Statement<[string, string, string]>
  private readonly deleteStmt: Database.Statement<[string]>

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.cache = undefined
    this.byIdCache = undefined
    this._revision++
  }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS thread_groups (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    this.listStmt = db.prepare('SELECT payload FROM thread_groups ORDER BY updated_at DESC')
    this.getStmt = db.prepare('SELECT payload FROM thread_groups WHERE id = ?')
    this.insertStmt = db.prepare(
      'INSERT INTO thread_groups (id, payload, updated_at) VALUES (?, ?, ?)',
    )
    this.updateStmt = db.prepare(
      'UPDATE thread_groups SET payload = ?, updated_at = ? WHERE id = ?',
    )
    this.deleteStmt = db.prepare('DELETE FROM thread_groups WHERE id = ?')
  }

  list(): ThreadGroup[] {
    if (!this.cache) {
      const rows = this.listStmt.all()
      this.cache = rows
        .map((row) => decode(threadGroupSchema, JSON.parse(row.payload)))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))
      const byId = new Map<string, ThreadGroup>()
      for (const group of this.cache) byId.set(group.id, group)
      this.byIdCache = byId
    }
    return this.cache
  }

  get(id: string): ThreadGroup | undefined {
    if (this.byIdCache) return this.byIdCache.get(id)
    const row = this.getStmt.get(id)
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
      ...(parsed.icon ? { icon: parsed.icon } : {}),
      ...(parsed.color ? { color: parsed.color } : {}),
      ...(parsed.tint !== undefined ? { tint: parsed.tint } : {}),
      members: this.dedupeMembers(parsed.members),
      createdAt: now,
      updatedAt: now,
    })
    this.insertStmt.run(group.id, JSON.stringify(group), now)
    this.invalidate()
    return group
  }

  update(input: UpdateThreadGroup): ThreadGroup {
    const parsed = decode(updateThreadGroupSchema, input)
    const existing = this.get(parsed.id)
    if (!existing) throw new HttpError(404, 'Thread group not found.')
    const now = new Date().toISOString()
    const { icon: existingIcon, color: existingColor, ...restExisting } = existing
    const nextIcon =
      parsed.icon === undefined ? existingIcon : parsed.icon === null ? undefined : parsed.icon
    const nextColor =
      parsed.color === undefined ? existingColor : parsed.color === null ? undefined : parsed.color
    const updated = decode(threadGroupSchema, {
      ...restExisting,
      ...(parsed.name !== undefined ? { name: parsed.name } : {}),
      ...(parsed.pinned !== undefined ? { pinned: parsed.pinned } : {}),
      ...(nextIcon ? { icon: nextIcon } : {}),
      ...(nextColor ? { color: nextColor } : {}),
      ...(parsed.tint !== undefined ? { tint: parsed.tint } : {}),
      ...(parsed.members !== undefined ? { members: this.dedupeMembers(parsed.members) } : {}),
      updatedAt: now,
    })
    this.updateStmt.run(JSON.stringify(updated), now, updated.id)
    this.invalidate()
    return updated
  }

  remove(id: string): boolean {
    const res = this.deleteStmt.run(id)
    if (res.changes > 0) this.invalidate()
    return res.changes > 0
  }

  /** Remove a deleted local thread from all groups cleanly without deleting the group itself. */
  removeTask(taskId: string): void {
    const groups = this.list()
    const updates: ThreadGroup[] = []
    const now = new Date().toISOString()
    for (const group of groups) {
      const remaining = group.members.filter((m) => m.runtimeId || m.taskId !== taskId)
      if (remaining.length !== group.members.length) {
        updates.push({ ...group, members: remaining, updatedAt: now })
      }
    }
    if (updates.length === 0) return
    this.db.transaction(() => {
      for (const updated of updates) {
        this.updateStmt.run(JSON.stringify(updated), now, updated.id)
      }
    })()
    this.invalidate()
  }
}
