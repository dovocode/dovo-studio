import { projectMachineGroups, type Repository, type Task, type TerminalInfo } from '@dovo/protocol'
import type { WorkHomeFocusFilter } from '@dovo/studio-core/work-home'
import type { BrowserTab } from '../browser/shared-browser-tabs'
import { taskCollectionKey } from '../list/task-collection'
import type { WorkspaceStatus } from './workspace-sections'

type Computer = {
  profile: { id: string }
  snapshot: {
    workspace: {
      repositories: readonly Repository[]
      tasks: readonly Pick<Task, 'id' | 'repositoryId'>[]
    }
  } | null
}

export function workspaceProjectKey(runtimeId: string, repository: Repository, grouped: boolean) {
  if (grouped && repository.kind === 'scratch') return 'scratch'
  if (grouped && repository.gitIdentity) return `git:${repository.gitIdentity}`
  return taskCollectionKey(runtimeId, repository.id)
}

/** Resolve the menu selection against current copies, including cached offline snapshots. */
export function resolveWorkspaceProject(value: string, computers: readonly Computer[]) {
  if (!value) return undefined
  const copies = computers.flatMap(({ profile, snapshot }) =>
    (snapshot?.workspace.repositories ?? [])
      .filter(
        (repo) =>
          workspaceProjectKey(profile.id, repo, false) === value ||
          workspaceProjectKey(profile.id, repo, true) === value,
      )
      .map((repository) => ({ runtimeId: profile.id, repository })),
  )
  const name = projectMachineGroups(copies)[0]?.name ?? 'Project unavailable'
  return { name, copies }
}

type ScopeItem = {
  tab: { runtimeId: string }
  row:
    | { kind: 'thread'; task: Pick<Task, 'repositoryId'> }
    | { kind: 'terminal'; session: Pick<TerminalInfo, 'repositoryId'> }
    | { kind: 'browser'; page: Pick<BrowserTab, 'runtimeId' | 'thread'> }
}

export function matchesWorkspaceScope(
  { tab, row }: ScopeItem,
  {
    computers,
    computer,
    project,
  }: {
    computers: readonly Computer[]
    computer: string
    project: ReturnType<typeof resolveWorkspaceProject>
  },
) {
  const host =
    row.kind === 'browser' ? (row.page.runtimeId ?? row.page.thread?.runtimeId) : tab.runtimeId
  if (computer && host !== computer) return false
  if (!project) return true
  const matches = (runtimeId: string, repositoryId?: string) =>
    project.copies.some(
      (copy) => copy.runtimeId === runtimeId && copy.repository.id === repositoryId,
    )
  if (row.kind === 'thread') return matches(tab.runtimeId, row.task.repositoryId)
  if (row.kind === 'terminal') return matches(tab.runtimeId, row.session.repositoryId)

  // A page can render on a different computer from the one that owns its linked thread.
  const link = row.page.thread
  if (!link?.runtimeId) return false
  const owner = computers.find((entry) => entry.profile.id === link.runtimeId)
  const task = owner?.snapshot?.workspace.tasks.find((entry) => entry.id === link.id)
  return matches(link.runtimeId, task?.repositoryId)
}

export type WorkspaceFocus = Extract<WorkHomeFocusFilter, 'all' | 'needs-you' | 'working'>
const focusStatuses = { 'needs-you': 'needs-input', working: 'working' } as const

export function matchesWorkspaceFocus(item: { status: WorkspaceStatus }, focus: WorkspaceFocus) {
  return focus === 'all' || item.status === focusStatuses[focus]
}

export function workspaceFocusCounts(items: readonly { status: WorkspaceStatus }[]) {
  const counts = { 'needs-you': 0, working: 0 }
  for (const item of items) {
    if (matchesWorkspaceFocus(item, 'needs-you')) counts['needs-you']++
    else if (matchesWorkspaceFocus(item, 'working')) counts.working++
  }
  return counts
}
