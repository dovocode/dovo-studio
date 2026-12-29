import {
  parseStudioReference,
  taskIsWorking,
  type RuntimeOverview,
  type RuntimeProfile,
  type ThreadWaitBarrier,
} from '@dovo/protocol'

export type BarrierTargetState = 'done' | 'running' | 'failed' | 'idle' | 'offline'

export type WaitingBarrier = {
  key: string
  barrier: ThreadWaitBarrier
  owner: RuntimeProfile
  connected: boolean
  targets: {
    key: string
    title: string
    state: BarrierTargetState
    runtimeId: string
    threadId: string
  }[]
}

type Fleet = readonly Pick<RuntimeOverview, 'profile' | 'snapshot' | 'connected'>[]

/** Barriers that still wait, on every computer that streams them. The owning computer decides
 * which targets are satisfied. The other snapshots only add titles and live state. */
export function waitingBarriers(fleet: Fleet, taskId?: string): WaitingBarrier[] {
  return fleet.flatMap(({ profile, snapshot, connected }) => {
    if (!snapshot?.threadBarrierSnapshotsSupported) return []
    return (snapshot.activeBarriers ?? [])
      .filter((barrier) => barrier.status === 'waiting' && (!taskId || concerns(barrier, taskId)))
      .map((barrier) => ({
        key: `${profile.id}:${barrier.id}`,
        barrier,
        owner: profile,
        connected,
        targets: barrier.targets.map((target) => {
          const reference = parseStudioReference(target.taskId)
          const threadId = reference?.id ?? target.taskId
          const computer = reference?.runtimeId ?? target.runtimeId
          const source =
            !computer || computer === 'local'
              ? fleet.find((entry) => entry.profile.id === profile.id)
              : fleet.find(
                  (entry) =>
                    entry.profile.id === computer ||
                    (entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId) === computer,
                )
          const task = source?.snapshot?.workspace.tasks.find((entry) => entry.id === threadId)
          const state: BarrierTargetState = target.satisfied
            ? 'done'
            : !source?.connected
              ? 'offline'
              : task && taskIsWorking(task)
                ? 'running'
                : task?.status === 'failed'
                  ? 'failed'
                  : 'idle'
          return {
            key: `${computer ?? ''}:${threadId}`,
            title: task?.title ?? target.title ?? threadId.slice(0, 8),
            state,
            runtimeId: source?.profile.id ?? profile.id,
            threadId,
          }
        }),
      }))
  })
}

function concerns({ action, createdByTaskId }: ThreadWaitBarrier, taskId: string) {
  return createdByTaskId === taskId || (action.kind === 'send' && action.taskId === taskId)
}
