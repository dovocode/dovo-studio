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
import { Platform, View, useWindowDimensions } from 'react-native'
import { router } from 'expo-router'
import { runtimeResourceKey, runtimeComputerName, threadDescendants } from '@dovo/protocol'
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
import { visitTab } from '../browser/browser-state'
import { headerSearchWidth } from '../ui/layout/header-title-width'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { SearchField } from '../ui/controls/field'
import { EmptyState } from '../ui/content/empty-state'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { WorkspaceRowLayoutSheet } from './row-layout-settings'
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
  workspaceItems,
  type WorkspaceBucket,
  type WorkspaceItem,
} from './workspace-items'

type Row =
  | { kind: 'section'; id: WorkspaceBucket; count: number }
  | { kind: 'pinned-pages'; items: Extract<WorkspaceItem, { kind: 'browser' }>[] }
  | { kind: 'item'; item: WorkspaceItem }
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
  const { styles } = useTheme()
  const { view, setView, scroll: savedScroll } = useWorkspaceView(unified)
  const query = useDeferredValue(view.search.trim().toLowerCase())
  const [rowLayoutOpen, setRowLayoutOpen] = useState(false)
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
  const rows: Row[] = []
  for (const bucket of workspaceBuckets) {
    const members = workspaceBucketItems(items, bucket)
    if (!members.length) continue
    rows.push({ kind: 'section', id: bucket, count: members.length })
    if (preferences.collapsedThreadSections.includes(bucket) && !query) continue
    const pinnedPages =
      unified && bucket === 'pinned'
        ? members.filter(
            (item): item is Extract<WorkspaceItem, { kind: 'browser' }> => item.kind === 'browser',
          )
        : []
    if (pinnedPages.length) rows.push({ kind: 'pinned-pages', items: pinnedPages })
    for (const item of members) {
      if (pinnedPages.length && item.kind === 'browser') continue
      rows.push({ kind: 'item', item })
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
  const renderRow = (item: WorkspaceItem, cardPosition: 'single' | 'first' | 'middle' | 'last') => {
    const content =
      item.kind !== 'thread' ? (
        <StandaloneRow
          item={item}
          cardPosition={cardPosition}
          borderless
          profile={item.kind === 'browser' ? tabProfile(item.tab) : undefined}
          workspaceType={showTypeBadge}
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
              : row.kind === 'pinned-pages'
                ? 'pinned-pages'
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
                section={row.id}
                title={bucketTitle(row.id)}
                count={row.count}
                expanded={!!query || !preferences.collapsedThreadSections.includes(row.id)}
                accessibilityLabel={uiText('{value0}, {value1} items', {
                  value0: bucketTitle(row.id),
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
                return renderRow(row.item, cardPosition)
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
