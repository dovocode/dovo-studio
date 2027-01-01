import { useMemo, useState } from 'react'
import { Copy, Trophy } from 'lucide-react'
import { formatTurnDuration, summarizeModelRace, type Task } from '@dovo/protocol'
import { useRaceComparison } from '@dovo/studio-core/race-comparison'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Badge, Button, ChoicePicker } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  computeSimpleLineDiff,
  formatRaceScorecardMarkdown,
} from '../workspace-surfaces-refinements'
import { usePickWinner } from './use-pick-winner'

function resultTone(result: string): 'success' | 'danger' | 'warning' | 'outline' {
  if (/0 failed/i.test(result) && /passed/i.test(result)) return 'success'
  if (/[1-9]\d* failed/i.test(result)) return 'danger'
  if (/excluded|unavailable/i.test(result)) return 'warning'
  return 'outline'
}

function compareCandidateFiles(left: Task, right: Task) {
  const leftMap = new Map(left.files.map((file) => [file.path, file]))
  const rightMap = new Map(right.files.map((file) => [file.path, file]))
  const paths = [...new Set([...leftMap.keys(), ...rightMap.keys()])].sort()
  return paths.map((path) => {
    const a = leftMap.get(path)
    const b = rightMap.get(path)
    const sameContent = a !== undefined && b !== undefined && a.after === b.after
    return {
      path,
      inLeft: Boolean(a),
      inRight: Boolean(b),
      sameContent,
      leftAfter: a?.after ?? '',
      rightAfter: b?.after ?? '',
    }
  })
}

