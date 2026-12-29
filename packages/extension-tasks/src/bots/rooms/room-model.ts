import type { BotRoom, BotRoomDispatch, BotRoomMember, BotRoomMessage } from '@dovo/protocol'

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Longest names first, so "Release Notes" is never read as "Release". */
const byLength = (members: readonly BotRoomMember[]) =>
  [...members].sort((a, b) => b.displayName.length - a.displayName.length)

const mentionPattern = (members: readonly BotRoomMember[]) =>
  members.length
    ? new RegExp(
        `(^|\\s)@(${byLength(members)
          .map((member) => escapePattern(member.displayName))
          .join('|')})(?![\\p{L}\\p{N}_-])`,
        'giu',
      )
    : undefined

const memberNamed = (members: readonly BotRoomMember[], name: string) =>
  members.find((member) => member.displayName.toLowerCase() === name.toLowerCase())

export type RoomTextPart = { text: string; member?: BotRoomMember }

/** Split a message into plain text and @mentions of current members. */
export function roomTextParts(text: string, members: readonly BotRoomMember[]): RoomTextPart[] {
  const pattern = mentionPattern(members)
  if (!pattern) return [{ text }]
  const parts: RoomTextPart[] = []
  let end = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index + match[1]!.length
    if (start > end) parts.push({ text: text.slice(end, start) })
    end = match.index + match[0].length
    parts.push({ text: text.slice(start, end), member: memberNamed(members, match[2]!) })
  }
  if (end < text.length) parts.push({ text: text.slice(end) })
  return parts
}

export const mentionedMembers = (text: string, members: readonly BotRoomMember[]) => [
  ...new Set(roomTextParts(text, members).flatMap((part) => (part.member ? [part.member] : []))),
]

export type MentionQuery = { start: number; query: string }

/** The @word that the caret is in, if any. */
export function mentionQuery(text: string, caret: number): MentionQuery | undefined {
  const match = /(?:^|\s)@([^\s@]*)$/u.exec(text.slice(0, caret))
  return match ? { start: caret - match[1]!.length - 1, query: match[1]! } : undefined
}

export const mentionMatches = (members: readonly BotRoomMember[], query: string) =>
  members.filter((member) => member.displayName.toLowerCase().includes(query.toLowerCase()))

export function insertMention(
  text: string,
  caret: number,
  start: number,
  member: Pick<BotRoomMember, 'displayName'>,
) {
  const before = `${text.slice(0, start)}@${member.displayName} `
  return { text: before + text.slice(caret).trimStart(), caret: before.length }
}

export type RoomClaim = {
  dispatchId: string
  member: string
  runtimeId: string
  label: string
  tone: 'active' | 'done' | 'problem' | 'waiting'
  /** The thread where this Bot does the work. */
  taskId?: string
  error?: string
}

const claims = {
  queued: ['Waiting for {value0}', 'waiting'],
  working: ['Claimed by {value0}', 'active'],
  waiting: ['{value0} needs input', 'problem'],
  completed: ['Done by {value0}', 'done'],
  failed: ['{value0} failed', 'problem'],
  paused: ['{value0} is paused', 'waiting'],
  offline: ['{value0} is offline', 'waiting'],
  removed: ['{value0} is not available', 'problem'],
  stopped: ['{value0} stopped', 'waiting'],
} satisfies Record<BotRoomDispatch['status'], readonly [string, RoomClaim['tone']]>

/** Which Bots took one room message, in the order they were asked. */
export function roomClaims(
  message: Pick<BotRoomMessage, 'id'>,
  dispatches: readonly BotRoomDispatch[],
  members: readonly BotRoomMember[],
): RoomClaim[] {
  return dispatches
    .filter((dispatch) => dispatch.messageId === message.id)
    .map((dispatch) => {
      const [label, tone] = claims[dispatch.status]
      return {
        dispatchId: dispatch.dispatchId,
        member:
          members.find(
            (member) =>
              member.runtimeId === dispatch.memberRuntimeId &&
              member.botId === dispatch.memberBotId,
          )?.displayName ?? 'Bot',
        runtimeId: dispatch.memberRuntimeId,
        label,
        tone,
        ...(dispatch.remoteTaskId ? { taskId: dispatch.remoteTaskId } : {}),
        ...(dispatch.error ? { error: dispatch.error } : {}),
      }
    })
}

/** Last activity this person saw in each room. */
export type SeenRooms = Readonly<Record<string, string>>

export const roomUnread = (
  room: Pick<BotRoom, 'id' | 'createdAt' | 'updatedAt'>,
  seen: SeenRooms,
) => Date.parse(room.updatedAt) > Date.parse(seen[room.id] ?? room.createdAt)

export const unreadRooms = (rooms: readonly BotRoom[], seen: SeenRooms) =>
  rooms.filter((room) => !room.archivedAt && roomUnread(room, seen)).length

export const markRoomSeen = (
  seen: SeenRooms,
  room: Pick<BotRoom, 'id' | 'updatedAt'>,
): SeenRooms => ({ ...seen, [room.id]: room.updatedAt })
