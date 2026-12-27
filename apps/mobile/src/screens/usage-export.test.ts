import { describe, expect, it } from 'vite-plus/test'
import { formatUsageHistoryCsv, formatUsageHistoryJson } from './usage-export-format'

describe('mobile usage history export (#97)', () => {
  const sampleRows = [
    {
      key: 'claude\u0000claude-sonnet',
      label: 'Claude, "Sonnet"',
      input: 1200,
      output: 450,
      cacheRead: 300,
      cacheWrite: 100,
      estimatedCostUsd: 0.015,
    },
  ] as unknown as Parameters<typeof formatUsageHistoryCsv>[0]

  it('escapes CSV values cleanly and preserves headers', () => {
    const csv = formatUsageHistoryCsv(sampleRows)
    expect(csv.split('\n')[0]).toBe(
      'key,label,inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,costUsd',
    )
    expect(csv).not.toContain('\u0000')
    expect(csv.split('\n')[1]).toMatch(/^claude\/claude-sonnet,/)
    expect(csv).toContain('"Claude, ""Sonnet""",1200,450,300,100,0.015')
  })

  it('emits valid JSON containing rows and computer identifiers', () => {
    const parsed = JSON.parse(formatUsageHistoryJson(sampleRows, { mac: {} as never })) as {
      rows: unknown[]
      computers: string[]
    }
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.computers).toEqual(['mac'])
  })
})
