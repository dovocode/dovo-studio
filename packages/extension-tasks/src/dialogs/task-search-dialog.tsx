import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useTaskSearch } from '../list/use-task-search'
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeRecoveryScope, taskIsWorking, watchRuntimeSettled, type Task } from '@dovo/protocol'
import { MessageSquare, Search } from 'lucide-react'
import {
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  cn,
} from '@dovo/studio-ui'
import { isSnoozed } from '../list/task-priority'
import { taskCollectionKey, type TaskEntry, type TaskSource } from '../list/task-collection'
import { switcherThreadGroups } from '../list/task-search'
import { useSearchSubthreads } from '../list/use-search-subthreads'

export type TaskSearchMode = 'tasks' | 'messages'
export type TaskSearchStatusFilter =
  | 'all'
  | 'working'
  | 'waiting'
  | 'needs-input'
  | 'draft'
  | 'settled'
  | 'failed'
export type TaskSearchRoleFilter = 'all' | 'user' | 'assistant'
export type TaskSearchDateFilter = 'all' | '24h' | '7d' | '30d'

export interface TaskSearchFilters {
  projectKey: string
  computerId: string
  status: TaskSearchStatusFilter
  role: TaskSearchRoleFilter
  dateRange: TaskSearchDateFilter
}

const DEFAULT_FILTERS: TaskSearchFilters = {
  projectKey: '',
  computerId: '',
  status: 'all',
  role: 'all',
  dateRange: 'all',
}

export function matchesSearchEntryFilters(
  entry: TaskEntry,
  filters: TaskSearchFilters,
  options?: { role?: string; now?: number; localDraft?: boolean },
): boolean {
  if (filters.projectKey && entry.projectKey !== filters.projectKey) return false
  if (filters.computerId && (entry.source.runtimeId ?? '') !== filters.computerId) return false
  if (filters.role !== 'all' && options?.role && options.role !== filters.role) return false
  if (filters.status !== 'all') {
    const label = (
      switcherEntryStatus(entry, options?.now) || (options?.localDraft ? 'Draft' : '')
    ).toLowerCase()
    if (filters.status === 'working' && label !== 'working' && label !== 'saving changes')
      return false
    if (filters.status === 'waiting' && label !== 'waiting') return false
    if (filters.status === 'needs-input' && label !== 'needs input') return false
    if (filters.status === 'draft' && label !== 'draft') return false
    if (filters.status === 'settled' && label !== 'settled') return false
    if (filters.status === 'failed' && label !== 'failed') return false
  }
  if (filters.dateRange !== 'all') {
    const now = options?.now ?? Date.now()
    const cutoffMs =
      filters.dateRange === '24h'
        ? 24 * 60 * 60 * 1000
        : filters.dateRange === '7d'
          ? 7 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000
    const updated = Date.parse(entry.task.updatedAt || entry.task.createdAt || '')
    if (Number.isFinite(updated) && now - updated > cutoffMs) return false
  }
  return true
}

export function splitSearchHighlight(
  text: string,
  query: string,
): Array<{ text: string; match: boolean }> {
  const terms = [
    ...new Set(
      query
        .trim()
        .split(/\s+/)
        .filter((term) => term.length > 0),
    ),
  ]
  if (!terms.length || !text) return [{ text, match: false }]
  const escaped = terms
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex).filter((part) => part.length > 0)
  return parts.map((part) => ({
    text: part,
    match: terms.some((term) => part.toLowerCase() === term.toLowerCase()),
  }))
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = useMemo(() => splitSearchHighlight(text, query), [text, query])
  return (
    <>
      {parts.map((part, idx) =>
        part.match ? (
          <mark key={idx} className="rounded-[2px] bg-primary/20 px-0.5 text-foreground">
            {part.text}
          </mark>
        ) : (
          <Fragment key={idx}>{part.text}</Fragment>
        ),
      )}
    </>
  )
}

