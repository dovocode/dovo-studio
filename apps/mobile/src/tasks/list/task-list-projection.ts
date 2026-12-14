import {
  aggregateRuntimeTasks,
  taskBackgroundTerminalCount,
  projectDisplayName,
  buildThreadTree,
  type NestedThread,
  indexTaskSubagents,
  projectSubagentList,
  type RuntimeOverview,
  type RuntimeProfile,
  type RuntimeSnapshot,
  type RuntimeTask,
  type SubagentListItem,
  type Repository,
  type Agent,
} from '@dovo/protocol'

/** Only owner facts used by a row; task history and other snapshot data stay out of its props. */
export type TaskListOwner = {
  activeTerminals: number
  profile: RuntimeProfile
  runtimeIdentity?: string
  runtimeIcon: RuntimeSnapshot['runtimeIcon']
  taskListUndoSupported: boolean
  repository: Repository | undefined
  displayProject?: Repository
  agents: readonly Agent[]
  acpInstallations: RuntimeSnapshot['acpInstallations']
}
export type TaskListRowData = {
  row: RuntimeTask
  owner: TaskListOwner
  subagents: readonly SubagentListItem[]
}
const noAgents: readonly Agent[] = []
const noInstallations: RuntimeSnapshot['acpInstallations'] = []
const noSubagents: readonly SubagentListItem[] = []

function sameInstallations(
  a: RuntimeSnapshot['acpInstallations'] | undefined,
  b: RuntimeSnapshot['acpInstallations'] | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!
    const right = b[i]!
    if (left === right) continue
    if (
      left.id !== right.id ||
      left.registryId !== right.registryId ||
      left.name !== right.name ||
      left.version !== right.version ||
      left.distribution !== right.distribution ||
      left.installedAt !== right.installedAt ||
      left.needsRepair !== right.needsRepair
    )
      return false
  }
  return true
}

