import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useDetailTransition } from '@dovo/studio-ui/detail-transition'
import { SearchField } from '@dovo/studio-ui/search-field'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  artifactFile,
  artifactFormatLabels,
  artifactLabel,
  artifactLibrarySchema,
  artifactResponseSchema,
  runtimeComputerName,
  runtimeReachability,
  type ArtifactLibraryEntry,
  type RuntimeProfile,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { useStudioHost, WorkspaceScope, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  Button,
  Checkbox,
  EmptyState,
  IconButton,
  PageHeader,
  ChoicePicker,
  SidebarHeader,
  cn,
  useLeftSidebar,
  useSidebarKeyboard,
} from '@dovo/studio-ui'
import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  Download,
  Layers,
  LayoutGrid,
  Link2,
  List,
  LoaderCircle,
  Pin,
  RotateCw,
  WifiOff,
} from 'lucide-react'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  formatArtifactThreadLink,
  readArtifactLibraryPrefs,
  readPinnedArtifactKeys,
  togglePinnedKey,
  writeArtifactLibraryPrefs,
  writePinnedArtifactKeys,
} from './workspace-surfaces-refinements'
import { ArtifactSnapshot } from './chat/artifact-snapshot'
import { ArtifactLibraryActions } from './chat/artifact-library-actions'
import { ArtifactBrowser } from './chat/artifacts'
import { ArtifactFormatBadge, ArtifactIcon } from './chat/artifact-presentation'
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
  computer: string
  thread: string
  sort: Sort
  layout: 'preview' | 'list'
  selection: Selection | null
} = {
  search: '',
  state: 'all',
  format: 'all',
  computer: 'all',
  thread: 'all',
  sort: 'updated',
  layout: 'preview',
  selection: null,
}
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

