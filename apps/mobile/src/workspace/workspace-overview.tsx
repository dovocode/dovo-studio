import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotStrip } from '../bots/bot-strip'
import { AgentWidgetsPanel } from '../widgets/agent-widgets-panel'
import { Schema } from 'effect'
import { agentWidgetSchema, mutableStruct } from '@dovo/protocol'
import { CreateBot } from '../bots/bot-create'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { router } from 'expo-router'
import {
  orderThreadSections,
  runtimeResourceKey,
  runtimeComputerName,
  threadDescendants,
} from '@dovo/protocol'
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
import { useBrowserWorkspace } from '../browser/browser-workspace'
import { useBrowserTabProfilesWithRuntime } from '../browser/use-browser-tab-profiles'
import { visitTab } from '../browser/browser-state'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { SearchField } from '../ui/controls/field'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { WorkspaceRowLayoutSheet } from './row-layout-settings'
import { WorkspaceStarter } from './workspace-starter'
import { ResourceActions } from './resource-actions'
import { StandaloneRow } from './standalone-row'
import { TaskListRow, type TaskListRowActions } from '../tasks/list/task-list-row'
import { taskListProjection, mobileThreadTree } from '../tasks/list/task-list-projection'
import { useListScroll } from '../ui/layout/use-list-scroll'
import { contentColumn } from '../ui/layout/content-column'
import { Sheet } from '../ui/layout/sheet'
import { Choice } from '../ui/controls/choice'
import { Action } from '../ui/controls/action'
import { useWorkspaceView } from './workspace-view'
import {
  terminalHref,
  workspaceItems,
  workspaceSections,
  type WorkspaceItem,
  type WorkspaceSection,
} from './workspace-items'

