import { useMemo, useRef, useState } from 'react'
import { ArrowDownUp, Plus, Save, RotateCcw } from 'lucide-react'
import {
  applyTableCellEdit,
  delimiterForPath,
  diffJupyterNotebooks,
  parseDelimitedTable,
  parseJupyterNotebook,
  serializeDelimitedTable,
  sortDelimitedTable,
  type DelimitedTable,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, ChoicePicker, Input } from '@dovo/studio-ui'

export interface CsvDraftState {
  table: DelimitedTable
  dirty: boolean
}

export function isMultilineCsvCell(value: string): boolean {
  return value.includes('\n') || value.includes('\r')
}

export function sortRowEntries<T extends { row: readonly string[]; idx: number }>(
  entries: readonly T[],
  sort?: { col: number; dir: 'asc' | 'desc' },
): T[] {
  if (!sort) return [...entries]
  return [...entries].sort((a, b) => {
    const left = a.row[sort.col] ?? ''
    const right = b.row[sort.col] ?? ''
    const cmp = left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
    return sort.dir === 'asc' ? cmp : -cmp
  })
}

export function paginateRowEntries<T>(
  entries: readonly T[],
  page: number,
  pageSize: number,
): { items: T[]; page: number; totalPages: number; startIndex: number; endIndex: number } {
  const safeSize = Math.max(1, pageSize)
  const totalPages = Math.max(1, Math.ceil(entries.length / safeSize))
  const safePage = Math.max(0, Math.min(page, totalPages - 1))
  const startIndex = safePage * safeSize
  const items = entries.slice(startIndex, startIndex + safeSize)
  return {
    items,
    page: safePage,
    totalPages,
    startIndex,
    endIndex: startIndex + items.length,
  }
}

