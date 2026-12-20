import { Directory, File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import type { UsageHistoryResult, UsageRow } from '@dovo/protocol'
import { formatUsageHistoryCsv, formatUsageHistoryJson } from './usage-export-format'

export { formatUsageHistoryCsv, formatUsageHistoryJson }

/** Write a single JSON or CSV usage history file in app cache and open the native Share Sheet (#97). */
export async function shareUsageHistoryExport(
  format: 'json' | 'csv',
  rows: readonly UsageRow[],
  histories: Readonly<Record<string, UsageHistoryResult>>,
): Promise<string> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('File sharing is unavailable on this device.')
  }
  const dir = new Directory(Paths.cache, 'usage-exports')
  dir.create({ intermediates: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = new File(dir, `dovo-usage-${stamp}.${format}`)
  const content =
    format === 'csv' ? formatUsageHistoryCsv(rows) : formatUsageHistoryJson(rows, histories)
  file.write(content)
  await Sharing.shareAsync(file.uri, {
    mimeType: format === 'csv' ? 'text/csv' : 'application/json',
    UTI: format === 'csv' ? 'public.comma-separated-values-text' : 'public.json',
  })
  return file.uri
}
