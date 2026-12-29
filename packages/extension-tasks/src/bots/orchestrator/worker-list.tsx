import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { Task } from '@dovo/studio-core'
import { Button, cn } from '@dovo/studio-ui'
import { useTaskNow } from '../../list/task-clock'
import { taskPresentation } from '../../list/task-presentation'
import { workerStateLabels, type Worker, type WorkerState } from './workers'

const dotClass: Record<WorkerState, string> = {
  waiting: 'bg-status-warning',
  running: 'bg-status-info',
  failed: 'bg-status-error',
  stopped: 'bg-muted-foreground/60',
  done: 'bg-status-success',
  idle: 'bg-muted-foreground/60',
  offline: 'bg-muted-foreground/40',
  unavailable: 'bg-muted-foreground/40',
}

export function WorkerDot({ state }: { state: WorkerState }) {
  return <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dotClass[state])} />
}

function WorkerTime({ task, waiting }: { task: Task; waiting: boolean }) {
  const now = useTaskNow(task, waiting, true)
  const { time } = taskPresentation(task, waiting, now)
  return time ? <span className="tabular-nums"> · {time}</span> : null
}

export function WorkerList({
  workers,
  disabled,
  onOpen,
  onDetach,
}: {
  workers: readonly Worker[]
  disabled: boolean
  onOpen: (worker: Worker) => void
  onDetach: (worker: Worker) => void
}) {
  const uiText = useInterfaceText()
  return (
    <ul aria-label={uiText('Followed threads')}>
      {workers.map((worker) => (
        <li
          key={worker.id}
          data-worker={worker.id}
          data-worker-state={worker.state}
          className="flex min-w-0 items-center gap-2 py-0.5"
        >
          <WorkerDot state={worker.state} />
          <button
            type="button"
            disabled={!worker.task}
            className="min-w-0 flex-1 truncate text-left font-medium text-foreground enabled:hover:underline focus-visible:outline-2 focus-visible:outline-primary disabled:text-muted-foreground"
            title={worker.title}
            onClick={() => onOpen(worker)}
          >
            {worker.title || uiText('Unavailable thread')}
          </button>
          {worker.remote && worker.source && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
              {worker.source.name}
            </span>
          )}
          <span className="shrink-0 text-micro text-muted-foreground">
            {uiText(workerStateLabels[worker.state])}
            {worker.task && (worker.state === 'running' || worker.state === 'waiting') && (
              <WorkerTime task={worker.task} waiting={worker.state === 'waiting'} />
            )}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro"
            disabled={disabled}
            aria-label={uiText('Detach {value0}', {
              value0: worker.title || uiText('Unavailable thread'),
            })}
            onClick={() => onDetach(worker)}
          >
            {uiText('Detach')}
          </Button>
        </li>
      ))}
    </ul>
  )
}
