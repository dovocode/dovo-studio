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
    const assigned = new Array<string | undefined>(groups.length)
    // A regrouping preserves the latest visible assistant reply first so an incoming steer
    // prompt joining or splitting out of a running turn cannot unmount the active turn tree.
    for (let index = groups.length - 1; index >= 0; index--) {
      const group = groups[index]!
      for (let messageIndex = group.messages.length - 1; messageIndex >= 0; messageIndex--) {
        const message = group.messages[messageIndex]!
        if (message.role !== 'assistant') continue
        const existing = previous.get(message.id)
        if (existing !== undefined && !used.has(existing)) {
          used.add(existing)
          assigned[index] = existing
          break
        }
      }
    }
    const next = new Map<string, string>()
    const result = groups.map((group, index) => {
      let key = assigned[index]
      if (key === undefined) {
        const existing = group.messages
          .map((message) => previous.get(message.id))
          .find((candidate) => candidate !== undefined && !used.has(candidate))
        key = existing ?? String(sequence++)
        used.add(key)
      }
      for (const message of group.messages) next.set(message.id, key)
      return { ...group, key }
    })
    previous = next
    previousTimeline = timeline
    keyed = result
    return keyed
  }
}
