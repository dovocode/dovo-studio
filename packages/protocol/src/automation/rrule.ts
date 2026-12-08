import { CronDate } from 'cron-parser'
import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

export function isRruleSchedule(raw: string): boolean {
  const trimmed = raw.trim()
  return (
    /^RRULE:/i.test(trimmed) || /(?:^|;)FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/i.test(trimmed)
  )
}

export function normalizeRrule(raw: string): string {
  const parsed = parseRrule(raw)
  const parts = [`FREQ=${parsed.freq}`, `INTERVAL=${parsed.interval}`]
  if (parsed.byDay?.length) {
    const rev = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
    parts.push(`BYDAY=${parsed.byDay.map((d) => `${d.ordinal ?? ''}${rev[d.weekday]}`).join(',')}`)
  }
  if (parsed.byMonthDay?.length) parts.push(`BYMONTHDAY=${parsed.byMonthDay.join(',')}`)
  parts.push(`BYHOUR=${parsed.byHour}`, `BYMINUTE=${parsed.byMinute}`)
  return parts.join(';')
}

export const rruleFreqSchema = Schema.Literals(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'])
export type RruleFreq = Schema.Schema.Type<typeof rruleFreqSchema>

export const rruleTriggerSchema = mutableStruct({
  rrule: maxValue(minValue(Schema.String, 1), 400),
  timezone: maxValue(minValue(Schema.String, 1), 100),
})
export type RruleTrigger = Schema.Schema.Type<typeof rruleTriggerSchema>

const WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
}

export interface ParsedRrule {
  freq: RruleFreq
  interval: number
  byDay?: { ordinal?: number; weekday: number }[]
  byMonthDay?: number[]
  byHour: number
  byMinute: number
}

/** Parse a safe deterministic subset of RFC 5545 RRULE (e.g. `FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0`). */
export function parseRrule(raw: string): ParsedRrule {
  const clean = raw.trim().replace(/^RRULE:/i, '')
  const map = new Map<string, string>()
  for (const part of clean.split(';')) {
    if (!part.trim()) continue
    const eq = part.indexOf('=')
    if (eq <= 0) throw new Error(`Invalid RRULE segment: ${part}`)
    map.set(
      part.slice(0, eq).trim().toUpperCase(),
      part
        .slice(eq + 1)
        .trim()
        .toUpperCase(),
    )
  }

  const freq = map.get('FREQ') as RruleFreq | undefined
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
    throw new Error('RRULE requires FREQ=DAILY|WEEKLY|MONTHLY|YEARLY.')
  }
  const interval = map.has('INTERVAL') ? Number(map.get('INTERVAL')) : 1
  if (!Number.isInteger(interval) || interval < 1 || interval > 366) {
    throw new Error('RRULE INTERVAL must be an integer between 1 and 366.')
  }
  const byHour = map.has('BYHOUR') ? Number(map.get('BYHOUR')) : 9
  const byMinute = map.has('BYMINUTE') ? Number(map.get('BYMINUTE')) : 0
  if (!Number.isInteger(byHour) || byHour < 0 || byHour > 23)
    throw new Error('Invalid RRULE BYHOUR.')
  if (!Number.isInteger(byMinute) || byMinute < 0 || byMinute > 59) {
    throw new Error('Invalid RRULE BYMINUTE.')
  }

  let byDay: ParsedRrule['byDay']
  if (map.has('BYDAY')) {
    byDay = map
      .get('BYDAY')!
      .split(',')
      .map((token) => {
        const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token.trim())
        if (!m) throw new Error(`Invalid BYDAY token: ${token}`)
        const ordinal = m[1] ? Number(m[1]) : undefined
        if (ordinal !== undefined && (ordinal === 0 || ordinal < -5 || ordinal > 5)) {
          throw new Error(`Invalid BYDAY ordinal: ${token}`)
        }
        return { ordinal, weekday: WEEKDAY_MAP[m[2]!]! }
      })
  }

  let byMonthDay: number[] | undefined
  if (map.has('BYMONTHDAY')) {
    byMonthDay = map
      .get('BYMONTHDAY')!
      .split(',')
      .map((t) => {
        const n = Number(t.trim())
        if (!Number.isInteger(n) || n === 0 || n < -31 || n > 31) {
          throw new Error(`Invalid BYMONTHDAY value: ${t}`)
        }
        return n
      })
  }

  return { freq, interval, byDay, byMonthDay, byHour, byMinute }
}

