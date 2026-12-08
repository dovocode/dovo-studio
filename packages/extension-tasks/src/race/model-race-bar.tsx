import { useMemo, useState } from 'react'
import { responses, summarizeModelRace, type Task } from '@dovo/protocol'
import { sameWorkspaceFields, useWorkspaceSelector } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Toggle, cn } from '@dovo/studio-ui'
import { CheckCircle2, LoaderCircle, Trophy, XCircle } from 'lucide-react'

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
  const { request, connected, allTasks, cleanupSupported } = useWorkspaceSelector(
    (state) => ({
      request: state.request,
      connected: state.connected,
      allTasks: state.snapshot?.workspace.tasks ?? [],
      cleanupSupported: state.snapshot?.modelRaceWorktreeCleanupSupported === true,
    }),
    sameWorkspaceFields,
  )
  const [busy, setBusy] = useState(false)
  const [removeWorktrees, setRemoveWorktrees] = useState(true)
  const [error, setError] = useState('')

  const siblings = useMemo(() => {
    if (!task.raceId) return []
    return allTasks.filter(
      (candidate) =>
        candidate.raceId === task.raceId && !candidate.archived && !candidate.archivedAt,
    )
  }, [allTasks, task.raceId])

  const rows = useMemo(() => summarizeModelRace(siblings), [siblings])
  if (!task.raceId || rows.length < 2) return null

  const pickWinner = async (winnerId: string) => {
    if (busy || !connected) return
    setBusy(true)
    setError('')
    try {
      await request(
        '/api/tasks/race/pick',
        {
          winnerId,
          loserIds: siblings.map((item) => item.id).filter((id) => id !== winnerId),
          ...(cleanupSupported ? { removeWorktrees } : {}),
        },
        responses.ok,
      )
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
        <Trophy aria-hidden="true" className="size-3.5 text-amber-500" />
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
                'inline-flex max-w-64 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors',
                active
                  ? 'border-primary/50 bg-primary/10 font-medium text-foreground'
                  : 'border-border/70 bg-background/70 text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
              title={`${row.label} (${row.provider}${row.model ? `/${row.model}` : ''}) · ${row.status} · ${row.filesChanged} files (+${row.insertions}/−${row.deletions})`}
            >
              {row.status === 'running' ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                />
              ) : row.status === 'failed' ? (
                <XCircle aria-hidden="true" className="size-3 shrink-0 text-destructive" />
              ) : (
                <CheckCircle2 aria-hidden="true" className="size-3 shrink-0 text-emerald-500" />
              )}
              <span className="truncate">{row.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {row.filesChanged}f +{row.insertions}/−{row.deletions}
              </span>
            </button>
          )
        })}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {cleanupSupported && (
          <label
            className="hidden items-center gap-1.5 text-[11px] text-muted-foreground md:inline-flex"
            title={uiText('Remove losing competitor worktree folders on disk (branches stay kept)')}
          >
            <Toggle
              label={uiText('Remove losing worktrees')}
              checked={removeWorktrees}
              onChange={setRemoveWorktrees}
            />
            <span>{uiText('Clean losers')}</span>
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
          {busy ? uiText('Picking…') : uiText('Pick this winner')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="w-full text-[11px] text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
