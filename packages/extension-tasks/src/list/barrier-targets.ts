import { parseStudioReference, taskIsWorking, type ThreadWaitBarrier } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import type { TaskSource } from './task-collection'

type Target = ThreadWaitBarrier['targets'][number]
export type BarrierTargetState = 'done' | 'running' | 'failed' | 'idle' | 'offline'
export type BarrierTarget = {
  key: string
  title: string
  state: BarrierTargetState
  runtimeId: string | null
  threadId: string
}

export const waitingBarriers = (barriers: readonly ThreadWaitBarrier[]) =>
  barriers.filter((barrier) => barrier.status === 'waiting')

function targetState(target: Target, task: Task | undefined, online: boolean): BarrierTargetState {
  if (target.satisfied) return 'done'
  if (!online) return 'offline'
  if (task && taskIsWorking(task)) return 'running'
  return task?.status === 'failed' ? 'failed' : 'idle'
}

/** The runtime decides which targets are satisfied. The snapshot adds titles and live state. */
export function barrierTargets(
  barrier: ThreadWaitBarrier,
  sources: readonly TaskSource[],
  runtimeId: string | null,
): BarrierTarget[] {
  return barrier.targets.map((target) => {
    const reference = parseStudioReference(target.taskId)
    const threadId = reference?.id ?? target.taskId
    const computer = reference?.runtimeId ?? target.runtimeId
    const source = sources.find((entry) =>
      !computer || computer === 'local'
        ? entry.runtimeId === runtimeId
        : entry.runtimeId === computer || entry.snapshot?.runtimeId === computer,
    )
    const task = source?.workspace.tasks.find((entry) => entry.id === threadId)
    return {
      key: `${computer ?? ''}:${threadId}`,
      title: task?.title ?? target.title ?? threadId.slice(0, 8),
      state: targetState(target, task, source?.online === true),
      runtimeId: source?.runtimeId ?? runtimeId,
      threadId,
    }
  })
}
