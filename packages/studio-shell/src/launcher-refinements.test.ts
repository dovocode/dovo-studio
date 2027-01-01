import { describe, expect, it } from 'vite-plus/test'
import {
  applyQuickClipTransform,
  computeCropPixelDimensions,
  formatAllWorldClocksSummary,
  formatClipRemainingTtl,
  formatJsonTool,
  generateBulkIds,
  nextPomodoroStage,
  parseEpochOrIsoInput,
  parseNotesBackup,
  serializeNotesBackupJson,
  sortLauncherNotes,
} from './launcher-refinements'

describe('launcher-refinements', () => {
  it('applies quick non-destructive clipboard transforms', () => {
    expect(applyQuickClipTransform('  hello\n   world  ', 'trim-single-line')).toEqual({
      ok: true,
      value: 'hello world',
    })
    expect(applyQuickClipTransform('\u001b[31mError\u001b[0m: boom', 'strip-ansi')).toEqual({
      ok: true,
      value: 'Error: boom',
    })
    expect(applyQuickClipTransform('{"a":1}', 'pretty-json')).toEqual({
      ok: true,
      value: '{\n  "a": 1\n}',
    })
    expect(applyQuickClipTransform('hello%20world', 'url-decode')).toEqual({
      ok: true,
      value: 'hello world',
    })
    expect(applyQuickClipTransform('my_cool-feature name', 'camel-case')).toEqual({
      ok: true,
      value: 'myCoolFeatureName',
    })
    expect(applyQuickClipTransform('myCoolFeatureName', 'snake-case')).toEqual({
      ok: true,
      value: 'my_cool_feature_name',
    })
  })

  it('formats remaining clip TTL and sorts/imports launcher notes', () => {
    const now = Date.parse('2026-01-01T12:00:00Z')
    expect(formatClipRemainingTtl({ created: now - 30 * 60_000, shared: true }, now)).toBe(
      '23h 30m TTL',
    )
    expect(
      formatClipRemainingTtl(
        { created: now - 10 * 60_000, shared: false, autoExpireMinutes: 60 },
        now,
      ),
    ).toBe('50m TTL')

    const sorted = sortLauncherNotes([
      { id: '1', updatedAt: 200 },
      { id: '2', updatedAt: 100, pinned: true },
    ])
    expect(sorted.map((n) => n.id)).toEqual(['2', '1'])

    const json = serializeNotesBackupJson([
      { id: 'n1', title: 'Standup', text: 'Done', updatedAt: 123, pinned: true },
    ])
    const imported = parseNotesBackup(json, () => 'gen-1')
    expect(imported).toHaveLength(1)
    expect(imported[0]?.pinned).toBe(true)

    const importedMd = parseNotesBackup('# Bug Report\nSteps here', () => 'gen-2')
    expect(importedMd[0]?.title).toBe('Bug Report')
    expect(importedMd[0]?.text).toBe('Steps here')
  })

  it('advances Pomodoro stages and formats world clock summary', () => {
    expect(nextPomodoroStage('focus', 0)).toEqual({
      phase: 'short-break',
      minutes: 5,
      label: 'Short Break (Round 1)',
      completedFocusRounds: 1,
    })
    expect(nextPomodoroStage('focus', 3)).toEqual({
      phase: 'long-break',
      minutes: 15,
      label: 'Long Break (Round 4)',
      completedFocusRounds: 4,
    })
    expect(nextPomodoroStage('short-break', 1)).toEqual({
      phase: 'focus',
      minutes: 25,
      label: 'Focus · Round 2',
      completedFocusRounds: 1,
    })

    const summary = formatAllWorldClocksSummary(
      [{ label: 'UTC', timeZone: 'UTC' }],
      new Date('2026-01-01T15:30:00Z'),
      false,
      '+2h',
    )
    expect(summary).toContain('World Clocks (+2h)')
    expect(summary).toContain('UTC: 15:30')
  })

  it('parses timestamps, generates local IDs, formats JSON, and computes crop pixels', () => {
    const sec = parseEpochOrIsoInput('1704067200', 1704067200_000)
    expect(sec?.detectedKind).toBe('unix-seconds')
    expect(sec?.isoUtc).toBe('2024-01-01T00:00:00.000Z')

    const ms = parseEpochOrIsoInput('1704067200000', 1704067200_000)
    expect(ms?.detectedKind).toBe('unix-ms')

    const iso = parseEpochOrIsoInput('2024-01-01T00:00:00Z', 1704067200_000)
    expect(iso?.epochSeconds).toBe(1704067200)

    const uuids = generateBulkIds('uuid', 3)
    expect(uuids).toHaveLength(3)
    expect(uuids[0]).toMatch(/^[0-9a-f-]{36}$/i)

    const ulids = generateBulkIds('ulid', 2)
    expect(ulids[0]).toHaveLength(26)

    const sortedJson = formatJsonTool('{"b":1,"a":{"d":2,"c":3}}', {
      action: 'minify',
      sortKeys: true,
    })
    expect(sortedJson).toEqual({ ok: true, output: '{"a":{"c":3,"d":2},"b":1}' })

    expect(formatJsonTool('hello\nworld', { action: 'escape' })).toEqual({
      ok: true,
      output: '"hello\\nworld"',
    })
    expect(formatJsonTool('"hello\\nworld"', { action: 'unescape' })).toEqual({
      ok: true,
      output: 'hello\nworld',
    })

    expect(computeCropPixelDimensions({ w: 0.5, h: 0.25 }, 1920, 1080)).toEqual({
      width: 960,
      height: 270,
    })
  })
})
