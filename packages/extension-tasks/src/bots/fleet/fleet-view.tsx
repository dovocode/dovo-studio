import { useEffect, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotAvatar, Button } from '@dovo/studio-ui'
import { phaseLabels, readBotComputerPhase } from '@dovo/extension-runtime/bot-computer'
import type { TaskEntry, TaskSource } from '../../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../../list/task-row-actions'
import { requestBotComputer } from '../computer-request'
import { DecisionQueue } from '../orchestrator/decision-queue'
import { workerDecisions } from '../orchestrator/workers'
import { useBotActions } from '../use-bot-actions'
import { useNow } from '../use-now'
import {
  fleetRows,
  fleetStateLabels,
  fleetSummary,
  untilText,
  type FleetRow,
  type FleetState,
} from './fleet-model'

const stateTones = {
  'needs-input': 'text-status-warning',
  running: 'text-status-info',
  paused: 'text-muted-foreground',
  failed: 'text-status-danger',
  offline: 'text-muted-foreground',
  idle: 'text-muted-foreground',
} as const satisfies Record<FleetState, string>

const dollars = (value: number) =>
  value.toLocaleString(undefined, { style: 'currency', currency: 'USD' })

/** Every Bot on every saved computer, with the Bots that need a person first. */
export function BotFleet({
  entries,
  sources,
  disabled,
  onOpen,
}: {
  entries: readonly TaskEntry[]
  sources: readonly TaskSource[]
  disabled: boolean
  onOpen: (entry: TaskEntry) => void
}) {
  const uiText = useInterfaceText()
  const now = useNow(30_000)
  const actions = useBotActions()
  const store = useTaskActionStore()
  const rows = fleetRows(entries, sources, now)
  const summary = fleetSummary(rows)
  const [bulkBusy, setBulkBusy] = useState<'' | 'pause' | 'resume'>('')
  const onlineRows = rows.filter((row) => row.entry.source.online)
  const pausableRows = onlineRows.filter((row) => !row.paused)
  const resumableRows = onlineRows.filter((row) => row.paused)
  const setAllPaused = async (paused: boolean) => {
    const targets = paused ? pausableRows : resumableRows
    if (!targets.length || bulkBusy) return
    setBulkBusy(paused ? 'pause' : 'resume')
    try {
      for (const row of targets) {
        await actions.setPaused(row.entry, paused)
      }
    } finally {
      setBulkBusy('')
    }
  }
  // The same queue that Orchestrators use, with each Bot as its own worker.
  const decisions = workerDecisions(
    rows.map(({ entry }) => ({
      id: entry.key,
      taskId: entry.task.id,
      title: entry.task.title,
      state: 'waiting' as const,
      remote: false,
      task: entry.task,
      source: entry.source,
    })),
  )
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-6 text-xs">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-lg font-semibold">{uiText('Bot Fleet')}</h2>
          <p className="text-muted-foreground tabular-nums">
            {uiText('{value0} Bots · {value1} running · {value2} need you · {value3} today', {
              value0: summary.total,
              value1: summary.running,
              value2: summary.needsInput,
              value3: dollars(summary.spentTodayUsd),
            })}
          </p>
        </div>
        {onlineRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {pausableRows.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={disabled || !!bulkBusy || !!actions.busyKey}
                onClick={() => void setAllPaused(true)}
              >
                {bulkBusy === 'pause' ? 'Pausing…' : `Pause all (${pausableRows.length})`}
              </Button>
            )}
            {resumableRows.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={disabled || !!bulkBusy || !!actions.busyKey}
                onClick={() => void setAllPaused(false)}
              >
                {bulkBusy === 'resume' ? 'Resuming…' : `Resume all (${resumableRows.length})`}
              </Button>
            )}
          </div>
        )}
      </header>
      {actions.error && (
        <p role="alert" className="text-destructive">
          {actions.error}
        </p>
      )}
      <DecisionQueue
        decisions={decisions}
        clientFor={(source) => taskActionClient(store, source)}
        onOpen={(decision) => {
          const row = rows.find(({ entry }) => entry.key === decision.worker.id)
          if (row) onOpen(row.entry)
        }}
      />
      <ul
        aria-label={uiText('Bot Fleet')}
        className="divide-y divide-border-hairline border-y border-border-hairline empty:hidden"
      >
        {rows.map((row) => (
          <FleetListRow
            key={row.entry.key}
            row={row}
            now={now}
            disabled={disabled}
            busy={actions.busyKey === row.entry.key}
            onOpen={() => onOpen(row.entry)}
            onTakeover={() => {
              requestBotComputer(row.entry.task.id, true)
              onOpen(row.entry)
            }}
            onPause={() => void actions.setPaused(row.entry, !row.paused)}
          />
        ))}
      </ul>
    </div>
  )
}

