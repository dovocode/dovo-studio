import { useCallback } from 'react'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { sideThreadPeers, threadChildren } from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'

type ThreadChildrenResult = ReturnType<
  typeof threadChildren<WorkspaceContextValue['workspace']['tasks'][number]>
>

function sameThreadChildren(a: ThreadChildrenResult, b: ThreadChildrenResult) {
  return (
    a.length === b.length &&
    a.every((entry, index) => {
      const other = b[index]
      return (
        other !== undefined &&
        entry.task === other.task &&
        entry.runtimeId === other.runtimeId &&
        entry.runtimeIdentity === other.runtimeIdentity &&
        entry.mention === other.mention &&
        entry.mentionSourceTitle === other.mentionSourceTitle
      )
    })
  )
}

/** Read metadata from the connected computers. Conversation history stays lazy. */
export function useThreadChildren(parentId: string) {
  const select = useCallback(
    (store: WorkspaceContextValue) => {
      const { workspace, snapshot, activeRuntimeId, runtimes } = store
      return threadChildren(
        [
          {
            runtimeId: activeRuntimeId,
            runtimeIdentity: snapshot?.runtimeId,
            tasks: workspace.tasks,
          },
          ...sideThreadPeers(runtimes ?? [], snapshot?.runtimeId).flatMap((source) =>
            source.profile.id !== activeRuntimeId && source.snapshot
              ? [
                  {
                    runtimeId: source.profile.id,
                    runtimeIdentity: source.snapshot.runtimeId,
                    tasks: source.snapshot.workspace.tasks,
                  },
                ]
              : [],
          ),
        ],
        { id: parentId, runtimeId: activeRuntimeId, runtimeIdentity: snapshot?.runtimeId },
      )
    },
    [parentId],
  )
  return useSelectedWorkspace(select, sameThreadChildren)
}
