import { useCallback, useSyncExternalStore } from 'react'
import type { BotRoom } from '@dovo/protocol'
import { markRoomSeen, type SeenRooms } from './room-model'

const storageKey = 'dovo.bot-rooms-seen.v1'
const listeners = new Set<() => void>()
let cached: { raw: string | null; seen: SeenRooms } | undefined
let memory: string | null = null

function readRaw() {
  try {
    return globalThis.localStorage?.getItem(storageKey) ?? memory
  } catch {
    return memory
  }
}

function readSeen(): SeenRooms {
  const raw = readRaw()
  if (cached?.raw === raw) return cached.seen
  let seen: SeenRooms = {}
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : undefined
    if (parsed && typeof parsed === 'object')
      seen = Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
  } catch {
    // Damaged data only makes rooms look unread again.
  }
  cached = { raw, seen }
  return seen
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Which room activity this person saw on this device. */
export function useSeenRooms() {
  const seen = useSyncExternalStore(subscribe, readSeen, readSeen)
  const markSeen = useCallback((room: BotRoom) => {
    const current = readSeen()
    if (current[room.id] === room.updatedAt) return
    const raw = JSON.stringify(markRoomSeen(current, room))
    memory = raw
    try {
      globalThis.localStorage?.setItem(storageKey, raw)
    } catch {
      // Unread marks still update until this window closes.
    }
    for (const listener of listeners) listener()
  }, [])
  return { seen, markSeen }
}
