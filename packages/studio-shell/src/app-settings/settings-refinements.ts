import {
  taskSnoozeCalendarPresets,
  type CapabilityLease,
  type TaskSnoozeSchedule,
} from '@dovo/protocol'
import type { UsageRow } from '@dovo/studio-core'
import type { ImportedCodeTheme } from '@dovo/studio-core/code-themes'

export type SortDirection = 'asc' | 'desc'
export type UsageSortKey = 'label' | 'turns' | 'durationMs' | 'tokens' | 'estimatedCostUsd'
export type ScorecardSortKey = 'model' | 'runs' | 'avgTokens' | 'totalCostUsd'

export interface ModelScorecardEntry {
  readonly provider: string
  readonly model: string
  readonly runs: number
  readonly totalCostUsd: number
  readonly avgTokens?: number
}

export function sortUsageRows(
  rows: readonly UsageRow[],
  key: UsageSortKey,
  direction: SortDirection,
): UsageRow[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (key === 'label') return a.label.localeCompare(b.label) * factor
    const diff = (a[key] - b[key]) * factor
    return diff !== 0 ? diff : a.label.localeCompare(b.label)
  })
}

export function sortScorecardRows<T extends ModelScorecardEntry>(
  rows: readonly T[],
  key: ScorecardSortKey,
  direction: SortDirection,
): T[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (key === 'model') {
      return `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`) * factor
    }
    const aVal = key === 'avgTokens' ? (a.avgTokens ?? 0) : a[key]
    const bVal = key === 'avgTokens' ? (b.avgTokens ?? 0) : b[key]
    const diff = (aVal - bVal) * factor
    return diff !== 0 ? diff : `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`)
  })
}

function csvCell(value: string | number | undefined): string {
  const text = value === undefined ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function usageRowsToCsv(rows: readonly UsageRow[]): string {
  const header = [
    'Name',
    'Detail',
    'Turns',
    'Failed',
    'DurationMs',
    'Tokens',
    'TokenTurns',
    'EstimatedCostUsd',
    'PricedTurns',
  ]
  const lines = rows.map((row) =>
    [
      row.label,
      row.detail ?? '',
      row.turns,
      row.failed,
      row.durationMs,
      row.tokens,
      row.tokenTurns,
      row.estimatedCostUsd.toFixed(6),
      row.pricedTurns,
    ]
      .map(csvCell)
      .join(','),
  )
  return [header.join(','), ...lines].join('\n')
}

export function usageRowsToJson(rows: readonly UsageRow[]): string {
  return JSON.stringify(
    rows.map((row) => ({
      key: row.key,
      label: row.label,
      detail: row.detail ?? null,
      turns: row.turns,
      failed: row.failed,
      durationMs: row.durationMs,
      tokens: row.tokens,
      tokenTurns: row.tokenTurns,
      estimatedCostUsd: Number(row.estimatedCostUsd.toFixed(6)),
      pricedTurns: row.pricedTurns,
    })),
    null,
    2,
  )
}

export const SPEND_LIMIT_PRESETS = [2, 5, 10, 25, 50] as const

export const READ_ALOUD_RATE_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const

export interface ReadAloudTuning {
  readonly rate: number
  readonly pitch: number
  readonly customPhrase: string
}

const READ_ALOUD_TUNING_KEY = 'dovo.readAloud.tuning.v1'

export function clampReadAloudRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1
  return Math.round(Math.min(2, Math.max(0.75, rate)) * 100) / 100
}

export function clampReadAloudPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return 1
  return Math.round(Math.min(1.5, Math.max(0.75, pitch)) * 100) / 100
}

export function loadReadAloudTuning(): ReadAloudTuning {
  const fallback: ReadAloudTuning = { rate: 1, pitch: 1, customPhrase: '' }
  try {
    if (typeof localStorage === 'undefined') return fallback
    const raw = localStorage.getItem(READ_ALOUD_TUNING_KEY)
    if (!raw) return fallback
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return fallback
    const record = parsed as Record<string, unknown>
    return {
      rate: typeof record.rate === 'number' ? clampReadAloudRate(record.rate) : 1,
      pitch: typeof record.pitch === 'number' ? clampReadAloudPitch(record.pitch) : 1,
      customPhrase:
        typeof record.customPhrase === 'string' ? record.customPhrase.slice(0, 300) : '',
    }
  } catch {
    return fallback
  }
}

export function saveReadAloudTuning(next: ReadAloudTuning): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(
      READ_ALOUD_TUNING_KEY,
      JSON.stringify({
        rate: clampReadAloudRate(next.rate),
        pitch: clampReadAloudPitch(next.pitch),
        customPhrase: next.customPhrase.slice(0, 300),
      }),
    )
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export const DICTATION_SANDBOX_SAMPLE_PHRASE =
  'Ship the release notes and check staging logs before noon.'

