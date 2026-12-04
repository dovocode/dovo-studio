export { conversationTurns, conversationTurnLabel, type ConversationTurn } from '@dovo/protocol'
import type { createConversationTimeline, ConversationTurn } from '@dovo/protocol'

type TimelineIndex = ReturnType<ReturnType<typeof createConversationTimeline>>['index']

/** Paging can reveal an earlier request in a mounted turn; keep its existing message tree. */
export function createConversationTurnKeys() {
  let previous = new Map<string, string>()
  let sequence = 0
  let previousTimeline: TimelineIndex | undefined
  let keyed: (ConversationTurn & { key: string })[] = []
  return (groups: ConversationTurn[], timeline?: TimelineIndex) => {
    if (timeline && timeline === previousTimeline && groups.length) {
      const last = keyed.length - 1
      const next = keyed.slice()
      next[last] = { ...groups[last]!, key: keyed[last]!.key }
      keyed = next
      return keyed
    }
    const used = new Set<string>()
    const next = new Map<string, string>()
    // A regrouping preserves the latest visible reply when multiple old groups join or split.
    const result = [...groups].reverse().map((group) => {
      const existing = [...group.messages]
        .reverse()
        .map((message) => previous.get(message.id))
        .find((key) => key !== undefined && !used.has(key))
      const key = existing ?? String(sequence++)
      used.add(key)
      for (const message of group.messages) next.set(message.id, key)
      return { ...group, key }
    })
    previous = next
    previousTimeline = timeline
    keyed = result.reverse()
    return keyed
  }
}
