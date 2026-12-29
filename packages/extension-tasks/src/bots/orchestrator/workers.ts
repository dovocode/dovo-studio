import {
  approvalRequestText,
  notificationQuestion,
  parseStudioReference,
  questionRequestText,
  studioReference,
  taskInputVisible,
  taskIsWorking,
  type NotificationQuestion,
} from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import type { TaskSource } from '../../list/task-collection'

/** The runtime accepts at most this many followed threads. */
export const MAX_FOLLOWED_THREADS = 32
const PICKER_LIMIT = 8

export type WorkerState =
  | 'waiting'
  | 'running'
  | 'failed'
  | 'stopped'
  | 'done'
  | 'idle'
  | 'offline'
  | 'unavailable'

export const workerStateLabels = {
  waiting: 'Needs your input',
  running: 'Running',
  failed: 'Failed',
  stopped: 'Stopped',
  done: 'Done',
  idle: 'Not started',
  offline: 'Offline',
  unavailable: 'Unavailable thread',
} satisfies Record<WorkerState, string>

export type Worker = {
  /** The followed ID exactly as the Bot stores it. */
  id: string
  taskId: string
  title: string
  state: WorkerState
  remote: boolean
  task?: Task
  source?: TaskSource
}

type Bot = Pick<Task, 'id' | 'bot'>

const humanInputs = (source: TaskSource) => [
  ...(source.snapshot?.approvals ?? []),
  ...(source.snapshot?.questions ?? []),
  ...(source.snapshot?.secureInputs ?? []),
]

function taskState(task: Task, source: TaskSource): WorkerState {
  if (!source.online) return 'offline'
  const { tasks } = source.workspace
  if (humanInputs(source).some((input) => taskInputVisible(tasks, task.id, input))) return 'waiting'
  if (taskIsWorking(task)) return 'running'
  if (task.status === 'failed') return 'failed'
  if (task.status === 'cancelled') return 'stopped'
  return task.status === 'draft' ? 'idle' : 'done'
}

/** A bare ID belongs to the Bot's computer. A Studio reference names its own computer. */
function locate(id: string, sources: readonly TaskSource[], botRuntimeId: string | null) {
  const reference = parseStudioReference(id)
  if (!reference || reference.runtimeId === 'local')
    return {
      taskId: reference?.id ?? id,
      source: sources.find((source) => source.runtimeId === botRuntimeId),
    }
  return {
    taskId: reference.id,
    source: sources.find(
      (source) =>
        source.snapshot?.runtimeId === reference.runtimeId ||
        source.runtimeId === reference.runtimeId,
    ),
  }
}

export function followedWorkers(
  bot: Bot,
  sources: readonly TaskSource[],
  botRuntimeId: string | null,
): Worker[] {
  return (bot.bot?.followedThreadIds ?? []).map((id) => {
    const { taskId, source } = locate(id, sources, botRuntimeId)
    const task = source?.workspace.tasks.find((entry) => entry.id === taskId)
    return {
      id,
      taskId,
      title: task?.title ?? '',
      state:
        task && source
          ? taskState(task, source)
          : source?.online === false
            ? 'offline'
            : 'unavailable',
      remote: source ? source.runtimeId !== botRuntimeId : !!parseStudioReference(id),
      task,
      source,
    }
  })
}

export function workerCounts(workers: readonly Worker[]) {
  const count = (state: WorkerState) => workers.filter((worker) => worker.state === state).length
  return {
    running: count('running'),
    waiting: count('waiting'),
    done: count('done'),
    failed: count('failed'),
    offline: count('offline'),
  }
}

export const finishedWorkers = (workers: readonly Worker[]) =>
  workers.filter((worker) => worker.state === 'done')

/** Only a turn with a known run can be stopped without racing a newer turn. */
export const pausableWorkers = (workers: readonly Worker[]) =>
  workers.filter((worker) => worker.state === 'running' && !!worker.task?.activeRunId)

/** A stopped turn stays resumable until its thread receives another message. */
export const resumableWorkers = (workers: readonly Worker[]) =>
  workers.filter((worker) => worker.state === 'stopped')

export type FollowCandidate = {
  id: string
  task: Task
  source: TaskSource
  state: WorkerState
  remote: boolean
}

const pickerRank: Record<WorkerState, number> = {
  waiting: 0,
  running: 1,
  failed: 2,
  stopped: 2,
  done: 2,
  idle: 3,
  offline: 4,
  unavailable: 4,
}
const updatedAt = (task: Task) => task.updatedAt ?? task.createdAt

const canBeFollowed = (task: Task) =>
  !task.example && !task.bot && !task.replica && !task.archivedAt

export function followReference(
  task: Pick<Task, 'id'>,
  source: Pick<TaskSource, 'runtimeId' | 'snapshot'>,
  botRuntimeId: string | null,
) {
  return source.runtimeId === botRuntimeId
    ? task.id
    : studioReference(source.snapshot?.runtimeId ?? source.runtimeId ?? '', 'thread', task.id)
}

