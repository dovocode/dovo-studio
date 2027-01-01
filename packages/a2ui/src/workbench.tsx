import { Fragment, useContext, useId, useState, type ContextType } from 'react'
import { createComponentImplementation } from './component-impl'
import { a2uiApis } from '@dovo/protocol/a2ui'
import { evidenceComponents } from './evidence-components'
import { actionErrorContext, disabledContext, downloadContext } from './surface-context'
import {
  changedRowIds,
  serializeTableCsv,
  serializeTableJson,
  visibleRows,
  type TableRow,
  type TableSort,
} from './table-rows'

async function downloadTableText(
  host: ContextType<typeof downloadContext>,
  filename: string,
  content: string,
  mime: string,
) {
  if (host) {
    const result = await host.downloadFile({
      contents: [
        {
          type: 'resource',
          resource: { uri: `file:///${filename}`, text: content, mimeType: mime },
        },
      ],
    })
    if (result.isError) throw new Error('Download declined.')
    return
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function slugifyTableName(label: string): string {
  const cleaned = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'table'
}

/** A card can receive new rows while it is open. The filter and the sort order stay. */
function useChangedRows(rows: readonly TableRow[]) {
  const [seen, setSeen] = useState({ rows, changed: new Set<string>() })
  if (seen.rows === rows) return seen.changed
  const changed = changedRowIds(seen.rows, rows)
  const next = changed.size || seen.rows.length !== rows.length ? changed : seen.changed
  setSeen({ rows, changed: next })
  return next
}

// Navigation, filtering and sorting stay local. Only declared input bindings become drafts.
export const workbenchComponents = [
  ...evidenceComponents,
  createComponentImplementation(a2uiApis.Badge, ({ props }) => (
    <span className="badge" data-tone={props.tone ?? 'neutral'}>
      {props.text}
    </span>
  )),
  createComponentImplementation(a2uiApis.Callout, ({ props }) => (
    <aside className="callout" data-tone={props.tone ?? 'info'}>
      <strong>{props.title}</strong>
      <p>{props.text}</p>
    </aside>
  )),
  createComponentImplementation(a2uiApis.Metric, ({ props }) => (
    <section className="metric" aria-label={props.label} data-tone={props.tone ?? 'neutral'}>
      <span className="caption">{props.label}</span>
      <strong>{props.value}</strong>
      {props.detail && <p className="caption">{props.detail}</p>}
    </section>
  )),
  createComponentImplementation(a2uiApis.Progress, ({ props }) => (
    <label className="field progress">
      <span>
        {props.label}
        <span className="caption">
          {' '}
          {props.value ?? 0} / {props.max}
        </span>
      </span>
      <progress value={props.value ?? 0} max={props.max} />
    </label>
  )),
  createComponentImplementation(a2uiApis.CodeBlock, ({ props }) => (
    <figure className="code-block">
      {props.language && <figcaption>{props.language}</figcaption>}
      <pre tabIndex={0}>
        <code>{props.code}</code>
      </pre>
    </figure>
  )),
  createComponentImplementation(a2uiApis.Tabs, ({ props, buildChild }) => {
    const id = useId()
    const [selected, setSelected] = useState(0)
    const active = selected < props.tabs.length ? selected : 0
    return (
      <section className="tabs">
        <div role="tablist" aria-label={props.label}>
          {props.tabs.map((tab, index) => (
            <button
              key={tab.child}
              type="button"
              role="tab"
              id={`${id}-tab-${index}`}
              aria-selected={index === active}
              aria-controls={`${id}-panel-${index}`}
              tabIndex={index === active ? 0 : -1}
              onClick={() => setSelected(index)}
              onKeyDown={(event) => {
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? props.tabs.length - 1
                      : event.key === 'ArrowRight'
                        ? (index + 1) % props.tabs.length
                        : event.key === 'ArrowLeft'
                          ? (index + props.tabs.length - 1) % props.tabs.length
                          : undefined
                if (next === undefined) return
                event.preventDefault()
                setSelected(next)
                event.currentTarget.parentElement
                  ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  [next]?.focus()
              }}
            >
              {tab.title}
            </button>
          ))}
        </div>
        {props.tabs.map((tab, index) => (
          <div
            key={tab.child}
            role="tabpanel"
            id={`${id}-panel-${index}`}
            aria-labelledby={`${id}-tab-${index}`}
            hidden={index !== active}
            tabIndex={0}
          >
            {buildChild(tab.child)}
          </div>
        ))}
      </section>
    )
  }),
  createComponentImplementation(a2uiApis.Disclosure, ({ props, buildChild }) => (
    <details className="disclosure" open={props.open}>
      <summary>{props.title}</summary>
      <div>{buildChild(props.child)}</div>
    </details>
  )),
  createComponentImplementation(a2uiApis.NumberField, ({ props, context }) => {
    const disabled = useContext(disabledContext)
    const id = useId()
    const hint = [
      props.min !== undefined && `Minimum ${props.min}`,
      props.max !== undefined && `Maximum ${props.max}`,
      props.step !== undefined && `Step ${props.step}`,
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <label className="field">
        <span>
          {props.label}
          {props.required ? ' *' : ''}
        </span>
        <input
          type="number"
          inputMode="decimal"
          value={props.value ?? ''}
          disabled={disabled}
          min={props.min}
          max={props.max}
          step={props.step ?? 'any'}
          required={props.required}
          aria-describedby={hint ? id : undefined}
          onChange={(event) => {
            const value = event.target.valueAsNumber
            if (Number.isFinite(value)) props.setValue(value)
            else {
              const { value: bound } = a2uiApis.NumberField.schema.parse(
                context.componentModel.properties,
              )
              if (bound && typeof bound === 'object') context.dataContext.set(bound['@path'], null)
            }
          }}
        />
        {hint && (
          <span id={id} className="caption">
            {hint}
          </span>
        )}
      </label>
    )
  }),
  createComponentImplementation(a2uiApis.DataTable, ({ props, buildChild }) => {
    const disabled = useContext(disabledContext)
    const host = useContext(downloadContext)
    const fail = useContext(actionErrorContext)
    const tableId = useId()
    const [query, setQuery] = useState('')
    const [sort, setSort] = useState<TableSort>()
    const [openRow, setOpenRow] = useState<string>()
    const [hiddenColumns, setHiddenColumns] = useState<string[]>([])
    const selectable = props.value !== undefined
    const multiple = props.multiple !== false
    const selected = props.value ?? []
    const visibleColumns = props.columns.filter((col) => !hiddenColumns.includes(col.key))
    const activeColumns = visibleColumns.length > 0 ? visibleColumns : props.columns
    const rows = visibleRows(props.rows, activeColumns, query, sort)
    const changed = useChangedRows(props.rows)
    const toggleColumn = (key: string) => {
      setHiddenColumns((current) => {
        if (current.includes(key)) return current.filter((item) => item !== key)
        if (props.columns.length - current.length <= 1) return current
        return [...current, key]
      })
    }
    const baseName = slugifyTableName(props.label)
    return (
      <section className="data-table" aria-label={props.label}>
        <div className="table-tools">
          <strong>
            {props.label}
            {props.required ? ' *' : ''}
          </strong>
          <span className="caption">
            {selectable && `${selected.length} selected · `}
            {rows.length} of {props.rows.length} rows
          </span>
          <span className="caption" role="status">
            {changed.size > 0 && `${changed.size} updated`}
          </span>
          <div className="table-actions">
            {props.columns.length > 1 && (
              <details className="column-picker">
                <summary>
                  Columns ({activeColumns.length}/{props.columns.length})
                </summary>
                <div className="column-picker-list">
                  {props.columns.map((column) => {
                    const checked = activeColumns.some((col) => col.key === column.key)
                    const isLastVisible = checked && activeColumns.length <= 1
                    return (
                      <label key={column.key} className="column-picker-item">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isLastVisible}
                          onChange={() => toggleColumn(column.key)}
                        />
                        <span>{column.label}</span>
                      </label>
                    )
                  })}
                  {hiddenColumns.length > 0 && (
                    <button
                      type="button"
                      className="secondary table-action-button"
                      onClick={() => setHiddenColumns([])}
                    >
                      Show all
                    </button>
                  )}
                </div>
              </details>
            )}
            <button
              type="button"
              className="secondary table-action-button"
              onClick={() =>
                void downloadTableText(
                  host,
                  `${baseName}.csv`,
                  serializeTableCsv(rows, activeColumns),
                  'text/csv',
                ).catch(fail)
              }
            >
              Export CSV
            </button>
            <button
              type="button"
              className="secondary table-action-button"
              onClick={() =>
                void downloadTableText(
                  host,
                  `${baseName}.json`,
                  serializeTableJson(rows, activeColumns),
                  'application/json',
                ).catch(fail)
              }
            >
              Export JSON
            </button>
          </div>
          {props.searchable && (
            <input
              type="search"
              aria-label={`Filter ${props.label}`}
              placeholder="Filter rows"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
        </div>
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label={`${props.label} table`}
        >
          <table
            className="table-grid"
            aria-label={props.label}
            data-compact={activeColumns.length < 4}
          >
            <thead>
              <tr>
                {selectable && (
                  <th scope="col" className="table-selection">
                    Select
                  </th>
                )}
                {activeColumns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={
                      sort?.key === column.key
                        ? sort.descending
                          ? 'descending'
                          : 'ascending'
                        : 'none'
                    }
                  >
                    <button
                      type="button"
                      className="sort-button"
                      aria-label={`Sort by ${column.label}`}
                      onClick={() =>
                        setSort({
                          key: column.key,
                          descending: sort?.key === column.key && !sort.descending,
                        })
                      }
                    >
                      {column.label}
                      {sort?.key === column.key ? (sort.descending ? ' ↓' : ' ↑') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const label = String(row.cells[activeColumns[0].key] ?? row.id)
                const expanded = openRow === row.id
                const detailId = `${tableId}-row-${index}`
                return (
                  <Fragment key={row.id}>
                    <tr
                      data-selected={selected.includes(row.id)}
                      data-changed={changed.has(row.id) || undefined}
                    >
                      {selectable && (
                        <td className="table-selection">
                          <input
                            type={multiple ? 'checkbox' : 'radio'}
                            name={multiple ? undefined : tableId}
                            aria-label={`Select ${label}`}
                            checked={selected.includes(row.id)}
                            disabled={disabled}
                            onChange={(event) =>
                              props.setValue(
                                multiple
                                  ? event.target.checked
                                    ? [...selected, row.id]
                                    : selected.filter((id) => id !== row.id)
                                  : [row.id],
                              )
                            }
                          />
                        </td>
                      )}
                      {activeColumns.map((column, columnIndex) => (
                        <td key={column.key}>
                          {columnIndex === 0 && row.detail ? (
                            <button
                              className="row-detail-toggle"
                              type="button"
                              aria-label={`Details for ${label || row.id}`}
                              aria-expanded={expanded}
                              aria-controls={expanded ? detailId : undefined}
                              onClick={() => setOpenRow(expanded ? undefined : row.id)}
                            >
                              <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                              {label || row.id}
                            </button>
                          ) : (
                            String(row.cells[column.key] ?? '')
                          )}
                        </td>
                      ))}
                    </tr>
                    {expanded && row.detail && (
                      <tr>
                        <td
                          className="table-detail"
                          colSpan={activeColumns.length + Number(selectable)}
                        >
                          <div id={detailId}>{buildChild(row.detail)}</div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {!rows.length && (
            <p className="empty-state">
              {props.rows.length ? 'No rows match this filter.' : 'No rows available.'}
            </p>
          )}
        </div>
      </section>
    )
  }),
  createComponentImplementation(a2uiApis.BarChart, ({ props }) => {
    const maximum = Math.max(...props.items.map((item) => item.value), 1)
    return (
      <figure className="bar-chart" aria-label={props.label}>
        <figcaption>{props.label}</figcaption>
        <ul>
          {props.items.map((item, index) => (
            <li key={index}>
              <span>{item.label}</span>
              <strong>
                {item.value}
                {props.suffix ?? ''}
              </strong>
              <span className="bar-track" aria-hidden="true">
                <span style={{ width: `${(item.value / maximum) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      </figure>
    )
  }),
]