/** Compute normalized 0..100 audio input level from time-domain PCM bytes (centered at 128). */
export function normalizeAudioLevel(samples: Uint8Array): number {
  if (samples.length === 0) return 0
  let sumSquares = 0
  for (let index = 0; index < samples.length; index++) {
    const centered = (samples[index]! - 128) / 128
    sumSquares += centered * centered
  }
  const rms = Math.sqrt(sumSquares / samples.length)
  return Math.min(100, Math.round(rms * 240))
}

export type CodeThemePolarityFilter = 'all' | 'dark' | 'light'
export type CodeThemePreviewSnippet = 'typescript' | 'diff' | 'json' | 'shell'

export function filterBundleThemes(
  themes: readonly ImportedCodeTheme[],
  polarity: CodeThemePolarityFilter,
): readonly ImportedCodeTheme[] {
  if (polarity === 'all') return themes
  return themes.filter((theme) => theme.type === polarity)
}

export type SnoozePresetId = (typeof taskSnoozeCalendarPresets)[number][0]

export function resolveSnoozePresetDate(
  preset: SnoozePresetId,
  schedule: TaskSnoozeSchedule,
  now: Date = new Date(),
): { readonly date: Date; readonly passedCutoffToday: boolean } {
  const evening = preset === 'later-today' || preset === 'tomorrow-evening'
  const clock = evening ? schedule.eveningTime : schedule.morningTime
  const [rawHours = 9, rawMinutes = 0] = clock.split(':').map(Number)
  const hours = Number.isFinite(rawHours) ? rawHours : 9
  const minutes = Number.isFinite(rawMinutes) ? rawMinutes : 0

  const target = new Date(now.getTime())
  if (preset === 'next-week') {
    const delta = (schedule.weekStartsOn - target.getDay() + 7) % 7 || 7
    target.setDate(target.getDate() + delta)
  } else if (preset !== 'later-today') {
    target.setDate(target.getDate() + 1)
  }
  target.setHours(hours, minutes, 0, 0)

  let passedCutoffToday = false
  if (target <= now) {
    passedCutoffToday = preset === 'later-today'
    target.setDate(target.getDate() + 1)
  }
  return { date: target, passedCutoffToday }
}

export function formatSnoozePresetPreview(
  preset: SnoozePresetId,
  schedule: TaskSnoozeSchedule,
  now: Date = new Date(),
): string {
  const { date, passedCutoffToday } = resolveSnoozePresetDate(preset, schedule, now)
  const formatted = date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return passedCutoffToday ? `${formatted} (past evening cutoff today)` : formatted
}

export type LeaseFilterMode = 'active' | 'all'

export function filterCapabilityLeases(
  leases: readonly CapabilityLease[],
  mode: LeaseFilterMode,
  nowMs: number,
): CapabilityLease[] {
  if (mode === 'all') return [...leases]
  return leases.filter((lease) => !lease.revokedAt && Date.parse(lease.expiresAt) > nowMs)
}

export function jumpToGovernanceSection(id: string): boolean {
  if (typeof document === 'undefined') return false
  const target = document.getElementById(id)
  if (!target) return false
  if (target instanceof HTMLDetailsElement) {
    target.open = true
  } else {
    const enclosing = target.closest('details')
    if (enclosing instanceof HTMLDetailsElement) enclosing.open = true
  }
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return true
}

export const PACE_ALERT_THRESHOLDS = [0, 15, 25, 40] as const
export type PaceAlertThreshold = (typeof PACE_ALERT_THRESHOLDS)[number]

const PACE_ALERT_THRESHOLD_KEY = 'dovo.usage.paceAlertThreshold.v1'

export function loadPaceAlertThreshold(): PaceAlertThreshold {
  try {
    if (typeof localStorage === 'undefined') return 0
    const raw = Number(localStorage.getItem(PACE_ALERT_THRESHOLD_KEY))
    return PACE_ALERT_THRESHOLDS.includes(raw as PaceAlertThreshold)
      ? (raw as PaceAlertThreshold)
      : 0
  } catch {
    return 0
  }
}

export function savePaceAlertThreshold(threshold: PaceAlertThreshold): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(PACE_ALERT_THRESHOLD_KEY, String(threshold))
  } catch {
    // Ignore storage errors.
  }
}

export function evaluatePaceBurnAlert(
  usedPercent: number,
  elapsedPercent: number,
  threshold: PaceAlertThreshold,
): { readonly aheadPercent: number; readonly isHot: boolean } {
  const aheadPercent = Math.round(usedPercent - elapsedPercent)
  return {
    aheadPercent,
    isHot: threshold > 0 && aheadPercent >= threshold,
  }
}
