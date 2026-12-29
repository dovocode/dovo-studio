import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'
import { sideConversationsSchema } from './side-conversations.js'

export const threadMoveReviewSchema = mutableStruct({
  /** Why this thread can never move. Waiting does not help. */
  issue: Schema.optional(Schema.String),
  /** What must finish first. A scheduled move starts when this list is empty. */
  waitingFor: mutableArray(Schema.String),
  /** These stay on their computers. Side chats and child threads cannot move on their own. */
  sideConversations: sideConversationsSchema,
})
export type ThreadMoveReview = typeof threadMoveReviewSchema.Type

export const scheduledThreadMoveSchema = mutableStruct({
  id: Schema.String,
  taskId: Schema.String,
  targetId: Schema.String,
  targetName: Schema.String,
  createdAt: Schema.String,
  waitingFor: mutableArray(Schema.String),
  /** The last attempt could not start. The move stays scheduled and tries again. */
  error: Schema.optional(Schema.String),
})
export type ScheduledThreadMove = typeof scheduledThreadMoveSchema.Type
