import { InterfaceText } from '@dovo/studio-core/interface-language'
import { savedFilterScope } from '@dovo/protocol'
import { SavedFilterViews } from '../scm/saved-filter-views'
import { projectContentIdentity } from '../runtime/state/collection-sources'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { EmptyState } from '../ui/content/empty-state'
import { contentColumn } from '../ui/layout/content-column'
import { PullRequestIcon } from '../ui/content/pull-request-icon'
import { AuthorAvatar } from '../scm/pulls/author-avatar'
import {
  useMobilePreferences,
  updateMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { uniquePulls, pullRepositoryKey } from '@dovo/protocol'
import { AddPullsToThread } from '../scm/pulls/list/add-to-thread'
import type { PullSignal, PullSummary } from '@dovo/protocol'
import { pullStackLabel } from '@dovo/protocol'
import { formatPullBranches } from '../scm/pulls/list/format-branches'
import { openAppLink } from '../ui/content/open-link'
import { nativeEffect } from '../runtime/state/native-effect'
import { runClientEffect } from '@dovo/client-runtime'
import { Effect } from 'effect'
import { createDetailDrafts, detailDraftKey, useDetailDraft } from '../runtime/state/detail-drafts'
import { useApplicationState } from '../runtime/state/application-state'
import {
  comparePulls,
  pullNextStep,
  matchesPull,
  pullNeedsAttention,
  pullLabelChoices,
  matchesPullLabels,
  removePullLabel,
  savedPullLabels,
  pullState,
  pullChecks,
  pullReview,
  forgeLabels,
} from '@dovo/protocol'
import { Signal } from '../scm/pulls/detail/pull-status'
import { PullTabs } from '../scm/pulls/detail/pull-tabs'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { createPullReviewRequest } from '../scm/pulls/list/pull-route-number'
import { useDeferredValue, useMemo, useRef } from 'react'
import { Alert, Keyboard, FlatList, Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { Text } from '../ui/content/text'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameArrayBy, samePullsOverview, useSelectedRuntime } from '../runtime/connection/selector'
import { usePulls } from '../scm/pulls/list/use-pulls'
import { Choice } from '../ui/controls/choice'
import { SearchField } from '../ui/controls/field'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import { formatShortDate } from '../ui/content/format-date'
import { Icon } from '../ui/controls/icon'
import { CreationTarget } from '../runtime/connection/creation-target'
import { collectionSources } from '../runtime/state/collection-sources'
import { ScreenHeader } from '../ui/layout/screen-header'
import { useListScroll } from '../ui/layout/use-list-scroll'
import { CreatePull } from '../scm/pulls/list/create-pull'
import { useNavigation } from '../shell/navigation'
import { pullHref } from '../shell/source-route'
import { invalidatePullList } from '../scm/pulls/list/pull-list-invalidation'
const pullPreferences = createDetailDrafts<{
  repositoryId: string
  state: string
  search: string
  draft: string
  pullLabels: string[]
  attention: boolean
  sort: string
}>({ isClean: () => true })
export default function PullsScreen() {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const { pullProjectVisibility } = useMobilePreferences()

  const { overviews, cacheForRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      overviews: runtime.overviews,
      cacheForRuntime: runtime.cacheForRuntime,
    }),
    (a, b) =>
      a.cacheForRuntime === b.cacheForRuntime &&
      sameArrayBy(a.overviews, b.overviews, samePullsOverview),
  )
  const { focused } = useNavigation()
  const listOffset = useRef(0)
  const [creating, setCreating] = useApplicationState(false)
  const [marked, setMarked] = useApplicationState<string[]>([])
  const [adding, setAdding] = useApplicationState<PullSummary[] | null>(null)
  const { draft: preferences, setField } = useDetailDraft(
    pullPreferences,
    detailDraftKey(
      null,
      'pulls-section',
      overviews
        .map((entry) => [entry.profile.id, entry.profile.connection] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
    () => ({
      repositoryId: '',
      state: 'open',
      search: '',
      draft: 'all',
      pullLabels: [],
      attention: false,
      sort: 'attention',
    }),
  )
  const { repositoryId, state, search, draft, pullLabels, attention, sort } = preferences
  const setRepository = (value: string) => {
    void chooseSource(value)
      .then(() => setField('repositoryId', value))
      .catch((error: unknown) => Alert.alert(uiText('Could not choose source'), String(error)))
  }
  const setState = (value: string) => setField('state', value)
  const setSearch = (value: string) => setField('search', value)
  const setDraft = (value: string) => setField('draft', value)
  const setAttention = (value: boolean) => setField('attention', value)
  const setSort = (value: string) => setField('sort', value)
  const setLabels = (labels: string[]) => {
    setField('pullLabels', labels)
    setMarked([])
  }
  const filtersActive = !!(
    search.trim() ||
    repositoryId ||
    draft !== 'all' ||
    pullLabels.length ||
    attention ||
    state !== 'open' ||
    Object.values(pullProjectVisibility).some((value) => value !== 'all')
  )
  const clearFilters = () => {
    setMarked([])
    setRepository('')
    setSearch('')
    setState('open')
    setDraft('all')
    setField('pullLabels', [])
    setAttention(false)
  }
  const [filters, setFilters] = useApplicationState(false)
  const [savedViewsOpen, setSavedViewsOpen] = useApplicationState(false)
  const [sourceStatus, setSourceStatus] = useApplicationState(false)
  const hairline = highContrast ? 1 : 0.5
  const signalDotColor = (signal: PullSignal) =>
    signal.tone === 'danger'
      ? colors.error
      : signal.tone === 'positive'
        ? colors.success
        : signal.tone === 'warning'
          ? colors.warning
          : signal.tone === 'accent'
            ? colors.done
            : colors.muted
  const { pages, sources, busy, connected, more, refresh, chooseSource } = usePulls(
    repositoryId,
    state,
    pullProjectVisibility,
  )
  const openPull = (
    runtimeId: string,
    repositoryId: string,
    number: number,
    tab?: 'agent-review' | 'configure-agent-review' | 'changes' | 'checks',
    reviewRequest?: string,
  ) => {
    retainPosition()
    Keyboard.dismiss()
    router.push(
      pullHref(
        runtimeId,
        repositoryId,
        number,
        tab ? { tab, fragment: '', reviewRequest } : undefined,
      ),
    )
  }
  const query = useDeferredValue(search)
  const scopedPulls = useMemo(
    () =>
      uniquePulls(
        pages.flatMap((page) =>
          page.pulls.map((pull) => ({
            ...pull,
            runtimeId: page.runtimeId,
            runtimeName: page.runtimeName,
            online: page.connected,
            sourceKey: page.sourceKey,
            repositoryId: page.repositoryId,
            repositoryName: page.name,
          })),
        ),
      )
        .filter(
          (p) =>
            (state === 'all' || p.state === state) &&
            (draft === 'all' || p.draft === (draft === 'draft')),
        )
        .sort((a, b) => comparePulls(a, b, sort === 'attention')),
    [pages, state, draft, sort],
  )
  const labelChoices = pullLabelChoices(scopedPulls, pullLabels)
  const matchingPulls = scopedPulls.filter(
    (p) => matchesPullLabels(p, pullLabels) && matchesPull(p, p.repositoryName, query),
  )
  const attentionCount = matchingPulls.filter(pullNeedsAttention).length
  const pulls = attention ? matchingPulls.filter(pullNeedsAttention) : matchingPulls
  const [rowActions, setRowActions] = useApplicationState<(typeof pulls)[number] | null>(null)
  const rowMenu = useRef<SheetHandle>(null)
  const reviewAvailable =
    rowActions &&
    overviews.some(
      (computer) =>
        computer.profile.id === rowActions.runtimeId && computer.snapshot?.codeReviewsEnabled,
    )

  const failedPages = pages.filter((page) => page.error)
  const unavailable =
    !!pages.length &&
    failedPages.length === pages.length &&
    !pages.some((page) => page.pulls.length)
  const { retainPosition, ...listScroll } = useListScroll<(typeof pulls)[number]>(
    listOffset,
    focused,
  )
  return (
    <View style={styles.screen}>
      <ScreenHeader
        title={uiText('Pull requests')}
        subtitle={uiText('{value0}{value1} pull request{value2}{value3}', {
          value0: !connected ? 'Offline · ' : '',
          value1: pulls.length,
          value2: pulls.length === 1 ? '' : 's',
          value3: !connected ? ' saved' : busy && pulls.length ? ' · Updating' : '',
        })}
        buttons={[
          {
            label: uiText('Create PR'),
            icon: 'add',
            disabled: !connected,
            onPress: () => setCreating(true),
          },
          {
            label: uiText('PR filters'),
            icon: 'filters',
            selected: filters || filtersActive,
            onPress: () => setFilters(true),
          },
        ]}
      />
      {adding && (
        <AddPullsToThread
          pulls={adding}
          onClose={() => {
            setAdding(null)
            setMarked([])
          }}
        />
      )}
      {!!marked.length && (
        <View style={[styles.row, { paddingHorizontal: 16 }]}>
          <Action
            label={uiText('Add {value0} PRs to thread', { value0: marked.length })}
            onPress={() =>
              setAdding(pulls.filter((pull) => marked.includes(`${pull.sourceKey}-${pull.number}`)))
            }
          />
          <Action label={uiText('Clear selection')} secondary onPress={() => setMarked([])} />
        </View>
      )}
      {creating && (
        <CreationTarget title={uiText('Create pull request')} onClose={() => setCreating(false)}>
          {(runtimeId) => (
            <CreatePull
              repositoryId={
                sources.find(
                  (source) => source.key === repositoryId && source.profile.id === runtimeId,
                )?.repository.id ?? ''
              }
              onClose={() => setCreating(false)}
              onCreated={(repositoryId, number) => {
                setCreating(false)
                const owner = overviews.find((entry) => entry.profile.id === runtimeId)
                if (owner) invalidatePullList(cacheForRuntime(owner.profile), repositoryId)
                openPull(runtimeId, repositoryId, number)
              }}
            />
          )}
        </CreationTarget>
      )}
      <FlatList
        {...listScroll}
        testID="Pull requests list"
        contentInsetAdjustmentBehavior="automatic"
        scrollEventThrottle={32}
        refreshing={busy}
        onRefresh={connected ? refresh : undefined}
        keyboardDismissMode="on-drag"
        contentContainerStyle={[
          styles.content,
          contentColumn.collection,
          {
            gap: 0,
            paddingTop: 0,
            flexGrow: 1,
          },
        ]}
        initialNumToRender={10}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View
            style={{
              gap: 8,
              paddingBottom: 10,
            }}
          >
            <SearchField
              label={uiText('Search PRs')}
              clearButtonMode="while-editing"
              returnKeyType="search"
              placeholder={uiText('Title, repository, branch or author…')}
              value={search}
              onChangeText={(value) => {
                setMarked([])
                setSearch(value)
              }}
            />
            <View
              style={{
                marginHorizontal: -16,
              }}
            >
              <PullTabs
                value={state}
                onChange={(value) => {
                  setMarked([])
                  setState(value)
                }}
                items={[
                  {
                    id: 'open',
                    name: uiText('Open'),
                  },
                  {
                    id: 'merged',
                    name: uiText('Merged'),
                  },
                  {
                    id: 'closed',
                    name: uiText('Closed'),
                  },
                  {
                    id: 'all',
                    name: uiText('All'),
                  },
                ]}
              />
            </View>
            <View
              style={[
                styles.row,
                {
                  flexWrap: 'wrap',
                  gap: 6,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  repositoryId
                    ? (sources.find((source) => source.key === repositoryId)?.repository.name ??
                      uiText('Selected repository'))
                    : uiText('All repositories')
                }
                accessibilityState={{ selected: !!repositoryId }}
                onPress={() => setFilters(true)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 32,
                  maxWidth: '100%',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: repositoryId ? colors.selection : colors.surface,
                  borderWidth: hairline,
                  borderColor: repositoryId ? colors.accent : colors.border,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Icon
                  name="projects"
                  size={13}
                  color={repositoryId ? colors.accent : colors.muted}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    flexShrink: 1,
                    fontSize: 12.5,
                    fontWeight: '500',
                    color: repositoryId ? colors.accent : colors.text,
                  }}
                >
                  {repositoryId
                    ? (sources.find((source) => source.key === repositoryId)?.repository.name ??
                      uiText('Selected repository'))
                    : uiText('All repositories')}
                </Text>
                <Icon name="down" size={11} color={repositoryId ? colors.accent : colors.muted} />
              </Pressable>
              {(attentionCount > 0 || attention) && state === 'open' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    attention ? uiText('Show all PRs') : uiText('Show PRs needing attention')
                  }
                  accessibilityState={{
                    selected: attention,
                  }}
                  onPress={() => {
                    setMarked([])
                    setAttention(!attention)
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    flexShrink: 1,
                    maxWidth: '100%',
                    minHeight: 32,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: attention ? colors.selection : colors.surface,
                    borderWidth: hairline,
                    borderColor: attention ? colors.accent : colors.border,
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: colors.accent,
                      flexShrink: 0,
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 12.5,
                      fontWeight: '600',
                      color: colors.accent,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    <InterfaceText
                      values={{ value0: attentionCount, value1: attentionCount === 1 ? 's' : '' }}
                    >
                      {'{value0} need{value1} attention'}
                    </InterfaceText>
                  </Text>
                  {attention && <Icon name="check" size={12} color={colors.accent} />}
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText(savedViewsOpen ? 'Hide saved views' : 'Saved views')}
                accessibilityState={{ expanded: savedViewsOpen, selected: savedViewsOpen }}
                onPress={() => setSavedViewsOpen(!savedViewsOpen)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 32,
                  maxWidth: '100%',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: savedViewsOpen ? colors.selection : colors.surface,
                  borderWidth: hairline,
                  borderColor: savedViewsOpen ? colors.accent : colors.border,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Icon name="star" size={12} color={savedViewsOpen ? colors.accent : colors.muted} />
                <Text
                  numberOfLines={1}
                  style={{
                    flexShrink: 1,
                    fontSize: 12.5,
                    fontWeight: '500',
                    color: savedViewsOpen ? colors.accent : colors.text,
                  }}
                >
                  {uiText(savedViewsOpen ? 'Hide saved views' : 'Saved views')}
                </Text>
              </Pressable>
              {!!failedPages.length && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Sources · {value0} pending', {
                    value0: failedPages.length,
                  })}
                  accessibilityState={{ expanded: sourceStatus, selected: sourceStatus }}
                  onPress={() => setSourceStatus(!sourceStatus)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    minHeight: 32,
                    maxWidth: '100%',
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: sourceStatus ? colors.selection : colors.surface,
                    borderWidth: hairline,
                    borderColor: sourceStatus ? colors.warning : colors.border,
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <Icon name="error" size={12} color={colors.warning} />
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 12.5,
                      fontWeight: '600',
                      color: colors.warning,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {uiText('Sources · {value0} pending', { value0: failedPages.length })}
                  </Text>
                </Pressable>
              )}
            </View>
            {filtersActive && (
              <View style={[styles.row, { justifyContent: 'space-between', gap: 8 }]}>
                <Text style={[styles.muted, { flex: 1, minWidth: 0, fontSize: 12 }]}>
                  {[
                    draft === 'draft' ? 'Drafts' : draft === 'ready' ? 'Ready for review' : '',
                    attention ? 'Needs attention' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || uiText('Filtered results')}
                </Text>
                {pulls.length > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Clear filters')}
                    onPress={clearFilters}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                      minHeight: 28,
                      paddingHorizontal: 9,
                      paddingVertical: 4,
                      borderRadius: 999,
                      backgroundColor: colors.surface,
                      borderWidth: hairline,
                      borderColor: colors.border,
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <Icon name="close" size={11} color={colors.muted} />
                    <Text style={{ fontSize: 12, fontWeight: '500', color: colors.text }}>
                      {uiText('Clear filters')}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
            <SavedFilterViews
              hideToggle
              open={savedViewsOpen}
              onOpenChange={setSavedViewsOpen}
              kind="pulls"
              scope={savedFilterScope(
                overviews.map(({ profile }) => JSON.stringify([profile.id, profile.connection])),
              )}
              sources={collectionSources(overviews).map((source) => ({
                key: source.key,
                identity: projectContentIdentity(source),
              }))}
              value={{ source: repositoryId, state, search, draft, attention, sort, pullLabels }}
              onApply={(value) => {
                setRepository(value.source)
                setState(value.state)
                setSearch(value.search)
                setDraft(value.draft ?? 'all')
                setField('pullLabels', savedPullLabels(value))
                setField('attention', value.attention ?? false)
                setField('sort', value.sort)
                setMarked([])
              }}
            />
            {sourceStatus && !!failedPages.length && (
              <View
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: 14,
                  borderWidth: hairline,
                  borderColor: colors.border,
                  padding: 12,
                  gap: 10,
                }}
              >
                {failedPages.map((page, index) => (
                  <View
                    key={page.sourceKey}
                    style={{
                      gap: 6,
                      paddingTop: index > 0 ? 10 : 0,
                      borderTopWidth: index > 0 ? hairline : 0,
                      borderTopColor: colors.border,
                    }}
                  >
                    <Text accessibilityRole="alert" style={styles.error}>
                      {page.name} · {page.runtimeName}: {page.error}
                    </Text>
                    {!sources.some(
                      (source) => source.key === page.sourceKey && source.connected,
                    ) && (
                      <Text style={styles.muted}>
                        <InterfaceText>{'Reconnect this source to retry.'}</InterfaceText>
                      </Text>
                    )}
                    <Action
                      secondary
                      label={uiText('Retry · {value0} · {value1}', {
                        value0: page.name,
                        value1: page.runtimeName,
                      })}
                      disabled={
                        busy ||
                        !sources.some((source) => source.key === page.sourceKey && source.connected)
                      }
                      onPress={refresh}
                    />
                  </View>
                ))}
              </View>
            )}
          </View>
        }
        data={pulls}
        keyExtractor={(p) => `${p.sourceKey}-${p.number}`}
        renderItem={({ item: p }) => {
          const itemKey = `${p.sourceKey}-${p.number}`
          const isMarked = marked.includes(itemKey)
          const branches = formatPullBranches(p.head, p.base, p.repositoryName)
          const showRuntime = overviews.length > 1 || !p.online
          const hasStats = p.additions != null || p.deletions != null || p.commentCount != null
          const checksSignal =
            p.checksState !== undefined || p.statusError ? pullChecks(p) : undefined
          const reviewSignal =
            p.reviewDecision !== undefined || p.statusError ? pullReview(p) : undefined
          const nextSignal = p.state === 'open' && !p.draft ? pullNextStep(p) : undefined
          const statusSignals = [checksSignal, reviewSignal, nextSignal].filter(
            (signal): signal is PullSignal => !!signal,
          )
          const failedChecks = pullChecks(p).tone === 'danger'
          const reviewRequested = p.state === 'open' && !p.draft && p.viewerReviewRequested
          const showQuickActions = !marked.length && (failedChecks || reviewRequested)
          return (
            <View
              style={{
                backgroundColor: isMarked ? colors.selection : colors.surface,
                borderRadius: 14,
                borderWidth: isMarked ? 1 : hairline,
                borderColor: isMarked ? colors.accent : colors.border,
                marginBottom: 8,
                overflow: 'hidden',
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: isMarked }}
                accessibilityLabel={uiText(
                  '{value0}{value1}, {value2}, PR {value3}. {value4}. {value5}. {value6}{value7} {value8} into {value9}. {value10}. {value11}{value12}{value13}',
                  {
                    value0: p.runtimeName,
                    value1: p.online ? '' : ', offline',
                    value2: p.repositoryName,
                    value3: p.number,
                    value4: p.title,
                    value5: pullState(p).label,
                    value6: checksSignal ? checksSignal.label + '. ' : '',
                    value7: reviewSignal ? reviewSignal.label + '. ' : '',
                    value8: p.head,
                    value9: p.base,
                    value10: p.state === 'open' ? pullNextStep(p).label : '',
                    value11: p.additions != null ? `${p.additions} lines added. ` : '',
                    value12: p.deletions != null ? `${p.deletions} lines deleted. ` : '',
                    value13: p.commentCount != null ? `${p.commentCount} comments.` : '',
                  },
                )}
                onPress={() => {
                  if (marked.length)
                    setMarked((current) =>
                      current.includes(itemKey)
                        ? current.filter((item) => item !== itemKey)
                        : [...current, itemKey],
                    )
                  else openPull(p.runtimeId, p.repositoryId, p.number)
                }}
                onLongPress={() => setRowActions(p)}
                style={({ pressed }) => ({
                  gap: 6,
                  paddingVertical: 11,
                  paddingHorizontal: 12,
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <View
                  style={[
                    styles.row,
                    {
                      flexWrap: 'nowrap',
                      gap: 6,
                    },
                  ]}
                >
                  <View style={[styles.row, { flexWrap: 'nowrap', gap: 4, flexShrink: 0 }]}>
                    <PullRequestIcon state={p.state} draft={p.draft} size={13} />
                    <Signal signal={pullState(p)} emphasis />
                  </View>
                  <Text
                    style={[
                      styles.muted,
                      {
                        flexShrink: 0,
                        fontSize: 12,
                        fontWeight: '500',
                        fontVariant: ['tabular-nums'],
                      },
                    ]}
                  >
                    #{p.number}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.muted, { flex: 1, minWidth: 0, fontSize: 12 }]}
                  >
                    {p.repositoryName}
                  </Text>
                  <Text
                    style={[
                      styles.muted,
                      { fontSize: 11.5, flexShrink: 0, fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {formatShortDate(p.updatedAt)}
                  </Text>
                </View>
                <View
                  style={[
                    styles.row,
                    {
                      flexWrap: 'nowrap',
                      alignItems: 'flex-start',
                      gap: 8,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={2}
                    style={[
                      styles.text,
                      {
                        flex: 1,
                        minWidth: 0,
                        fontSize: 15,
                        fontWeight: '600',
                        letterSpacing: -0.2,
                      },
                    ]}
                  >
                    {p.title}
                  </Text>
                  <View style={{ paddingTop: 3, flexShrink: 0 }}>
                    <Icon name="next" size={13} color={colors.muted} />
                  </View>
                </View>
                <View style={[styles.row, { flexWrap: 'nowrap', gap: 6 }]}>
                  <AuthorAvatar author={p.author} url={p.authorAvatarUrl} />
                  <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 12 }]}>
                    {p.author} · {branches.head} → {branches.base}
                  </Text>
                </View>
                {(showRuntime || hasStats || !!p.stack) && (
                  <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
                    {showRuntime && (
                      <View style={[styles.row, { flexWrap: 'nowrap', gap: 4, flexShrink: 1 }]}>
                        <Icon name="device" size={11} color={colors.muted} />
                        <Text
                          numberOfLines={1}
                          style={[styles.muted, { flexShrink: 1, minWidth: 0, fontSize: 11.5 }]}
                        >
                          {p.runtimeName}
                          {!p.online ? uiText(' · Offline') : ''}
                        </Text>
                      </View>
                    )}
                    {hasStats && (
                      <View style={[styles.row, { flexWrap: 'nowrap', gap: 6 }]}>
                        {p.additions != null && (
                          <Text
                            accessibilityLabel={uiText('{value0} lines added', {
                              value0: p.additions,
                            })}
                            style={[
                              styles.muted,
                              {
                                color: colors.success,
                                fontSize: 11.5,
                                fontWeight: '500',
                                fontVariant: ['tabular-nums'],
                              },
                            ]}
                          >
                            +{p.additions.toLocaleString()}
                          </Text>
                        )}
                        {p.deletions != null && (
                          <Text
                            accessibilityLabel={uiText('{value0} lines deleted', {
                              value0: p.deletions,
                            })}
                            style={[
                              styles.muted,
                              {
                                color: colors.error,
                                fontSize: 11.5,
                                fontWeight: '500',
                                fontVariant: ['tabular-nums'],
                              },
                            ]}
                          >
                            −{p.deletions.toLocaleString()}
                          </Text>
                        )}
                        {p.commentCount != null && (
                          <View style={[styles.row, { gap: 3 }]}>
                            <Icon name="chat" size={11} color={colors.muted} />
                            <Text
                              accessibilityLabel={uiText('{value0} comments', {
                                value0: p.commentCount,
                              })}
                              style={[
                                styles.muted,
                                { fontSize: 11.5, fontVariant: ['tabular-nums'] },
                              ]}
                            >
                              {p.commentCount.toLocaleString()}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}
                    {p.stack && (
                      <View style={[styles.row, { flexWrap: 'nowrap', gap: 4 }]}>
                        <Icon name="stack" size={12} color={colors.accent} />
                        <Text
                          style={[
                            styles.muted,
                            { color: colors.accent, fontSize: 11.5, fontWeight: '500' },
                          ]}
                        >
                          {pullStackLabel(p.stack)}
                          {p.stack.nativeNumber
                            ? uiText(' · Stack #{value0}', { value0: p.stack.nativeNumber })
                            : p.stack.rootNumber
                              ? ` · #${p.stack.rootNumber}`
                              : ''}
                        </Text>
                        <Text style={[styles.muted, { fontSize: 11.5 }]}>
                          {p.stack.parentNumber
                            ? `#${p.stack.parentNumber} → #${p.number}`
                            : p.stack.position === 1
                              ? uiText('Base PR')
                              : p.stack.baseRef
                                ? uiText('onto {value0}', { value0: p.stack.baseRef })
                                : ''}
                        </Text>
                      </View>
                    )}
                  </View>
                )}
                {(statusSignals.length > 0 || p.labels.length > 0) && (
                  <View style={[styles.row, { flexWrap: 'wrap', gap: 5, paddingTop: 1 }]}>
                    {statusSignals.map((signal, index) => (
                      <View
                        key={`${signal.label}-${index}`}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          maxWidth: '100%',
                          borderRadius: 999,
                          backgroundColor: colors.background,
                          borderWidth: hairline,
                          borderColor: colors.border,
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                        }}
                      >
                        <View
                          style={{
                            width: 5,
                            height: 5,
                            borderRadius: 2.5,
                            backgroundColor: signalDotColor(signal),
                            flexShrink: 0,
                          }}
                        />
                        <Signal signal={signal} />
                      </View>
                    ))}
                    {!!p.labels.length && (
                      <View
                        accessibilityLabel={uiText('Labels')}
                        style={[styles.row, { flexWrap: 'wrap', gap: 5 }]}
                      >
                        {p.labels.slice(0, 2).map((label) => (
                          <View
                            key={label}
                            style={{
                              maxWidth: 160,
                              borderRadius: 999,
                              backgroundColor: colors.background,
                              borderWidth: hairline,
                              borderColor: colors.border,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                          >
                            <Text numberOfLines={1} style={[styles.muted, { fontSize: 11.5 }]}>
                              {label}
                            </Text>
                          </View>
                        ))}
                        {p.labels.length > 2 && (
                          <Text style={[styles.muted, { fontSize: 11.5 }]}>
                            +{p.labels.length - 2}
                          </Text>
                        )}
                      </View>
                    )}
                  </View>
                )}
              </Pressable>
              {showQuickActions && (
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderTopWidth: hairline,
                    borderTopColor: colors.border,
                  }}
                >
                  {failedChecks && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('View failed checks')}
                      onPress={() => openPull(p.runtimeId, p.repositoryId, p.number, 'checks')}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        minHeight: 32,
                        maxWidth: '100%',
                        paddingHorizontal: 11,
                        paddingVertical: 5,
                        borderRadius: 999,
                        backgroundColor: colors.background,
                        borderWidth: hairline,
                        borderColor: colors.error,
                        opacity: pressed ? 0.65 : 1,
                      })}
                    >
                      <Icon name="error" size={13} color={colors.error} />
                      <Text
                        numberOfLines={1}
                        style={{ fontSize: 12.5, fontWeight: '600', color: colors.error }}
                      >
                        {uiText('View failed checks')}
                      </Text>
                    </Pressable>
                  )}
                  {reviewRequested && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Review changes')}
                      onPress={() => openPull(p.runtimeId, p.repositoryId, p.number, 'changes')}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        minHeight: 32,
                        maxWidth: '100%',
                        paddingHorizontal: 11,
                        paddingVertical: 5,
                        borderRadius: 999,
                        backgroundColor: colors.selection,
                        borderWidth: hairline,
                        borderColor: colors.border,
                        opacity: pressed ? 0.65 : 1,
                      })}
                    >
                      <Icon name="changes" size={13} color={colors.accent} />
                      <Text
                        numberOfLines={1}
                        style={{ fontSize: 12.5, fontWeight: '600', color: colors.accent }}
                      >
                        {uiText('Review changes')}
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          )
        }}
        ListEmptyComponent={
          busy ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.empty, styles.muted, { textAlign: 'center' }]}
            >
              <InterfaceText>{'Loading pull requests…'}</InterfaceText>
            </Text>
          ) : (
            <EmptyState
              icon="pulls"
              title={
                unavailable
                  ? uiText('Waiting for project sources')
                  : filtersActive
                    ? uiText('No matching pull requests')
                    : connected
                      ? uiText('No pull requests to show')
                      : uiText('Connect to a computer')
              }
              description={
                unavailable
                  ? uiText('Sources refresh automatically. Pull down to check again.')
                  : failedPages.length
                    ? uiText('No matches in the available results.')
                    : filtersActive
                      ? uiText('Try another search or clear your filters.')
                      : connected
                        ? uiText('Pull down to refresh, or create a pull request.')
                        : uiText('Your saved pull requests will appear here when available.')
              }
              action={
                filtersActive && (
                  <Action secondary label={uiText('Clear filters')} onPress={clearFilters} />
                )
              }
            />
          )
        }
        ListFooterComponent={
          <View
            style={{
              gap: 10,
            }}
          >
            {pages.map((page) => (
              <View key={page.sourceKey}>
                {page.paginationNotice && (
                  <Text style={styles.muted}>
                    {page.name} · {page.paginationNotice}
                  </Text>
                )}
                {page.hasMore && !page.error && (
                  <Action
                    secondary
                    label={uiText('Load more · {value0} · {value1}', {
                      value0: page.name,
                      value1: page.runtimeName,
                    })}
                    disabled={busy || !page.readConnected}
                    onPress={() => void more(page.sourceKey)}
                  />
                )}
              </View>
            ))}
          </View>
        }
      />
      {rowActions && (
        <Sheet ref={rowMenu} title={rowActions.title} onClose={() => setRowActions(null)}>
          <Text style={styles.muted}>
            #{rowActions.number} · {rowActions.repositoryName}
          </Text>
          <Action
            secondary
            label={uiText('Open details')}
            onPress={() =>
              rowMenu.current?.dismiss(() =>
                openPull(rowActions.runtimeId, rowActions.repositoryId, rowActions.number),
              )
            }
          />
          {reviewAvailable && (
            <>
              <Action
                secondary
                label={uiText('Open agent review')}
                onPress={() =>
                  rowMenu.current?.dismiss(() =>
                    openPull(
                      rowActions.runtimeId,
                      rowActions.repositoryId,
                      rowActions.number,
                      'agent-review',
                    ),
                  )
                }
              />
              <Action
                secondary
                label={uiText('Run agent review')}
                onPress={() =>
                  rowMenu.current?.dismiss(() => {
                    const { runtimeId, repositoryId, number } = rowActions
                    openPull(
                      runtimeId,
                      repositoryId,
                      number,
                      'agent-review',
                      createPullReviewRequest(runtimeId, repositoryId, number),
                    )
                  })
                }
              />
              <Action
                secondary
                label={uiText('Configure this run')}
                onPress={() =>
                  rowMenu.current?.dismiss(() =>
                    openPull(
                      rowActions.runtimeId,
                      rowActions.repositoryId,
                      rowActions.number,
                      'configure-agent-review',
                    ),
                  )
                }
              />
            </>
          )}
          <Action
            secondary
            label={uiText('Add to thread')}
            onPress={() =>
              rowMenu.current?.dismiss(() =>
                setAdding(
                  marked.includes(`${rowActions.sourceKey}-${rowActions.number}`)
                    ? pulls.filter((pull) => marked.includes(`${pull.sourceKey}-${pull.number}`))
                    : [rowActions],
                ),
              )
            }
          />
          <Action
            secondary
            label={
              marked.includes(`${rowActions.sourceKey}-${rowActions.number}`)
                ? uiText('Deselect PR')
                : uiText('Select PR')
            }
            onPress={() =>
              rowMenu.current?.dismiss(() => {
                const key = `${rowActions.sourceKey}-${rowActions.number}`
                setMarked((current) =>
                  current.includes(key)
                    ? current.filter((item) => item !== key)
                    : [...current, key],
                )
              })
            }
          />
          <Action
            secondary
            label={uiText('Open on {value0}', {
              value0: forgeLabels[rowActions.provider ?? 'github'],
            })}
            onPress={() =>
              rowMenu.current?.dismiss(() => {
                void runClientEffect(
                  nativeEffect(() => openAppLink(rowActions.url, true)).pipe(
                    Effect.catch((error) =>
                      nativeEffect(() => Alert.alert(uiText('Could not open PR'), String(error))),
                    ),
                  ),
                )
              })
            }
          />
        </Sheet>
      )}
      {filters && (
        <Sheet title={uiText('PR filters')} onClose={() => setFilters(false)}>
          <Text style={styles.text}>
            <InterfaceText>{'Projects in overview'}</InterfaceText>
          </Text>
          <Text style={styles.muted}>
            <InterfaceText>
              {
                'Choose which PRs appear for each project on this device. My PRs uses the project account. Hidden projects remain available in the repository picker.'
              }
            </InterfaceText>
          </Text>
          {sources.map((source) => {
            const key = pullRepositoryKey(source.repository, source.key)
            return (
              <Choice
                key={source.key}
                label={uiText('PR visibility for {value0} · {value1}', {
                  value0: source.repository.name,
                  value1: source.computerName,
                })}
                value={pullProjectVisibility[key] ?? 'all'}
                items={[
                  { id: 'all', name: uiText('All PRs') },
                  { id: 'mine', name: uiText('My PRs') },
                  { id: 'hidden', name: uiText('Hidden') },
                ]}
                onChange={(value) => {
                  if (value !== 'all' && value !== 'mine' && value !== 'hidden') return
                  setMarked([])
                  updateMobilePreferences({
                    pullProjectVisibility: { ...pullProjectVisibility, [key]: value },
                  })
                }}
              />
            )
          })}
          {Object.values(pullProjectVisibility).some((value) => value !== 'all') && (
            <Action
              secondary
              label={uiText('Show all projects')}
              onPress={() => {
                setMarked([])
                updateMobilePreferences({ pullProjectVisibility: {} })
              }}
            />
          )}
          <Choice
            label={uiText('Repository')}
            value={repositoryId}
            onChange={(value) => {
              setMarked([])
              setRepository(value)
            }}
            items={[
              {
                id: '',
                name: uiText('All repositories'),
              },
              ...collectionSources(overviews).map((source) => ({
                id: source.key,
                name: `${source.repository.name} · ${source.computerName}`,
              })),
            ]}
          />
          <Choice
            label={uiText('Add label')}
            value=""
            disabled={!labelChoices.some(({ selected }) => !selected)}
            onChange={(value) => setLabels([...pullLabels, value])}
            items={[
              { id: '', name: uiText('Add label'), disabled: true },
              ...labelChoices
                .filter(({ selected }) => !selected)
                .map(({ name, count }) => ({
                  id: name,
                  name: `${name} (${count})`,
                })),
            ]}
          />
          {pullLabels.length > 0 && (
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {labelChoices
                .filter(({ selected }) => selected)
                .map(({ name, count, color }) => (
                  <Pressable
                    key={name}
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Remove {value0}', { value0: name })}
                    onPress={() => setLabels(removePullLabel(pullLabels, name))}
                    style={[
                      styles.row,
                      {
                        minHeight: 44,
                        maxWidth: '100%',
                        paddingHorizontal: 12,
                        borderRadius: 999,
                        backgroundColor: colors.selection,
                        borderColor: colors.border,
                        borderWidth: highContrast ? 1 : 0,
                      },
                    ]}
                  >
                    {color && (
                      <View
                        style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }}
                      />
                    )}
                    <Text numberOfLines={1} style={{ flexShrink: 1 }}>
                      {name} ({count})
                    </Text>
                    <Icon name="close" size={14} color={colors.muted} />
                  </Pressable>
                ))}
              <Action label={uiText('Clear labels')} secondary onPress={() => setLabels([])} />
            </View>
          )}
          <Choice
            label={uiText('Draft status')}
            value={draft}
            onChange={(value) => {
              setMarked([])
              setDraft(value)
            }}
            items={[
              {
                id: 'all',
                name: uiText('Draft + ready'),
              },
              {
                id: 'draft',
                name: uiText('Drafts'),
              },
              {
                id: 'ready',
                name: uiText('Ready for review'),
              },
            ]}
          />
          <Choice
            label={uiText('Attention')}
            value={attention ? 'attention' : 'all'}
            onChange={(value) => {
              setMarked([])
              setAttention(value === 'attention')
            }}
            items={[
              {
                id: 'all',
                name: uiText('All PRs'),
              },
              {
                id: 'attention',
                name: uiText('Needs attention'),
              },
            ]}
          />
          <Text style={styles.muted}>
            <InterfaceText>
              {'Your review requests, blocked PRs, and your approved PRs with passing checks.'}
            </InterfaceText>
          </Text>
          <Choice
            label={uiText('Sort PRs')}
            value={sort}
            onChange={setSort}
            items={[
              {
                id: 'attention',
                name: uiText('Attention first'),
              },
              {
                id: 'updated',
                name: uiText('Recently updated'),
              },
            ]}
          />
          <Action
            secondary
            label={uiText('Reset PR filters')}
            onPress={() => {
              clearFilters()
              setSort('attention')
            }}
          />
          <Action label={uiText('Show pull requests')} onPress={() => setFilters(false)} />
        </Sheet>
      )}
    </View>
  )
}
