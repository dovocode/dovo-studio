import { describe, expect, test } from 'vite-plus/test'
import { formatStudioMarkdown } from './markdown-studio-links'

const studioItems = [
  {
    reference: 'studio:mac-studio:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227',
    label: 'Fix [API] tunnel',
  },
  {
    reference: 'studio:mac-studio:browser:desktop:tab-1',
    label: 'Medium — Stories',
  },
]

describe('formatStudioMarkdown', () => {
  test('turns inline @studio: and studio: references into resolved Markdown links', () => {
    const input =
      'Checked @studio:mac-studio:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227 and studio:mac-studio:browser:desktop:tab-1.'
    expect(formatStudioMarkdown(input, studioItems)).toBe(
      'Checked [Fix \\[API\\] tunnel](studio:mac-studio:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227) and [Medium — Stories](studio:mac-studio:browser:desktop:tab-1).',
    )
  })

  test('preserves inline code, existing links, and unrelated @file tokens', () => {
    const input =
      'Keep `studio:mac-studio:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227`, [@Custom](studio:mac-studio:thread:2e854a49-4cc2-4a5a-97d8-f40b971dc227), and @src/app.ts intact.'
    expect(formatStudioMarkdown(input, studioItems)).toBe(input)
  })

  test('skips an incomplete studio reference at the end while streaming', () => {
    const input = 'Opening @studio:mac-studio:thread:2e85'
    expect(formatStudioMarkdown(input, studioItems, true)).toBe(input)
    expect(formatStudioMarkdown(input, studioItems, false)).toBe(
      'Opening [Thread · 2e85](studio:mac-studio:thread:2e85)',
    )
  })

  test('turns saved and @runtime: handoff mentions into runtime links while leaving prose runtime tags alone', () => {
    const input =
      'Hand off to @Mac Studio (`runtime:mac-studio`) or @runtime:mac-studio (Docker runtime:latest stays plain).'
    expect(
      formatStudioMarkdown(input, [
        ...studioItems,
        { reference: 'runtime:mac-studio', label: 'Mac Studio' },
      ]),
    ).toBe(
      'Hand off to [Mac Studio](runtime:mac-studio) or [Mac Studio](runtime:mac-studio) (Docker runtime:latest stays plain).',
    )
  })
})
