import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { compareBotActivity, taskThreadInputSummary } from '@dovo/protocol'
import { Platform, View } from 'react-native'
import { AppFlatList as FlatList } from '../ui/layout/scroll'
import { RuntimeScope, sameRuntimeFields, useRuntimeSelector } from '../runtime/connection/provider'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { useForegroundInterval } from '../runtime/state/app-active'
import { useNavigation } from '../shell/navigation'
import { useMoreActions } from '../shell/more-actions'
import { taskListProjection, type TaskListRowData } from '../tasks/list/task-list-projection'
import { TaskListRow, type TaskListRowActions } from '../tasks/list/task-list-row'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { contentColumn } from '../ui/layout/content-column'
import { Action } from '../ui/controls/action'
import { SearchField } from '../ui/controls/field'
import { EmptyState } from '../ui/content/empty-state'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { CreateBot } from './bot-create'
import { BotSettings } from './bot-settings'
import { MobileActivityInboxSheet } from '../workspace/activity-inbox-sheet'
import { useAction } from '../ui/controls/use-action'

export default function BotsScreen() {
  const uiText = useInterfaceText()

  const { overviews, refreshAll } = useRuntimeSelector(
    (runtime) => ({ overviews: runtime.overviews, refreshAll: runtime.refreshAll }),
    sameRuntimeFields,
  )
  const preferences = useMobilePreferences()
  const { navigate } = useNavigation()
  const more = useMoreActions(navigate)
  const { styles } = useTheme()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [inboxOpen, setInboxOpen] = useState(false)
  const [settings, setSettings] = useState<{ runtimeId: string; taskId: string }>()
  const { act, busy, error } = useAction()
  const [now, setNow] = useState(() => Date.now())
  useForegroundInterval(() => setNow(Date.now()), 60_000)
  const previousRows = useRef<ReadonlyMap<string, TaskListRowData>>(new Map())
  const projection = useMemo(
    () => taskListProjection(overviews, now, previousRows.current),
    [overviews, now],
  )
  useLayoutEffect(() => {
    previousRows.current = projection
  }, [projection])
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return [...projection.values()]
      .filter(
        ({ row }) =>
          row.task.bot &&
          !row.task.archivedAt &&
          !row.task.delegation &&
          !row.task.replica &&
          `${row.task.title} ${row.task.bot.role} ${row.runtimeName}`
            .toLowerCase()
            .includes(needle),
      )
      .sort(
        (a, b) => compareBotActivity(a.row.task, b.row.task) || a.row.key.localeCompare(b.row.key),
      )
  }, [projection, query])
  const openBot = (key: string) => {
    const row = projection.get(key)?.row
    if (row) navigate('tasks', row.task.id, row.runtimeId)
  }
  const openBotSettings = (key: string) => {
    const row = projection.get(key)?.row
    if (row) setSettings({ runtimeId: row.runtimeId, taskId: row.task.id })
  }
  const commands = { open: openBot, details: openBotSettings, select: openBotSettings }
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
  const task = settings
    ? overviews
        .find((owner) => owner.profile.id === settings.runtimeId)
        ?.snapshot?.workspace.tasks.find((task) => task.id === settings.taskId)
    : undefined
  const supported = overviews.some((owner) => owner.snapshot?.botsSupported)
  const canCreate = overviews.some((owner) => owner.connected && owner.snapshot?.botsSupported)
  const chrome = useChromeInsets()
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Bots')}
        scrollUnder
        buttons={[
          {
            label: uiText('Activity Inbox'),
            icon: 'checkCircle',
            onPress: () => setInboxOpen(true),
          },
          {
            label: uiText('New Bot'),
            icon: 'add',
            disabled: !canCreate,
            onPress: () => setCreating(true),
          },
          ...more,
        ]}
      />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        data={rows}
        keyExtractor={(item) => item.row.key}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={60}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        contentContainerStyle={{
          ...contentColumn.collection,
          paddingHorizontal: 16,
          paddingBottom: 16,
          ...visibleFill(chrome),
        }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ gap: 8, paddingBottom: 8 }}>
            <SearchField label={uiText('Search Bots')} value={query} onChangeText={setQuery} />
            {!supported && !!rows.length && (
              <Text style={styles.muted}>
                <InterfaceText>
                  {
                    'Connect a computer with a runtime that supports Bots. Update older runtimes to create lasting assistants.'
                  }
                </InterfaceText>
              </Text>
            )}
            {!!error && (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            )}
          </View>
        }
        refreshing={busy}
        onRefresh={() => act(() => refreshAll())}
        ListEmptyComponent={
          query.trim() ? (
            <EmptyState
              icon="search"
              title={uiText('No matching Bots.')}
              description={uiText('Try a different search.')}
              action={
                <Action secondary label={uiText('Clear search')} onPress={() => setQuery('')} />
              }
            />
          ) : (
            <EmptyState
              icon="agents"
              title={uiText('No Bots yet')}
              description={
                supported
                  ? uiText('Create an assistant with a lasting role and responsibilities.')
                  : uiText(
                      'Connect a computer with a runtime that supports Bots. Update older runtimes to create lasting assistants.',
                    )
              }
              action={
                canCreate && <Action label={uiText('New Bot')} onPress={() => setCreating(true)} />
              }
            />
          )
        }
        renderItem={({ item, index }) => (
          <TaskListRow
            row={item.row}
            owner={item.owner}
            inputText={
              taskThreadInputSummary(
                overviews.find((entry) => entry.profile.id === item.row.runtimeId)?.snapshot ??
                  null,
                item.row.task.id,
              )?.inputText
            }
            now={now}
            density={preferences.threadDensity}
            cardPosition={
              rows.length === 1
                ? 'single'
                : index === 0
                  ? 'first'
                  : index === rows.length - 1
                    ? 'last'
                    : 'middle'
            }
            borderless
            testID={`Bot thread ${item.row.task.title}`}
            disabled={false}
            showTypeIndicator
            commands={rowCommands}
          />
        )}
      />
      {inboxOpen && <MobileActivityInboxSheet onClose={() => setInboxOpen(false)} />}
      {creating && (
        <CreateBot
          onClose={() => setCreating(false)}
          onCreated={(id, runtimeId) => {
            setCreating(false)
            navigate('tasks', id, runtimeId)
          }}
        />
      )}
      {settings && task && (
        <RuntimeScope runtimeId={settings.runtimeId}>
          <BotSettings task={task} onClose={() => setSettings(undefined)} />
        </RuntimeScope>
      )}
    </View>
  )
}
