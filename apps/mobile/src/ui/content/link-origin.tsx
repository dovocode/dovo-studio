import { createContext, useContext, useCallback, useMemo, type ReactNode } from 'react'
import { useRuntimeSelector, sameRuntimeFields } from '../../runtime/connection/provider'

import type { LinkOrigin } from '@dovo/studio-core/links'
export type { LinkOrigin } from '@dovo/studio-core/links'
const Origin = createContext<LinkOrigin>({})

export function LinkOriginProvider({
  origin,
  children,
}: {
  origin: LinkOrigin
  children: ReactNode
}) {
  return <Origin value={origin}>{children}</Origin>
}

/** Read origin where the link is rendered, before any asynchronous sheet dismissal. */
export function useLinkOrigin(
  taskId?: string,
  repositoryId?: string,
  jiraSourceId?: string,
): LinkOrigin {
  const origin = useContext(Origin)
  const needsActiveId = !origin.runtimeId
  const needsTaskRepository =
    !repositoryId && !!taskId && !(origin.taskId === taskId && origin.repositoryId !== undefined)
  const { activeId, taskRepositoryId } = useRuntimeSelector(
    useCallback(
      (value) => ({
        activeId: needsActiveId ? value.activeId : undefined,
        taskRepositoryId: needsTaskRepository
          ? value.snapshot?.workspace.tasks.find((task) => task.id === taskId)?.repositoryId
          : undefined,
      }),
      [needsActiveId, needsTaskRepository, taskId],
    ),
    sameRuntimeFields,
  )
  const resolvedRuntimeId = origin.runtimeId ?? activeId ?? undefined
  const resolvedRepositoryId = repositoryId ?? taskRepositoryId ?? origin.repositoryId
  const resolvedJiraSourceId = jiraSourceId ?? origin.jiraSourceId
  return useMemo(
    () => ({
      runtimeId: resolvedRuntimeId,
      repositoryId: resolvedRepositoryId,
      jiraSourceId: resolvedJiraSourceId,
      taskId,
    }),
    [resolvedRuntimeId, resolvedRepositoryId, resolvedJiraSourceId, taskId],
  )
}
