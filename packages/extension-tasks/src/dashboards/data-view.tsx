import type { StudioDataPanel } from '@dovo/protocol'
import { dashboardDataRows, dashboardLinePlot, dashboardPanelValue } from '@dovo/studio-core'
import {
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  Module,
  ModuleTitle,
} from '@dovo/studio-ui'

export function DataView({
  value,
  chart,
  panels,
  compact,
}: {
  value: unknown
  chart: StudioDataPanel['chart']
  panels?: readonly StudioDataPanel[]
  compact?: boolean
}) {
  if (panels) return <DataGrid value={value} panels={panels} />
  if (chart === 'number')
    return (
      <output className="text-3xl font-semibold tracking-tight tabular-nums text-ink-primary">
        {typeof value === 'number' ? value : 'Select a numeric field'}
      </output>
    )
  if (chart === 'line') {
    const plot = dashboardLinePlot(value)
    if (!plot)
      return (
        <p className="text-xs text-ink-secondary">
          Select an array with at least two numbers or objects with a numeric value.
        </p>
      )
    const { min, max, latest, points } = plot
    return (
      <figure className="text-xs text-ink-secondary">
        <svg
          role="img"
          aria-label={`Line graph, range ${min} to ${max}`}
          viewBox="0 0 320 120"
          className={`w-full text-chart-1 ${compact ? 'h-[72px]' : 'h-32'}`}
          preserveAspectRatio="none"
        >
          <path
            d="M5 115H315 M5 60H315 M5 5H315"
            fill="none"
            stroke="var(--chart-grid)"
            vectorEffect="non-scaling-stroke"
          />
          <polygon points={`5,115 ${points} 315,115`} fill="currentColor" opacity={0.12} />
          <polyline
            points={points}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <figcaption className="mt-1 tabular-nums text-ink-secondary">
          Latest {latest} · Range {min} to {max}
        </figcaption>
      </figure>
    )
  }
  const { columns, rows } = dashboardDataRows(value)
  return (
    <DataTable>
      <DataTableHeader>
        <DataTableRow>
          {columns.map((column) => (
            <DataTableHead key={column}>{column}</DataTableHead>
          ))}
        </DataTableRow>
      </DataTableHeader>
      <DataTableBody>
        {rows.map((row, index) => (
          <DataTableRow key={index}>
            {row.map((cell, position) => (
              <DataTableCell key={columns[position]} className="max-w-64 break-words">
                {cell}
              </DataTableCell>
            ))}
          </DataTableRow>
        ))}
      </DataTableBody>
    </DataTable>
  )
}

export function DataGrid({
  value,
  panels,
}: {
  value: unknown
  panels: readonly StudioDataPanel[]
}) {
  if (value === undefined)
    return <p className="text-sm text-ink-secondary">Refresh data to see these displays.</p>
  return (
    <div
      className="grid items-start gap-[var(--gap-md)]"
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 12rem), 1fr))' }}
    >
      {panels.map((panel, index) => {
        const selected = dashboardPanelValue(value, panel.pointer)
        return (
          <Module key={index} aria-label={panel.title} padding="compact" className="min-w-0 gap-2">
            <ModuleTitle className="text-xs font-medium text-ink-secondary">
              {panel.title}
            </ModuleTitle>
            {selected === undefined ? (
              <p className="text-sm text-ink-secondary">Field unavailable</p>
            ) : (
              <DataView value={selected} chart={panel.chart} compact />
            )}
          </Module>
        )
      })}
    </div>
  )
}
