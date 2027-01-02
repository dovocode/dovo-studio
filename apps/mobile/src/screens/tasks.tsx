import { WorkspaceRowLayoutSheet } from '../workspace/row-layout-settings'
import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { CreateBot } from '../bots/bot-create'
import { BotStrip } from '../bots/bot-strip'
import { requestMessageReveal } from '../tasks/conversation/message-reveal'
import {
  taskIsWorking,
  messageResultRank,
  watchRuntimeSettled,
  omittedSettledCount,
  settledSummaryPageSize,
  supportsSettledSummaryPaging,
} from '@dovo/protocol'
import { useTaskSearch } from '../tasks/list/use-task-search'
import { taskSearchScopes } from '../tasks/list/task-search-scopes'
import { EmptyState } from '../ui/content/empty-state'
import { useTaskPanes } from '../shell/task-panes'
import { contentColumn } from '../ui/layout/content-column'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { ClearScrollEdge } from '../ui/layout/clear-scroll-edge'
import { AppFlatList as FlatList, AppScrollView as ScrollView } from '../ui/layout/scroll'
import { StatusBarFade } from '../ui/layout/status-bar-fade'
import {
  collectFieldFilterSuggestions,
  directorWorkerClaim,
  groupThreadOverviewItems,
  hasUnviewedTaskCompletion,
  isDirector,
  resolveThreadOverviewSections,
  threadDescendants,
  threadOverviewItemRole,
  type NestedThread,
  type ThreadOverviewItemStatus,
  type ThreadSectionFilterField,
  settledThreadPreviewLimit,
  taskGroupOptions,
  taskSortOptions,
} from '@dovo/protocol'
import { SectionOrderSheet } from '../tasks/list/section-order-sheet'
import { useOptionalTaskListUndo } from '../tasks/list/task-list-undo'
import { listActiveDirectors } from '../tasks/directors/director-api'
import {
  MoveToDirectorSheet,
  type MoveToDirectorTarget,
} from '../tasks/directors/move-to-director-sheet'
import { useForegroundInterval } from '../runtime/state/app-active'
import { nativeEffect } from '../runtime/state/native-effect'
import {
  updateMobilePreferences,
  setMobileThreadSectionCollapsed,
  useCarMode,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../runtime/state/application-state'
import {
  compareTasks,
  isSnoozed,
  resolveTaskAgent,
  runtimeResourceKey,
  type RuntimeTask,
} from '@dovo/protocol'
import { useNavigation } from '../shell/navigation'
import { useKeyboardSearch } from '../shell/keyboard-search'
import { threadJump, type ThreadJumpTarget } from '../shell/thread-jump'
import { useMoreActions } from '../shell/more-actions'
import { groupThreads, threadSectionKey } from '../workspace/thread-group-section'
import { LockedUseNotice } from '../tasks/list/locked-use-notice'
import { WaitBarriersNotice } from '../tasks/list/wait-barriers-notice'
import { MobileActivityInboxSheet } from '../workspace/activity-inbox-sheet'
import { MobileWorkHome } from '../workspace/mobile-work-home'
import { matchesSidebarFocusFilter, type WorkHomeFocusFilter } from '@dovo/studio-core/work-home'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentRef,
} from 'react'
import {
  AccessibilityInfo,
  Alert,
  Platform,
  Pressable,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native'
import { Schema } from 'effect'
import { mutableStruct, responses } from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { sameRuntimeFields, useRuntimeSelector, type Runtime } from '../runtime/connection/provider'
import { FleetOverview } from '../runtime/connection/fleet-overview'
import { ProjectThreadFilter } from '../tasks/list/project-thread-filter'
import { projectFilterState, projectHasNestedThread } from '../tasks/list/project-filter-state'
import { TaskListRow, type TaskListRowActions } from '../tasks/list/task-list-row'
import { ThreadGroupMenu } from '../tasks/list/thread-group-menu'
import { ListSectionHeader, NeedsInputMarker, ThreadJumpBadge } from '../tasks/list/list-section'
import {
  taskListProjection,
  mobileThreadTree,
  type TaskListRowData,
} from '../tasks/list/task-list-projection'
import { taskRowStatus } from '../tasks/list/task-row-status'
import { useTaskListView } from '../tasks/list/task-list-view'
import { useListScroll } from '../ui/layout/use-list-scroll'
import { router } from 'expo-router'
import { chooseSnoozeDuration } from '../tasks/detail/use-task-lifecycle'
import { LifecycleActions } from '../tasks/detail/lifecycle-actions'
import { SettingsAction as Action } from './settings-controls'
import { SettingsSearchField as SearchField } from './settings-controls'
import { SettingsChoice as Choice } from './settings-controls'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { Icon } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { headerSearchWidth } from '../ui/layout/header-title-width'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useTheme } from '../ui/theme'
import { userErrorMessage } from '../runtime/diagnostics/error-message'
type TaskListItem =
  | { kind: 'history'; count: number }
  | {
      kind: 'group'
      key: string
      name: string
      count: number
      /** Set for a thread group, also while it is collapsed. */
      members?: readonly RuntimeTask[]
    }
  | { kind: 'task'; entry: RuntimeTask; section?: string }
const sortOptions = taskSortOptions.filter((option) => option.id !== 'status')
const selectTasksScreenRuntime = (runtime: Runtime) => ({
  refreshAll: runtime.refreshAll,
  overviews: runtime.overviews,
  profiles: runtime.profiles,
  activeId: runtime.activeId,
  readRuntime: runtime.readRuntime,
  ready: runtime.ready,
})
type TasksScreenSlice = ReturnType<typeof selectTasksScreenRuntime>
const sameHiddenTasksScreenRuntime = (a: TasksScreenSlice, b: TasksScreenSlice) =>
  a.refreshAll === b.refreshAll &&
  a.profiles === b.profiles &&
  a.activeId === b.activeId &&
  a.readRuntime === b.readRuntime &&
  a.ready === b.ready
