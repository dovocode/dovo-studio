import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  uuidSchema,
} from '../shared/schema.js'

export const BOT_ROOM_MAX_MEMBERS = 10
export const BOT_ROOM_MAX_MENTION_DEPTH = 3

const idSchema = maxValue(minValue(Schema.String, 1), 200)

export const botRoomMemberSchema = mutableStruct({
  runtimeId: idSchema,
  botId: idSchema,
  displayName: maxValue(minValue(Schema.String, 1), 160),
  addedAt: isoDateTime(Schema.String),
})
export type BotRoomMember = Schema.Schema.Type<typeof botRoomMemberSchema>

export const botRoomDispatchStatusSchema = Schema.Literals([
  'queued',
  'working',
  'waiting',
  'completed',
  'failed',
  'paused',
  'offline',
  'removed',
  'stopped',
])
export type BotRoomDispatchStatus = Schema.Schema.Type<typeof botRoomDispatchStatusSchema>

export const botRoomDispatchSchema = mutableStruct({
  dispatchId: maxValue(minValue(Schema.String, 1), 240),
  messageId: maxValue(minValue(Schema.String, 1), 200),
  memberRuntimeId: idSchema,
  memberBotId: idSchema,
  status: botRoomDispatchStatusSchema,
  remoteTaskId: Schema.optional(idSchema),
  error: Schema.optional(maxValue(Schema.String, 1000)),
  updatedAt: isoDateTime(Schema.String),
})
export type BotRoomDispatch = Schema.Schema.Type<typeof botRoomDispatchSchema>

export const botRoomMessageSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  roomId: uuidSchema,
  mutationId: Schema.optional(maxValue(Schema.String, 200)),
  authorKind: Schema.Literals(['owner', 'bot']),
  authorRuntimeId: Schema.optional(idSchema),
  authorBotId: Schema.optional(idSchema),
  authorLabel: maxValue(minValue(Schema.String, 1), 160),
  text: maxValue(minValue(Schema.String, 1), 20000),
  mentionDepth: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  createdAt: isoDateTime(Schema.String),
})
export type BotRoomMessage = Schema.Schema.Type<typeof botRoomMessageSchema>

export const botRoomSchema = mutableStruct({
  id: uuidSchema,
  title: maxValue(minValue(Schema.String, 1), 160),
  owningRuntimeId: idSchema,
  members: maxValue(mutableArray(botRoomMemberSchema), BOT_ROOM_MAX_MEMBERS),
  revision: uuidSchema,
  archivedAt: Schema.optional(isoDateTime(Schema.String)),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BotRoom = Schema.Schema.Type<typeof botRoomSchema>

export type BotRoomMemberAvailability = 'active' | 'paused' | 'offline' | 'removed'

export interface BotRoomDispatchPlan {
  accepted: boolean
  duplicateMutation: boolean
  depthExceeded: boolean
  dispatches: {
    member: BotRoomMember
    status: 'queued' | 'paused' | 'offline' | 'removed'
    error?: string
  }[]
}

/** Pure fan-out planner for owner-only cross-computer Bot Rooms.
 * Desktop, Web, and Mobile clients all post with durable `mutationId` receipts.
 * Mirrors `BotRooms.planFanOut` in Lean 4. */
export function planBotRoomDispatches(input: {
  room: BotRoom
  isOwnerPost: boolean
  mutationId?: string
  existingMutationIds: ReadonlySet<string>
  mentionedBotIds: readonly string[]
  mentionDepth: number
  memberAvailability: (member: BotRoomMember) => BotRoomMemberAvailability
}): BotRoomDispatchPlan {
  if (!input.isOwnerPost && input.mentionDepth === 0) {
    return { accepted: false, duplicateMutation: false, depthExceeded: false, dispatches: [] }
  }
  if (input.mutationId && input.existingMutationIds.has(input.mutationId)) {
    return { accepted: true, duplicateMutation: true, depthExceeded: false, dispatches: [] }
  }
  if (input.mentionDepth > BOT_ROOM_MAX_MENTION_DEPTH) {
    return { accepted: true, duplicateMutation: false, depthExceeded: true, dispatches: [] }
  }

  const uniqueMentionIds = new Set(input.mentionedBotIds)
  const dispatches: BotRoomDispatchPlan['dispatches'] = []

  for (const member of input.room.members) {
    if (!uniqueMentionIds.has(member.botId)) continue
    const availability = input.memberAvailability(member)
    if (availability === 'active') {
      dispatches.push({ member, status: 'queued' })
    } else if (availability === 'paused') {
      dispatches.push({
        member,
        status: 'paused',
        error: `${member.displayName} is paused. Resume it to dispatch room messages.`,
      })
    } else if (availability === 'offline') {
      dispatches.push({
        member,
        status: 'offline',
        error: `${member.displayName}’s computer is offline. Retry when reconnected.`,
      })
    } else {
      dispatches.push({
        member,
        status: 'removed',
        error: `${member.displayName} is no longer in this room.`,
      })
    }
  }

  return { accepted: true, duplicateMutation: false, depthExceeded: false, dispatches }
}
