import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  BOT_ROOM_MAX_MEMBERS,
  botRoomDispatchSchema,
  botRoomMessageSchema,
  botRoomSchema,
  decode,
  planBotRoomDispatches,
  type BotRoom,
  type BotRoomDispatch,
  type BotRoomMember,
  type BotRoomMemberAvailability,
  type BotRoomMessage,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

export class BotRoomStore {
  private _revision = 0
  private allCache?: BotRoom[]
  private activeCache?: BotRoom[]

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.allCache = undefined
    this.activeCache = undefined
    this._revision++
  }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS bot_rooms (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS bot_room_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      mutation_id TEXT,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_room_mutation ON bot_room_messages (room_id, mutation_id) WHERE mutation_id IS NOT NULL`,
    )
    db.exec(`CREATE TABLE IF NOT EXISTS bot_room_dispatches (
      dispatch_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  }

  list(includeArchived = false): BotRoom[] {
    if (!this.allCache) {
      const rows = this.db
        .prepare<[], { payload: string }>('SELECT payload FROM bot_rooms ORDER BY updated_at DESC')
        .all()
      this.allCache = rows.map((r) => decode(botRoomSchema, JSON.parse(r.payload)))
      this.activeCache = this.allCache.filter((r) => !r.archivedAt)
    }
    return includeArchived ? this.allCache : (this.activeCache ?? [])
  }

  get(roomId: string): BotRoom | undefined {
    const row = this.db
      .prepare<[string], { payload: string }>('SELECT payload FROM bot_rooms WHERE id = ?')
      .get(roomId)
    return row ? decode(botRoomSchema, JSON.parse(row.payload)) : undefined
  }

  private persistRoom(room: BotRoom): void {
    this.db
      .prepare(
        `INSERT INTO bot_rooms (id, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(room.id, JSON.stringify(room), room.updatedAt)
    this.invalidate()
  }

  create(input: {
    title: string
    owningRuntimeId: string
    members: Omit<BotRoomMember, 'addedAt'>[]
  }): BotRoom {
    if (input.members.length > BOT_ROOM_MAX_MEMBERS) {
      throw new HttpError(400, `A Bot Room supports at most ${BOT_ROOM_MAX_MEMBERS} members.`)
    }
    const now = new Date().toISOString()
    const room = decode(botRoomSchema, {
      id: randomUUID(),
      title: input.title.trim(),
      owningRuntimeId: input.owningRuntimeId,
      members: input.members.map((m) => ({ ...m, addedAt: now })),
      revision: randomUUID(),
      createdAt: now,
      updatedAt: now,
    })
    this.persistRoom(room)
    return room
  }

  updateMembers(
    roomId: string,
    expectedRevision: string | undefined,
    members: Omit<BotRoomMember, 'addedAt'>[],
  ): BotRoom {
    const room = this.get(roomId)
    if (!room) throw new HttpError(404, 'Bot Room not found.')
    if (expectedRevision && expectedRevision !== room.revision) {
      throw new HttpError(409, 'Bot Room changed. Refresh and retry.')
    }
    if (members.length > BOT_ROOM_MAX_MEMBERS) {
      throw new HttpError(400, `A Bot Room supports at most ${BOT_ROOM_MAX_MEMBERS} members.`)
    }
    const now = new Date().toISOString()
    const next = decode(botRoomSchema, {
      ...room,
      members: members.map((m) => ({ ...m, addedAt: now })),
      revision: randomUUID(),
      updatedAt: now,
    })
    this.persistRoom(next)
    return next
  }

  messages(roomId: string): BotRoomMessage[] {
    const rows = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM bot_room_messages WHERE room_id = ? ORDER BY created_at ASC',
      )
      .all(roomId)
    return rows.map((r) => decode(botRoomMessageSchema, JSON.parse(r.payload)))
  }

  dispatches(roomId: string): BotRoomDispatch[] {
    const rows = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM bot_room_dispatches WHERE room_id = ? ORDER BY updated_at DESC',
      )
      .all(roomId)
    return rows.map((r) => decode(botRoomDispatchSchema, JSON.parse(r.payload)))
  }

  /** Commit a durable room post (from Desktop, Web, or Mobile owner client) and plan per-member dispatches. */
  postMessage(input: {
    roomId: string
    isOwnerPost: boolean
    mutationId?: string
    authorLabel: string
    authorRuntimeId?: string
    authorBotId?: string
    text: string
    mentionedBotIds: readonly string[]
    mentionDepth?: number
    memberAvailability: (member: BotRoomMember) => BotRoomMemberAvailability
  }): {
    message: BotRoomMessage
    dispatches: BotRoomDispatch[]
    duplicateMutation: boolean
    depthExceeded: boolean
  } {
    const room = this.get(input.roomId)
    if (!room || room.archivedAt) throw new HttpError(404, 'Bot Room not found.')

    if (input.mutationId) {
      const existingRow = this.db
        .prepare<[string, string], { payload: string }>(
          'SELECT payload FROM bot_room_messages WHERE room_id = ? AND mutation_id = ?',
        )
        .get(input.roomId, input.mutationId)
      if (existingRow) {
        const message = decode(botRoomMessageSchema, JSON.parse(existingRow.payload))
        const existingDispatches = this.dispatches(input.roomId).filter(
          (d) => d.messageId === message.id,
        )
        return {
          message,
          dispatches: existingDispatches,
          duplicateMutation: true,
          depthExceeded: false,
        }
      }
    }

    const depth = input.mentionDepth ?? 0
    const plan = planBotRoomDispatches({
      room,
      isOwnerPost: input.isOwnerPost,
      mutationId: input.mutationId,
      existingMutationIds: new Set(),
      mentionedBotIds: input.mentionedBotIds,
      mentionDepth: depth,
      memberAvailability: input.memberAvailability,
    })
    if (!plan.accepted) {
      throw new HttpError(403, 'Only the owner can post to this Bot Room.')
    }

    const now = new Date().toISOString()
    const message = decode(botRoomMessageSchema, {
      id: randomUUID(),
      roomId: room.id,
      ...(input.mutationId ? { mutationId: input.mutationId } : {}),
      authorKind: input.isOwnerPost ? 'owner' : 'bot',
      ...(input.authorRuntimeId ? { authorRuntimeId: input.authorRuntimeId } : {}),
      ...(input.authorBotId ? { authorBotId: input.authorBotId } : {}),
      authorLabel: input.authorLabel,
      text: input.text,
      mentionDepth: depth,
      createdAt: now,
    })

    this.db
      .prepare(
        `INSERT INTO bot_room_messages (id, room_id, mutation_id, payload, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(message.id, room.id, message.mutationId ?? null, JSON.stringify(message), now)

    const dispatches: BotRoomDispatch[] = []
    for (const d of plan.dispatches) {
      const record = decode(botRoomDispatchSchema, {
        dispatchId: `${message.id}:${d.member.runtimeId}:${d.member.botId}`,
        messageId: message.id,
        memberRuntimeId: d.member.runtimeId,
        memberBotId: d.member.botId,
        status: d.status,
        ...(d.error ? { error: d.error } : {}),
        updatedAt: now,
      })
      this.db
        .prepare(
          `INSERT INTO bot_room_dispatches (dispatch_id, room_id, message_id, payload, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(record.dispatchId, room.id, message.id, JSON.stringify(record), now)
      dispatches.push(record)
    }

    this.persistRoom({ ...room, updatedAt: now })
    return { message, dispatches, duplicateMutation: false, depthExceeded: plan.depthExceeded }
  }

  updateDispatchStatus(
    roomId: string,
    dispatchId: string,
    status: BotRoomDispatch['status'],
    error?: string,
  ): BotRoomDispatch {
    const row = this.db
      .prepare<[string, string], { payload: string }>(
        'SELECT payload FROM bot_room_dispatches WHERE room_id = ? AND dispatch_id = ?',
      )
      .get(roomId, dispatchId)
    if (!row) throw new HttpError(404, 'Room dispatch not found.')
    const current = decode(botRoomDispatchSchema, JSON.parse(row.payload))
    const now = new Date().toISOString()
    const next: BotRoomDispatch = {
      ...current,
      status,
      ...(error ? { error } : {}),
      updatedAt: now,
    }
    this.db
      .prepare(
        'UPDATE bot_room_dispatches SET payload = ?, updated_at = ? WHERE room_id = ? AND dispatch_id = ?',
      )
      .run(JSON.stringify(next), now, roomId, dispatchId)
    return next
  }

  archive(roomId: string, archived: boolean): BotRoom {
    const room = this.get(roomId)
    if (!room) throw new HttpError(404, 'Bot Room not found.')
    const now = new Date().toISOString()
    const next: BotRoom = {
      ...room,
      revision: randomUUID(),
      updatedAt: now,
      ...(archived ? { archivedAt: now } : {}),
    }
    if (!archived) delete next.archivedAt
    this.persistRoom(next)
    return next
  }
}
