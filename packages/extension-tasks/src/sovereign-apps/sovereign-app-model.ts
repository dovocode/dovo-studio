import type { SovereignApp, SovereignAppMigration, SovereignAppVersion } from '@dovo/protocol'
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

export function filterSovereignRows(
  rows: readonly Row[],
  columns: readonly string[],
  query: string,
): Row[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...rows]
  return rows.filter((row) =>
    columns.some((col) => cellText(row[col]).toLowerCase().includes(needle)),
  )
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`
  return value
}

export function serializeSovereignRowsCsv(
  rows: readonly Row[],
  columns: readonly string[],
): string {
  const header = columns.map(escapeCsvCell).join(',')
  const body = rows.map((row) => columns.map((col) => escapeCsvCell(cellText(row[col]))).join(','))
  return [header, ...body].join('\n')
}

export function serializeSovereignRowsJson(
  rows: readonly Row[],
  columns: readonly string[],
): string {
  const projected = rows.map((row) => {
    const out: Record<string, unknown> = {}
    for (const col of columns) out[col] = row[col] ?? null
    return out
  })
  return JSON.stringify(projected, null, 2)
}

export interface SovereignVersionDiff {
  from: SovereignAppVersion
  to: SovereignAppVersion
  bundleChanged: boolean
  migrationsBetween: SovereignAppMigration[]
  direction: 'upgrade' | 'downgrade' | 'same'
}

export function buildSovereignVersionDiff(
  app: SovereignApp,
  fromVersion: number,
  toVersion: number,
): SovereignVersionDiff | undefined {
  const from = app.versions.find((entry) => entry.version === fromVersion)
  const to = app.versions.find((entry) => entry.version === toVersion)
  if (!from || !to) return undefined
  const low = Math.min(from.version, to.version)
  const high = Math.max(from.version, to.version)
  const migrationsBetween = app.migrations
    .filter((migration) => migration.version > low && migration.version <= high)
    .sort((a, b) => a.version - b.version)
  return {
    from,
    to,
    bundleChanged: from.bundleHash !== to.bundleHash,
    migrationsBetween,
    direction:
      to.version > from.version ? 'upgrade' : to.version < from.version ? 'downgrade' : 'same',
  }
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
