import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useDetailTransition } from '@dovo/studio-ui/detail-transition'
import { SearchField } from '@dovo/studio-ui/search-field'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  artifactFormatLabels,
  artifactLabel,
  artifactLibrarySchema,
  runtimeComputerName,
  runtimeReachability,
  type ArtifactLibraryEntry,
  type RuntimeProfile,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { useWorkspace, useStudioHost, WorkspaceScope } from '@dovo/studio-core'
import {
  Button,
  EmptyState,
  IconButton,
  PageHeader,
  ChoicePicker,
  SidebarHeader,
  cn,
  useLeftSidebar,
} from '@dovo/studio-ui'
import {
  ArrowLeft,
  ArrowUpRight,
  Layers,
  LayoutGrid,
  List,
  LoaderCircle,
  RotateCw,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react'
import { ArtifactSnapshot } from './chat/artifact-snapshot'
import { ArtifactLibraryActions } from './chat/artifact-library-actions'
import { ArtifactBrowser } from './chat/artifacts'
import {
  ArtifactFormatBadge,
  ArtifactIcon,
  artifactFormatTileClass,
} from './chat/artifact-presentation'
import { ArtifactSharedBadge } from './chat/artifact-shared-badge'
import {
  artifactLibraryMemory,
  artifactOwnerKey,
  createRequestGuard,
  loadArtifactSource,
  saveArtifacts,
  type ArtifactOwnerKey,
  type ArtifactSourceState,
} from './artifact-library'

type Source = {
  profile: RuntimeProfile
  owner: ArtifactOwnerKey
  computerName: string
  icon: RuntimeSnapshot['runtimeIcon']
  connected: boolean
  connecting: boolean
  mdxSupported: boolean
}
type Entry = { source: Source; artifact: ArtifactLibraryEntry }
type ThreadStateFilter = 'all' | ArtifactLibraryEntry['threadState']
type FormatFilter = 'all' | ArtifactLibraryEntry['format']
type Sort = 'updated' | 'oldest' | 'title'
type Selection = { owner: ArtifactOwnerKey; taskId: string; artifactId: string }
const threadStates: ReadonlyArray<{ value: ThreadStateFilter; label: string }> = [
  { value: 'all', label: 'All threads' },
  { value: 'active', label: 'Active' },
  { value: 'settled', label: 'Settled' },
  { value: 'archived', label: 'Archived' },
]
const formats = ['all', 'markdown', 'mdx', 'html', 'svg', 'code'] as const satisfies FormatFilter[]
/** Section navigation unmounts this page; keep its small list position, not its views. */
const remembered: {
  search: string
  state: ThreadStateFilter
  format: FormatFilter
  sort: Sort
  layout: 'preview' | 'list'
  selection: Selection | null
} = { search: '', state: 'all', format: 'all', sort: 'updated', layout: 'preview', selection: null }
const sameArtifact = (a: ArtifactLibraryEntry, b: Pick<ArtifactLibraryEntry, 'taskId' | 'id'>) =>
  a.taskId === b.taskId && a.id === b.id
const shortDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const savedTime = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

function ThreadStatePill({
  state,
  className,
}: {
  state: ArtifactLibraryEntry['threadState']
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro font-medium capitalize leading-none text-ink-secondary',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 rounded-full',
          state === 'active'
            ? 'bg-status-success'
            : state === 'settled'
              ? 'bg-ink-tertiary/60'
              : 'bg-ink-tertiary/35',
        )}
      />
      {state}
    </span>
  )
}

