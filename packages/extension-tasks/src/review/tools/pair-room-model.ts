import {
  decodeResult,
  decryptSharing,
  encryptSharing,
  mutableStruct,
  newSharingKey,
  pairReviewCommentSchema,
  sharingBoxSchema,
  sharingKeySchema,
  type PairReviewComment,
  type PairReviewRoom,
} from '@dovo/protocol'
import { Schema } from 'effect'

const inviteSchema = mutableStruct({
  taskId: Schema.String,
  roomId: Schema.String,
  code: Schema.String,
  key: sharingKeySchema,
})
export type RoomInvite = typeof inviteSchema.Type
const invitePrefix = 'dovo-review:'

const messageSchema = Schema.Union([
  mutableStruct({ type: Schema.Literal('comment'), comment: pairReviewCommentSchema }),
  mutableStruct({
    type: Schema.Literal('status'),
    roomId: Schema.String,
    commentId: Schema.String,
    status: Schema.Literals(['pending', 'accepted', 'dismissed']),
  }),
])
export type RoomMessage = typeof messageSchema.Type

export type RoomSession = {
  role: 'owner' | 'guest'
  taskId: string
  roomId: string
  /** Never sent to the computer. Only the invitation carries it. */
  key: string
  invite?: string
  expiresAt?: string
  cursor: number
  peers: number
  comments: PairReviewComment[]
  /** Packets that this key cannot open. */
  unreadable: number
}

const readJson = (value: string): unknown => {
  try {
    return JSON.parse(atob(value))
  } catch {
    return undefined
  }
}

export function ownerSession(room: PairReviewRoom, key = newSharingKey()): RoomSession {
  const invite = { taskId: room.taskId, roomId: room.id, code: room.pairingCode, key }
  return {
    role: 'owner',
    taskId: room.taskId,
    roomId: room.id,
    key,
    invite: invitePrefix + btoa(JSON.stringify(invite)),
    expiresAt: room.expiresAt,
    cursor: 0,
    peers: 0,
    comments: [],
    unreadable: 0,
  }
}

export const guestSession = ({ taskId, roomId, key }: RoomInvite): RoomSession => ({
  role: 'guest',
  taskId,
  roomId,
  key,
  cursor: 0,
  peers: 1,
  comments: [],
  unreadable: 0,
})

export function readInvite(text: string): RoomInvite | undefined {
  const value = text.trim()
  if (!value.startsWith(invitePrefix)) return
  const result = decodeResult(inviteSchema, readJson(value.slice(invitePrefix.length)))
  return result.success ? result.data : undefined
}

export const sealMessage = (message: RoomMessage, key: string) =>
  btoa(JSON.stringify(encryptSharing(message, key)))

function openMessage(data: string, key: string): RoomMessage | undefined {
  const box = decodeResult(sharingBoxSchema, readJson(data))
  if (!box.success) return
  try {
    const message = decodeResult(messageSchema, decryptSharing(box.data, key))
    return message.success ? message.data : undefined
  } catch {
    return
  }
}

export const setCommentStatus = (
  session: RoomSession,
  commentId: string,
  status: PairReviewComment['status'],
): RoomSession => ({
  ...session,
  comments: session.comments.map((comment) =>
    comment.id === commentId ? { ...comment, status } : comment,
  ),
})

export const addComment = (session: RoomSession, comment: PairReviewComment): RoomSession =>
  session.comments.some(({ id }) => id === comment.id)
    ? session
    : { ...session, comments: [...session.comments, comment] }

/** Apply relayed packets. Only the owner decides, so an owner ignores decisions from a guest. */
export function receivePackets(
  session: RoomSession,
  reply: {
    activePeerCount: number
    packets: readonly { seq: number; kind: string; data: string }[]
  },
): RoomSession {
  return reply.packets
    .filter(({ seq, kind }) => seq > session.cursor && kind.startsWith('encrypted_'))
    .reduce<RoomSession>(
      (current, { seq, data }) => {
        const next = { ...current, cursor: Math.max(current.cursor, seq) }
        const message = openMessage(data, session.key)
        if (!message) return { ...next, unreadable: next.unreadable + 1 }
        if (message.type === 'comment')
          return message.comment.roomId === session.roomId
            ? addComment(next, { ...message.comment, status: 'pending' })
            : next
        return session.role === 'guest' && message.roomId === session.roomId
          ? setCommentStatus(next, message.commentId, message.status)
          : next
      },
      { ...session, peers: reply.activePeerCount },
    )
}

export const acceptedCommentText = ({ filePath, line, body, authorLabel }: PairReviewComment) =>
  `Review comment from ${authorLabel} on \`${filePath}:${line}\`: ${body}`
