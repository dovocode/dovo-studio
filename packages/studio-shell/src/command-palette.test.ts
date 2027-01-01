import { describe, expect, it } from 'vite-plus/test'
import { parsePaletteQuery } from './command-palette-query'
import { systemNotificationAllowed } from './notification-filter'

describe('command palette query parsing', () => {
  it('parses entity scope prefixes and structured status filters', () => {
    expect(parsePaletteQuery('pr: 42 auth')).toEqual({
      scope: 'pr',
      statusFilter: undefined,
      terms: '42 auth',
    })
    expect(parsePaletteQuery('issue: crash')).toEqual({
      scope: 'issue',
      statusFilter: undefined,
      terms: 'crash',
    })
    expect(parsePaletteQuery('artifact: report')).toEqual({
      scope: 'artifact',
      statusFilter: undefined,
      terms: 'report',
    })
    expect(parsePaletteQuery('auto: nightly status:failed')).toEqual({
      scope: 'automation',
      statusFilter: 'failed',
      terms: 'nightly',
    })
    expect(parsePaletteQuery('setting: notifications')).toEqual({
      scope: 'setting',
      statusFilter: undefined,
      terms: 'notifications',
    })
  })
})

describe('systemNotificationAllowed quiet hours & project mute', () => {
  it('blocks notifications during quiet hours or for muted projects', () => {
    const basePrefs = {
      notifyInput: true,
      notifyDone: true,
      notifyAutomations: true,
      notifySkipFinishedTurns: false,
      notificationQuietHours: { enabled: true, startHour: 22, endHour: 8 },
      mutedProjectIds: ['repo-muted'],
    }
    expect(
      systemNotificationAllowed(
        { kind: 'done', automation: false, repositoryId: 'repo-ok' },
        basePrefs,
        new Date(2026, 0, 1, 23, 0),
      ),
    ).toBe(false)
    expect(
      systemNotificationAllowed(
        { kind: 'done', automation: false, repositoryId: 'repo-muted' },
        basePrefs,
        new Date(2026, 0, 1, 14, 0),
      ),
    ).toBe(false)
    expect(
      systemNotificationAllowed(
        { kind: 'done', automation: false, repositoryId: 'repo-ok' },
        basePrefs,
        new Date(2026, 0, 1, 14, 0),
      ),
    ).toBe(true)
  })
})
