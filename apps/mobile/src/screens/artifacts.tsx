import { designTokens } from '@dovo/design'
import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { contentColumn } from '../ui/layout/content-column'
import { ArtifactSharedBadge } from '../ui/content/artifact-shared-badge'
import {
  artifactLabel,
  artifactFormatLabels,
  runtimeComputerName,
  runtimeReachability,
} from '@dovo/protocol'
import { backToCollection } from '../shell/source-route'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useEffectEvent, useMemo, useState, useRef } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import { AppScrollView as ScrollView, AppFlatList as FlatList } from '../ui/layout/scroll'
import {
  MOBILE_ARTIFACTS_PREFS_KEY,
  parseMobileArtifactsPrefs,
  serializeMobileArtifactsPrefs,
  type MobileArtifactSort,
  type MobileArtifactStateFilter,
} from './mobile-refinements'
import {
  artifactLibrarySchema,
  artifactOwnerKey,
  artifactLibraryMemory,
  createRequestGuard,
  loadArtifactSource,
  saveArtifacts,
  type ArtifactSourceState,
  type ArtifactLibraryEntry,
  type RuntimeProfile,
} from '@dovo/protocol'
import { RuntimeScope, useRuntime } from '../runtime/connection/provider'
import { useNavigation } from '../shell/navigation'
import { ArtifactBrowser } from '../ui/content/artifacts'
import { ArtifactSnapshot } from '../ui/content/artifact-snapshot'
import { ArtifactLibraryActions } from '../ui/content/artifact-library-actions'
import { ArtifactFormatIcon } from '../ui/content/artifact-presentation'
import { sentenceCase } from '../ui/content/sentence-case'
import { Text } from '../ui/content/text'
import { SearchField } from '../ui/controls/field'
import { EmptyState } from '../ui/content/empty-state'
import { Choice } from '../ui/controls/choice'
import { Action } from '../ui/controls/action'
import { Chip, chipRow } from '../ui/controls/chip'
import { ScreenHeader } from '../ui/layout/screen-header'
import { AdaptiveSplitView, useTabletSplit } from '../ui/layout/adaptive-split'
import { useTheme } from '../ui/theme'