function daysInMonthUtc(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
}

function matchesOrdinalWeekday(date: Date, spec: { ordinal?: number; weekday: number }): boolean {
  if (date.getUTCDay() !== spec.weekday) return false
  if (spec.ordinal === undefined) return true
  const day = date.getUTCDate()
  if (spec.ordinal > 0) {
    return Math.ceil(day / 7) === spec.ordinal
  }
  const totalDays = daysInMonthUtc(date.getUTCFullYear(), date.getUTCMonth())
  const fromEnd = Math.floor((totalDays - day) / 7) + 1
  return fromEnd === Math.abs(spec.ordinal)
}

/** Compute the next UTC ISO timestamp strictly after `after` matching the parsed RRULE.
 * When an IANA `timezone` is supplied, BYHOUR/BYMINUTE and calendar days are evaluated in that zone. */
export function nextRruleOccurrence(
  rawRule: string,
  after: Date = new Date(),
  timezone?: string,
): string {
  const rule = parseRrule(rawRule)
  const useTz = Boolean(timezone && timezone.trim() && timezone.trim().toUpperCase() !== 'UTC')
  if (useTz) {
    const tz = timezone!.trim()
    new Intl.DateTimeFormat('en', { timeZone: tz })
    const startLocal = new CronDate(after, tz)
    const pad = (n: number) => String(n).padStart(2, '0')
    const baseUtc = new Date(
      Date.UTC(startLocal.getFullYear(), startLocal.getMonth(), startLocal.getDate(), 12, 0, 0),
    )
    for (let i = 0; i < 366 * 5; i++) {
      const candidateDay = new Date(baseUtc.getTime() + i * 86_400_000)
      const dayMatches =
        (!rule.byDay || rule.byDay.some((spec) => matchesOrdinalWeekday(candidateDay, spec))) &&
        (!rule.byMonthDay ||
          rule.byMonthDay.some((md) =>
            md > 0
              ? candidateDay.getUTCDate() === md
              : candidateDay.getUTCDate() ===
                daysInMonthUtc(candidateDay.getUTCFullYear(), candidateDay.getUTCMonth()) + 1 + md,
          ))
      if (!dayMatches) continue
      const wall = `${String(candidateDay.getUTCFullYear()).padStart(4, '0')}-${pad(candidateDay.getUTCMonth() + 1)}-${pad(candidateDay.getUTCDate())}T${pad(rule.byHour)}:${pad(rule.byMinute)}:00`
      const zoned = new CronDate(wall, tz)
      if (zoned.getTime() > after.getTime()) {
        return new Date(zoned.getTime()).toISOString()
      }
    }
    throw new Error(`No occurrence found within 5 years for RRULE: ${rawRule}`)
  }

  const cursor = new Date(
    Date.UTC(
      after.getUTCFullYear(),
      after.getUTCMonth(),
      after.getUTCDate(),
      rule.byHour,
      rule.byMinute,
      0,
      0,
    ),
  )
  if (cursor.getTime() <= after.getTime()) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  // Scan up to 5 years of calendar days for deterministic match.
  for (let i = 0; i < 366 * 5; i++) {
    const dayMatches =
      (!rule.byDay || rule.byDay.some((spec) => matchesOrdinalWeekday(cursor, spec))) &&
      (!rule.byMonthDay ||
        rule.byMonthDay.some((md) =>
          md > 0
            ? cursor.getUTCDate() === md
            : cursor.getUTCDate() ===
              daysInMonthUtc(cursor.getUTCFullYear(), cursor.getUTCMonth()) + 1 + md,
        ))

    if (dayMatches && cursor.getTime() > after.getTime()) {
      return cursor.toISOString()
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  throw new Error(`No occurrence found within 5 years for RRULE: ${rawRule}`)
}
