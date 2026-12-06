import { CronExpressionParser } from 'cron-parser'
import {
  BOT_WAKEUP_BACKOFF_MS,
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  type BotWakeup,
  type BotWakeupUpsert,
} from './bot-wakeups-schema.js'
export {
  BOT_WAKEUP_BACKOFF_MS,
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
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

export function botWakeupBackoffMs(consecutiveFailures: number): number {
  const index = Math.max(
    0,
    Math.min(BOT_WAKEUP_BACKOFF_MS.length - 1, Math.floor(consecutiveFailures) - 1),
  )
  return BOT_WAKEUP_BACKOFF_MS[index]!
}

export function isBotWakeupDue(
  wakeup: Pick<BotWakeup, 'enabled' | 'wakeAt' | 'retryAfter'>,
  nowMs: number,
): boolean {
  if (!wakeup.enabled) return false
  const scheduledMs = Date.parse(wakeup.wakeAt)
  if (!Number.isFinite(scheduledMs) || scheduledMs > nowMs) return false
  if (wakeup.retryAfter) {
    const retryMs = Date.parse(wakeup.retryAfter)
    if (Number.isFinite(retryMs) && retryMs > nowMs) return false
  }
  return true
}

export type BotWakeupDispatchOutcome =
  | { ok: true; nextWakeAt?: string; scheduleError?: string }
  | { ok: false; error: string }

export function applyBotWakeupDispatchOutcome(
  wakeup: BotWakeup,
  outcome: BotWakeupDispatchOutcome,
  nowMs: number,
): BotWakeup {
  const nowIso = new Date(nowMs).toISOString()
  if (!outcome.ok) {
    const failures = (wakeup.consecutiveFailures ?? 0) + 1
    if (failures >= BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES) {
      return {
        ...wakeup,
        enabled: false,
        consecutiveFailures: failures,
        retryAfter: undefined,
        lastError: outcome.error,
        updatedAt: nowIso,
      }
    }
    return {
      ...wakeup,
      enabled: true,
      consecutiveFailures: failures,
      retryAfter: new Date(nowMs + botWakeupBackoffMs(failures)).toISOString(),
      lastError: outcome.error,
      updatedAt: nowIso,
    }
  }
  if (wakeup.kind === 'recurring' && wakeup.schedule) {
    return {
      ...wakeup,
      enabled: !outcome.scheduleError,
      wakeAt: outcome.nextWakeAt ?? wakeup.wakeAt,
      lastFiredAt: nowIso,
      lastError: outcome.scheduleError,
      consecutiveFailures: undefined,
      retryAfter: undefined,
      updatedAt: nowIso,
    }
  }
  return {
    ...wakeup,
    enabled: false,
    lastFiredAt: nowIso,
    lastError: undefined,
    consecutiveFailures: undefined,
    retryAfter: undefined,
    updatedAt: nowIso,
  }
}
