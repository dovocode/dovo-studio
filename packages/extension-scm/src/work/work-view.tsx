import { LinearIssuesDialog } from './linear-issues'
import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { savedFilterScope } from '@dovo/protocol'
import { SavedFilterViews } from '../saved-filter-views'
import { useDetailTransition } from '@dovo/studio-ui/detail-transition'
import { SearchField } from '@dovo/studio-ui/search-field'
import {
  pipelineSignal,
  pipelineStatusSummary,
  hasJiraIssueFilters,
  jiraIssueOrder,
  type ForgeWorkOptions,
  type JiraIssueFilters,
} from '@dovo/protocol'
import { JiraToolbar } from './jira-toolbar'
import {
  EmptyState,
  PageHeader,
  SidebarHeader,
  useLeftSidebar,
  useSidebarKeyboard,
} from '@dovo/studio-ui'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  ArrowLeft,
  CircleDot,
  CircleCheck,
  FolderGit2,
  GitBranch,
  ListTodo,
  Monitor,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Plus,
  AlertCircle,
  User,
} from 'lucide-react'
import {
  useStudioHost,
  WorkspaceRuntimeScope,
  decodeWorkTarget,
  repositorySourceKey,
  issueLabel,
  forgeLabels,
  formatDateTime,
  matchesWorkItem,
  type RuntimeOverview,
  type StudioViewProps,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button, ChoicePicker, useCompactLayout } from '@dovo/studio-ui'
import { JiraSourcesDialog } from '../connections/jira-binding'
import {
  useIssueSources,
  jiraSourceKey,
  matchesWorkSource,
  workRemoteKey,
  type WorkSource,
} from './work-sources'
import { PipelineState } from './pipeline-state'
import { WorkContent } from './content'
import { WorkForm } from './work-form'
import { SourcePicker } from '../connections/source-picker'
import { useWorkSources } from './use-work-sources'
import { JiraIssueList, jiraIssueRowKey } from './jira-issue-list'
import { issuePriorityPillClass, issueTypePillClass } from './issue-badges'
import { readPersistedWorkPreferences, writePersistedWorkPreferences } from './work-refinements'
type WorkPreferences = {
  project: string
  search: string
  state: string
  jiraFilters: JiraIssueFilters
  jiraLayout: 'list' | 'board'
  sort: string
  linked: string
  selection?: { key: string; scope: string; id: string; url?: string }
}
const retained = new Map<string, WorkPreferences>()

type Mode = 'issues' | 'pipelines'
export default function IssuesView({ entityId }: StudioViewProps) {
  return <WorkView mode="issues" sourceKind="issues" entityId={entityId} />
}
export function JiraView({ entityId }: StudioViewProps) {
  return <WorkView mode="issues" sourceKind="jira" entityId={entityId} />
}
export function PipelinesView({ entityId }: StudioViewProps) {
  return <WorkView mode="pipelines" entityId={entityId} />
}
const selectWorkRequest = (store: WorkspaceContextValue) => store.request

type WorkViewRuntimeSlice = {
  activeRuntimeId: string | null
  profilesKey: string
  savedScope: string
  linearSources: RuntimeOverview[]
}

const selectWorkViewRuntime = (store: WorkspaceContextValue): WorkViewRuntimeSlice => {
  const runtimes = store.runtimes ?? []
  return {
    activeRuntimeId: store.activeRuntimeId,
    profilesKey: JSON.stringify(runtimes.map(({ profile }) => [profile.id, profile.connection])),
    savedScope: savedFilterScope(
      runtimes.map(({ profile }) => JSON.stringify([profile.id, profile.connection])),
    ),
    linearSources: runtimes.filter((entry) => entry.snapshot?.linearIssuesSupported),
  }
}

const sameLinearOverview = (a: RuntimeOverview, b: RuntimeOverview) =>
  a === b ||
  (a.profile === b.profile &&
    a.connected === b.connected &&
    a.snapshot?.runtimeId === b.snapshot?.runtimeId &&
    a.snapshot?.linearIssuesSupported === b.snapshot?.linearIssuesSupported &&
    a.snapshot?.linearIssueActionsSupported === b.snapshot?.linearIssueActionsSupported &&
    a.snapshot?.linearConnections === b.snapshot?.linearConnections &&
    a.snapshot?.linearKeySource === b.snapshot?.linearKeySource &&
    a.snapshot?.workspace.repositories === b.snapshot?.workspace.repositories)

const sameWorkViewRuntime = (a: WorkViewRuntimeSlice, b: WorkViewRuntimeSlice) =>
  a.activeRuntimeId === b.activeRuntimeId &&
  a.profilesKey === b.profilesKey &&
  a.savedScope === b.savedScope &&
  a.linearSources.length === b.linearSources.length &&
  a.linearSources.every((entry, index) => sameLinearOverview(entry, b.linearSources[index]!))

