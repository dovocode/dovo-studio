import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useTaskSearch } from '../list/use-task-search'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { runtimeRecoveryScope, taskIsWorking, watchRuntimeSettled, type Task } from '@dovo/protocol'
import { MessageSquare, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle, Input, cn } from '@dovo/studio-ui'
import { isSnoozed } from '../list/task-priority'
import { taskCollectionKey, type TaskEntry, type TaskSource } from '../list/task-collection'
import { switcherThreadGroups } from '../list/task-search'
import { useSearchSubthreads } from '../list/use-search-subthreads'

export type TaskSearchMode = 'tasks' | 'messages'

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
  const { entries: switcherEntries, localDraftKeys } = useMemo(
    () => mergeSwitcherEntries(entries, localDrafts),
    [entries, localDrafts],
  )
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
    return [...extraDraftGroups, ...base]
  }, [switcherEntries, localDraftKeys, query, mode])
  const matchingSubthreads = threadGroups.some((group) => group.matches.length)
  const results = useMemo(
    () =>
      mode === 'messages'
        ? search.hits.map((hit) => ({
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
    [threadGroups, localDraftKeys, mode, search.hits, revealSubthreads],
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
                  {result.title}
                </span>
                {result.snippet && (
                  <span className="line-clamp-2 text-micro text-ink-secondary">
                    {result.snippet}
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
