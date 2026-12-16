import { CronExpressionParser } from 'cron-parser'
import { routineQuietNow } from '../automation/routine-policy.js'
import {
  BOT_WAKEUP_BACKOFF_MS,
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  BOT_WAKEUP_MAX_RECENT_RUNS,
  type BotWakeup,
  type BotWakeupOutcomeKind,
  type BotWakeupRunRecord,
  type BotWakeupUpsert,
} from './bot-wakeups-schema.js'
export {
  BOT_WAKEUP_BACKOFF_MS,
  BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES,
  BOT_WAKEUP_MAX_PER_BOT,
  BOT_WAKEUP_MAX_RECENT_RUNS,
  botWakeupDeleteSchema,
  botWakeupKindSchema,
  botWakeupLabelSchema,
  botWakeupOutcomeKindSchema,
  botWakeupPromptSchema,
  botWakeupQuietHoursSchema,
  botWakeupRunRecordSchema,
  botWakeupSchema,
  botWakeupSnoozeSchema,
  botWakeupSourceSchema,
  botWakeupToggleSchema,
  botWakeupToolInputSchema,
  botWakeupTriggerSchema,
  botWakeupUpsertSchema,
  type BotWakeup,
  type BotWakeupDelete,
  type BotWakeupOutcomeKind,
  type BotWakeupQuietHours,
  type BotWakeupRunRecord,
  type BotWakeupSnooze,
  type BotWakeupSource,
  type BotWakeupToggle,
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

/** Validate a recurring cron expression across 5 consecutive occurrences to catch irregular
 * sub-minute gaps (e.g. `0,30 *\/5 * * * *`), and return the next `count` ISO instants. */
export function previewWakeupOccurrences(
  schedule: string,
  timezone?: string,
  count = 3,
  from = new Date(),
): string[] {
  const trimmed = schedule.trim()
  if (!trimmed) throw new Error('Enter a cron schedule for a recurring wake-up.')
  const tz = validateWakeupTimezone(timezone)
  const expr = CronExpressionParser.parse(trimmed, { tz, currentDate: from })
  const checkCount = Math.max(count, 5)
  const dates: Date[] = []
  for (let i = 0; i < checkCount; i++) {
    dates.push(expr.next().toDate())
  }
  for (let i = 1; i < dates.length; i++) {
    if (dates[i]!.getTime() - dates[i - 1]!.getTime() < 60_000) {
      throw new Error('Recurring wake-ups must be at least 1 minute apart.')
    }
  }
  return dates.slice(0, count).map((d) => d.toISOString())
}

export function nextWakeupTime(schedule: string, timezone?: string, from = new Date()): string {
  return previewWakeupOccurrences(schedule, timezone, 1, from)[0]!
}

export function formatBotWakeupSchedule(
  wakeup: Pick<BotWakeup, 'kind' | 'schedule' | 'timezone'>,
): string {
  if (wakeup.kind === 'once') return 'One-time'
  const cron = wakeup.schedule?.trim() ?? ''
  if (!cron) return 'Recurring'
  const preset = botWakeupPresets.find((p) => p.kind === 'recurring' && p.schedule === cron)
  if (preset) return preset.label
  const everyMin = cron.match(/^\*\/(\d+)\s+\*\s+\*\s+\*\s+\*$/)
  if (everyMin) return `Every ${everyMin[1]} min`
  const everyHour = cron.match(/^0\s+\*\/(\d+)\s+\*\s+\*\s+\*$/)
  if (everyHour) return `Every ${everyHour[1]} hours`
  const daily = cron.match(/^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/)
  if (daily) return `Daily at ${daily[2]!.padStart(2, '0')}:${daily[1]!.padStart(2, '0')}`
  const weekdays = cron.match(/^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+1-5$/)
  if (weekdays)
    return `Weekdays at ${weekdays[2]!.padStart(2, '0')}:${weekdays[1]!.padStart(2, '0')}`
  return cron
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

export function isBotWakeupSnoozed(
  wakeup: Pick<BotWakeup, 'snoozedUntil'>,
  nowMs: number,
): boolean {
  if (!wakeup.snoozedUntil) return false
  const snoozeMs = Date.parse(wakeup.snoozedUntil)
  return Number.isFinite(snoozeMs) && snoozeMs > nowMs
}

export function isBotWakeupDue(
  wakeup: Pick<BotWakeup, 'enabled' | 'wakeAt' | 'retryAfter' | 'snoozedUntil'>,
  nowMs: number,
): boolean {
  if (!wakeup.enabled) return false
  if (isBotWakeupSnoozed(wakeup, nowMs)) return false
  const scheduledMs = Date.parse(wakeup.wakeAt)
  if (!Number.isFinite(scheduledMs) || scheduledMs > nowMs) return false
  if (wakeup.retryAfter) {
    const retryMs = Date.parse(wakeup.retryAfter)
    if (Number.isFinite(retryMs) && retryMs > nowMs) return false
  }
  return true
}

export type BotWakeupAdmissionEnv = {
  botPaused?: boolean
  spendPaused?: boolean
  botBusy?: boolean
  pendingSameWakeup?: boolean
}

export type BotWakeupAdmissionDecision =
  | { kind: 'ineligible' }
  | {
      kind: 'defer'
      outcome: 'deferred-quiet-hours' | 'deferred-busy' | 'deferred-spend'
      reason: string
    }
  | { kind: 'fire' }

/** Pure admission policy evaluated before spending tokens or queueing a wake-up turn.
 * Deferrals preserve failure counts and enabled status. */
export function evaluateBotWakeupAdmission(
  wakeup: Pick<
    BotWakeup,
    'enabled' | 'kind' | 'wakeAt' | 'retryAfter' | 'snoozedUntil' | 'quietHours' | 'skipIfBusy'
  >,
  nowMs: number,
  env: BotWakeupAdmissionEnv = {},
): BotWakeupAdmissionDecision {
  if (env.botPaused) return { kind: 'ineligible' }
  if (!isBotWakeupDue(wakeup, nowMs)) return { kind: 'ineligible' }
  if (env.spendPaused) {
    return {
      kind: 'defer',
      outcome: 'deferred-spend',
      reason: 'Deferred while unattended spend limit is paused.',
    }
  }
  if (wakeup.quietHours && routineQuietNow(wakeup.quietHours, nowMs)) {
    return {
      kind: 'defer',
      outcome: 'deferred-quiet-hours',
      reason: `Deferred during quiet hours (${wakeup.quietHours.start}–${wakeup.quietHours.end} ${wakeup.quietHours.timezone}).`,
    }
  }
  const skipBusy = wakeup.skipIfBusy ?? wakeup.kind === 'recurring'
  if (skipBusy && (env.pendingSameWakeup || env.botBusy)) {
    return {
      kind: 'defer',
      outcome: 'deferred-busy',
      reason: env.pendingSameWakeup
        ? 'Coalesced because a previous occurrence of this wake-up is still queued.'
        : 'Deferred while this Bot is finishing active work.',
    }
  }
  return { kind: 'fire' }
}

export type BotWakeupDispatchOutcome =
  | { ok: true; nextWakeAt?: string; scheduleError?: string; messageId?: string; reason?: string }
  | { ok: false; error: string }
  | { skippedNoChange: true; nextWakeAt?: string; scheduleError?: string; reason?: string }
  | {
      deferred: true
      outcome: 'deferred-quiet-hours' | 'deferred-busy' | 'deferred-spend'
      reason: string
    }

function appendRecentRun(
  existing: readonly BotWakeupRunRecord[] | undefined,
  entry: BotWakeupRunRecord,
): BotWakeupRunRecord[] {
  const prev = existing ?? []
  // Coalesce repeated identical deferrals into a single updated head entry so recentRuns stays readable.
  if (
    prev.length > 0 &&
    prev[0]!.outcome === entry.outcome &&
    entry.outcome.startsWith('deferred-')
  ) {
    return [entry, ...prev.slice(1)].slice(0, BOT_WAKEUP_MAX_RECENT_RUNS)
  }
  return [entry, ...prev].slice(0, BOT_WAKEUP_MAX_RECENT_RUNS)
}

export function applyBotWakeupDispatchOutcome(
  wakeup: BotWakeup,
  outcome: BotWakeupDispatchOutcome,
  nowMs: number,
): BotWakeup {
  const nowIso = new Date(nowMs).toISOString()

  if ('deferred' in outcome && outcome.deferred) {
    const record: BotWakeupRunRecord = {
      at: nowIso,
      outcome: outcome.outcome,
      reason: outcome.reason.slice(0, 300),
    }
    return {
      ...wakeup,
      lastOutcome: outcome.outcome,
      lastOutcomeReason: record.reason,
      recentRuns: appendRecentRun(wakeup.recentRuns, record),
      updatedAt: nowIso,
    }
  }

  if ('skippedNoChange' in outcome && outcome.skippedNoChange) {
    const reason = (outcome.reason ?? 'No signal changes since last check (0 tokens spent).').slice(
      0,
      300,
    )
    const record: BotWakeupRunRecord = {
      at: nowIso,
      outcome: 'skipped-no-change',
      reason,
    }
    return {
      ...wakeup,
      enabled: wakeup.kind === 'recurring' && wakeup.schedule ? !outcome.scheduleError : false,
      wakeAt: outcome.nextWakeAt ?? wakeup.wakeAt,
      lastOutcome: 'skipped-no-change',
      lastOutcomeReason: reason,
      recentRuns: appendRecentRun(wakeup.recentRuns, record),
      lastError: outcome.scheduleError,
      consecutiveFailures: undefined,
      retryAfter: undefined,
      updatedAt: nowIso,
    }
  }

  if (!('ok' in outcome) || !outcome.ok) {
    const error = 'error' in outcome ? outcome.error : 'Wake-up dispatch failed.'
    const failures = (wakeup.consecutiveFailures ?? 0) + 1
    const record: BotWakeupRunRecord = {
      at: nowIso,
      outcome: 'failed',
      reason: error.slice(0, 300),
    }
    if (failures >= BOT_WAKEUP_MAX_CONSECUTIVE_FAILURES) {
      return {
        ...wakeup,
        enabled: false,
        consecutiveFailures: failures,
        retryAfter: undefined,
        lastError: error,
        lastOutcome: 'failed',
        lastOutcomeReason: record.reason,
        recentRuns: appendRecentRun(wakeup.recentRuns, record),
        updatedAt: nowIso,
      }
    }
    return {
      ...wakeup,
      enabled: true,
      consecutiveFailures: failures,
      retryAfter: new Date(nowMs + botWakeupBackoffMs(failures)).toISOString(),
      lastError: error,
      lastOutcome: 'failed',
      lastOutcomeReason: record.reason,
      recentRuns: appendRecentRun(wakeup.recentRuns, record),
      updatedAt: nowIso,
    }
  }

  const firedReason = outcome.scheduleError
    ? outcome.scheduleError.slice(0, 300)
    : outcome.reason?.slice(0, 300)
  const record: BotWakeupRunRecord = {
    at: nowIso,
    outcome: 'fired',
    ...(firedReason ? { reason: firedReason } : {}),
    ...(outcome.messageId ? { messageId: outcome.messageId.slice(0, 200) } : {}),
  }
  const outcomeKind: BotWakeupOutcomeKind = 'fired'
  if (wakeup.kind === 'recurring' && wakeup.schedule) {
    return {
      ...wakeup,
      enabled: !outcome.scheduleError,
      wakeAt: outcome.nextWakeAt ?? wakeup.wakeAt,
      snoozedUntil: undefined,
      lastFiredAt: nowIso,
      lastOutcome: outcomeKind,
      lastOutcomeReason: firedReason,
      recentRuns: appendRecentRun(wakeup.recentRuns, record),
      lastError: outcome.scheduleError,
      consecutiveFailures: undefined,
      retryAfter: undefined,
      updatedAt: nowIso,
    }
  }
  return {
    ...wakeup,
    enabled: false,
    snoozedUntil: undefined,
    lastFiredAt: nowIso,
    lastOutcome: outcomeKind,
    lastOutcomeReason: firedReason,
    recentRuns: appendRecentRun(wakeup.recentRuns, record),
    lastError: undefined,
    consecutiveFailures: undefined,
    retryAfter: undefined,
    updatedAt: nowIso,
  }
}

export type BotWakeupClaim = {
  expectedRevision: number
}

/** Commit a wake-up dispatch outcome only if the live wake-up still matches the claimed
 * configuration revision and remains enabled. Prevents stale async dispatches from re-enabling
 * paused wake-ups or overwriting concurrent edits. */
export function commitBotWakeupDispatch(
  current: BotWakeup,
  claim: BotWakeupClaim,
  outcome: BotWakeupDispatchOutcome,
  nowMs: number,
): BotWakeup {
  if (!current.enabled) return current
  if ((current.revision ?? 0) !== claim.expectedRevision) return current
  return applyBotWakeupDispatchOutcome(current, outcome, nowMs)
}
