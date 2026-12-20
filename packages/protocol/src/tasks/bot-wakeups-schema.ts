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

export const botWakeupQuietHoursSchema = mutableStruct({
  start: Schema.String.pipe(Schema.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/))),
  end: Schema.String.pipe(Schema.check(Schema.isPattern(/^(?:[01]\d|2[0-3]):[0-5]\d$/))),
  timezone: maxValue(minValue(Schema.String, 1), 100),
})
export type BotWakeupQuietHours = Schema.Schema.Type<typeof botWakeupQuietHoursSchema>

export const botWakeupOutcomeKindSchema = Schema.Literals([
  'fired',
  'skipped-no-change',
  'deferred-quiet-hours',
  'deferred-busy',
  'deferred-spend',
  'failed',
])
export type BotWakeupOutcomeKind = Schema.Schema.Type<typeof botWakeupOutcomeKindSchema>

export const botWakeupRunRecordSchema = mutableStruct({
  at: isoDateTime(Schema.String),
  outcome: botWakeupOutcomeKindSchema,
  reason: Schema.optional(maxValue(Schema.String, 300)),
  messageId: Schema.optional(maxValue(Schema.String, 200)),
})
export type BotWakeupRunRecord = Schema.Schema.Type<typeof botWakeupRunRecordSchema>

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
  revision: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  snoozedUntil: Schema.optional(isoDateTime(Schema.String)),
  quietHours: Schema.optional(botWakeupQuietHoursSchema),
  skipIfBusy: Schema.optional(Schema.Boolean),
  onlyOnChange: Schema.optional(Schema.Boolean),
  lastFiredAt: Schema.optional(isoDateTime(Schema.String)),
  lastOutcome: Schema.optional(botWakeupOutcomeKindSchema),
  lastOutcomeReason: Schema.optional(maxValue(Schema.String, 300)),
  recentRuns: Schema.optional(Schema.Array(botWakeupRunRecordSchema)),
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
  quietHours: Schema.optional(Schema.Union([botWakeupQuietHoursSchema, Schema.Null])),
  skipIfBusy: Schema.optional(Schema.Boolean),
  onlyOnChange: Schema.optional(Schema.Boolean),
  snoozedUntil: Schema.optional(Schema.Union([isoDateTime(Schema.String), Schema.Null])),
})
export type BotWakeupUpsert = Schema.Schema.Type<typeof botWakeupUpsertSchema>

export const botWakeupToggleSchema = strictStruct({
  id,
  wakeupId: uuidSchema,
  enabled: Schema.Boolean,
})
export type BotWakeupToggle = Schema.Schema.Type<typeof botWakeupToggleSchema>

export const botWakeupSnoozeSchema = strictStruct({
  id,
  wakeupId: uuidSchema,
  snoozedUntil: Schema.Union([isoDateTime(Schema.String), Schema.Null]),
})
export type BotWakeupSnooze = Schema.Schema.Type<typeof botWakeupSnoozeSchema>

export const botWakeupDeleteSchema = strictStruct({
  id,
  wakeupId: uuidSchema,
})
export type BotWakeupDelete = Schema.Schema.Type<typeof botWakeupDeleteSchema>

export const botWakeupTriggerSchema = strictStruct({
  id,
  wakeupId: Schema.optional(uuidSchema),
  prompt: Schema.optional(botWakeupPromptSchema),
  /** Optional caller-generated idempotency key so retries or double-taps trigger at most once. */
  requestId: Schema.optional(maxValue(minValue(Schema.String, 1), 160)),
})
export type BotWakeupTrigger = Schema.Schema.Type<typeof botWakeupTriggerSchema>

export const botWakeupToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'schedule', 'cancel', 'toggle', 'snooze']),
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
  quietHours: Schema.optional(Schema.Union([botWakeupQuietHoursSchema, Schema.Null])),
  skipIfBusy: Schema.optional(Schema.Boolean),
  onlyOnChange: Schema.optional(Schema.Boolean),
  snoozedUntil: Schema.optional(Schema.Union([isoDateTime(Schema.String), Schema.Null])),
})
export type BotWakeupToolInput = Schema.Schema.Type<typeof botWakeupToolInputSchema>

export const BOT_WAKEUP_MAX_PER_BOT = 20
export const BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES = 5
export const BOT_WAKEUP_MAX_RECENT_RUNS = 10
export const BOT_WAKEUP_BACKOFF_MS = [30_000, 120_000, 300_000, 900_000, 1_800_000] as const
