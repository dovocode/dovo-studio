import {
  browserTabCategory,
  defaultThreadSectionOrder,
  groupUnifiedWorkspaceItems,
  hasUnviewedTaskCompletion,
  isCaptain,
  isSnoozed,
  orderThreadSections,
  resolveTaskAgent,
  taskIsWorking,
  threadOverviewItemRole,
  type Agent,
  type Repository,
  type Task,
  type TerminalInfo,
  type ThreadSection,
  type UnifiedGroupedLaterSection,
  type UnifiedGroupedMainSection,
  type UnifiedSectionGroupItem,
  type UnifiedSectionItemKind,
  type UnifiedWorkspaceSectionsConfig,
} from '@dovo/protocol'
import { matchesSidebarFocusFilter } from '@dovo/studio-core/work-home'
import type { BrowserTab } from '../browser/shared-browser-tabs'
import type { terminalStatus } from '../terminal/terminal-status'

/** Ids match the shared thread sections, so a saved section order also applies here. */
export type WorkspaceStatus = 'needs-input' | 'active' | 'working' | 'snoozed' | 'settled'
export type MainSectionId = 'pinned' | 'needs-input' | 'active' | 'working'
export type LaterSectionId = 'snoozed' | 'settled'

const mainSections = [
  { id: 'pinned', name: 'Pinned' },
  { id: 'needs-input', name: 'Needs you' },
  { id: 'active', name: 'Open' },
  { id: 'working', name: 'Working' },
] as const satisfies readonly { id: MainSectionId; name: string }[]
const laterSections = [
  { id: 'snoozed', name: 'Snoozed' },
  { id: 'settled', name: 'Settled' },
] as const satisfies readonly { id: LaterSectionId; name: string }[]

type SectionRule = {
  now: number
  groupWorking?: boolean
}
const working = (groupWorking = true): WorkspaceStatus => (groupWorking ? 'working' : 'active')

/** A direct request outranks a snooze. Other reasons to look wait for the snooze or the run. */
export function threadStatus(
  task: Task,
  { needsInput, ...rule }: SectionRule & { needsInput: boolean },
): WorkspaceStatus {
  if (task.archived) return 'settled'
  if (needsInput) return 'needs-input'
  if (isSnoozed(task, rule.now)) return 'snoozed'
  if (taskIsWorking(task)) return working(rule.groupWorking)
  return matchesSidebarFocusFilter(task, 'needs-you', { needsInput, now: rule.now })
    ? 'needs-input'
    : 'active'
}
export function terminalSectionStatus(
  session: Pick<TerminalInfo, 'settledAt' | 'snoozedUntil'>,
  activity: Pick<ReturnType<typeof terminalStatus>, 'section'>,
  rule: SectionRule,
): WorkspaceStatus {
  if (session.settledAt) return 'settled'
  if (session.snoozedUntil && Date.parse(session.snoozedUntil) > rule.now) return 'snoozed'
  return activity.section === 'working' ? working(rule.groupWorking) : activity.section
}
export const pageStatus = (page: BrowserTab, now: number): WorkspaceStatus =>
  browserTabCategory(page, now)

type SectionItem = { pinned: boolean; status: WorkspaceStatus }
/** Pinned items stay in view whatever their status. */
export const isLater = ({ pinned, status }: SectionItem) =>
  !pinned && (status === 'snoozed' || status === 'settled')

export type WorkspaceSection<Id extends string, T> = { id: Id; name: string; items: T[] }

export function workspaceSectionTotal(
  section: WorkspaceSection<string, unknown>,
  omittedSettled: number,
) {
  return section.items.length + (section.id === 'settled' ? omittedSettled : 0)
}

export function laterSummary<T>(
  sections: readonly WorkspaceSection<LaterSectionId, T>[],
  omittedSettled: number,
) {
  const counts = sections.map((section) => ({
    id: section.id,
    count: workspaceSectionTotal(section, omittedSettled),
  }))
  return {
    total: counts.reduce((sum, section) => sum + section.count, 0),
    single: sections.length === 1 ? sections[0] : undefined,
    breakdown: counts.length > 1 ? counts.map(({ count, id }) => `${count} ${id}`).join(' · ') : '',
  }
}

