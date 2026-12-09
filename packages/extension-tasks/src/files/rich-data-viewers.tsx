import { useMemo, useState } from 'react'
import { ArrowDownUp, Plus, Save, RotateCcw } from 'lucide-react'
import {
  applyTableCellEdit,
  diffJupyterNotebooks,
  parseDelimitedTable,
  parseJupyterNotebook,
  serializeDelimitedTable,
  sortDelimitedTable,
  type DelimitedTable,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

export function EditableCsvViewer({
  initialText,
  onSave,
}: {
  initialText: string
  onSave?: (nextText: string) => Promise<void>
}) {
  const uiText = useInterfaceText()
  const [table, setTable] = useState<DelimitedTable>(() => parseDelimitedTable(initialText))
  const [filter, setFilter] = useState('')
  const [sortCol, setSortCol] = useState<{ col: number; dir: 'asc' | 'desc' }>()
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  const filteredIndices = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return table.rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => !q || row.some((cell) => cell.toLowerCase().includes(q)))
  }, [table.rows, filter])

  const handleSort = (col: number) => {
    const dir = sortCol?.col === col && sortCol.dir === 'asc' ? 'desc' : 'asc'
    setSortCol({ col, dir })
    setTable((prev) => sortDelimitedTable(prev, col, dir))
    setDirty(true)
  }

  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={uiText('Filter rows…')}
          className="h-8 max-w-xs rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:ring-1 focus:ring-ring"
        />
        <div className="flex items-center gap-1.5">
          {table.editable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setTable((prev) => ({
                  ...prev,
                  rows: [...prev.rows, prev.headers.map(() => '')],
                }))
                setDirty(true)
              }}
            >
              <Plus className="mr-1 size-3.5" />
              {uiText('Add row')}
            </Button>
          )}
          {dirty && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setTable(parseDelimitedTable(initialText))
                setDirty(false)
              }}
            >
              <RotateCcw className="mr-1 size-3.5" />
              {uiText('Revert')}
            </Button>
          )}
          {onSave && table.editable && (
            <Button
              size="sm"
              disabled={!dirty || saving}
              onClick={async () => {
                setSaving(true)
                try {
                  await onSave(serializeDelimitedTable(table))
                  setDirty(false)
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

      {table.readOnlyReason && (
        <div className="rounded border border-status-warning-border bg-status-warning-soft px-2.5 py-1.5 text-status-warning">
          {table.readOnlyReason}
        </div>
      )}

      <div className="max-h-[60vh] overflow-auto rounded-lg border border-border">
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
                    className="flex items-center gap-1 hover:text-primary"
                    onClick={() => handleSort(colIdx)}
                  >
                    <span>{h || `Col ${colIdx + 1}`}</span>
                    <ArrowDownUp className="size-3 opacity-60" />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredIndices.slice(0, 500).map(({ row, idx }) => (
              <tr key={idx} className="border-b border-border odd:bg-card even:bg-muted/20">
                {table.headers.map((_, colIdx) => (
                  <td key={colIdx} className="border-r border-border p-0.5">
                    {table.editable ? (
                      <input
                        value={row[colIdx] ?? ''}
                        onChange={(e) => {
                          setTable((prev) => applyTableCellEdit(prev, idx, colIdx, e.target.value))
                          setDirty(true)
                        }}
                        className="w-full bg-transparent px-1.5 py-1 focus:bg-background focus:outline-none"
                      />
                    ) : (
                      <span className="block px-1.5 py-1">{row[colIdx] ?? ''}</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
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
            <div className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">
              Cell {idx + 1} · {entry.status}
            </div>
            {entry.before && entry.status !== 'unchanged' && (
              <pre className="mb-1 overflow-x-auto rounded bg-destructive/10 p-2 font-mono text-[11px]">
                {entry.before.source}
              </pre>
            )}
            {entry.after && (
              <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-[11px]">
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
      <div className="text-[11px] text-muted-foreground">
        Jupyter nbformat v{notebook.nbformat} · {notebook.language} · {notebook.cells.length} cells
      </div>
      {notebook.cells.map((cell) => (
        <div key={cell.id} className="rounded-lg border border-border bg-card p-3">
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="uppercase">{cell.cellType}</span>
            {cell.executionCount !== null && (
              <span className="font-mono">[{cell.executionCount}]</span>
            )}
          </div>
          {cell.cellType === 'markdown' ? (
            <div className="whitespace-pre-wrap text-foreground">{cell.source}</div>
          ) : (
            <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-[11px]">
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
                      className="overflow-x-auto rounded bg-destructive/10 p-2 font-mono text-[11px] text-destructive"
                    >
                      {out.ename}: {out.evalue}
                      {out.traceback ? `\n${out.traceback}` : ''}
                    </pre>
                  )
                }
                return (
                  <pre
                    key={idx}
                    className="overflow-x-auto rounded bg-muted/50 p-2 font-mono text-[11px]"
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
