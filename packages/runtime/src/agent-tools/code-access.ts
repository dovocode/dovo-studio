import {
  planModeAgent,
  planModeRequested,
  resolveTaskAgent,
  samePermissionPolicy,
} from '@dovo/protocol'
import type { WorkspaceStore } from '../storage/workspace.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { HttpError } from '../errors.js'

/** Effective agent policy for the active turn, including read-only plan mode. */
export function activeTurnAgent(store: WorkspaceStore, taskId: string) {
  const agent = resolveTaskAgent(store.taskSummary(taskId), store.get().agents)
  return agent && planModeRequested(store.task(taskId).messages) ? planModeAgent(agent) : agent
}

export function checkCodeAccess(
  store: WorkspaceStore,
  grant: Pick<RunPolicy, 'taskId' | 'permissions' | 'codeDirectories'>,
) {
  const agent = activeTurnAgent(store, grant.taskId)
  if (!agent || !samePermissionPolicy(grant.permissions, agent))
    throw new HttpError(403, 'Agent access changed. Start a new turn.')
  if (!grant.codeDirectories)
    throw new HttpError(409, 'Code tools are unavailable until the provider turn is ready')
  return grant.codeDirectories
}