export default function TasksScreen({ archived = false }: { archived?: boolean }) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const panes = useTaskPanes()
  const { width } = useWindowDimensions()

  const { navigate, focused } = useNavigation(),
    { refreshAll, overviews, profiles, activeId, readRuntime, ready } = useRuntimeSelector(
      selectTasksScreenRuntime,
      focused ? sameRuntimeFields : sameHiddenTasksScreenRuntime,
    )
  const { view, setView, scrollOffset, messageResultFocus } = useTaskListView()
  const car = useCarMode() && !archived
  const searchInput = useRef<ComponentRef<typeof TextInput>>(null)
  const [searchFocusRequested, setSearchFocusRequested] = useApplicationState(false)
  const focusSearch = useCallback(() => {
    setSearchFocusRequested(true)
  }, [setSearchFocusRequested])
  useEffect(() => {
    if (!searchFocusRequested) return
    searchInput.current?.focus()
    setSearchFocusRequested(false)
  }, [searchFocusRequested, setSearchFocusRequested])
  useKeyboardSearch(focusSearch, focused && !archived && !car && ready && profiles.length > 0)
  const moreActions = useMoreActions(navigate)
  // List ordering and grouping follow Settings → General.
  const preferences = useMobilePreferences()
  const grouping = archived || car ? 'none' : preferences.taskGrouping
  // Car mode shows what needs attention first; search, filters and project scope wait.
  const { search, source, sort, project } = archived
    ? { ...view, source: 'all', sort: 'newest', project: '' }
    : car
      ? { ...view, search: '', sort: 'priority', project: '' }
      : { ...view, sort: preferences.taskSort }
  const [creatingBot, setCreatingBot] = useApplicationState(false)
  const [rowLayoutOpen, setRowLayoutOpen] = useApplicationState(false)
  const [organizing, setOrganizing] = useApplicationState(false)
  const [inboxOpen, setInboxOpen] = useApplicationState(false)
  const [focusFilter, setFocusFilter] = useApplicationState<WorkHomeFocusFilter>('all')
  const [filtering, setFiltering] = useApplicationState(false)
  const filterSheet = useRef<SheetHandle>(null)
  const filtersActive = !!(
    search.trim() ||
    project ||
    (!archived && source !== 'all') ||
    (!archived && !car && focusFilter !== 'all')
  )
  const clearFilters = () => {
    scrollOffset.current = 0
    setFocusFilter('all')
    setView((current) => ({ ...current, search: '', project: '', source: 'all' }))
  }
  const [showAllSettled, setShowAllSettled] = useApplicationState(false)
  const [settledLimit, setSettledLimit] = useApplicationState(settledSummaryPageSize)
  const [groupMenu, setGroupMenu] = useApplicationState<{
    name: string
    members: readonly RuntimeTask[]
  } | null>(null)
  const [bulkMoveToDirectorOpen, setBulkMoveToDirectorOpen] = useApplicationState(false)
  const taskListUndo = useOptionalTaskListUndo()
  const [details, setDetails] = useApplicationState(''),
    [now, setNow] = useApplicationState(Date.now())
  const [selected, setSelected] = useApplicationState<Set<string>>(() => new Set())
  const selecting = !car && selected.size > 0
  const toggleSelected = (key: string) =>
    setSelected((current) => {
      if (allTasks.find((item) => item.key === key)?.task.replica) return current
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else {
        next.add(key)
        if (key === 'settled') {
          setShowAllSettled(false)
          setSettledLimit(settledSummaryPageSize)
        }
      }
      return next
    })
  const [bulkBusy, setBulkBusy] = useApplicationState(false)
  const collapsed = useMemo(
    () => new Set(preferences.collapsedThreadSections),
    [preferences.collapsedThreadSections],
  )
  useForegroundInterval(() => setNow(Date.now()), focused ? 60_000 : null)
  useEffect(() => {
    if (source !== 'all' && !profiles.some((profile) => profile.id === source)) {
      scrollOffset.current = 0
      setView((current) => ({
        ...current,
        source: 'all',
      }))
    }
  }, [profiles, source, setView, scrollOffset])
  const query = useDeferredValue(search.trim().toLowerCase())
  const [refreshing, setRefreshing] = useApplicationState(false)
  const [refreshError, setRefreshError] = useApplicationState('')
  const entries = useMemo(
    () => (source === 'all' ? overviews : overviews.filter((entry) => entry.profile.id === source)),
    [overviews, source],
  )
  const listLimit =
    archived ||
    project ||
    query ||
    selecting ||
    source !== 'all' ||
    !supportsSettledSummaryPaging(sort)
      ? undefined
      : settledLimit
  const pagingConnections = JSON.stringify(overviews.map((entry) => entry.profile.connection))
  const listConnections = useEffectEvent(() => overviews.map((entry) => entry.profile.connection))
  useEffect(() => {
    const stops = listConnections().map((connection) => watchRuntimeSettled(connection, listLimit))
    return () => stops.forEach((stop) => stop())
  }, [pagingConnections, listLimit])
  const omittedSettled = useMemo(
    () =>
      listLimit === undefined
        ? 0
        : omittedSettledCount(
            overviews.map((entry) => ({
              runtimeId:
                entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id,
              tasks: entry.snapshot?.workspace.tasks ?? [],
              page: entry.snapshot?.olderSettled,
            })),
          ),
    [listLimit, overviews],
  )
  const projectFilter = useMemo(() => projectFilterState(entries, project), [entries, project])
  const projectGroups = projectFilter.groups
  const projectMembers = projectFilter.members
  const searchScopes = useMemo(
    () =>
      taskSearchScopes(
        entries.map((entry) => entry.profile.id),
        { archived, project, projects: projectFilter.entries },
      ),
    [entries, archived, project, projectFilter],
  )
  const historySearch = useTaskSearch(entries, query, focused, searchScopes)
  const searchKeys = historySearch.keys.size ? JSON.stringify([...historySearch.keys].sort()) : ''
  const previousRows = useRef<ReadonlyMap<string, TaskListRowData>>(new Map())
  const rowData = useMemo(
    () => taskListProjection(overviews, now, previousRows.current),
    [overviews, now],
  )
  useLayoutEffect(() => {
    previousRows.current = rowData
  }, [rowData])
  const allTasks = useMemo(
    () => [...rowData.values()].filter((entry) => !entry.row.task.bot).map((entry) => entry.row),
    [rowData],
  )
  const previousTree = useRef<ReadonlyMap<string, NestedThread>>(new Map())
  const tree = useMemo(
    () =>
      mobileThreadTree(
        rowData,
        overviews,
        previousTree.current,
        (row) =>
          !row.task.bot &&
          (source === 'all' || row.runtimeId === source) &&
          (!project ||
            projectMembers.has(runtimeResourceKey(row.runtimeId, row.task.repositoryId))) &&
          (archived ? !!row.task.archivedAt : !row.task.archivedAt),
        (child) =>
          !archived &&
          (source === 'all' || child.runtimeId === source) &&
          (!project || projectHasNestedThread(projectMembers, project, child)),
      ),
    [rowData, overviews, source, project, projectMembers, archived],
  )
  useLayoutEffect(() => {
    previousTree.current = tree.nodes
  }, [tree])
  const detail = allTasks.find((item) => item.key === details)
  const detailRuntime = overviews.find((entry) => entry.profile.id === detail?.runtimeId)
  const detailAgent =
    detail && resolveTaskAgent(detail.task, detailRuntime?.snapshot?.workspace.agents ?? [])
  const tasks = useMemo(() => {
    const needsInput = new Set(tree.roots.filter((row) => row.needsInput).map((row) => row.key))
    const projects = new Map(allTasks.map((row) => [row.key, row.projectName]))
    return tree.roots
      .filter(
        ({ key, task, needsInput, projectName, runtimeName, runtimeId }) =>
          !task.bot &&
          (tree.contextKeys.has(key) ||
            ((source === 'all' || runtimeId === source) &&
              (!project ||
                projectMembers.has(runtimeResourceKey(runtimeId, task.repositoryId))))) &&
          (tree.contextKeys.has(key) || (archived ? !!task.archivedAt : !task.archivedAt)) &&
          (!car ||
            task.pinned ||
            (!task.archived &&
              !isSnoozed(task, now) &&
              (!task.waitingForFeedback || taskIsWorking(task) || needsInput))) &&
          (archived ||
            car ||
            focusFilter === 'all' ||
            matchesSidebarFocusFilter(task, focusFilter, { needsInput, now })) &&
          (!query ||
            historySearch.keys.has(key) ||
            threadDescendants(tree.nodes.get(key)?.children ?? []).some((child) =>
              historySearch.keys.has(child.key),
            ) ||
            [
              task.title,
              projectName,
              runtimeName,
              ...task.messages.map((message) => message.text),
              ...threadDescendants(tree.nodes.get(key)?.children ?? []).flatMap((child) => [
                child.title,
                child.computerName,
                child.projectName ?? '',
              ]),
            ].some((text) => text.toLowerCase().includes(query))),
      )
      .sort((a, b) => {
        if (archived)
          return (
            Number(!!b.task.pinned) - Number(!!a.task.pinned) ||
            (b.task.archivedAt ?? '').localeCompare(a.task.archivedAt ?? '') ||
            a.key.localeCompare(b.key)
          )
        // The protocol comparator sees scoped task/project IDs, even if hosts have identical data IDs.
        const first = {
            ...a.task,
            id: a.key,
            repositoryId: a.key,
          },
          second = {
            ...b.task,
            id: b.key,
            repositoryId: b.key,
          }
        return compareTasks(first, second, sort, needsInput, projects)
      })
  }, [
    allTasks,
    tree,
    source,
    car,
    focusFilter,
    now,
    query,
    sort,
    project,
    projectMembers,
    archived,
    searchKeys,
  ])
  const sectionConfig = useMemo(
    () =>
      resolveThreadOverviewSections(
        preferences.threadOverviewSections,
        preferences.threadSectionOrder,
      ),
    [preferences.threadOverviewSections, preferences.threadSectionOrder],
  )
  const customSectionIds = useMemo(
    () => new Set(sectionConfig.sections.map((section) => section.id)),
    [sectionConfig],
  )
  const sectionKey = useCallback(
    (key: string) => threadSectionKey(grouping, key, customSectionIds),
    [grouping, customSectionIds],
  )
  const agentsByRuntime = useMemo(
    () =>
      new Map(
        overviews.map((overview) => [
          overview.profile.id,
          overview.snapshot?.workspace.agents ?? [],
        ]),
      ),
    [overviews],
  )
  const threadFilterSuggestions = useMemo(
    () =>
      collectFieldFilterSuggestions<ThreadSectionFilterField, RuntimeTask>(tasks, {
        project: (entry) => entry.projectName,
        computer: (entry) => entry.runtimeName,
        branch: (entry) => entry.task.checkoutBranch,
        provider: (entry) =>
          resolveTaskAgent(entry.task, agentsByRuntime.get(entry.runtimeId) ?? [])?.provider ??
          entry.task.harness?.provider ??
          entry.task.harnessHandoff?.provider,
        model: (entry) =>
          resolveTaskAgent(entry.task, agentsByRuntime.get(entry.runtimeId) ?? [])?.model ??
          entry.task.harness?.model,
      }),
    [tasks, agentsByRuntime],
  )
  const listItems = useMemo(() => {
    if (archived || car) return tasks.map((entry): TaskListItem => ({ kind: 'task', entry }))
    const { sections: runtimeSections, ungrouped } = groupThreads(overviews, tasks, collapsed)
    const classifyStatus = (entry: RuntimeTask): ThreadOverviewItemStatus => {
      if (entry.task.archived) return 'settled'
      if (entry.needsInput) return 'needs-input'
      if (isSnoozed(entry.task, now)) return 'snoozed'
      if (entry.task.waitingForFeedback && !taskIsWorking(entry.task)) return 'waiting'
      if (taskIsWorking(entry.task)) return 'working'
      return 'active'
    }
    const classified = ungrouped.map((entry) => {
      const agent = resolveTaskAgent(entry.task, agentsByRuntime.get(entry.runtimeId) ?? [])
      return {
        entry,
        kind: isDirector(entry.task) ? ('captain' as const) : ('thread' as const),
        pinned: Boolean(entry.task.pinned),
        status: classifyStatus(entry),
        project: entry.projectName,
        computer: entry.runtimeName,
        branch: entry.task.checkoutBranch,
        provider:
          agent?.provider ?? entry.task.harness?.provider ?? entry.task.harnessHandoff?.provider,
        model: agent?.model ?? entry.task.harness?.model,
        title: entry.task.title,
        role: threadOverviewItemRole(entry.task),
        hasPr: Boolean(entry.task.pullRequest),
        unread: hasUnviewedTaskCompletion(entry.task),
        failed: entry.task.status === 'failed',
        offline: !entry.online,
      }
    })
    const keepEmptyIds = new Set<string>()
    if (omittedSettled > 0) keepEmptyIds.add('settled')
    const { sections: groupedSections } = groupThreadOverviewItems(classified, sectionConfig, {
      groupWorking: preferences.workingSection,
      keepEmptyIds,
    })

    const sectionTitle = (section: { id: string; name: string }) =>
      section.id === 'needs-input' && section.name === 'Needs input'
        ? uiText('Needs you')
        : uiText(section.name)

    const emitted: { key: string; items: TaskListItem[] }[] = []
    let insertedRuntimeSections = false
    const pushRuntimeSections = () => {
      if (insertedRuntimeSections || runtimeSections.length === 0) return
      insertedRuntimeSections = true
      for (const { key, name, count, members, tasks: sectionTasks } of runtimeSections) {
        emitted.push({
          key,
          items: [
            { kind: 'group', key, name, count, members },
            ...sectionTasks.map((entry): TaskListItem => ({ kind: 'task', entry })),
          ],
        })
      }
    }

    for (const section of groupedSections) {
      if (section.id === 'active') pushRuntimeSections()
      const entriesInSection = section.items.map((item) => item.entry)

      if (section.id === 'active' && grouping === 'project') {
        const identities = new Map(
          projectGroups.flatMap((group) =>
            group.entries.map(
              ({ runtimeId, repository }) =>
                [
                  runtimeResourceKey(runtimeId, repository.id),
                  {
                    key: group.key,
                    name: repository.kind === 'scratch' ? uiText('No Project') : group.name,
                  },
                ] as const,
            ),
          ),
        )
        const projects = new Map<string, { key: string; name: string; tasks: RuntimeTask[] }>()
        for (const entry of entriesInSection) {
          const identity = identities.get(
            runtimeResourceKey(entry.runtimeId, entry.task.repositoryId),
          )
          const key = identity?.key ?? runtimeResourceKey(entry.runtimeId, entry.task.repositoryId)
          const group = projects.get(key) ?? {
            key,
            name: identity?.name ?? entry.projectName,
            tasks: [],
          }
          group.tasks.push(entry)
          projects.set(key, group)
        }
        for (const group of [...projects.values()].sort(
          (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
        )) {
          if (!group.tasks.length) continue
          const collapseId = sectionKey(group.key)
          emitted.push({
            key: group.key,
            items: [
              { kind: 'group', key: group.key, name: group.name, count: group.tasks.length },
              ...(collapsed.has(collapseId)
                ? []
                : group.tasks.map((entry): TaskListItem => ({ kind: 'task', entry }))),
            ],
          })
        }
        continue
      }

      if (section.status === 'settled') {
        const total = entriesInSection.length + (section.id === 'settled' ? omittedSettled : 0)
        if (!total) continue
        const collapseId = sectionKey(section.id)
        emitted.push({
          key: section.id,
          items: [
            { kind: 'group', key: section.id, name: sectionTitle(section), count: total },
            ...(collapsed.has(collapseId)
              ? []
              : [
                  ...entriesInSection
                    .slice(
                      0,
                      showAllSettled || query.trim() || selecting
                        ? undefined
                        : settledThreadPreviewLimit,
                    )
                    .map((entry): TaskListItem => ({ kind: 'task', entry })),
                  ...(section.id === 'settled' &&
                  total > settledThreadPreviewLimit &&
                  !query.trim() &&
                  !selecting
                    ? [{ kind: 'history', count: total } satisfies TaskListItem]
                    : []),
                ]),
          ],
        })
        continue
      }

      if (!entriesInSection.length) continue
      const collapseId = sectionKey(section.id)
      emitted.push({
        key: section.id,
        items: [
          {
            kind: 'group',
            key: section.id,
            name: sectionTitle(section),
            count: entriesInSection.length,
          },
          ...(collapsed.has(collapseId)
            ? []
            : entriesInSection.map((entry): TaskListItem => ({ kind: 'task', entry }))),
        ],
      })
    }

    if (!insertedRuntimeSections && runtimeSections.length > 0) {
      const insertAt = emitted.findIndex(
        (group) =>
          group.key !== 'pinned' && group.key !== 'needs-input' && group.key !== 'captains',
      )
      const runtimeEmitted = runtimeSections.map(
        ({ key, name, count, members, tasks: sectionTasks }) => ({
          key,
          items: [
            { kind: 'group', key, name, count, members },
            ...sectionTasks.map((entry): TaskListItem => ({ kind: 'task', entry })),
          ] satisfies TaskListItem[],
        }),
      )
      if (insertAt < 0) emitted.push(...runtimeEmitted)
      else emitted.splice(insertAt, 0, ...runtimeEmitted)
    }

    return emitted.flatMap((section, index) => {
      const items = section.items.map((item): TaskListItem =>
        item.kind === 'task' ? { ...item, section: section.key } : item,
      )
      if (section.key !== 'active' || grouping === 'project') return items
      if (index === 0 && !collapsed.has('active'))
        return items.filter((item) => item.kind === 'task')
      return collapsed.has('active') ? items.filter((item) => item.kind === 'group') : items
    })
  }, [
    tasks,
    overviews,
    agentsByRuntime,
    grouping,
    now,
    projectGroups,
    collapsed,
    archived,
    car,
    showAllSettled,
    omittedSettled,
    query,
    selecting,
    preferences.workingSection,
    sectionConfig,
    sectionKey,
    uiText,
  ])
  // Only trailing collapsed sections can move to the bottom without changing their order.
  const { expandedItems, collapsedHeaders } = useMemo(() => {
    let footerStart = listItems.length
    while (footerStart > 0) {
      const item = listItems[footerStart - 1]!
      if (item.kind !== 'group' || !collapsed.has(sectionKey(item.key))) break
      footerStart--
    }
    return {
      expandedItems: listItems.slice(0, footerStart),
      collapsedHeaders: listItems
        .slice(footerStart)
        .filter((item): item is Extract<TaskListItem, { kind: 'group' }> => item.kind === 'group'),
    }
  }, [listItems, collapsed, sectionKey])
  const jumpTargets = useMemo(
    () =>
      archived || car || selecting || !focused
        ? []
        : expandedItems.flatMap((item) =>
            item.kind === 'task'
              ? [
                  {
                    key: item.entry.key,
                    runtimeId: item.entry.runtimeId,
                    taskId: item.entry.task.id,
                  },
                ]
              : [],
          ),
    [archived, car, selecting, focused, expandedItems],
  )
  const openJumpTarget = useEffectEvent((target: ThreadJumpTarget) => {
    navigate('tasks', target.taskId, target.runtimeId)
  })
  useEffect(
    () =>
      archived ? undefined : threadJump.offer(jumpTargets, (target) => openJumpTarget(target)),
    [archived, jumpTargets],
  )
  const botEntries = useMemo(() => {
    if (archived || car) return []
    const needle = query.trim().toLowerCase()
    const result: TaskListRowData[] = []
    for (const entry of rowData.values()) {
      const { row } = entry
      if (
        row.task.bot &&
        !row.task.archivedAt &&
        !row.task.delegation &&
        !row.task.replica &&
        (source === 'all' || row.runtimeId === source) &&
        (!needle ||
          `${row.task.title} ${row.task.bot.role} ${row.runtimeName}`
            .toLowerCase()
            .includes(needle))
      )
        result.push(entry)
    }
    return result
  }, [archived, car, rowData, source, query])
  const createBotDisabled = useMemo(
    () => !overviews.some((owner) => owner.connected && owner.snapshot?.botsSupported),
    [overviews],
  )
  const onCreateBot = useCallback(() => setCreatingBot(true), [setCreatingBot])
  // Bots have their own strip. Without Bots the strip hides and New Bot moves to the header menu.
  const newBotInMenu =
    !archived && !car && preferences.botsInThreads !== false && !botEntries.length
  const onOpenBot = useCallback(
    (id: string, runtimeId: string) => navigate('tasks', id, runtimeId),
    [navigate],
  )
  const keyExtractor = useCallback(
    (item: TaskListItem) =>
      item.kind === 'history'
        ? 'settled-history'
        : item.kind === 'group'
          ? `group:${grouping}:${item.key}`
          : item.entry.key,
    [grouping],
  )
  const renderSectionHeader = (
    item: Extract<TaskListItem, { kind: 'group' }>,
    showDivider = false,
  ) => {
    const key = sectionKey(item.key)
    return (
      <ListSectionHeader
        section={item.key}
        title={item.name}
        count={item.count}
        expanded={!collapsed.has(key)}
        accessibilityLabel={uiText('{value0}, {value1} tasks', {
          value0: item.name,
          value1: item.count,
        })}
        spaced={showDivider}
        onActions={
          item.members && !car && !selecting
            ? () => setGroupMenu({ name: item.name, members: item.members! })
            : undefined
        }
        actionsLabel={uiText('Actions for {value0}', { value0: item.name })}
        onPress={() => {
          const closing = !collapsed.has(key)
          setMobileThreadSectionCollapsed(key, closing)
          if (closing && key === 'settled') {
            setShowAllSettled(false)
            setSettledLimit(settledSummaryPageSize)
          }
        }}
      />
    )
  }
  const bulk = async (
    action: 'archive' | 'restore' | 'snooze' | 'pin' | 'delete',
    until?: string,
  ) => {
    const chosen = allTasks.filter((item) => !item.task.replica && selected.has(item.key))
    if (!chosen.length || bulkBusy) return
    if (action === 'snooze' && until === undefined) throw new Error('Choose a snooze duration.')
    setBulkBusy(true)
    try {
      for (const item of chosen) {
        const profile = profiles.find((entry) => entry.id === item.runtimeId)
        if (!profile) throw new Error(`${item.runtimeName} is unavailable`)
        if (action === 'archive' || action === 'restore' || action === 'delete')
          await readRuntime(
            profile,
            '/api/tasks/lifecycle',
            { id: item.task.id, action },
            responses.ok,
          )
        else {
          const field = action === 'pin' ? 'pinned' : 'snoozedUntil'
          const before =
            action === 'pin' ? (item.task.pinned ?? null) : (item.task.snoozedUntil ?? null)
          const after = action === 'pin' ? true : until!
          await readRuntime(
            profile,
            '/api/workspace',
            {
              collection: 'tasks',
              id: item.task.id,
              changes: { [field]: { before, after } },
            },
            mutableStruct({ revision: Schema.Number.pipe(Schema.check(Schema.isFinite())) }),
            'PATCH',
          )
        }
      }
      setSelected(new Set())
    } catch (cause) {
      Alert.alert(uiText('Bulk action stopped'), userErrorMessage(cause, uiText))
    } finally {
      await refreshAll().catch(() => undefined)
      setBulkBusy(false)
    }
  }
  const bulkDirectorTargets = useMemo<MoveToDirectorTarget[]>(() => {
    if (!selecting || archived) return []
    return allTasks
      .filter(
        (item) =>
          selected.has(item.key) &&
          !item.task.replica &&
          !item.task.bot &&
          !item.task.archivedAt &&
          !isDirector(item.task),
      )
      .map((item) => {
        const overview = overviews.find((entry) => entry.profile.id === item.runtimeId)
        const runtimeId =
          overview?.snapshot?.runtimeId ?? overview?.profile.connection.runtimeId ?? item.runtimeId
        return {
          runtimeId,
          profileId: item.runtimeId,
          threadId: item.task.id,
          title: item.task.title,
          alreadyClaimed: Boolean(directorWorkerClaim(item.task)),
        }
      })
  }, [selecting, archived, allTasks, selected, overviews])
  const bulkAvailableDirectors = useMemo(() => {
    if (!bulkDirectorTargets.length) return []
    const exclude = new Set<string>()
    for (const target of bulkDirectorTargets) {
      exclude.add(`${target.runtimeId}:${target.threadId}`)
      if (target.profileId) exclude.add(`${target.profileId}:${target.threadId}`)
    }
    return listActiveDirectors(overviews, exclude, bulkDirectorTargets)
  }, [bulkDirectorTargets, overviews])
  const chooseBulk = (action: 'archive' | 'restore' | 'snooze' | 'pin' | 'delete') => {
    if (action === 'snooze')
      return chooseSnoozeDuration('Snooze selected threads', (until) => void bulk(action, until))
    if (action === 'delete')
      Alert.alert(
        uiText('Delete selected threads?'),
        uiText(
          '{value0} threads will be deleted. This cannot be undone. Clean Dovo-created worktrees follow each computer’s cleanup setting.',
          { value0: selected.size },
        ),
        [
          { text: uiText('Cancel'), style: 'cancel' },
          { text: uiText('Delete'), style: 'destructive', onPress: () => void bulk(action) },
        ],
      )
    else void bulk(action)
  }
  const { retainPosition, ...listScroll } = useListScroll<TaskListItem>(scrollOffset, focused)
  const chrome = useChromeInsets()
  const openTask = (item: (typeof allTasks)[number]) => {
    retainPosition()
    setDetails('')
    // The route owns its computer scope. Saving a global selection must not delay a tap.
    navigate('tasks', item.task.id, item.runtimeId)
  }
  const messageResult = useRef<ComponentRef<typeof Pressable>>(null)
  useEffect(() => {
    if (!focused || historySearch.loading || !messageResultFocus.current) return
    const frame = requestAnimationFrame(() => {
      const result = messageResult.current
      if (!result) return
      messageResultFocus.current = ''
      if (Platform.OS === 'web') result.focus()
      else AccessibilityInfo.sendAccessibilityEvent(result, 'focus')
    })
    return () => cancelAnimationFrame(frame)
  }, [focused, historySearch.loading, messageResultFocus])
  const openMessage = (hit: (typeof historySearch.hits)[number]) => {
    const owner = entries.find((entry) => entry.profile.id === hit.runtimeId)
    if (!owner?.connected) return
    retainPosition()
    messageResultFocus.current = JSON.stringify([hit.runtimeId, hit.taskId, hit.messageId])
    requestMessageReveal(owner.profile.connection, hit.taskId, hit.messageId)
    navigate('tasks', hit.taskId, hit.runtimeId)
  }
  const [bestMatch, setBestMatch] = useApplicationState(false)
  const messageHits = useMemo(() => {
    if (!query || !historySearch.hits.length) return []
    return historySearch.hits
      .flatMap((hit) => {
        const owner = entries.find((entry) => entry.profile.id === hit.runtimeId)
        const task = owner?.snapshot?.workspace.tasks.find((task) => task.id === hit.taskId)
        if (!owner || (task && !!task.archivedAt !== archived)) return []
        if (
          project &&
          (!task ||
            !(
              (project === 'scratch' && !task.repositoryId) ||
              projectMembers.has(runtimeResourceKey(hit.runtimeId, task.repositoryId))
            ))
        )
          return []
        const projectName = task?.repositoryId
          ? (owner.snapshot?.workspace.repositories.find(({ id }) => id === task.repositoryId)
              ?.name ?? uiText('Project unavailable'))
          : task
            ? uiText('General')
            : undefined
        return [{ ...hit, owner, task, projectName }]
      })
      .sort(
        (a, b) =>
          (bestMatch
            ? messageResultRank(query, a.task?.title ?? '', a.snippet) -
              messageResultRank(query, b.task?.title ?? '', b.snippet)
            : 0) ||
          (b.task?.updatedAt ?? b.task?.createdAt ?? '').localeCompare(
            a.task?.updatedAt ?? a.task?.createdAt ?? '',
          ),
      )
  }, [query, historySearch.hits, entries, archived, project, projectMembers, uiText, bestMatch])
  const commands = {
    open: (key) => {
      if (selecting) return toggleSelected(key)
      const item = rowData.get(key)?.row
      if (item) openTask(item)
    },
    details: (key) => setDetails(key),
    select: toggleSelected,
  } satisfies TaskListRowActions
  const latestCommands = useRef(commands)
  useLayoutEffect(() => {
    latestCommands.current = commands
  })
  const rowCommands = useMemo<TaskListRowActions>(
    () => ({
      open: (key) => latestCommands.current.open(key),
      details: (key) => latestCommands.current.details(key),
      select: (key) => latestCommands.current.select(key),
    }),
    [],
  )
  if (ready && !profiles.length && !archived) return <Welcome />
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={archived ? uiText('Archived threads') : uiText('Threads')}
        scrollUnder={!selecting}
        titleContent={
          !car ? (
            <View
              style={{
                width: panes.expanded
                  ? '100%'
                  : Platform.OS === 'ios'
                    ? headerSearchWidth(width, 1)
                    : '100%',
                maxWidth: panes.expanded || Platform.OS === 'ios' ? undefined : 600,
                minWidth: 0,
              }}
            >
              <SearchField
                inBar
                inputRef={searchInput}
                label={archived ? uiText('Search archived threads') : uiText('Search threads')}
                placeholder={uiText('Search threads')}
                style={{ fontSize: 15 }}
                clearButtonMode="while-editing"
                returnKeyType="search"
                value={search}
                trailingAction={{
                  label: uiText('Filters'),
                  icon: 'filters',
                  selected: filtersActive,
                  onPress: () => setFiltering(true),
                }}
                onChangeText={(search) => {
                  messageResultFocus.current = ''
                  scrollOffset.current = 0
                  // The live pills hide during a search, so a kept focus would filter unseen.
                  if (search.trim()) setFocusFilter('all')
                  setView((current) => ({ ...current, search }))
                }}
              />
            </View>
          ) : undefined
        }
        buttons={
          archived
            ? []
            : [
                ...(car
                  ? []
                  : [
                      {
                        label: uiText('Activity Inbox'),
                        icon: 'checkCircle' as const,
                        overflow: true,
                        onPress: () => setInboxOpen(true),
                      },
                      ...(newBotInMenu
                        ? [
                            {
                              label: uiText('New Bot'),
                              icon: 'bot' as const,
                              overflow: true,
                              disabled: createBotDisabled,
                              onPress: onCreateBot,
                            },
                          ]
                        : []),
                      {
                        label: uiText('Customize workspace rows'),
                        icon: 'tune' as const,
                        overflow: true,
                        disabled: !preferences.ready,
                        onPress: () => setRowLayoutOpen(true),
                      },
                      {
                        label: uiText('Projects'),
                        icon: 'projects' as const,
                        overflow: true,
                        onPress: () => {
                          retainPosition()
                          navigate('scm')
                        },
                      },
                    ]),
                ...(car
                  ? [
                      {
                        label: uiText('Exit car mode'),
                        icon: 'car' as const,
                        selected: true,
                        onPress: () => updateMobilePreferences({ carMode: false }),
                      },
                    ]
                  : []),
                ...(panes.expanded
                  ? [
                      {
                        label: uiText('New thread'),
                        icon: 'add' as const,
                        disabled: !overviews.some(
                          (entry) => entry.connected || Boolean(entry.snapshot),
                        ),
                        onPress: () => router.push('/new', { withAnchor: true }),
                      },
                    ]
                  : []),
                {
                  label: uiText('Quick task'),
                  icon: 'jobs',
                  overflow: true,
                  onPress: () => router.push('/launch'),
                },
                ...moreActions,
              ]
        }
      />
      {rowLayoutOpen && !archived && !car && (
        <WorkspaceRowLayoutSheet initialKind="thread" onClose={() => setRowLayoutOpen(false)} />
      )}
      {selecting && (
        <View
          testID="Task selection toolbar"
          style={{
            ...contentColumn.collection,
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 16,
            paddingVertical: 4,
            backgroundColor: colors.background,
          }}
        >
          <Text style={[styles.muted, { flex: 1, fontSize: 14 }]}>
            <InterfaceText values={{ value0: selected.size }}>{'{value0} selected'}</InterfaceText>
          </Text>
          {(archived
            ? (['restore', 'delete'] as const)
            : (['archive', 'snooze', 'pin', 'delete'] as const)
          ).map((action) => (
            <Action
              key={action}
              secondary
              label={
                {
                  archive: uiText('Archive selected tasks'),
                  restore: uiText('Restore selected tasks'),
                  snooze: uiText('Snooze selected tasks'),
                  pin: uiText('Pin selected tasks'),
                  delete: uiText('Delete selected tasks'),
                }[action]
              }
              destructive={action === 'delete'}
              icon={
                (
                  {
                    archive: 'archive',
                    restore: 'reopen',
                    snooze: 'snooze',
                    pin: 'pin',
                    delete: 'trash',
                  } as const
                )[action]
              }
              disabled={!selected.size || bulkBusy}
              onPress={() => chooseBulk(action)}
            />
          ))}
          {!archived && bulkAvailableDirectors.length > 0 && bulkDirectorTargets.length > 0 && (
            <Action
              secondary
              label={
                bulkAvailableDirectors.some((d) => d.takeoverSupported)
                  ? uiText('Move selected threads to Director')
                  : uiText('Watch selected threads in Director')
              }
              icon="agents"
              disabled={!selected.size || bulkBusy}
              onPress={() => setBulkMoveToDirectorOpen(true)}
            />
          )}
          <IconButton
            label={uiText('Clear task selection')}
            icon="close"
            disabled={bulkBusy}
            onPress={() => setSelected(new Set())}
          />
        </View>
      )}
      {filtering && !car && (
        <Sheet
          ref={filterSheet}
          size="half"
          title={uiText('Filter threads')}
          onClose={() => setFiltering(false)}
        >
          {!archived && (
            <>
              <ProjectThreadFilter
                value={project}
                onChange={(project) => {
                  scrollOffset.current = 0
                  setView((current) => ({ ...current, project }))
                }}
              />
              <FleetOverview
                compact
                source={source}
                entries={overviews}
                onSelectSource={(source) => {
                  scrollOffset.current = 0
                  setView((current) => ({ ...current, source }))
                }}
              />
            </>
          )}
          {filtersActive && (
            <Action secondary label={uiText('Clear filters')} onPress={clearFilters} />
          )}
          {!archived && (
            <>
              <Choice
                label={uiText('Sort by')}
                value={preferences.taskSort}
                items={sortOptions.map((option) => ({ ...option, name: uiText(option.name) }))}
                onChange={(value) => {
                  const option = sortOptions.find((option) => option.id === value)
                  if (!option) return
                  scrollOffset.current = 0
                  updateMobilePreferences({ taskSort: option.id })
                  setView((current) => ({ ...current, sort: option.id }))
                }}
              />
              <Choice
                label={uiText('Group by')}
                value={preferences.taskGrouping}
                items={taskGroupOptions.map((option) => ({ ...option, name: uiText(option.name) }))}
                onChange={(value) => {
                  const option = taskGroupOptions.find((option) => option.id === value)
                  if (!option) return
                  scrollOffset.current = 0
                  updateMobilePreferences({ taskGrouping: option.id })
                }}
              />
              <Choice
                label={uiText('Row density')}
                value={preferences.threadDensity}
                items={[
                  { id: 'minimal', name: uiText('Minimal') },
                  { id: 'compact', name: uiText('Compact') },
                  { id: 'comfortable', name: uiText('Comfortable') },
                ]}
                onChange={(value) => {
                  if (value === 'minimal' || value === 'compact' || value === 'comfortable')
                    updateMobilePreferences({ threadDensity: value })
                }}
              />
              <Action
                secondary
                label={uiText('Organize sections')}
                onPress={() => filterSheet.current?.dismiss(() => setOrganizing(true))}
              />
            </>
          )}
        </Sheet>
      )}
      {creatingBot && (
        <CreateBot
          onClose={() => setCreatingBot(false)}
          onCreated={(id, runtimeId) => {
            setCreatingBot(false)
            navigate('tasks', id, runtimeId)
          }}
        />
      )}
      {inboxOpen && <MobileActivityInboxSheet onClose={() => setInboxOpen(false)} />}
      {organizing && (
        <SectionOrderSheet
          onClose={() => setOrganizing(false)}
          suggestions={threadFilterSuggestions}
        />
      )}
      <ClearScrollEdge>
        <FlatList
          {...listScroll}
          contentInsetAdjustmentBehavior="automatic"
          data={expandedItems}
          testID="Task list"
          scrollEventThrottle={32}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true)
            setRefreshError('')
            void runClientEffect(
              nativeEffect(() => refreshAll())
                .pipe(
                  Effect.catch((error) =>
                    nativeEffect(() =>
                      setRefreshError(error instanceof Error ? error.message : String(error)),
                    ),
                  ),
                )
                .pipe(Effect.ensuring(nativeEffect(() => setRefreshing(false)).pipe(Effect.orDie))),
            )
          }}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          updateCellsBatchingPeriod={60}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          keyExtractor={keyExtractor}
          contentContainerStyle={[
            styles.content,
            contentColumn.collection,
            {
              gap: 0,
              paddingHorizontal: 8,
              paddingTop: 4,
              ...visibleFill({ top: selecting ? 0 : chrome.top, bottom: chrome.bottom }),
            },
          ]}
          ListHeaderComponent={
            <View style={{ gap: 4 }}>
              {!archived && !car && !selecting && !query && (
                <MobileWorkHome
                  overviews={entries}
                  now={now}
                  focusFilter={focusFilter}
                  onFocusFilterChange={setFocusFilter}
                  onOpenThread={(runtimeId, taskId) => {
                    retainPosition()
                    setDetails('')
                    navigate('tasks', taskId, runtimeId)
                  }}
                  onOpenInbox={() => setInboxOpen(true)}
                />
              )}
              {botEntries.length > 0 && (
                <BotStrip
                  onCreate={onCreateBot}
                  createDisabled={createBotDisabled}
                  entries={botEntries}
                  onOpen={onOpenBot}
                />
              )}
              <LockedUseNotice />
              {!archived && !query && <WaitBarriersNotice />}
              {!!refreshError && (
                <Text accessibilityRole="alert" style={[styles.error, { paddingBottom: 10 }]}>
                  {refreshError}
                </Text>
              )}
              {!!query && !!messageHits.length && (
                <Action
                  secondary
                  label={
                    bestMatch
                      ? uiText('Best match · Sort by recent')
                      : uiText('Recent · Sort by best match')
                  }
                  onPress={() => setBestMatch((value) => !value)}
                />
              )}
              {historySearch.failures.map(({ runtimeId, name, error }) => (
                <View key={runtimeId} style={{ gap: 4 }}>
                  <Text accessibilityRole="alert" style={styles.error}>
                    {error}
                  </Text>
                  <Action
                    label={uiText('Retry search on {value0}', { value0: name })}
                    secondary
                    onPress={() => historySearch.retry(runtimeId)}
                  />
                </View>
              ))}
              {historySearch.loading && (
                <Text accessibilityRole="status" style={styles.muted}>
                  <InterfaceText>{'Searching conversation history…'}</InterfaceText>
                </Text>
              )}
              {!!historySearch.unscopedFull.length && (
                <Text accessibilityRole="status" style={styles.muted}>
                  {uiText(
                    'Update {value0} to search every message in this filter. Some matching messages may be missing.',
                    { value0: historySearch.unscopedFull.join(', ') },
                  )}
                </Text>
              )}
              {historySearch.offline && (
                <Text style={styles.muted}>
                  <InterfaceText>
                    {'Offline computers: searching saved thread details only.'}
                  </InterfaceText>
                </Text>
              )}
              {!!query && !!messageHits.length && (
                <View
                  accessibilityLabel={uiText('Message results')}
                  style={{ gap: 6, paddingVertical: 10 }}
                >
                  <Text style={{ color: colors.text, fontWeight: '600' }}>
                    <InterfaceText>{'Messages'}</InterfaceText>
                  </Text>
                  {messageHits.map((hit) => {
                    const key = JSON.stringify([hit.runtimeId, hit.taskId, hit.messageId])
                    return (
                      <Pressable
                        key={key}
                        ref={messageResultFocus.current === key ? messageResult : undefined}
                        accessibilityRole="button"
                        accessibilityLabel={uiText(
                          'Open {value0} message in {value1} on {value2}',
                          {
                            value0: hit.role,
                            value1: hit.task?.title ?? 'thread',
                            value2: hit.owner.profile.name,
                          },
                        )}
                        disabled={!hit.owner.connected}
                        onPress={() => openMessage(hit)}
                        style={{
                          padding: 12,
                          gap: 4,
                          opacity: hit.owner.connected ? 1 : 0.6,
                        }}
                      >
                        <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600' }}>
                          {hit.task?.title ?? uiText('Thread')}
                        </Text>
                        <Text style={styles.muted}>
                          {hit.projectName ? `${hit.projectName} · ` : ''}
                          {hit.owner.profile.name} · {hit.role}
                          {hit.task?.delegation || hit.task?.spawnParent
                            ? uiText(' · Child thread')
                            : ''}
                        </Text>
                        <Text numberOfLines={3} style={{ color: colors.text }}>
                          {hit.snippet}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
              )}
            </View>
          }
          renderItem={({ item, index }) =>
            item.kind === 'history' ? (
              <Action
                label={
                  showAllSettled
                    ? omittedSettled
                      ? uiText('Load more settled threads')
                      : uiText('Show fewer settled threads')
                    : omittedSettled
                      ? uiText('Show more settled threads')
                      : uiText('Show all {value0} settled threads', { value0: item.count })
                }
                onPress={() => {
                  if (!showAllSettled) setShowAllSettled(true)
                  else if (omittedSettled)
                    setSettledLimit((value) => Math.min(100000, value + settledSummaryPageSize))
                  else {
                    setShowAllSettled(false)
                    setSettledLimit(settledSummaryPageSize)
                  }
                }}
                secondary
              />
            ) : item.kind === 'group' ? (
              renderSectionHeader(item, index > 0)
            ) : (
              (() => {
                const previous = expandedItems[index - 1]
                const next = expandedItems[index + 1]
                const samePrev = previous?.kind === 'task' && previous.section === item.section
                const sameNext = next?.kind === 'task' && next.section === item.section
                const cardPosition = archived
                  ? undefined
                  : !samePrev && !sameNext
                    ? 'single'
                    : !samePrev
                      ? 'first'
                      : !sameNext
                        ? 'last'
                        : 'middle'
                return (
                  <View
                    style={
                      !archived &&
                      (index === 0 || expandedItems[index - 1]?.kind === 'group') && {
                        paddingTop: 2,
                      }
                    }
                  >
                    <TaskListRow
                      density={preferences.threadDensity ?? 'compact'}
                      cardPosition={cardPosition}
                      borderless
                      hideProject={!!project}
                      showPinBadge={!sectionConfig.pinAllOnTop}
                      showActiveSubagents={!archived}
                      row={rowData.get(item.entry.key)!.row}
                      needsInput={item.entry.needsInput}
                      thread={tree.nodes.get(item.entry.key)}
                      owner={rowData.get(item.entry.key)!.owner}
                      commands={rowCommands}
                      now={now}
                      testID={
                        profiles.length === 1
                          ? `Task ${item.entry.task.id}`
                          : `Task ${item.entry.key}`
                      }
                      disabled={bulkBusy}
                      showDevice={profiles.length > 1}
                      selectionActive={selecting}
                      selected={selected.has(item.entry.key)}
                      current={
                        !selecting &&
                        panes.expanded &&
                        panes.selected?.runtimeId === item.entry.runtimeId &&
                        panes.selected.taskId === item.entry.task.id
                      }
                    />
                    {!archived && item.section === 'needs-input' && <NeedsInputMarker />}
                    {!archived && <ThreadJumpBadge threadKey={item.entry.key} />}
                  </View>
                )
              })()
            )
          }
          ListFooterComponentStyle={{ flexGrow: 1, justifyContent: 'flex-end' }}
          ListFooterComponent={
            collapsedHeaders.length ? (
              <View accessibilityLabel={uiText('Collapsed thread categories')}>
                {collapsedHeaders.map((item, idx) => (
                  <View key={item.key}>
                    {renderSectionHeader(item, expandedItems.length > 0 || idx > 0)}
                  </View>
                ))}
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            listItems.length || historySearch.loading ? undefined : archived ? (
              <EmptyState
                icon="archive"
                title={
                  search ? uiText('No matching archived threads') : uiText('No archived threads')
                }
                description={
                  search
                    ? uiText('Try a different search.')
                    : uiText('Archived threads appear here. Restore them from the three-dot menu.')
                }
                action={
                  !!search && (
                    <Action
                      secondary
                      label={uiText('Clear search')}
                      onPress={() => setView((current) => ({ ...current, search: '' }))}
                    />
                  )
                }
              />
            ) : (
              <EmptyState
                icon="tasks"
                title={
                  filtersActive
                    ? uiText('No matching threads')
                    : entries.some((entry) => !entry.snapshot)
                      ? uiText('Waiting for your computers')
                      : uiText('Ready for your next idea')
                }
                description={
                  filtersActive
                    ? uiText('Try a different search or clear your filters.')
                    : entries.some((entry) => !entry.snapshot)
                      ? uiText('Threads will appear when your computer connects.')
                      : uiText('Start with a question, a fix, or something you want to build.')
                }
                action={
                  filtersActive ? (
                    <Action label={uiText('Clear filters')} secondary onPress={clearFilters} />
                  ) : (
                    <Action
                      label={uiText('New thread')}
                      disabled={
                        !overviews.some((entry) => entry.connected || Boolean(entry.snapshot))
                      }
                      onPress={() => router.push('/new', { withAnchor: true })}
                    />
                  )
                }
              />
            )
          }
        />
      </ClearScrollEdge>
      {!selecting && <StatusBarFade />}
      {groupMenu && <ThreadGroupMenu {...groupMenu} onClose={() => setGroupMenu(null)} />}
      {bulkMoveToDirectorOpen && bulkDirectorTargets.length > 0 && (
        <MoveToDirectorSheet
          targets={bulkDirectorTargets}
          onCompleted={(undo) => {
            setSelected(new Set())
            taskListUndo?.showCustomUndo(undo)
          }}
          onClose={() => setBulkMoveToDirectorOpen(false)}
        />
      )}
      {detail && (
        <Sheet title={uiText('Task details')} onClose={() => setDetails('')}>
          <Text style={styles.title}>{detail.task.title}</Text>
          <Text style={styles.muted}>
            {detail.projectName}
            {rowData.get(detail.key)?.owner.repository?.kind !== 'scratch' &&
              ` · ${detail.task.checkoutBranch ?? uiText('Project checkout')}`}
          </Text>
          <Text style={styles.muted}>
            {detail.runtimeName} ·{' '}
            {detail.online
              ? uiText('Online')
              : detail.reachability === 'offline'
                ? uiText('Offline')
                : uiText('Connecting…')}
          </Text>
          {!!detailAgent && (
            <Text style={styles.muted}>
              {detailAgent.provider}
              {detailAgent.model ? ` · ${detailAgent.model}` : ''}
            </Text>
          )}
          <Text style={styles.muted}>
            {taskRowStatus(detail.task, detail.needsInput, detail.online, now)}
            {' · '}
            {uiText('{value0} queued', { value0: detail.task.queue?.length ?? 0 })}
          </Text>
          <LifecycleActions
            task={detail.task}
            runtimeId={detail.runtimeId}
            runtimeIdentity={rowData.get(detail.key)?.owner.runtimeIdentity}
            allowReadState
          />
          {detail.runtimeId !== activeId && (
            <Action label={uiText('Open thread')} onPress={() => openTask(detail)} />
          )}
        </Sheet>
      )}
    </View>
  )
}

/** First run: one clear step instead of a settings list full of disabled rows. */
function Welcome() {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const { navigate } = useNavigation()
  const moreActions = useMoreActions(navigate)
  const chrome = useChromeInsets()

  return (
    <View style={styles.screen}>
      <ScreenHeader title={uiText('Threads')} buttons={moreActions} scrollUnder />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          ...visibleFill(chrome),
          justifyContent: 'center',
          padding: 24,
          gap: 24,
        }}
      >
        <View style={{ alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.selection,
            }}
          >
            <Icon name="device" size={30} color={colors.accent} />
          </View>
          <Text style={[styles.largeTitle, { fontSize: 26, textAlign: 'center' }]}>
            <InterfaceText>{'Connect your computer'}</InterfaceText>
          </Text>
          <Text style={[styles.muted, { fontSize: 15, lineHeight: 21, textAlign: 'center' }]}>
            <InterfaceText>
              {
                'Pair your phone to follow threads, answer questions, and review changes on your computer.'
              }
            </InterfaceText>
          </Text>
        </View>
        <View style={{ gap: 10 }}>
          <Action
            wide
            label={uiText('Scan pairing QR code')}
            onPress={() =>
              router.push({ pathname: '/settings/devices', params: { pair: '1', scan: '1' } })
            }
          />
          <Action
            wide
            secondary
            label={uiText('Connect a computer')}
            onPress={() => router.push({ pathname: '/settings/devices', params: { pair: '1' } })}
          />
          <Text style={[styles.muted, { textAlign: 'center' }]}>
            <InterfaceText>
              {'Use a QR code from Dovo or enter the address and pairing code from your computer.'}
            </InterfaceText>
          </Text>
        </View>
      </ScrollView>
    </View>
  )
}
