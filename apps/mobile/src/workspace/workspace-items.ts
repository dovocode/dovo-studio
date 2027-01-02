import {
  browserTabCategory,
  isDirector,
  isPrivateBrowserProfile,
  isSnoozed,
  runtimeComputerName,
  runtimeResourceKey,
  sortWorkspaceActivity,
  taskPromptTime,
  STUDIO_TERMINAL_SCOPE,
  taskIsWorking,
  terminalStatus,
  taskFamilyInputIds,
  type RuntimeOverview,
  type Task,
  type TerminalInfo,
  type Repository,
  type UnifiedSectionItemKind,
  type UnifiedWorkspaceItemStatus,
} from '@dovo/protocol'
import { browserTabThreadContext, type BrowserTab } from '../browser/browser-state'

/** Every section in display order, with the bucket that shows it. */
const sectionBuckets = [
  ['pinned', 'pinned'],
  ['needs-input', 'needs-input'],
  ['waiting', 'needs-input'],
  ['active', 'active'],
  ['working', 'active'],
  ['snoozed', 'settled'],
  ['settled', 'settled'],
] as const
export type WorkspaceSection = (typeof sectionBuckets)[number][0]
export type WorkspaceBucket = (typeof sectionBuckets)[number][1]
/** A bucket id is also its key in the saved collapsed sections, so Settled starts collapsed. */
export const workspaceBuckets: readonly WorkspaceBucket[] = [
  ...new Set(sectionBuckets.map(([, bucket]) => bucket)),
]
/** One bucket's rows: its sections in display order, each section keeping its own row order. */
export function workspaceBucketItems<T extends { section: WorkspaceSection }>(
  items: readonly T[],
  bucket: WorkspaceBucket,
): T[] {
  return sectionBuckets.flatMap(([section, owner]) =>
    owner === bucket ? items.filter((item) => item.section === section) : [],
  )
}
type Common = {
  key: string
  title: string
  detail: string
  status: string
  section: WorkspaceSection
  pinned: boolean
  offline: boolean
}
export type WorkspaceItem = Common &
  (
    | {
        kind: 'thread'
        runtimeId: string
        task: Task
        repository?: Repository
        needsInput: boolean
      }
    | {
        kind: 'terminal'
        runtimeId: string
        terminal: TerminalInfo
        repository?: Repository
        computer?: string
        activityDetail?: string
        childAttention?: string
      }
    | {
        kind: 'browser'
        tab: BrowserTab
        linkedProject?: string
        linkedThread?: string
        computer?: string
      }
  )
export const terminalHref = (runtimeId: string, terminalId: string) => ({
  pathname: '/terminal/[runtimeId]/[terminalId]' as const,
  params: { runtimeId, terminalId },
})

export function workspaceItemUnifiedKind(item: WorkspaceItem): UnifiedSectionItemKind {
  if (item.kind === 'thread') return isDirector(item.task) ? 'captain' : 'thread'
  return item.kind
}

export function workspaceItemUnifiedStatus(item: WorkspaceItem): UnifiedWorkspaceItemStatus {
  if (item.section === 'settled') return 'settled'
  if (item.section === 'snoozed') return 'snoozed'
  if (item.kind === 'thread') {
    if (item.needsInput || item.task.waitingForFeedback || item.task.status === 'failed') {
      return 'needs-input'
    }
    return taskIsWorking(item.task) ? 'working' : 'active'
  }
  if (item.kind === 'terminal') {
    if (item.section === 'needs-input' || item.section === 'waiting') return 'needs-input'
    if (item.section === 'working') return 'working'
    return 'active'
  }
  return 'active'
}