const COMPOSER_RECOVERY_PREFIX = 'dovo.composer-recovery.v1.'

/** Reuse the sidebar's status label vocabulary for thread switcher items. */
export function switcherEntryStatus(entry: TaskEntry, now = Date.now()): string {
  const { task, needsInput } = entry
  if (task.archivedAt) return 'Archived'
  if (task.archived) return 'Settled'
  if (isSnoozed(task, now)) return 'Snoozed'
  if (needsInput) return 'Needs input'
  const working = taskIsWorking(task)
  if (task.bot?.state === 'paused' && !working) return 'Paused'
  if (working) {
    return task.status === 'running' && task.runPhase === 'finalizing'
      ? 'Saving changes'
      : 'Working'
  }
  if (task.waitingForFeedback) return 'Waiting'
  switch (task.status) {
    case 'draft':
      return 'Draft'
    case 'running':
      return task.runPhase === 'finalizing' ? 'Saving changes' : 'Working'
    case 'failed':
      return 'Failed'
    case 'cancelled':
      return 'Stopped'
    default:
      return ''
  }
}

export function isLocalDraftEntry(entry: TaskEntry, localDraftKeys?: ReadonlySet<string>): boolean {
  return entry.task.status === 'draft' || (localDraftKeys ? localDraftKeys.has(entry.key) : false)
}

