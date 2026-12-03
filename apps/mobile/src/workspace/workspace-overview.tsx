import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotStrip } from '../bots/bot-strip'
import { CreateBot } from '../bots/bot-create'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FlatList, Pressable, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import {
  orderThreadSections,
  runtimeResourceKey,
  runtimeComputerName,
  threadDescendants,
} from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { useForegroundInterval } from '../runtime/state/app-active'
import {
  useMobilePreferences,
  setMobileThreadSectionCollapsed,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { useNavigation } from '../shell/navigation'
import { useMoreActions } from '../shell/more-actions'
import { useBrowserWorkspace } from '../browser/browser-workspace'
import { useBrowserTabProfiles } from '../browser/use-browser-tab-profiles'
import { visitTab } from '../browser/browser-state'
import { ScreenHeader } from '../ui/layout/screen-header'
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
export function WorkspaceOverview({ unified = false }: { unified?: boolean }) {
  const uiText = useInterfaceText()

  const runtime = useRuntime()
  const browser = useBrowserWorkspace()
  const preferences = useMobilePreferences()
  const { navigate, focused } = useNavigation()
  const more = useMoreActions(navigate)
  const { styles, colors } = useTheme()
  const { view, setView, scroll: savedScroll } = useWorkspaceView(unified)
  const query = useDeferredValue(view.search.trim().toLowerCase())
  const [rowLayoutOpen, setRowLayoutOpen] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [sectionFilter, setSectionFilter] = useState<'all' | WorkspaceSection>('all')
  const listScroll = useListScroll<Row>(savedScroll, focused)
  const previousThreads = useRef<ReturnType<typeof taskListProjection>>(new Map())
  const [now, setNow] = useState(Date.now())
  const [actions, setActions] = useState<WorkspaceItem | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [starterActive, setStarterActive] = useState(false)
  const [creatingBot, setCreatingBot] = useState(false)
  const tabProfile = useBrowserTabProfiles(
    browser.state.tabs,
    focused && unified && (!!preferences.workspaceRowLayouts?.website || rowLayoutOpen),
  )
  const previousTree = useRef<ReturnType<typeof mobileThreadTree>['nodes']>(new Map())
  useForegroundInterval(() => setNow(Date.now()), focused ? 15000 : null)
  const waitingForThreads = runtime.overviews.some(
    (entry) => !entry.snapshot && !entry.error && !entry.unauthorized,
  )
  const threadRows = useMemo(
    () => taskListProjection(runtime.overviews, now, previousThreads.current),
    [runtime.overviews, now],
  )
  const tree = useMemo(
    () =>
      mobileThreadTree(
        threadRows,
        runtime.overviews,
        previousTree.current,
        (row) =>
          !row.task.archivedAt && (view.computer === 'all' || row.runtimeId === view.computer),
        (child) => view.computer === 'all' || child.runtimeId === view.computer,
      ),
    [threadRows, runtime.overviews, view.computer],
  )
  useLayoutEffect(() => {
    previousThreads.current = threadRows
    previousTree.current = tree.nodes
  }, [threadRows, tree])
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
  const filterPills = orderedSections.filter(
    (section) =>
      section.id === 'active' ||
      section.id === 'working' ||
      section.id === 'waiting' ||
      section.id === 'snoozed' ||
      section.id === 'settled',
  )
  const displayedSections =
    query.trim() || sectionFilter === 'all'
      ? orderedSections
      : orderedSections.filter((section) => section.id === sectionFilter)
  const sectionsToRender = displayedSections.length ? displayedSections : orderedSections
  const rows: Row[] = []
  for (const section of sectionsToRender) {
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
    if (item.kind !== 'thread')
      return (
        <StandaloneRow
          item={item}
          cardPosition={cardPosition}
          profile={item.kind === 'browser' ? tabProfile(item.tab) : undefined}
          workspaceType={unified}
          onOpen={() => open(item)}
          onActions={() => setActions(item)}
        />
      )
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
        showDevice={runtime.profiles.length > 1}
        showTypeIndicator={unified}
      />
    ) : null
  }
  const filtered = !!(query || view.kind !== 'all' || view.computer !== 'all')
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={unified ? uiText('Workspace') : uiText('Terminals')}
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
      <View style={{ ...contentColumn.collection, paddingHorizontal: 16, paddingBottom: 8 }}>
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
      {!!(error || (unified && browser.storageError)) && (
        <Text accessibilityRole="alert" style={[styles.error, { paddingHorizontal: 16 }]}>
          {error || browser.storageError}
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
            paddingHorizontal: 16,
            paddingBottom: 24,
            flexGrow: 1,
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
              {!query.trim() && filterPills.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingBottom: 8, paddingHorizontal: 2 }}
                >
                  {(
                    [
                      { id: 'all' as const, label: uiText('All'), count: items.length },
                      ...filterPills.map((section) => ({
                        id: section.id,
                        label: section.title,
                        count: section.members.length,
                      })),
                    ] satisfies { id: 'all' | WorkspaceSection; label: string; count: number }[]
                  ).map((pill) => {
                    const active = sectionFilter === pill.id
                    return (
                      <Pressable
                        key={pill.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          const next =
                            sectionFilter === pill.id && pill.id !== 'all' ? 'all' : pill.id
                          setSectionFilter(next)
                          if (next !== 'all' && preferences.collapsedThreadSections.includes(next))
                            setMobileThreadSectionCollapsed(next, false)
                        }}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          height: 30,
                          paddingHorizontal: 11,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? colors.border : 'transparent',
                          backgroundColor: active ? colors.selection : colors.surface,
                          opacity: pressed ? 0.75 : 1,
                        })}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: active ? '600' : '500',
                            color: active ? colors.text : colors.muted,
                          }}
                        >
                          {pill.label}
                        </Text>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '600',
                            fontVariant: ['tabular-nums'],
                            color: active ? colors.text : colors.muted,
                            opacity: active ? 0.75 : 0.65,
                          }}
                        >
                          {pill.count}
                        </Text>
                      </Pressable>
                    )
                  })}
                </ScrollView>
              )}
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
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('{value0}, {value1} items', {
                  value0: row.title,
                  value1: row.count,
                })}
                accessibilityState={{
                  expanded: !!query || !preferences.collapsedThreadSections.includes(row.id),
                }}
                onPress={() =>
                  setMobileThreadSectionCollapsed(
                    row.id,
                    !preferences.collapsedThreadSections.includes(row.id),
                  )
                }
                style={{
                  minHeight: 40,
                  flexDirection: 'row',
                  gap: 7,
                  alignItems: 'center',
                  paddingTop: 10,
                  paddingBottom: 6,
                  paddingHorizontal: 6,
                }}
              >
                <Icon
                  name={preferences.collapsedThreadSections.includes(row.id) ? 'next' : 'down'}
                  size={11}
                  color={colors.muted}
                />
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor:
                      row.id === 'needs-input' || row.id === 'waiting'
                        ? colors.warning
                        : row.id === 'working' || row.id === 'pinned'
                          ? colors.accent
                          : row.id === 'settled'
                            ? colors.success
                            : colors.muted,
                  }}
                />
                <Text
                  style={{
                    flex: 1,
                    fontWeight: '600',
                    color:
                      row.id === 'needs-input'
                        ? colors.warning
                        : row.id === 'working'
                          ? colors.accent
                          : colors.muted,
                    fontSize: 11.5,
                    letterSpacing: 0.4,
                    textTransform: 'uppercase',
                  }}
                >
                  {row.title}
                </Text>
                <Text
                  style={[
                    styles.muted,
                    { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {row.count}
                </Text>
              </Pressable>
            ) : row.kind === 'pages' ? (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: 8,
                  marginBottom: 8,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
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
