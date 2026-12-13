import { usePickWinner } from './use-pick-winner'
import { CheckpointComparison } from './checkpoint-comparison'
import { RaceEvidence, raceLineChanges } from './race-evidence'
import { useMemo, useState } from 'react'
import { summarizeModelRace, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Toggle, cn } from '@dovo/studio-ui'
import { CheckCircle2, LoaderCircle, Trophy, XCircle } from 'lucide-react'
import { useSelectedWorkspace } from '../workspace-selector'

/**
 * Persistent in-thread comparison bar displayed whenever a thread belongs to an active
 * parallel Model Race with 2+ competing threads. Survives closing the launch dialog.
 */
export function ModelRaceBar({
  task,
  onSelectTask,
}: {
  task: Task
  onSelectTask: (taskId: string) => void
}) {
  const uiText = useInterfaceText()
  const { request, connected, allTasks, cleanupSupported } = useSelectedWorkspace((state) => ({
    request: state.request,
    connected: state.connected,
    allTasks: state.snapshot?.workspace.tasks ?? [],
    cleanupSupported: state.snapshot?.modelRaceWorktreeCleanupSupported === true,
  }))
  const [busy, setBusy] = useState(false)
  const [cleanupRace, setCleanupRace] = useState<string>()
  const removeWorktrees = !!task.raceId && cleanupRace === task.raceId
  const [error, setError] = useState('')

  const siblings = useMemo(() => {
    if (!task.raceId) return []
    return allTasks.filter(
      (candidate) =>
        candidate.raceId === task.raceId && !candidate.archived && !candidate.archivedAt,
    )
  }, [allTasks, task.raceId])

  const rows = useMemo(() => summarizeModelRace(siblings), [siblings])
  const choose = usePickWinner(request, rows, cleanupSupported ? removeWorktrees : undefined)
  if (!task.raceId || rows.length < 2 || !siblings.some((t) => t.id === task.id)) return null

  const pickWinner = async (winnerId: string) => {
    if (busy || !connected) return
    setBusy(true)
    setError('')
    try {
      if (!(await choose(winnerId))) return
      onSelectTask(winnerId)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="region"
      aria-label={uiText('Model race comparison')}
      className="flex flex-wrap items-center gap-2 border-b bg-card/60 px-4 py-2 text-xs"
    >
      <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-foreground">
        <Trophy aria-hidden="true" className="size-3.5 text-status-warning" />
        {uiText('Model race')}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {rows.map((row) => {
          const active = row.id === task.id
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => onSelectTask(row.id)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex max-w-80 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors',
                active
                  ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                  : 'border-border/70 bg-background/70 text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
              title={`${row.label} (${row.provider}${row.model ? `/${row.model}` : ''}) · ${row.status} · ${row.filesChanged} files${raceLineChanges(row)}`}
            >
              {row.status === 'running' ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                />
              ) : row.status === 'failed' || row.verification === 'failed' ? (
                <XCircle aria-hidden="true" className="size-3 shrink-0 text-destructive" />
              ) : (
                row.verification === 'passed' && (
                  <CheckCircle2
                    aria-hidden="true"
                    className="size-3 shrink-0 text-status-success"
                  />
                )
              )}
              <span className="min-w-0 text-left">
                <span className="block truncate">{row.label}</span>
                <RaceEvidence row={row} />
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {row.filesChanged}f{raceLineChanges(row)}
              </span>
            </button>
          )
        })}
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        {cleanupSupported && (
          <label
            className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
            title={uiText('Remove losing competitor worktree folders on disk (branches stay kept)')}
          >
            <Toggle
              label={uiText('Delete losing worktrees and uncommitted edits')}
              checked={removeWorktrees}
              onChange={(checked) => setCleanupRace(checked ? task.raceId : undefined)}
            />
            <span>{uiText('Delete losing worktrees and uncommitted edits')}</span>
          </label>
        )}
        <Button
          type="button"
          size="sm"
          className="h-7 gap-1 px-2.5 text-xs"
          disabled={!connected || busy}
          onClick={() => void pickWinner(task.id)}
        >
          <Trophy aria-hidden="true" className="size-3" />
          {busy ? uiText('Picking…') : uiText('Keep this and archive others…')}
        </Button>
      </div>
      <CheckpointComparison raceId={task.raceId} />
      {error && (
        <p role="alert" className="w-full text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