export function switcherEntryDetail(
  entry: TaskEntry,
  options?: {
    matchingSubthreads?: number
    now?: number
    localDraft?: boolean
  },
): string {
  const status = switcherEntryStatus(entry, options?.now) || (options?.localDraft ? 'Draft' : '')
  const offline =
    !entry.source.online && !!entry.source.runtimeId && (status === 'Draft' || options?.localDraft)
  const attachmentCount =
    status === 'Draft' || options?.localDraft ? (entry.task.draftAttachments?.length ?? 0) : 0
  const matchingSubthreads = options?.matchingSubthreads ?? 0
  return [
    entry.projectName,
    entry.source.name,
    status,
    offline ? 'Offline' : '',
    attachmentCount > 0 ? `${attachmentCount} attachment${attachmentCount === 1 ? '' : 's'}` : '',
    matchingSubthreads > 0
      ? `${matchingSubthreads} matching subthread${matchingSubthreads === 1 ? '' : 's'}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Discover unsaved local startup drafts persisted in composer recovery storage across
 * connected and offline computers without creating threads in workspace state.
 */
export function collectLocalStartupDraftEntries(
  sources: readonly TaskSource[],
  existingEntries: readonly TaskEntry[],
  storage: Pick<Storage, 'length' | 'key' | 'getItem'> | undefined = typeof localStorage !==
  'undefined'
    ? localStorage
    : undefined,
): TaskEntry[] {
  if (!storage || typeof storage.length !== 'number') return []
  const existingKeys = new Set(existingEntries.map((entry) => entry.key))
  const found: TaskEntry[] = []
  const seenKeys = new Set<string>()

  for (const source of sources) {
    const owner = source.connection
      ? { ...source.connection, runtimeId: source.runtimeId ?? undefined }
      : null
    const prefix = `${COMPOSER_RECOVERY_PREFIX}${runtimeRecoveryScope(owner)}.`
    const repoMap = new Map(source.workspace.repositories.map((repo) => [repo.id, repo]))

    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith(prefix)) continue
      const encodedId = key.slice(prefix.length)
      let taskId = ''
      try {
        taskId = decodeURIComponent(encodedId)
      } catch {
        continue
      }
      if (!taskId) continue
      const entryKey = taskCollectionKey(source.runtimeId, taskId)
      if (existingKeys.has(entryKey) || seenKeys.has(entryKey)) continue
      try {
        const raw = storage.getItem(key)
        if (!raw) continue
        const parsed = JSON.parse(raw) as {
          text?: unknown
          startup?: { repositoryId?: unknown; editedAt?: unknown }
        }
        const text = typeof parsed.text === 'string' ? parsed.text : ''
        const repositoryId =
          typeof parsed.startup?.repositoryId === 'string' ? parsed.startup.repositoryId : ''
        const editedAt =
          typeof parsed.startup?.editedAt === 'number' && Number.isFinite(parsed.startup.editedAt)
            ? parsed.startup.editedAt
            : Date.now()
        if (!text.trim() || !repositoryId) continue
        const repository = repoMap.get(repositoryId)
        if (!repository && source.workspace.repositories.length > 0) continue
        const timestamp = new Date(editedAt).toISOString()
        const firstLine = text.trim().split(/\r?\n/)[0]?.slice(0, 80) || 'New thread'
        const draftTask = {
          id: taskId,
          title: firstLine,
          objective: '',
          agentId: '',
          repositoryId,
          status: 'draft',
          draft: text,
          messages: [],
          files: [],
          createdAt: timestamp,
          updatedAt: timestamp,
        } as unknown as Task
        seenKeys.add(entryKey)
        found.push({
          key: entryKey,
          task: draftTask,
          source,
          needsInput: false,
          projectKey: taskCollectionKey(source.runtimeId, repositoryId),
          projectName:
            repository?.kind === 'scratch' ? 'No Project' : (repository?.name ?? 'No Project'),
        })
      } catch {
        // Preserve damaged recovery entries without breaking Quick Open.
      }
    }
  }
  return found
}

export function mergeSwitcherEntries(
  entries: readonly TaskEntry[],
  localDrafts: readonly TaskEntry[] = [],
): { entries: TaskEntry[]; localDraftKeys: Set<string> } {
  const seen = new Set(entries.map((entry) => entry.key))
  const localDraftKeys = new Set<string>()
  const merged = [...entries]
  for (const draft of localDrafts) {
    localDraftKeys.add(draft.key)
    if (!seen.has(draft.key)) {
      seen.add(draft.key)
      merged.unshift(draft)
    }
  }
  return { entries: merged, localDraftKeys }
}

function matchesDraftQuery(entry: TaskEntry, query: string): boolean {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const attachmentNames = (entry.task.draftAttachments ?? [])
    .map((attachment) => attachment.name)
    .join(' ')
  const haystack = [
    entry.task.title,
    entry.task.draft,
    entry.projectName,
    entry.source.name,
    switcherEntryStatus(entry),
    !entry.source.online ? 'offline' : '',
    attachmentNames,
  ]
    .join(' ')
    .toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

/** ⌘P jumps to any task on any computer; ⌘⇧F searches every conversation and opens the
 * message. Arrow keys move and Enter opens. Tab follows normal dialog navigation. */
export function TaskSearchDialog({
  mode,
  entries,
  localDrafts = [],
  onModeChange,
  onClose,
  onSelect,
}: {
  mode: TaskSearchMode | null
  entries: readonly TaskEntry[]
  /** Unsaved local drafts not yet committed to workspace.tasks (e.g. startup drafts). */
  localDrafts?: readonly TaskEntry[]
  onModeChange: (mode: TaskSearchMode) => void
  onClose: () => void
  onSelect: (entry: TaskEntry, messageId?: string) => void
}) {
  const uiText = useInterfaceText()
  const { runtimeRegistry, connection } = useWorkspace()
  const openSearch = !!mode
  const connections = [
    ...new Map(
      [
        ...runtimeRegistry.profiles.map((profile) => profile.connection),
        ...(connection ? [connection] : []),
      ].map((entry) => [JSON.stringify(entry), entry]),
    ).values(),
  ]
  const connectionIdentity = JSON.stringify(connections)
  const searchConnections = useEffectEvent(() => connections)
  useEffect(() => {
    if (!openSearch) return
    const stops = searchConnections().map((entry) => watchRuntimeSettled(entry))
    return () => stops.forEach((stop) => stop())
  }, [openSearch, connectionIdentity])
  const [query, setQuery] = useState('')
  const [activeKey, setActiveKey] = useState('')
  const [showSubthreads, setShowSubthreads] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const listId = useId()
  const lastMode = useRef<TaskSearchMode | null>(null)
  const saved = useRef<
    Partial<
      Record<
        TaskSearchMode,
        {
          query: string
          activeKey: string
          showSubthreads: boolean
          scrollTop: number
        }
      >
    >
  >({})
  const restoring = useRef(false)
  useLayoutEffect(() => {
    const previous = lastMode.current
    lastMode.current = mode
    if (!mode) {
      restoring.current = false
      setQuery('')
      setActiveKey('')
      setShowSubthreads(false)
      return
    }
    if (previous) {
      setActiveKey('')
      restoring.current = false
      return
    }
    const state = saved.current[mode]
    if (!state) return
    setQuery(state.query)
    setActiveKey(state.activeKey)
    setShowSubthreads(state.showSubthreads)
    restoring.current = true
  }, [mode])
  const [bestMatch, setBestMatch] = useState(false)
  const [filters, setFilters] = useState<TaskSearchFilters>(DEFAULT_FILTERS)
  const { entries: switcherEntries, localDraftKeys } = useMemo(
    () => mergeSwitcherEntries(entries, localDrafts),
    [entries, localDrafts],
  )
  const projectOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of switcherEntries) {
      if (entry.projectKey && entry.projectName) map.set(entry.projectKey, entry.projectName)
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [switcherEntries])
  const computerOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of switcherEntries) {
      if (entry.source.runtimeId) map.set(entry.source.runtimeId, entry.source.name)
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [switcherEntries])
  const hasActiveFilters =
    Boolean(filters.projectKey) ||
    Boolean(filters.computerId) ||
    filters.status !== 'all' ||
    filters.role !== 'all' ||
    filters.dateRange !== 'all'
  const search = useTaskSearch(entries, mode === 'messages' ? query : '', bestMatch)
  const searchFailed = search.failures.length > 0
  const altHeld = useSearchSubthreads(mode === 'tasks')
  const revealSubthreads = showSubthreads || altHeld
  const threadGroups = useMemo(() => {
    if (mode !== 'tasks') return []
    const base = switcherThreadGroups(switcherEntries, query)
    const present = new Set(base.map((group) => group.entry.key))
    const extraDraftGroups = switcherEntries
      .filter(
        (entry) =>
          !present.has(entry.key) &&
          isLocalDraftEntry(entry, localDraftKeys) &&
          matchesDraftQuery(entry, query),
      )
      .map((entry) => ({ entry, matches: [] as TaskEntry[] }))
    return [...extraDraftGroups, ...base].filter((group) =>
      matchesSearchEntryFilters(group.entry, filters, {
        localDraft: localDraftKeys.has(group.entry.key),
      }),
    )
  }, [switcherEntries, localDraftKeys, query, mode, filters])
  const matchingSubthreads = threadGroups.some((group) => group.matches.length)
  const results = useMemo(
    () =>
      mode === 'messages'
        ? search.hits
            .filter((hit) =>
              matchesSearchEntryFilters(hit.entry, filters, {
                role: hit.role,
                localDraft: localDraftKeys.has(hit.entry.key),
              }),
            )
            .map((hit) => ({
              key: `${hit.entry.key}:${hit.messageId}`,
              entry: hit.entry,
              messageId: hit.messageId,
              title: hit.entry.task.title,
              detail: switcherEntryDetail(hit.entry),
              snippet: hit.snippet,
              child: false,
            }))
        : threadGroups.flatMap(({ entry, matches }) => {
            const draftEntry = isLocalDraftEntry(entry, localDraftKeys)
            const draftPreview = draftEntry ? entry.task.draft?.trim() : ''
            const displayTitle =
              draftEntry &&
              (!entry.task.title.trim() || entry.task.title === 'New thread') &&
              draftPreview
                ? draftPreview.split(/\r?\n/)[0]
                : entry.task.title
            return [
              {
                key: entry.key,
                entry,
                messageId: undefined,
                title: displayTitle,
                child: false,
                detail: switcherEntryDetail(entry, {
                  matchingSubthreads: matches.length,
                  localDraft: localDraftKeys.has(entry.key),
                }),
                snippet: draftPreview && draftPreview !== displayTitle ? draftPreview : undefined,
              },
              ...(revealSubthreads
                ? matches.map((child) => ({
                    key: child.key,
                    entry: child,
                    messageId: undefined,
                    title: child.task.title,
                    child: true,
                    detail: `Subthread · ${switcherEntryDetail(child)}`,
                    snippet: undefined,
                  }))
                : []),
            ]
          }),
    [threadGroups, localDraftKeys, mode, search.hits, revealSubthreads, filters],
  )
  const activeParent = threadGroups.find((group) =>
    group.matches.some((match) => match.key === activeKey),
  )?.entry.key
  const active = Math.max(
    0,
    results.findIndex(
      (result) => result.key === activeKey || (!revealSubthreads && result.key === activeParent),
    ),
  )

  const scrolledKey = useRef('')
  useLayoutEffect(() => {
    if (!mode || !list.current) {
      scrolledKey.current = ''
      return
    }
    if (restoring.current) {
      const state = saved.current[mode]
      if (!state || query !== state.query || activeKey !== state.activeKey || search.loading) return
      restoring.current = false
      list.current.scrollTop = state.scrollTop
    }
    const key = results[active]?.key ?? ''
    if (key === scrolledKey.current) return
    scrolledKey.current = key
    list.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, activeKey, results, mode, query, search.loading])
  const open = (index: number) => {
    const result = results[index]
    if (!result || !mode) return
    saved.current[mode] = {
      query,
      activeKey: result.key,
      showSubthreads: showSubthreads || result.child,
      scrollTop: list.current?.scrollTop ?? 0,
    }
    onSelect(result.entry, result.messageId)
    onClose()
  }
  return (
    <Dialog open={!!mode} onOpenChange={(value) => !value && onClose()}>
      <DialogContent
        className="top-[18%] flex max-h-[78dvh] max-w-xl translate-y-0 flex-col gap-0 overflow-hidden p-0 [&>.dovo-dialog-close-anchor]:inset-x-2.5 [&>.dovo-dialog-close-anchor]:top-2.5 max-sm:[&>.dovo-dialog-close-anchor]:inset-x-2 max-sm:[&>.dovo-dialog-close-anchor]:top-1.5"
        initialFocus={() => input.current}
      >
        <DialogTitle className="sr-only">
          {mode === 'messages' ? 'Search conversations' : 'Go to thread'}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Type to search, use the arrow keys to choose, and Enter to open.
        </DialogDescription>
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border-hairline pl-3.5 pr-11 max-sm:h-12 max-sm:pr-13">
          {mode === 'messages' ? (
            <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <Input
            ref={input}
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            aria-label={mode === 'messages' ? 'Search conversations' : 'Go to thread'}
            placeholder={mode === 'messages' ? 'Search all conversations…' : 'Go to thread…'}
            value={query}
            onChange={(event) => {
              restoring.current = false
              setActiveKey('')
              setQuery(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                if (!results.length) return
                const step = event.key === 'ArrowDown' ? 1 : -1
                setActiveKey(results[(active + step + results.length) % results.length].key)
              } else if (event.key === 'Enter') {
                event.preventDefault()
                open(active)
              }
            }}
            className="h-9 border-0 bg-transparent px-1 shadow-none focus-visible:outline-none focus-visible:ring-0"
          />
        </div>
        <div className="flex h-7 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-border-hairline bg-surface-l3/40 px-2.5 text-micro max-sm:h-auto max-sm:min-h-11">
          <div
            role="group"
            aria-label="Search scope"
            className="flex shrink-0 items-center gap-0.5"
          >
            {(['tasks', 'messages'] as const).map((scope) => (
              <ToggleButton
                key={scope}
                variant="ghost"
                size="sm"
                data-active={mode === scope || undefined}
                pressed={mode === scope}
                className={cn(
                  'studio-pane-tab h-5.5 px-2 py-0 text-micro text-muted-foreground transition-colors',
                  mode === scope && 'text-foreground',
                )}
                onPressedChange={() => onModeChange(scope)}
              >
                {scope === 'tasks' ? 'Threads' : 'Messages'}
              </ToggleButton>
            ))}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {mode === 'messages' && (
              <div role="group" aria-label="Sort messages" className="flex items-center gap-0.5">
                {[false, true].map((best) => (
                  <ToggleButton
                    key={String(best)}
                    variant="ghost"
                    size="sm"
                    data-active={bestMatch === best || undefined}
                    pressed={bestMatch === best}
                    className={cn(
                      'studio-pane-tab h-5.5 px-2 py-0 text-micro text-muted-foreground transition-colors',
                      bestMatch === best && 'text-foreground',
                    )}
                    onPressedChange={() => setBestMatch(best)}
                  >
                    {best ? 'Best match' : 'Recent'}
                  </ToggleButton>
                ))}
              </div>
            )}
            {matchingSubthreads && (
              <ToggleButton
                variant="ghost"
                size="sm"
                aria-controls={listId}
                data-active={showSubthreads || undefined}
                pressed={showSubthreads}
                className={cn(
                  'studio-pane-tab h-5.5 px-2 py-0 text-left text-micro text-muted-foreground transition-colors',
                  showSubthreads && 'text-foreground',
                )}
                onPressedChange={() => setShowSubthreads((value) => !value)}
              >
                {uiText('Show matching subthreads')}
              </ToggleButton>
            )}
          </div>
        </div>
        <div
          aria-label="Search filters"
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-hairline bg-surface-l2/40 px-2.5 py-1 text-micro"
        >
          {projectOptions.length > 1 && (
            <ChoicePicker
              aria-label="Filter by project"
              className="h-6 w-auto max-w-36 border-border-hairline bg-transparent px-1.5 text-micro"
              value={filters.projectKey}
              onValueChange={(projectKey) => setFilters((prev) => ({ ...prev, projectKey }))}
            >
              <option value="">All projects</option>
              {projectOptions.map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </ChoicePicker>
          )}
          {computerOptions.length > 1 && (
            <ChoicePicker
              aria-label="Filter by computer"
              className="h-6 w-auto max-w-36 border-border-hairline bg-transparent px-1.5 text-micro"
              value={filters.computerId}
              onValueChange={(computerId) => setFilters((prev) => ({ ...prev, computerId }))}
            >
              <option value="">All computers</option>
              {computerOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </ChoicePicker>
          )}
          <ChoicePicker
            aria-label="Filter by status"
            className="h-6 w-auto border-border-hairline bg-transparent px-1.5 text-micro"
            value={filters.status}
            onValueChange={(status) =>
              setFilters((prev) => ({ ...prev, status: status as TaskSearchStatusFilter }))
            }
          >
            <option value="all">Any status</option>
            <option value="working">Working</option>
            <option value="waiting">Waiting</option>
            <option value="needs-input">Needs input</option>
            <option value="draft">Draft</option>
            <option value="settled">Settled</option>
            <option value="failed">Failed</option>
          </ChoicePicker>
          {mode === 'messages' && (
            <ChoicePicker
              aria-label="Filter by speaker role"
              className="h-6 w-auto border-border-hairline bg-transparent px-1.5 text-micro"
              value={filters.role}
              onValueChange={(role) =>
                setFilters((prev) => ({ ...prev, role: role as TaskSearchRoleFilter }))
              }
            >
              <option value="all">Any role</option>
              <option value="user">You</option>
              <option value="assistant">Agent</option>
            </ChoicePicker>
          )}
          <ChoicePicker
            aria-label="Filter by date range"
            className="h-6 w-auto border-border-hairline bg-transparent px-1.5 text-micro"
            value={filters.dateRange}
            onValueChange={(dateRange) =>
              setFilters((prev) => ({ ...prev, dateRange: dateRange as TaskSearchDateFilter }))
            }
          >
            <option value="all">Any time</option>
            <option value="24h">Last 24h</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </ChoicePicker>
          {hasActiveFilters && (
            <button
              type="button"
              className="ml-auto text-micro text-muted-foreground underline hover:text-foreground"
              onClick={() => setFilters(DEFAULT_FILTERS)}
            >
              Clear filters
            </button>
          )}
        </div>
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-busy={search.loading}
          className="h-[min(18rem,40dvh)] min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-1.5"
        >
          {results.map((result, index) => (
            <li
              key={result.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
            >
              <button
                type="button"
                onMouseEnter={() => setActiveKey(result.key)}
                onClick={() => open(index)}
                className={cn(
                  'flex w-full min-w-0 flex-col gap-0.5 rounded-[var(--radius-control)] border border-transparent px-2.5 py-1.5 text-left transition-colors',
                  index === active ? 'studio-nav-selected' : 'hover:bg-control-hover',
                  result.child && 'ml-4 w-[calc(100%-1rem)] border-l border-border-hairline',
                )}
              >
                <span className="truncate text-control font-medium text-foreground">
                  <HighlightedText text={result.title} query={query} />
                </span>
                {result.snippet && (
                  <span className="line-clamp-2 text-micro text-ink-secondary">
                    <HighlightedText text={result.snippet} query={query} />
                  </span>
                )}
                <span className="line-clamp-1 text-micro text-muted-foreground">
                  {result.detail}
                </span>
              </button>
            </li>
          ))}
          {!results.length && !search.loading && (
            <li className="px-3 py-6 text-center text-xs text-muted-foreground">
              {mode === 'messages' && !query.trim()
                ? 'Search all conversations.'
                : search.savedOnly
                  ? uiText('No matches in saved messages.')
                  : searchFailed || search.offline
                    ? 'No matches in available results.'
                    : 'No matches.'}
            </li>
          )}
        </ul>
        <p
          role={searchFailed ? 'alert' : 'status'}
          className={cn(
            'min-h-7 shrink-0 break-words border-t border-border-hairline px-3.5 py-1.5 text-micro [overflow-wrap:anywhere]',
            searchFailed ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {searchFailed ? (
            <>
              {search.failures.map(({ runtimeId, name, error }) => (
                <span key={JSON.stringify(runtimeId)} className="block">
                  {name}: {error}{' '}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      search.retry(runtimeId)
                      input.current?.focus()
                    }}
                  >
                    {uiText('Retry {value0}', { value0: name })}
                  </button>
                </span>
              ))}
              {search.loading && <span role="status"> · Searching other computers…</span>}
            </>
          ) : search.loading ? (
            'Searching conversations…'
          ) : search.offline ? (
            uiText('Offline computers · Showing saved messages for {value0}', {
              value0: search.offlineComputers.join(', '),
            })
          ) : mode === 'messages' && !query.trim() ? (
            'Type to search conversation history.'
          ) : mode === 'messages' && search.hits.length === 50 ? (
            'Showing up to 50 matches. Refine your search for older messages.'
          ) : matchingSubthreads ? (
            'Hold Alt to show matching subthreads.'
          ) : (
            '\u00a0'
          )}
        </p>
      </DialogContent>
    </Dialog>
  )
}
