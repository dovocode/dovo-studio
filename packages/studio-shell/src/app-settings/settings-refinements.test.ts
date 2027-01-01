import { describe, expect, it } from 'vite-plus/test'
import type { CapabilityLease, TaskSnoozeSchedule } from '@dovo/protocol'
import type { UsageRow } from '@dovo/studio-core'
import type { ImportedCodeTheme } from '@dovo/studio-core/code-themes'
import {
  clampReadAloudPitch,
  clampReadAloudRate,
  evaluatePaceBurnAlert,
  filterBundleThemes,
  filterCapabilityLeases,
  formatSnoozePresetPreview,
  normalizeAudioLevel,
  resolveSnoozePresetDate,
  sortScorecardRows,
  sortUsageRows,
  usageRowsToCsv,
  usageRowsToJson,
} from './settings-refinements'
import {
  autoFixSkinPaletteContrast,
  evaluateSkinPaletteContrast,
  wcagContrastRatio,
} from './skin-contrast'

const sampleRow = (partial: Partial<UsageRow> & Pick<UsageRow, 'key' | 'label'>): UsageRow => ({
  turns: 1,
  failed: 0,
  durationMs: 1000,
  tokens: 100,
  tokenTurns: 1,
  input: 60,
  output: 40,
  cacheRead: 0,
  cacheWrite: 0,
  estimatedCostUsd: 0.01,
  pricedTurns: 1,
  ...partial,
})