/** Scope, rather than the presence of a PTY, separates standalone shells from thread tools. */
export function workspaceItems(
  overviews: readonly RuntimeOverview[],
  tabs: readonly BrowserTab[],
  now: number,
  threadContext: ReadonlySet<string> = new Set(),
  includeThreads = true,
): WorkspaceItem[] {
  const items: WorkspaceItem[] = []
  for (const owner of overviews) {
    const workspace = owner.snapshot?.workspace
    const computer = runtimeComputerName(owner)
    const repositoriesById = new Map(
      (workspace?.repositories ?? []).map((entry) => [entry.id, entry] as const),
    )
    if (includeThreads) {
      const input = taskFamilyInputIds(workspace?.tasks ?? [], [
        ...(owner.snapshot?.approvals ?? []).map((entry) => entry.taskId),
        ...(owner.snapshot?.questions ?? [])
          .filter((entry) => entry.routing !== 'parent')
          .map((entry) => entry.taskId),
        ...(owner.snapshot?.secureInputs ?? []).map((entry) => entry.taskId),
      ])
      for (const task of workspace?.tasks ?? []) {
        if (
          (task.archivedAt && !threadContext.has(runtimeResourceKey(owner.profile.id, task.id))) ||
          task.example ||
          task.sideThread
        )
          continue
        const repository = repositoriesById.get(task.repositoryId)
        const needsInput = input.has(task.id)
        const section: WorkspaceSection = task.archived
          ? 'settled'
          : isSnoozed(task, now)
            ? 'snoozed'
            : task.pinned
              ? 'pinned'
              : needsInput
                ? 'needs-input'
                : taskIsWorking(task)
                  ? 'working'
                  : task.waitingForFeedback
                    ? 'waiting'
                    : 'active'
        items.push({
          kind: 'thread',
          key: JSON.stringify(['thread', owner.profile.id, task.id]),
          runtimeId: owner.profile.id,
          task,
          repository,
          needsInput,
          title: task.title,
          detail: task.bot
            ? `Bot · ${task.bot.role} · ${computer}`
            : `${repository?.kind === 'scratch' ? 'No Project' : (repository?.name ?? 'Project')} · ${computer}`,
          status:
            task.bot?.state === 'paused' && !taskIsWorking(task) && !needsInput
              ? 'Paused'
              : task.archived
                ? 'Settled'
                : needsInput
                  ? 'Needs input'
                  : taskIsWorking(task)
                    ? 'Working'
                    : task.waitingForFeedback
                      ? 'Waiting'
                      : task.status === 'failed'
                        ? 'Failed'
                        : task.status === 'draft'
                          ? 'Draft'
                          : 'Ready',
          section,
          pinned: !!task.pinned,
          offline: !owner.connected,
        })
      }
    }
    for (const terminal of owner.snapshot?.terminals ?? []) {
      if (terminal.taskId !== STUDIO_TERMINAL_SCOPE) continue
      const repository = terminal.repositoryId
        ? repositoriesById.get(terminal.repositoryId)
        : undefined
      const status = terminalStatus(terminal, owner.connected, owner.snapshot?.terminals)
      const section: WorkspaceSection = terminal.settledAt
        ? 'settled'
        : terminal.snoozedUntil && Date.parse(terminal.snoozedUntil) > now
          ? 'snoozed'
          : terminal.pinned
            ? 'pinned'
            : status.section
      items.push({
        kind: 'terminal',
        key: JSON.stringify(['terminal', owner.profile.id, terminal.id]),
        runtimeId: owner.profile.id,
        terminal,
        repository,
        computer,
        activityDetail: status.detail,
        childAttention: status.childAttention,
        title: terminal.title,
        detail: `${repository?.name ?? 'Home folder'}${terminal.checkoutBranch ? ` · ${terminal.checkoutBranch}` : ''} · ${computer}`,
        status: [status.label, status.childAttention].filter(Boolean).join(' · '),
        section,
        pinned: !!terminal.pinned,
        offline: !owner.connected,
      })
    }
  }
  for (const tab of tabs) {
    if (!tab.url || tab.previewOf || isPrivateBrowserProfile(tab.profileId)) continue
    const owner =
      tab.kind === 'remote'
        ? overviews.find((entry) => entry.profile.id === tab.runtimeId)
        : undefined
    const category = browserTabCategory(tab, now)
    const context = browserTabThreadContext(tab, overviews)
    const computer =
      tab.kind === 'remote'
        ? owner
          ? runtimeComputerName(owner)
          : 'Unpaired computer'
        : 'This device'
    items.push({
      kind: 'browser',
      key: JSON.stringify(['browser', tab.id]),
      tab,
      linkedProject: context.project,
      linkedThread: context.thread,
      computer,
      title: tab.title || tab.url,
      detail: `${new URL(tab.url).host} · ${computer}`,
      status: category === 'settled' ? 'Settled' : category === 'snoozed' ? 'Snoozed' : 'Page',
      section: category === 'active' && tab.pinned ? 'pinned' : category,
      pinned: !!tab.pinned,
      offline: tab.kind === 'remote' && !owner?.connected,
    })
  }
  return sortWorkspaceActivity(items, (item) => ({
    key:
      item.kind === 'browser'
        ? runtimeResourceKey('', item.tab.id)
        : runtimeResourceKey(
            item.runtimeId,
            item.kind === 'thread' ? item.task.id : item.terminal.id,
          ),
    kind: item.kind,
    pinned: item.section === 'pinned',
    activityAt:
      item.kind === 'thread'
        ? Date.parse(taskPromptTime(item.task))
        : item.kind === 'browser'
          ? item.tab.visitedAt
          : undefined,
  }))
}
