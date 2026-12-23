import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  decode,
  MDX_SIGNAL_MAX_ACTIONS,
  MDX_SIGNAL_MAX_BYTES,
  MDX_SIGNAL_MAX_EVENTS_PER_TASK,
  MDX_SIGNAL_MAX_PER_TASK,
  mdxSignalBindingSchema,
  mdxSignalEntrySchema,
  mdxSignalEventSchema,
  mdxSignalKeySchema,
  parseMdxUiBlock,
  resolveMdxSignalPointer,
  type MdxSignalActionHandler,
  type MdxSignalBinding,
  type MdxSignalEntry,
  type MdxSignalEvent,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export interface SetMdxSignalInput {
  taskId: string
  key: string
  value?: unknown
  mdx?: string
  actions?: Record<string, MdxSignalActionHandler>
  expectedRevision?: number
  source?: string
}

export interface PatchMdxSignalInput {
  taskId: string
  key: string
  patch: Record<string, unknown>
  mdx?: string
  actions?: Record<string, MdxSignalActionHandler>
  expectedRevision?: number
  source?: string
}

export interface BindMdxSignalSubscriptionInput {
  taskId: string
  subscriptionId: string
  signalKey: string
  pointer?: string
  mdxPointer?: string
  merge?: boolean
}

/**
 * SQLite-backed store for thread-scoped live MDX signals, MCP event auto-bindings,
 * and UI-to-MCP signal event queues.
 */
export class MdxSignalStore {
  private _revision = 0
  private cache?: MdxSignalEntry[]
  private readonly listAllStmt: Database.Statement<[], { payload: string }>
  private readonly listTaskStmt: Database.Statement<[string], { payload: string }>
  private readonly getStmt: Database.Statement<[string, string], { payload: string }>
  private readonly countTaskStmt: Database.Statement<[string], { count: number }>
  private readonly upsertStmt: Database.Statement<[string, string, number, string, string]>
  private readonly deleteStmt: Database.Statement<[string, string]>
  private readonly upsertBindingStmt: Database.Statement<
    [string, string, string, string | null, string | null, number]
  >
  private readonly deleteBindingStmt: Database.Statement<[string, string, string]>
  private readonly deleteBindingsBySubStmt: Database.Statement<[string, string]>
  private readonly listBindingsBySubStmt: Database.Statement<
    [string, string],
    {
      task_id: string
      subscription_id: string
      signal_key: string
      pointer: string | null
      mdx_pointer: string | null
      merge: number
    }
  >
  private readonly listBindingsByTaskStmt: Database.Statement<
    [string],
    {
      task_id: string
      subscription_id: string
      signal_key: string
      pointer: string | null
      mdx_pointer: string | null
      merge: number
    }
  >
  private readonly insertEventStmt: Database.Statement<
    [string, string, string, string, string | null, string]
  >
  private readonly readEventsStmt: Database.Statement<
    [string, number],
    {
      seq: number
      id: string
      task_id: string
      signal_key: string
      event: string
      payload: string | null
      created_at: string
    }
  >
  private readonly readKeyEventsStmt: Database.Statement<
    [string, string, number],
    {
      seq: number
      id: string
      task_id: string
      signal_key: string
      event: string
      payload: string | null
      created_at: string
    }
  >
  private readonly trimEventsStmt: Database.Statement<[string, string, number]>