type Source = {
  profile: RuntimeProfile
  owner: string
  computerName: string
  connected: boolean
  connecting: boolean
  mdxSupported: boolean
}
type Entry = Source & { artifact: ArtifactLibraryEntry }
export default function ArtifactsScreen() {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()

  const { overviews, readRuntime, cacheForRuntime } = useRuntime()
  const { focused, navigate } = useNavigation()
  const [query, setQuery] = useState('')
  const [format, setFormat] = useState<ArtifactLibraryEntry['format'] | 'all'>('all')
  const [state, setState] = useState<MobileArtifactStateFilter>('all')
  const [sort, setSort] = useState<MobileArtifactSort>('updated')
  const [computerFilter, setComputerFilter] = useState<string>('all')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [layout, setLayout] = useState<'preview' | 'list'>('preview')
  const prefsHydratedRef = useRef(false)
  useEffect(() => {
    let active = true
    void AsyncStorage.getItem(MOBILE_ARTIFACTS_PREFS_KEY)
      .then((raw) => {
        if (!active) return
        const prefs = parseMobileArtifactsPrefs(raw)
        setFormat(prefs.format)
        setState(prefs.state)
        setSort(prefs.sort)
        setLayout(prefs.layout)
        prefsHydratedRef.current = true
      })
      .catch(() => {
        if (active) prefsHydratedRef.current = true
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (!prefsHydratedRef.current) return
    void AsyncStorage.setItem(
      MOBILE_ARTIFACTS_PREFS_KEY,
      serializeMobileArtifactsPrefs({ format, state, sort, layout }),
    ).catch(() => {})
  }, [format, state, sort, layout])
  const [reload, setReload] = useState(0)
  const [states, setStates] = useState<ReadonlyMap<string, ArtifactSourceState>>(() => new Map())
  const statesRef = useRef(states)
  statesRef.current = states
  const [selected, setSelected] = useState<Entry>()
  const { isTabletSplit } = useTabletSplit()
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const sources: Source[] = useMemo(
    () =>
      overviews
        .filter((entry) => entry.snapshot?.artifactsEnabled)
        .map((entry) => ({
          profile: entry.profile,
          owner: artifactOwnerKey(entry.profile),
          computerName: runtimeComputerName(entry),
          connected: entry.connected,
          connecting: runtimeReachability(entry) === 'connecting',
          mdxSupported: entry.snapshot?.mdxArtifactsSupported === true,
        })),
    [overviews],
  )
  const [guard] = useState(createRequestGuard)
  const started = useRef(new Map<string, string>())
  const identity = JSON.stringify(
    sources.map((entry) => [entry.owner, entry.connected, entry.connecting]),
  )
  const load = useEffectEvent(() => {
    const owners = new Set(overviews.map((entry) => artifactOwnerKey(entry.profile)))
    artifactLibraryMemory.retain(owners)
    guard.retain(owners)
    setStates((previous) =>
      previous.size === [...previous.keys()].filter((owner) => owners.has(owner)).length
        ? previous
        : new Map([...previous].filter(([owner]) => owners.has(owner))),
    )
    for (const owner of started.current.keys())
      if (!owners.has(owner)) started.current.delete(owner)
    if (!focused) return
    for (const source of sources) {
      const signature = `${source.connected}:${source.connecting}:${reload}`
      if (started.current.get(source.owner) === signature) continue
      started.current.set(source.owner, signature)
      const current = guard.begin(source.owner)
      setStates((previous) =>
        new Map(previous).set(source.owner, {
          status: source.connected || source.connecting ? 'loading' : 'offline',
          saved:
            previous.get(source.owner)?.saved ?? artifactLibraryMemory.recall(source.owner) ?? null,
        }),
      )
      void loadArtifactSource({
        owner: source.owner,
        connected: source.connected,
        read: () =>
          readRuntime(source.profile, '/api/artifacts/library', {}, artifactLibrarySchema),
        cache: () => cacheForRuntime(source.profile),
        current,
      }).then((next) => {
        if (current())
          setStates((previous) =>
            new Map(previous).set(
              source.owner,
              source.connecting ? { status: 'loading', saved: next.saved } : next,
            ),
          )
      })
    }
  })
  useEffect(() => {
    load()
  }, [identity, reload, focused])
  useEffect(
    () => () => {
      guard.cancel()
      started.current.clear()
    },
    [guard],
  )
  const loadingSources = sources.filter(
    (source) => (states.get(source.owner)?.status ?? 'loading') === 'loading',
  )
  const loading = loadingSources.length > 0
  const entries: Entry[] = sources.flatMap((source) =>
    (states.get(source.owner)?.saved?.artifacts ?? []).map((artifact) => ({ ...source, artifact })),
  )
  const errors = sources.flatMap((source) => {
    const state = states.get(source.owner)
    return state?.status === 'failed' ? [{ source, error: state.error, saved: !!state.saved }] : []
  })
  const currentSelection =
    selected &&
    entries.find(
      (entry) =>
        entry.owner === selected.owner &&
        entry.artifact.id === selected.artifact.id &&
        entry.artifact.taskId === selected.artifact.taskId,
    )
  const search = query.trim().toLowerCase()
  const matching = entries.filter(
    ({ artifact, computerName, profile }) =>
      (computerFilter === 'all' || profile.id === computerFilter) &&
      (state === 'all' || artifact.threadState === state) &&
      `${artifact.title} ${artifact.threadTitle} ${artifact.format} ${artifactLabel(artifact)} ${artifact.language ?? ''} ${computerName}`
        .toLowerCase()
        .includes(search),
  )
  const visible = matching
    .filter(({ artifact }) => format === 'all' || artifact.format === format)
    .sort((a, b) =>
      sort === 'title'
        ? a.artifact.title.localeCompare(b.artifact.title, undefined, { numeric: true })
        : (Date.parse(b.artifact.updatedAt) - Date.parse(a.artifact.updatedAt)) *
          (sort === 'oldest' ? -1 : 1),
    )
  const filtered = !!search || format !== 'all' || state !== 'all' || computerFilter !== 'all'
  const offline = sources.some((source) => !source.connected && !source.connecting)
  const incomplete = errors.length > 0 || offline
  const unavailable = !entries.length && incomplete
  const openSourceThread = (item: Entry) => {
    setSelected(undefined)
    navigate('tasks', item.artifact.taskId, item.profile.id)
  }
  const entryKey = (item: Entry) =>
    JSON.stringify([artifactOwnerKey(item.profile), item.artifact.taskId, item.artifact.id])
  const previewEntry =
    visible.find((item) => entryKey(item) === previewKey) ?? visible[0] ?? undefined
  const clearFilters = () => {
    setQuery('')
    setFormat('all')
    setState('all')
    setComputerFilter('all')
  }
  const listView = (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          <SearchField
            label={uiText('Search artifacts')}
            placeholder={uiText('Search artifacts, threads or computers')}
            value={query}
            onChangeText={setQuery}
          />
          {sources.length > 1 && (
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
              {sources.map((source) => (
                <Chip
                  key={source.owner}
                  label={source.computerName}
                  selected={computerFilter === source.profile.id}
                  onPress={() =>
                    setComputerFilter((current) =>
                      current === source.profile.id ? 'all' : source.profile.id,
                    )
                  }
                />
              ))}
            </ScrollView>
          )}
          {filtersOpen && (
            <>
              <ScrollView
                horizontal
                persistentScrollbar={false}
                style={[chipRow, { flexGrow: 0 }]}
                contentContainerStyle={{ gap: 6 }}
              >
                {(sources.some((entry) => entry.mdxSupported) ||
                entries.some(({ artifact }) => artifact.format === 'mdx')
                  ? (['all', 'markdown', 'mdx', 'html', 'svg', 'code'] as const)
                  : (['all', 'markdown', 'html', 'svg', 'code'] as const)
                ).map((value) => (
                  <Chip
                    key={value}
                    label={value === 'all' ? uiText('All') : artifactFormatLabels[value]}
                    accessibilityLabel={
                      value === 'all' ? uiText('All formats') : artifactFormatLabels[value]
                    }
                    selected={value === format}
                    count={
                      matching.filter(
                        ({ artifact }) => value === 'all' || artifact.format === value,
                      ).length
                    }
                    onPress={() => setFormat(value)}
                  />
                ))}
              </ScrollView>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <Choice
                  label={uiText('Artifact thread state')}
                  value={state}
                  items={[
                    { id: 'all', name: uiText('All threads') },
                    { id: 'active', name: uiText('Active') },
                    { id: 'settled', name: uiText('Settled') },
                    { id: 'archived', name: uiText('Archived') },
                  ]}
                  onChange={(value) => setState(value as MobileArtifactStateFilter)}
                  hideLabel
                  compact
                />
                <Choice
                  label={uiText('Sort artifacts')}
                  value={sort}
                  items={[
                    { id: 'updated', name: uiText('Recently updated') },
                    { id: 'oldest', name: uiText('Oldest updated') },
                    { id: 'title', name: uiText('Title A–Z') },
                  ]}
                  onChange={(value) => setSort(value as MobileArtifactSort)}
                  hideLabel
                  compact
                />
              </View>
            </>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
            <Text accessibilityLiveRegion="polite" style={[styles.muted, { flex: 1 }]}>
              {visible.length} {visible.length === 1 ? uiText('artifact') : uiText('artifacts')}
              {filtered && uiText(' of {value0}', { value0: entries.length })}
              {format !== 'all' && ` · ${artifactFormatLabels[format]}`}
              {state !== 'all' && ` · ${state}`}
            </Text>
            {filtered && visible.length > 0 && (
              <Action secondary label={uiText('Clear filters')} onPress={clearFilters} />
            )}
          </View>
          {sources
            .filter((source) => !source.connected && !source.connecting)
            .map((source) => (
              <Text key={source.owner} accessibilityRole="text" style={styles.muted}>
                <InterfaceText
                  values={{
                    value0: source.computerName,
                    value1: states.get(source.owner)?.saved
                      ? uiText('Showing saved artifacts.')
                      : uiText('Connect to load its artifacts.'),
                  }}
                >
                  {'{value0} is offline. {value1}'}
                </InterfaceText>
              </Text>
            ))}
          {loading && visible.length > 0 && (
            <Text accessibilityRole="status" style={styles.muted}>
              {uiText('Loading artifacts from {value0}…', {
                value0: loadingSources.map((source) => source.computerName).join(', '),
              })}
            </Text>
          )}
          {errors.map(({ source, error, saved }) => (
            <Text key={source.owner} accessibilityRole="alert" style={styles.error}>
              {source.computerName}: {error}
              {saved && ` ${uiText('Showing saved artifacts.')}`}
            </Text>
          ))}
        </View>
      }
      data={visible}
      initialNumToRender={6}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      maxToRenderPerBatch={4}
      windowSize={5}
      keyExtractor={({ profile, artifact }) =>
        JSON.stringify([artifactOwnerKey(profile), artifact.taskId, artifact.id])
      }
      refreshing={loading}
      onRefresh={() => setReload((value) => value + 1)}
      contentContainerStyle={[contentColumn.collection, { padding: 16, paddingTop: 12, gap: 12 }]}
      ListEmptyComponent={
        loading ? (
          <ActivityIndicator
            color={colors.accent}
            accessibilityLabel={uiText('Loading artifacts')}
          />
        ) : (
          <EmptyState
            icon="artifactList"
            title={
              unavailable
                ? errors.length
                  ? uiText('Couldn’t load artifacts')
                  : uiText('Connect a computer')
                : filtered
                  ? uiText('No matching artifacts')
                  : uiText('Your next idea belongs here')
            }
            description={
              unavailable
                ? errors.length
                  ? uiText('Retry loading artifacts, or reconnect their computers.')
                  : uiText(
                      'Reconnect a computer to load its artifacts. Saved artifacts appear here when available.',
                    )
                : filtered && incomplete
                  ? uiText(
                      'No matches in available artifacts. Some computers could not be checked.',
                    )
                  : sources.length
                    ? filtered
                      ? uiText('Try another search or clear your filters.')
                      : uiText(
                          'Ask an agent to create a document, a graphic or an interactive tool. You’ll find it here, across all your threads.',
                        )
                    : uiText(
                        'Enable Dovo Artifacts in a computer’s settings to start your collection.',
                      )
            }
            action={
              (errors.length > 0 || filtered) && (
                <>
                  {errors.length > 0 && (
                    <Action
                      secondary
                      label={uiText('Retry loading artifacts')}
                      disabled={loading}
                      onPress={() => setReload((value) => value + 1)}
                    />
                  )}
                  {filtered && (
                    <Action secondary label={uiText('Clear filters')} onPress={clearFilters} />
                  )}
                </>
              )
            }
          />
        )
      }
      renderItem={({ item }) => (
        <View
          style={{
            borderRadius: designTokens.radius.card,
            borderWidth: highContrast ? 1 : 0,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            overflow: 'hidden',
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Open artifact {value0}', { value0: item.artifact.title })}
            onPress={() => {
              if (isTabletSplit) setPreviewKey(entryKey(item))
              else setSelected(item)
            }}
            style={({ pressed }) => ({
              flexDirection: 'column',
              gap: 10,
              backgroundColor:
                pressed ||
                (isTabletSplit && previewEntry && entryKey(previewEntry) === entryKey(item))
                  ? colors.selection
                  : 'transparent',
            })}
          >
            {layout !== 'list' && (
              <ArtifactSnapshot
                decorative
                profile={item.profile}
                artifact={item.artifact}
                connected={item.connected}
                connecting={item.connecting}
                refreshKey={reload}
              />
            )}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 12,
                paddingHorizontal: 14,
                paddingTop: layout === 'list' ? 12 : 2,
                paddingBottom: 10,
              }}
            >
              {layout === 'list' && <ArtifactFormatIcon format={item.artifact.format} />}
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text
                  numberOfLines={2}
                  style={[styles.text, { fontSize: 15, lineHeight: 20, fontWeight: '600' }]}
                >
                  {item.artifact.title}
                </Text>
                <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                  {item.artifact.threadTitle} · {item.computerName}
                  {!item.connected &&
                    (item.connecting ? ` · ${uiText('Connecting…')}` : uiText(', Offline'))}
                </Text>
                <View
                  style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}
                >
                  <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                    {artifactLabel(item.artifact)} · v{item.artifact.revision}
                  </Text>
                  <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                    ·{' '}
                    {new Date(item.artifact.updatedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </Text>
                  <Text style={[styles.muted, { fontSize: 12, lineHeight: 16 }]}>
                    · {sentenceCase(item.artifact.threadState)}
                  </Text>
                  <ArtifactSharedBadge artifact={item.artifact} />
                </View>
                {item.artifact.deleteAt && (
                  <Text style={[styles.error, { fontSize: 12 }]}>
                    <InterfaceText
                      values={{ value0: new Date(item.artifact.deleteAt).toLocaleDateString() }}
                    >
                      {'Scheduled deletion: {value0}'}
                    </InterfaceText>
                  </Text>
                )}
              </View>
            </View>
          </Pressable>
          <View style={{ borderTopWidth: 0.5, borderColor: colors.border }}>
            <ArtifactLibraryActions
              profile={item.profile}
              artifact={item.artifact}
              computerName={item.computerName}
              onOpenSource={() => openSourceThread(item)}
              onDeleted={() => {
                // A library read started before deletion must not restore the deleted card.
                guard.begin(item.owner)
                const saved = statesRef.current.get(item.owner)?.saved
                if (saved) {
                  const artifacts = saved.artifacts.filter(
                    (entry) =>
                      entry.id !== item.artifact.id || entry.taskId !== item.artifact.taskId,
                  )
                  artifactLibraryMemory.remember(item.owner, { ...saved, artifacts })
                  void saveArtifacts(() => cacheForRuntime(item.profile), artifacts)
                  setStates((previous) => {
                    const current = previous.get(item.owner)
                    return current?.saved
                      ? new Map(previous).set(item.owner, {
                          status: item.connected ? 'ready' : 'offline',
                          saved: { ...current.saved, artifacts },
                        })
                      : previous
                  })
                }
                if (
                  selected?.profile.id === item.profile.id &&
                  selected.artifact.id === item.artifact.id
                )
                  setSelected(undefined)
              }}
            />
          </View>
        </View>
      )}
    />
  )
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Artifacts')}
        scrollUnder={!isTabletSplit}
        onBack={() => backToCollection('/')}
        buttons={[
          {
            label: uiText('Artifact filters'),
            icon: 'filters',
            selected: filtersOpen || filtered || sort !== 'updated',
            onPress: () => setFiltersOpen((value) => !value),
          },
          {
            label: layout === 'preview' ? uiText('List view') : uiText('Preview view'),
            icon: layout === 'preview' ? 'artifactList' : 'preview',
            onPress: () => setLayout((value) => (value === 'preview' ? 'list' : 'preview')),
          },
          {
            label: uiText('Refresh artifacts'),
            icon: 'refresh',
            disabled: loading,
            onPress: () => setReload((value) => value + 1),
          },
        ]}
      />
      <AdaptiveSplitView
        master={listView}
        detail={
          <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
            {previewEntry ? (
              <View
                style={{
                  borderRadius: designTokens.radius.card,
                  borderWidth: highContrast ? 1 : 0.5,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  overflow: 'hidden',
                }}
              >
                <ArtifactSnapshot
                  profile={previewEntry.profile}
                  artifact={previewEntry.artifact}
                  connected={previewEntry.connected}
                  connecting={previewEntry.connecting}
                  refreshKey={reload}
                />
                <View style={{ padding: 16, gap: 10 }}>
                  <Text style={[styles.text, { fontSize: 18, fontWeight: '700' }]}>
                    {previewEntry.artifact.title}
                  </Text>
                  <Text style={styles.muted}>
                    {previewEntry.artifact.threadTitle} · {previewEntry.computerName}
                  </Text>
                  <Text style={styles.muted}>
                    {artifactLabel(previewEntry.artifact)} · v{previewEntry.artifact.revision} ·{' '}
                    {sentenceCase(previewEntry.artifact.threadState)}
                  </Text>
                  <View style={[styles.row, { gap: 10, paddingTop: 4 }]}>
                    <Action label={uiText('Open')} onPress={() => setSelected(previewEntry)} />
                    <Action
                      secondary
                      label={uiText('Preview')}
                      onPress={() => openSourceThread(previewEntry)}
                    />
                  </View>
                </View>
              </View>
            ) : (
              <EmptyState icon="artifactList" title={uiText('Artifacts')} description="" />
            )}
          </ScrollView>
        }
      />
      {currentSelection && (
        <RuntimeScope runtimeId={currentSelection.profile.id}>
          <ArtifactBrowser
            key={JSON.stringify([
              currentSelection.owner,
              currentSelection.artifact.taskId,
              currentSelection.artifact.id,
            ])}
            taskId={currentSelection.artifact.taskId}
            initialId={currentSelection.artifact.id}
            initialArtifact={currentSelection.artifact}
            sourceThread={{
              title: currentSelection.artifact.threadTitle,
              computerName: currentSelection.computerName,
              open: () => openSourceThread(currentSelection),
            }}
            onClose={() => setSelected(undefined)}
          />
        </RuntimeScope>
      )}
    </View>
  )
}