export function CheckpointComparison({ raceId }: { raceId: string | undefined }) {
  const { snapshot, connection, request, connected } = useSelectedWorkspace((s) => ({
    snapshot: s.snapshot,
    connection: s.connected ? s.connection : null,
    request: s.request,
    connected: s.connected,
  }))
  const comparison = useRaceComparison(connection, snapshot, raceId)
  const uiText = useInterfaceText()
  const [diffOpen, setDiffOpen] = useState(false)
  const [hideIdentical, setHideIdentical] = useState(true)
  const [diffViewMode, setDiffViewMode] = useState<'unified' | 'split'>('unified')
  const [copiedScorecard, setCopiedScorecard] = useState(false)
  const [pickingWinnerId, setPickingWinnerId] = useState('')
  const [leftId, setLeftId] = useState('')
  const [rightId, setRightId] = useState('')
  const [selectedPath, setSelectedPath] = useState('')

  const siblings = useMemo(
    () =>
      raceId && snapshot
        ? snapshot.workspace.tasks.filter(
            (task) => task.raceId === raceId && !task.archived && !task.archivedAt,
          )
        : [],
    [raceId, snapshot],
  )
  const summaryRows = useMemo(() => summarizeModelRace(siblings), [siblings])
  const summaryById = useMemo(() => new Map(summaryRows.map((row) => [row.id, row])), [summaryRows])
  const pickWinner = usePickWinner(request, summaryRows, undefined)

  const resolvedLeft = siblings.find((t) => t.id === leftId) ?? siblings[0]
  const resolvedRight =
    siblings.find((t) => t.id === rightId && t.id !== resolvedLeft?.id) ??
    siblings.find((t) => t.id !== resolvedLeft?.id)
  const fileDiffs = useMemo(
    () =>
      diffOpen && resolvedLeft && resolvedRight
        ? compareCandidateFiles(resolvedLeft, resolvedRight)
        : [],
    [diffOpen, resolvedLeft, resolvedRight],
  )
  const visibleFileDiffs = useMemo(
    () => (hideIdentical ? fileDiffs.filter((entry) => !entry.sameContent) : fileDiffs),
    [fileDiffs, hideIdentical],
  )
  const activeDiffFile =
    visibleFileDiffs.find((entry) => entry.path === selectedPath) ??
    visibleFileDiffs.find((entry) => !entry.sameContent) ??
    visibleFileDiffs[0]
  const lineDiff = useMemo(
    () =>
      activeDiffFile && diffViewMode === 'unified'
        ? computeSimpleLineDiff(activeDiffFile.leftAfter, activeDiffFile.rightAfter)
        : [],
    [activeDiffFile, diffViewMode],
  )

  if (!comparison.available) return null

  return (
    <div className="w-full text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={comparison.expanded}
          onClick={comparison.toggle}
        >
          {comparison.title}
        </Button>
        {siblings.length >= 2 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={diffOpen}
            onClick={() => setDiffOpen((prev) => !prev)}
          >
            {diffOpen ? uiText('Hide A vs B diff') : uiText('Compare A vs B')}
          </Button>
        )}
      </div>

      {comparison.expanded && (
        <div className="mt-2 space-y-2 rounded-md border border-border p-2.5">
          <p className="text-muted-foreground">{comparison.description}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={comparison.busy}
              onClick={() => void comparison.run()}
            >
              {comparison.action}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={comparison.busy}
              onClick={() => void comparison.refresh()}
            >
              {uiText('Refresh')}
            </Button>
            {comparison.rows.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  const md = formatRaceScorecardMarkdown({
                    recommendation: comparison.recommendation,
                    rows: comparison.rows,
                    summaryById,
                  })
                  void copyTextToClipboard(md)
                    .then(() => {
                      setCopiedScorecard(true)
                      setTimeout(() => setCopiedScorecard(false), 1800)
                    })
                    .catch(() => {})
                }}
              >
                <Copy aria-hidden="true" className="mr-1 size-3" />
                {copiedScorecard ? uiText('Copied') : uiText('Copy scorecard')}
              </Button>
            )}
            {comparison.checkedAt && (
              <time dateTime={comparison.checkedAt} className="text-micro text-muted-foreground">
                {new Date(comparison.checkedAt).toLocaleString()}
              </time>
            )}
          </div>
          {comparison.error && (
            <p role="alert" className="text-destructive">
              {comparison.error}
            </p>
          )}
          <div aria-live="polite" className="space-y-2">
            {comparison.recommendation && (
              <p className="font-medium text-foreground">{comparison.recommendation}</p>
            )}
            {comparison.rows.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left tabular-nums">
                  <thead>
                    <tr className="border-b border-border text-micro text-muted-foreground">
                      <th className="py-1 pr-3 font-medium">{uiText('Contender')}</th>
                      <th className="py-1 pr-3 font-medium">{uiText('Checkpoint')}</th>
                      <th className="py-1 pr-3 font-medium">{uiText('Tests')}</th>
                      <th className="py-1 pr-3 font-medium">{uiText('Diff')}</th>
                      <th className="py-1 pr-3 font-medium">{uiText('Elapsed')}</th>
                      <th className="py-1 pr-3 font-medium">{uiText('Cost')}</th>
                      {siblings.length >= 2 && (
                        <th className="py-1 text-right font-medium">{uiText('Action')}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {comparison.rows.map((row) => {
                      const summary = summaryById.get(row.id)
                      return (
                        <tr key={row.id}>
                          <td className="max-w-48 truncate py-1.5 pr-3 font-medium">{row.label}</td>
                          <td className="py-1.5 pr-3 font-mono text-micro text-muted-foreground">
                            {row.revision.slice(0, 8)}
                          </td>
                          <td className="py-1.5 pr-3">
                            <Badge variant={resultTone(row.result)}>{row.result}</Badge>
                          </td>
                          <td className="py-1.5 pr-3 text-micro">
                            {summary ? (
                              summary.lineCountsKnown ? (
                                <span>
                                  {summary.filesChanged}f{' '}
                                  <span className="text-status-success">+{summary.insertions}</span>{' '}
                                  <span className="text-status-error">-{summary.deletions}</span>
                                </span>
                              ) : (
                                `${summary.filesChanged} files`
                              )
                            ) : (
                              'Baseline'
                            )}
                          </td>
                          <td className="py-1.5 pr-3 text-micro text-muted-foreground">
                            {summary?.durationMs !== undefined
                              ? formatTurnDuration(summary.durationMs)
                              : 'n/a'}
                          </td>
                          <td className="py-1.5 pr-3 text-micro text-muted-foreground">
                            {summary?.estimatedCostUsd !== undefined
                              ? `$${summary.estimatedCostUsd.toFixed(4)}`
                              : 'n/a'}
                          </td>
                          {siblings.length >= 2 && (
                            <td className="py-1.5 text-right">
                              {summary && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  disabled={!connected || Boolean(pickingWinnerId)}
                                  onClick={() => {
                                    setPickingWinnerId(row.id)
                                    void pickWinner(row.id).finally(() => setPickingWinnerId(''))
                                  }}
                                >
                                  <Trophy aria-hidden="true" className="mr-1 size-3" />
                                  {uiText('Pick winner')}
                                </Button>
                              )}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {diffOpen && resolvedLeft && resolvedRight && (
        <div
          aria-label={uiText('Side-by-side contender diff')}
          className="mt-2 space-y-2 rounded-md border border-border p-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">A</span>
              <ChoicePicker
                aria-label={uiText('Contender A')}
                value={resolvedLeft.id}
                onValueChange={setLeftId}
                className="h-7 rounded border border-border bg-background px-2 text-xs"
              >
                {siblings.map((task) => (
                  <option key={task.id} value={task.id}>
                    {summaryById.get(task.id)?.label ?? task.title}
                  </option>
                ))}
              </ChoicePicker>
            </label>
            <span className="text-muted-foreground">vs</span>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-muted-foreground">B</span>
              <ChoicePicker
                aria-label={uiText('Contender B')}
                value={resolvedRight.id}
                onValueChange={setRightId}
                className="h-7 rounded border border-border bg-background px-2 text-xs"
              >
                {siblings
                  .filter((task) => task.id !== resolvedLeft.id)
                  .map((task) => (
                    <option key={task.id} value={task.id}>
                      {summaryById.get(task.id)?.label ?? task.title}
                    </option>
                  ))}
              </ChoicePicker>
            </label>
            <Button
              type="button"
              size="xs"
              variant={hideIdentical ? 'secondary' : 'ghost'}
              aria-pressed={hideIdentical}
              onClick={() => setHideIdentical((prev) => !prev)}
            >
              {hideIdentical ? uiText('Hiding identical') : uiText('Hide identical')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setDiffViewMode((prev) => (prev === 'unified' ? 'split' : 'unified'))}
            >
              {diffViewMode === 'unified' ? uiText('Split view') : uiText('Line diff')}
            </Button>
            <span className="ml-auto text-micro text-muted-foreground tabular-nums">
              {fileDiffs.filter((f) => !f.sameContent).length} of {fileDiffs.length} files differ
            </span>
          </div>
          {fileDiffs.length === 0 ? (
            <p className="text-muted-foreground">
              {uiText('Neither contender has recorded file changes yet.')}
            </p>
          ) : visibleFileDiffs.length === 0 ? (
            <p className="text-muted-foreground">
              {uiText('All modified files have identical contents between A and B.')}
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1">
                {visibleFileDiffs.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => setSelectedPath(entry.path)}
                    className={`rounded border px-2 py-0.5 font-mono text-micro ${
                      activeDiffFile?.path === entry.path
                        ? 'border-primary/60 bg-primary/10 text-foreground'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    {entry.path}
                    {entry.sameContent
                      ? ' (same)'
                      : !entry.inLeft
                        ? ' (B only)'
                        : !entry.inRight
                          ? ' (A only)'
                          : ' (diff)'}
                  </button>
                ))}
              </div>
              {activeDiffFile && diffViewMode === 'unified' && (
                <div className="max-h-72 overflow-auto rounded border border-border bg-surface-inset font-mono text-micro">
                  {lineDiff.map((line, index) => (
                    <div
                      key={index}
                      className={
                        line.kind === 'added'
                          ? 'bg-status-success/15 px-2 py-0.5 text-status-success whitespace-pre-wrap break-words'
                          : line.kind === 'removed'
                            ? 'bg-destructive/15 px-2 py-0.5 text-destructive whitespace-pre-wrap break-words'
                            : 'px-2 py-0.5 text-foreground whitespace-pre-wrap break-words'
                      }
                    >
                      {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                      {line.text}
                    </div>
                  ))}
                </div>
              )}
              {activeDiffFile && diffViewMode === 'split' && (
                <div className="grid gap-2 md:grid-cols-2">
                  <div className="min-w-0 rounded border border-border">
                    <div className="border-b border-border bg-muted/40 px-2 py-1 font-medium">
                      A: {summaryById.get(resolvedLeft.id)?.label ?? resolvedLeft.title}
                    </div>
                    <pre className="max-h-64 overflow-auto p-2 font-mono text-micro whitespace-pre-wrap break-words">
                      {activeDiffFile.inLeft
                        ? activeDiffFile.leftAfter || '(empty file)'
                        : '(not modified in A)'}
                    </pre>
                  </div>
                  <div className="min-w-0 rounded border border-border">
                    <div className="border-b border-border bg-muted/40 px-2 py-1 font-medium">
                      B: {summaryById.get(resolvedRight.id)?.label ?? resolvedRight.title}
                    </div>
                    <pre className="max-h-64 overflow-auto p-2 font-mono text-micro whitespace-pre-wrap break-words">
                      {activeDiffFile.inRight
                        ? activeDiffFile.rightAfter || '(empty file)'
                        : '(not modified in B)'}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