function WorkView({
  mode,
  sourceKind = 'issues',
  entityId,
}: {
  mode: Mode
  sourceKind?: 'issues' | 'jira'
  entityId?: string
}) {
  const uiText = useInterfaceText()

  const { activeRuntimeId, profilesKey, savedScope, linearSources } = useSelectedWorkspace(
    selectWorkViewRuntime,
    sameWorkViewRuntime,
  )
  const [showLinear, setShowLinear] = useApplicationState(false)
  const host = useStudioHost()
  const { transition, style: detailStyle } = useDetailTransition()
  const [sidebarVisible] = useLeftSidebar()

  const isJira = mode === 'issues' && sourceKind === 'jira'
  const compact = useCompactLayout()
  const preferenceKey = JSON.stringify([mode, sourceKind, profilesKey])
  function safeLocalStorage(): Storage | null {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
      return null
    }
  }

  const [preferences, setPreferences] = useApplicationState<WorkPreferences>(() => {
    const inMemory = retained.get(preferenceKey)
    if (inMemory) return inMemory
    const persisted = readPersistedWorkPreferences(safeLocalStorage(), preferenceKey, {
      project: '',
      state: isJira ? 'open' : 'all',
      jiraLayout: 'list',
      sort: 'updated',
      linked: 'all',
    })
    return {
      ...persisted,
      search: '',
      jiraFilters: {},
    }
  })
  const { project, search, state, jiraFilters, jiraLayout, sort, linked } = preferences
  const setProject = (project: string) =>
    setPreferences((value) => ({
      ...value,
      project,
      jiraFilters:
        value.project === project
          ? value.jiraFilters
          : {
              ...value.jiraFilters,
              board: undefined,
              sprint: undefined,
              team: undefined,
              component: undefined,
              release: undefined,
            },
    }))
  const setSearch = (search: string) => setPreferences((value) => ({ ...value, search }))
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: '[data-work-item]',
    clearSearch: () => setSearch(''),
  })
  const setState = (state: string) => setPreferences((value) => ({ ...value, state }))
  const setJiraFilters = (jiraFilters: JiraIssueFilters) =>
    setPreferences((value) => ({ ...value, jiraFilters }))
  const setJiraLayout = (jiraLayout: 'list' | 'board') =>
    setPreferences((value) => ({ ...value, jiraLayout }))
  const setSort = (sort: string) => setPreferences((value) => ({ ...value, sort }))
  const setLinked = (linked: string) => setPreferences((value) => ({ ...value, linked }))
  const [filtersOpen, setFiltersOpen] = useApplicationState(false)
  const [query, setQuery] = useApplicationState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(mode === 'issues' ? search.trim() : ''), 300)
    return () => clearTimeout(timer)
  }, [mode, search])
  const readFilters = useMemo(
    () => ({ ...jiraFilters, orderBy: jiraIssueOrder(jiraLayout, sort) }),
    [jiraFilters, jiraLayout, sort],
  )
  const { sources, pages, busy, refresh, more, chooseReader } = useWorkSources(
    mode,
    query,
    sourceKind,
    project,
    isJira ? state : 'all',
    isJira ? readFilters : undefined,
  )
  const allSources = useIssueSources(mode === 'issues', false)
  const [selected, setSelected] = useApplicationState<{
    source: WorkSource
    id: string
    url?: string
  } | null>(() => {
    const saved = preferences.selection
    const source = allSources.find(
      (source) => source.key === saved?.key && source.scope === saved.scope,
    )
    return saved && source ? { source, id: saved.id, url: saved.url } : null
  })
  useEffect(() => {
    retained.delete(preferenceKey)
    retained.set(preferenceKey, {
      ...preferences,
      selection: selected
        ? {
            key: selected.source.key,
            scope: selected.source.scope,
            id: selected.id,
            url: selected.url,
          }
        : undefined,
    })
    writePersistedWorkPreferences(safeLocalStorage(), preferenceKey, {
      project: preferences.project,
      state: preferences.state,
      jiraLayout: preferences.jiraLayout,
      sort: preferences.sort,
      linked: preferences.linked,
    })
    while (retained.size > 16) {
      const oldest = retained.keys().next().value
      if (oldest === undefined) break
      retained.delete(oldest)
    }
  }, [preferenceKey, preferences, selected])
  const [picking, setPicking] = useApplicationState(false)
  const [creating, setCreating] = useApplicationState<{
    source: WorkSource
    options: ForgeWorkOptions
  } | null>(null)
  const [settings, setSettings] = useApplicationState(false)
  const [opening, setOpening] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const pending = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLElement>(null)
  const focusAfterClose = useRef<string | null>(null)
  const returnScroll = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (selected || !focusAfterClose.current) return
    const key = focusAfterClose.current
    focusAfterClose.current = null
    // The full-height narrow preview can clamp the hidden list's scroll position.
    if (compact && list.current && returnScroll.current !== null)
      list.current.scrollTop = returnScroll.current
    returnScroll.current = null
    const row = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>('[data-work-item]') ?? []),
    ].find((button) => button.dataset.workItem === key)
    ;(row ?? list.current)?.focus({ preventScroll: true })
  }, [selected, compact])
  useEffect(() => {
    if (compact && selected) preview.current?.focus()
  }, [isJira, compact, selected?.source.scope, selected?.id])
  useEffect(() => {
    if (isJira && list.current) list.current.scrollTop = 0
  }, [isJira, project, query, state, linked, sort, jiraFilters, jiraLayout])
  const lastTarget = useRef<string | undefined>(undefined)
  const selectedSource = allSources.find(
    (source) => source.key === selected?.source.key && source.scope === selected.source.scope,
  )
  const createPage = creating
  useEffect(() => {
    if (lastTarget.current === entityId) return
    const target = decodeWorkTarget(entityId)
    if (!target) {
      lastTarget.current = entityId
      return
    }
    const source = allSources.find(
      (source) =>
        source.key ===
        (target.jiraSourceId
          ? jiraSourceKey(target.runtimeId ?? activeRuntimeId ?? '', target.jiraSourceId)
          : repositorySourceKey(
              target.runtimeId ?? activeRuntimeId ?? '',
              target.repositoryId ?? '',
            )),
    )
    if (!source) {
      setSelected(null)
      setError('This item belongs to a computer or source that is no longer saved.')
      return
    }
    setError('')
    lastTarget.current = entityId
    setProject(source.key)
    setSearch(target.sha ?? '')
    setSelected(
      target.id
        ? {
            source,
            id: target.id,
            url: target.url,
          }
        : null,
    )
  }, [entityId, activeRuntimeId, allSources])
  const openContext = useRef('')
  openContext.current = JSON.stringify([entityId, project, search, state, linked, jiraFilters])
  const open = async (source: WorkSource, id: string, url: string) => {
    if (pending.current) return
    pending.current = true
    setOpening(true)
    setError('')
    const context = openContext.current
    returnScroll.current = compact ? (list.current?.scrollTop ?? null) : null
    try {
      if (context !== openContext.current) return
      // Only animate opening the detail pane from closed state; item-to-item switches update
      // immediately so ViewTransition never cross-fades through a blank frame.
      if (selected) setSelected({ source, id, url })
      else transition(() => setSelected({ source, id, url }))
    } catch (error) {
      setError(String(error))
    } finally {
      pending.current = false
      setOpening(false)
    }
  }
  const projectSource = sources.find((source) => source.key === project)
  const projectRemote = projectSource ? workRemoteKey(projectSource) : project
  const visiblePages = pages.filter((page) => matchesWorkSource(page.source, projectRemote))
  const matchingRows = visiblePages
    .flatMap((page) =>
      page.items.map((item) => ({
        source: page.source,
        item,
        stale: page.stale,
        cachedAt: page.cachedAt,
        provider: page.options?.provider,
        serverMatched: !!page.query && page.query === search.trim(),
      })),
    )
    .filter(
      ({ source, item, serverMatched }) =>
        (mode === 'pipelines' ||
          isJira ||
          state === 'all' ||
          ('state' in item && item.state === state)) &&
        (linked === 'all' ||
          (linked === 'unlinked'
            ? source.jira && !source.projectLinks?.[item.id]
            : source.repository || source.projectLinks?.[item.id])) &&
        (serverMatched ||
          matchesWorkItem(item, search) ||
          `${source.name} ${source.runtimeName}`.toLowerCase().includes(search.toLowerCase())),
    )
    .sort((a, b) =>
      sort === 'title'
        ? a.item.title.localeCompare(b.item.title)
        : sort === 'project'
          ? a.source.name.localeCompare(b.source.name) ||
            (isJira ? 0 : b.item.updatedAt.localeCompare(a.item.updatedAt))
          : !isJira && a.item.updatedAt && b.item.updatedAt
            ? b.item.updatedAt.localeCompare(a.item.updatedAt)
            : 0,
    )
  const rows =
    mode === 'pipelines' && state !== 'all'
      ? matchingRows.filter(
          ({ item }) =>
            'status' in item && pipelineSignal(item.status).label === pipelineSignal(state).label,
        )
      : matchingRows
  const pipelineStatuses = pipelineStatusSummary(
    matchingRows.flatMap(({ item }) => ('status' in item ? [item.status] : [])),
    state,
  )
  const observedStates = [
    ...new Set([
      ...visiblePages.flatMap((page) =>
        page.items.map((item) => ('state' in item ? item.state : item.status)),
      ),
      ...(state !== 'all' ? [state] : []),
    ]),
  ].sort()
  const states =
    mode === 'issues'
      ? [
          'open',
          'closed',
          ...observedStates.filter((value) => value !== 'open' && value !== 'closed'),
        ]
      : observedStates
  const canCreate = pages
    .filter(
      (page) =>
        page.source.connected &&
        !page.stale &&
        (mode === 'issues' ? page.options?.issues : page.options?.pipelineActions.includes('run')),
    )
    .map((page) => page.source)
  const chooseSource = async (action: 'create' | 'settings', target?: WorkSource) => {
    if (action === 'settings') {
      setSettings(true)
      return
    }
    const candidates = target
      ? [target]
      : canCreate.filter((source) => matchesWorkSource(source, projectRemote))
    if (candidates.length !== 1 || !candidates[0]?.connected) {
      setPicking(true)
      return
    }
    const source = candidates[0]
    if (pending.current) return
    pending.current = true
    setOpening(true)
    setError('')
    try {
      const page = pages.find(
        (page) => page.source.key === source.key && page.source.scope === source.scope,
      )
      if (page?.options && !page.optionsError) setCreating({ source, options: page.options })
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      pending.current = false
      setOpening(false)
    }
  }
  const visibleSources = sources.filter((source) => matchesWorkSource(source, projectRemote))
  const sourceProblems = visiblePages.filter(
    (page) =>
      page.error ||
      page.optionsError ||
      (mode === 'issues'
        ? !page.options?.issues && page.options?.issueNotice
        : !page.options?.pipelines && page.options?.pipelineNotice),
  )
  const defaultState = isJira ? 'open' : 'all'
  const hasFilters =
    !!search ||
    state !== defaultState ||
    linked !== 'all' ||
    !!project ||
    (isJira && hasJiraIssueFilters(jiraFilters))
  const secondaryFilters = Number(!!project) + Number(linked !== 'all') + Number(sort !== 'updated')
  const canCreateSelected = canCreate.some((source) => matchesWorkSource(source, projectRemote))
  const pipelineRunNotice =
    mode === 'pipelines' &&
    !canCreateSelected &&
    (!busy || visiblePages.some((page) => page.options))
      ? !visibleSources.length
        ? 'Connect a code project to run pipelines.'
        : !visibleSources.some((source) => source.connected)
          ? 'Reconnect a project’s computer to run pipelines.'
          : visiblePages.some((page) => page.error || page.optionsError || page.stale)
            ? 'Refresh the source connection to make pipeline actions available.'
            : 'These sources support viewing pipeline runs only.'
      : null
  const closePreview = async () => {
    if (entityId && (await host.goBack?.())) return
    transition(() => {
      if (selected) focusAfterClose.current = jiraIssueRowKey(selected.source, selected.id)
      setSelected(null)
      if (entityId) host.navigate({ viewId: isJira ? 'jira' : mode })
    }, 'close')
  }
  const selectedItem = selected
    ? pages
        .find(
          (page) =>
            page.source.key === selected.source.key && page.source.scope === selected.source.scope,
        )
        ?.items.find((item) => item.id === selected.id)
    : undefined
  const initialSelectedIssue = selectedItem && 'state' in selectedItem ? selectedItem : undefined
  const initialSelectedPipeline =
    selectedItem && 'status' in selectedItem ? selectedItem : undefined
  const detail = selected ? (
    selectedSource ? (
      <WorkspaceRuntimeScope runtimeId={selectedSource.runtimeId}>
        <ScopedWorkContent
          key={JSON.stringify([selectedSource.scope, selected.id, mode])}
          repositoryId={selectedSource.repository?.id}
          jiraSourceId={selectedSource.jira?.id}
          repositoryName={`${selectedSource.name} · ${selectedSource.runtimeName}`}
          collectionHeader={null}
          branch={selectedSource.repository?.branch ?? ''}
          initialSelected={selected.id}
          initialSourceURL={selected.url}
          initialIssue={initialSelectedIssue}
          initialPipeline={initialSelectedPipeline}
          mode={mode}
          pane
          connected={selectedSource.connected}
          onChanged={isJira ? refresh : undefined}
          onBack={closePreview}
        />
      </WorkspaceRuntimeScope>
    ) : (
      <div className="studio-page-pane p-5 text-sm">
        <p>This source connection changed. Open the item again from the list.</p>
        <Button variant="ghost" onClick={closePreview}>
          <ArrowLeft className="size-4" />
          {isJira ? 'Close preview' : `Back to ${mode}`}
        </Button>
      </div>
    )
  ) : null
  const containerClass = selected
    ? 'w-full'
    : isJira && jiraLayout === 'board'
      ? 'mx-auto w-full max-w-[96rem]'
      : 'mx-auto w-full max-w-6xl'
  const showHeaderLabels = !compact && !selected
  const statusText = opening
    ? 'Opening on its computer…'
    : busy
      ? `${visiblePages.some((page) => page.items.length) ? 'Updating' : 'Loading'} ${mode}…`
      : visiblePages.length && !visiblePages.some((page) => page.reader.connected)
        ? visiblePages.some((page) => page.items.length)
          ? 'Offline · showing saved results.'
          : `Connect to load ${mode}.`
        : ''
  const savedViewsControl =
    mode === 'issues' ? (
      <SavedFilterViews
        kind={isJira ? 'jira' : 'issues'}
        scope={savedScope}
        sources={sources.map((source) => ({ key: source.key, identity: source.scope }))}
        requestedId={entityId}
        value={{
          source: project,
          search,
          state,
          jiraFilters,
          layout: jiraLayout,
          sort,
          linked,
        }}
        onApply={(value) =>
          setPreferences((current) => ({
            ...current,
            project: value.source,
            search: value.search,
            state: value.state,
            jiraFilters: value.jiraFilters ?? {},
            jiraLayout: value.layout === 'board' ? 'board' : 'list',
            sort: value.sort,
            linked: value.linked ?? 'all',
          }))
        }
      />
    ) : null
  const filterSelectClass =
    'h-8 w-auto max-w-64 rounded-[var(--radius-control)] border border-border-default bg-surface-l2 px-2.5 text-xs text-ink-primary'
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1"
      onKeyDown={(event) => {
        if (
          !selected ||
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing
        )
          return
        if (
          event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]',
          )
        )
          return
        event.preventDefault()
        void closePreview()
      }}
    >
      <nav
        onKeyDown={(event) => {
          if (selected && event.key === 'Escape' && event.target !== searchRef.current) return
          onKeyDown(event)
        }}
        aria-label={`${isJira ? 'Jira' : mode} list`}
        className={`studio-navigation-sidebar ${selected && (compact || !sidebarVisible) ? 'hidden' : 'flex'} min-h-0 min-w-0 flex-col ${selected ? 'w-72 shrink-0 xl:w-80' : 'flex-1'}`}
      >
        <SidebarHeader enabled={!!selected} />
        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${selected ? 'studio-overview-pane studio-embedded-list' : 'studio-page-pane studio-page-surface'}`}
        >
          <div className="contents">
            <PageHeader
              embedded={!!selected}
              title={mode === 'issues' ? (sourceKind === 'jira' ? 'Jira' : 'Issues') : 'Pipelines'}
            >
              <Button
                size="icon"
                variant="ghost"
                aria-label={uiText('Refresh')}
                title={uiText('Refresh')}
                className="size-8"
                disabled={busy || !visiblePages.some((page) => page.reader.connected)}
                onClick={refresh}
              >
                <RefreshCw className={`size-3.5 ${busy ? 'animate-spin' : ''}`} />
              </Button>
              {mode === 'issues' && linearSources.length > 0 && (
                <Button
                  size={showHeaderLabels ? 'sm' : 'icon'}
                  variant="ghost"
                  className={showHeaderLabels ? 'h-8 gap-1.5 px-2.5 text-xs' : 'size-8'}
                  aria-label={uiText('Linear')}
                  title={uiText('Linear issues')}
                  onClick={() => setShowLinear(true)}
                >
                  <ListTodo aria-hidden="true" className="size-3.5" />
                  {showHeaderLabels && uiText('Linear')}
                </Button>
              )}
              {mode === 'issues' && (
                <Button
                  size={showHeaderLabels ? 'sm' : 'icon'}
                  variant="ghost"
                  className={showHeaderLabels ? 'h-8 gap-1.5 px-2.5 text-xs' : 'size-8'}
                  aria-label={uiText('Connections')}
                  title={uiText('Connections')}
                  disabled={opening}
                  onClick={() => void chooseSource('settings')}
                >
                  <Plug aria-hidden="true" className="size-3.5" />
                  {showHeaderLabels && uiText('Connections')}
                </Button>
              )}
              <Button
                size={mode === 'issues' ? (showHeaderLabels ? 'sm' : 'icon') : 'sm'}
                className={
                  mode === 'issues'
                    ? showHeaderLabels
                      ? 'h-8 gap-1.5 px-2.5 text-xs'
                      : 'size-8'
                    : undefined
                }
                disabled={opening || !canCreateSelected}
                aria-label={mode === 'issues' ? uiText('New issue') : undefined}
                title={mode === 'issues' ? uiText('New issue') : (pipelineRunNotice ?? undefined)}
                aria-describedby={pipelineRunNotice ? 'pipeline-run-notice' : undefined}
                onClick={() => void chooseSource('create')}
              >
                <Plus aria-hidden="true" className="size-3.5" />
                {mode === 'issues' && showHeaderLabels && uiText('New issue')}
                {mode === 'pipelines' && (
                  <span className={selected ? 'sr-only' : 'sr-only sm:not-sr-only'}>
                    Run pipeline
                  </span>
                )}
              </Button>
            </PageHeader>
            <div
              className={`shrink-0 ${selected ? 'border-b border-border-hairline px-2 py-1.5' : 'px-4 pb-2.5 pt-3 sm:px-5'}`}
            >
              <span className="sr-only">
                {rows.length === matchingRows.length
                  ? `${rows.length} loaded`
                  : `${rows.length} of ${matchingRows.length} loaded`}{' '}
                · {visibleSources.length} {visibleSources.length === 1 ? 'source' : 'sources'}
              </span>
              <div className={`${containerClass} ${selected ? 'space-y-1' : 'space-y-2'}`}>
                {isJira ? (
                  <>
                    <SearchField
                      containerClassName="w-full min-w-0"
                      inputRef={searchRef}
                      className={selected ? 'h-7.5 text-xs md:text-xs' : undefined}
                      aria-label={`Search ${mode}`}
                      placeholder="Search issue titles, keys, text…"
                      value={search}
                      disabled={!sources.length}
                      maxLength={300}
                      onValueChange={setSearch}
                    />
                    <JiraToolbar
                      compact={!!selected}
                      state={state}
                      onState={(value) => {
                        setState(value)
                        setSelected(null)
                      }}
                      filters={jiraFilters}
                      onFilters={(value) => {
                        setJiraFilters(value)
                        setSelected(null)
                      }}
                      view={jiraLayout}
                      onView={setJiraLayout}
                      issues={visiblePages.flatMap((page) =>
                        page.items.flatMap((item) => ('state' in item ? [item] : [])),
                      )}
                      sources={sources}
                      source={project}
                      onSource={(value) => {
                        setProject(value)
                        setSelected(null)
                        if (value && chooseReader) {
                          void chooseReader(value).catch((cause: unknown) =>
                            setError(cause instanceof Error ? cause.message : String(cause)),
                          )
                        }
                      }}
                      linked={linked}
                      onLinked={setLinked}
                      sort={sort}
                      onSort={setSort}
                      trailing={savedViewsControl}
                      onClear={() => {
                        setSearch('')
                        setState(defaultState)
                        setJiraFilters({})
                        setProject('')
                        setLinked('all')
                        setSort('updated')
                        setSelected(null)
                      }}
                    />
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2">
                      <SearchField
                        containerClassName="min-w-0 flex-1"
                        inputRef={searchRef}
                        className={selected ? 'h-7.5 text-xs md:text-xs' : undefined}
                        aria-label={`Search ${mode}`}
                        placeholder={
                          mode === 'issues'
                            ? 'Search issue titles, keys, text…'
                            : 'Search runs, branches, projects…'
                        }
                        value={search}
                        maxLength={300}
                        onValueChange={setSearch}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        className={`studio-list-filter-trigger ${selected ? 'h-7.5' : 'h-9'} shrink-0 rounded-[var(--radius-control)] border border-border-default bg-control-bg/50 px-3 text-xs font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary data-[active=true]:border-border-focus/40 data-[active=true]:bg-surface-selection data-[active=true]:text-ink-primary aria-expanded:border-border-focus/40 aria-expanded:bg-surface-selection aria-expanded:text-ink-primary`}
                        aria-label={uiText('Filters')}
                        aria-expanded={filtersOpen}
                        aria-controls="work-list-filters"
                        data-active={secondaryFilters > 0 || undefined}
                        onClick={() => setFiltersOpen((value) => !value)}
                      >
                        <SlidersHorizontal className="size-3.5" />
                        <span>{uiText('Filters')}</span>
                        {!!secondaryFilters && (
                          <span className="studio-list-filter-count">{secondaryFilters}</span>
                        )}
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {mode === 'issues' ? (
                        <div
                          role="group"
                          aria-label="Issue states"
                          className="studio-list-quick-views"
                        >
                          {['all', ...states.filter((value) => value !== 'all')].map((value) => (
                            <ToggleButton
                              key={value}
                              size="sm"
                              variant="ghost"
                              className="studio-list-quick-filter h-7 shrink-0 px-2.5"
                              pressed={state === value}
                              onPressedChange={() => setState(value)}
                            >
                              {value === 'all'
                                ? 'All states'
                                : value.charAt(0).toUpperCase() + value.slice(1)}
                            </ToggleButton>
                          ))}
                        </div>
                      ) : (
                        <div
                          role="group"
                          aria-label="Filter loaded runs by status"
                          className="studio-list-quick-views"
                        >
                          <p className="sr-only">Counts in loaded, searched results</p>
                          <ToggleButton
                            size="sm"
                            variant="ghost"
                            pressed={state === 'all'}
                            aria-label={`All runs: ${matchingRows.length}`}
                            onPressedChange={() => setState('all')}
                            className="studio-list-quick-filter h-7 shrink-0 px-2.5"
                          >
                            All runs{' '}
                            <span className="studio-list-filter-count">{matchingRows.length}</span>
                          </ToggleButton>
                          {pipelineStatuses.map(({ status, label, count }) => (
                            <ToggleButton
                              key={label}
                              size="sm"
                              variant="ghost"
                              aria-label={`Filter ${label}: ${count} runs`}
                              pressed={state !== 'all' && pipelineSignal(state).label === label}
                              onPressedChange={() =>
                                setState(
                                  state !== 'all' && pipelineSignal(state).label === label
                                    ? 'all'
                                    : status,
                                )
                              }
                              className="studio-list-quick-filter h-7 shrink-0 px-2.5"
                            >
                              <span className="truncate">{label}</span>
                              <span className="studio-list-filter-count">{count}</span>
                            </ToggleButton>
                          ))}
                        </div>
                      )}
                      {savedViewsControl}
                    </div>
                    <div
                      id="work-list-filters"
                      hidden={!filtersOpen}
                      className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-3.5 text-xs"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <ChoicePicker
                          aria-label={mode === 'issues' ? 'Issue source' : 'Pipeline source'}
                          className={filterSelectClass}
                          value={project}
                          onValueChange={(value) => {
                            setProject(value)
                            setState('all')
                            if (value && chooseReader) {
                              void chooseReader(value).catch((cause: unknown) =>
                                setError(cause instanceof Error ? cause.message : String(cause)),
                              )
                            }
                          }}
                        >
                          <option value="">All sources</option>
                          {sources.map((source) => (
                            <option key={source.key} value={source.key}>
                              {source.name} · {source.runtimeName}
                            </option>
                          ))}
                        </ChoicePicker>
                        {mode === 'issues' && (
                          <ChoicePicker
                            aria-label="Project links"
                            className={filterSelectClass}
                            value={linked}
                            onValueChange={setLinked}
                          >
                            <option value="all">All project links</option>
                            <option value="unlinked">Not linked to a project</option>
                            <option value="linked">Linked to a project</option>
                          </ChoicePicker>
                        )}
                        <ChoicePicker
                          aria-label="Sort results"
                          className={filterSelectClass}
                          value={sort}
                          onValueChange={setSort}
                        >
                          <option value="updated">Recently updated</option>
                          <option value="project">Source</option>
                          <option value="title">{uiText('Title')}</option>
                        </ChoicePicker>
                        {(hasFilters || sort !== 'updated') && (
                          <Button
                            className="h-8 text-xs text-ink-secondary hover:text-ink-primary"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setSearch('')
                              setLinked('all')
                              setState(defaultState)
                              setProject('')
                              setSort('updated')
                            }}
                          >
                            {uiText('Clear filters')}
                          </Button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
          {pipelineRunNotice && (
            <div className={`shrink-0 ${selected ? 'px-3 pb-2' : 'px-4 pb-2 sm:px-5'}`}>
              <p
                id="pipeline-run-notice"
                className={`${containerClass} flex flex-wrap items-center gap-x-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3 py-1.5 text-xs text-ink-secondary`}
              >
                <span>{pipelineRunNotice}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => host.navigate({ viewId: 'source-control' })}
                >
                  Sources
                </Button>
              </p>
            </div>
          )}
          {error && (
            <div className={`shrink-0 ${selected ? 'px-3 pb-2' : 'px-4 pb-2 sm:px-5'}`}>
              <p
                role="alert"
                className={`${containerClass} rounded-[var(--radius-control)] border border-status-error/30 bg-status-error/10 px-3 py-2 text-xs text-status-error`}
              >
                {error}
              </p>
            </div>
          )}
          <div
            ref={list}
            tabIndex={-1}
            className={`relative min-h-0 min-w-0 flex-1 overflow-y-auto ${selected ? 'px-2.5 py-2.5' : 'px-4 pb-8 pt-1 sm:px-5'}`}
          >
            <div className={`${containerClass} space-y-4`}>
              {!sources.length &&
                (isJira ? (
                  <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-10">
                    <EmptyState
                      icon={<CircleDot />}
                      title="Connect Jira"
                      description="Browse Jira issues and link them to code projects when you’re ready to work on them."
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={opening}
                          onClick={() => void chooseSource('settings')}
                        >
                          Connect Jira
                        </Button>
                      }
                    />
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-10 text-center">
                    <div className="flex size-10 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 text-ink-secondary">
                      <CircleDot className="size-5" />
                    </div>
                    <p className="text-sm font-semibold text-ink-primary">No issue sources yet</p>
                    <p className="text-xs leading-relaxed text-ink-secondary">
                      Connect a code project to browse its issues.
                    </p>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                      {mode === 'issues' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={opening}
                          onClick={() => void chooseSource('settings')}
                        >
                          Manage issue sources
                        </Button>
                      )}
                      {mode === 'issues' && linearSources.length > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => setShowLinear(true)}>
                          <ListTodo aria-hidden="true" className="size-3.5" />
                          Browse Linear issues
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              {!!sourceProblems.length && (
                <div
                  className="space-y-2.5 rounded-[var(--radius-card)] border border-status-warning/25 bg-surface-l3 p-3.5"
                  aria-label="Issue source status"
                >
                  {sourceProblems.map((page) => (
                    <div key={page.source.key} className="flex items-start gap-2.5 text-xs">
                      <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-status-warning" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink-primary">
                          {page.source.name}
                          <span className="font-normal text-ink-tertiary">
                            {' '}
                            · {page.source.runtimeName}
                          </span>
                        </p>
                        <p
                          role={page.error || page.optionsError ? 'alert' : 'status'}
                          className="mt-1 break-words text-ink-secondary"
                        >
                          {page.error ||
                            page.optionsError ||
                            (mode === 'issues'
                              ? page.options?.issueNotice
                              : page.options?.pipelineNotice)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {(page.error || page.optionsError) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={busy || !page.reader.connected}
                            onClick={refresh}
                          >
                            {uiText('Retry')}
                          </Button>
                        )}
                        {mode === 'issues' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={opening || !page.source.connected}
                            onClick={() => void chooseSource('settings', page.source)}
                          >
                            {page.source.jira ? 'Manage Jira' : 'Connect Jira'}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {!busy && !!sources.length && !rows.length && (
                <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-10 text-center">
                  <div className="flex size-10 items-center justify-center rounded-full border border-border-hairline bg-surface-l2 text-ink-tertiary">
                    <CircleDot className="size-5" />
                  </div>
                  <p className="text-sm font-semibold text-ink-primary">
                    {isJira && !hasFilters
                      ? 'No open issues found'
                      : hasFilters
                        ? `No matching ${mode}`
                        : mode === 'issues'
                          ? project
                            ? 'No issues found'
                            : 'Your issues, in one place'
                          : 'No pipeline runs yet'}
                  </p>
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    {isJira && !hasFilters
                      ? 'Try all statuses to see completed work, or check your issue sources.'
                      : hasFilters
                        ? 'Try another search or state, or check your issue sources.'
                        : mode === 'issues'
                          ? project
                            ? 'No issues are available for this source.'
                            : sourceKind === 'jira'
                              ? 'Browse Jira issues and link them to code projects when you are ready to work on them.'
                              : 'Browse issues from your code projects.'
                          : 'Runs from your connected project will appear here.'}
                  </p>
                  {isJira && !hasFilters ? (
                    <Button size="sm" variant="outline" onClick={() => setState('all')}>
                      Show all issues
                    </Button>
                  ) : hasFilters ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch('')
                        setLinked('all')
                        setState(defaultState)
                        setProject('')
                        if (isJira) setJiraFilters({})
                        if (isJira) setSelected(null)
                      }}
                    >
                      {uiText('Clear filters')}
                    </Button>
                  ) : (
                    mode === 'issues' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void chooseSource('settings')}
                      >
                        Manage issue sources
                      </Button>
                    )
                  )}
                </div>
              )}
              {isJira
                ? !!sources.length && (
                    <JiraIssueList
                      layout={selected ? 'list' : jiraLayout}
                      compact={!!selected}
                      rows={rows.flatMap((row) =>
                        'state' in row.item ? [{ ...row, item: row.item }] : [],
                      )}
                      selected={selected}
                      opening={opening}
                      onOpen={open}
                    />
                  )
                : !!rows.length && (
                    <div
                      className={
                        selected
                          ? 'space-y-0.5'
                          : 'studio-work-list divide-y divide-border-hairline border-y border-border-hairline'
                      }
                    >
                      {rows.map(({ source, item, stale, provider }) => {
                        const active =
                          selected?.source.scope === source.scope && selected.id === item.id
                        const assigneeList =
                          'state' in item ? (item.assigneeNames ?? item.assignees) : []
                        return (
                          <button
                            type="button"
                            key={jiraIssueRowKey(source, item.id)}
                            data-work-item={jiraIssueRowKey(source, item.id)}
                            disabled={opening}
                            aria-current={active ? 'true' : undefined}
                            className={`studio-collection-row w-full text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${selected ? 'rounded-[var(--radius-control)] py-2 pl-3 pr-2.5' : 'px-2.5 py-2'} ${active ? 'studio-nav-selected' : ''}`}
                            onClick={() => void open(source, item.id, item.url)}
                          >
                            <div className="studio-collection-body space-y-1">
                              <div className="studio-collection-meta">
                                {'status' in item ? (
                                  <PipelineState status={item.status} plain />
                                ) : (
                                  <span
                                    className={`studio-collection-status ${item.state === 'closed' ? 'text-status-done' : 'text-status-success'}`}
                                  >
                                    {item.state === 'closed' ? (
                                      <CircleCheck aria-hidden className="size-3.5" />
                                    ) : (
                                      <CircleDot aria-hidden className="size-3.5" />
                                    )}
                                    {item.state.charAt(0).toUpperCase() + item.state.slice(1)}
                                  </span>
                                )}
                                <span className="min-w-0 truncate">
                                  <span className="font-mono font-medium text-ink-secondary">
                                    {'status' in item
                                      ? `Run ${item.number || item.id}`
                                      : issueLabel(item.id)}
                                  </span>{' '}
                                  · {source.name}
                                  {source.jira
                                    ? ` · ${source.jira.project}`
                                    : provider && provider !== 'jira'
                                      ? ` · ${forgeLabels[provider]}`
                                      : ''}
                                </span>
                                {'state' in item && item.type && (
                                  <span
                                    className={`inline-flex items-center rounded border px-1.5 py-0 text-micro font-medium ${issueTypePillClass(item.type)}`}
                                  >
                                    {item.type}
                                  </span>
                                )}
                              </div>
                              <span className="studio-collection-title">{item.title}</span>
                              <div className="studio-collection-context">
                                <span className="inline-flex min-w-0 items-center gap-1">
                                  <Monitor className="size-3 shrink-0" />
                                  <span className="truncate">
                                    {source.runtimeName}
                                    {!source.connected ? ' · Offline' : stale ? ' · Cached' : ''}
                                  </span>
                                </span>
                                {'status' in item ? (
                                  <>
                                    <span className="inline-flex min-w-0 items-center gap-1">
                                      <GitBranch className="size-3 shrink-0" />
                                      <span className="truncate">{item.ref}</span>
                                    </span>
                                    <span>{item.actor}</span>
                                  </>
                                ) : (
                                  <>
                                    {source.jira && (
                                      <span className="inline-flex items-center gap-1">
                                        <FolderGit2
                                          aria-hidden="true"
                                          className="size-3 shrink-0"
                                        />
                                        {source.projectLinks?.[item.id] ?? 'No project linked'}
                                      </span>
                                    )}
                                    {item.author && <span>{item.author}</span>}
                                    {item.priority && (
                                      <span
                                        className={`inline-flex items-center rounded border px-1.5 py-0.5 text-micro font-medium leading-none ${issuePriorityPillClass(item.priority)}`}
                                      >
                                        Priority: {item.priority}
                                      </span>
                                    )}
                                    <span
                                      className={`inline-flex items-center gap-1 ${assigneeList.length ? 'text-ink-secondary' : 'text-ink-tertiary'}`}
                                    >
                                      <User aria-hidden="true" className="size-3 shrink-0" />
                                      {assigneeList.length
                                        ? `Assigned to ${assigneeList.join(', ')}`
                                        : 'Unassigned'}
                                    </span>
                                    {item.labels.slice(0, 3).map((label) => (
                                      <span
                                        className="max-w-44 truncate text-micro leading-none text-ink-tertiary"
                                        key={label}
                                        title={label}
                                      >
                                        {label}
                                      </span>
                                    ))}
                                    {item.labels.length > 3 && (
                                      <span
                                        className="text-ink-tertiary"
                                        title={item.labels.slice(3).join(', ')}
                                      >
                                        +{item.labels.length - 3} labels
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                            <time
                              className="studio-collection-date"
                              dateTime={item.updatedAt}
                              title={item.updatedAt ? formatDateTime(item.updatedAt) : undefined}
                            >
                              {item.updatedAt && !Number.isNaN(Date.parse(item.updatedAt))
                                ? formatDateTime(item.updatedAt, { dateStyle: 'medium' })
                                : ''}
                            </time>
                          </button>
                        )
                      })}
                    </div>
                  )}
              {visiblePages.some((page) => page.next) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {visiblePages.map((page) =>
                    page.next ? (
                      <Button
                        key={page.source.key}
                        variant="outline"
                        size="sm"
                        disabled={busy || !page.reader.connected}
                        onClick={() => void more(page.source.key)}
                      >
                        Load more · {page.source.name} · {page.source.runtimeName}
                      </Button>
                    ) : null,
                  )}
                </div>
              )}
            </div>
          </div>
          <p
            role="status"
            aria-live="polite"
            className="shrink-0 border-t border-border-hairline bg-surface-l2/80 px-4 py-1.5 text-xs text-ink-secondary empty:hidden"
          >
            {statusText}
          </p>
        </div>
      </nav>
      {selected && (
        <aside
          ref={preview}
          style={detailStyle}
          tabIndex={-1}
          aria-label={isJira ? 'Jira issue preview' : `${mode} detail`}
          className="studio-page-surface studio-detail-transition flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
        >
          {detail}
        </aside>
      )}
      {picking && (
        <SourcePicker
          title={mode === 'issues' ? 'New issue' : 'Run pipeline'}
          sources={canCreate.filter((source) => matchesWorkSource(source, projectRemote))}
          onClose={() => setPicking(false)}
          onSelect={(source) => {
            const page = pages.find(
              (page) => page.source.key === source.key && page.source.scope === source.scope,
            )
            if (page?.options && !page.optionsError) setCreating({ source, options: page.options })
            setPicking(false)
          }}
        />
      )}
      {showLinear && (
        <LinearIssuesDialog sources={linearSources} onClose={() => setShowLinear(false)} />
      )}
      {settings && <JiraSourcesDialog onClose={() => setSettings(false)} onSaved={refresh} />}
      {createPage?.options && (
        <WorkspaceRuntimeScope runtimeId={createPage.source.runtimeId}>
          <WorkForm
            key={createPage.source.scope}
            available={allSources.some(
              (source) =>
                source.key === createPage.source.key && source.scope === createPage.source.scope,
            )}
            kind={mode === 'issues' ? 'create' : 'run'}
            repositoryId={createPage.source.repository?.id}
            jiraSourceId={createPage.source.jira?.id}
            initialRef={createPage.source.repository?.branch ?? ''}
            options={createPage.options}
            onClose={() => setCreating(null)}
            onDone={(_message, result) => {
              setCreating(null)
              refresh()
              if (mode === 'issues' && result?.id)
                setSelected({
                  source: createPage.source,
                  id: result.id,
                  url: result.url,
                })
            }}
          />
        </WorkspaceRuntimeScope>
      )}
    </section>
  )
}

function ScopedWorkContent(props: Omit<Parameters<typeof WorkContent>[0], 'request'>) {
  const request = useSelectedWorkspace(selectWorkRequest)
  return <WorkContent {...props} request={request} />
}
