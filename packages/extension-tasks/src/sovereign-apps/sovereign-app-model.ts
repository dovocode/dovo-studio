import type { InterfaceValues } from '@dovo/studio-core/interface-language'

type UiText = (text: string, values?: InterfaceValues) => string
type Row = Record<string, unknown>

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function rowColumns(rows: readonly Row[]): string[] {
  return [...new Set(rows.flatMap((row) => Object.keys(row)))]
}

export function tableQuery(table: string | undefined): string {
  return table ? `SELECT * FROM "${table.replaceAll('"', '""')}" LIMIT 25` : ''
}

/** App interfaces are free-form JSON, so this names the top-level parts without running them. */
export function a2uiSummary(surface: unknown, uiText: UiText): { label: string; value: string }[] {
  if (Array.isArray(surface))
    return [
      { label: uiText('Messages'), value: String(surface.length) },
      ...surface.slice(0, 6).map((message: unknown, index) => ({
        label: String(index + 1),
        value: record(message)
          ? Object.keys(message)
              .filter((key) => key !== 'version')
              .join(', ')
          : cellText(message),
      })),
    ]
  if (!record(surface)) return []
  return Object.entries(surface)
    .slice(0, 8)
    .map(([label, value]) => ({
      label,
      value: Array.isArray(value)
        ? uiText('{count} items', { count: value.length })
        : record(value)
          ? uiText('{count} fields', { count: Object.keys(value).length })
          : cellText(value).slice(0, 200),
    }))
}

function record(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
