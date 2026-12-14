import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  applyBotItemAutoWait,
  applyBotItemReassign,
  applyBotItemUpdate,
  botItemEventSchema,
  botItemSchema,
  decode,
  type BotItem,
  type BotItemAssignee,
  type BotItemEvent,
  type BotItemLink,
  type BotItemNeedsYou,
  type BotItemPatch,
  type BotItemStatus,
  type BotItemWaitState,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

const MAX_EVENTS_PER_ITEM = 100

export class BotItemStore {
  private _revision = 0
  private allCache?: BotItem[]
  private byIdCache?: Map<string, BotItem>
  private readonly maxNumberStmt: Database.Statement<[], { maxNum: number | null }>
  private readonly upsertStmt: Database.Statement
  private readonly insertEventStmt: Database.Statement
  private readonly pruneEventsStmt: Database.Statement
  private readonly listAllStmt: Database.Statement<[], { payload: string }>
  private readonly getByIdStmt: Database.Statement<[string], { payload: string }>
  private readonly getByNumberStmt: Database.Statement<[number], { payload: string }>
  private readonly getByNumberAndBotStmt: Database.Statement<[number, string], { payload: string }>
  private readonly eventsStmt: Database.Statement<[string, number], { payload: string }>
  private readonly deleteEventsByBotStmt: Database.Statement<[string]>
  private readonly deleteItemsByBotStmt: Database.Statement<[string]>

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.allCache = undefined
    this.byIdCache = undefined
    this._revision++
  }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS bot_items (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      bot_id TEXT NOT NULL,
      status TEXT NOT NULL,
      revision TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_items_bot_status ON bot_items (bot_id, status, updated_at DESC)`,
    )
    db.exec(`CREATE TABLE IF NOT EXISTS bot_item_events (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_item_events_item ON bot_item_events (item_id, created_at DESC)`,
    )
    this.maxNumberStmt = db.prepare<[], { maxNum: number | null }>(
      'SELECT MAX(number) AS maxNum FROM bot_items',
    )
    this.upsertStmt = db.prepare(
      `INSERT INTO bot_items (id, number, bot_id, status, revision, payload, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         bot_id = excluded.bot_id,
         status = excluded.status,
         revision = excluded.revision,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
    )
    this.insertEventStmt = db.prepare(
      `INSERT INTO bot_item_events (id, item_id, payload, created_at) VALUES (?, ?, ?, ?)`,
    )
    this.pruneEventsStmt = db.prepare(
      `DELETE FROM bot_item_events
       WHERE item_id = ? AND id NOT IN (
         SELECT id FROM bot_item_events WHERE item_id = ? ORDER BY created_at DESC LIMIT ?
       )`,
    )
    this.listAllStmt = db.prepare<[], { payload: string }>(
      'SELECT payload FROM bot_items ORDER BY updated_at DESC, number DESC',
    )
    this.getByIdStmt = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM bot_items WHERE id = ?',
    )
    this.getByNumberStmt = db.prepare<[number], { payload: string }>(
      'SELECT payload FROM bot_items WHERE number = ?',
    )
    this.getByNumberAndBotStmt = db.prepare<[number, string], { payload: string }>(
      'SELECT payload FROM bot_items WHERE number = ? AND bot_id = ?',
    )
    this.eventsStmt = db.prepare<[string, number], { payload: string }>(
      'SELECT payload FROM bot_item_events WHERE item_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    this.deleteEventsByBotStmt = db.prepare<[string]>(
      'DELETE FROM bot_item_events WHERE item_id IN (SELECT id FROM bot_items WHERE bot_id = ?)',
    )
    this.deleteItemsByBotStmt = db.prepare<[string]>('DELETE FROM bot_items WHERE bot_id = ?')
  }

  private nextNumber(): number {
    const row = this.maxNumberStmt.get()
    return (row?.maxNum ?? 0) + 1
  }

  private parseRow(row: { payload: string } | undefined): BotItem | undefined {
    if (!row) return undefined
    return decode(botItemSchema, JSON.parse(row.payload))
  }

  private persistRow(item: BotItem): void {
    this.upsertStmt.run(
      item.id,
      item.number,
      item.botId,
      item.status,
      item.revision,
      JSON.stringify(item),
      item.updatedAt,
    )
  }

  private recordEvent(
    itemId: string,
    actorKind: BotItemEvent['actorKind'],
    actorId: string,
    eventType: BotItemEvent['eventType'],
    summary: string,
    createdAt: string,
  ): void {
    const event: BotItemEvent = {
      id: randomUUID(),
      itemId,
      actorKind,
      actorId,
      eventType,
      summary: summary.slice(0, 1000),
      createdAt,
    }
    this.insertEventStmt.run(event.id, itemId, JSON.stringify(event), createdAt)
    // Enforce bounded event retention per item.
    this.pruneEventsStmt.run(itemId, itemId, MAX_EVENTS_PER_ITEM)
  }

  private persistWithEvent(
    item: BotItem,
    actorKind: BotItemEvent['actorKind'],
    actorId: string,
    eventType: BotItemEvent['eventType'],
    summary: string,
    createdAt: string,
  ): void {
    this.db.transaction(() => {
      this.persistRow(item)
      this.recordEvent(item.id, actorKind, actorId, eventType, summary, createdAt)
    })()
    this.invalidate()
  }

  list(botId?: string): BotItem[] {
    if (!this.allCache) {
      const rows = this.listAllStmt.all()
      const items = rows.map((row) => decode(botItemSchema, JSON.parse(row.payload)))
      this.allCache = items
      this.byIdCache = new Map(items.map((item) => [item.id, item]))
    }
    return botId ? this.allCache.filter((item) => item.botId === botId) : this.allCache
  }

  get(id: string): BotItem | undefined {
    if (this.byIdCache) return this.byIdCache.get(id)
    return this.parseRow(this.getByIdStmt.get(id))
  }

  getByNumber(number: number, botId?: string): BotItem | undefined {
    const row = botId
      ? this.getByNumberAndBotStmt.get(number, botId)
      : this.getByNumberStmt.get(number)
    return this.parseRow(row)
  }

  events(itemId: string): BotItemEvent[] {
    const rows = this.eventsStmt.all(itemId, MAX_EVENTS_PER_ITEM)
    return rows.map((row) => decode(botItemEventSchema, JSON.parse(row.payload)))
  }

  create(
    input: {
      botId: string
      title: string
      description?: string
      doneMeans?: string
      status?: BotItemStatus
      waitState?: BotItemWaitState
      needsYou?: BotItemNeedsYou
      links?: BotItemLink[]
    },
    actor: { kind: BotItemEvent['actorKind']; id: string },
  ): BotItem {
    const now = new Date().toISOString()
    const status = input.status ?? 'planned'
    const item = decode(botItemSchema, {
      id: randomUUID(),
      number: this.nextNumber(),
      botId: input.botId,
      title: input.title.trim(),
      description: input.description ?? '',
      doneMeans: input.doneMeans ?? '',
      status,
      ...(status === 'waiting' && input.waitState ? { waitState: input.waitState } : {}),
      ...(status === 'needs-you' && input.needsYou ? { needsYou: input.needsYou } : {}),
      links: input.links ?? [],
      assignee: { kind: 'bot', botId: input.botId },
      revision: randomUUID(),
      createdAt: now,
      updatedAt: now,
      ...(status === 'done' || status === 'canceled' ? { closedAt: now } : {}),
    })
    this.persistWithEvent(
      item,
      actor.kind,
      actor.id,
      'created',
      `Created #${item.number} ${item.title}`,
      now,
    )
    return item
  }

  update(
    id: string,
    expectedRevision: string | undefined,
    patch: BotItemPatch,
    actor: { kind: BotItemEvent['actorKind']; id: string },
    summary?: string,
  ): BotItem {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Bot item not found.', { mutationRejected: true })
    const now = new Date().toISOString()
    const result = applyBotItemUpdate(current, expectedRevision, patch, randomUUID(), now)
    if (!result.ok) {
      throw new HttpError(409, 'This Bot item changed since you loaded it. Refresh and retry.', {
        mutationRejected: true,
      })
    }
    const eventType =
      (current.status === 'done' || current.status === 'canceled') &&
      result.item.status !== 'done' &&
      result.item.status !== 'canceled'
        ? 'reopened'
        : 'updated'
    this.persistWithEvent(
      result.item,
      actor.kind,
      actor.id,
      eventType,
      summary ?? `Updated status to ${result.item.status}`,
      now,
    )
    return result.item
  }

  resolve(
    id: string,
    expectedRevision: string | undefined,
    input: {
      selectedValues?: readonly string[]
      comment?: string
      nextStatus?: 'in-progress' | 'done' | 'canceled'
    },
    actorId: string,
  ): { item: BotItem; resolutionSummary: string } {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Bot item not found.', { mutationRejected: true })
    const now = new Date().toISOString()
    const nextStatus = input.nextStatus ?? 'in-progress'
    const parts: string[] = []
    if (input.selectedValues?.length) parts.push(`Selected: ${input.selectedValues.join(', ')}`)
    if (input.comment?.trim()) parts.push(input.comment.trim())
    const resolutionSummary = parts.join(' — ') || `Resolved and moved to ${nextStatus}`
    const result = applyBotItemUpdate(
      current,
      expectedRevision,
      { status: nextStatus, needsYou: null, waitState: null },
      randomUUID(),
      now,
    )
    if (!result.ok) {
      throw new HttpError(409, 'This Bot item changed since you loaded it. Refresh and retry.', {
        mutationRejected: true,
      })
    }
    this.persistWithEvent(result.item, 'owner', actorId, 'resolved', resolutionSummary, now)
    return { item: result.item, resolutionSummary }
  }

  reassign(
    id: string,
    expectedRevision: string | undefined,
    assignee: BotItemAssignee,
    actorId: string,
    note?: string,
  ): { item: BotItem; emitHandoffWakeup: boolean; previousBotId: string } {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Bot item not found.', { mutationRejected: true })
    const now = new Date().toISOString()
    const result = applyBotItemReassign(current, assignee, expectedRevision, randomUUID(), now)
    if (!result.ok) {
      if (result.reason === 'terminal-status') {
        throw new HttpError(400, 'Reopen a closed Bot item before reassigning it.', {
          mutationRejected: true,
        })
      }
      throw new HttpError(409, 'This Bot item changed since you loaded it. Refresh and retry.', {
        mutationRejected: true,
      })
    }
    const targetLabel = assignee.kind === 'owner' ? 'you' : `Bot ${assignee.botId}`
    this.persistWithEvent(
      result.item,
      'owner',
      actorId,
      'reassigned',
      `Reassigned #${current.number} to ${targetLabel}${note?.trim() ? `: ${note.trim()}` : ''}`,
      now,
    )
    return {
      item: result.item,
      emitHandoffWakeup: result.emitHandoffWakeup,
      previousBotId: current.botId,
    }
  }

  reconcileAutoWait(
    id: string,
    allLinkedWorkersWaiting: boolean,
    waitState: Omit<BotItemWaitState, 'autoManaged'> | undefined,
  ): { item: BotItem; transition: 'none' | 'auto-wait' | 'auto-resume' } | undefined {
    const current = this.get(id)
    if (!current) return undefined
    const now = new Date().toISOString()
    const out = applyBotItemAutoWait(current, allLinkedWorkersWaiting, waitState, randomUUID(), now)
    if (out.transition !== 'none') {
      this.persistWithEvent(
        out.item,
        'runtime',
        'auto-wait',
        out.transition,
        out.transition === 'auto-wait'
          ? `Waiting automatically: ${out.item.waitState?.label ?? 'worker paused'}`
          : 'Linked worker resumed; item back in progress',
        now,
      )
    }
    return out
  }

  deleteByBot(botId: string): void {
    this.db.transaction(() => {
      this.deleteEventsByBotStmt.run(botId)
      this.deleteItemsByBotStmt.run(botId)
    })()
    this.invalidate()
  }
}
