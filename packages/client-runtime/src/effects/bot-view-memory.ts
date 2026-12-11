export interface BotSideChatEntry {
  id: string
  settled: boolean
  updatedAt: string
}

/** Remembers the last open chat/side-chat per Bot so switching between Bots restores your place. */
export class BotLastChatMemory {
  private readonly lastByBot = new Map<string, string>()

  remember(botId: string, chatId: string): void {
    if (!botId || !chatId) return
    this.lastByBot.set(botId, chatId)
  }

  get(botId: string, availableIds?: ReadonlySet<string>): string | undefined {
    const saved = this.lastByBot.get(botId)
    if (!saved) return undefined
    if (availableIds && !availableIds.has(saved)) return undefined
    return saved
  }

  forget(botId: string): void {
    this.lastByBot.delete(botId)
  }
}

/** Keep active side-chats visible and fold older settled side-chats behind a "Show N older" toggle. */
export function partitionBotSideChats<T extends BotSideChatEntry>(
  chats: readonly T[],
  options: { settledVisibleLimit?: number; expanded?: boolean } = {},
): {
  visible: T[]
  hiddenOlder: T[]
  hiddenCount: number
} {
  const limit = Math.max(0, options.settledVisibleLimit ?? 5)
  const active = chats.filter((c) => !c.settled)
  const settled = chats
    .filter((c) => c.settled)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  if (options.expanded || settled.length <= limit) {
    return { visible: [...active, ...settled], hiddenOlder: [], hiddenCount: 0 }
  }
  const visibleSettled = settled.slice(0, limit)
  const hiddenOlder = settled.slice(limit)
  return {
    visible: [...active, ...visibleSettled],
    hiddenOlder,
    hiddenCount: hiddenOlder.length,
  }
}
