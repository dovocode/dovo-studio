import { Schema } from 'effect'
import { maxValue, mutableArray, mutableStruct } from '../shared/schema.js'

const id = maxValue(Schema.String, 200)

/** A conversation that keeps its history and checkout on its computer when the parent moves. */
export const sideConversationSchema = mutableStruct({
  kind: Schema.Literals(['side-chat', 'subthread', 'watched-thread']),
  runtimeId: id,
  computerName: maxValue(Schema.String, 200),
  threadId: id,
  title: maxValue(Schema.String, 400),
  pendingQuestions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  running: Schema.Boolean,
  /** The source computer could not reach it when the move was reviewed. */
  offline: Schema.Boolean,
})
export type SideConversation = typeof sideConversationSchema.Type
export const sideConversationsSchema = maxValue(mutableArray(sideConversationSchema), 200)

const kindLabels: Record<SideConversation['kind'], string> = {
  'side-chat': 'Side chat',
  subthread: 'Subthread',
  'watched-thread': 'Watched thread',
}

export function sideConversationDetail(conversation: SideConversation) {
  const questions = conversation.pendingQuestions
  return [
    kindLabels[conversation.kind],
    `stays on ${conversation.computerName}`,
    conversation.running ? 'still working' : '',
    questions ? `${questions} pending ${questions === 1 ? 'question' : 'questions'}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
