import { isBotWakeupSnoozed, routineQuietNow, type Bot, type BotWakeup } from '@dovo/protocol'

const YEAR = 365 * 86_400_000
/** A pause is a snooze far in the future, so each wake-up keeps its own on or off setting. */
const PAUSE_YEARS = 10

export const pausedUntil = (now: number) => new Date(now + PAUSE_YEARS * YEAR).toISOString()

const isPaused = (wakeup: BotWakeup, now: number) =>
  !!wakeup.snoozedUntil && Date.parse(wakeup.snoozedUntil) > now + YEAR

/** A due wake-up that its own quiet hours hold back. */
const isQuiet = (wakeup: BotWakeup, now: number) =>
  !!wakeup.quietHours &&
  routineQuietNow(wakeup.quietHours, now) &&
  (wakeup.lastOutcome === 'deferred-quiet-hours' || Date.parse(wakeup.wakeAt) <= now)

const nextRunAt = (wakeup: BotWakeup) =>
  Math.max(
    ...[wakeup.wakeAt, wakeup.snoozedUntil, wakeup.retryAfter].flatMap((time) =>
      time ? [Date.parse(time)] : [],
    ),
  )

export type WakeupState = {
  state: 'none' | 'paused' | 'quiet' | 'scheduled'
  /** Wake-ups that "Pause wakeups" holds. */
  pausable: string[]
  /** Wake-ups that "Resume wakeups" releases. Separately snoozed ones stay snoozed. */
  resumable: string[]
  next?: { at: number; label: string }
}

export function botWakeupState(bot: Pick<Bot, 'wakeups'> | undefined, now: number): WakeupState {
  const enabled = (bot?.wakeups ?? []).filter((wakeup) => wakeup.enabled)
  const active = enabled.filter((wakeup) => !isBotWakeupSnoozed(wakeup, now))
  const paused = enabled.filter((wakeup) => isPaused(wakeup, now))
  const next = enabled
    .filter((wakeup) => !isPaused(wakeup, now))
    .map((wakeup) => ({ at: nextRunAt(wakeup), label: wakeup.label }))
    .sort((a, b) => a.at - b.at)[0]
  return {
    state: active.some((wakeup) => isQuiet(wakeup, now))
      ? 'quiet'
      : next
        ? 'scheduled'
        : paused.length
          ? 'paused'
          : 'none',
    pausable: active.map((wakeup) => wakeup.id),
    resumable: paused.map((wakeup) => wakeup.id),
    ...(next ? { next } : {}),
  }
}