function ArtifactRow({ source, artifact, compact = false }: Entry & { compact?: boolean }) {
  if (compact) {
    return (
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <ArtifactIcon format={artifact.format} className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-control font-medium leading-snug text-ink-primary">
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
            <span className="shrink-0 tabular-nums">
              {artifactLabel(artifact)} · v{artifact.revision}
            </span>
            <span aria-hidden="true">·</span>
            <span className="min-w-0 truncate">
              {artifact.threadTitle} · {source.computerName}
              {!source.connected && (source.connecting ? ' · Connecting…' : ' · Offline')}
            </span>
            <ArtifactSharedBadge artifact={artifact} />
          </span>
          {artifact.deleteAt && (
            <span className="mt-0.5 block text-micro text-status-error">
              Scheduled deletion: {new Date(artifact.deleteAt).toLocaleString()}
            </span>
          )}
        </span>
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset">
        <ArtifactIcon format={artifact.format} className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-control font-medium leading-snug text-ink-primary">
            {artifact.title}
          </span>
          <ArtifactSharedBadge artifact={artifact} />
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-micro text-ink-tertiary">
          <span className="shrink-0 tabular-nums text-ink-secondary">
            {artifactLabel(artifact)} · v{artifact.revision}
          </span>
          <span aria-hidden="true">·</span>
          <span className="min-w-0 truncate">{artifact.threadTitle}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <RuntimeIcon icon={source.icon} aria-hidden="true" className="size-3 shrink-0" />
            <span className="truncate">
              {source.computerName}
              {!source.connected && (source.connecting ? ' · Connecting…' : ' · Offline')}
            </span>
          </span>
          <span className="capitalize">· {artifact.threadState}</span>
        </span>
        {artifact.deleteAt && (
          <span className="mt-1 block text-micro text-status-error">
            Scheduled deletion: {new Date(artifact.deleteAt).toLocaleString()}
          </span>
        )}
      </span>
      <time
        className="shrink-0 text-micro tabular-nums text-ink-tertiary"
        dateTime={artifact.updatedAt}
      >
        {shortDate(artifact.updatedAt)}
      </time>
    </div>
  )
}

export default function ArtifactsView() {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const { transition, style: detailStyle } = useDetailTransition()
  const { runtimes, readRuntime, runtimeReadCache } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      runtimes: store.runtimes,
      readRuntime: store.readRuntime,
      runtimeReadCache: store.runtimeReadCache,
    }),
  )
  const storage = (() => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : undefined
    } catch {
      return undefined
    }
  })()
  const storedPrefs = readArtifactLibraryPrefs(storage)
  const [sidebarVisible] = useLeftSidebar()
  const [search, setSearch] = useState(remembered.search)
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: '[data-artifact-row]',
    clearSearch: () => setSearch(''),
  })
  const [state, setState] = useState<ThreadStateFilter>(
    remembered.state !== 'all' ? remembered.state : storedPrefs.state,
  )
  const [format, setFormat] = useState<FormatFilter>(
    remembered.format !== 'all' ? remembered.format : storedPrefs.format,
  )
  const [computerFilter, setComputerFilter] = useState(remembered.computer)
  const [threadFilter, setThreadFilter] = useState(remembered.thread)
  const [sort, setSort] = useState<Sort>(
    remembered.sort !== 'updated' ? remembered.sort : storedPrefs.sort,
  )
  const [layout, setLayout] = useState<'preview' | 'list'>(
    remembered.layout !== 'preview' ? remembered.layout : storedPrefs.layout,
  )
  const [pinnedOnly, setPinnedOnly] = useState<boolean>(storedPrefs.pinnedOnly)
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => readPinnedArtifactKeys(storage))
  const [quickActionNotice, setQuickActionNotice] = useState('')
  const [selection, setSelection] = useState(remembered.selection)
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [batchExporting, setBatchExporting] = useState(false)
  const [batchExportNotice, setBatchExportNotice] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    Object.assign(remembered, {
      search,
      state,
      format,
      computer: computerFilter,
      thread: threadFilter,
      sort,
      layout,
      selection,
    })
    writeArtifactLibraryPrefs(storage, { state, format, sort, layout, pinnedOnly })
  }, [
    search,
    state,
    format,
    computerFilter,
    threadFilter,
    sort,
    layout,
    pinnedOnly,
    selection,
    storage,
  ])
  const togglePin = (key: string) => {
    setPinnedKeys((prev) => {
      const next = togglePinnedKey(prev, key)
      writePinnedArtifactKeys(storage, next)
      return next
    })
  }
  const copyArtifactContent = async (entry: Entry) => {
    if (!entry.source.connected) {
      setQuickActionNotice(`${entry.source.computerName} is offline. Reconnect to copy content.`)
      return
    }
    try {
      const { artifact } = await readRuntime(
        entry.source.profile,
        '/api/artifacts/read',
        { taskId: entry.artifact.taskId, id: entry.artifact.id },
        artifactResponseSchema,
      )
      const text =
        artifact.format === 'mdx' ? (artifact.source ?? artifact.content) : artifact.content
      await copyTextToClipboard(text)
      setQuickActionNotice(`Copied "${artifact.title}" content.`)
    } catch (cause) {
      setQuickActionNotice(cause instanceof Error ? cause.message : 'Could not copy artifact.')
    }
  }
  const copyThreadLink = (entry: Entry) => {
    const linkText = formatArtifactThreadLink({
      computerName: entry.source.computerName,
      threadTitle: entry.artifact.threadTitle,
      taskId: entry.artifact.taskId,
      artifactTitle: entry.artifact.title,
      artifactId: entry.artifact.id,
    })
    void copyTextToClipboard(linkText)
      .then(() => setQuickActionNotice(`Copied thread link for "${entry.artifact.title}".`))
      .catch(() => {})
  }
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
  const entryKey = ({ source, artifact }: Entry) =>
    `${source.owner}:${artifact.taskId}:${artifact.id}`
  const threadOptions = Array.from(
    new Map(entries.map(({ artifact }) => [artifact.taskId, artifact.threadTitle])).entries(),
  ).sort((a, b) => a[1].localeCompare(b[1]))
  const query = search.trim().toLowerCase()
  const matching = entries.filter(
    ({ source, artifact }) =>
      (state === 'all' || artifact.threadState === state) &&
      (computerFilter === 'all' || source.owner === computerFilter) &&
      (threadFilter === 'all' || artifact.taskId === threadFilter) &&
      `${artifact.title} ${artifact.threadTitle} ${source.computerName} ${artifact.format} ${artifactLabel(artifact)} ${artifact.language ?? ''}`
        .toLowerCase()
        .includes(query),
  )
  const pinnedSet = new Set(pinnedKeys)
  const visible = matching
    .filter(
      (entry) =>
        (format === 'all' || entry.artifact.format === format) &&
        (!pinnedOnly || pinnedSet.has(entryKey(entry))),
    )
    .sort((a, b) => {
      const pinDiff = Number(pinnedSet.has(entryKey(b))) - Number(pinnedSet.has(entryKey(a)))
      if (pinDiff !== 0) return pinDiff
      return sort === 'title'
        ? a.artifact.title.localeCompare(b.artifact.title, undefined, { numeric: true })
        : (Date.parse(b.artifact.updatedAt) - Date.parse(a.artifact.updatedAt)) *
            (sort === 'oldest' ? -1 : 1)
    })
  const filtered =
    !!query ||
    state !== 'all' ||
    format !== 'all' ||
    computerFilter !== 'all' ||
    threadFilter !== 'all' ||
    pinnedOnly
  const incomplete = failed.length > 0 || offline.length > 0
  const unavailable = !entries.length && incomplete
  const clearFilters = () => {
    setSearch('')
    setFormat('all')
    setState('all')
    setComputerFilter('all')
    setThreadFilter('all')
    setPinnedOnly(false)
  }
  const toggleSelected = (key: string) =>
    setSelectedKeys((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const selectedEntries = visible.filter((entry) => selectedKeys.has(entryKey(entry)))
  const exportSelected = async () => {
    if (!selectedEntries.length || batchExporting) return
    setBatchExporting(true)
    setBatchExportNotice('')
    try {
      const exported: Array<{
        computer: string
        threadTitle: string
        id: string
        title: string
        format: string
        revision: number
        updatedAt: string
        filename: string
        content: string
      }> = []
      let skipped = 0
      for (const entry of selectedEntries) {
        if (!entry.source.connected) {
          skipped++
          continue
        }
        try {
          const { artifact } = await readRuntime(
            entry.source.profile,
            '/api/artifacts/read',
            { taskId: entry.artifact.taskId, id: entry.artifact.id },
            artifactResponseSchema,
          )
          exported.push({
            computer: entry.source.computerName,
            threadTitle: entry.artifact.threadTitle,
            id: artifact.id,
            title: artifact.title,
            format: artifact.format,
            revision: artifact.revision,
            updatedAt: artifact.updatedAt,
            filename: artifactFile(artifact).name,
            content:
              artifact.format === 'mdx' ? (artifact.source ?? artifact.content) : artifact.content,
          })
        } catch {
          skipped++
        }
      }
      if (!exported.length) {
        setBatchExportNotice(
          'Could not export selected artifacts (computers offline or unavailable).',
        )
        return
      }
      const single = exported.length === 1 ? exported[0] : undefined
      const blob = single
        ? new Blob([single.content], { type: 'text/plain;charset=utf-8' })
        : new Blob(
            [
              JSON.stringify(
                {
                  exportedAt: new Date().toISOString(),
                  count: exported.length,
                  artifacts: exported,
                },
                null,
                2,
              ),
            ],
            { type: 'application/json' },
          )
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = single
        ? single.filename
        : `dovo-artifacts-${new Date().toISOString().slice(0, 10)}.json`
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setBatchExportNotice(
        skipped
          ? `Exported ${exported.length} artifact${exported.length === 1 ? '' : 's'} (${skipped} skipped offline).`
          : `Exported ${exported.length} artifact${exported.length === 1 ? '' : 's'}.`,
      )
    } finally {
      setBatchExporting(false)
    }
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
                    ? 'bg-surface-l3 text-ink-primary hover:bg-surface-l3'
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
                    ? 'bg-surface-l3 text-ink-primary hover:bg-surface-l3'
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
          onKeyDown={selection ? onKeyDown : undefined}
          aria-label="Artifact library"
          style={selection && !sidebarVisible ? { display: 'none' } : undefined}
          className={cn(
            'studio-navigation-sidebar studio-side-panel min-h-0 min-w-0 flex-col',
            selection ? 'hidden w-72 shrink-0 lg:flex' : 'flex flex-1',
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
                  ? 'gap-1.5 px-1.5 pb-2'
                  : 'mx-auto min-h-full w-full max-w-6xl gap-3.5 px-4 py-4 sm:px-6',
              )}
            >
              <div
                className={cn(
                  selection
                    ? 'sticky top-0 z-10 flex flex-col gap-1.5 border-b border-border-hairline bg-sidebar px-0.5 pt-2 pb-1.5'
                    : 'flex min-w-0 flex-wrap items-center gap-1.5 border-b border-border-hairline pb-2.5',
                )}
                aria-label="Artifact filters"
              >
                <SearchField
                  containerClassName={cn('min-w-0', selection ? 'w-full' : 'min-w-36 flex-1')}
                  inputRef={selection ? searchRef : undefined}
                  aria-label="Search artifacts"
                  placeholder={
                    selection ? 'Search artifacts…' : 'Search artifacts, threads or computers…'
                  }
                  value={search}
                  onValueChange={setSearch}
                  className="h-7.5 rounded-[var(--radius-control)] border-border-hairline bg-surface-inset text-xs md:text-xs"
                />
                <div
                  className="flex max-w-full items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&_button]:shrink-0"
                  aria-label="Artifact formats"
                >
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
                        data-active={active || undefined}
                        onPressedChange={() => setFormat(value)}
                        className={cn(
                          'studio-pane-tab rounded-[var(--radius-control)] border border-transparent font-medium transition-colors',
                          selection ? 'h-6.5 gap-1 px-2 text-micro' : 'h-7.5 gap-1 px-2 text-xs',
                          active
                            ? 'text-ink-primary'
                            : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
                        )}
                      >
                        {value !== 'all' && !selection && (
                          <ArtifactIcon format={value} className="size-3 shrink-0" />
                        )}
                        <span>{value === 'all' ? uiText('All') : artifactFormatLabels[value]}</span>
                        <span className="text-micro tabular-nums text-ink-tertiary">{count}</span>
                      </ToggleButton>
                    )
                  })}
                  <ToggleButton
                    aria-label="Pinned artifacts"
                    variant="ghost"
                    size="sm"
                    pressed={pinnedOnly}
                    data-active={pinnedOnly || undefined}
                    onPressedChange={() => setPinnedOnly((prev) => !prev)}
                    className={cn(
                      'studio-pane-tab rounded-[var(--radius-control)] border border-transparent font-medium transition-colors',
                      selection ? 'h-6.5 gap-1 px-2 text-micro' : 'h-7.5 gap-1 px-2 text-xs',
                      pinnedOnly
                        ? 'text-ink-primary'
                        : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
                    )}
                  >
                    <Pin className="size-3 shrink-0" aria-hidden="true" />
                    <span>Pinned</span>
                    <span className="text-micro tabular-nums text-ink-tertiary">
                      {matching.filter((entry) => pinnedSet.has(entryKey(entry))).length}
                    </span>
                  </ToggleButton>
                </div>
                {!selection && (
                  <div className="flex max-w-full flex-wrap items-center gap-1.5">
                    {sources.length > 1 && (
                      <ChoicePicker
                        aria-label="Filter by computer"
                        className="h-7.5 w-auto max-w-44 text-xs"
                        value={computerFilter}
                        onValueChange={setComputerFilter}
                      >
                        <option value="all">All computers</option>
                        {sources.map((source) => (
                          <option key={source.owner} value={source.owner}>
                            {source.computerName}
                          </option>
                        ))}
                      </ChoicePicker>
                    )}
                    {threadOptions.length > 1 && (
                      <ChoicePicker
                        aria-label="Filter by thread"
                        className="h-7.5 w-auto max-w-48 text-xs"
                        value={threadFilter}
                        onValueChange={setThreadFilter}
                      >
                        <option value="all">All threads ({threadOptions.length})</option>
                        {threadOptions.map(([taskId, threadTitle]) => (
                          <option key={taskId} value={taskId}>
                            {threadTitle}
                          </option>
                        ))}
                      </ChoicePicker>
                    )}
                    <ChoicePicker
                      aria-label="Artifact thread state"
                      className="h-7.5 w-auto max-w-full text-xs"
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
                    <ChoicePicker
                      aria-label="Sort artifacts"
                      className="h-7.5 w-auto max-w-full text-xs"
                      value={sort}
                      onValueChange={(value) =>
                        setSort(
                          value === 'title' ? 'title' : value === 'oldest' ? 'oldest' : 'updated',
                        )
                      }
                    >
                      <option value="updated">Recently updated</option>
                      <option value="oldest">Oldest updated</option>
                      <option value="title">Title A to Z</option>
                    </ChoicePicker>
                    {visible.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                        onClick={() => {
                          if (selectedEntries.length === visible.length) {
                            setSelectedKeys(new Set())
                          } else {
                            setSelectedKeys(new Set(visible.map(entryKey)))
                          }
                        }}
                      >
                        {selectedEntries.length === visible.length && visible.length > 0
                          ? 'Clear selection'
                          : 'Select visible'}
                      </Button>
                    )}
                    {selectedEntries.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7.5 gap-1.5 px-2.5 text-xs"
                        disabled={batchExporting}
                        onClick={() => void exportSelected()}
                      >
                        {batchExporting ? (
                          <LoaderCircle className="size-3.5 animate-spin" />
                        ) : (
                          <Download className="size-3.5" />
                        )}
                        Export selected ({selectedEntries.length})
                      </Button>
                    )}
                    {filtered && visible.length > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                        onClick={clearFilters}
                      >
                        {uiText('Clear filters')}
                      </Button>
                    )}
                  </div>
                )}
                {(batchExportNotice || quickActionNotice) && !selection && (
                  <p role="status" className="w-full text-xs text-ink-secondary">
                    {quickActionNotice || batchExportNotice}
                  </p>
                )}
                {selection && filtered && visible.length > 0 && (
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
                      onClick={clearFilters}
                    >
                      {uiText('Clear filters')}
                    </Button>
                  </div>
                )}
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
              {selection ? (
                <div className="flex flex-col gap-0.5">
                  {visible.map((entry) => {
                    const { source, artifact } = entry
                    const current = selected === entry
                    return (
                      <button
                        key={`${source.owner}:${artifact.taskId}:${artifact.id}`}
                        type="button"
                        aria-label={`Open artifact ${artifact.title}`}
                        data-artifact-row=""
                        aria-current={current ? 'true' : undefined}
                        onClick={() => open(entry)}
                        className={cn(
                          'flex w-full min-w-0 items-start rounded-[var(--radius-control)] border border-transparent py-2 pl-3 pr-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          current ? 'studio-nav-selected' : 'hover:bg-control-hover',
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
                      ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,248px),1fr))] gap-3'
                      : 'flex flex-col divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2',
                  )}
                >
                  {visible.map((entry) => {
                    const { source, artifact } = entry
                    const key = entryKey(entry)
                    const checked = selectedKeys.has(key)
                    return (
                      <div
                        key={key}
                        className={cn(
                          'relative flex min-w-0',
                          layout === 'list'
                            ? 'flex-wrap items-center transition-colors hover:bg-surface-l3'
                            : 'flex-col overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 transition-colors hover:border-border-default hover:bg-surface-l3',
                          checked && 'ring-1 ring-primary/60',
                        )}
                      >
                        <Checkbox
                          aria-label={`Select artifact ${artifact.title}`}
                          checked={checked}
                          onCheckedChange={() => toggleSelected(key)}
                          className={cn(
                            'z-10 cursor-pointer',
                            layout === 'list'
                              ? 'ml-3 shrink-0'
                              : 'absolute start-2.5 top-2.5 bg-surface-l2/90',
                          )}
                        />
                        <button
                          type="button"
                          aria-label={`Open artifact ${artifact.title}`}
                          onClick={() => open(entry)}
                          className={cn(
                            'group flex w-full min-w-0 overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                            layout === 'preview'
                              ? 'flex-1 flex-col'
                              : 'flex-1 items-center px-3.5 py-2.5',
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
                              <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                                <div className="flex items-start justify-between gap-2">
                                  <h2 className="line-clamp-1 break-words text-control font-semibold leading-snug text-ink-primary">
                                    {artifact.title}
                                  </h2>
                                  <ArtifactSharedBadge artifact={artifact} />
                                </div>
                                <p className="truncate text-xs text-ink-secondary">
                                  {artifact.threadTitle}
                                </p>
                                <div className="mt-auto flex min-w-0 items-center gap-1.5 pt-1.5 text-micro text-ink-tertiary">
                                  <ArtifactIcon
                                    format={artifact.format}
                                    className="size-3 shrink-0"
                                  />
                                  <span className="shrink-0 tabular-nums">
                                    {artifactLabel(artifact)} · v{artifact.revision}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="min-w-0 flex-1 truncate">
                                    {source.computerName}
                                    {!source.connected &&
                                      (source.connecting ? ' · Connecting…' : ' · Offline')}
                                  </span>
                                  <time
                                    className="shrink-0 tabular-nums"
                                    dateTime={artifact.updatedAt}
                                  >
                                    {shortDate(artifact.updatedAt)}
                                  </time>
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
                              ? 'rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 text-ink-secondary hover:bg-surface-l3 hover:text-ink-primary'
                              : 'text-ink-tertiary hover:text-ink-primary'
                          }
                          renderMenu={(menu) => (
                            <div
                              className={cn(
                                'flex items-center gap-0.5',
                                layout === 'list' ? 'shrink-0 pr-3' : 'absolute end-2 top-2',
                              )}
                            >
                              <IconButton
                                label={
                                  pinnedSet.has(key)
                                    ? `Unpin ${artifact.title}`
                                    : `Pin ${artifact.title}`
                                }
                                aria-pressed={pinnedSet.has(key)}
                                onClick={() => togglePin(key)}
                                className={cn(
                                  'size-7',
                                  layout === 'preview' &&
                                    'rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/90',
                                  pinnedSet.has(key)
                                    ? 'text-ink-accent'
                                    : 'text-ink-tertiary hover:text-ink-primary',
                                )}
                              >
                                <Pin className="size-3.5" />
                              </IconButton>
                              <IconButton
                                label={`Copy content of ${artifact.title}`}
                                disabled={!source.connected}
                                onClick={() => void copyArtifactContent(entry)}
                                className={cn(
                                  'size-7 text-ink-tertiary hover:text-ink-primary',
                                  layout === 'preview' &&
                                    'rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/90',
                                )}
                              >
                                <Copy className="size-3.5" />
                              </IconButton>
                              <IconButton
                                label={`Copy thread link for ${artifact.title}`}
                                onClick={() => copyThreadLink(entry)}
                                className={cn(
                                  'size-7 text-ink-tertiary hover:text-ink-primary',
                                  layout === 'preview' &&
                                    'rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/90',
                                )}
                              >
                                <Link2 className="size-3.5" />
                              </IconButton>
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
  const { switchRuntime } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    switchRuntime: store.switchRuntime,
  }))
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
            <div className="w-full max-w-md rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2 p-6">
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