type Row =
  | { kind: 'section'; id: WorkspaceSection; title: string; count: number }
  | { kind: 'pages'; items: Extract<WorkspaceItem, { kind: 'browser' }>[] }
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
  const { styles, colors, highContrast } = useTheme()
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
  const tabProfile = useBrowserTabProfilesWithRuntime(
    browser.state.tabs,
    focused && unified && (!!preferences.workspaceRowLayouts?.website || rowLayoutOpen),
    undefined,
    runtime.overviews,
    runtime.readRuntime,
  )
  const previousTree = useRef<ReturnType<typeof mobileThreadTree>['nodes']>(new Map())
  useForegroundInterval(() => setNow(Date.now()), focused ? 15000 : null)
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
  const tree = useMemo(
    () =>
      unified
        ? mobileThreadTree(
            threadRows,
            runtime.overviews,
            previousTree.current,
            (row) =>
              !row.task.archivedAt && (view.computer === 'all' || row.runtimeId === view.computer),
            (child) => view.computer === 'all' || child.runtimeId === view.computer,
          )
        : emptyThreadTree,
    [unified, threadRows, runtime.overviews, view.computer],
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
        unified ? browser.state.tabs : [],
        now,
        tree.contextKeys,
        unified,
      ).filter((item) => unified || item.kind === 'terminal'),
    [runtime.overviews, browser.state.tabs, unified, now, tree.contextKeys],
  )
  const threadRoots = useMemo(() => new Map(tree.roots.map((row) => [row.key, row])), [tree])
  const showBotStrip = unified && ['all', 'thread', 'bot'].includes(view.kind)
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
            (view.kind === 'all' ||
              item.kind === view.kind ||
              (view.kind === 'bot' && item.kind === 'thread' && !!item.task.bot)) &&
            (view.computer === 'all' ||
              (item.kind === 'browser'
                ? item.tab.kind === 'local'
                  ? view.computer === 'device'
                  : item.tab.runtimeId === view.computer
                : item.runtimeId === view.computer ||
                  (item.kind === 'thread' &&
                    tree.contextKeys.has(runtimeResourceKey(item.runtimeId, item.task.id))))) &&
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
      view.kind,
      view.computer,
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
  const orderedSections = orderThreadSections(
    workspaceSections,
    (section) => section.id,
    preferences.threadSectionOrder,
  )
    .map((section) => ({
      ...section,
      members: items.filter((item) => item.section === section.id),
    }))
    .filter((section) => section.members.length > 0)
  const rows: Row[] = []
  for (const section of orderedSections) {
    rows.push({
      kind: 'section',
      id: section.id,
      title: section.title,
      count: section.members.length,
    })
    if (preferences.collapsedThreadSections.includes(section.id) && !query.trim()) continue
    const pages =
      section.id === 'pinned'
        ? section.members.filter(
            (item): item is Extract<WorkspaceItem, { kind: 'browser' }> => item.kind === 'browser',
          )
        : []
    if (pages.length) rows.push({ kind: 'pages', items: pages })
    for (const item of section.members)
      if (!(section.id === 'pinned' && item.kind === 'browser')) rows.push({ kind: 'item', item })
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
  const renderRow = (item: WorkspaceItem, cardPosition: 'single' | 'first' | 'middle' | 'last') => {
    const content =
      item.kind !== 'thread' ? (
        <StandaloneRow
          item={item}
          cardPosition={cardPosition}
          borderless
          profile={item.kind === 'browser' ? tabProfile(item.tab) : undefined}
          workspaceType={unified}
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
              showTypeIndicator={unified}
            />
          ) : null
        })()
      )
    if (!content) return null
    if (item.section === 'needs-input') {
      return (
        <View
          style={{
            paddingLeft: 4,
            borderLeftWidth: 2,
            borderLeftColor: colors.warning,
          }}
        >
          {content}
        </View>
      )
    }
    return content
  }
  const storageError = unified && browser.storageError
  const notice = error || storageError
  const filtered = !!(query || view.kind !== 'all' || view.computer !== 'all')
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={unified ? uiText('Workspace') : uiText('Terminals')}
        scrollUnder={!notice}
        titleContent={
          <View style={{ width: '100%', maxWidth: 600, minWidth: 0 }}>
            <SearchField
              label={uiText('Search workspace')}
              placeholder={unified ? uiText('Search your workspace') : uiText('Search terminals')}
              style={{ fontSize: 15 }}
              value={view.search}
              onChangeText={(search) => {
                savedScroll.current = 0
                setView((current) => ({ ...current, search }))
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
          {
            label: uiText('Workspace filters'),
            icon: 'filters',
            selected: filtered,
            onPress: () => setFiltering(true),
          },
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
          initialMode={unified ? 'auto' : 'terminal'}
          embedded
          onActiveChange={setStarterActive}
        />
      ) : (
        <FlatList
          {...listScroll}
          contentInsetAdjustmentBehavior="automatic"
          scrollEventThrottle={16}
          keyboardDismissMode="on-drag"
          data={rows}
          keyExtractor={(row) =>
            row.kind === 'section'
              ? `section:${row.id}`
              : row.kind === 'pages'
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
              {showBotStrip && (
                <BotStrip
                  entries={bots}
                  onOpen={(id, runtimeId) => {
                    listScroll.retainPosition()
                    navigate('tasks', id, runtimeId)
                  }}
                  onCreate={() => setCreatingBot(true)}
                  createDisabled={
                    !runtime.overviews.some(
                      (owner) => owner.connected && owner.snapshot?.botsSupported,
                    )
                  }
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
            showBotStrip && preferences.botsInThreads !== false && bots.length ? undefined : (
              <View style={{ padding: 24, alignItems: 'center', gap: 12 }}>
                <Icon
                  name={waitingForThreads ? 'tasks' : 'search'}
                  size={28}
                  color={colors.muted}
                />
                <Text style={styles.title}>
                  {waitingForThreads ? uiText('Loading threads…') : uiText('No matching items')}
                </Text>
                <Text style={styles.muted}>
                  {waitingForThreads
                    ? uiText('Connecting to your computers.')
                    : uiText('Try another title, project or computer.')}
                </Text>
                {!waitingForThreads && (
                  <Action
                    secondary
                    label={uiText('Clear filters')}
                    onPress={() => setView({ search: '', kind: 'all', computer: 'all' })}
                  />
                )}
              </View>
            )
          }
          renderItem={({ item: row, index }) =>
            row.kind === 'section' ? (
              <View style={{ marginTop: index > 0 ? 10 : 2 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('{value0}, {value1} items', {
                    value0: row.title,
                    value1: row.count,
                  })}
                  accessibilityState={{
                    expanded: !!query || !preferences.collapsedThreadSections.includes(row.id),
                  }}
                  hitSlop={{ top: 6, bottom: 6 }}
                  onPress={() =>
                    setMobileThreadSectionCollapsed(
                      row.id,
                      !preferences.collapsedThreadSections.includes(row.id),
                    )
                  }
                  style={({ pressed }) => ({
                    minHeight: 32,
                    flexDirection: 'row',
                    gap: 6,
                    alignItems: 'center',
                    paddingVertical: 5,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <Icon
                    name={preferences.collapsedThreadSections.includes(row.id) ? 'next' : 'down'}
                    size={11}
                    color={colors.muted}
                  />
                  {['needs-input', 'working', 'waiting', 'snoozed', 'settled'].includes(row.id) && (
                    <View
                      style={{
                        width: 5,
                        height: 5,
                        borderRadius: 2.5,
                        backgroundColor:
                          row.id === 'needs-input' || row.id === 'waiting'
                            ? colors.warning
                            : row.id === 'working'
                              ? colors.accent
                              : row.id === 'settled'
                                ? colors.success
                                : colors.muted,
                      }}
                    />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.muted,
                      {
                        flexShrink: 1,
                        fontWeight: '500',
                        fontSize: 11.5,
                        lineHeight: 15,
                        letterSpacing: 0.5,
                        textTransform: 'uppercase',
                      },
                    ]}
                  >
                    {row.title}
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      {
                        fontSize: 11.5,
                        lineHeight: 15,
                        fontWeight: '500',
                        opacity: highContrast ? 1 : 0.72,
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                  >
                    {row.count}
                  </Text>
                </Pressable>
              </View>
            ) : row.kind === 'pages' ? (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 6,
                  paddingVertical: 6,
                  paddingHorizontal: 6,
                  marginBottom: 4,
                  borderBottomWidth: highContrast ? 1 : 0.5,
                  borderBottomColor: colors.border,
                }}
              >
                {row.items.map((item) => (
                  <StandaloneRow
                    key={item.key}
                    item={item}
                    tile
                    workspaceType={unified}
                    onOpen={() => open(item)}
                    onActions={() => setActions(item)}
                  />
                ))}
              </View>
            ) : (
              (() => {
                const previous = rows[index - 1]
                const next = rows[index + 1]
                const samePrev =
                  previous?.kind === 'item' && previous.item.section === row.item.section
                const sameNext = next?.kind === 'item' && next.item.section === row.item.section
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
            !unified || view.kind === 'terminal'
              ? 'terminal'
              : view.kind === 'browser'
                ? 'website'
                : 'thread'
          }
          onClose={() => setRowLayoutOpen(false)}
          profile={unified ? tabProfile : undefined}
        />
      )}
      {filtering && (
        <Sheet title={uiText('Workspace filters')} onClose={() => setFiltering(false)}>
          {unified && (
            <Choice
              label={uiText('Show')}
              value={view.kind}
              items={[
                { id: 'all', name: uiText('Everything') },
                { id: 'thread', name: uiText('Threads') },
                { id: 'bot', name: uiText('Bots') },
                { id: 'browser', name: uiText('Pages') },
                { id: 'terminal', name: uiText('Terminals') },
              ]}
              onChange={(kind) => {
                savedScroll.current = 0
                setView((current) => ({ ...current, kind }))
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
          <Action
            secondary
            label={uiText('Reset filters')}
            onPress={() => setView({ search: '', kind: 'all', computer: 'all' })}
          />
        </Sheet>
      )}
      {actions && <ResourceActions item={actions} onClose={() => setActions(null)} />}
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
