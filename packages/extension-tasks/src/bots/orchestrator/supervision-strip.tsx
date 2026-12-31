import { ChevronDown, ChevronRight, Network } from 'lucide-react'
import { useState } from 'react'
import type { Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { OrchestratorPanel } from './orchestrator-panel'
import { orchestratorSupported, useFleetSources } from './use-orchestrator'
import { WorkerDot } from './worker-list'
import { followedWorkers, workerCounts, type WorkerState } from './workers'

/** Stays above an Orchestrator's conversation, so worker states are visible while chatting. */
export function SupervisionStrip({
  bot,
  onOpenTask,
  onChangeHarness,
}: {
  bot: Task
  onOpenTask: (taskId: string) => void
  onChangeHarness?: () => void
}) {
  return bot.bot?.followedThreadIds ? (
    <ActiveSupervisionStrip bot={bot} onOpenTask={onOpenTask} onChangeHarness={onChangeHarness} />
  ) : null
}

function ActiveSupervisionStrip({
  bot,
  onOpenTask,
  onChangeHarness,
}: Parameters<typeof SupervisionStrip>[0]) {
  const uiText = useInterfaceText()
  const [expanded, setExpanded] = useState(false)
  const { sources, activeRuntimeId, snapshot } = useFleetSources()
  if (!orchestratorSupported(snapshot)) return null
  const workers = followedWorkers(bot, sources, activeRuntimeId)
  const counts = workerCounts(workers)
  const pills: readonly [WorkerState, string, number][] = [
    ['waiting', uiText('{value0} waiting', { value0: counts.waiting }), counts.waiting],
    ['running', uiText('{value0} running', { value0: counts.running }), counts.running],
    ['failed', uiText('{value0} failed', { value0: counts.failed }), counts.failed],
    ['done', uiText('{value0} done', { value0: counts.done }), counts.done],
    ['offline', uiText('{value0} offline', { value0: counts.offline }), counts.offline],
  ]
  return (
    <section
      aria-label={uiText('Orchestrator supervision')}
      data-supervision-strip
      className="shrink-0 border-b bg-card/60 text-xs"
    >
      <div className="mx-auto flex w-full max-w-[var(--chat-max)] flex-wrap items-center gap-x-3 gap-y-1 px-5 py-1.5">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Network aria-hidden="true" className="size-3.5 text-muted-foreground" />
          {uiText('Following {value0}', { value0: workers.length })}
        </span>
        <span role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {pills.map(
            ([state, label, count]) =>
              count > 0 && (
                <span key={state} className="inline-flex items-center gap-1 tabular-nums">
                  <WorkerDot state={state} />
                  {label}
                </span>
              ),
          )}
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-6 gap-1 px-2 text-micro"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? (
            <ChevronDown aria-hidden="true" className="size-3" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3" />
          )}
          {expanded ? uiText('Hide workers') : uiText('Manage workers')}
        </Button>
      </div>
      {expanded && (
        <div className="mx-auto max-h-[50cqh] w-full max-w-[var(--chat-max)] overflow-y-auto overscroll-contain px-5 pb-3">
          <OrchestratorPanel
            bot={bot}
            onOpenTask={(taskId) => {
              if (taskId === bot.id) setExpanded(false)
              else onOpenTask(taskId)
            }}
            onChangeHarness={onChangeHarness}
          />
        </div>
      )}
    </section>
  )
}