function nextWakeup({ paused, wakeups }: FleetRow, now: number) {
  if (wakeups.state === 'none') return 'None'
  // A paused Bot fires no wakeups, whatever their schedule says.
  if (paused || wakeups.state === 'paused') return 'Paused'
  if (wakeups.state === 'quiet') return 'Quiet hours'
  return wakeups.next ? untilText(wakeups.next.at, now) : 'None'
}

function FleetListRow({
  row,
  now,
  disabled,
  busy,
  onOpen,
  onTakeover,
  onPause,
}: {
  row: FleetRow
  now: number
  disabled: boolean
  busy: boolean
  onOpen: () => void
  onTakeover: () => void
  onPause: () => void
}) {
  const uiText = useInterfaceText()
  const { entry, state } = row
  const { task, source } = entry
  const facts = [
    { label: 'Open work', value: String(row.openItems) },
    ...(row.workers
      ? [
          {
            label: 'Followed threads',
            value: row.workers.waiting
              ? uiText('{value0} ({value1} waiting)', {
                  value0: row.workers.total,
                  value1: row.workers.waiting,
                })
              : String(row.workers.total),
          },
        ]
      : []),
    { label: 'Spend today', value: dollars(row.spentTodayUsd) },
    {
      label: 'Next wakeup',
      value: uiText(nextWakeup(row, now)),
    },
  ]
  return (
    <li
      data-fleet-bot={task.id}
      data-state={state}
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5"
    >
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
        <BotAvatar
          avatar={task.bot?.avatar}
          name={task.title}
          className="size-7 shrink-0 rounded-full [&>svg]:size-3.5"
        />
        <div className="min-w-0">
          <h3 className="truncate font-medium">{task.title}</h3>
          <p className="truncate text-muted-foreground">
            <span className={stateTones[state]}>{uiText(fleetStateLabels[state])}</span>
            {' · '}
            {source.name}
          </p>
        </div>
      </div>
      <dl className="flex flex-[2] basis-72 flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
        {facts.map((fact) => (
          <div key={fact.label} className="flex gap-1">
            <dt>{uiText(fact.label)}</dt>
            <dd className="tabular-nums text-foreground">{fact.value}</dd>
          </div>
        ))}
        {row.desktop && (
          <div className="flex gap-1">
            <dt>{uiText('Desktop')}</dt>
            <dd className="text-foreground">
              <DesktopState entry={entry} />
            </dd>
          </div>
        )}
      </dl>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
          disabled={busy || !source.online}
          aria-label={uiText(row.paused ? 'Resume {value0}' : 'Pause {value0}', {
            value0: task.title,
          })}
          onClick={onPause}
        >
          {uiText(row.paused ? 'Resume' : 'Pause')}
        </Button>
        {row.desktop && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
            disabled={disabled || !source.online}
            onClick={onTakeover}
          >
            {uiText('Take over')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2.5 text-xs"
          disabled={disabled}
          onClick={onOpen}
        >
          {uiText('Open')}
        </Button>
      </div>
    </li>
  )
}

/** Desktop state comes from Docker on the Bot's computer, so each row reads its own slowly. */
function DesktopState({ entry }: { entry: TaskEntry }) {
  const uiText = useInterfaceText()
  const store = useTaskActionStore()
  const { source, task } = entry
  const supported = source.online && source.snapshot?.botDesktopLifecycleSupported === true
  const [phase, setPhase] = useState<keyof typeof phaseLabels>()
  useEffect(() => {
    if (!supported) return
    let live = true
    const read = () =>
      void readBotComputerPhase(taskActionClient(store, source).request, task.id)
        .then((next) => {
          if (live) setPhase(next)
        })
        // Keep the last known state. The next reading replaces it.
        .catch(() => {})
    read()
    const timer = setInterval(() => {
      if (!document.hidden) read()
    }, 20_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [supported, store, source.runtimeId, task.id])
  return <span>{uiText(supported && phase ? phaseLabels[phase] : 'On')}</span>
}