function ArtifactRow({ source, artifact, compact = false }: Entry & { compact?: boolean }) {
  if (compact) {
    return (
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span
          className={cn(
            'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border',
            artifactFormatTileClass(artifact.format),
          )}
        >
          <ArtifactIcon format={artifact.format} className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span
              className="truncate text-control font-medium leading-snug text-ink-primary"
              title={artifact.title}
            >
              {artifact.title}
            </span>
            <time
              className="shrink-0 text-micro tabular-nums text-ink-tertiary"
              dateTime={artifact.updatedAt}
            >
              {shortDate(artifact.updatedAt)}
            </time>
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-micro text-ink-tertiary">
            <span className="shrink-0">
              {artifactLabel(artifact)} · v{artifact.revision}
            </span>
            <span aria-hidden="true">·</span>
            <span className="min-w-0 truncate" title={artifact.threadTitle}>
              {artifact.threadTitle}
            </span>
          </span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-micro text-ink-tertiary">
            <span className="inline-flex min-w-0 items-center gap-1">
              <RuntimeIcon icon={source.icon} aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate" title={source.computerName}>
                {source.computerName}
                {!source.connected && (source.connecting ? ' · Connecting…' : ' · Offline')}
              </span>
            </span>
            <span className="capitalize">· {artifact.threadState}</span>
            <ArtifactSharedBadge artifact={artifact} />
          </span>
          {artifact.deleteAt && (
            <span className="mt-1 block text-micro text-status-error">
              Scheduled deletion: {new Date(artifact.deleteAt).toLocaleString()}
            </span>
          )}
        </span>
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3.5">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border',
          artifactFormatTileClass(artifact.format),
        )}
      >
        <ArtifactIcon format={artifact.format} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span
            className="truncate text-control font-medium leading-snug text-ink-primary"
            title={artifact.title}
          >
            {artifact.title}
          </span>
          <ArtifactSharedBadge artifact={artifact} />
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-tertiary">
          <span className="shrink-0 font-medium text-ink-secondary">
            {artifactLabel(artifact)} · v{artifact.revision}
          </span>
          <span aria-hidden="true">·</span>
          <span className="min-w-0 truncate" title={artifact.threadTitle}>
            {artifact.threadTitle}
          </span>
          <span aria-hidden="true" className="hidden sm:inline">
            ·
          </span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <RuntimeIcon icon={source.icon} aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate" title={source.computerName}>
              {source.computerName}
              {!source.connected && (source.connecting ? ' · Connecting…' : ' · Offline')}
            </span>
          </span>
        </span>
        {artifact.deleteAt && (
          <span className="mt-1 block text-micro text-status-error">
            Scheduled deletion: {new Date(artifact.deleteAt).toLocaleString()}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-3">
        <ThreadStatePill state={artifact.threadState} className="hidden sm:inline-flex" />
        <time className="text-xs tabular-nums text-ink-tertiary" dateTime={artifact.updatedAt}>
          {shortDate(artifact.updatedAt)}
        </time>
      </span>
    </div>
  )
}

export default function ArtifactsView() {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const { transition, style: detailStyle } = useDetailTransition()
  const { runtimes, readRuntime, runtimeReadCache } = useWorkspace()
  const [sidebarVisible] = useLeftSidebar()
  const [search, setSearch] = useState(remembered.search)
  const [state, setState] = useState(remembered.state)
  const [format, setFormat] = useState(remembered.format)
  const [sort, setSort] = useState(remembered.sort)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [layout, setLayout] = useState(remembered.layout)
  const [selection, setSelection] = useState(remembered.selection)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    Object.assign(remembered, { search, state, format, sort, layout, selection })
  }, [search, state, format, sort, layout, selection])
  const sources: Source[] = runtimes
    .filter((runtime) => runtime.snapshot?.artifactsEnabled)
    .map((runtime) => ({
      profile: runtime.profile,
      owner: artifactOwnerKey(runtime.profile),
      computerName: runtimeComputerName(runtime),
      icon: runtime.snapshot?.runtimeIcon,
      connected: runtime.connected,
      connecting: runtimeReachability(runtime) === 'connecting',
      mdxSupported: runtime.snapshot?.mdxArtifactsSupported === true,
    }))
  const [states, setStates] = useState<ReadonlyMap<ArtifactOwnerKey, ArtifactSourceState>>(
    () =>
      new Map(
        sources.flatMap((source) => {
          const saved = artifactLibraryMemory.recall(source.owner)
          return saved
            ? [
                [
                  source.owner,
                  { status: source.connected || source.connecting ? 'loading' : 'offline', saved },
                ] as const,
              ]
            : []
        }),
      ),
  )
  const [guard] = useState(createRequestGuard)
  const started = useRef(new Map<ArtifactOwnerKey, string>())
  // Snapshot text updates must not refetch every artifact list while an agent is running.
  const identity = JSON.stringify(
    sources.map((source) => [source.owner, source.connected, source.connecting]),
  )
  const start = useEffectEvent(() => {
    const owners = new Set(runtimes.map((runtime) => artifactOwnerKey(runtime.profile)))
    artifactLibraryMemory.retain(owners)
    guard.retain(owners)
    for (const owner of started.current.keys())
      if (!owners.has(owner)) started.current.delete(owner)
    // Each computer settles on its own, so one slow or offline host never holds back the others.
    for (const source of sources) {
      const signature = `${source.connected}:${source.connecting}:${reload}`
      if (started.current.get(source.owner) === signature) continue
      started.current.set(source.owner, signature)
      const current = guard.begin(source.owner)
      const publish = (next: ArtifactSourceState) =>
        setStates((previous) => new Map(previous).set(source.owner, next))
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
        cache: () => runtimeReadCache(source.profile),
        current,
      }).then((next) => {
        if (current()) publish(source.connecting ? { status: 'loading', saved: next.saved } : next)
      })
    }
  })
  useEffect(() => start(), [identity, reload])
  useEffect(
    () => () => {
      guard.cancel()
      started.current.clear()
    },
    [guard],
  )
  const stateOf = (source: Source) => states.get(source.owner)
  const loadingSources = sources.filter(
    (source) => (stateOf(source)?.status ?? 'loading') === 'loading',
  )
  const loading = loadingSources.length > 0
  const openSource = ({ source, artifact }: Entry) =>
    host.openThread?.({
      runtimeId: source.profile.id,
      runtimeIdentity: source.profile.connection.runtimeId,
      threadId: artifact.taskId,
      title: artifact.threadTitle,
    })
  const offline = sources.flatMap((source) => {
    const current = stateOf(source)
    return current?.status === 'offline' ? [{ source, saved: current.saved }] : []
  })
  const failed = sources.flatMap((source) => {
    const current = stateOf(source)
    return current?.status === 'failed' ? [{ source, current }] : []
  })
  const entries: Entry[] = sources.flatMap((source) =>
    (stateOf(source)?.saved?.artifacts ?? []).map((artifact) => ({ source, artifact })),
  )
  const mdxSupported =
    sources.some((source) => source.mdxSupported) ||
    entries.some(({ artifact }) => artifact.format === 'mdx')
  const visibleFormats = mdxSupported ? formats : formats.filter((value) => value !== 'mdx')
  const query = search.trim().toLowerCase()
  const matching = entries.filter(
    ({ source, artifact }) =>
      (state === 'all' || artifact.threadState === state) &&
      `${artifact.title} ${artifact.threadTitle} ${source.computerName} ${artifact.format} ${artifactLabel(artifact)} ${artifact.language ?? ''}`
        .toLowerCase()
        .includes(query),
  )
  const visible = matching
    .filter(({ artifact }) => format === 'all' || artifact.format === format)
    .sort((a, b) =>
      sort === 'title'
        ? a.artifact.title.localeCompare(b.artifact.title, undefined, { numeric: true })
        : (Date.parse(b.artifact.updatedAt) - Date.parse(a.artifact.updatedAt)) *
          (sort === 'oldest' ? -1 : 1),
    )
  const filtered = !!query || state !== 'all' || format !== 'all'
  const incomplete = failed.length > 0 || offline.length > 0
  const unavailable = !entries.length && incomplete
  const clearFilters = () => {
    setSearch('')
    setFormat('all')
    setState('all')
  }
  const selected =
    selection &&
    entries.find(
      ({ source, artifact }) =>
        source.owner === selection.owner &&
        sameArtifact(artifact, { taskId: selection.taskId, id: selection.artifactId }),
    )
  const selectedSource = selection && sources.find((source) => source.owner === selection.owner)
  const back = () => transition(() => setSelection(null), 'close')
  const open = ({ source, artifact }: Entry) =>
    transition(() =>
      setSelection({ owner: source.owner, taskId: artifact.taskId, artifactId: artifact.id }),
    )
  const removed = ({ source, artifact }: Entry) => {
    const saved = stateOf(source)?.saved
    if (saved) {
      const artifacts = saved.artifacts.filter((item) => !sameArtifact(item, artifact))
      artifactLibraryMemory.remember(source.owner, { ...saved, artifacts })
      void saveArtifacts(() => runtimeReadCache(source.profile), artifacts)
    }
    setStates((previous) => {
      const current = previous.get(source.owner)
      return current?.saved
        ? new Map(previous).set(source.owner, {
            ...current,
            saved: {
              ...current.saved,
              artifacts: current.saved.artifacts.filter((item) => !sameArtifact(item, artifact)),
            },
          })
        : previous
    })
    if (
      selection?.owner === source.owner &&
      sameArtifact(artifact, { taskId: selection.taskId, id: selection.artifactId })
    )
      setSelection(null)
  }
  const backButton = (
    <IconButton label="Back to artifacts" className="size-8" onClick={back}>
      <ArrowLeft className="size-4" />
    </IconButton>
  )
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col" aria-label="All artifacts">
      {!selection && (
        <PageHeader title={uiText('Artifacts')}>
          {!!visible.length && (
            <div
              role="group"
              aria-label="Artifact layout"
              className="inline-flex items-center rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 p-0.5"
            >
              <IconButton
                label="Preview view"
                aria-pressed={layout === 'preview'}
                onClick={() => setLayout('preview')}
                className={cn(
                  'size-7 rounded-[calc(var(--radius-control)-2px)]',
                  layout === 'preview'
                    ? 'bg-surface-l3 text-ink-primary shadow-2xs hover:bg-surface-l3'
                    : 'text-ink-tertiary hover:bg-transparent hover:text-ink-primary',
                )}
              >
                <LayoutGrid className="size-3.5" />
              </IconButton>
              <IconButton
                label="List view"
                aria-pressed={layout === 'list'}
                onClick={() => setLayout('list')}
                className={cn(
                  'size-7 rounded-[calc(var(--radius-control)-2px)]',
                  layout === 'list'
                    ? 'bg-surface-l3 text-ink-primary shadow-2xs hover:bg-surface-l3'
                    : 'text-ink-tertiary hover:bg-transparent hover:text-ink-primary',
                )}
              >
                <List className="size-3.5" />
              </IconButton>
            </div>
          )}
          <IconButton
            label={uiText('Refresh')}
            className="size-8"
            onClick={() => setReload((value) => value + 1)}
            disabled={loading}
          >
            <RotateCw className={cn('size-4', loading && 'animate-spin')} />
          </IconButton>
        </PageHeader>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        <nav
          aria-label="Artifact library"
          style={selection && !sidebarVisible ? { display: 'none' } : undefined}
          className={cn(
            'studio-navigation-sidebar studio-side-panel min-h-0 min-w-0 flex-col',
            selection ? 'hidden w-80 shrink-0 lg:flex xl:w-96' : 'flex flex-1',
          )}
        >
          <SidebarHeader enabled={!!selection} />
          <div
            className={cn(
              'min-h-0 flex-1 overflow-auto',
              selection
                ? 'studio-overview-pane studio-embedded-list'
                : 'studio-page-pane studio-page-surface',
            )}
          >
            <div
              className={cn(
                'flex flex-col',
                selection
                  ? 'gap-3 p-3'
                  : 'mx-auto min-h-full w-full max-w-6xl gap-4 px-4 py-5 sm:px-6',
              )}
            >
              <div className="flex flex-col gap-2.5" aria-label="Artifact filters">
                <div className="flex min-w-0 items-center gap-2">
                  <SearchField
                    containerClassName="min-w-0 flex-1"
                    aria-label="Search artifacts"
                    placeholder="Search artifacts, threads or computers…"
                    value={search}
                    onValueChange={setSearch}
                    className={cn(
                      'rounded-[var(--radius-control)] border-border-hairline bg-surface-l3',
                      !selection && 'h-9',
                    )}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    className={cn(
                      'shrink-0 gap-1.5 rounded-[var(--radius-control)] border px-2.5 text-xs font-medium',
                      !selection ? 'h-9' : 'h-8',
                      state !== 'all' || filtersOpen
                        ? 'border-border-focus/40 bg-surface-selection text-ink-primary'
                        : 'border-border-hairline bg-surface-l3 text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
                    )}
                    aria-label={uiText('Filters')}
                    aria-expanded={filtersOpen}
                    aria-controls="artifact-list-filters"
                    data-active={state !== 'all' || undefined}
                    onClick={() => setFiltersOpen((value) => !value)}
                  >
                    <SlidersHorizontal className="size-3.5" />
                    <span className={cn(selection && 'hidden sm:inline')}>{uiText('Filters')}</span>
                    {state !== 'all' && (
                      <span className="rounded-full bg-surface-l2 px-1.5 py-px text-micro font-semibold tabular-nums text-ink-primary">
                        1
                      </span>
                    )}
                  </Button>
                </div>
                <div id="artifact-list-filters" hidden={!filtersOpen}>
                  <div className="flex flex-wrap items-center gap-2.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3 py-2">
                    <span className="text-xs font-medium text-ink-secondary">Thread state</span>
                    <ChoicePicker
                      aria-label="Artifact thread state"
                      className="h-8 w-auto max-w-full text-xs"
                      value={state}
                      onValueChange={(value) =>
                        setState(threadStates.find((item) => item.value === value)?.value ?? 'all')
                      }
                    >
                      {threadStates.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </ChoicePicker>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" aria-label="Artifact formats">
                  {visibleFormats.map((value) => {
                    const count = matching.filter(
                      ({ artifact }) => value === 'all' || artifact.format === value,
                    ).length
                    const active = format === value
                    return (
                      <ToggleButton
                        key={value}
                        aria-label={value === 'all' ? 'All formats' : artifactFormatLabels[value]}
                        variant="ghost"
                        size="sm"
                        pressed={active}
                        onPressedChange={() => setFormat(value)}
                        className={cn(
                          'h-7 gap-1.5 rounded-full border px-2.5 text-xs font-medium motion-safe:transition-colors',
                          active
                            ? 'border-border-focus/40 bg-surface-selection text-ink-primary hover:bg-surface-selection'
                            : 'border-border-hairline/70 bg-surface-l3/70 text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
                        )}
                      >
                        {value !== 'all' && (
                          <ArtifactIcon format={value} className="size-3.5 shrink-0" />
                        )}
                        <span>{value === 'all' ? uiText('All') : artifactFormatLabels[value]}</span>
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-px text-micro tabular-nums leading-none',
                            active
                              ? 'bg-surface-l3/80 text-ink-primary'
                              : 'bg-surface-l2 text-ink-tertiary',
                          )}
                        >
                          {count}
                        </span>
                      </ToggleButton>
                    )
                  })}
                </div>
              </div>
              {failed.map(({ source, current }) => (
                <p
                  key={source.owner}
                  role="alert"
                  className="break-words rounded-[var(--radius-control)] border border-status-error/25 bg-status-error/[0.06] px-3.5 py-2.5 text-xs text-status-error"
                >
                  {source.computerName}: {current.error}
                  {current.saved && ` Showing artifacts saved ${savedTime(current.saved.savedAt)}.`}
                </p>
              ))}
              {offline.map(({ source, saved }) => (
                <p
                  key={source.owner}
                  role="status"
                  className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3.5 py-2.5 text-xs text-ink-secondary"
                >
                  <WifiOff
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0 text-ink-tertiary"
                  />
                  <span>
                    {source.computerName} is offline.{' '}
                    {saved
                      ? `Showing artifacts saved ${savedTime(saved.savedAt)}.`
                      : 'Its artifacts will appear when it reconnects.'}
                  </span>
                </p>
              ))}
              {loading && !!visible.length && (
                <p
                  role="status"
                  className="flex items-center gap-2 break-words text-xs text-ink-tertiary"
                >
                  <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
                  {uiText('Loading artifacts from {value0}…', {
                    value0: loadingSources.map((source) => source.computerName).join(', '),
                  })}
                </p>
              )}
              {loading && !visible.length && (
                <div
                  role="status"
                  className="flex flex-1 items-center justify-center gap-2 py-12 text-sm text-ink-secondary"
                >
                  <LoaderCircle className="size-4 animate-spin" />
                  Loading artifacts…
                </div>
              )}
              {!loading && !visible.length && (
                <div
                  className={cn(
                    !selection &&
                      'rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3/60 py-6',
                  )}
                >
                  <EmptyState
                    icon={<Layers />}
                    title={
                      unavailable
                        ? failed.length
                          ? 'Couldn’t load artifacts'
                          : 'Connect a computer'
                        : filtered
                          ? 'No matching artifacts'
                          : 'No artifacts yet'
                    }
                    description={
                      unavailable
                        ? failed.length
                          ? 'Retry loading artifacts, or reconnect their computers.'
                          : 'Reconnect a computer to load its artifacts. Saved artifacts appear here when available.'
                        : filtered && incomplete
                          ? 'No matches in available artifacts. Some computers could not be checked.'
                          : sources.length
                            ? filtered
                              ? 'Try another search or clear your filters.'
                              : 'Ask an agent to create a document, a graphic or an interactive tool. You’ll find it here, across all your threads.'
                            : 'Enable Dovo Artifacts in a computer’s settings to start your collection.'
                    }
                    action={
                      failed.length > 0 || filtered ? (
                        <>
                          {failed.length > 0 && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={loading}
                              onClick={() => setReload((value) => value + 1)}
                            >
                              Retry loading artifacts
                            </Button>
                          )}
                          {filtered && (
                            <Button variant="outline" size="sm" onClick={clearFilters}>
                              {uiText('Clear filters')}
                            </Button>
                          )}
                        </>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            host.navigate({
                              viewId: unavailable || !sources.length ? 'runtime' : 'tasks',
                            })
                          }
                        >
                          {unavailable || !sources.length ? 'Devices & runtime' : 'Open threads'}
                        </Button>
                      )
                    }
                  />
                </div>
              )}
              {!!visible.length && (
                <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 text-xs text-ink-tertiary">
                  <p role="status" aria-live="polite" className="font-medium tabular-nums">
                    {visible.length} {visible.length === 1 ? 'artifact' : 'artifacts'}
                    {filtered && ` of ${entries.length}`}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {filtered && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2.5 text-xs text-ink-secondary hover:text-ink-primary"
                        onClick={clearFilters}
                      >
                        {uiText('Clear filters')}
                      </Button>
                    )}
                    <ChoicePicker
                      aria-label="Sort artifacts"
                      className="h-8 w-auto max-w-full text-xs"
                      value={sort}
                      onValueChange={(value) =>
                        setSort(
                          value === 'title' ? 'title' : value === 'oldest' ? 'oldest' : 'updated',
                        )
                      }
                    >
                      <option value="updated">Recently updated</option>
                      <option value="oldest">Oldest updated</option>
                      <option value="title">Title A–Z</option>
                    </ChoicePicker>
                  </div>
                </div>
              )}
              {selection ? (
                <div className="flex flex-col gap-1">
                  {visible.map((entry) => {
                    const { source, artifact } = entry
                    const current = selected === entry
                    return (
                      <button
                        key={`${source.owner}:${artifact.taskId}:${artifact.id}`}
                        type="button"
                        aria-label={`Open artifact ${artifact.title}`}
                        aria-current={current ? 'true' : undefined}
                        onClick={() => open(entry)}
                        className={cn(
                          'flex w-full min-w-0 items-start rounded-[var(--radius-control)] border border-transparent py-2.5 pl-3.5 pr-2.5 text-left motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          current ? 'studio-selected-surface' : 'hover:bg-control-hover',
                        )}
                      >
                        <ArtifactRow source={source} artifact={artifact} compact />
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div
                  className={cn(
                    layout === 'preview'
                      ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-4'
                      : 'flex flex-col divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3',
                  )}
                >
                  {visible.map((entry) => {
                    const { source, artifact } = entry
                    return (
                      <div
                        key={`${source.owner}:${artifact.taskId}:${artifact.id}`}
                        className={cn(
                          'relative flex min-w-0',
                          layout === 'list'
                            ? 'flex-wrap items-center motion-safe:transition-colors hover:bg-control-hover/60'
                            : 'flex-col overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 shadow-2xs motion-safe:transition-[border-color,box-shadow] hover:border-border-default hover:shadow-md',
                        )}
                      >
                        <button
                          type="button"
                          aria-label={`Open artifact ${artifact.title}`}
                          onClick={() => open(entry)}
                          className={cn(
                            'group flex w-full min-w-0 overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                            layout === 'preview'
                              ? 'flex-1 flex-col'
                              : 'flex-1 items-center px-4 py-3',
                          )}
                        >
                          {layout === 'list' ? (
                            <ArtifactRow source={source} artifact={artifact} />
                          ) : (
                            <>
                              <ArtifactSnapshot
                                profile={source.profile}
                                artifact={artifact}
                                connected={source.connected}
                                connecting={source.connecting}
                                refreshKey={reload}
                              />
                              <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <ArtifactFormatBadge
                                      format={artifact.format}
                                      label={artifactLabel(artifact)}
                                    />
                                    <span className="shrink-0 text-micro tabular-nums text-ink-tertiary">
                                      v{artifact.revision}
                                    </span>
                                  </div>
                                  <time
                                    className="shrink-0 text-micro tabular-nums text-ink-tertiary"
                                    dateTime={artifact.updatedAt}
                                  >
                                    {shortDate(artifact.updatedAt)}
                                  </time>
                                </div>
                                <h2
                                  className="line-clamp-2 break-words text-sm font-semibold leading-snug text-ink-primary motion-safe:transition-colors group-hover:text-ink-accent"
                                  title={artifact.title}
                                >
                                  {artifact.title}
                                </h2>
                                <ArtifactSharedBadge artifact={artifact} />
                                <p
                                  className="truncate text-xs text-ink-secondary"
                                  title={artifact.threadTitle}
                                >
                                  {artifact.threadTitle}
                                </p>
                                <div className="mt-auto flex items-center justify-between gap-2 border-t border-border-hairline/70 pt-2.5 text-micro text-ink-tertiary">
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <RuntimeIcon
                                      icon={source.icon}
                                      aria-hidden="true"
                                      className="size-3 shrink-0"
                                    />
                                    <span className="truncate">
                                      {source.computerName}
                                      {!source.connected &&
                                        (source.connecting ? ' · Connecting…' : ' · Offline')}
                                    </span>
                                  </span>
                                  <ThreadStatePill state={artifact.threadState} />
                                </div>
                                {artifact.deleteAt && (
                                  <p className="text-micro text-status-error">
                                    Scheduled deletion:{' '}
                                    {new Date(artifact.deleteAt).toLocaleString()}
                                  </p>
                                )}
                              </div>
                            </>
                          )}
                        </button>
                        <ArtifactLibraryActions
                          profile={source.profile}
                          artifact={artifact}
                          onOpenSource={host.openThread ? () => openSource(entry) : undefined}
                          onDeleted={() => removed(entry)}
                          buttonClassName={
                            layout === 'preview'
                              ? 'rounded-full border border-border-hairline bg-surface-l4/90 text-ink-secondary shadow-xs backdrop-blur-sm hover:bg-surface-l4 hover:text-ink-primary'
                              : 'text-ink-tertiary hover:text-ink-primary'
                          }
                          renderMenu={(menu) => (
                            <div
                              className={
                                layout === 'list' ? 'shrink-0 pr-3' : 'absolute end-2.5 top-2.5'
                              }
                            >
                              {menu}
                            </div>
                          )}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </nav>
        {selection && (
          <div className="studio-detail-transition min-h-0 min-w-0 flex-1" style={detailStyle}>
            {selected ? (
              <ArtifactDetail
                key={JSON.stringify([
                  selected.source.owner,
                  selected.artifact.taskId,
                  selected.artifact.id,
                ])}
                entry={selected}
                back={backButton}
                onDeleted={() => removed(selected)}
              />
            ) : (
              <section className="flex h-full min-h-0 flex-col">
                <PageHeader
                  title={
                    selectedSource && stateOf(selectedSource)?.status === 'loading'
                      ? 'Opening artifact…'
                      : 'Artifacts'
                  }
                  leading={backButton}
                />
                {selectedSource && stateOf(selectedSource)?.status === 'loading' ? (
                  <div
                    role="status"
                    className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground"
                  >
                    <LoaderCircle className="size-4 animate-spin" />
                    Loading artifacts…
                  </div>
                ) : (
                  <EmptyState
                    icon={<Layers />}
                    title="Artifact unavailable"
                    description="It may have been deleted, or its computer was removed or paired again."
                    action={<Button onClick={back}>Back to artifacts</Button>}
                  />
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

/** The library's detail reuses the thread viewer; its Expand control keeps the modal preview. */
function ArtifactDetail({
  entry: { source, artifact },
  back,
  onDeleted,
}: {
  entry: Entry
  back: ReactNode
  onDeleted: () => void
}) {
  const { switchRuntime } = useWorkspace()
  const host = useStudioHost()
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const sourceKey = `${source.owner}:${artifact.taskId}:${artifact.id}`
  const activeSource = useRef(sourceKey)
  activeSource.current = sourceKey
  const attempt = useRef(0)
  useEffect(
    () => () => {
      attempt.current++
    },
    [],
  )
  const openSource = async () => {
    const openingAttempt = ++attempt.current
    const navigationCurrent = host.taskNavigationGuard?.() ?? (() => true)
    const current = () =>
      openingAttempt === attempt.current &&
      activeSource.current === sourceKey &&
      navigationCurrent()
    if (host.openThread) {
      host.openThread({
        runtimeId: source.profile.id,
        runtimeIdentity: source.profile.connection.runtimeId,
        threadId: artifact.taskId,
        title: artifact.threadTitle,
      })
      return
    }
    setOpening(true)
    setError('')
    try {
      await switchRuntime(source.profile.id)
      if (current()) host.navigate({ viewId: 'tasks', entityId: artifact.taskId })
    } catch (cause) {
      if (current()) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (openingAttempt === attempt.current) setOpening(false)
    }
  }
  return (
    <section aria-label="Artifact details" className="flex h-full min-h-0 min-w-0 flex-col">
      <ArtifactLibraryActions
        profile={source.profile}
        artifact={artifact}
        onDeleted={onDeleted}
        renderMenu={(menu) => (
          <PageHeader
            title={artifact.title}
            description={
              <>
                <ArtifactFormatBadge
                  format={artifact.format}
                  label={artifactLabel(artifact)}
                  className="mr-0.5"
                />
                <span className="tabular-nums">v{artifact.revision}</span>
                <span aria-hidden="true">·</span>
                <RuntimeIcon icon={source.icon} aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate">
                  {source.computerName} · {artifact.threadTitle}
                  {!source.connected && (source.connecting ? ' · Connecting…' : ' · Offline')}
                </span>
              </>
            }
            leading={back}
          >
            <Button
              variant="outline"
              size="sm"
              aria-label="Open source thread"
              disabled={opening}
              className="h-8 gap-1.5 rounded-[var(--radius-control)] border-border-hairline bg-surface-l3 px-2.5 text-xs font-medium text-ink-primary hover:bg-control-hover"
              onClick={() => void openSource()}
            >
              <span className="hidden sm:inline">Open thread</span>
              <ArrowUpRight className="size-3.5" />
            </Button>
            {menu}
          </PageHeader>
        )}
      />
      {error && (
        <p
          role="alert"
          className="border-b border-status-error/20 bg-status-error/[0.06] px-4 py-2 text-xs text-status-error"
        >
          {error}
        </p>
      )}
      <div className="studio-page-pane min-h-0 flex-1 overflow-hidden">
        {source.connected ? (
          <WorkspaceScope profile={source.profile}>
            <ArtifactBrowser
              key={`${source.owner}:${artifact.taskId}:${artifact.id}`}
              embedded
              taskId={artifact.taskId}
              artifactId={artifact.id}
            />
          </WorkspaceScope>
        ) : source.connecting ? (
          <div
            role="status"
            className="flex h-full items-center justify-center gap-2 text-sm text-ink-secondary"
          >
            <LoaderCircle className="size-4 animate-spin" />
            Connecting to {source.computerName}…
          </div>
        ) : (
          <div className="flex h-full items-center justify-center p-6">
            <div className="w-full max-w-md rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-6 shadow-xs">
              <EmptyState
                icon={<WifiOff />}
                title={`${source.computerName} is offline`}
                description={`Reconnect it to open this ${artifact.fileCount ? 'folder' : artifactFormatLabels[artifact.format].toLowerCase()}. Version ${artifact.revision} was last updated ${shortDate(artifact.updatedAt)}.`}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
