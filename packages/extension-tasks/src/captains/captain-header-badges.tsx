import { useMemo, useState } from 'react'
import { captainCrewMembers, isCaptain } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { directorThreadLink } from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { AlertCircle, Compass, Eye } from 'lucide-react'
import type { TaskSource } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import {
  canonicalRuntimeIdForSource,
  localCaptainIdentity,
  toCaptainCrewSources,
  updateCaptainCrew,
} from './captain-actions'

/** Header badge showing Director status (click opens the Director panel) and the Directors that watch this thread. */
export function CaptainHeaderBadges({
  task,
  runtimeId,
  onOpenCrew,
}: {
  task: Task
  runtimeId: string | null
  onOpenCrew: () => void
}) {
  const uiText = useInterfaceText()
  const store = useTaskActionStore()
  const { sources, snapshot, activeRuntimeId } = useFleetSources()
  const [busyKey, setBusyKey] = useState('')
  const [error, setError] = useState('')

  const { localRuntimeId, localComputerName, localProfileId } = useMemo(
    () => localCaptainIdentity(snapshot, activeRuntimeId, sources),
    [snapshot, activeRuntimeId, sources],
  )
  const crewSources = useMemo(() => toCaptainCrewSources(sources), [sources])
  const roster = useMemo(
    () =>
      isCaptain(task)
        ? captainCrewMembers({
            captainTask: task,
            localRuntimeId,
            localComputerName,
            localProfileId,
            localSnapshot: snapshot,
            fleetSources: crewSources,
          })
        : null,
    [task, localRuntimeId, localComputerName, localProfileId, snapshot, crewSources],
  )

  const threadSource = sources.find((entry) => entry.runtimeId === runtimeId)
  const threadRuntimeId = threadSource
    ? canonicalRuntimeIdForSource(threadSource)
    : (runtimeId ?? 'local')

  // A managed thread has its own bar with Give back, so only plain watches show here.
  const watchingCaptains = useMemo(() => {
    if (task.bot) return []
    const thread = { runtimeId: threadRuntimeId, task }
    const items: Array<{ key: string; captain: Task; source: TaskSource }> = []
    for (const source of sources) {
      const sourceRuntimeId = canonicalRuntimeIdForSource(source)
      for (const candidate of source.workspace?.tasks ?? []) {
        if (!isCaptain(candidate) || candidate.archivedAt) continue
        const link = directorThreadLink({ runtimeId: sourceRuntimeId, task: candidate }, thread)
        if (link !== 'watch') continue
        items.push({
          key: `${source.runtimeId ?? 'local'}:${candidate.id}`,
          captain: candidate,
          source,
        })
      }
    }
    return items
  }, [sources, threadRuntimeId, task])

  return (
    <>
      {isCaptain(task) && roster && (
        <button
          type="button"
          data-header-captain=""
          onClick={onOpenCrew}
          className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2 text-micro font-medium text-primary transition-colors hover:bg-primary/15"
        >
          <Compass className="size-3 shrink-0" aria-hidden="true" />
          <span>{uiText('Director')}</span>
          {(roster.counts.crewTotal > 0 || roster.counts.watchingTotal > 0) && (
            <span className="tabular-nums text-muted-foreground">
              · {roster.counts.crewTotal + roster.counts.watchingTotal}
            </span>
          )}
          {roster.counts.totalNeedsInput > 0 && (
            <span className="inline-flex items-center gap-0.5 tabular-nums text-status-warning">
              <AlertCircle className="size-3" aria-hidden="true" />
              {roster.counts.totalNeedsInput}
            </span>
          )}
        </button>
      )}
      {watchingCaptains.map((entry) => (
        <span
          key={entry.key}
          data-watched-by-captain={entry.captain.id}
          className="inline-flex h-6 max-w-56 shrink-0 items-center gap-1 rounded-full border border-border-hairline pl-2 text-micro text-muted-foreground"
          aria-label={uiText('Watched by {value0}', { value0: entry.captain.title })}
        >
          <Eye aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{entry.captain.title}</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 rounded-full px-2 text-micro"
            disabled={!entry.source.online || busyKey === entry.key}
            aria-label={uiText('Stop watching in {value0}', { value0: entry.captain.title })}
            onClick={async () => {
              setBusyKey(entry.key)
              setError('')
              try {
                await updateCaptainCrew(taskActionClient(store, entry.source), {
                  taskId: entry.captain.id,
                  expectedRevision: entry.captain.captain?.revision,
                  action: 'remove',
                  ref: { runtimeId: threadRuntimeId, threadId: task.id },
                })
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setBusyKey('')
              }
            }}
          >
            {uiText('Stop')}
          </Button>
        </span>
      ))}
      {error && (
        <span role="alert" className="text-micro text-destructive">
          {error}
        </span>
      )}
    </>
  )
}
