import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, uuidSchema } from '../shared/schema.js'
import {
  botItemAssigneeSchema,
  botItemLinkSchema,
  botItemNeedsYouSchema,
  botItemStatusSchema,
  botItemWaitStateSchema,
} from './bot-items.js'

const idSchema = maxValue(minValue(Schema.String, 1), 200)

export const botItemCreateRequestSchema = mutableStruct({
  botId: idSchema,
  title: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 200),
  description: Schema.optional(maxValue(Schema.String, 8000)),
  doneMeans: Schema.optional(maxValue(Schema.String, 2000)),
  status: Schema.optional(botItemStatusSchema),
  waitState: Schema.optional(botItemWaitStateSchema),
  needsYou: Schema.optional(botItemNeedsYouSchema),
  links: Schema.optional(maxValue(mutableArray(botItemLinkSchema), 32)),
})

export const botItemUpdateRequestSchema = mutableStruct({
  id: uuidSchema,
  expectedRevision: Schema.optional(uuidSchema),
  title: Schema.optional(
    maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 200),
  ),
  description: Schema.optional(maxValue(Schema.String, 8000)),
  doneMeans: Schema.optional(maxValue(Schema.String, 2000)),
  status: Schema.optional(botItemStatusSchema),
  waitState: Schema.optional(Schema.NullOr(botItemWaitStateSchema)),
  needsYou: Schema.optional(Schema.NullOr(botItemNeedsYouSchema)),
  links: Schema.optional(maxValue(mutableArray(botItemLinkSchema), 32)),
})

export const botItemResolveRequestSchema = mutableStruct({
  id: uuidSchema,
  expectedRevision: Schema.optional(uuidSchema),
  selectedValues: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 120)), 12)),
  comment: Schema.optional(maxValue(Schema.String, 4000)),
  nextStatus: Schema.optional(Schema.Literals(['in-progress', 'done', 'canceled'])),
})

export const botItemReassignRequestSchema = mutableStruct({
  id: uuidSchema,
  expectedRevision: Schema.optional(uuidSchema),
  assignee: botItemAssigneeSchema,
  note: Schema.optional(maxValue(Schema.String, 1000)),
})

export const botItemListRequestSchema = mutableStruct({
  botId: Schema.optional(idSchema),
})

export const botItemEventsRequestSchema = mutableStruct({
  id: uuidSchema,
})

export const botItemToolInputSchema = mutableStruct({
  action: Schema.Literals(['add', 'set', 'list', 'show']),
  id: Schema.optional(uuidSchema),
  number: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  expectedRevision: Schema.optional(uuidSchema),
  title: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  description: Schema.optional(maxValue(Schema.String, 8000)),
  doneMeans: Schema.optional(maxValue(Schema.String, 2000)),
  status: Schema.optional(botItemStatusSchema),
  waitState: Schema.optional(Schema.NullOr(botItemWaitStateSchema)),
  needsYou: Schema.optional(Schema.NullOr(botItemNeedsYouSchema)),
  links: Schema.optional(maxValue(mutableArray(botItemLinkSchema), 32)),
})
export type BotItemToolInput = Schema.Schema.Type<typeof botItemToolInputSchema>
