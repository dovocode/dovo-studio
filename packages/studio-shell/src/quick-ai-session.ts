import {
  quickAiContextLimit,
  quickAiHistoryLimit,
  type QuickAiRequest,
  type RuntimeProfile,
  type AiWorkflow,
} from '@dovo/protocol'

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
