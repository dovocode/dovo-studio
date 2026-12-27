import type { UsageHistoryResult, UsageRow } from '@dovo/protocol'

function escapeCsvCell(value: string | number | undefined): string {
  const str = value === undefined ? '' : String(value)
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`
  return str
}

/** Format usage history rows into a single RFC 4180 CSV document (#97). */
export function formatUsageHistoryCsv(rows: readonly UsageRow[]): string {
  const header = [
    'key',
    'label',
    'inputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheWriteTokens',
    'costUsd',
  ].join(',')
  const body = rows.map((row) =>
    [
      escapeCsvCell(row.key.replaceAll('\u0000', '/')),
      escapeCsvCell(row.label),
      escapeCsvCell(row.input),
      escapeCsvCell(row.output),
      escapeCsvCell(row.cacheRead),
      escapeCsvCell(row.cacheWrite),
      escapeCsvCell(row.estimatedCostUsd),
    ].join(','),
  )
  return `${header}\n${body.join('\n')}\n`
}

/** Format usage history rows & raw computer history into a single JSON export (#97). */
export function formatUsageHistoryJson(
  rows: readonly UsageRow[],
  histories: Readonly<Record<string, UsageHistoryResult>>,
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      rows,
      computers: Object.keys(histories),
    },
    null,
    2,
  )
}
