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
  private byIdCache?: Map<string, BotRoom>
  private readonly listAllStmt: Database.Statement<[], { payload: string }>
  private readonly getByIdStmt: Database.Statement<[string], { payload: string }>
  private readonly upsertRoomStmt: Database.Statement
  private readonly listMessagesStmt: Database.Statement<[string], { payload: string }>
  private readonly listDispatchesStmt: Database.Statement<[string], { payload: string }>
  private readonly dispatchesByMessageStmt: Database.Statement<
    [string, string],
    { payload: string }
  >
  private readonly messageByMutationStmt: Database.Statement<[string, string], { payload: string }>
  private readonly insertMessageStmt: Database.Statement
  private readonly insertDispatchStmt: Database.Statement
  private readonly getDispatchStmt: Database.Statement<[string, string], { payload: string }>
  private readonly updateDispatchStmt: Database.Statement

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.allCache = undefined
    this.activeCache = undefined
    this.byIdCache = undefined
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
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_room_messages_room_created ON bot_room_messages (room_id, created_at ASC)`,
    )
    db.exec(`CREATE TABLE IF NOT EXISTS bot_room_dispatches (
      dispatch_id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_room_dispatches_room_updated ON bot_room_dispatches (room_id, updated_at DESC)`,
    )
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_room_dispatches_room_message ON bot_room_dispatches (room_id, message_id)`,
    )
    this.listAllStmt = db.prepare<[], { payload: string }>(
      'SELECT payload FROM bot_rooms ORDER BY updated_at DESC',
    )
    this.getByIdStmt = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM bot_rooms WHERE id = ?',
    )
    this.upsertRoomStmt = db.prepare(
      `INSERT INTO bot_rooms (id, payload, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    )
    this.listMessagesStmt = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM bot_room_messages WHERE room_id = ? ORDER BY created_at ASC',
    )
    this.listDispatchesStmt = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM bot_room_dispatches WHERE room_id = ? ORDER BY updated_at DESC',
    )
    this.dispatchesByMessageStmt = db.prepare<[string, string], { payload: string }>(
      'SELECT payload FROM bot_room_dispatches WHERE room_id = ? AND message_id = ? ORDER BY updated_at DESC',
    )
    this.messageByMutationStmt = db.prepare<[string, string], { payload: string }>(
      'SELECT payload FROM bot_room_messages WHERE room_id = ? AND mutation_id = ?',
    )
    this.insertMessageStmt = db.prepare(
      `INSERT INTO bot_room_messages (id, room_id, mutation_id, payload, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    this.insertDispatchStmt = db.prepare(
      `INSERT INTO bot_room_dispatches (dispatch_id, room_id, message_id, payload, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    this.getDispatchStmt = db.prepare<[string, string], { payload: string }>(
      'SELECT payload FROM bot_room_dispatches WHERE room_id = ? AND dispatch_id = ?',
    )
    this.updateDispatchStmt = db.prepare(
      'UPDATE bot_room_dispatches SET payload = ?, updated_at = ? WHERE room_id = ? AND dispatch_id = ?',
    )
  }

  list(includeArchived = false): BotRoom[] {
    if (!this.allCache) {
      const rows = this.listAllStmt.all()
      const rooms = rows.map((r) => decode(botRoomSchema, JSON.parse(r.payload)))
      this.allCache = rooms
      this.activeCache = rooms.filter((r) => !r.archivedAt)
      this.byIdCache = new Map(rooms.map((r) => [r.id, r]))
    }
    return includeArchived ? this.allCache : (this.activeCache ?? [])
  }

  get(roomId: string): BotRoom | undefined {
    if (this.byIdCache) return this.byIdCache.get(roomId)
    const row = this.getByIdStmt.get(roomId)
    return row ? decode(botRoomSchema, JSON.parse(row.payload)) : undefined
  }

  private persistRoom(room: BotRoom): void {
    this.upsertRoomStmt.run(room.id, JSON.stringify(room), room.updatedAt)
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
    const rows = this.listMessagesStmt.all(roomId)
    return rows.map((r) => decode(botRoomMessageSchema, JSON.parse(r.payload)))
  }

  dispatches(roomId: string): BotRoomDispatch[] {
    const rows = this.listDispatchesStmt.all(roomId)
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
      const existingRow = this.messageByMutationStmt.get(input.roomId, input.mutationId)
      if (existingRow) {
        const message = decode(botRoomMessageSchema, JSON.parse(existingRow.payload))
        const existingDispatches = this.dispatchesByMessageStmt
          .all(input.roomId, message.id)
          .map((r) => decode(botRoomDispatchSchema, JSON.parse(r.payload)))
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

    const dispatches: BotRoomDispatch[] = plan.dispatches.map((d) =>
      decode(botRoomDispatchSchema, {
        dispatchId: `${message.id}:${d.member.runtimeId}:${d.member.botId}`,
        messageId: message.id,
        memberRuntimeId: d.member.runtimeId,
        memberBotId: d.member.botId,
        status: d.status,
        ...(d.error ? { error: d.error } : {}),
        updatedAt: now,
      }),
    )
    const updatedRoom = { ...room, updatedAt: now }
    this.db.transaction(() => {
      this.insertMessageStmt.run(
        message.id,
        room.id,
        message.mutationId ?? null,
        JSON.stringify(message),
        now,
      )
      for (const record of dispatches) {
        this.insertDispatchStmt.run(
          record.dispatchId,
          room.id,
          message.id,
          JSON.stringify(record),
          now,
        )
      }
      this.upsertRoomStmt.run(updatedRoom.id, JSON.stringify(updatedRoom), updatedRoom.updatedAt)
    })()
    this.invalidate()
    return { message, dispatches, duplicateMutation: false, depthExceeded: plan.depthExceeded }
  }

  /** Record a room update from an authorized Bot member without triggering owner fanout. */
  postMemberMessage(input: {
    roomId: string
    authorLabel: string
    authorRuntimeId: string
    authorBotId: string
    text: string
  }): { message: BotRoomMessage } {
    const room = this.get(input.roomId)
    if (!room || room.archivedAt) throw new HttpError(404, 'Bot Room not found.')
    if (!room.members.some((m) => m.botId === input.authorBotId)) {
      throw new HttpError(403, '[OUTSIDE_SCOPE] Only members of this Bot Room can post updates.')
    }
    const now = new Date().toISOString()
    const message = decode(botRoomMessageSchema, {
      id: randomUUID(),
      roomId: room.id,
      authorKind: 'bot',
      authorRuntimeId: input.authorRuntimeId,
      authorBotId: input.authorBotId,
      authorLabel: input.authorLabel,
      text: input.text,
      mentionDepth: 0,
      createdAt: now,
    })
    const updatedRoom = { ...room, updatedAt: now }
    this.db.transaction(() => {
      this.insertMessageStmt.run(message.id, room.id, null, JSON.stringify(message), now)
      this.upsertRoomStmt.run(updatedRoom.id, JSON.stringify(updatedRoom), updatedRoom.updatedAt)
    })()
    this.invalidate()
    return { message }
  }

  updateDispatchStatus(
    roomId: string,
    dispatchId: string,
    status: BotRoomDispatch['status'],
    error?: string,
  ): BotRoomDispatch {
    const row = this.getDispatchStmt.get(roomId, dispatchId)
    if (!row) throw new HttpError(404, 'Room dispatch not found.')
    const current = decode(botRoomDispatchSchema, JSON.parse(row.payload))
    // Terminal dispatch states are final so a late worker completion cannot overwrite an owner Stop.
    if (
      current.status === 'stopped' ||
      current.status === 'completed' ||
      current.status === 'failed' ||
      current.status === 'removed'
    ) {
      return current
    }
    const now = new Date().toISOString()
    const next: BotRoomDispatch = {
      ...current,
      status,
      ...(error ? { error } : {}),
      updatedAt: now,
    }
    this.updateDispatchStmt.run(JSON.stringify(next), now, roomId, dispatchId)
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
