import { describe, expect, it } from 'vite-plus/test'
import {
  defaultAppPreferences,
  exportAppPreferencesJson,
  importAppPreferencesJson,
  isNotificationMuted,
  modifiedPreferenceKeys,
} from './preferences'
import { formatUsageHistoryCsv, formatUsageHistoryJson } from './usage-export-format'

describe('notification quiet hours & project mute', () => {
  it('handles overnight wrap-around quiet hours and per-project mutes', () => {
    const prefs = {
      notificationQuietHours: { enabled: true, startHour: 22, endHour: 8 },
      mutedProjectIds: ['proj-noisy'],
    }
    expect(isNotificationMuted(prefs, { now: new Date(2026, 0, 1, 23, 15) })).toBe(true)
    expect(isNotificationMuted(prefs, { now: new Date(2026, 0, 1, 7, 30) })).toBe(true)
    expect(isNotificationMuted(prefs, { now: new Date(2026, 0, 1, 14, 0) })).toBe(false)
    expect(
      isNotificationMuted(prefs, { projectId: 'proj-noisy', now: new Date(2026, 0, 1, 14, 0) }),
    ).toBe(true)
    expect(
      isNotificationMuted(
        {
          notificationQuietHours: { enabled: false, startHour: 22, endHour: 8 },
          mutedProjectIds: [],
        },
        { now: new Date(2026, 0, 1, 23, 0) },
      ),
    ).toBe(false)
  })
})

describe('preferences export/import & diff detection', () => {
  it('exports valid JSON, flags modified keys, and rejects invalid JSON safely', () => {
    const json = exportAppPreferencesJson({ ...defaultAppPreferences, theme: 'light' })
    expect(JSON.parse(json).preferences.theme).toBe('light')
    expect(modifiedPreferenceKeys({ ...defaultAppPreferences, theme: 'light' })).toContain('theme')
    expect(importAppPreferencesJson('{not-json').ok).toBe(false)
  })
})

describe('shared usage export formatting', () => {
  it('formats RFC 4180 CSV and JSON consistently', () => {
    const rows = [
      {
        key: 'claude\u0000sonnet',
        label: 'Claude, "Sonnet"',
        turns: 3,
        failed: 0,
        durationMs: 4200,
        tokens: 1800,
        input: 1000,
        output: 500,
        cacheRead: 200,
        cacheWrite: 100,
        tokenTurns: 3,
        estimatedCostUsd: 0.042,
        pricedTurns: 3,
      },
    ]
    const csv = formatUsageHistoryCsv(rows)
    expect(csv).toContain(
      'key,label,inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,costUsd',
    )
    expect(csv).toContain('claude/sonnet,"Claude, ""Sonnet""",1000,500,200,100,0.042')
    const parsed = JSON.parse(formatUsageHistoryJson(rows, {}))
    expect(parsed.rows).toHaveLength(1)
  })
})