/** The first threads worth following: waiting, then running, then the most recent. */
export function followCandidates({
  sources,
  botRuntimeId,
  followed,
  query,
  otherComputers,
}: {
  sources: readonly TaskSource[]
  botRuntimeId: string | null
  followed: readonly string[]
  query: string
  otherComputers: boolean
}): FollowCandidate[] {
  const needle = query.trim().toLowerCase()
  return sources
    .filter((source) => source.runtimeId === botRuntimeId || (otherComputers && source.online))
    .flatMap((source) =>
      source.workspace.tasks
        .filter(
          (task) => canBeFollowed(task) && (!needle || task.title.toLowerCase().includes(needle)),
        )
        .map((task) => ({
          id: followReference(task, source, botRuntimeId),
          task,
          source,
          state: taskState(task, source),
          remote: source.runtimeId !== botRuntimeId,
        })),
    )
    .filter((candidate) => !followed.includes(candidate.id))
    .sort(
      (a, b) =>
        pickerRank[a.state] - pickerRank[b.state] ||
        updatedAt(b.task).localeCompare(updatedAt(a.task)),
    )
    .slice(0, PICKER_LIMIT)
}

export type FollowGroup = 'waiting' | 'running' | 'recent'

export function groupCandidates(candidates: readonly FollowCandidate[]) {
  const group = (candidate: FollowCandidate): FollowGroup =>
    candidate.state === 'waiting' || candidate.state === 'running' ? candidate.state : 'recent'
  return (['waiting', 'running', 'recent'] as const)
    .map((id) => ({ id, candidates: candidates.filter((entry) => group(entry) === id) }))
    .filter(({ candidates }) => candidates.length > 0)
}

type DecisionOwner = {
  key: string
  requestId: string
  /** The thread that asked. A subagent's request keeps the subagent here. */
  taskId: string
  taskTitle: string
  worker: Worker
  source: TaskSource
  projectName?: string
  title: string
  detail: string
  createdAt?: string
}
export type WorkerDecision = DecisionOwner &
  (
    | { kind: 'approval'; allowOnce: boolean }
    | { kind: 'question'; quick?: NotificationQuestion }
    | { kind: 'secure-input' }
  )

/** Every request a person must answer across the followed threads and their subagents. */
export function workerDecisions(workers: readonly Worker[]): WorkerDecision[] {
  const seen = new Set<string>()
  return workers
    .flatMap((worker): WorkerDecision[] => {
      const { source, task } = worker
      if (!source?.online || !task || !source.snapshot) return []
      const { tasks, repositories } = source.workspace
      const owner = (
        kind: WorkerDecision['kind'],
        request: { id: string; taskId: string; createdAt?: string },
      ) => {
        const asker = tasks.find((entry) => entry.id === request.taskId) ?? task
        return {
          key: JSON.stringify([source.runtimeId, kind, request.id]),
          requestId: request.id,
          taskId: request.taskId,
          taskTitle: asker.title,
          worker,
          source,
          projectName: repositories.find(
            (entry) => entry.id === asker.repositoryId && entry.kind !== 'scratch',
          )?.name,
          createdAt: request.createdAt,
        }
      }
      const visible = <T extends { taskId: string }>(items: readonly T[] | undefined) =>
        (items ?? []).filter((item) => taskInputVisible(tasks, task.id, item))
      return [
        ...visible(source.snapshot.approvals).map((approval) => ({
          ...owner('approval', approval),
          kind: 'approval' as const,
          title: approval.title,
          detail: approvalRequestText(approval),
          allowOnce: approval.scopes?.once !== false,
        })),
        ...visible(source.snapshot.questions).map((question) => ({
          ...owner('question', question),
          kind: 'question' as const,
          title: question.prompt.title,
          detail: questionRequestText(question),
          quick: notificationQuestion(question.prompt),
        })),
        ...visible(source.snapshot.secureInputs).map((request) => ({
          ...owner('secure-input', request),
          kind: 'secure-input' as const,
          title: '',
          detail: '',
        })),
      ]
    })
    .filter((decision) => !seen.has(decision.key) && seen.add(decision.key))
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
}

/** Orchestrators on the thread's own computer, plus Bots elsewhere that can follow it. */
export function attachTargets({
  task,
  source,
  sources,
}: {
  task: Task
  source: Pick<TaskSource, 'runtimeId' | 'snapshot'>
  sources: readonly TaskSource[]
}) {
  if (!canBeFollowed(task)) return []
  return sources.flatMap((botSource) => {
    const own = botSource.runtimeId === source.runtimeId
    const snapshot = botSource.snapshot
    if (!botSource.online || !snapshot?.botOrchestratorSupported) return []
    if (!own && !snapshot.orchestratorPreflightSupported) return []
    return botSource.workspace.tasks.flatMap((bot) => {
      const followed = bot.bot?.followedThreadIds
      if (!bot.bot || !followed || bot.archivedAt || bot.replica) return []
      const id = followReference(task, source, botSource.runtimeId)
      return [
        {
          bot,
          source: botSource,
          id,
          attached: followed.includes(id),
          full: followed.length >= MAX_FOLLOWED_THREADS,
        },
      ]
    })
  })
}
export type AttachTarget = ReturnType<typeof attachTargets>[number]

export const nextFollowed = (target: AttachTarget) => {
  const followed = target.bot.bot?.followedThreadIds ?? []
  return target.attached ? followed.filter((id) => id !== target.id) : [...followed, target.id]
}
