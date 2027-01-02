import { useWorkspace } from './provider'
import { useWorkspaceSelector } from './selector'
import type { WorkspaceContextValue } from './context'
import { runtimeComputerName, type RuntimeOverview, type Task } from '@dovo/protocol'
import { isActiveRuntime } from '../runtime/ownership'

export type RuntimeSource = RuntimeOverview & {
  name: string
  scope: string
}

function isArchivedRootTask(task: Task): boolean {
  return Boolean(
    task.archivedAt && !task.example && !task.delegation && !task.botJob && !task.botMention,
  )
}

function sameArchivedTasks(
  left: readonly Task[] | undefined,
  right: readonly Task[] | undefined,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  let li = 0
  let ri = 0
  while (true) {
    while (li < left.length && !isArchivedRootTask(left[li]!)) li++
    while (ri < right.length && !isArchivedRootTask(right[ri]!)) ri++
    if (li >= left.length || ri >= right.length) return li >= left.length && ri >= right.length
    if (left[li] !== right[ri]) return false
    li++
    ri++
  }
}

function sameRuntimeSource(left: RuntimeSource, right: RuntimeSource): boolean {
  if (left === right) return true
  if (
    left.profile !== right.profile ||
    left.name !== right.name ||
    left.scope !== right.scope ||
    left.connected !== right.connected ||
    left.error !== right.error ||
    left.unauthorized !== right.unauthorized ||
    left.lastSeen !== right.lastSeen
  )
    return false
  const ls = left.snapshot
  const rs = right.snapshot
  if (ls === rs) return true
  if (!ls || !rs) return false
  return (
    ls.runtimeId === rs.runtimeId &&
    ls.runtimeInstanceId === rs.runtimeInstanceId &&
    ls.runtimeHost === rs.runtimeHost &&
    ls.runtimeIcon === rs.runtimeIcon &&
    ls.owner === rs.owner &&
    ls.sshAddress === rs.sshAddress &&
    ls.protocolVersion === rs.protocolVersion &&
    ls.releaseVersion === rs.releaseVersion &&
    ls.releaseDistribution === rs.releaseDistribution &&
    ls.releaseCanUpdate === rs.releaseCanUpdate &&
    ls.desktopApp === rs.desktopApp &&
    ls.lastCrash === rs.lastCrash &&
    ls.runtimeAddresses === rs.runtimeAddresses &&
    ls.internet === rs.internet &&
    ls.relaySettings === rs.relaySettings &&
    ls.managedPolicy === rs.managedPolicy &&
    ls.defaults === rs.defaults &&
    ls.acpInstallations === rs.acpInstallations &&
    ls.devices === rs.devices &&
    ls.pendingDevices === rs.pendingDevices &&
    ls.pendingPeerUpgrades === rs.pendingPeerUpgrades &&
    ls.linearKeySource === rs.linearKeySource &&
    ls.linearConnections === rs.linearConnections &&
    ls.linearIssuesSupported === rs.linearIssuesSupported &&
    ls.linearIssueActionsSupported === rs.linearIssueActionsSupported &&
    ls.projectOrganizationSupported === rs.projectOrganizationSupported &&
    ls.organizationSettingsSupported === rs.organizationSettingsSupported &&
    ls.sharedOrganizationsSupported === rs.sharedOrganizationsSupported &&
    ls.sharedPinnedTabsSupported === rs.sharedPinnedTabsSupported &&
    ls.sharedBrowserProfilesSupported === rs.sharedBrowserProfilesSupported &&
    ls.sharedOverviewSectionsSupported === rs.sharedOverviewSectionsSupported &&
    ls.taskBehaviorSupported === rs.taskBehaviorSupported &&
    ls.scopedAgentsSupported === rs.scopedAgentsSupported &&
    ls.harnessInstructionsSupported === rs.harnessInstructionsSupported &&
    ls.permissionPolicySupported === rs.permissionPolicySupported &&
    ls.projectTransfersSupported === rs.projectTransfersSupported &&
    ls.projectWorktreeTransfersSupported === rs.projectWorktreeTransfersSupported &&
    ls.projectTransfers === rs.projectTransfers &&
    ls.containerSandboxSupported === rs.containerSandboxSupported &&
    ls.containerSandbox === rs.containerSandbox &&
    ls.autoProjectSelectionEnabled === rs.autoProjectSelectionEnabled &&
    ls.smartModelSelectionEnabled === rs.smartModelSelectionEnabled &&
    ls.codeReviewsEnabled === rs.codeReviewsEnabled &&
    ls.artifactsEnabled === rs.artifactsEnabled &&
    ls.studioPeerRegistrationEnabled === rs.studioPeerRegistrationEnabled &&
    ls.workspace.repositories === rs.workspace.repositories &&
    ls.workspace.agents === rs.workspace.agents &&
    ls.workspace.jiraSources === rs.workspace.jiraSources &&
    sameArchivedTasks(ls.workspace.tasks, rs.workspace.tasks)
  )
}

function sameRuntimeSources(left: RuntimeSource[], right: RuntimeSource[]): boolean {
  if (left === right) return true
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) if (!sameRuntimeSource(left[i]!, right[i]!)) return false
  return true
}

function selectRuntimeSources(store: WorkspaceContextValue): RuntimeSource[] {
  const { runtimes, activeRuntimeId, connection, connected } = store
  return runtimes.map((entry) => ({
    ...entry,
    name: runtimeComputerName(entry),
    scope: JSON.stringify([entry.profile.id, entry.profile.connection]),
    connected: isActiveRuntime(entry.profile, activeRuntimeId, connection)
      ? connected
      : entry.connected,
  }))
}

/** All saved computers, including cached workspaces while a host is offline. */
export function useRuntimeSources(): RuntimeSource[] {
  return useWorkspaceSelector(selectRuntimeSources, sameRuntimeSources, useWorkspace)
}
