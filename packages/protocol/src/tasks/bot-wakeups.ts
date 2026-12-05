import { CronExpressionParser } from 'cron-parser'
import type { BotWakeup, BotWakeupUpsert } from './bot-wakeups-schema.js'
export {
  BOT_WAKEUP_MAX_PER_BOT,
  botWakeupDeleteSchema,
  botWakeupKindSchema,
  botWakeupLabelSchema,
  botWakeupPromptSchema,
  botWakeupSchema,
  botWakeupSourceSchema,
  botWakeupToolInputSchema,
  botWakeupTriggerSchema,
  botWakeupUpsertSchema,
  type BotWakeup,
  type BotWakeupDelete,
  type BotWakeupSource,
  type BotWakeupToolInput,
  type BotWakeupTrigger,
  type BotWakeupUpsert,
} from './bot-wakeups-schema.js'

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