export function EditableCsvViewer({
  initialText,
  filePath,
  forcedDelimiter,
  draft,
  onDraftChange,
  onSave,
}: {
  initialText: string
  filePath?: string
  forcedDelimiter?: ',' | '\t'
  draft?: CsvDraftState
  onDraftChange?: (next: CsvDraftState | undefined) => void
  onSave?: (nextText: string) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const resolvedDelimiter = forcedDelimiter ?? delimiterForPath(filePath)
  const [localTable, setLocalTable] = useState<DelimitedTable>(
    () => draft?.table ?? parseDelimitedTable(initialText, resolvedDelimiter),
  )
  const [localDirty, setLocalDirty] = useState(draft?.dirty ?? false)
  const [filter, setFilter] = useState('')
  const [viewSort, setViewSort] = useState<{ col: number; dir: 'asc' | 'desc' }>()
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(250)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const editVersionRef = useRef(0)

  const table = draft ? draft.table : localTable
  const dirty = draft ? draft.dirty : localDirty

  const commitTable = (updater: (prev: DelimitedTable) => DelimitedTable, nextDirty = true) => {
    editVersionRef.current += 1
    setSaveError('')
    const nextTable = updater(table)
    setLocalTable(nextTable)
    setLocalDirty(nextDirty)
    onDraftChange?.(nextDirty ? { table: nextTable, dirty: true } : undefined)
  }

  const orderedEntries = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const filtered = table.rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => !q || row.some((cell) => cell.toLowerCase().includes(q)))
    return sortRowEntries(filtered, viewSort)
  }, [table.rows, filter, viewSort])

  const pageSlice = useMemo(
    () => paginateRowEntries(orderedEntries, page, pageSize),
    [orderedEntries, page, pageSize],
  )

  const handleViewSort = (col: number) => {
    if (saving) return
    const dir = viewSort?.col === col && viewSort.dir === 'asc' ? 'desc' : 'asc'
    setViewSort({ col, dir })
    setPage(0)
  }

  const applyViewSortToFile = () => {
    if (!viewSort || saving || !table.editable) return
    commitTable((prev) => sortDelimitedTable(prev, viewSort.col, viewSort.dir), true)
    setViewSort(undefined)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          type="search"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setPage(0)
          }}
          placeholder={uiText('Filter rows…')}
          className="h-8 max-w-xs text-xs"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {viewSort && (
            <>
              <span className="text-micro text-muted-foreground">
                View sorted by {table.headers[viewSort.col] || `Col ${viewSort.col + 1}`} (
                {viewSort.dir})
              </span>
              {table.editable && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={applyViewSortToFile}
                >
                  {uiText('Apply sorted order to file')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => setViewSort(undefined)}
              >
                {uiText('Clear sort')}
              </Button>
            </>
          )}
          {table.editable && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => {
                commitTable(
                  (prev) => ({
                    ...prev,
                    rows: [...prev.rows, prev.headers.map(() => '')],
                  }),
                  true,
                )
              }}
            >
              <Plus className="mr-1 size-3.5" />
              {uiText('Add row')}
            </Button>
          )}
          {dirty && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                commitTable(() => parseDelimitedTable(initialText, resolvedDelimiter), false)
              }}
            >
              <RotateCcw className="mr-1 size-3.5" />
              {uiText('Revert')}
            </Button>
          )}
          {onSave && table.editable && (
            <Button
              type="button"
              size="sm"
              disabled={!dirty || saving}
              onClick={async () => {
                const versionAtSave = editVersionRef.current
                const payload = serializeDelimitedTable(table)
                setSaving(true)
                setSaveError('')
                try {
                  await onSave(payload)
                  if (editVersionRef.current === versionAtSave) {
                    setLocalDirty(false)
                    onDraftChange?.(undefined)
                  }
                } catch (cause) {
                  setSaveError(cause instanceof Error ? cause.message : String(cause))
                } finally {
                  setSaving(false)
                }
              }}
            >
              <Save className="mr-1 size-3.5" />
              {uiText(saving ? 'Saving…' : 'Save')}
            </Button>
          )}
        </div>
      </div>

      {saveError && (
        <div
          role="alert"
          className="rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive"
        >
          {saveError}
        </div>
      )}

      {table.readOnlyReason && (
        <div className="rounded border border-status-warning-border bg-status-warning-soft px-2.5 py-1.5 text-status-warning">
          {table.readOnlyReason}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {table.headers.map((h, colIdx) => (
                <th
                  key={colIdx}
                  className="border-b border-r border-border px-2 py-1.5 font-semibold"
                >
                  <button
                    type="button"
                    disabled={saving}
                    className="flex items-center gap-1 hover:text-primary disabled:opacity-50"
                    onClick={() => handleViewSort(colIdx)}
                  >
                    <span>{h || `Col ${colIdx + 1}`}</span>
                    <ArrowDownUp className="size-3 opacity-60" />
                    {viewSort?.col === colIdx && (
                      <span className="text-micro">{viewSort.dir === 'asc' ? '↑' : '↓'}</span>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageSlice.items.map(({ row, idx }) => (
              <tr key={idx} className="border-b border-border odd:bg-card even:bg-muted/20">
                {table.headers.map((_, colIdx) => {
                  const cellValue = row[colIdx] ?? ''
                  const multiline = isMultilineCsvCell(cellValue)
                  return (
                    <td key={colIdx} className="border-r border-border p-0.5 align-top">
                      {table.editable ? (
                        multiline ? (
                          <textarea
                            value={cellValue}
                            disabled={saving}
                            rows={Math.min(6, Math.max(2, cellValue.split(/\r?\n/).length))}
                            onChange={(e) => {
                              const nextValue = e.target.value
                              commitTable(
                                (prev) => applyTableCellEdit(prev, idx, colIdx, nextValue),
                                true,
                              )
                            }}
                            className="w-full resize-y whitespace-pre-wrap bg-transparent px-1.5 py-1 focus:bg-background focus:outline-none disabled:opacity-60"
                          />
                        ) : (
                          <input
                            value={cellValue}
                            disabled={saving}
                            onChange={(e) => {
                              const nextValue = e.target.value
                              commitTable(
                                (prev) => applyTableCellEdit(prev, idx, colIdx, nextValue),
                                true,
                              )
                            }}
                            className="w-full bg-transparent px-1.5 py-1 focus:bg-background focus:outline-none disabled:opacity-60"
                          />
                        )
                      ) : (
                        <span className="block whitespace-pre-wrap px-1.5 py-1">{cellValue}</span>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-micro text-muted-foreground tabular-nums">
        <span>
          {orderedEntries.length === 0
            ? '0 rows'
            : `Showing ${pageSlice.startIndex + 1}-${pageSlice.endIndex} of ${orderedEntries.length} rows`}
          {orderedEntries.length !== table.rows.length ? ` (${table.rows.length} total)` : ''}
        </span>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1">
            <span>Rows per page</span>
            <ChoicePicker
              aria-label="Rows per page"
              value={String(pageSize)}
              onValueChange={(value) => {
                setPageSize(Number(value))
                setPage(0)
              }}
              className="h-6 rounded border border-border bg-background px-1.5 text-micro text-foreground"
            >
              {[100, 250, 500, 1000].map((size) => (
                <option key={size} value={String(size)}>
                  {size}
                </option>
              ))}
            </ChoicePicker>
          </label>
          {pageSlice.totalPages > 1 && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                disabled={pageSlice.page <= 0}
                onClick={() => setPage((prev) => Math.max(0, prev - 1))}
              >
                Prev
              </Button>
              <span>
                {pageSlice.page + 1} / {pageSlice.totalPages}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                disabled={pageSlice.page >= pageSlice.totalPages - 1}
                onClick={() => setPage((prev) => Math.min(pageSlice.totalPages - 1, prev + 1))}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function InteractiveJupyterViewer({
  contents,
  beforeContents,
}: {
  contents: string
  beforeContents?: string
}) {
  const uiText = useInterfaceText()
  const notebook = useMemo(() => parseJupyterNotebook(contents), [contents])
  const cellDiffs = useMemo(
    () =>
      beforeContents !== undefined ? diffJupyterNotebooks(beforeContents, contents) : undefined,
    [beforeContents, contents],
  )

  if (!notebook) {
    return (
      <div className="p-3 text-xs text-muted-foreground">{uiText('Invalid Jupyter notebook.')}</div>
    )
  }

  if (cellDiffs) {
    return (
      <div className="flex flex-col gap-2 text-xs">
        {cellDiffs.map((entry, idx) => (
          <div
            key={idx}
            className={`rounded-lg border p-3 ${
              entry.status === 'added'
                ? 'border-status-success-border bg-status-success-soft'
                : entry.status === 'removed'
                  ? 'border-status-danger-border bg-status-danger-soft'
                  : entry.status === 'modified'
                    ? 'border-status-warning-border bg-status-warning-soft'
                    : 'border-border bg-card'
            }`}
          >
            <div className="mb-1 text-micro font-semibold text-muted-foreground">
              Cell {idx + 1} · {entry.status}
            </div>
            {entry.before && entry.status !== 'unchanged' && (
              <pre className="mb-1 overflow-x-auto rounded bg-destructive/10 p-2 font-mono text-micro">
                {entry.before.source}
              </pre>
            )}
            {entry.after && (
              <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-micro">
                {entry.after.source}
              </pre>
            )}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 text-xs">
      <div className="text-micro text-muted-foreground">
        Jupyter nbformat v{notebook.nbformat} · {notebook.language} · {notebook.cells.length} cells
      </div>
      {notebook.cells.map((cell) => (
        <div key={cell.id} className="rounded-lg border border-border bg-card p-3">
          <div className="mb-1 flex items-center justify-between text-micro text-muted-foreground">
            <span className="first-letter:uppercase">{cell.cellType}</span>
            {cell.executionCount !== null && (
              <span className="font-mono">[{cell.executionCount}]</span>
            )}
          </div>
          {cell.cellType === 'markdown' ? (
            <div className="whitespace-pre-wrap text-foreground">{cell.source}</div>
          ) : (
            <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-micro">
              {cell.source}
            </pre>
          )}
          {cell.outputs.length > 0 && (
            <div className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2">
              {cell.outputs.map((out, idx) => {
                if (out.kind === 'image-png') {
                  return (
                    <img
                      key={idx}
                      src={`data:image/png;base64,${out.base64}`}
                      alt={`Cell ${cell.index + 1} output`}
                      className="max-h-80 rounded border border-border object-contain"
                    />
                  )
                }
                if (out.kind === 'error') {
                  return (
                    <pre
                      key={idx}
                      className="overflow-x-auto rounded bg-destructive/10 p-2 font-mono text-micro text-destructive"
                    >
                      {out.ename}: {out.evalue}
                      {out.traceback ? `\n${out.traceback}` : ''}
                    </pre>
                  )
                }
                return (
                  <pre
                    key={idx}
                    className="overflow-x-auto rounded bg-muted/50 p-2 font-mono text-micro"
                  >
                    {out.text}
                  </pre>
                )
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
