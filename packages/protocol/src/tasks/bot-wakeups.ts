import { CronExpressionParser } from 'cron-parser'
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

export const botWakeupPresets = [
  { id: '15m', label: 'In 15 minutes', kind: 'once' as const, delayMinutes: 15 },
  { id: '1h', label: 'In 1 hour', kind: 'once' as const, delayMinutes: 60 },
  { id: 'daily-9', label: 'Daily at 09:00', kind: 'recurring' as const, schedule: '0 9 * * *' },
  {
    id: 'weekdays-9',
    label: 'Weekdays at 09:00',
    kind: 'recurring' as const,
    schedule: '0 9 * * 1-5',
  },
  { id: 'hourly', label: 'Every hour', kind: 'recurring' as const, schedule: '0 * * * *' },
] as const

export function validateWakeupTimezone(timezone: string | undefined): string {
  const tz = timezone?.trim() || 'UTC'
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return tz
  } catch {
    throw new Error(`Invalid IANA time zone: ${tz}`)
  }
}

export function nextWakeupTime(schedule: string, timezone?: string, from = new Date()): string {
  const trimmed = schedule.trim()
  if (!trimmed) throw new Error('Enter a cron schedule for a recurring wake-up.')
  const tz = validateWakeupTimezone(timezone)
  const expr = CronExpressionParser.parse(trimmed, { tz, currentDate: from })
  const first = expr.next().toDate()
  const second = expr.next().toDate()
  if (second.getTime() - first.getTime() < 60_000)
    throw new Error('Recurring wake-ups must be at least 1 minute apart.')
  return first.toISOString()
}

export function resolveWakeupTime(
  input: Pick<BotWakeupUpsert, 'kind' | 'wakeAt' | 'delayMinutes' | 'schedule' | 'timezone'>,
  now = new Date(),
): { wakeAt: string; schedule?: string; timezone?: string } {
  if (input.kind === 'recurring') {
    const schedule = input.schedule?.trim() ?? ''
    const timezone = validateWakeupTimezone(input.timezone)
    return { wakeAt: nextWakeupTime(schedule, timezone, now), schedule, timezone }
  }
  if (input.delayMinutes !== undefined) {
    return {
      wakeAt: new Date(now.getTime() + Math.round(input.delayMinutes * 60_000)).toISOString(),
    }
  }
  if (input.wakeAt) {
    const parsed = new Date(input.wakeAt)
    if (!Number.isFinite(parsed.getTime())) throw new Error('Invalid wake-up time.')
    return { wakeAt: parsed.toISOString() }
  }
  throw new Error('Provide delayMinutes or wakeAt for a one-time wake-up.')
}

export function botWakeupMessageText(wakeup: Pick<BotWakeup, 'label' | 'prompt'>) {
  return `[Scheduled wake-up: ${wakeup.label}]\n\n${wakeup.prompt}`
}
