import { taskFamilyIds, taskIsWorking, type Task } from '@dovo/protocol'
import { botWakeupState, type WakeupState } from '../wakeup-state'
import type { TaskEntry, TaskSource } from '../../list/task-collection'
import { followedWorkers, workerCounts } from '../orchestrator/workers'

export type FleetState = 'needs-input' | 'running' | 'paused' | 'failed' | 'offline' | 'idle'

export const fleetStateLabels = {
  'needs-input': 'Needs input',
  running: 'Running',
  paused: 'Paused',
  failed: 'Failed',
  offline: 'Offline',
  idle: 'Idle',
} satisfies Record<FleetState, string>

export type FleetRow = {
  entry: TaskEntry
  state: FleetState
  /** Work stays held even while the current turn still runs. */
  paused: boolean
  openItems: number
  workers?: { total: number; waiting: number }
  desktop: boolean
  spentTodayUsd: number
  wakeups: WakeupState
}

const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0)

/** Estimated cost of the turns that a Bot and its delegated threads started today. */
export function spentToday(tasks: readonly Task[], botId: string, now: number) {
  const family = taskFamilyIds(tasks, botId)
  const since = startOfDay(now)
  return tasks
    .filter((task) => task.id === botId || family.has(task.id))
    .flatMap((task) => task.turns ?? [])
    .filter((turn) => Date.parse(turn.startedAt) >= since)
    .reduce((total, turn) => total + (turn.estimatedCostUsd ?? 0), 0)
}

function fleetState({ task, source, needsInput }: TaskEntry): FleetState {
  if (!source.online) return 'offline'
  if (needsInput) return 'needs-input'
  if (taskIsWorking(task)) return 'running'
  if (task.bot?.state === 'paused') return 'paused'
  return task.status === 'failed' ? 'failed' : 'idle'
}

const order: FleetState[] = ['needs-input', 'failed', 'running', 'idle', 'paused', 'offline']

export function fleetRows(
  entries: readonly TaskEntry[],
  sources: readonly TaskSource[],
  now: number,
): FleetRow[] {
  return entries
    .filter(({ task }) => task.bot && !task.archivedAt && !task.delegation && !task.replica)
    .map((entry) => {
      const { task, source } = entry
      const workers = followedWorkers(task, sources, source.runtimeId)
      return {
        entry,
        state: fleetState(entry),
        paused: task.bot?.state === 'paused',
        openItems: (source.snapshot?.botItems ?? []).filter(
          (item) => item.botId === task.id && item.status !== 'done' && item.status !== 'canceled',
        ).length,
        ...(task.bot?.followedThreadIds
          ? { workers: { total: workers.length, waiting: workerCounts(workers).waiting } }
          : {}),
        desktop: task.bot?.desktop === true && source.snapshot?.botDesktopSupported === true,
        spentTodayUsd: spentToday(source.workspace.tasks, task.id, now),
        wakeups: botWakeupState(task.bot, now),
      }
    })
    .sort(
      (a, b) =>
        order.indexOf(a.state) - order.indexOf(b.state) ||
        a.entry.task.title.localeCompare(b.entry.task.title),
    )
}

export function fleetSummary(rows: readonly FleetRow[]) {
  const count = (state: FleetState) => rows.filter((row) => row.state === state).length
  return {
    total: rows.length,
    running: count('running'),
    needsInput: count('needs-input'),
    spentTodayUsd: rows.reduce((total, row) => total + row.spentTodayUsd, 0),
  }
}

/** "in 5m", "in 3h" or "in 2d". Times that passed run as soon as the Bot can. */
export function untilText(at: number, now: number) {
  const minutes = Math.ceil((at - now) / 60_000)
  if (minutes <= 0) return 'due now'
  if (minutes < 60) return `in ${minutes}m`
  return minutes < 1440 ? `in ${Math.round(minutes / 60)}h` : `in ${Math.round(minutes / 1440)}d`
}