  constructor(
    private readonly db: Database.Database,
    private readonly onChange?: () => void,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS mdx_signals (
      task_id TEXT NOT NULL,
      key TEXT NOT NULL,
      revision INTEGER NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (task_id, key)
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS mdx_signal_bindings (
      task_id TEXT NOT NULL,
      subscription_id TEXT NOT NULL,
      signal_key TEXT NOT NULL,
      pointer TEXT,
      mdx_pointer TEXT,
      merge INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (task_id, subscription_id, signal_key)
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS mdx_signal_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      signal_key TEXT NOT NULL,
      event TEXT NOT NULL,
      payload TEXT,
      created_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS mdx_signal_events_task_seq ON mdx_signal_events (task_id, seq)`,
    )

    this.listAllStmt = db.prepare('SELECT payload FROM mdx_signals ORDER BY updated_at DESC')
    this.listTaskStmt = db.prepare(
      'SELECT payload FROM mdx_signals WHERE task_id = ? ORDER BY updated_at DESC',
    )
    this.getStmt = db.prepare('SELECT payload FROM mdx_signals WHERE task_id = ? AND key = ?')
    this.countTaskStmt = db.prepare('SELECT COUNT(*) AS count FROM mdx_signals WHERE task_id = ?')
    this.upsertStmt = db.prepare(
      `INSERT INTO mdx_signals (task_id, key, revision, payload, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(task_id, key) DO UPDATE SET
         revision = excluded.revision,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
    )
    this.deleteStmt = db.prepare('DELETE FROM mdx_signals WHERE task_id = ? AND key = ?')
    this.upsertBindingStmt = db.prepare(
      `INSERT INTO mdx_signal_bindings (task_id, subscription_id, signal_key, pointer, mdx_pointer, merge)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(task_id, subscription_id, signal_key) DO UPDATE SET
         pointer = excluded.pointer,
         mdx_pointer = excluded.mdx_pointer,
         merge = excluded.merge`,
    )
    this.deleteBindingStmt = db.prepare(
      'DELETE FROM mdx_signal_bindings WHERE task_id = ? AND subscription_id = ? AND signal_key = ?',
    )
    this.deleteBindingsBySubStmt = db.prepare(
      'DELETE FROM mdx_signal_bindings WHERE task_id = ? AND subscription_id = ?',
    )
    this.listBindingsBySubStmt = db.prepare(
      'SELECT task_id, subscription_id, signal_key, pointer, mdx_pointer, merge FROM mdx_signal_bindings WHERE task_id = ? AND subscription_id = ?',
    )
    this.listBindingsByTaskStmt = db.prepare(
      'SELECT task_id, subscription_id, signal_key, pointer, mdx_pointer, merge FROM mdx_signal_bindings WHERE task_id = ?',
    )
    this.insertEventStmt = db.prepare(
      'INSERT INTO mdx_signal_events (id, task_id, signal_key, event, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    this.readEventsStmt = db.prepare(
      'SELECT seq, id, task_id, signal_key, event, payload, created_at FROM mdx_signal_events WHERE task_id = ? AND seq > ? ORDER BY seq ASC LIMIT 64',
    )
    this.readKeyEventsStmt = db.prepare(
      'SELECT seq, id, task_id, signal_key, event, payload, created_at FROM mdx_signal_events WHERE task_id = ? AND signal_key = ? AND seq > ? ORDER BY seq ASC LIMIT 64',
    )
    this.trimEventsStmt = db.prepare(
      `DELETE FROM mdx_signal_events
       WHERE task_id = ?
         AND seq NOT IN (
           SELECT seq FROM mdx_signal_events WHERE task_id = ? ORDER BY seq DESC LIMIT ?
         )`,
    )
  }

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.cache = undefined
    this._revision++
    this.onChange?.()
  }

  private validateEntryFields(
    key: string,
    mdx: string | undefined,
    actions: Record<string, MdxSignalActionHandler> | undefined,
  ): void {
    decode(mdxSignalKeySchema, key)
    if (mdx !== undefined && mdx.trim().length > 0) {
      if (Buffer.byteLength(mdx) > MDX_SIGNAL_MAX_BYTES) {
        throw new HttpError(413, 'MDX signal markup exceeds 64 KB.')
      }
      const parsed = parseMdxUiBlock(mdx)
      if (!parsed || parsed.nodes.length === 0) {
        throw new HttpError(
          400,
          'MDX signal markup must be valid declarative Dovo MDX UI without JS or unknown tags.',
        )
      }
    }
    if (actions && Object.keys(actions).length > MDX_SIGNAL_MAX_ACTIONS) {
      throw new HttpError(400, `A signal may define at most ${MDX_SIGNAL_MAX_ACTIONS} actions.`)
    }
  }

  listAll(): MdxSignalEntry[] {
    if (!this.cache) {
      this.cache = this.listAllStmt
        .all()
        .map((row) => decode(mdxSignalEntrySchema, JSON.parse(row.payload)))
    }
    return this.cache
  }

  list(taskId: string): MdxSignalEntry[] {
    return this.listTaskStmt
      .all(taskId)
      .map((row) => decode(mdxSignalEntrySchema, JSON.parse(row.payload)))
  }

  get(taskId: string, key: string): MdxSignalEntry | undefined {
    const row = this.getStmt.get(taskId, key)
    return row ? decode(mdxSignalEntrySchema, JSON.parse(row.payload)) : undefined
  }

  set(input: SetMdxSignalInput): MdxSignalEntry {
    this.validateEntryFields(input.key, input.mdx, input.actions)
    const existing = this.get(input.taskId, input.key)
    if (
      input.expectedRevision !== undefined &&
      (existing?.revision ?? 0) !== input.expectedRevision
    ) {
      throw new HttpError(
        409,
        `Signal "${input.key}" is at revision ${existing?.revision ?? 0}, expected ${input.expectedRevision}.`,
      )
    }
    if (!existing) {
      const count = this.countTaskStmt.get(input.taskId)?.count ?? 0
      if (count >= MDX_SIGNAL_MAX_PER_TASK) {
        throw new HttpError(
          429,
          `This thread already has ${MDX_SIGNAL_MAX_PER_TASK} live MDX signals.`,
        )
      }
    }
    const now = new Date().toISOString()
    const nextRevision = (existing?.revision ?? 0) + 1
    const entry = decode(mdxSignalEntrySchema, {
      taskId: input.taskId,
      key: input.key,
      revision: nextRevision,
      ...(input.value !== undefined ? { value: input.value } : {}),
      ...(input.mdx !== undefined && input.mdx.trim().length > 0 ? { mdx: input.mdx } : {}),
      ...(input.actions !== undefined
        ? { actions: input.actions }
        : existing?.actions
          ? { actions: existing.actions }
          : {}),
      ...(input.source ? { source: input.source } : {}),
      updatedAt: now,
    })
    const serialized = JSON.stringify(entry)
    if (Buffer.byteLength(serialized) > MDX_SIGNAL_MAX_BYTES) {
      throw new HttpError(413, 'Serialized MDX signal exceeds 64 KB.')
    }
    this.upsertStmt.run(entry.taskId, entry.key, entry.revision, serialized, now)
    this.invalidate()
    return entry
  }

  patch(input: PatchMdxSignalInput): MdxSignalEntry {
    const existing = this.get(input.taskId, input.key)
    const base = isPlainObject(existing?.value) ? existing.value : {}
    const mergedValue = { ...base, ...input.patch }
    return this.set({
      taskId: input.taskId,
      key: input.key,
      value: mergedValue,
      mdx: input.mdx !== undefined ? input.mdx : existing?.mdx,
      actions: input.actions !== undefined ? input.actions : existing?.actions,
      expectedRevision: input.expectedRevision,
      source: input.source ?? existing?.source,
    })
  }

  remove(taskId: string, key: string): boolean {
    const res = this.deleteStmt.run(taskId, key)
    if (res.changes > 0) this.invalidate()
    return res.changes > 0
  }

  bindSubscription(input: BindMdxSignalSubscriptionInput): MdxSignalBinding {
    const parsed = decode(mdxSignalBindingSchema, {
      taskId: input.taskId,
      subscriptionId: input.subscriptionId,
      signalKey: input.signalKey,
      ...(input.pointer ? { pointer: input.pointer } : {}),
      ...(input.mdxPointer ? { mdxPointer: input.mdxPointer } : {}),
      ...(input.merge !== undefined ? { merge: input.merge } : {}),
    })
    this.upsertBindingStmt.run(
      parsed.taskId,
      parsed.subscriptionId,
      parsed.signalKey,
      parsed.pointer ?? null,
      parsed.mdxPointer ?? null,
      parsed.merge ? 1 : 0,
    )
    return parsed
  }

  unbindSubscription(taskId: string, subscriptionId: string, signalKey?: string): number {
    if (signalKey) {
      return this.deleteBindingStmt.run(taskId, subscriptionId, signalKey).changes
    }
    return this.deleteBindingsBySubStmt.run(taskId, subscriptionId).changes
  }

  listBindings(taskId: string): MdxSignalBinding[] {
    return this.listBindingsByTaskStmt.all(taskId).map((row) =>
      decode(mdxSignalBindingSchema, {
        taskId: row.task_id,
        subscriptionId: row.subscription_id,
        signalKey: row.signal_key,
        ...(row.pointer ? { pointer: row.pointer } : {}),
        ...(row.mdx_pointer ? { mdxPointer: row.mdx_pointer } : {}),
        ...(row.merge ? { merge: true } : {}),
      }),
    )
  }

  /**
   * Projects incoming MCP event occurrences onto any signal bindings for `(taskId, subscriptionId)`.
   * Invalid payloads or MDX strings are skipped safely without crashing the event stream.
   */
  applyMcpEvents(
    taskId: string,
    subscriptionId: string,
    events: readonly { eventId: string; data: unknown }[],
  ): MdxSignalEntry[] {
    if (events.length === 0) return []
    const rows = this.listBindingsBySubStmt.all(taskId, subscriptionId)
    if (rows.length === 0) return []
    const updated: MdxSignalEntry[] = []
    for (const row of rows) {
      for (const occurrence of events) {
        const nextValue = row.pointer
          ? resolveMdxSignalPointer(occurrence.data, row.pointer)
          : occurrence.data
        const rawMdx = row.mdx_pointer
          ? resolveMdxSignalPointer(occurrence.data, row.mdx_pointer)
          : undefined
        const nextMdx = typeof rawMdx === 'string' && rawMdx.trim().length > 0 ? rawMdx : undefined
        if (row.pointer && nextValue === undefined && nextMdx === undefined) continue
        try {
          if (row.merge && isPlainObject(nextValue)) {
            updated.push(
              this.patch({
                taskId,
                key: row.signal_key,
                patch: nextValue,
                ...(nextMdx !== undefined ? { mdx: nextMdx } : {}),
                source: `mcp-event:${subscriptionId.slice(0, 12)}`,
              }),
            )
          } else {
            const existing = this.get(taskId, row.signal_key)
            updated.push(
              this.set({
                taskId,
                key: row.signal_key,
                value: nextValue === undefined && row.pointer ? existing?.value : nextValue,
                mdx: nextMdx !== undefined ? nextMdx : existing?.mdx,
                source: `mcp-event:${subscriptionId.slice(0, 12)}`,
              }),
            )
          }
        } catch {
          // Ignore malformed event payloads so one bad event never breaks the MCP stream.
        }
      }
    }
    return updated
  }

  recordEvent(taskId: string, key: string, event: string, payload?: unknown): MdxSignalEvent {
    const id = randomUUID()
    const now = new Date().toISOString()
    const serializedPayload = payload !== undefined ? JSON.stringify(payload) : null
    if (serializedPayload && Buffer.byteLength(serializedPayload) > MDX_SIGNAL_MAX_BYTES) {
      throw new HttpError(413, 'Signal event payload exceeds 64 KB.')
    }
    const info = this.insertEventStmt.run(id, taskId, key, event, serializedPayload, now)
    this.trimEventsStmt.run(taskId, taskId, MDX_SIGNAL_MAX_EVENTS_PER_TASK)
    return decode(mdxSignalEventSchema, {
      seq: Number(info.lastInsertRowid),
      id,
      taskId,
      key,
      event,
      ...(payload !== undefined ? { payload } : {}),
      createdAt: now,
    })
  }

  readEvents(taskId: string, options?: { key?: string; afterSeq?: number }): MdxSignalEvent[] {
    const afterSeq = options?.afterSeq ?? 0
    const rows = options?.key
      ? this.readKeyEventsStmt.all(taskId, options.key, afterSeq)
      : this.readEventsStmt.all(taskId, afterSeq)
    return rows.map((row) =>
      decode(mdxSignalEventSchema, {
        seq: row.seq,
        id: row.id,
        taskId: row.task_id,
        key: row.signal_key,
        event: row.event,
        ...(row.payload !== null ? { payload: JSON.parse(row.payload) } : {}),
        createdAt: row.created_at,
      }),
    )
  }

  reconcile(liveTaskIds: ReadonlySet<string>, options?: { notify?: boolean }): void {
    const taskRows = this.db
      .prepare(
        'SELECT DISTINCT task_id FROM mdx_signals UNION SELECT DISTINCT task_id FROM mdx_signal_bindings UNION SELECT DISTINCT task_id FROM mdx_signal_events',
      )
      .all() as Array<{ task_id: string }>
    let changed = false
    for (const { task_id } of taskRows) {
      if (liveTaskIds.has(task_id)) continue
      const r1 = this.db.prepare('DELETE FROM mdx_signals WHERE task_id = ?').run(task_id).changes
      this.db.prepare('DELETE FROM mdx_signal_bindings WHERE task_id = ?').run(task_id)
      this.db.prepare('DELETE FROM mdx_signal_events WHERE task_id = ?').run(task_id)
      if (r1 > 0) changed = true
    }
    if (changed && options?.notify !== false) this.invalidate()
  }
}
