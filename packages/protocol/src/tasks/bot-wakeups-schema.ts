import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableStruct,
  strictStruct,
  uuidSchema,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
export const botWakeupLabelSchema = maxValue(minValue(Schema.String, 1), 120).pipe(
  Schema.check(Schema.isPattern(/\S/)),
)
export const botWakeupPromptSchema = maxValue(minValue(Schema.String, 1), 4000).pipe(
  Schema.check(Schema.isPattern(/\S/)),
)
export const botWakeupKindSchema = Schema.Literals(['once', 'recurring'])
export const botWakeupSourceSchema = Schema.Literals(['human', 'bot'])
export type BotWakeupSource = Schema.Schema.Type<typeof botWakeupSourceSchema>

export const botWakeupSchema = mutableStruct({
  id: uuidSchema,
  label: botWakeupLabelSchema,
  prompt: botWakeupPromptSchema,
  kind: botWakeupKindSchema,
  wakeAt: isoDateTime(Schema.String),
  schedule: Schema.optional(maxValue(Schema.String, 160)),
  timezone: Schema.optional(maxValue(Schema.String, 100)),
  enabled: Schema.Boolean,
  source: botWakeupSourceSchema,
  lastFiredAt: Schema.optional(isoDateTime(Schema.String)),
  lastError: Schema.optional(maxValue(Schema.String, 500)),
  consecutiveFailures: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  retryAfter: Schema.optional(isoDateTime(Schema.String)),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BotWakeup = Schema.Schema.Type<typeof botWakeupSchema>

export const botWakeupUpsertSchema = strictStruct({
  id,
  wakeupId: Schema.optional(uuidSchema),
  label: botWakeupLabelSchema,
  prompt: botWakeupPromptSchema,
  kind: botWakeupKindSchema,
  wakeAt: Schema.optional(isoDateTime(Schema.String)),
  delayMinutes: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
      Schema.check(Schema.isLessThanOrEqualTo(43200)),
    ),
  ),
  schedule: Schema.optional(maxValue(Schema.String, 160)),
  timezone: Schema.optional(maxValue(Schema.String, 100)),
  enabled: Schema.optional(Schema.Boolean),
})
export type BotWakeupUpsert = Schema.Schema.Type<typeof botWakeupUpsertSchema>

export const botWakeupDeleteSchema = strictStruct({
  id,
  wakeupId: uuidSchema,
})
export type BotWakeupDelete = Schema.Schema.Type<typeof botWakeupDeleteSchema>

export const botWakeupTriggerSchema = strictStruct({
  id,
  wakeupId: Schema.optional(uuidSchema),
  prompt: Schema.optional(botWakeupPromptSchema),
})
export type BotWakeupTrigger = Schema.Schema.Type<typeof botWakeupTriggerSchema>

export const botWakeupToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'schedule', 'cancel', 'toggle']),
  wakeupId: Schema.optional(uuidSchema),
  label: Schema.optional(botWakeupLabelSchema),
  prompt: Schema.optional(botWakeupPromptSchema),
  kind: Schema.optional(botWakeupKindSchema),
  delayMinutes: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
      Schema.check(Schema.isLessThanOrEqualTo(43200)),
    ),
  ),
  wakeAt: Schema.optional(isoDateTime(Schema.String)),
  schedule: Schema.optional(maxValue(Schema.String, 160)),
  timezone: Schema.optional(maxValue(Schema.String, 100)),
  enabled: Schema.optional(Schema.Boolean),
})
export type BotWakeupToolInput = Schema.Schema.Type<typeof botWakeupToolInputSchema>

export const BOT_WAKEUP_MAX_PER_BOT = 20
export const BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES = 5
export const BOT_WAKEUP_BACKOFF_MS = [30_000, 120_000, 300_000, 900_000, 1_800_000] as const
