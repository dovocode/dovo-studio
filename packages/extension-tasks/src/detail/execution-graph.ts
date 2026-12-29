import {
  THREAD_DESIRED_STATE_LABELS,
  buildThreadTree,
  threadChildRows,
  threadNeedsInput,
  type NestedThread,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import type { StudioThreadReference } from '@dovo/studio-core'
import { collectTasks, taskCollectionKey, type TaskSource } from '../list/task-collection'
import { followedWorkers } from '../bots/orchestrator/workers'

export type GraphState =
  | 'waiting'
  | 'running'
  | 'failed'
  | 'stopped'
  | 'done'
  | 'idle'
  | 'offline'
  | 'unavailable'
export type GraphRelation = 'follows' | 'spawned' | 'waits' | 'races'
export type GraphNode = {
  key: string
  kind: 'thread' | 'agent' | 'barrier' | 'race'
  /** How the parent node relates to this one. The root has none. */
  relation?: GraphRelation
  title: string
  state: GraphState
  detail?: string
  target?: StudioThreadReference
  children: readonly GraphNode[]
}

const phaseStates: Record<NestedThread['phase'], GraphState> = {
  connecting: 'idle',
  draft: 'idle',
  running: 'running',
  waiting: 'waiting',
  'needs-input': 'waiting',
  completed: 'done',
  review: 'done',
  failed: 'failed',
  stopped: 'stopped',
  stopping: 'stopped',
}

function threadGraphNode(thread: NestedThread, relation: GraphRelation): GraphNode {
  return {
    key: `${relation}:${thread.key}`,
    kind: thread.nativeAgentKey ? 'agent' : 'thread',
    relation,
    title: thread.title,
    state: !thread.online
      ? 'offline'
      : threadNeedsInput(thread)
        ? 'waiting'
        : phaseStates[thread.phase],
    detail: thread.computerName,
    target: {
      runtimeId: thread.runtimeId,
      ...(thread.runtimeIdentity ? { runtimeIdentity: thread.runtimeIdentity } : {}),
      threadId: thread.threadId,
      title: thread.title,
      ...(thread.nativeAgentKey ? { nativeAgentKey: thread.nativeAgentKey } : {}),
    },
    children: thread.children.map((child) => threadGraphNode(child, 'spawned')),
  }
}

function barrierNode(
  barrier: ThreadWaitBarrier,
  titleOf: (target: ThreadWaitBarrier['targets'][number]) => string,
  runtimeId: string | null,
): GraphNode {
  return {
    key: `barrier:${barrier.id}`,
    kind: 'barrier',
    relation: 'waits',
    title: barrier.mode,
    state:
      barrier.status === 'waiting' || barrier.status === 'dispatching'
        ? 'waiting'
        : barrier.status === 'triggered'
          ? 'done'
          : barrier.status === 'failed'
            ? 'failed'
            : 'stopped',
    children: barrier.targets.map((target) => ({
      key: `barrier:${barrier.id}:${target.runtimeId ?? ''}:${target.taskId}`,
      kind: 'thread' as const,
      relation: 'waits' as const,
      title: titleOf(target),
      state: target.satisfied ? ('done' as const) : ('waiting' as const),
      detail: target.desiredStates.map((state) => THREAD_DESIRED_STATE_LABELS[state]).join(', '),
      target: {
        runtimeId: target.runtimeId ?? runtimeId,
        threadId: target.taskId,
        title: titleOf(target),
      },
      children: [],
    })),
  }
}

const concernsThread = (barrier: ThreadWaitBarrier, taskId: string) =>
  barrier.createdByTaskId === taskId ||
  (barrier.action.kind === 'send' && barrier.action.taskId === taskId)

/** One tree of what this thread follows, spawned, waits for and races. */
export function executionGraph({
  task,
  sources,
  runtimeId,
  barriers,
}: {
  task: Task
  sources: readonly TaskSource[]
  runtimeId: string | null
  barriers: readonly ThreadWaitBarrier[]
}): GraphNode | undefined {
  const { nodes } = buildThreadTree(collectTasks(sources))
  const node = (id: string | null, taskId: string) => nodes.get(taskCollectionKey(id, taskId))
  const root = node(runtimeId, task.id)
  if (!root) return undefined
  const tasks = sources.find((source) => source.runtimeId === runtimeId)?.workspace.tasks ?? []
  const spawned = threadChildRows(root)
  const contenders = task.raceId ? tasks.filter((entry) => entry.raceId === task.raceId) : []
  const threadOf = (id: string | null, taskId: string, relation: GraphRelation) => {
    const thread = node(id, taskId)
    return thread && threadGraphNode({ ...thread, children: threadChildRows(thread) }, relation)
  }
  const followed = followedWorkers(task, sources, runtimeId).map(
    (worker): GraphNode =>
      (worker.source && threadOf(worker.source.runtimeId, worker.taskId, 'follows')) || {
        key: `follows:${worker.id}`,
        kind: 'thread',
        relation: 'follows',
        title: worker.title,
        state: worker.state,
        detail: worker.source?.name,
        children: [],
      },
  )
  const titleOf = (target: ThreadWaitBarrier['targets'][number]) =>
    target.title ??
    node(target.runtimeId ?? runtimeId, target.taskId)?.title ??
    target.taskId.slice(0, 8)
  const children = [
    ...followed,
    ...spawned.map((thread) => threadGraphNode(thread, 'spawned')),
    ...barriers
      .filter((barrier) => concernsThread(barrier, task.id))
      .map((barrier) => barrierNode(barrier, titleOf, runtimeId)),
    ...(contenders.length > 1
      ? [
          {
            key: `race:${task.raceId}`,
            kind: 'race' as const,
            relation: 'races' as const,
            title: '',
            state: contenders.some((entry) => entry.status === 'running')
              ? ('running' as const)
              : ('done' as const),
            children: contenders.flatMap((entry) => {
              const contender = threadOf(runtimeId, entry.id, 'races')
              // This thread's own work is already mapped above.
              return contender
                ? [entry.id === task.id ? { ...contender, children: [] } : contender]
                : []
            }),
          },
        ]
      : []),
  ]
  if (!children.length) return undefined
  return {
    ...threadGraphNode({ ...root, children: [] }, 'spawned'),
    key: root.key,
    relation: undefined,
    children,
  }
}

export function graphCounts(node: GraphNode): { nodes: number; active: number } {
  return node.children.reduce(
    (total, child) => {
      const nested = graphCounts(child)
      return {
        nodes: total.nodes + 1 + nested.nodes,
        active:
          total.active +
          (child.state === 'running' || child.state === 'waiting' ? 1 : 0) +
          nested.active,
      }
    },
    { nodes: 0, active: 0 },
  )
}
