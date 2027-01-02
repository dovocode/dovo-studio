import { useMemo, useState } from 'react'
import { Compass } from 'lucide-react'
import { useStudioHost, type Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { captainsSupported, migrateBotToCaptain } from '../../captains/captain-actions'
import { taskActionClient, useTaskActionStore } from '../../list/task-row-actions'
import { DecisionQueue } from './decision-queue'
import { useOrchestrator } from './use-orchestrator'
import { WorkerList } from './worker-list'
import { workerDecisions, type Worker } from './workers'

export function openWorkerThread(
  host: Pick<ReturnType<typeof useStudioHost>, 'openThread' | 'navigate'>,
  { source, taskId, title }: Pick<Worker, 'source' | 'taskId' | 'title'>,
  local: boolean,
) {
  if (local || !source || !host.openThread) host.navigate({ viewId: 'tasks', entityId: taskId })
  else
    void host.openThread({
      runtimeId: source.runtimeId,
      ...(source.snapshot?.runtimeId ? { runtimeIdentity: source.snapshot.runtimeId } : {}),
      threadId: taskId,
      title,
    })
}

/** Legacy Bot Orchestrator escape hatch. Rendered only when a Bot already has followed threads. */
export function OrchestratorPanel({
  bot,
  onOpenTask,
}: {
  bot: Task
  onOpenTask?: (taskId: string) => void
  onChangeHarness?: () => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const store = useTaskActionStore()
  const orchestrator = useOrchestrator(bot)
  const { workers, sources, snapshot, connected, activeRuntimeId, busy, error } = orchestrator
  const [migrating, setMigrating] = useState(false)
  const [migrateError, setMigrateError] = useState('')
  const decisions = useMemo(() => workerDecisions(workers), [workers])

  const followed = bot.bot?.followedThreadIds
  if (!bot.bot || followed === undefined) return null

  const working = bot.status === 'running'
  const canTurnOff = connected && !busy && !working && !migrating
  const canMigrate = connected && !migrating && captainsSupported(snapshot)
  const activeSource = sources.find((entry) => entry.runtimeId === activeRuntimeId)
  const client = activeSource
    ? taskActionClient(store, activeSource)
    : { request: store.request, refresh: () => store.refreshRuntimes() }

  const open = (worker: Pick<Worker, 'source' | 'taskId' | 'title'>) => {
    const local = worker.source?.runtimeId === activeRuntimeId
    if (local && onOpenTask) onOpenTask(worker.taskId)
    else openWorkerThread(host, worker, local)
  }

  const startCaptain = async () => {
    if (!canMigrate) return
    setMigrating(true)
    setMigrateError('')
    try {
      const result = await migrateBotToCaptain(client, { botTaskId: bot.id })
      host.navigate({ viewId: 'tasks', entityId: result.taskId })
    } catch (cause) {
      setMigrateError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setMigrating(false)
    }
  }

  return (
    <section
      aria-label={uiText('Legacy Bot Orchestrator')}
      data-legacy-orchestrator=""
      className="space-y-2 rounded-lg border border-border-hairline bg-muted/25 p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Compass aria-hidden="true" className="size-3.5 text-primary" />
          {uiText('Legacy Orchestrator')}
        </span>
        <span className="text-micro tabular-nums text-muted-foreground">
          {followed.length === 1
            ? uiText('1 followed thread')
            : uiText('{value0} followed threads', { value0: followed.length })}
        </span>
      </div>
      <p className="text-muted-foreground">
        {uiText(
          'Bot Orchestrator is replaced by Director threads, which keep full project tools, crew delegation, and inline approvals. Your legacy list stays intact until you turn it off.',
        )}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {captainsSupported(snapshot) && (
          <Button
            type="button"
            size="sm"
            disabled={!canMigrate}
            onClick={() => void startCaptain()}
          >
            <Compass aria-hidden="true" className="size-3.5" />
            {migrating
              ? uiText('Starting Director…')
              : uiText('Start a Director with these threads')}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canTurnOff}
          onClick={() => void orchestrator.follow(null)}
        >
          {uiText('Turn off legacy Orchestrator')}
        </Button>
      </div>
      {working && (
        <p role="status" className="text-micro text-muted-foreground">
          {uiText('Wait for this Bot turn to finish before turning off legacy Orchestrator.')}
        </p>
      )}
      {(error || migrateError) && (
        <p role="alert" className="text-micro text-destructive">
          {migrateError || error}
        </p>
      )}
      {(decisions.length > 0 || workers.length > 0) && (
        <details className="border-t border-border-hairline pt-2">
          <summary className="cursor-pointer text-micro font-medium text-muted-foreground hover:text-foreground">
            {uiText('Legacy followed threads')} ({workers.length})
          </summary>
          <div className="mt-2 space-y-2">
            <DecisionQueue
              decisions={decisions}
              clientFor={orchestrator.clientFor}
              onOpen={(decision) =>
                open({
                  source: decision.source,
                  taskId: decision.taskId,
                  title: decision.taskTitle,
                })
              }
            />
            {!!workers.length && (
              <WorkerList
                workers={workers}
                disabled={!canTurnOff}
                onOpen={open}
                onDetach={(worker) =>
                  void orchestrator.follow(followed.filter((id) => id !== worker.id))
                }
              />
            )}
          </div>
        </details>
      )}
    </section>
  )
}