export function unifiedResourceKind(
  row: { kind: 'thread'; task: Task } | { kind: 'browser' } | { kind: 'terminal' },
): UnifiedSectionItemKind {
  if (row.kind === 'thread') return isCaptain(row.task) ? 'captain' : 'thread'
  return row.kind
}

export type UnifiedSectionResource = SectionItem & {
  title?: string
  offline?: boolean
  filterMeta?: Omit<UnifiedSectionGroupItem, 'kind' | 'pinned' | 'status'>
  row:
    | {
        kind: 'thread'
        task: Task
        owner?: { name?: string; repositories?: readonly Repository[]; agents?: readonly Agent[] }
      }
    | { kind: 'browser'; page?: BrowserTab }
    | {
        kind: 'terminal'
        project?: string
        computer?: string
        checkout?: string
        checkoutIsBranch?: boolean
      }
}

export function describeUnifiedResourceFilterMeta(
  item: UnifiedSectionResource,
): Omit<UnifiedSectionGroupItem, 'kind' | 'pinned' | 'status'> {
  if (item.filterMeta) return item.filterMeta
  const { row } = item
  if (row.kind === 'thread') {
    const { task, owner } = row
    const project = owner?.repositories?.find((repo) => repo.id === task.repositoryId)?.name
    const agent = owner?.agents ? resolveTaskAgent(task, owner.agents) : undefined
    return {
      project,
      computer: owner?.name,
      title: item.title ?? task.title,
      branch: task.checkoutBranch,
      provider: agent?.provider ?? task.harness?.provider ?? task.harnessHandoff?.provider,
      role: threadOverviewItemRole(task),
      hasPr: Boolean(task.pullRequest),
      unread: hasUnviewedTaskCompletion(task),
      offline: item.offline,
    }
  }
  if (row.kind === 'browser') {
    return {
      title: item.title ?? row.page?.title,
      url: row.page?.url,
      browserGroup: row.page?.groupName,
      offline: item.offline,
    }
  }
  return {
    project: row.project,
    computer: row.computer,
    title: item.title,
    branch: row.checkoutIsBranch ? row.checkout : undefined,
    offline: item.offline,
  }
}

/** Group Unified sidebar items according to the user's customizable section rules. */
export function unifiedWorkspaceSections<T extends UnifiedSectionResource>(
  items: readonly T[],
  config?: UnifiedWorkspaceSectionsConfig,
  laterOrder: readonly ThreadSection[] = defaultThreadSectionOrder,
  groupWorking = true,
): {
  main: UnifiedGroupedMainSection<T>[]
  later: UnifiedGroupedLaterSection<T>[]
} {
  const tagged = items.map((item) => ({
    item,
    kind: unifiedResourceKind(item.row),
    pinned: item.pinned,
    status: item.status,
    ...describeUnifiedResourceFilterMeta(item),
  }))
  const grouped = groupUnifiedWorkspaceItems(tagged, config, { groupWorking, laterOrder })
  return {
    main: grouped.main.map((section) => ({
      ...section,
      items: section.items.map((entry) => entry.item),
    })),
    later: grouped.later.map((section) => ({
      ...section,
      items: section.items.map((entry) => entry.item),
    })),
  }
}

/** Sort items into the classic status-only sections. Empty sections stay hidden. */
export function workspaceSections<T extends SectionItem>(
  items: readonly T[],
  order: readonly ThreadSection[] = defaultThreadSectionOrder,
  groupWorking = true,
): {
  main: WorkspaceSection<MainSectionId, T>[]
  later: WorkspaceSection<LaterSectionId, T>[]
} {
  // Grouping changes placement only. Live focus filters still see the working status.
  const sectionId = (item: T) =>
    item.pinned ? 'pinned' : item.status === 'working' ? working(groupWorking) : item.status
  const fill = <Id extends MainSectionId | LaterSectionId>(
    sections: readonly { id: Id; name: string }[],
  ) =>
    orderThreadSections(sections, (section) => section.id, order)
      .map((section) => ({
        ...section,
        items: items.filter((item) => sectionId(item) === section.id),
      }))
      .filter((section) => section.items.length)
  return { main: fill<MainSectionId>(mainSections), later: fill<LaterSectionId>(laterSections) }
}
