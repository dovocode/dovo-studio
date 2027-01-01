import {
  quickAiContextLimit,
  quickAiHistoryLimit,
  type QuickAiRequest,
  type RuntimeProfile,
  type AiWorkflow,
} from '@dovo/protocol'

export const QUICK_AI_RECENT_HEADING = 'Recent · saved on this device'

type Reply = { answer: string; modelName: string }
export type AiTurn = QuickAiRequest['history'][number] &
  Reply & {
    previous?: Reply[]
    next?: Reply[]
  }

export function regenerate(turn: AiTurn, reply: Reply): AiTurn {
  const { question, context, answer, modelName, previous = [], next = [] } = turn
  return {
    question,
    context,
    ...reply,
    previous: [...previous, { answer, modelName }, ...next].slice(-4),
  }
}

export function switchReply(turn: AiTurn, direction: 'previous' | 'next'): AiTurn {
  const { question, context, answer, modelName, previous = [], next = [] } = turn
  const current = { answer, modelName }
  const choice = direction === 'previous' ? previous.at(-1) : next[0]
  if (!choice) return turn
  return {
    question,
    context,
    ...choice,
    previous: direction === 'previous' ? previous.slice(0, -1) : [...previous, current],
    next: direction === 'previous' ? [current, ...next] : next.slice(1),
  }
}

export function nextStep(chat: Pick<AiChat, 'turns' | 'workflow' | 'model'>): AiSeed | undefined {
  const { workflow, turns, model } = chat
  const question = workflow?.followUp?.trim()
  const condition = workflow?.contains?.trim().toLowerCase()
  if (!question || turns.length !== 1) return
  const context = turns[0]!.answer
  if (condition && !context.toLowerCase().includes(condition)) return
  return { question, context, model }
}
export type AiChat = {
  workflow?: AiWorkflow
  id: string
  profile: RuntimeProfile
  turns: AiTurn[]
  question: string
  context: string
  model: string
}
export type AiSeed = {
  workflow?: AiWorkflow
  model?: string
  runtimeId?: string
  question: string
  context?: string
  submit?: boolean
  selection?: boolean
}

export function recentTurns(turns: AiTurn[]): QuickAiRequest['history'] {
  const history: QuickAiRequest['history'] = []
  let length = 0
  for (const { question, context, answer } of turns.slice(-quickAiHistoryLimit).reverse()) {
    length += question.length + answer.length + (context?.length ?? 0)
    if (length > quickAiContextLimit) break
    history.unshift({ question, ...(context ? { context } : {}), answer })
  }
  return history
}

export function extractFencedCodeBlocks(markdown: string): string[] {
  if (!markdown) return []
  const blocks: string[] = []
  const pattern = /```[^\r\n]*\r?\n([\s\S]*?)```/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(markdown)) !== null) {
    const code = (match[1] ?? '').replace(/\r?\n$/, '')
    if (code.trim().length > 0) blocks.push(code)
  }
  return blocks
}

export function asThreadDraft(chat: Pick<AiChat, 'turns' | 'question' | 'context'>) {
  return [
    ...chat.turns.map((turn) =>
      [
        'Me: ' + turn.question,
        turn.context && 'Quoted context:\n' + turn.context,
        'Quick AI (' + turn.modelName + '): ' + turn.answer,
      ]
        .filter(Boolean)
        .join('\n\n'),
    ),
    chat.context && 'Quoted context:\n' + chat.context,
    chat.question,
  ]
    .filter(Boolean)
    .join('\n\n')
}

const QUICK_AI_STORAGE_KEY = 'dovo:quick-ai-history:v1'
const MAX_PERSISTED_CHATS = 10

type PersistedAiChat = {
  id: string
  profileId: string
  turns: AiTurn[]
  question: string
  context: string
  model: string
}

/** Persist recent Quick AI chats locally without storing runtime credentials or tokens. */
export function savePersistedQuickAiChats(chats: readonly AiChat[]): void {
  if (typeof localStorage === 'undefined') return
  const payload: PersistedAiChat[] = chats.slice(0, MAX_PERSISTED_CHATS).map((chat) => ({
    id: chat.id,
    profileId: chat.profile.id,
    turns: chat.turns.slice(-quickAiHistoryLimit),
    question: chat.question,
    context: chat.context,
    model: chat.model,
  }))
  try {
    if (payload.length === 0) localStorage.removeItem(QUICK_AI_STORAGE_KEY)
    else localStorage.setItem(QUICK_AI_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Quota or private-storage failures must not break Quick AI.
  }
}

/** Restore locally persisted Quick AI chats matched against currently paired computer profiles. */
export function readPersistedQuickAiChats(profiles: readonly RuntimeProfile[]): AiChat[] {
  if (typeof localStorage === 'undefined' || !profiles.length) return []
  try {
    const raw = localStorage.getItem(QUICK_AI_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const byId = new Map(profiles.map((p) => [p.id, p]))
    const fallback = profiles[0]!
    const out: AiChat[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const candidate = item as Partial<PersistedAiChat>
      if (typeof candidate.id !== 'string' || !Array.isArray(candidate.turns)) continue
      const profile = (candidate.profileId ? byId.get(candidate.profileId) : undefined) ?? fallback
      out.push({
        id: candidate.id,
        profile,
        turns: candidate.turns.filter(
          (t): t is AiTurn =>
            !!t &&
            typeof t === 'object' &&
            typeof t.question === 'string' &&
            typeof t.answer === 'string' &&
            typeof t.modelName === 'string',
        ),
        question: typeof candidate.question === 'string' ? candidate.question : '',
        context: typeof candidate.context === 'string' ? candidate.context : '',
        model: typeof candidate.model === 'string' ? candidate.model : '',
      })
      if (out.length >= MAX_PERSISTED_CHATS) break
    }
    return out
  } catch {
    return []
  }
}
