import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { savedFilterScope } from '@dovo/protocol'
import { SavedFilterViews } from '../../saved-filter-views'
import { useDetailTransition } from '@dovo/studio-ui/detail-transition'
import { parsePullRequestUrl } from '@dovo/protocol'
import { SearchField } from '@dovo/studio-ui/search-field'
import {
  collectFieldFilterSuggestions,
  uniquePulls,
  forgePullTarget,
  groupPullOverviewItems,
  normalizePullOverviewSections,
  pullIsReadyToMerge,
  pullRepositoryIdentity,
  pullRepositoryKey,
  pullLabelChoices,
  matchesPullLabels,
  removePullLabel,
  savedPullLabels,
  type PullSectionFilterField,
  type PullSummary,
} from '@dovo/protocol'
import { AddPullsToThread } from './add-to-thread'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Pin,
  Plug,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import {
  comparePulls,
  matchesPull,
  matchingUrlPullConnections,
  pullNeedsAttention,
  pullChecks,
  useAppPreferences,
  updateAppPreferences,
  useStudioHost,
  useWorkspace,
  WorkspaceRuntimeScope,
  repositorySourceKey,
  type WorkspaceContextValue,
  type RepositorySource,
  type StudioViewProps,
  type StudioPullTarget,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  PageHeader,
  SidebarHeader,
  useLeftSidebar,
  useSidebarKeyboard,
  ChoicePicker,
} from '@dovo/studio-ui'
import { usePulls } from './use-pulls'
import { PullRow } from './row'
import { PullSectionsDialog } from './pull-sections-dialog'
import { usePullIntentPrefetch } from './intent-prefetch'
import { PullDetail } from '../detail/detail'
import { CreatePull } from './create'
import { ForgeConnections, useForgeConnections } from '../../connections/forge-connections'
import { SourcePicker } from '../../connections/source-picker'
import { createPullStateCache, useRetainedPullState } from '../retained-state'
type SavedSelection = { source: Pick<RepositorySource, 'key' | 'scope'>; number: number } | null
const filterCache = createPullStateCache<string>(100)
const labelFilterCache = createPullStateCache<string[]>(20)
const listScrollCache = createPullStateCache<number>(30)
const flagCache = createPullStateCache<boolean>(40)
const selectionCache = createPullStateCache<SavedSelection>(20)
const urlCache = createPullStateCache<string | null>(60)
const personalCache = createPullStateCache<'all' | 'authored' | 'assigned' | 'involved' | 'review'>(
  20,
)
export type PullQuickPreset = 'all' | 'ready-to-merge' | 'needs-re-review'
const presetCache = createPullStateCache<PullQuickPreset>(20)

export function extractAuthorFilterToken(query: string): string | null {
  const match = query.match(/(?:^|\s)author:@?([^\s]+)/i)
  return match?.[1] ?? null
}

