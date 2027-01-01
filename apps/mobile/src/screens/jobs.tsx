import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  randomUUID,
  responses,
  runtimeComputerName,
  runtimeReachability,
  runtimeResourceKey,
} from '@dovo/protocol'
import { nativeEffect } from '../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { useApplicationState } from '../runtime/state/application-state'
import { AutomationRow } from '../jobs/automation-row'
import { automationRowState } from '../jobs/automation-summary'
import {
  matchesMobileAutomationStatus,
  type MobileAutomationStatusFilter,
} from './mobile-refinements'
import { useRef, useState } from 'react'
import { Keyboard, Platform, View } from 'react-native'
import { AppFlatList as FlatList, AppScrollView as ScrollView } from '../ui/layout/scroll'
import { AdaptiveSplitView, useTabletSplit } from '../ui/layout/adaptive-split'
import { triggerSummary } from '../jobs/linear-flow'
import { Chip, chipRow } from '../ui/controls/chip'
import { router } from 'expo-router'
import { Text } from '../ui/content/text'
import { useRuntime } from '../runtime/connection/provider'
import { useSettingsTheme as useTheme, SettingsPage } from './settings-theme'
import { CreationTarget } from '../runtime/connection/creation-target'
import { SettingsSearchField as SearchField } from './settings-controls'
import { AutomationEditor } from '../jobs/automation-editor'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useChromeInsets, visibleFill } from '../ui/layout/chrome-insets'
import { Action } from '../ui/controls/action'
import { EmptyState } from '../ui/content/empty-state'
import { useListScroll } from '../ui/layout/use-list-scroll'
import { automationHref } from '../shell/source-route'
import { useNavigation } from '../shell/navigation'
export default function JobsScreen() {
  const uiText = useInterfaceText()

  const { styles } = useTheme()

  const { overviews, refreshAll, readRuntime } = useRuntime()
  const connected = overviews.some((entry) => entry.connected)
  const [refreshing, setRefreshing] = useApplicationState(false)
  const [refreshError, setRefreshError] = useApplicationState('')
  const [runningKey, setRunningKey] = useState<string | null>(null)
  const refresh = () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshError('')
    void runClientEffect(
      nativeEffect(() => refreshAll()).pipe(
        Effect.catch((cause) =>
          Effect.sync(() =>
            setRefreshError(cause instanceof Error ? cause.message : String(cause)),
          ),
        ),
        Effect.ensuring(Effect.sync(() => setRefreshing(false))),
      ),
    )
  }
  const incompleteSources = overviews.filter(
    (entry) => !entry.connected || entry.error || !entry.snapshot,
  )
  const loading = refreshing || overviews.some((entry) => !entry.snapshot && !entry.error)
  const available = overviews.some((entry) => entry.connected && !entry.error && entry.snapshot)
  const { focused } = useNavigation()
  const { isTabletSplit } = useTabletSplit()
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [creating, setCreating] = useApplicationState(false)
  const [query, setQuery] = useApplicationState('')
  const [statusFilter, setStatusFilter] = useApplicationState<MobileAutomationStatusFilter>('all')
  const [computerFilter, setComputerFilter] = useApplicationState<string>('all')
  const computerSources = overviews
    .filter((entry) => entry.snapshot)
    .map((entry) => ({
      id: entry.profile.id,
      name: runtimeComputerName(entry),
    }))
  const flows = overviews.flatMap((entry) =>
    entry.snapshot
      ? entry.snapshot.workspace.automations.map((flow) => {
          const trigger = (flow.nodes ?? []).find((node) => node.data.kind === 'trigger')
          return {
            flow,
            profile: entry.profile,
            snapshot: entry.snapshot!,
            state: automationRowState(flow.id, entry.snapshot!),
            isPaused: trigger?.data.trigger !== 'manual' && !flow.enabled,
            runtimeId: entry.profile.id,
            runtimeName: runtimeComputerName(entry),
            reachability: runtimeReachability(entry),
            key: runtimeResourceKey(entry.profile.id, flow.id),
          }
        })
      : [],
  )
  const visible = flows.filter(
    (item) =>
      (computerFilter === 'all' || item.runtimeId === computerFilter) &&
      matchesMobileAutomationStatus(statusFilter, {
        needsAttention: item.state.needsAttention,
        latestStatus: item.state.latest?.status,
        isPaused: item.isPaused,
      }) &&
      [item.flow.name, item.runtimeName].some((value) =>
        value.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  const unavailable = overviews.length > 0 && !available && !flows.length
  const filtering = !!query.trim() || statusFilter !== 'all' || computerFilter !== 'all'
  const quickRunAutomation = (item: (typeof flows)[number]) => {
    if (runningKey) return
    setRunningKey(item.key)
    setRefreshError('')
    void readRuntime(
      item.profile,
      '/api/jobs/run',
      { id: item.flow.id, requestId: randomUUID() },
      responses.job,
      'POST',
    )
      .catch((cause: unknown) => {
        setRefreshError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        setRunningKey((current) => (current === item.key ? null : current))
      })
  }
  const scrollOffset = useRef(0)
  const chrome = useChromeInsets()
  const { retainPosition, ...listScroll } = useListScroll<(typeof flows)[number]>(
    scrollOffset,
    focused,
  )
  const previewFlow = visible.find((item) => item.key === previewKey) ?? visible[0] ?? null
  return (
    <SettingsPage>
      <ScreenHeader
        title={uiText('Automations')}
        testID="Automations heading"
        scrollUnder={!isTabletSplit}
        buttons={[
          {
            label: uiText('New automation'),
            icon: 'add',
            disabled: !focused || !connected,
            onPress: () => setCreating(true),
          },
        ]}
      />
      <AdaptiveSplitView
        master={
          <FlatList
            {...listScroll}
            testID="Automation list"
            contentInsetAdjustmentBehavior="automatic"
            data={visible}
            keyExtractor={(item) => item.key}
            refreshing={refreshing}
            onRefresh={refresh}
            scrollEventThrottle={32}
            initialNumToRender={12}
            maxToRenderPerBatch={8}
            updateCellsBatchingPeriod={60}
            windowSize={5}
            removeClippedSubviews={Platform.OS === 'android'}
            contentContainerStyle={[
              styles.content,
              {
                paddingTop: 0,
                gap: 0,
                ...visibleFill(chrome),
              },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListHeaderComponent={
              <View
                style={{
                  gap: 8,
                  paddingBottom: 8,
                }}
              >
                {!!refreshError && (
                  <Text accessibilityRole="alert" style={styles.error}>
                    {refreshError}
                  </Text>
                )}
                {incompleteSources.map((entry) => {
                  const reachability = runtimeReachability(entry)
                  const status =
                    reachability === 'offline'
                      ? entry.snapshot
                        ? uiText('Offline · Showing saved automations')
                        : uiText('Offline')
                      : reachability === 'connecting' || (!entry.snapshot && !entry.error)
                        ? uiText('Connecting…')
                        : undefined
                  return (
                    <Text
                      key={entry.profile.id}
                      accessibilityRole={entry.error ? 'alert' : undefined}
                      style={entry.error ? styles.error : styles.muted}
                    >
                      {[runtimeComputerName(entry), status, entry.error]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  )
                })}
                {(refreshError || incompleteSources.some((entry) => entry.error)) && (
                  <Action
                    secondary
                    label={uiText('Retry loading automations')}
                    disabled={refreshing}
                    onPress={refresh}
                  />
                )}
                <SearchField
                  label={uiText('Search automations')}
                  placeholder={uiText('Search automations')}
                  value={query}
                  onChangeText={setQuery}
                />
                <ScrollView
                  horizontal
                  persistentScrollbar={false}
                  style={[chipRow, { flexGrow: 0 }]}
                  contentContainerStyle={{ gap: 6 }}
                >
                  {(
                    [
                      ['attention', uiText('Needs attention'), 'error'],
                      ['failed', uiText('Failed'), 'error'],
                      ['running', uiText('Running'), 'jobs'],
                      ['paused', uiText('Paused'), 'pause'],
                    ] as const
                  ).map(([filterId, label, icon]) => (
                    <Chip
                      key={filterId}
                      label={label}
                      icon={icon}
                      trailingIcon={statusFilter === filterId ? 'check' : undefined}
                      selected={statusFilter === filterId}
                      onPress={() =>
                        setStatusFilter((current) => (current === filterId ? 'all' : filterId))
                      }
                    />
                  ))}
                </ScrollView>
                {computerSources.length > 1 && (
                  <ScrollView
                    horizontal
                    persistentScrollbar={false}
                    style={[chipRow, { flexGrow: 0 }]}
                    contentContainerStyle={{ gap: 6 }}
                  >
                    <Chip
                      label={uiText('All computers')}
                      selected={computerFilter === 'all'}
                      onPress={() => setComputerFilter('all')}
                    />
                    {computerSources.map((source) => (
                      <Chip
                        key={source.id}
                        label={source.name}
                        selected={computerFilter === source.id}
                        onPress={() =>
                          setComputerFilter((current) =>
                            current === source.id ? 'all' : source.id,
                          )
                        }
                      />
                    ))}
                  </ScrollView>
                )}
              </View>
            }
            renderItem={({ item }) => (
              <AutomationRow
                flow={item.flow}
                snapshot={item.snapshot}
                runtimeName={item.runtimeName}
                reachability={item.reachability}
                state={item.state}
                disabled={!focused}
                runningQuickAction={runningKey === item.key}
                onQuickRun={() => quickRunAutomation(item)}
                onOpenRun={(runId) => {
                  if (!focused) return
                  retainPosition()
                  Keyboard.dismiss()
                  router.push(automationHref(item.runtimeId, item.flow.id, runId))
                }}
                onOpen={() => {
                  if (!focused) return
                  if (isTabletSplit) {
                    setPreviewKey(item.key)
                    return
                  }
                  retainPosition()
                  Keyboard.dismiss()
                  router.push(automationHref(item.runtimeId, item.flow.id))
                }}
              />
            )}
            ListEmptyComponent={
              loading ? (
                <Text accessibilityLiveRegion="polite" style={styles.muted}>
                  {uiText('Loading automations…')}
                </Text>
              ) : (
                <EmptyState
                  icon="jobs"
                  title={
                    !overviews.length
                      ? uiText('Connect a computer')
                      : unavailable
                        ? uiText('Automations unavailable')
                        : filtering
                          ? uiText('No matching automations.')
                          : incompleteSources.length
                            ? uiText('No automations on available computers')
                            : uiText('Create an automation')
                  }
                  description={
                    !overviews.length
                      ? uiText('Connect a computer to load its automations.')
                      : unavailable
                        ? uiText('Reconnect a computer to load its automations.')
                        : incompleteSources.length
                          ? uiText('Some computers could not be checked.')
                          : filtering
                            ? uiText('Search by automation or computer.')
                            : uiText(
                                'Run repeatable tasks manually or on a schedule, with review steps when you need them.',
                              )
                  }
                  action={
                    !overviews.length ? (
                      <Action
                        label={uiText('Connect a computer')}
                        disabled={!focused}
                        onPress={() =>
                          router.push({ pathname: '/settings/devices', params: { pair: '1' } })
                        }
                      />
                    ) : filtering && !unavailable ? (
                      <Action
                        secondary
                        label={uiText('Clear search')}
                        onPress={() => {
                          setQuery('')
                          setStatusFilter('all')
                          setComputerFilter('all')
                        }}
                      />
                    ) : !incompleteSources.length ? (
                      <Action
                        label={uiText('New automation')}
                        disabled={!focused || !connected}
                        onPress={() => setCreating(true)}
                      />
                    ) : undefined
                  }
                />
              )
            }
          />
        }
        detail={
          <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
            {previewFlow ? (
              <View style={[styles.card, { gap: 10 }]}>
                <Text style={[styles.text, { fontSize: 18, fontWeight: '700' }]}>
                  {previewFlow.flow.name}
                </Text>
                <Text style={styles.muted}>
                  {previewFlow.runtimeName}
                  {previewFlow.reachability === 'offline' ? ` · ${uiText('Offline')}` : ''}
                </Text>
                <Text style={styles.muted}>{triggerSummary(previewFlow.flow)}</Text>
                <Text style={styles.muted}>
                  {uiText(previewFlow.state.summary?.status ?? 'Not run yet')}
                </Text>
                <Action
                  label={uiText('Open')}
                  onPress={() => {
                    retainPosition()
                    Keyboard.dismiss()
                    router.push(automationHref(previewFlow.runtimeId, previewFlow.flow.id))
                  }}
                />
              </View>
            ) : (
              <EmptyState icon="jobs" title={uiText('Automations')} description="" />
            )}
          </ScrollView>
        }
      />
      {creating && (
        <CreationTarget title={uiText('New automation')} onClose={() => setCreating(false)}>
          {() => <AutomationEditor onClose={() => setCreating(false)} />}
        </CreationTarget>
      )}
    </SettingsPage>
  )
}
