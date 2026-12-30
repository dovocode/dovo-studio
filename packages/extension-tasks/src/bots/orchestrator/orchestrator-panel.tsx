import { useMemo } from 'react'
import { silentOrchestratorTurn } from '@dovo/protocol'
import { useConfirmation, useStudioHost, type Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { ExecutionGraphPanel } from '../../detail/execution-graph-panel'
import { DecisionQueue } from './decision-queue'
import { FollowPicker } from './follow-picker'
import { PreflightDialog } from './preflight-dialog'
import { orchestratorSupported, useOrchestrator, type Orchestrator } from './use-orchestrator'
import { WorkerList } from './worker-list'
import {
  MAX_FOLLOWED_THREADS,
  finishedWorkers,
  pausableWorkers,
  resumableWorkers,
  workerDecisions,
  type Worker,
} from './workers'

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

function BatchToolbar({ orchestrator, bot }: { orchestrator: Orchestrator; bot: Task }) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(bot.id)
  const { workers, busy, connected } = orchestrator
  const finished = finishedWorkers(workers)
  const waiting = workers.filter((worker) => worker.state === 'waiting')
  const running = pausableWorkers(workers)
  const stopped = resumableWorkers(workers)
  const disabled = !connected || !!busy
  const botWorking = bot.status === 'running'
  const titles = (items: readonly Worker[]) => items.map((worker) => worker.title).join('\n')
  if (!finished.length && !waiting.length && !running.length && !stopped.length) return null
  return (
    <div
      role="toolbar"
      aria-label={uiText('All followed threads')}
      className="flex flex-wrap gap-1"
    >
      {!!finished.length && (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || botWorking}
          onClick={() => {
            const ids = new Set(finished.map((worker) => worker.id))
            void orchestrator.follow(
              workers.filter((worker) => !ids.has(worker.id)).map((worker) => worker.id),
            )
          }}
        >
          {uiText('Detach finished ({value0})', { value0: finished.length })}
        </Button>
      )}
      {!!waiting.length && (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => void orchestrator.summarizeBlocked(waiting)}
        >
          {uiText('Summarize blocked ({value0})', { value0: waiting.length })}
        </Button>
      )}
      {!!running.length && (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={async () => {
            if (
              await confirm({
                title: uiText('Pause {value0} running threads?', { value0: running.length }),
                description: uiText(
                  'Each thread stops its current turn and keeps its work. Use Resume all to continue.',
                ),
                details: titles(running),
                confirmLabel: uiText('Pause all'),
              })
            )
              await orchestrator.pause(running)
          }}
        >
          {uiText('Pause all ({value0})', { value0: running.length })}
        </Button>
      )}
      {!!stopped.length && (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={async () => {
            if (
              await confirm({
                title: uiText('Resume {value0} stopped threads?', { value0: stopped.length }),
                description: uiText('Each thread starts a new turn and continues its work.'),
                details: titles(stopped),
                confirmLabel: uiText('Resume all'),
              })
            )
              await orchestrator.resume(stopped)
          }}
        >
          {uiText('Resume all ({value0})', { value0: stopped.length })}
        </Button>
      )}
    </div>
  )
}

/** The Orchestrator cockpit: workers, decisions, batch actions and the follow picker. */
export function OrchestratorPanel({
  bot,
  onOpenTask,
  onChangeHarness,
}: {
  bot: Task
  onOpenTask?: (taskId: string) => void
  onChangeHarness?: () => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const orchestrator = useOrchestrator(bot)
  const { workers, sources, snapshot, connected, activeRuntimeId, busy, error } = orchestrator
  const decisions = useMemo(() => workerDecisions(workers), [workers])
  if (!orchestratorSupported(snapshot) || !bot.bot) return null
  const followed = bot.bot.followedThreadIds
  const working = bot.status === 'running'
  const canChange = connected && !busy && !working
  const sharing = uiText(
    'Following shares only the thread title and status with this Bot. Answer questions and approve in the original thread. Detaching preserves drafts.',
  )
  const open = (worker: Pick<Worker, 'source' | 'taskId' | 'title'>) => {
    const local = worker.source?.runtimeId === activeRuntimeId
    if (local && onOpenTask) onOpenTask(worker.taskId)
    else openWorkerThread(host, worker, local)
  }
  return (
    <section
      aria-label={uiText('Orchestrator')}
      className="space-y-2 border-b border-border-hairline pb-2 text-xs"
    >
      <div className="flex items-center gap-2">
        <h3 className="shrink-0 font-medium">{uiText('Orchestrator')}</h3>
        {!followed && <p className="min-w-0 flex-1 truncate text-muted-foreground">{sharing}</p>}
        <Button
          size="sm"
          variant={followed ? 'ghost' : 'outline'}
          className="ml-auto h-7 px-2.5 text-xs"
          aria-pressed={!!followed}
          disabled={!canChange}
          onClick={() => void (followed ? orchestrator.follow(null) : orchestrator.enable())}
        >
          {followed ? uiText('Turn off Orchestrator') : uiText('Enable read-only Orchestrator')}
        </Button>
      </div>
      {followed && <p className="text-muted-foreground">{sharing}</p>}
      {working && followed && (
        <p role="status" className="text-muted-foreground">
          {uiText('You can change followed threads when this Bot finishes its turn.')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {followed && (
        <>
          {silentOrchestratorTurn(bot) && (
            <div role="status" className="flex flex-wrap items-center gap-2">
              {uiText('This turn ended without a reply.')}
              <Button size="sm" variant="outline" onClick={() => onOpenTask?.(bot.id)}>
                {uiText('View work')}
              </Button>
              <Button
                size="sm"
                disabled={!connected || !!busy}
                onClick={() => void orchestrator.requestSummary()}
              >
                {uiText('Request summary')}
              </Button>
            </div>
          )}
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
              disabled={!canChange}
              onOpen={open}
              onDetach={(worker) =>
                void orchestrator.follow(followed.filter((id) => id !== worker.id))
              }
            />
          )}
          <BatchToolbar orchestrator={orchestrator} bot={bot} />
          <ExecutionGraphPanel task={bot} />
          {followed.length >= MAX_FOLLOWED_THREADS ? (
            <p role="status" className="text-muted-foreground">
              {uiText('This Bot follows the most threads it can. Detach one to follow another.')}
            </p>
          ) : (
            <FollowPicker
              sources={sources}
              botRuntimeId={activeRuntimeId}
              followed={followed}
              otherComputers={
                snapshot?.orchestratorPreflightSupported === true && sources.length > 1
              }
              disabled={!canChange}
              onFollow={(id) => void orchestrator.follow([...followed, id])}
            />
          )}
        </>
      )}
      <PreflightDialog
        preflight={orchestrator.preflight}
        busy={!!busy}
        onClose={orchestrator.closePreflight}
        onConfirm={() => void orchestrator.confirmPreflight()}
        onChangeHarness={
          onChangeHarness &&
          (() => {
            orchestrator.closePreflight()
            onChangeHarness()
          })
        }
      />
    </section>
  )
}