export function toggleAuthorFilter(query: string, author: string): string {
  const normalized = author.trim().replace(/^@/, '')
  if (!normalized) return query
  const current = extractAuthorFilterToken(query)
  const stripped = query
    .replace(/(?:^|\s)author:@?[^\s]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (current && current.toLowerCase() === normalized.toLowerCase()) {
    return stripped
  }
  const token = `author:@${normalized}`
  return stripped ? `${stripped} ${token}` : token
}

export function pullMatchesQuickPreset(pull: PullSummary, preset: PullQuickPreset): boolean {
  if (preset === 'all') return true
  if (pull.state !== 'open' || pull.draft) return false
  if (preset === 'ready-to-merge') return pullIsReadyToMerge(pull)
  const review = (pull.reviewDecision ?? '').toUpperCase()
  return pull.viewerReviewRequested === true || review === 'CHANGES_REQUESTED'
}
type PullRuntimeSummary = {
  profile: WorkspaceContextValue['runtimes'][number]['profile']
  connected: boolean
  codeReviewsEnabled: boolean
}
const selectPullListRuntimes = (store: WorkspaceContextValue) => ({
  activeRuntimeId: store.activeRuntimeId,
  runtimes: store.runtimes.map((entry): PullRuntimeSummary => ({
    profile: entry.profile,
    connected: entry.connected,
    codeReviewsEnabled: entry.snapshot?.codeReviewsEnabled === true,
  })),
})
function samePullListRuntimes(
  a: ReturnType<typeof selectPullListRuntimes>,
  b: ReturnType<typeof selectPullListRuntimes>,
) {
  return (
    a.activeRuntimeId === b.activeRuntimeId &&
    a.runtimes.length === b.runtimes.length &&
    a.runtimes.every((entry, index) => {
      const other = b.runtimes[index]
      return (
        other !== undefined &&
        entry.profile === other.profile &&
        entry.connected === other.connected &&
        entry.codeReviewsEnabled === other.codeReviewsEnabled
      )
    })
  )
}
export default function PullRequestsView({ entityId, pullTarget, navigationKey }: StudioViewProps) {
  const uiText = useInterfaceText()

  const [sidebarVisible] = useLeftSidebar()
  const host = useStudioHost()
  const { transition, style: detailStyle } = useDetailTransition()
  const { activeRuntimeId, runtimes } = useSelectedWorkspace(
    selectPullListRuntimes,
    samePullListRuntimes,
  )
  // This is a merged collection, independent of the computer selected for task execution.
  const {
    pullProjectVisibility,
    pullOverviewSections,
    pinnedPullUrls = [],
    collapsedPullSections = [],
  } = useAppPreferences()
  const pullSectionsConfig = normalizePullOverviewSections(pullOverviewSections)
  const pinnedPullSet = new Set(pinnedPullUrls)
  const collapsedPullSectionSet = new Set(collapsedPullSections)
  const togglePinPull = (url: string) => {
    const next = pinnedPullSet.has(url)
      ? pinnedPullUrls.filter((entry) => entry !== url)
      : [...pinnedPullUrls, url]
    updateAppPreferences({ pinnedPullUrls: next })
  }
  const togglePullSection = (id: string) => {
    const next = collapsedPullSectionSet.has(id)
      ? collapsedPullSections.filter((entry) => entry !== id)
      : [...collapsedPullSections, id]
    updateAppPreferences({ collapsedPullSections: next })
  }
  const listKey = 'merged-pulls'
  const retainSelection = pullTarget !== null
  const [repositoryId, setRepository] = useRetainedPullState(
      filterCache,
      listKey + ':repository',
      '',
    ),
    [state, setState] = useRetainedPullState(filterCache, listKey + ':state', 'open'),
    [search, setSearch] = useRetainedPullState(filterCache, listKey + ':search', ''),
    [draft, setDraft] = useRetainedPullState(filterCache, listKey + ':draft', 'all'),
    [pullLabels, setPullLabels] = useRetainedPullState(labelFilterCache, listKey, []),
    [attention, setAttention] = useRetainedPullState(flagCache, listKey + ':attention', false),
    [sort, setSort] = useRetainedPullState(filterCache, listKey + ':sort', 'updated'),
    [filtersOpen, setFiltersOpen] = useRetainedPullState(
      flagCache,
      listKey + ':filtersOpen',
      false,
    ),
    [personal, setPersonal] = useRetainedPullState(personalCache, listKey, 'all'),
    [preset, setPreset] = useRetainedPullState(presetCache, listKey + ':preset', 'all'),
    [picking, setPicking] = useApplicationState<'create' | 'connections' | null>(null),
    [connections, setConnections] = useApplicationState<RepositorySource | null>(null),
    [creating, setCreating] = useApplicationState<RepositorySource | null>(null),
    [openError, setOpenError] = useApplicationState(''),
    [selected, setSelected] = useRetainedPullState(selectionCache, listKey, null, retainSelection)
  const [urlSelection, setUrlSelection] = useRetainedPullState(
    urlCache,
    listKey + ':url',
    null,
    retainSelection,
  )
  const [reviewSelection, setReviewSelection] = useApplicationState<{
    key: string
    intent: 'open' | 'configure' | 'run'
    claim?: () => boolean
  } | null>(null)
  const [urlOwnerId, setUrlOwnerId] = useRetainedPullState(
    urlCache,
    listKey + ':owner',
    null,
    retainSelection,
  )
  const [selectedNavigation, setSelectedNavigation] = useRetainedPullState(
    urlCache,
    listKey + ':navigation',
    null,
    retainSelection,
  )
  const [linkChoices, setLinkChoices] = useApplicationState<RepositorySource[] | null>(null)
  const [chooseRuntime, setChooseRuntime] = useApplicationState(false)
  const [marked, setMarked] = useApplicationState<string[]>([])
  const [adding, setAdding] = useApplicationState<PullSummary[] | null>(null)
  const selectionAnchor = useRef<string | null>(null)
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: 'button.studio-pr-row-trigger',
    clearSearch: () => {
      setMarked([])
      setSearch('')
    },
  })
  const list = useRef<HTMLDivElement>(null)
  const {
    sources,
    pages: allPages,
    busy,
    connected,
    more,
    refresh,
    chooseReader,
  } = usePulls(state, repositoryId, pullProjectVisibility)
  const repositoryFilter = sources.find((source) => source.key === repositoryId)
  const filterIdentity = repositoryFilter && pullRepositoryIdentity(repositoryFilter.repository)
  const pages = allPages.filter(
    (page) =>
      !repositoryId ||
      page.source.key === repositoryId ||
      (filterIdentity && filterIdentity === pullRepositoryIdentity(page.source.repository)),
  )
  const bindings = sources.map((source) => ({
    identity: pullRepositoryIdentity(source.repository),
  }))
  const parseTarget = (url: string) => forgePullTarget(url, bindings)
  const detailTarget = parseTarget(selectedNavigation ?? urlSelection ?? '')
  const open = (
    source: RepositorySource,
    number: number,
    url?: string,
    replace = false,
    destination?:
      | { tab: 'changes' | 'checks' }
      | { tab: 'review'; intent: 'open' | 'configure' | 'run' },
  ) =>
    transition(() => {
      let pending = destination?.tab === 'review' && destination.intent === 'run'
      setReviewSelection(
        destination?.tab === 'review'
          ? {
              key: JSON.stringify([source.scope, number]),
              intent: destination.intent,
              claim: pending
                ? () => {
                    if (!pending) return false
                    pending = false
                    return true
                  }
                : undefined,
            }
          : null,
      )
      const pull = pages
        .find((page) => page.source.key === source.key)
        ?.pulls.find((pull) => pull.number === number)
      const target = parseTarget(url ?? pull?.url ?? '')
      const navigationUrl = target?.navigationUrl ?? url ?? pull?.url
      const connectionId = source.repository.forge?.connectionId
      setUrlSelection(null)
      setSelectedNavigation(navigationUrl ?? null)
      setSelected({ source: { key: source.key, scope: source.scope }, number })
      setLinkChoices(null)
      setOpenError('')
      host.navigate(
        {
          viewId: 'pulls',
          entityId: navigationUrl,
          pullTarget: {
            runtimeId: source.runtimeId,
            repositoryId: source.repository.id,
            number,
            ...(connectionId === undefined ? {} : { connectionId }),
            url: navigationUrl,
            tab:
              destination && destination.tab !== 'review'
                ? destination.tab
                : target && (target.tab !== 'overview' || target.fragment)
                  ? target.tab
                  : undefined,
            fragment: target?.fragment,
          },
        },
        { replace },
      )
    })
  const selectedSource = sources.find(
    (source) => source.key === selected?.source.key && source.scope === selected.source.scope,
  )
  const failedPages = pages.filter((page) => page.error)
  const unavailable =
    !!pages.length &&
    failedPages.length === pages.length &&
    !pages.some((page) => page.pulls.length)
  const creatingSource = sources.find(
    (source) => source.key === creating?.key && source.scope === creating.scope,
  )
  const scopedPulls = uniquePulls(
    pages.flatMap((page) =>
      page.pulls.map((pull) => ({
        ...pull,
        source: page.source,
        repositoryName: page.source.repository.name,
      })),
    ),
  ).filter(
    (p) =>
      (state === 'all' || p.state === state) &&
      (draft === 'all' || p.draft === (draft === 'draft')) &&
      (!attention || pullNeedsAttention(p)),
  )
  const labelChoices = pullLabelChoices(scopedPulls, pullLabels)
  const setLabels = (labels: string[]) => {
    setPullLabels(labels)
    setMarked([])
  }
  const filteredPulls = scopedPulls
    .filter(
      (p) =>
        matchesPullLabels(p, pullLabels) &&
        matchesPull(p, `${p.repositoryName} ${p.source.runtimeName}`, search),
    )
    .sort((a, b) => comparePulls(a, b, sort === 'attention'))
  const pulls = filteredPulls.filter(
    (pull) =>
      pullMatchesQuickPreset(pull, preset) &&
      (personal !== 'authored' || pull.viewerIsAuthor === true) &&
      (personal !== 'review' || pull.viewerReviewRequested === true) &&
      (personal !== 'assigned' || pull.viewerIsAssigned === true) &&
      (personal !== 'involved' || pull.viewerIsInvolved === true),
  )
  const personalField =
    personal === 'authored'
      ? 'viewerIsAuthor'
      : personal === 'assigned'
        ? 'viewerIsAssigned'
        : personal === 'review'
          ? 'viewerReviewRequested'
          : 'viewerIsInvolved'
  const unknownRelationships =
    personal === 'all'
      ? 0
      : pages.flatMap((page) => page.pulls).filter((pull) => pull[personalField] === undefined)
          .length
  const handledLink = useRef('')
  const previousTarget = useRef({ entityId, pullTarget })
  useEffect(() => {
    if (entityId?.startsWith('saved-view:')) return
    const previous = previousTarget.current
    previousTarget.current = { entityId, pullTarget }
    const navigation = JSON.stringify([entityId, pullTarget, navigationKey])
    if (handledLink.current === navigation) return
    if (pullTarget?.repositoryId) {
      const source = sources.find(
        (source) =>
          source.runtimeId === pullTarget.runtimeId &&
          source.repository.id === pullTarget.repositoryId,
      )
      setUrlSelection(null)
      setSelectedNavigation(pullTarget.url ?? entityId ?? null)
      const identity = source && pullRepositoryIdentity(source.repository)
      const url = pullTarget.url ?? entityId
      if (source && identity && url && forgePullTarget(url, bindings)?.identity !== identity) {
        setSelected(null)
        setOpenError('This project now targets another PR repository. Open the original PR source.')
      } else if (source) {
        handledLink.current = navigation
        setOpenError('')
        setSelected({ source: { key: source.key, scope: source.scope }, number: pullTarget.number })
      } else {
        setSelected(null)
        setOpenError('The original computer or project is no longer saved.')
      }
      return
    }
    if (!entityId && !pullTarget) {
      handledLink.current = navigation
      if (previous.entityId || previous.pullTarget || pullTarget === null) {
        setSelected(null)
        setUrlSelection(null)
        setSelectedNavigation(null)
        setUrlOwnerId(null)
      }
      setLinkChoices(null)
      setChooseRuntime(false)
      return
    }
    const target = parseTarget(pullTarget?.url ?? entityId ?? '')
    if (!target) {
      if (entityId && !entityId.startsWith('http')) {
        handledLink.current = navigation
        setRepository(repositorySourceKey(activeRuntimeId ?? '', entityId))
        setSelected(null)
        setUrlSelection(null)
      }
      return
    }
    const matches = sources.filter(
      (source) => pullRepositoryIdentity(source.repository) === target.identity,
    )
    handledLink.current = navigation
    setSelected(null)
    setSelectedNavigation(target.navigationUrl)
    setOpenError('')
    if (!pullTarget && matches.length > 1) {
      setUrlSelection(null)
      setLinkChoices(matches)
      return
    }
    const source = matches.length === 1 && !pullTarget ? matches[0] : undefined
    if (source) {
      // Qualify legacy URL entry points immediately so history cannot resolve them again
      // against another computer/account when the user returns.
      open(source, target.number, target.navigationUrl, true)
      return
    }
    setUrlSelection(target.navigationUrl)
    const owner =
      pullTarget?.runtimeId ?? (runtimes.length === 1 ? runtimes[0]?.profile.id : undefined)
    setUrlOwnerId(owner ?? null)
    setChooseRuntime(!owner)
  }, [entityId, pullTarget, navigationKey, sources])
  const back = async () => {
    if ((entityId || pullTarget) && (await host.goBack?.())) return
    transition(() => {
      setSelected(null)
      setUrlSelection(null)
      setSelectedNavigation(null)
      setUrlOwnerId(null)
      setLinkChoices(null)
      setChooseRuntime(false)
      host.navigate({ viewId: 'pulls' })
    }, 'close')
  }
  const hasDetail = !!selected || !!urlSelection
  const listScrollKey = JSON.stringify([
    repositoryId,
    state,
    search,
    draft,
    attention,
    preset,
    sort,
    personal,
  ])
  const rowCount = pulls.length
  useLayoutEffect(() => {
    if (!rowCount || !list.current?.clientHeight) return
    list.current.scrollTop = listScrollCache.read(listScrollKey) ?? 0
  }, [listScrollKey, rowCount, hasDetail, sidebarVisible])
  const urlRuntimeId = urlOwnerId
  const rowKey = (pull: (typeof pulls)[number]) => JSON.stringify([pull.source.key, pull.number])
  const pullSections = groupPullOverviewItems(pulls, pullSectionsConfig, (pull) => ({
    pull,
    pinned: pinnedPullSet.has(pull.url),
    repository: pull.repositoryName,
  }))
  const pullFilterSuggestions = collectFieldFilterSuggestions<
    PullSectionFilterField,
    (typeof pulls)[number]
  >(pulls, {
    repository: (pull) => pull.repositoryName,
    label: (pull) => pull.labels,
    author: (pull) => pull.author,
    head: (pull) => pull.head,
    base: (pull) => pull.base,
  })
  const visibleOrderedPulls = pullSections.flatMap((section) =>
    collapsedPullSectionSet.has(section.id) ? [] : section.items,
  )
  const requestedReviews = new Set(
    pulls
      .filter((pull) => pull.state === 'open' && !pull.draft && pull.viewerReviewRequested)
      .map(rowKey),
  )
  const hasFailedChecks = pulls.some((pull) => pullChecks(pull).tone === 'danger')
  const selectRow = (pull: (typeof pulls)[number], event: React.MouseEvent<HTMLButtonElement>) => {
    const key = rowKey(pull)
    if (event.metaKey || event.ctrlKey) {
      setMarked((current) =>
        current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
      )
      selectionAnchor.current = key
    } else if (event.shiftKey && selectionAnchor.current) {
      const start = visibleOrderedPulls.findIndex(
        (item) => rowKey(item) === selectionAnchor.current,
      )
      const end = visibleOrderedPulls.indexOf(pull)
      if (start >= 0 && end >= 0)
        setMarked(
          visibleOrderedPulls.slice(Math.min(start, end), Math.max(start, end) + 1).map(rowKey),
        )
    } else {
      setMarked([])
      selectionAnchor.current = key
      open(pull.source, pull.number)
    }
  }
  // Prefetch only a listed, connected row that is not already open.
  const { intent, prefetch } = usePullIntentPrefetch(
    (target) =>
      !(
        selected?.source.key === target.source.key &&
        selected.source.scope === target.source.scope &&
        selected.number === target.number
      ) &&
      pulls.some(
        (pull) =>
          pull.number === target.number &&
          pull.source.key === target.source.key &&
          pull.source.scope === target.source.scope &&
          pull.source.connected,
      ),
  )
  const addSelection = (pull: (typeof pulls)[number]) => {
    const key = rowKey(pull)
    const chosen = marked.includes(key)
      ? pulls.filter((item) => marked.includes(rowKey(item)))
      : [pull]
    setAdding([...new Map(chosen.map((item) => [item.url, item])).values()])
  }
  const selectStyle =
    'h-8 w-auto max-w-52 rounded-[var(--radius-control)] border border-border-default bg-surface-l2 px-2.5 text-xs text-ink-primary'
  const activeAuthorFilter = extractAuthorFilterToken(search)
  const drawerActiveFilters =
    Number(!!repositoryId) +
    Number(state !== 'open') +
    Number(sort !== 'updated') +
    Number(draft !== 'all') +
    Number(!!pullLabels.length) +
    Number(attention) +
    Number(Object.values(pullProjectVisibility).some((value) => value !== 'all'))
  const activeFilters = Number(!!search) + drawerActiveFilters + Number(preset !== 'all')
  const statusMessage = unavailable
    ? ''
    : !connected
      ? pulls.length
        ? 'Offline · showing saved pull requests.'
        : 'Connect to the runtime to load pull requests.'
      : busy
        ? pulls.length
          ? 'Updating pull requests…'
          : 'Loading pull requests…'
        : pages.some((page) => page.stale)
          ? 'Showing saved results where fresh data is unavailable.'
          : ''
  const containerClass = hasDetail ? 'w-full' : 'mx-auto w-full max-w-6xl'
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {openError && (
        <p role="alert" className="px-5 py-2 text-xs text-destructive">
          {openError}
        </p>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <nav
          style={sidebarVisible || (!selected && !urlSelection) ? undefined : { display: 'none' }}
          onKeyDown={onKeyDown}
          aria-label="Pull request sidebar"
          className={`studio-navigation-sidebar min-h-0 min-w-0 flex-col overflow-hidden ${hasDetail ? 'hidden w-full shrink-0 md:flex md:w-[22rem] lg:w-[26rem]' : 'flex flex-1'}`}
        >
          <SidebarHeader enabled={hasDetail} />
          <div
            className={`@container/pr-list flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${hasDetail ? 'studio-overview-pane studio-embedded-list' : 'studio-page-pane studio-page-surface'}`}
          >
            <PageHeader title={uiText('Pull requests')} embedded={hasDetail}>
              <PullSectionsDialog suggestions={pullFilterSuggestions} />
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label="Refresh pull requests"
                title="Refresh pull requests"
                disabled={!connected || busy}
                onClick={refresh}
              >
                <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={uiText('Connections')}
                title={uiText('Source control connections')}
                disabled={!sources.some((source) => source.connected)}
                onClick={() => setPicking('connections')}
              >
                <Plug aria-hidden="true" className="size-3.5" />
              </Button>
              <Button
                size="icon"
                aria-label={uiText('Create pull request')}
                title={uiText('Create pull request')}
                disabled={!sources.some((source) => source.connected)}
                onClick={() => setPicking('create')}
              >
                <Plus aria-hidden="true" className="size-3.5" />
              </Button>
            </PageHeader>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div
                className={`max-h-[max(5.5rem,calc(100%-8rem))] shrink-0 overflow-y-auto overscroll-contain ${hasDetail ? 'border-b border-border-hairline px-2 py-1.5' : 'px-4 pb-2.5 pt-3 sm:px-5'}`}
                aria-label="Pull request filters"
              >
                <div className={`${containerClass} ${hasDetail ? 'space-y-1' : 'space-y-2'}`}>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <SearchField
                        inputRef={searchRef}
                        className={hasDetail ? 'h-7.5 text-xs md:text-xs' : undefined}
                        aria-label="Search pull requests"
                        clearLabel="Clear PR search"
                        placeholder="Search PRs, branches, people…"
                        value={search}
                        onValueChange={(value) => {
                          setMarked([])
                          const parsedUrl = parsePullRequestUrl(value)
                          if (parsedUrl) {
                            const matched = scopedPulls.find((p) => p.number === parsedUrl.number)
                            if (matched) {
                              setSearch('')
                              open(matched.source, matched.number, matched.url)
                              return
                            }
                            const target = parseTarget(value.trim())
                            if (target) {
                              setSearch('')
                              setUrlSelection(target.navigationUrl)
                              return
                            }
                          }
                          setSearch(value)
                        }}
                      />
                    </div>
                    <Button
                      className={`studio-list-filter-trigger ${hasDetail ? 'h-7.5' : 'h-9'} shrink-0 rounded-[var(--radius-control)] border border-border-default bg-control-bg/50 px-3 text-xs font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary data-[active=true]:border-border-focus/40 data-[active=true]:bg-surface-selection data-[active=true]:text-ink-primary aria-expanded:border-border-focus/40 aria-expanded:bg-surface-selection aria-expanded:text-ink-primary`}
                      size="sm"
                      variant="ghost"
                      data-active={activeFilters > 0 || undefined}
                      aria-label={uiText('Filters')}
                      aria-expanded={filtersOpen}
                      aria-controls="pr-list-filters"
                      onClick={() => setFiltersOpen((value) => !value)}
                    >
                      <SlidersHorizontal className="size-3.5" />
                      <span>{uiText('Filters')}</span>
                      {!!(drawerActiveFilters || activeFilters) && (
                        <span
                          className={`studio-list-filter-count ${
                            !filtersOpen && drawerActiveFilters > 0
                              ? 'rounded-full bg-primary/15 px-1.5 font-semibold text-primary'
                              : ''
                          }`}
                          title={
                            drawerActiveFilters > 0
                              ? `${drawerActiveFilters} active drawer ${drawerActiveFilters === 1 ? 'filter' : 'filters'}`
                              : `${activeFilters} active ${activeFilters === 1 ? 'filter' : 'filters'}`
                          }
                        >
                          {drawerActiveFilters || activeFilters}
                        </span>
                      )}
                    </Button>
                  </div>
                  {(activeAuthorFilter || (!filtersOpen && drawerActiveFilters > 0)) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-micro">
                      {activeAuthorFilter && (
                        <button
                          type="button"
                          aria-label={`Remove author filter @${activeAuthorFilter}`}
                          className="inline-flex items-center gap-1 rounded-full border border-border-focus/40 bg-surface-selection px-2 py-0.5 font-medium text-ink-primary hover:bg-control-hover"
                          onClick={() => {
                            setMarked([])
                            setSearch((current) => toggleAuthorFilter(current, activeAuthorFilter))
                          }}
                        >
                          <span>author:@{activeAuthorFilter}</span>
                          <X aria-hidden="true" className="size-3" />
                        </button>
                      )}
                      {!filtersOpen && drawerActiveFilters > 0 && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-ink-secondary hover:text-ink-primary"
                          onClick={() => {
                            setMarked([])
                            setRepository('')
                            setState('open')
                            setSort('updated')
                            setDraft('all')
                            setPullLabels([])
                            setAttention(false)
                            updateAppPreferences({ pullProjectVisibility: {} })
                          }}
                        >
                          <span>
                            {drawerActiveFilters} {drawerActiveFilters === 1 ? 'filter' : 'filters'}{' '}
                            active · Reset
                          </span>
                          <X aria-hidden="true" className="size-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto [scrollbar-width:none]"
                      aria-label="Personal pull request filters"
                    >
                      {(
                        [
                          { id: 'all', label: 'All PRs', count: filteredPulls.length },
                          {
                            id: 'authored',
                            label: 'Authored by me',
                            count: filteredPulls.filter((pull) => pull.viewerIsAuthor).length,
                          },
                          {
                            id: 'review',
                            label: 'Review requests',
                            count: filteredPulls.filter((pull) => pull.viewerReviewRequested)
                              .length,
                          },
                          {
                            id: 'assigned',
                            label: 'Assigned to me',
                            count: filteredPulls.filter((pull) => pull.viewerIsAssigned).length,
                          },
                          {
                            id: 'involved',
                            label: 'Involves me',
                            count: filteredPulls.filter((pull) => pull.viewerIsInvolved).length,
                          },
                        ] as const
                      ).map((item) => (
                        <ToggleButton
                          key={item.id}
                          size="sm"
                          variant="ghost"
                          aria-label={item.label}
                          pressed={personal === item.id}
                          className="studio-list-quick-filter h-7 shrink-0 px-2.5"
                          onPressedChange={() => {
                            setPersonal(item.id)
                            setMarked([])
                          }}
                        >
                          {item.label}
                          <span aria-hidden className="studio-list-filter-count">
                            {item.count}
                          </span>
                        </ToggleButton>
                      ))}
                      {(
                        [
                          {
                            id: 'ready-to-merge',
                            label: 'Ready to merge',
                            count: filteredPulls.filter((pull) =>
                              pullMatchesQuickPreset(pull, 'ready-to-merge'),
                            ).length,
                          },
                          {
                            id: 'needs-re-review',
                            label: 'Needs re-review',
                            count: filteredPulls.filter((pull) =>
                              pullMatchesQuickPreset(pull, 'needs-re-review'),
                            ).length,
                          },
                        ] as const
                      ).map((item) => (
                        <ToggleButton
                          key={item.id}
                          size="sm"
                          variant="ghost"
                          aria-label={item.label}
                          pressed={preset === item.id}
                          className="studio-list-quick-filter h-7 shrink-0 px-2.5"
                          onPressedChange={() => {
                            setPreset((current) => (current === item.id ? 'all' : item.id))
                            setMarked([])
                          }}
                        >
                          {item.label}
                          <span aria-hidden className="studio-list-filter-count">
                            {item.count}
                          </span>
                        </ToggleButton>
                      ))}
                    </div>
                    <SavedFilterViews
                      kind="pulls"
                      scope={savedFilterScope(
                        runtimes.map(({ profile }) =>
                          JSON.stringify([profile.id, profile.connection]),
                        ),
                      )}
                      sources={sources.map((source) => ({
                        key: source.key,
                        identity: source.scope,
                      }))}
                      requestedId={entityId}
                      value={{
                        source: repositoryId,
                        state,
                        search,
                        draft,
                        attention,
                        sort,
                        personal,
                        pullLabels,
                      }}
                      onApply={(value) => {
                        setRepository(value.source)
                        setState(value.state)
                        setSearch(value.search)
                        setDraft(value.draft ?? 'all')
                        setPullLabels(savedPullLabels(value))
                        setAttention(value.attention ?? false)
                        setSort(value.sort)
                        setPersonal(value.personal ?? 'all')
                        setMarked([])
                      }}
                    />
                  </div>
                  <div
                    id="pr-list-filters"
                    hidden={!filtersOpen}
                    className="space-y-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <ChoicePicker
                        aria-label="PR repository"
                        className={selectStyle}
                        value={repositoryId}
                        onValueChange={(selection) => {
                          setMarked([])
                          void (chooseReader?.(selection) ?? Promise.resolve())
                            .then(() => {
                              setRepository(selection)
                              setSelected(null)
                            })
                            .catch((cause: unknown) =>
                              setOpenError(cause instanceof Error ? cause.message : String(cause)),
                            )
                        }}
                      >
                        <option value="">All repositories</option>
                        {sources.map((source) => (
                          <option key={source.key} value={source.key}>
                            {source.repository.name} · {source.runtimeName}
                          </option>
                        ))}
                      </ChoicePicker>
                      <ChoicePicker
                        aria-label="PR state"
                        className={selectStyle}
                        value={state}
                        onValueChange={(selection) => {
                          setMarked([])
                          setState(selection)
                          setSelected(null)
                        }}
                      >
                        {['open', 'closed', 'merged', 'all'].map((value) => (
                          <option key={value} value={value}>
                            {value === 'all'
                              ? 'All states'
                              : value.charAt(0).toUpperCase() + value.slice(1)}
                          </option>
                        ))}
                      </ChoicePicker>
                      <ChoicePicker
                        aria-label="PR draft status"
                        className={selectStyle}
                        value={draft}
                        onValueChange={(selection) => {
                          setMarked([])
                          setDraft(selection)
                        }}
                      >
                        <option value="all">Draft + ready</option>
                        <option value="draft">Drafts</option>
                        <option value="ready">Ready</option>
                      </ChoicePicker>
                      <ChoicePicker
                        aria-label="PR sort"
                        className={selectStyle}
                        value={sort}
                        onValueChange={setSort}
                      >
                        <option value="attention">Attention first</option>
                        <option value="updated">Recently updated</option>
                      </ChoicePicker>
                      <ChoicePicker
                        aria-label={uiText('Add label')}
                        className={selectStyle}
                        value=""
                        disabled={!labelChoices.some(({ selected }) => !selected)}
                        onValueChange={(value) => setLabels([...pullLabels, value])}
                      >
                        <option value="" disabled>
                          {uiText('Add label')}
                        </option>
                        {labelChoices
                          .filter(({ selected }) => !selected)
                          .map(({ name, count }) => (
                            <option key={name} value={name}>
                              {name} ({count})
                            </option>
                          ))}
                      </ChoicePicker>
                      <ToggleButton
                        size="sm"
                        variant="ghost"
                        className="studio-list-quick-filter border border-border-default bg-surface-l2/80"
                        pressed={attention}
                        title="Your review requests, blocked PRs, and your approved PRs with passing checks"
                        onPressedChange={() => {
                          setMarked([])
                          setAttention((value) => !value)
                        }}
                      >
                        Needs attention
                      </ToggleButton>
                      {!!activeFilters && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setMarked([])
                            setSearch('')
                            setRepository('')
                            setState('open')
                            setSort('updated')
                            setDraft('all')
                            setPullLabels([])
                            setAttention(false)
                            setPreset('all')
                          }}
                        >
                          {uiText('Clear filters')}
                        </Button>
                      )}
                    </div>
                    {pullLabels.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {labelChoices
                          .filter(({ selected }) => selected)
                          .map(({ name, count, color }) => (
                            <Button
                              key={name}
                              type="button"
                              size="sm"
                              variant="outline"
                              aria-label={uiText('Remove {value0}', { value0: name })}
                              className="h-7 min-w-0 max-w-full rounded-[var(--radius-control)]"
                              onClick={() => setLabels(removePullLabel(pullLabels, name))}
                            >
                              {color && (
                                <span
                                  className="size-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: color }}
                                />
                              )}
                              <span className="truncate">
                                {name} ({count})
                              </span>
                              <X aria-hidden="true" />
                            </Button>
                          ))}
                        <Button size="sm" variant="ghost" onClick={() => setLabels([])}>
                          {uiText('Clear labels')}
                        </Button>
                      </div>
                    )}
                    {!!pulls.length && (
                      <div
                        className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border-hairline pt-2.5 text-xs text-ink-secondary"
                        aria-label="Visible pull request summary"
                      >
                        <span>
                          <strong className="font-medium text-ink-primary">
                            {pulls.filter(pullNeedsAttention).length}
                          </strong>{' '}
                          need attention
                        </span>
                        <span>
                          <strong className="font-medium text-ink-primary">
                            {pulls.filter((pull) => pull.state === 'open' && pull.draft).length}
                          </strong>{' '}
                          drafts
                        </span>
                        <span>
                          <strong className="font-medium text-ink-primary">
                            {
                              pulls.filter(
                                (pull) => pull.state === 'open' && pull.viewerReviewRequested,
                              ).length
                            }
                          </strong>{' '}
                          awaiting your review
                        </span>
                        <span className="text-ink-tertiary">In loaded, filtered results</span>
                      </div>
                    )}
                    <fieldset className="space-y-2 border-t border-border-hairline pt-3 text-xs">
                      <legend className="pt-1 font-medium text-ink-primary">
                        Projects in overview
                      </legend>
                      <p className="text-ink-tertiary">
                        Choose which PRs appear for each project on this device. My PRs uses the
                        project account. Hidden projects remain available in the repository picker.
                      </p>
                      <div className="grid gap-2 @2xl/pr-list:grid-cols-2">
                        {sources.map((source) => {
                          const key = pullRepositoryKey(source.repository, source.key)
                          return (
                            <label
                              key={source.key}
                              className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/60 px-2.5 py-1.5"
                            >
                              <span className="min-w-0 flex-1 truncate text-ink-secondary">
                                {source.repository.name} · {source.runtimeName}
                              </span>
                              <ChoicePicker
                                aria-label={`PR visibility for ${source.repository.name} · ${source.runtimeName}`}
                                className="h-7 w-auto max-w-32 rounded-[var(--radius-sm)] border border-border-default bg-surface-l3 px-2 text-xs text-ink-primary"
                                value={pullProjectVisibility[key] ?? 'all'}
                                onValueChange={(value) => {
                                  if (value !== 'all' && value !== 'mine' && value !== 'hidden')
                                    return
                                  setMarked([])
                                  updateAppPreferences({
                                    pullProjectVisibility: {
                                      ...pullProjectVisibility,
                                      [key]: value,
                                    },
                                  })
                                }}
                              >
                                <option value="all">All PRs</option>
                                <option value="mine">My PRs</option>
                                <option value="hidden">Hidden</option>
                              </ChoicePicker>
                            </label>
                          )
                        })}
                      </div>
                      {Object.values(pullProjectVisibility).some((value) => value !== 'all') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="self-start"
                          onClick={() => {
                            setMarked([])
                            updateAppPreferences({ pullProjectVisibility: {} })
                          }}
                        >
                          Show all projects
                        </Button>
                      )}
                    </fieldset>
                  </div>
                </div>
              </div>
              <div
                aria-label="Pull request rows"
                ref={list}
                onScroll={(event) => {
                  if (event.currentTarget.clientHeight)
                    listScrollCache.write(listScrollKey, event.currentTarget.scrollTop)
                }}
                className={`relative min-h-0 flex-1 overflow-y-auto overscroll-contain ${hasDetail ? 'p-2' : 'px-4 pb-6 pt-1 sm:px-5'}`}
              >
                <div className={containerClass}>
                  {filtersOpen && personal !== 'all' && (
                    <p className="mb-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3/60 px-3 py-2 text-xs text-ink-secondary">
                      Personal filters use each computer’s connected forge account. Involves me
                      includes authorship, assignment and review participation where reported.
                      Bitbucket and Azure DevOps use reviewers rather than PR assignees.
                    </p>
                  )}
                  {!!unknownRelationships && (
                    <p
                      role="status"
                      className="mb-3 rounded-[var(--radius-control)] border border-status-warning/25 bg-status-warning/10 px-3 py-2 text-xs text-status-warning"
                    >
                      Personal relationship data is unavailable for {unknownRelationships} loaded
                      PRs. Choose All PRs to see these results.
                    </p>
                  )}
                  {!!failedPages.length && (
                    <details className="group mb-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3/70 px-3 py-2 text-xs text-ink-secondary">
                      <summary className="flex cursor-pointer list-none select-none items-center gap-1.5 font-medium hover:text-ink-primary [&::-webkit-details-marker]:hidden">
                        <ChevronRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-tertiary motion-safe:transition-transform group-open:rotate-90"
                        />
                        <span>Sources · {failedPages.length} pending</span>
                      </summary>
                      <div className="mt-2.5 space-y-2">
                        {failedPages.map((page) => (
                          <div
                            key={page.source.key}
                            className="space-y-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/80 p-3"
                          >
                            <p
                              role="alert"
                              className="break-words text-xs text-destructive [overflow-wrap:anywhere]"
                            >
                              {page.source.repository.name} · {page.source.runtimeName}:{' '}
                              {page.error}
                            </p>
                            {!sources.some(
                              (source) => source.key === page.reader.key && source.connected,
                            ) && (
                              <p className="text-xs text-muted-foreground">
                                Reconnect this source to retry.
                              </p>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="max-w-full"
                              disabled={
                                busy ||
                                !sources.some(
                                  (source) => source.key === page.reader.key && source.connected,
                                )
                              }
                              onClick={refresh}
                            >
                              <span className="min-w-0 truncate">
                                Retry · {page.source.repository.name} · {page.source.runtimeName}
                              </span>
                            </Button>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                  {!busy && (connected || unavailable) && !pulls.length && (
                    <p className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-4 py-8 text-center text-xs text-ink-secondary">
                      {unavailable
                        ? 'Waiting for project sources.'
                        : failedPages.length
                          ? 'No matching PRs in available results.'
                          : 'No matching PRs in loaded results.'}
                      {!sources.length ? ' Add a project from the Projects menu in Tasks.' : ''}
                    </p>
                  )}
                  {!!marked.length && (
                    <div className="sticky top-0 z-10 mb-2 flex items-center justify-between rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-3 py-1.5 text-xs">
                      <span className="font-medium text-ink-primary">
                        {marked.length} PRs selected
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => setMarked([])}>
                        {uiText('Clear selection')}
                      </Button>
                    </div>
                  )}
                  {!!pulls.length && (
                    <div
                      className={hasDetail ? 'space-y-1.5' : 'space-y-3'}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return
                        const target = event.target as HTMLElement | null
                        if (
                          target &&
                          (target.tagName === 'INPUT' ||
                            target.tagName === 'TEXTAREA' ||
                            target.tagName === 'SELECT' ||
                            target.isContentEditable)
                        ) {
                          return
                        }
                        if (event.key === 'Escape' && marked.length) {
                          event.preventDefault()
                          setMarked([])
                          return
                        }
                        if (event.metaKey || event.ctrlKey || event.altKey) return
                        const rows = [
                          ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                            'button.studio-pr-row-trigger',
                          ),
                        ]
                        if (!rows.length) return
                        const activeButton = target?.closest<HTMLButtonElement>(
                          'button.studio-pr-row-trigger',
                        )
                        const currentIndex = activeButton ? rows.indexOf(activeButton) : -1
                        if (event.key === 'j' || event.key === 'k') {
                          event.preventDefault()
                          const delta = event.key === 'j' ? 1 : -1
                          const nextIndex =
                            currentIndex < 0
                              ? event.key === 'j'
                                ? 0
                                : rows.length - 1
                              : Math.max(0, Math.min(rows.length - 1, currentIndex + delta))
                          rows[nextIndex]?.focus()
                          return
                        }
                        if (event.key === 'x' && currentIndex >= 0) {
                          const pull = visibleOrderedPulls[currentIndex]
                          if (!pull) return
                          event.preventDefault()
                          const key = rowKey(pull)
                          setMarked((current) =>
                            current.includes(key)
                              ? current.filter((item) => item !== key)
                              : [...current, key],
                          )
                          selectionAnchor.current = key
                          return
                        }
                        if (event.key === 'Enter' && currentIndex >= 0 && !activeButton) {
                          const pull = visibleOrderedPulls[currentIndex]
                          if (!pull) return
                          event.preventDefault()
                          open(pull.source, pull.number)
                        }
                      }}
                    >
                      {pullSections.map((section) => {
                        const collapsed = collapsedPullSectionSet.has(section.id)
                        return (
                          <details
                            key={section.id}
                            className="group studio-list-section studio-pull-section"
                            data-section={section.id}
                            data-section-status={section.status}
                            open={!collapsed}
                          >
                            <summary
                              className="studio-list-section-header"
                              onClick={(event) => {
                                event.preventDefault()
                                togglePullSection(section.id)
                              }}
                            >
                              <ChevronDown
                                size={11}
                                className="studio-list-section-chevron"
                                aria-hidden="true"
                              />
                              {section.isPinnedSection ? (
                                <Pin
                                  size={11}
                                  className="shrink-0 text-primary"
                                  aria-hidden="true"
                                />
                              ) : (
                                <span className="studio-thread-section-dot" aria-hidden="true" />
                              )}
                              <span className="min-w-0 truncate">{uiText(section.name)}</span>
                              <span className="tabular-nums opacity-60">
                                {section.items.length}
                              </span>
                            </summary>
                            {!collapsed && (
                              <div
                                className={
                                  hasDetail
                                    ? 'space-y-0.5 pt-1'
                                    : 'mt-1 divide-y divide-border-hairline border-y border-border-hairline'
                                }
                              >
                                {section.items.map((p) => (
                                  <PullRow
                                    key={JSON.stringify([p.source.key, p.number])}
                                    pull={p}
                                    compact={hasDetail}
                                    pinned={pinnedPullSet.has(p.url)}
                                    onTogglePin={() => togglePinPull(p.url)}
                                    repository={`${p.repositoryName} · ${p.source.runtimeName}${p.source.connected ? '' : ' · Offline'}`}
                                    selected={
                                      marked.includes(rowKey(p)) ||
                                      (selected?.source.key === p.source.key &&
                                        selected.number === p.number)
                                    }
                                    onAddToThread={() => addSelection(p)}
                                    onFilterAuthor={(author) => {
                                      setMarked([])
                                      setSearch((current) => toggleAuthorFilter(current, author))
                                    }}
                                    selectionCount={marked.includes(rowKey(p)) ? marked.length : 1}
                                    onClick={(event) => selectRow(p, event)}
                                    onSelect={() => open(p.source, p.number)}
                                    showReviewActionColumn={
                                      requestedReviews.size > 0 || hasFailedChecks
                                    }
                                    onReviewChanges={
                                      requestedReviews.has(rowKey(p))
                                        ? () =>
                                            open(p.source, p.number, undefined, false, {
                                              tab: 'changes',
                                            })
                                        : undefined
                                    }
                                    onFailedChecks={
                                      pullChecks(p).tone === 'danger'
                                        ? () =>
                                            open(p.source, p.number, undefined, false, {
                                              tab: 'checks',
                                            })
                                        : undefined
                                    }
                                    onOpenAgentReview={
                                      runtimes.some(
                                        (runtime) =>
                                          runtime.profile.id === p.source.runtimeId &&
                                          runtime.codeReviewsEnabled,
                                      )
                                        ? (intent) =>
                                            open(p.source, p.number, undefined, false, {
                                              tab: 'review',
                                              intent,
                                            })
                                        : undefined
                                    }
                                    onIntent={(resting) =>
                                      intent(
                                        resting ? { source: p.source, number: p.number } : null,
                                      )
                                    }
                                  />
                                ))}
                              </div>
                            )}
                          </details>
                        )
                      })}
                      {prefetch}
                    </div>
                  )}
                  {!pulls.length && prefetch}
                  {pages.map((page) => (
                    <div key={page.source.key} className="mt-3 flex flex-wrap items-center gap-2">
                      {page.paginationNotice && (
                        <p className="text-xs text-ink-tertiary">
                          {page.source.repository.name} · {page.paginationNotice}
                        </p>
                      )}
                      {page.hasMore && !page.error && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="max-w-full"
                          disabled={busy || !page.reader.connected}
                          onClick={() => void more(page.source.key)}
                        >
                          <span className="min-w-0 truncate">
                            Load more · {page.source.repository.name} · {page.source.runtimeName}
                          </span>
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <p
                role="status"
                className={`shrink-0 border-t border-border-hairline bg-surface-l2/80 text-xs text-ink-secondary empty:hidden ${hasDetail ? 'px-3 py-1.5' : 'px-4 py-1.5 sm:px-5'}`}
              >
                {statusMessage && (
                  <span className={`${containerClass} block`}>{statusMessage}</span>
                )}
              </p>
            </div>
          </div>
        </nav>
        {hasDetail && (
          <div
            className="studio-detail-transition flex min-h-0 min-w-0 flex-1 flex-col"
            style={detailStyle}
          >
            {urlSelection && detailTarget && urlRuntimeId ? (
              <WorkspaceRuntimeScope runtimeId={urlRuntimeId}>
                <UrlPullDetail
                  key={JSON.stringify([urlRuntimeId, detailTarget.url, pullTarget?.connectionId])}
                  target={{
                    runtimeId: urlRuntimeId,
                    number: detailTarget.number,
                    url: detailTarget.url,
                    tab: pullTarget?.tab ?? detailTarget.tab,
                    fragment: pullTarget?.fragment ?? detailTarget.fragment,
                    connectionId: pullTarget?.connectionId,
                  }}
                  onBack={back}
                />
              </WorkspaceRuntimeScope>
            ) : selected && selectedSource ? (
              <WorkspaceRuntimeScope runtimeId={selectedSource.runtimeId}>
                <PullDetail
                  key={JSON.stringify([
                    selectedSource.scope,
                    selectedSource.repository.id,
                    selected.number,
                  ])}
                  repositoryId={selectedSource.repository.id}
                  number={selected.number}
                  connectionId={pullTarget?.connectionId}
                  initialTab={
                    reviewSelection?.key === JSON.stringify([selectedSource.scope, selected.number])
                      ? 'review'
                      : (pullTarget?.tab ??
                        (detailTarget && (detailTarget.tab !== 'overview' || detailTarget.fragment)
                          ? detailTarget.tab
                          : undefined))
                  }
                  initialArtifactNumber={pullTarget?.artifactNumber ?? detailTarget?.artifactNumber}
                  configureInitialReview={
                    reviewSelection?.key ===
                      JSON.stringify([selectedSource.scope, selected.number]) &&
                    reviewSelection.intent === 'configure'
                  }
                  initialReviewRun={
                    reviewSelection?.key === JSON.stringify([selectedSource.scope, selected.number])
                      ? reviewSelection.claim
                      : undefined
                  }
                  onInitialReviewOpened={() => setReviewSelection(null)}
                  initialFragment={pullTarget?.fragment ?? detailTarget?.fragment}
                  onBack={back}
                  onChanged={refresh}
                  onTabChange={(tab) =>
                    host.navigate(
                      {
                        viewId: 'pulls',
                        entityId: selectedNavigation ?? undefined,
                        pullTarget: {
                          runtimeId: selectedSource.runtimeId,
                          repositoryId: selectedSource.repository.id,
                          number: selected.number,
                          connectionId: pullTarget?.connectionId,
                          url: selectedNavigation ?? undefined,
                          tab,
                          fragment: detailTarget?.fragment,
                        },
                      },
                      { replace: true },
                    )
                  }
                  onSelect={(next) => open(selectedSource, next)}
                />
              </WorkspaceRuntimeScope>
            ) : selected ? (
              <div className="p-5 text-sm">
                <p>This project connection changed. Open the PR again from the list.</p>
                <Button variant="ghost" onClick={back}>
                  Back to PRs
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
      {linkChoices && (
        <SourcePicker
          title="Choose the PR account and computer"
          sources={linkChoices}
          onClose={back}
          onSelect={(source) => {
            const target = parseTarget(entityId ?? '')
            if (target) open(source, target.number, target.navigationUrl, true)
          }}
        />
      )}
      {chooseRuntime && (
        <SourcePicker
          title="Choose the PR computer"
          sources={runtimes.map((entry) => ({
            key: entry.profile.id,
            runtimeId: entry.profile.id,
            runtimeName: entry.profile.name,
            name: 'Pull request',
            connected: entry.connected,
          }))}
          onClose={back}
          onSelect={(source) => {
            const target = parseTarget(urlSelection ?? '')
            if (!target) return
            setChooseRuntime(false)
            host.navigate({
              viewId: 'pulls',
              entityId: target.navigationUrl,
              pullTarget: {
                runtimeId: source.runtimeId,
                number: target.number,
                url: target.navigationUrl,
                tab: target.tab,
                fragment: target.fragment,
              },
            })
          }}
        />
      )}
      {adding && <AddPullsToThread pulls={adding} onClose={() => setAdding(null)} />}
      {picking && (
        <SourcePicker
          title={picking === 'create' ? 'Create pull request' : 'Source control connections'}
          sources={sources}
          onClose={() => setPicking(null)}
          onSelect={(source) => {
            if (picking === 'create') setCreating(source)
            else setConnections(source)
            setPicking(null)
          }}
        />
      )}
      {connections &&
        sources.some(
          (source) => source.key === connections.key && source.scope === connections.scope,
        ) && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setConnections(null)
            }}
          >
            <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
              <WorkspaceRuntimeScope runtimeId={connections.runtimeId}>
                <DialogHeader className="shrink-0">
                  <DialogTitle>Source control · {connections.runtimeName}</DialogTitle>
                  <DialogDescription>
                    {connections.repository.name} · Accounts on this computer.
                  </DialogDescription>
                </DialogHeader>
                <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                  <ForgeConnections repositoryId={connections.repository.id} onChange={refresh} />
                </div>
              </WorkspaceRuntimeScope>
            </DialogContent>
          </Dialog>
        )}
      {creatingSource && (
        <WorkspaceRuntimeScope runtimeId={creatingSource.runtimeId}>
          <CreatePull
            key={creatingSource.scope}
            initialRepositoryId={creatingSource.repository.id}
            onClose={() => setCreating(null)}
            onCreated={(repositoryId, number) => {
              const source = sources.find(
                (source) =>
                  source.runtimeId === creatingSource.runtimeId &&
                  source.repository.id === repositoryId,
              )
              if (source) open(source, number)
              setState('open')
              refresh()
            }}
          />
        </WorkspaceRuntimeScope>
      )}
    </section>
  )
}

function UrlPullDetail({ target, onBack }: { target: StudioPullTarget; onBack: () => void }) {
  const { snapshot } = useWorkspace()
  const { connections } = useForgeConnections()
  const host = useStudioHost()
  const url = target.url ?? ''
  const matching = matchingUrlPullConnections(url, connections, {
    includeDefaultGithubCli: snapshot?.defaultGithubCliBindingSupported === true,
    selectedConnectionId: target.connectionId,
  })
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {matching.length > 1 && (
        <div className="border-b p-3">
          <ChoicePicker
            aria-label="PR account"
            value={target.connectionId ?? ''}
            onValueChange={(connectionId) =>
              host.navigate({
                viewId: 'pulls',
                entityId: url,
                pullTarget: { ...target, connectionId: connectionId || undefined },
              })
            }
          >
            <option value="">Choose an account…</option>
            {matching.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name}
              </option>
            ))}
          </ChoicePicker>
        </div>
      )}
      <PullDetail
        repositoryId={url}
        number={target.number}
        connectionId={target.connectionId}
        initialTab={target.tab}
        initialArtifactNumber={target.artifactNumber}
        initialFragment={target.fragment}
        onBack={onBack}
        onChanged={() => {}}
        onTabChange={(tab) =>
          host.navigate(
            { viewId: 'pulls', entityId: url, pullTarget: { ...target, tab } },
            { replace: true },
          )
        }
      />
    </div>
  )
}
