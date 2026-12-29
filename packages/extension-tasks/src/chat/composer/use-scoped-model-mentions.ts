import { useCallback } from 'react'
import { resolveScopedAgents, type Agent } from '@dovo/protocol'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { modelMentionScopeKey, useModelMentions } from '@dovo/studio-core/model-mentions'
import { selectConversationConnection } from '../thread/workspace-selection'

type Scope = { scopeKey: string; agents: readonly Agent[] }
const emptyScope: Scope = { scopeKey: '', agents: [] }
const sameScope = (a: Scope, b: Scope) => a.scopeKey === b.scopeKey

/** Models a thread can mention, limited to its computer, project agents and connection. */
export function useScopedModelMentions(taskId: string, query: string | undefined) {
  const { request, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const supported = useWorkspaceSelector((state) => state.snapshot?.modelMentionsSupported === true)
  const progressive = useWorkspaceSelector(
    (state) => state.snapshot?.progressiveModelMentionsSupported === true,
  )
  const reasoningSupported = useWorkspaceSelector(
    (state) => state.snapshot?.modelMentionReasoningSupported === true,
  )
  const enabled = connected && supported
  const active = enabled ? query : undefined
  const selectScope = useCallback(
    (state: WorkspaceContextValue): Scope => {
      if (!active) return emptyScope
      const task = state.workspace.tasks.find((entry) => entry.id === taskId)
      const repository = task?.bot
        ? undefined
        : state.workspace.repositories?.find((repo) => repo.id === task?.repositoryId)
      const agents = resolveScopedAgents(
        state.snapshot?.defaults,
        repository,
        state.workspace.agents ?? [],
      )
      return {
        scopeKey: modelMentionScopeKey({
          activeRuntimeId: state.activeRuntimeId,
          connection: state.connection,
          snapshot: state.snapshot,
          taskId,
          repositoryId: task ? (task.bot ? '' : task.repositoryId) : undefined,
          agents,
        }),
        agents,
      }
    },
    [active, taskId],
  )
  const scope = useWorkspaceSelector(selectScope, sameScope)
  const lookup = useModelMentions({
    enabled,
    progressive,
    scopeKey: scope.scopeKey,
    taskId,
    query: active,
    request,
  })
  return { ...lookup, agents: scope.agents, reasoningSupported }
}
