import { describe, expect, it } from 'vite-plus/test'
import {
  classifyClip,
  clipSummaryTitle,
  clipTimeGroup,
  formatClipLabel,
  formatClipSize,
  formatRelativeTime,
  generateLauncherValue,
} from './launcher-clipboard-helpers'

describe('launcher-clipboard-helpers', () => {
  it('classifies colors, urls, json, code, and plain text accurately', () => {
    expect(classifyClip('#3b82f6')).toMatchObject({ kind: 'color', color: '#3b82f6' })
    expect(classifyClip('oklch(0.7 0.15 240)')).toMatchObject({
      kind: 'color',
      color: 'oklch(0.7 0.15 240)',
    })
    expect(classifyClip('https://github.com/dovo/studio')).toMatchObject({
      kind: 'url',
      hostname: 'github.com',
    })
    expect(classifyClip('{"a":1,"b":[2]}')).toMatchObject({
      kind: 'json',
      prettyJson: '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}',
    })
    expect(classifyClip('const total = (a: number) => {\n  return a + 1\n}')).toMatchObject({
      kind: 'code',
      lines: 3,
    })
    expect(classifyClip('Buy oat milk')).toMatchObject({
      kind: 'text',
      words: 3,
      lines: 1,
    })
  })

  it('formats clip labels, summaries, sizes, and time groups cleanly', () => {
    expect(formatClipLabel('json')).toBe('JSON')
    expect(formatClipLabel('url')).toBe('URL')
    expect(formatClipLabel('code')).toBe('Code')
    expect(formatClipLabel('color')).toBe('Color')
    expect(formatClipLabel('text')).toBe('Text')

    expect(clipSummaryTitle('  export  function\n  run() {\n    return 1\n  }  ')).toBe(
      'export function run() { return 1 }',
    )
    expect(clipSummaryTitle('   ')).toBe('   ')

    expect(formatClipSize({ chars: 1, words: 1, lines: 1 })).toBe('1 char · 1 word')
    expect(formatClipSize({ chars: 107, words: 1, lines: 1 })).toBe('107 chars · 1 word')
    expect(formatClipSize({ chars: 140, words: 18, lines: 4 })).toBe(
      '140 chars · 18 words · 4 lines',
    )

    const now = new Date(2026, 11, 15, 13, 0, 0).getTime()
    expect(clipTimeGroup(now - 3 * 86400_000, true, now)).toBe('Pinned')
    expect(clipTimeGroup(now - 2 * 3600_000, false, now)).toBe('Today')
    expect(clipTimeGroup(new Date(2026, 11, 14, 18, 0, 0).getTime(), false, now)).toBe('Yesterday')
    expect(clipTimeGroup(new Date(2026, 11, 12, 10, 0, 0).getTime(), false, now)).toBe('Earlier')
  })

  it('formats relative timestamps cleanly', () => {
    const now = Date.UTC(2026, 11, 14, 14, 0, 0)
    expect(formatRelativeTime(now - 10_000, now)).toBe('Just now')
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago')
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3h ago')
    expect(formatRelativeTime(now - 26 * 3600_000, now)).toBe('Yesterday')
    expect(formatRelativeTime(now - 4 * 86400_000, now)).toBe('4d ago')
  })

  it('generates valid uuids, passwords, and iso timestamps', () => {
    expect(generateLauncherValue('uuid')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )
    expect(generateLauncherValue('password')).toHaveLength(24)
    expect(generateLauncherValue('timestamp', Date.UTC(2026, 11, 14, 14, 0, 0))).toBe(
      '2026-12-14T14:00:00.000Z',
    )
  })
})
