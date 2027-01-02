import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeIconName } from '../runtime/connection/runtime-icon-name'
import { BotStrip } from '../bots/bot-strip'
import { AgentWidgetsPanel } from '../widgets/agent-widgets-panel'
import { Schema } from 'effect'
import { agentWidgetSchema, mutableStruct } from '@dovo/protocol'
import { CreateBot } from '../bots/bot-create'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Platform, Pressable, View, useWindowDimensions } from 'react-native'
import { router } from 'expo-router'
import {
  collectFieldFilterSuggestions,
  extractUrlHostname,
  groupUnifiedWorkspaceItems,
  hasUnviewedTaskCompletion,
  normalizeUnifiedWorkspaceSections,
  partitionBrowserTabGroups,
  resolveTaskAgent,
  runtimeResourceKey,
  runtimeComputerName,
  threadDescendants,
  threadOverviewItemRole,
  type BrowserTabGroupColor,
  type BrowserTabTreeRow,
  type UnifiedSectionFilterField,
  type UnifiedSectionGroupItem,
  type UnifiedSectionStatusFilter,
} from '@dovo/protocol'
import { matchesSidebarFocusFilter, type WorkHomeFocusFilter } from '@dovo/studio-core/work-home'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import {
  sameArrayBy,
  sameRuntimeSlice,
  sameTerminalOverview,
  useSelectedRuntime,
} from '../runtime/connection/selector'
import { useForegroundInterval } from '../runtime/state/app-active'
import {
  useMobilePreferences,
  setMobileThreadSectionCollapsed,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { useNavigation } from '../shell/navigation'
import { useMoreActions } from '../shell/more-actions'
import { useTaskPanes } from '../shell/task-panes'
import { useBrowserWorkspace } from '../browser/browser-workspace'
import { useBrowserTabProfilesWithRuntime } from '../browser/use-browser-tab-profiles'
import {
  BROWSER_TAB_GROUP_COLOR_HEX,
  removeTabGroup,
  visitTab,
  type BrowserTab,
} from '../browser/browser-state'
import { Icon } from '../ui/controls/icon'
import { headerSearchWidth } from '../ui/layout/header-title-width'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { SearchField } from '../ui/controls/field'
import { EmptyState } from '../ui/content/empty-state'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { WorkspaceRowLayoutSheet } from './row-layout-settings'
import { UnifiedSectionsSheet } from './unified-sections-sheet'
import { WorkspaceStarter } from './workspace-starter'
import { ResourceActions } from './resource-actions'
import { PinnedPageStrip } from './pinned-page-strip'
import { StandaloneRow } from './standalone-row'
import { TaskListRow, type TaskListRowActions } from '../tasks/list/task-list-row'
import { ListSectionHeader, NeedsInputMarker } from '../tasks/list/list-section'
import { taskListProjection, mobileThreadTree } from '../tasks/list/task-list-projection'
import { projectFilterState, projectHasNestedThread } from '../tasks/list/project-filter-state'
import { ProjectThreadFilter } from '../tasks/list/project-thread-filter'
import { useListScroll } from '../ui/layout/use-list-scroll'
import { AppFlatList as FlatList } from '../ui/layout/scroll'
import { contentColumn } from '../ui/layout/content-column'
import { Sheet } from '../ui/layout/sheet'
import { Choice } from '../ui/controls/choice'
import { Action } from '../ui/controls/action'
import { MobileActivityInboxSheet } from './activity-inbox-sheet'
import { MobileWorkHome, WorkHomePill } from './mobile-work-home'
import {
  defaultWorkspaceView,
  selectWorkspaceFocus,
  selectWorkspaceKind,
  useWorkspaceView,
  type WorkspaceKind,
} from './workspace-view'
import {
  terminalHref,
  workspaceBucketItems,
  workspaceBuckets,
  workspaceItemUnifiedKind,
  workspaceItemUnifiedStatus,
  workspaceItems,
  type WorkspaceBucket,
  type WorkspaceItem,
} from './workspace-items'

type Row =
  | {
      kind: 'section'
      id: string
      title: string
      dotKey: string
      count: number
    }
  | {
      kind: 'tab-group'
      sectionId: string
      name: string
      color: BrowserTabGroupColor
      count: number
      collapsed: boolean
    }
  | {
      kind: 'pinned-pages'
      sectionId: string
      items: Extract<WorkspaceItem, { kind: 'browser' }>[]
    }
  | {
      kind: 'item'
      item: WorkspaceItem
      nestDepth?: number
      hasChildren?: boolean
      childCount?: number
      childrenCollapsed?: boolean
    }
const emptyThreadProjection: ReturnType<typeof taskListProjection> = new Map()
const emptyThreadTree: ReturnType<typeof mobileThreadTree> = {
  roots: [],
  nodes: new Map(),
  rootKeys: new Map(),
  contextKeys: new Set(),
}
const selectWorkspaceOverviewRuntime = (runtime: Runtime) => ({
  overviews: runtime.overviews,
  profiles: runtime.profiles,
  refreshAll: runtime.refreshAll,
  readRuntime: runtime.readRuntime,
})
type WorkspaceOverviewSlice = ReturnType<typeof selectWorkspaceOverviewRuntime>
const sameTerminalWorkspaceSlice = (a: WorkspaceOverviewSlice, b: WorkspaceOverviewSlice) =>
  a.profiles === b.profiles &&
  a.refreshAll === b.refreshAll &&
  a.readRuntime === b.readRuntime &&
  sameArrayBy(a.overviews, b.overviews, sameTerminalOverview)
const sameHiddenWorkspaceSlice = (a: WorkspaceOverviewSlice, b: WorkspaceOverviewSlice) =>
  a.profiles === b.profiles && a.refreshAll === b.refreshAll && a.readRuntime === b.readRuntime

export function WorkspaceOverview({ unified = false }: { unified?: boolean }) {
  const uiText = useInterfaceText()

  const { navigate, focused } = useNavigation()
  const runtime = useSelectedRuntime(
    runtimeProvider,
    selectWorkspaceOverviewRuntime,
    !unified ? sameTerminalWorkspaceSlice : focused ? sameRuntimeSlice : sameHiddenWorkspaceSlice,
  )
  const browser = useBrowserWorkspace()
  const preferences = useMobilePreferences()
  const more = useMoreActions(navigate)
  const { styles, colors } = useTheme()
  const { view, setView, scroll: savedScroll } = useWorkspaceView(unified)
  const query = useDeferredValue(view.search.trim().toLowerCase())
  const [rowLayoutOpen, setRowLayoutOpen] = useState(false)
  const [sectionsOpen, setSectionsOpen] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const listScroll = useListScroll<Row>(savedScroll, focused)
  const chrome = useChromeInsets()
  const previousThreads = useRef<ReturnType<typeof taskListProjection>>(new Map())
  const [now, setNow] = useState(Date.now())
  const [actions, setActions] = useState<WorkspaceItem | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [starterActive, setStarterActive] = useState(false)
  const [creatingBot, setCreatingBot] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  // Unified lists a kind only while its own workspace is on, so every row can open.
  const showPages = unified && preferences.browserWorkspaceEnabled
  const showTerminals = !unified || preferences.terminalWorkspaceEnabled
  // A saved type falls back to All when its workspace is switched off.
  const kind: WorkspaceKind =
    (view.kind === 'browser' && !showPages) || (view.kind === 'terminal' && !showTerminals)
      ? 'all'
      : view.kind
  const showThreads = unified && (kind === 'all' || kind === 'thread')
  const focus = showThreads ? view.focus : 'all'
  const tabProfile = useBrowserTabProfilesWithRuntime(
    browser.state.tabs,
    focused && unified && (!!preferences.workspaceRowLayouts?.website || rowLayoutOpen),
    undefined,
    runtime.overviews,
    runtime.readRuntime,
  )
  const previousTree = useRef<ReturnType<typeof mobileThreadTree>['nodes']>(new Map())
  useForegroundInterval(() => setNow(Date.now()), focused ? 60_000 : null)
  const waitingForThreads = runtime.overviews.some(
    (entry) => !entry.snapshot && !entry.error && !entry.unauthorized,
  )
  const threadRows = useMemo(
    () =>
      unified
        ? taskListProjection(runtime.overviews, now, previousThreads.current)
        : emptyThreadProjection,
    [unified, runtime.overviews, now],
  )
  const projectFilter = useMemo(
    () => projectFilterState(runtime.overviews, unified ? view.project : ''),
    [unified, runtime.overviews, view.project],
  )
  // A saved project stays in the view while its computers are away and applies when they return.
  const project = projectFilter.exists ? view.project : ''
  const projectMembers = projectFilter.members
  const tree = useMemo(
    () =>
      unified
        ? mobileThreadTree(
            threadRows,
            runtime.overviews,
            previousTree.current,
            (row) =>
              !row.task.archivedAt &&
              (view.computer === 'all' || row.runtimeId === view.computer) &&
              (!project ||
                projectMembers.has(runtimeResourceKey(row.runtimeId, row.task.repositoryId))),
            (child) =>
              (view.computer === 'all' || child.runtimeId === view.computer) &&
              (!project || projectHasNestedThread(projectMembers, project, child)),
          )
        : emptyThreadTree,
    [unified, threadRows, runtime.overviews, view.computer, project, projectMembers],
  )
  useLayoutEffect(() => {
    if (!unified) return
    previousThreads.current = threadRows
    previousTree.current = tree.nodes
  }, [unified, threadRows, tree])
  useEffect(() => {
    if (
      view.computer !== 'all' &&
      view.computer !== 'device' &&
      !runtime.profiles.some((profile) => profile.id === view.computer)
    ) {
      setView((current) => ({ ...current, computer: 'all' }))
    }
  }, [view.computer, runtime.profiles, setView])
  const allItems = useMemo(
    () =>
      workspaceItems(
        runtime.overviews,
        showPages ? browser.state.tabs : [],
        now,
        tree.contextKeys,
        unified,
      ).filter((item) => item.kind !== 'terminal' || showTerminals),
    [
      runtime.overviews,
      browser.state.tabs,
      unified,
      showPages,
      showTerminals,
      now,
      tree.contextKeys,
    ],
  )
  const threadRoots = useMemo(() => new Map(tree.roots.map((row) => [row.key, row])), [tree])
  const showBotStrip = showThreads
  const bots = useMemo(
    () =>
      [...threadRows.values()].filter(
        ({ row }) =>
          row.task.bot &&
          !row.task.archivedAt &&
          !row.task.delegation &&
          !row.task.replica &&
          (view.computer === 'all' || row.runtimeId === view.computer) &&
          `${row.task.title} ${row.task.bot.role} ${row.runtimeName}`.toLowerCase().includes(query),
      ),
    [threadRows, view.computer, query],
  )
  const botKeys = useMemo(() => new Set(bots.map(({ row }) => row.key)), [bots])
  const items = useMemo(
    () =>
      allItems
        .flatMap((item): WorkspaceItem[] => {
          if (item.kind !== 'thread') return [item]
          const root = threadRoots.get(runtimeResourceKey(item.runtimeId, item.task.id))
          if (!root) return []
          return [
            {
              ...item,
              needsInput: root.needsInput,
              section:
                !item.task.archived && !item.pinned && root.needsInput
                  ? 'needs-input'
                  : item.section,
            },
          ]
        })
        .filter(
          (item) =>
            !(
              showBotStrip &&
              preferences.botsInThreads !== false &&
              item.kind === 'thread' &&
              botKeys.has(runtimeResourceKey(item.runtimeId, item.task.id))
            ) &&
            (kind === 'all' || item.kind === kind) &&
            (focus === 'all' ||
              (item.kind === 'thread' &&
                matchesSidebarFocusFilter(item.task, focus, {
                  needsInput: item.needsInput,
                  now,
                }))) &&
            (view.computer === 'all' ||
              (item.kind === 'browser'
                ? item.tab.kind === 'local'
                  ? view.computer === 'device'
                  : item.tab.runtimeId === view.computer
                : item.runtimeId === view.computer ||
                  (item.kind === 'thread' &&
                    tree.contextKeys.has(runtimeResourceKey(item.runtimeId, item.task.id))))) &&
            (!project ||
              (item.kind === 'thread'
                ? projectMembers.has(runtimeResourceKey(item.runtimeId, item.task.repositoryId)) ||
                  tree.contextKeys.has(runtimeResourceKey(item.runtimeId, item.task.id))
                : item.kind === 'terminal' &&
                  !!item.terminal.repositoryId &&
                  projectMembers.has(
                    runtimeResourceKey(item.runtimeId, item.terminal.repositoryId),
                  ))) &&
            (`${item.title} ${item.detail} ${item.status}`.toLowerCase().includes(query) ||
              (item.kind === 'thread' &&
                threadDescendants(
                  tree.nodes.get(runtimeResourceKey(item.runtimeId, item.task.id))?.children ?? [],
                ).some((child) =>
                  `${child.title} ${child.computerName}`.toLowerCase().includes(query),
                ))),
        ),
    [
      allItems,
      kind,
      focus,
      now,
      view.computer,
      project,
      projectMembers,
      query,
      threadRoots,
      tree,
      showBotStrip,
      preferences.botsInThreads,
      botKeys,
    ],
  )
  const commands: TaskListRowActions = {
    open: (key) => {
      const row = threadRows.get(key)?.row
      if (row) {
        listScroll.retainPosition()
        navigate('tasks', row.task.id, row.runtimeId)
      }
    },
    details: (key) => {
      const item = allItems.find(
        (item) =>
          item.kind === 'thread' && runtimeResourceKey(item.runtimeId, item.task.id) === key,
      )
      if (item) setActions(item)
    },
  }
  const latestCommands = useRef(commands)
  useLayoutEffect(() => {
    latestCommands.current = commands
  })
  const threadCommands = useMemo<TaskListRowActions>(
    () => ({
      open: (key) => latestCommands.current.open(key),
      details: (key) => latestCommands.current.details(key),
    }),
    [],
  )
  const bucketTitle = (bucket: WorkspaceBucket) => {
    switch (bucket) {
      case 'pinned':
        return uiText('Pinned')
      case 'needs-input':
        return uiText('Needs you')
      case 'active':
        return uiText('Open')
      case 'settled':
        return uiText('Snoozed & Settled')
    }
  }
  const sectionConfig = useMemo(
    () => normalizeUnifiedWorkspaceSections(preferences.unifiedWorkspaceSections),
    [preferences.unifiedWorkspaceSections],
  )
  const browserTabGroupsEnabled = preferences.browserTabGroupsEnabled !== false
  const browserNestedTabsEnabled = preferences.browserNestedTabsEnabled !== false
  const collapsedBrowserTabGroups = useMemo(
    () => new Set(preferences.collapsedBrowserTabGroupNames ?? []),
    [preferences.collapsedBrowserTabGroupNames],
  )
  const collapsedBrowserTabs = useMemo(
    () => new Set(preferences.collapsedBrowserTabIds ?? []),
    [preferences.collapsedBrowserTabIds],
  )
  const toggleBrowserTabGroup = (name: string) => {
    const current = preferences.collapsedBrowserTabGroupNames ?? []
    updateMobilePreferences({
      collapsedBrowserTabGroupNames: current.includes(name)
        ? current.filter((entry) => entry !== name)
        : [...current, name],
    })
  }
  const toggleBrowserTabChildren = (tabId: string) => {
    const current = preferences.collapsedBrowserTabIds ?? []
    updateMobilePreferences({
      collapsedBrowserTabIds: current.includes(tabId)
        ? current.filter((entry) => entry !== tabId)
        : [...current, tabId],
    })
  }
  const overviewsById = useMemo(
    () => new Map(runtime.overviews.map((overview) => [overview.profile.id, overview] as const)),
    [runtime.overviews],
  )
  const describeWorkspaceItemFilterMeta = useCallback(
    (item: WorkspaceItem): Omit<UnifiedSectionGroupItem, 'kind' | 'pinned' | 'status'> => {
      if (item.kind === 'thread') {
        const owner = overviewsById.get(item.runtimeId)
        const agent = resolveTaskAgent(item.task, owner?.snapshot?.workspace.agents ?? [])
        return {
          project: item.repository?.name,
          computer: owner ? runtimeComputerName(owner) : undefined,
          title: item.title || item.task.title,
          branch: item.task.checkoutBranch,
          provider:
            agent?.provider ?? item.task.harness?.provider ?? item.task.harnessHandoff?.provider,
          role: threadOverviewItemRole(item.task),
          hasPr: Boolean(item.task.pullRequest),
          unread: hasUnviewedTaskCompletion(item.task),
          offline: item.offline,
        }
      }
      if (item.kind === 'browser') {
        return {
          project: item.linkedProject || undefined,
          computer: item.computer,
          title: item.title || item.tab.title,
          url: item.tab.url,
          domain: extractUrlHostname(item.tab.url),
          browserGroup: item.tab.groupName,
          offline: item.offline,
        }
      }
      return {
        project: item.repository?.name,
        computer: item.computer,
        title: item.title,
        branch: item.terminal.checkoutBranch,
        offline: item.offline,
      }
    },
    [overviewsById],
  )
  const unifiedFilterSuggestions = useMemo(
    () =>
      collectFieldFilterSuggestions(allItems.map(describeWorkspaceItemFilterMeta), {
        project: (meta) => meta.project,
        computer: (meta) => meta.computer,
        branch: (meta) => meta.branch,
        provider: (meta) => meta.provider,
        domain: (meta) => meta.domain ?? extractUrlHostname(meta.url),
        'browser-group': (meta) => meta.browserGroup,
      } satisfies Partial<
        Record<
          UnifiedSectionFilterField,
          (meta: ReturnType<typeof describeWorkspaceItemFilterMeta>) => string | undefined
        >
      >),
    [allItems, describeWorkspaceItemFilterMeta],
  )
  const rows: Row[] = []
  if (unified) {
    const tagged = items.map((item) => ({
      item,
      kind: workspaceItemUnifiedKind(item),
      pinned: item.section === 'pinned',
      status: workspaceItemUnifiedStatus(item),
      ...describeWorkspaceItemFilterMeta(item),
    }))
    const grouped = groupUnifiedWorkspaceItems(tagged, sectionConfig, {
      groupWorking: preferences.workingSection !== false,
      laterOrder: preferences.threadSectionOrder,
    })
    const dotKeyFor = (id: string, status: UnifiedSectionStatusFilter) =>
      status === 'needs-input' || status === 'working' ? status : id
    for (const section of grouped.main) {
      const members = section.items.map((entry) => entry.item)
      if (!members.length) continue
      rows.push({
        kind: 'section',
        id: section.id,
        title: uiText(section.name),
        dotKey: dotKeyFor(section.id, section.status),
        count: members.length,
      })
      if (preferences.collapsedThreadSections.includes(section.id) && !query) continue
      const pinnedPages =
        section.id === 'pinned' || !sectionConfig.pinAllOnTop
          ? members.filter(
              (item): item is Extract<WorkspaceItem, { kind: 'browser' }> =>
                item.kind === 'browser' && item.pinned,
            )
          : []
      if (pinnedPages.length) {
        rows.push({ kind: 'pinned-pages', sectionId: section.id, items: pinnedPages })
      }
      const nonPinnedMembers = members.filter(
        (item) => !(pinnedPages.length && item.kind === 'browser' && item.pinned),
      )
      const browserMembers = nonPinnedMembers.filter(
        (item): item is Extract<WorkspaceItem, { kind: 'browser' }> => item.kind === 'browser',
      )
      const allowGroups =
        browserTabGroupsEnabled && section.id !== 'settled' && section.id !== 'snoozed'
      if (!browserMembers.length || (!allowGroups && !browserNestedTabsEnabled)) {
        for (const item of nonPinnedMembers) rows.push({ kind: 'item', item })
        continue
      }
      const itemByTabId = new Map(browserMembers.map((entry) => [entry.tab.id, entry]))
      const partition = partitionBrowserTabGroups(
        browserMembers.map((entry) => entry.tab),
        {
          tabGroupsEnabled: allowGroups,
          nestedTabsEnabled: browserNestedTabsEnabled,
          collapsedTabIds: collapsedBrowserTabs,
          expandAll: Boolean(query),
          revealTabId: browser.state.active,
        },
      )
      const groupByTabId = new Map<string, (typeof partition.namedGroups)[number]>()
      for (const group of partition.namedGroups) {
        for (const tab of group.tabs) groupByTabId.set(tab.id, group)
      }
      const ungroupedRootSlices = new Map<string, BrowserTabTreeRow<BrowserTab>[]>()
      let currentSlice: BrowserTabTreeRow<BrowserTab>[] | undefined
      for (const row of partition.ungroupedRows) {
        if (row.depth === 0) {
          currentSlice = [row]
          ungroupedRootSlices.set(row.tab.id, currentSlice)
        } else if (currentSlice) {
          currentSlice.push(row)
        }
      }
      const emittedGroups = new Set<string>()
      const emittedTabIds = new Set<string>()
      for (const item of nonPinnedMembers) {
        if (item.kind !== 'browser') {
          rows.push({ kind: 'item', item })
          continue
        }
        const tabId = item.tab.id
        if (emittedTabIds.has(tabId)) continue
        const group = groupByTabId.get(tabId)
        if (group) {
          if (emittedGroups.has(group.name)) continue
          emittedGroups.add(group.name)
          for (const tab of group.tabs) emittedTabIds.add(tab.id)
          const collapsed = !query && collapsedBrowserTabGroups.has(group.name)
          rows.push({
            kind: 'tab-group',
            sectionId: section.id,
            name: group.name,
            color: group.color,
            count: group.tabs.length,
            collapsed,
          })
          if (!collapsed) {
            for (const row of group.rows) {
              const member = itemByTabId.get(row.tab.id)
              if (member) {
                rows.push({
                  kind: 'item',
                  item: member,
                  nestDepth: row.depth,
                  hasChildren: row.hasChildren,
                  childCount: row.childCount,
                  childrenCollapsed: row.collapsed,
                })
              }
            }
          }
        } else {
          const slice = ungroupedRootSlices.get(tabId)
          if (!slice) continue
          for (const row of slice) {
            emittedTabIds.add(row.tab.id)
            const member = itemByTabId.get(row.tab.id)
            if (member) {
              rows.push({
                kind: 'item',
                item: member,
                nestDepth: row.depth,
                hasChildren: row.hasChildren,
                childCount: row.childCount,
                childrenCollapsed: row.collapsed,
              })
            }
          }
        }
      }
    }
    const laterMembers = grouped.later.flatMap((section) =>
      section.items.map((entry) => entry.item),
    )
    if (laterMembers.length) {
      rows.push({
        kind: 'section',
        id: 'settled',
        title: uiText('Snoozed & Settled'),
        dotKey: 'settled',
        count: laterMembers.length,
      })
      if (!preferences.collapsedThreadSections.includes('settled') || query) {
        for (const item of laterMembers) rows.push({ kind: 'item', item })
      }
    }
  } else {
    for (const bucket of workspaceBuckets) {
      const members = workspaceBucketItems(items, bucket)
      if (!members.length) continue
      rows.push({
        kind: 'section',
        id: bucket,
        title: bucketTitle(bucket),
        dotKey: bucket,
        count: members.length,
      })
      if (preferences.collapsedThreadSections.includes(bucket) && !query) continue
      for (const item of members) rows.push({ kind: 'item', item })
    }
  }
  const open = (item: WorkspaceItem) => {
    listScroll.retainPosition()
    if (item.kind === 'thread') navigate('tasks', item.task.id, item.runtimeId)
    else if (item.kind === 'terminal') router.push(terminalHref(item.runtimeId, item.terminal.id))
    else {
      browser.change((state) => visitTab(state, item.tab.id))
      navigate('browser')
    }
  }
  // One type needs no badge. The badge tells the types apart only while the list mixes them.
  const showTypeBadge = unified && kind === 'all'
  const renderRow = (
    row: Extract<Row, { kind: 'item' }>,
    cardPosition: 'single' | 'first' | 'middle' | 'last',
  ) => {
    const { item } = row
    const content =
      item.kind !== 'thread' ? (
        <StandaloneRow
          item={item}
          cardPosition={cardPosition}
          borderless
          profile={item.kind === 'browser' ? tabProfile(item.tab) : undefined}
          workspaceType={showTypeBadge}
          nestDepth={row.nestDepth ?? 0}
          hasChildren={row.hasChildren ?? false}
          childCount={row.childCount ?? 0}
          childrenCollapsed={row.childrenCollapsed ?? false}
          onToggleChildren={
            item.kind === 'browser' && row.hasChildren
              ? () => toggleBrowserTabChildren(item.tab.id)
              : undefined
          }
          onOpen={() => open(item)}
          onActions={() => setActions(item)}
        />
      ) : (
        (() => {
          const data = threadRows.get(runtimeResourceKey(item.runtimeId, item.task.id))
          return data ? (
            <TaskListRow
              row={data.row}
              needsInput={threadRoots.get(data.row.key)?.needsInput ?? data.row.needsInput}
              owner={data.owner}
              thread={tree.nodes.get(data.row.key)}
              commands={threadCommands}
              now={now}
              testID={`Workspace thread ${item.title}`}
              disabled={false}
              density={preferences.threadDensity}
              cardPosition={cardPosition}
              borderless
              showDevice={runtime.profiles.length > 1}
              showTypeIndicator={showTypeBadge}
              showPinBadge={unified && !sectionConfig.pinAllOnTop}
            />
          ) : null
        })()
      )
    if (!content) return null
    if (
      item.section === 'needs-input' ||
      (item.section === 'pinned' && item.kind === 'thread' && item.needsInput)
    ) {
      return (
        <View>
          {content}
          <NeedsInputMarker />
        </View>
      )
    }
    return content
  }
  const storageError = unified && browser.storageError
  const notice = error || storageError
  const filtered = !!(
    query ||
    kind !== 'all' ||
    focus !== 'all' ||
    view.computer !== 'all' ||
    project
  )
  // Bots have their own strip. Without Bots the strip hides and New Bot moves to the header menu.
  const botStripVisible = showBotStrip && preferences.botsInThreads !== false && bots.length > 0
  const newBotInMenu = showBotStrip && preferences.botsInThreads !== false && !bots.length
  const createBotDisabled = !runtime.overviews.some(
    (owner) => owner.connected && owner.snapshot?.botsSupported,
  )
  const resetView = () => {
    savedScroll.current = 0
    setView(defaultWorkspaceView)
  }
  const changeFocus = useCallback(
    (next: WorkHomeFocusFilter) => {
      savedScroll.current = 0
      setView((current) => selectWorkspaceFocus(current, next))
    },
    [savedScroll, setView],
  )
  const typePill = (id: WorkspaceKind, label: string) => (
    <WorkHomePill
      fill
      role="tab"
      tone="accent"
      label={label}
      selected={kind === id && focus === 'all'}
      onPress={() => {
        savedScroll.current = 0
        setView((current) => selectWorkspaceKind(current, id))
      }}
    />
  )
  // One kind needs no switch. The Terminals tab never shows these.
  const typePills =
    unified && (showPages || showTerminals) ? (
      <View
        testID="Workspace type"
        accessibilityRole="tablist"
        accessibilityLabel={uiText('Show')}
        style={{ flexDirection: 'row', gap: 6 }}
      >
        {typePill('all', uiText('All'))}
        {typePill('thread', uiText('Threads'))}
        {showPages && typePill('browser', uiText('Pages'))}
        {showTerminals && typePill('terminal', uiText('Terminals'))}
      </View>
    ) : undefined
  const { width } = useWindowDimensions()
  const { detailWidth } = useTaskPanes()
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={unified ? uiText('Workspace') : uiText('Terminals')}
        scrollUnder={!notice}
        titleContent={
          <View
            style={{
              width: Platform.OS === 'ios' ? headerSearchWidth(detailWidth || width, 2) : '100%',
              maxWidth: 600,
              minWidth: 0,
            }}
          >
            <SearchField
              inBar
              label={uiText('Search workspace')}
              placeholder={unified ? uiText('Search your workspace') : uiText('Search terminals')}
              style={{ fontSize: 15 }}
              clearButtonMode="while-editing"
              returnKeyType="search"
              value={view.search}
              trailingAction={{
                label: uiText('Workspace filters'),
                icon: 'filters',
                selected: view.computer !== 'all' || !!view.project,
                onPress: () => setFiltering(true),
              }}
              onChangeText={(search) => {
                savedScroll.current = 0
                setView((current) => ({
                  ...current,
                  search,
                  focus: search.trim() ? 'all' : current.focus,
                }))
              }}
            />
          </View>
        }
        buttons={[
          {
            label: unified ? uiText('Start something') : uiText('New terminal'),
            icon: 'add',
            onPress: () => router.push(unified ? '/workspace/new' : '/terminal/new'),
          },
          // The Inbox pill shows only with live work, so the menu keeps the inbox reachable.
          ...(unified
            ? [
                {
                  label: uiText('Activity Inbox'),
                  icon: 'checkCircle' as const,
                  overflow: true,
                  onPress: () => setInboxOpen(true),
                },
              ]
            : []),
          ...(newBotInMenu
            ? [
                {
                  label: uiText('New Bot'),
                  icon: 'bot' as const,
                  overflow: true,
                  disabled: createBotDisabled,
                  onPress: () => setCreatingBot(true),
                },
              ]
            : []),
          ...(unified
            ? [
                {
                  label: uiText('Customize sections'),
                  icon: 'stack' as const,
                  overflow: true,
                  disabled: !preferences.ready,
                  onPress: () => setSectionsOpen(true),
                },
              ]
            : []),
          {
            label: uiText('Customize workspace rows'),
            icon: 'tune',
            overflow: true,
            disabled: !preferences.ready,
            onPress: () => setRowLayoutOpen(true),
          },
          ...more,
        ]}
      />
      {!!notice && (
        <Text accessibilityRole="alert" style={[styles.error, { paddingHorizontal: 16 }]}>
          {notice}
        </Text>
      )}
      {starterActive || (!allItems.length && !filtered && !waitingForThreads) ? (
        <WorkspaceStarter
          initialMode={unified ? 'thread' : 'terminal'}
          embedded
          onActiveChange={setStarterActive}
        />
      ) : (
        <FlatList
          {...listScroll}
          contentInsetAdjustmentBehavior="automatic"
          scrollEventThrottle={32}
          keyboardDismissMode="on-drag"
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          updateCellsBatchingPeriod={60}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          data={rows}
          keyExtractor={(row) =>
            row.kind === 'section'
              ? `section:${row.id}`
              : row.kind === 'tab-group'
                ? `tab-group:${row.sectionId}:${row.name}`
                : row.kind === 'pinned-pages'
                  ? `pinned-pages:${row.sectionId}`
                  : row.item.key
          }
          contentContainerStyle={{
            ...contentColumn.collection,
            paddingHorizontal: 8,
            paddingBottom: 24,
            ...visibleFill({ top: notice ? 0 : chrome.top, bottom: chrome.bottom }),
          }}
          keyboardShouldPersistTaps="handled"
          refreshing={refreshing}
          ListHeaderComponent={
            <View>
              {unified && (
                <MobileWorkHome
                  overviews={runtime.overviews}
                  now={now}
                  focusFilter={focus}
                  onFocusFilterChange={changeFocus}
                  onOpenThread={(runtimeId, taskId) => {
                    listScroll.retainPosition()
                    navigate('tasks', taskId, runtimeId)
                  }}
                  onOpenInbox={() => setInboxOpen(true)}
                  leadingPills={typePills}
                  showThreadWork={showThreads && !query}
                />
              )}
              {showBotStrip && (
                <BotStrip
                  entries={bots}
                  onOpen={(id, runtimeId) => {
                    listScroll.retainPosition()
                    navigate('tasks', id, runtimeId)
                  }}
                  onCreate={bots.length ? () => setCreatingBot(true) : undefined}
                  createDisabled={createBotDisabled}
                />
              )}
              {runtime.overviews.map((owner) => {
                const widgets = owner.snapshot?.agentWidgets
                if (
                  !owner.connected ||
                  owner.snapshot?.agentWidgetsSupported !== true ||
                  !widgets?.length
                ) {
                  return null
                }
                const interactResSchema = mutableStruct({
                  outcome: mutableStruct({
                    allowed: Schema.Boolean,
                    effect: Schema.optional(Schema.String),
                    reason: Schema.optional(Schema.String),
                  }),
                  widget: agentWidgetSchema,
                })
                return (
                  <View
                    key={`widgets:${owner.profile.id}`}
                    style={{ paddingHorizontal: 14, paddingBottom: 8 }}
                  >
                    <AgentWidgetsPanel
                      supported
                      widgets={widgets}
                      onOpenThread={(taskId) => {
                        listScroll.retainPosition()
                        navigate('tasks', taskId, owner.profile.id)
                      }}
                      onInteract={(interaction) =>
                        runtime.readRuntime(
                          owner.profile,
                          '/api/widgets/interact',
                          interaction,
                          interactResSchema,
                        )
                      }
                    />
                  </View>
                )
              })}
            </View>
          }
          onRefresh={() => {
            setRefreshing(true)
            setError('')
            void runtime
              .refreshAll()
              .catch((cause: unknown) =>
                setError(cause instanceof Error ? cause.message : String(cause)),
              )
              .finally(() => setRefreshing(false))
          }}
          ListEmptyComponent={
            botStripVisible && !filtered ? undefined : (
              <EmptyState
                icon={waitingForThreads ? 'tasks' : 'search'}
                title={waitingForThreads ? uiText('Loading threads…') : uiText('No matching items')}
                description={
                  waitingForThreads
                    ? uiText('Connecting to your computers.')
                    : uiText('Try another title, project or computer.')
                }
                action={
                  !waitingForThreads && (
                    <Action secondary label={uiText('Clear filters')} onPress={resetView} />
                  )
                }
              />
            )
          }
          renderItem={({ item: row, index }) =>
            row.kind === 'section' ? (
              <ListSectionHeader
                section={row.dotKey}
                title={row.title}
                count={row.count}
                expanded={!!query || !preferences.collapsedThreadSections.includes(row.id)}
                accessibilityLabel={uiText('{value0}, {value1} items', {
                  value0: row.title,
                  value1: row.count,
                })}
                spaced={index > 0}
                onPress={() =>
                  setMobileThreadSectionCollapsed(
                    row.id,
                    !preferences.collapsedThreadSections.includes(row.id),
                  )
                }
              />
            ) : row.kind === 'tab-group' ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 14,
                  paddingTop: 8,
                  paddingBottom: 4,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    row.collapsed
                      ? uiText('Expand tab group {value0}', { value0: row.name })
                      : uiText('Collapse tab group {value0}', { value0: row.name })
                  }
                  accessibilityState={{ expanded: !row.collapsed }}
                  onPress={() => toggleBrowserTabGroup(row.name)}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    minHeight: 32,
                  }}
                >
                  <Icon name={row.collapsed ? 'next' : 'down'} size={13} color={colors.muted} />
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: BROWSER_TAB_GROUP_COLOR_HEX[row.color],
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, fontSize: 12, fontWeight: '600', color: colors.text }}
                  >
                    {row.name}
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: colors.muted,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {row.count}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Ungroup {value0}', { value0: row.name })}
                  onPress={() => browser.change((state) => removeTabGroup(state, row.name).state)}
                  style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                    {uiText('Ungroup')}
                  </Text>
                </Pressable>
              </View>
            ) : row.kind === 'pinned-pages' ? (
              <PinnedPageStrip
                items={row.items}
                workspaceType={showTypeBadge}
                onOpen={open}
                onActions={setActions}
              />
            ) : (
              (() => {
                // A bucket header separates buckets, so neighbouring rows share one card.
                const samePrev = rows[index - 1]?.kind === 'item'
                const sameNext = rows[index + 1]?.kind === 'item'
                const cardPosition =
                  !samePrev && !sameNext
                    ? 'single'
                    : !samePrev
                      ? 'first'
                      : !sameNext
                        ? 'last'
                        : 'middle'
                return renderRow(row, cardPosition)
              })()
            )
          }
        />
      )}
      {rowLayoutOpen && (
        <WorkspaceRowLayoutSheet
          initialKind={
            !unified || kind === 'terminal' ? 'terminal' : kind === 'browser' ? 'website' : 'thread'
          }
          onClose={() => setRowLayoutOpen(false)}
          profile={unified ? tabProfile : undefined}
        />
      )}
      {sectionsOpen && unified && (
        <UnifiedSectionsSheet
          onClose={() => setSectionsOpen(false)}
          suggestions={unifiedFilterSuggestions}
        />
      )}
      {filtering && (
        <Sheet size="half" title={uiText('Workspace filters')} onClose={() => setFiltering(false)}>
          {unified && (
            <ProjectThreadFilter
              value={view.project}
              onChange={(project) => {
                savedScroll.current = 0
                setView((current) => ({ ...current, project }))
              }}
            />
          )}
          <Choice
            label={uiText('Computer')}
            value={view.computer}
            items={[
              { id: 'all', name: uiText('All computers') },
              ...(unified ? [{ id: 'device', name: uiText('This device') }] : []),
              ...runtime.overviews.map((owner) => ({
                id: owner.profile.id,
                name: runtimeComputerName(owner),
                icon: runtimeIconName(owner.snapshot?.runtimeIcon),
              })),
            ]}
            onChange={(computer) => {
              savedScroll.current = 0
              setView((current) => ({ ...current, computer }))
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
          <Action secondary label={uiText('Reset filters')} onPress={resetView} />
        </Sheet>
      )}
      {actions && <ResourceActions item={actions} onClose={() => setActions(null)} />}
      {inboxOpen && <MobileActivityInboxSheet onClose={() => setInboxOpen(false)} />}
      {creatingBot && (
        <CreateBot
          onClose={() => setCreatingBot(false)}
          onCreated={(id, runtimeId) => {
            setCreatingBot(false)
            navigate('tasks', id, runtimeId)
          }}
        />
      )}
    </View>
  )
}
