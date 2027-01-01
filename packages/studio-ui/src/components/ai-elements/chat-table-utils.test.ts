import { createElement } from 'react'
import { describe, expect, it } from 'vite-plus/test'
import {
  compareTableCellValues,
  extractCodeLanguage,
  extractCodeNodeText,
  formatTableAsCsv,
  formatTableAsMarkdown,
} from './chat-table-utils'

describe('chat-table-utils (code blocks & table export/sort)', () => {
  it('extracts plain code text and language from nested React children', () => {
    const node = createElement(
      'code',
      { className: 'hljs language-typescript' },
      'const x = ',
      createElement('span', null, '42'),
    )
    expect(extractCodeNodeText(node)).toBe('const x = 42')
    expect(extractCodeLanguage(node)).toBe('typescript')
    expect(extractCodeLanguage('plain text')).toBeUndefined()
  })

  it('formats tables as Markdown with escaped pipes and balanced columns', () => {
    const markdown = formatTableAsMarkdown({
      headers: ['Name', 'Notes'],
      rows: [
        ['Alpha', 'a | b'],
        ['Beta', 'line1\nline2'],
      ],
    })
    expect(markdown.trimEnd()).toBe(
      ['| Name | Notes |', '| --- | --- |', '| Alpha | a \\| b |', '| Beta | line1 line2 |'].join(
        '\n',
      ),
    )
  })

  it('formats tables as RFC-4180 CSV with quoting for commas, quotes, and newlines', () => {
    const csv = formatTableAsCsv({
      headers: ['Metric', 'Value'],
      rows: [
        ['Latency, p99', '12.5ms'],
        ['Say "hi"', 'ok'],
      ],
    })
    expect(csv.trimEnd()).toBe(
      ['Metric,Value', '"Latency, p99",12.5ms', '"Say ""hi""",ok'].join('\n'),
    )
  })

  it('compares numeric cells numerically and text cells case-insensitively', () => {
    expect(compareTableCellValues('$9.50', '$12.00')).toBeLessThan(0)
    expect(compareTableCellValues('1,200', '250')).toBeGreaterThan(0)
    expect(compareTableCellValues('42%', '42%')).toBe(0)
    expect(compareTableCellValues('alpha', 'Beta')).toBeLessThan(0)
  })
})