/** Retain unchanged row facts, dropping removed rows on every projection. */
export function taskListProjection(
  overviews: readonly RuntimeOverview[],
  now: number,
  previous: ReadonlyMap<string, TaskListRowData> = new Map(),
) {
  const sources = new Map<string, RuntimeOverview>()
  const repoMaps = new Map<string, Map<string, Repository>>()
  const children = new Map<string, ReturnType<typeof indexTaskSubagents>>()
  const terminalCounts = new Map<string, Map<string, number>>()
  const priorInstallations = new Map<string, RuntimeSnapshot['acpInstallations']>()
  for (const data of previous.values()) {
    if (!priorInstallations.has(data.row.runtimeId)) {
      priorInstallations.set(data.row.runtimeId, data.owner.acpInstallations)
      if (priorInstallations.size >= overviews.length) break
    }
  }
  const installations = new Map<string, RuntimeSnapshot['acpInstallations']>()
  for (const overview of overviews) {
    const id = overview.profile.id
    sources.set(id, overview)
    const snapshot = overview.snapshot
    children.set(id, indexTaskSubagents(snapshot?.workspace.tasks ?? []))
    const repoMap = new Map<string, Repository>()
    if (snapshot) {
      for (const repo of snapshot.workspace.repositories) repoMap.set(repo.id, repo)
    }
    repoMaps.set(id, repoMap)
    const nextInst = snapshot?.acpInstallations ?? noInstallations
    const priorInst = priorInstallations.get(id)
    installations.set(
      id,
      priorInst && sameInstallations(priorInst, nextInst) ? priorInst : nextInst,
    )
    const counts = new Map<string, number>()
    if (snapshot?.terminals) {
      for (const terminal of snapshot.terminals)
        if (!terminal.exited) counts.set(terminal.taskId, (counts.get(terminal.taskId) ?? 0) + 1)
    }
    terminalCounts.set(id, counts)
  }
  const rows = new Map<string, TaskListRowData>()
  for (const next of aggregateRuntimeTasks(overviews, now, true)) {
    const source = sources.get(next.runtimeId)
    if (!source) throw new Error('Task owner is missing from the list projection')
    const repoMap = repoMaps.get(next.runtimeId)
    const repository = repoMap?.get(next.task.repositoryId)
    const linkedFirstId =
      repository?.kind === 'scratch'
        ? (next.task.pendingLinkedCheckouts ?? next.task.linkedCheckouts)?.[0]?.repositoryId
        : undefined
    const linkedRepo = linkedFirstId ? repoMap?.get(linkedFirstId) : undefined
    const displayProject = linkedRepo && linkedRepo.kind !== 'scratch' ? linkedRepo : repository
    next.projectName = next.task.bot
      ? next.task.bot.role
      : (next.task.replica?.projectName ?? projectDisplayName(displayProject))
    const prior = previous.get(next.key)
    const row =
      prior &&
      prior.row.task === next.task &&
      prior.row.runtimeId === next.runtimeId &&
      prior.row.runtimeName === next.runtimeName &&
      prior.row.projectName === next.projectName &&
      prior.row.needsInput === next.needsInput &&
      prior.row.online === next.online &&
      prior.row.reachability === next.reachability
        ? prior.row
        : next
    const nextOwner: TaskListOwner = {
      activeTerminals:
        (terminalCounts.get(next.runtimeId)?.get(next.task.id) ?? 0) +
        taskBackgroundTerminalCount(next.task),
      profile: source.profile,
      runtimeIdentity: source.snapshot?.runtimeId ?? source.profile.connection.runtimeId,
      runtimeIcon: source.snapshot?.runtimeIcon,
      taskListUndoSupported: source.snapshot?.taskListUndoSupported === true,
      repository,
      displayProject,
      agents: source.snapshot?.workspace.agents ?? noAgents,
      acpInstallations: installations.get(source.profile.id) ?? noInstallations,
    }
    const owner =
      prior &&
      prior.owner.activeTerminals === nextOwner.activeTerminals &&
      prior.owner.profile === nextOwner.profile &&
      prior.owner.runtimeIdentity === nextOwner.runtimeIdentity &&
      prior.owner.runtimeIcon === nextOwner.runtimeIcon &&
      prior.owner.taskListUndoSupported === nextOwner.taskListUndoSupported &&
      prior.owner.repository === nextOwner.repository &&
      prior.owner.displayProject === nextOwner.displayProject &&
      prior.owner.agents === nextOwner.agents &&
      prior.owner.acpInstallations === nextOwner.acpInstallations
        ? prior.owner
        : nextOwner
    const nextChildren = (children.get(next.runtimeId)?.(next.task, true) ?? noSubagents).filter(
      (agent) => agent.source !== 'dovo',
    )
    const subagents = projectSubagentList(nextChildren, prior?.subagents ?? noSubagents)
    rows.set(
      row.key,
      prior && prior.row === row && prior.owner === owner && prior.subagents === subagents
        ? prior
        : { row, owner, subagents },
    )
  }
  return rows
}

/** Both clients use explicit delegation/watch ownership, including General and offline children. */
export function mobileThreadTree(
  rows: ReadonlyMap<string, TaskListRowData>,
  overviews: readonly RuntimeOverview[],
  previous?: ReadonlyMap<string, NestedThread>,
  include?: (row: RuntimeTask) => boolean,
  includeSnapshot?: (thread: NestedThread) => boolean,
) {
  return mobileThreadTreeFromRows(
    [...rows.values()].map(({ row }) => row),
    overviews,
    previous,
    include,
    includeSnapshot,
  )
}

export function mobileThreadTreeFromRows(
  rows: readonly RuntimeTask[],
  overviews: readonly RuntimeOverview[],
  previous?: ReadonlyMap<string, NestedThread>,
  include?: (row: RuntimeTask) => boolean,
  includeSnapshot?: (thread: NestedThread) => boolean,
) {
  const sources = new Map(overviews.map((source) => [source.profile.id, source]))
  return buildThreadTree(
    rows.map((row) => ({
      ...row,
      source: {
        runtimeId: row.runtimeId,
        name: row.runtimeName,
        online: row.online,
        snapshot: sources.get(row.runtimeId)?.snapshot ?? null,
      },
    })),
    previous,
    include,
    {
      includeSnapshot,
      runtimeIds: new Map(
        overviews.flatMap((source) => {
          const identity = source.snapshot?.runtimeId ?? source.profile.connection.runtimeId
          return identity ? [[identity, source.profile.id] as const] : []
        }),
      ),
    },
  )
}
