import {
  prepareRuntimeTask,
  resolveThreadRuntime,
  type NestedThread,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import { router } from 'expo-router'
import { taskHref, type OpenThreadInInspector } from '../../shell/task-route'

export function openNestedThread(
  child: NestedThread,
  parent: Pick<NestedThread, 'runtimeId' | 'runtimeIdentity' | 'threadId' | 'title'>,
  profiles: RuntimeProfile[],
  overviews: RuntimeOverview[],
  onOpenChild?: OpenThreadInInspector,
) {
  const resolveRuntime = (node: Pick<NestedThread, 'runtimeId' | 'runtimeIdentity'>) =>
    resolveThreadRuntime(node, profiles, overviews)?.id ?? node.runtimeId
  const childOwner = resolveThreadRuntime(child, profiles, overviews)
  const runtimeId = childOwner?.id ?? child.runtimeId
  const parentRuntimeId = resolveRuntime(parent)
  if (!runtimeId || !parentRuntimeId) return
  if (childOwner) prepareRuntimeTask(childOwner.connection, child.threadId)
  const href = taskHref(
    runtimeId,
    child.threadId,
    undefined,
    child.nativeAgentKey
      ? undefined
      : {
          runtimeId: parentRuntimeId,
          runtimeIdentity: parent.runtimeIdentity,
          taskId: parent.threadId,
          title: parent.title,
        },
    child.runtimeIdentity,
    child.nativeAgentKey,
  )
  if (!onOpenChild?.(href)) router.push(href)
}