describe('settings refinements (#71 to #80)', () => {
  it('sorts usage rows and exports escaped CSV and JSON (#71)', () => {
    const rows = [
      sampleRow({
        key: 'b',
        label: 'Beta, "pro"',
        turns: 4,
        durationMs: 2000,
        tokens: 500,
        estimatedCostUsd: 0.25,
      }),
      sampleRow({
        key: 'a',
        label: 'Alpha',
        turns: 12,
        durationMs: 500,
        tokens: 200,
        estimatedCostUsd: 0.05,
      }),
    ]
    expect(sortUsageRows(rows, 'turns', 'desc').map((r) => r.key)).toEqual(['a', 'b'])
    expect(sortUsageRows(rows, 'label', 'asc').map((r) => r.key)).toEqual(['a', 'b'])
    expect(sortUsageRows(rows, 'estimatedCostUsd', 'desc').map((r) => r.key)).toEqual(['b', 'a'])

    const csv = usageRowsToCsv(rows)
    expect(csv.split('\n')).toHaveLength(3)
    expect(csv).toContain('"Beta, ""pro"""')

    const parsed = JSON.parse(usageRowsToJson(rows)) as Array<{
      key: string
      estimatedCostUsd: number
    }>
    expect(parsed[0]).toMatchObject({ key: 'b', estimatedCostUsd: 0.25 })

    const scorecard = sortScorecardRows(
      [
        { provider: 'openai', model: 'gpt-5', runs: 3, totalCostUsd: 1.5, avgTokens: 900 },
        { provider: 'anthropic', model: 'claude', runs: 10, totalCostUsd: 0.4, avgTokens: 400 },
      ],
      'runs',
      'desc',
    )
    expect(scorecard[0]?.model).toBe('claude')
  })

  it('clamps read-aloud rate and pitch and normalizes audio levels (#73, #74)', () => {
    expect(clampReadAloudRate(3)).toBe(2)
    expect(clampReadAloudRate(0.2)).toBe(0.75)
    expect(clampReadAloudPitch(0.1)).toBe(0.75)
    expect(clampReadAloudPitch(1.8)).toBe(1.5)

    const silent = new Uint8Array(16).fill(128)
    const loud = new Uint8Array([0, 255, 0, 255])
    expect(normalizeAudioLevel(silent)).toBe(0)
    expect(normalizeAudioLevel(loud)).toBe(100)
  })

  it('auto-fixes failing Skin Studio contrast pairs to at least WCAG AA (#75)', () => {
    const lowContrastDark = {
      accent: '#1c2028',
      secondary: '#242933',
      surfaceTint: '#11141a',
      border: '#20242c',
      particle: '#30343c',
      rim: '#262b33',
      background: '#111318',
      foreground: '#262a33',
      mutedForeground: '#1e222a',
      action: '#1b1f26',
      actionForeground: '#22262e',
    }
    const before = evaluateSkinPaletteContrast(lowContrastDark, 'dark')
    expect(before.some((check) => check.ratio < 4.5)).toBe(true)

    const fixed = autoFixSkinPaletteContrast(lowContrastDark, 'dark', 4.5)
    const after = evaluateSkinPaletteContrast(fixed, 'dark')
    for (const check of after) {
      expect(check.ratio).toBeGreaterThanOrEqual(4.5)
    }
    expect(wcagContrastRatio(fixed.foreground!, fixed.background!)).toBeGreaterThanOrEqual(4.5)
  })

  it('filters code theme bundle variants by polarity (#77)', () => {
    const themes = [
      { name: 'one-dark', label: 'One Dark', type: 'dark' },
      { name: 'one-light', label: 'One Light', type: 'light' },
    ] as unknown as ImportedCodeTheme[]
    expect(filterBundleThemes(themes, 'all')).toHaveLength(2)
    expect(filterBundleThemes(themes, 'dark').map((t) => t.name)).toEqual(['one-dark'])
    expect(filterBundleThemes(themes, 'light').map((t) => t.name)).toEqual(['one-light'])
  })

  it('resolves snooze calendar shortcuts to deterministic local dates (#78)', () => {
    const schedule: TaskSnoozeSchedule = {
      morningTime: '09:00',
      eveningTime: '18:00',
      weekStartsOn: 1,
      presets: ['later-today', 'tomorrow-morning', 'tomorrow-evening', 'next-week'],
    }
    // Wednesday 2026-04-08 10:30 local time
    const morningNow = new Date(2026, 3, 8, 10, 30, 0, 0)
    const laterToday = resolveSnoozePresetDate('later-today', schedule, morningNow)
    expect(laterToday.passedCutoffToday).toBe(false)
    expect(laterToday.date.getDate()).toBe(8)
    expect(laterToday.date.getHours()).toBe(18)

    const nextWeek = resolveSnoozePresetDate('next-week', schedule, morningNow)
    expect(nextWeek.date.getDay()).toBe(1) // Monday
    expect(nextWeek.date.getDate()).toBe(13)
    expect(nextWeek.date.getHours()).toBe(9)

    // After evening cutoff
    const lateNow = new Date(2026, 3, 8, 20, 0, 0, 0)
    const pastCutoff = formatSnoozePresetPreview('later-today', schedule, lateNow)
    expect(pastCutoff).toContain('past evening cutoff today')
  })

  it('filters active vs all capability leases and flags quota pace burn alerts (#79, #80)', () => {
    const now = Date.parse('2026-05-01T12:00:00.000Z')
    const leases = [
      { id: 'active', label: 'Active', expiresAt: '2026-05-01T13:00:00.000Z' },
      { id: 'expired', label: 'Expired', expiresAt: '2026-05-01T11:00:00.000Z' },
      {
        id: 'revoked',
        label: 'Revoked',
        expiresAt: '2026-05-01T14:00:00.000Z',
        revokedAt: '2026-05-01T11:30:00.000Z',
      },
    ] as unknown as CapabilityLease[]
    expect(filterCapabilityLeases(leases, 'active', now).map((l) => l.id)).toEqual(['active'])
    expect(filterCapabilityLeases(leases, 'all', now)).toHaveLength(3)

    expect(evaluatePaceBurnAlert(70, 40, 25)).toEqual({ aheadPercent: 30, isHot: true })
    expect(evaluatePaceBurnAlert(55, 40, 25)).toEqual({ aheadPercent: 15, isHot: false })
    expect(evaluatePaceBurnAlert(95, 20, 0)).toEqual({ aheadPercent: 75, isHot: false })
  })
})
