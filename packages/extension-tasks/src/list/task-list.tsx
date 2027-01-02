import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { matchesSidebarFocusFilter, type WorkHomeFocusFilter } from '@dovo/studio-core/work-home'
import { BotStrip } from '../bots/bot-strip'
import { ActiveBarriersPill } from './active-barriers-pill'
import { ThreadDisplayOptions } from './thread-display-options'
import { SearchField } from '@dovo/studio-ui/search-field'
import {
  addRecentSearch,
  collectFieldFilterSuggestions,
  groupThreadOverviewItems,
  hasUnviewedTaskCompletion,
  isCaptain,
  promoteSubthreadResultSchema,
  resolveThreadOverviewSections,
  taskHasParentLink,
  taskSnoozeMenuChoices,
  taskIsWorking,
  threadOverviewItemRole,
  threadWaitBarrierListResponseSchema,
  threadWaitBarrierSingleResponseSchema,
  watchRuntimeSettled,
  settledSummaryPageSize,
  supportsSettledSummaryPaging,
  omittedSettledCount,
  type ThreadGroupColor,
  type ThreadOverviewItemStatus,
  type ThreadSectionFilterField,
  type ThreadSectionStatusFilter,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import { partitionThreadGroups, THREAD_GROUP_COLOR_CLASSES } from './thread-groups'
import { WaitForThreadsDialog } from '../chat/wait-for-threads-dialog'
import { LinkSubthreadsDialog } from './link-subthreads-dialog'
import { Schema } from 'effect'
import { settledThreadPreviewLimit } from '@dovo/protocol'
import { useTaskSearch } from './use-task-search'
import { readTaskListViewState, saveTaskListViewState } from './task-list-view-state'
import { flushSync } from 'react-dom'
import { selectTaskKeys } from './task-selection'
import { useStudioHost } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  useConfirmation,
  clientScopeKey,
  readAppPreferences,
  updateAppPreferences,
  latestCompletedTaskTurn,
  resolveTaskAgent,
  useAppPreferences,
} from '@dovo/studio-core'
import { compareTasks, isSnoozed } from '@dovo/studio-core'
import { SidebarHeader, ChoicePicker, useSidebarKeyboard } from '@dovo/studio-ui'
import { ProjectsMenu } from '@dovo/extension-scm/projects'
import {
  SquarePen,
  ChevronDown,
  Compass,
  Monitor,
  Clock,
  X,
  Archive,
  Check,
  Trash2,
} from 'lucide-react'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import { Button, ContextMenu, DropdownMenu } from '@dovo/studio-ui'
import { responses } from '@dovo/studio-core'
import { TaskListRow, type TaskListRowActions, type TaskListWindow } from './task-list-row'
import {
  collectTasks,
  retainTaskOwner,
  hiddenSideDraft,
  taskCollectionKey,
  type TaskEntry,
  type TaskOwner,
  type TaskSource,
} from './task-collection'
import { taskActionClient, useTaskActionStore } from './task-row-actions'
import { archiveTerminalWarning } from './running-terminals'
import { ThreadGroupMenu } from './thread-group-menu'
import { useThreadJump } from './use-thread-jump'
import { buildThreadTree, threadDescendants } from './thread-tree'
import { useCommittedCallback } from '../detail/use-committed-callback'
import { captainAttachSupported, captainsSupported } from '../captains/captain-actions'
import { startCaptainWatchingThreads } from '../captains/start-captain-watching'
import { MoveToDirectorButton, MoveToDirectorMenu } from '../directors/move-to-director'
// Below this, every open row renders; above it, rows mount near the viewport.
const windowedRowCount = 80
const selectionActions = [
  { id: 'archive', label: 'Archive' },
  { id: 'reopen', label: 'Reopen' },
  { id: 'snooze', label: 'Snooze' },
  { id: 'read', label: 'Mark as read' },
  { id: 'unread', label: 'Mark as unread' },
  { id: 'delete', label: 'Delete' },
] as const
export function TaskList({
  projectId,
  onProjectChange,
  selectedId,
  onSelect,
  onCreate,
  onNewThread,
  onDeselect,
  onOrderChange,
  onSplit,
  onTemplate,
  sources,
  temporaryEntry,
  activeRuntimeId,
  busy,
  error,
}: {
  projectId: string
  onProjectChange: (id: string) => void
  selectedId: string
  onSelect: (entry: TaskEntry) => void
  onCreate: (projectId?: string) => void
  onNewThread: () => void
  onDeselect: () => void
  /** The tasks in the order they appear in open groups, for keyboard task switching. */
  onOrderChange?: (entries: TaskEntry[]) => void
  /** Opens a task next to the current one. */
  onSplit?: (entry: TaskEntry) => void
  /** Starts a new task in the entry's project from one of its templates. */
  onTemplate?: (entry: TaskEntry, templateId: string) => void
  sources: TaskSource[]
  /** An untouched composer draft, visible without workspace persistence or bulk actions. */
  temporaryEntry?: TaskEntry
  activeRuntimeId: string | null
  busy: boolean
  error: string
}) {
  const uiText = useInterfaceText()

  const host = useStudioHost()
  const store = useTaskActionStore()
  const scope = JSON.stringify([activeRuntimeId, clientScopeKey(store.connection)])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const currentSources = useRef(sources)
  currentSources.current = sources
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [selected, setSelected] = useApplicationState<Set<string>>(() => new Set())
  const [showAllSettled, setShowAllSettled] = useApplicationState(false)
  const [settledLimit, setSettledLimit] = useApplicationState(settledSummaryPageSize)
  const selecting = selected.size > 0
  const selectionAnchor = useRef<string | null>(null)
  const bulkLock = useRef(false)
  const [bulkBusy, setBulkBusy] = useApplicationState(false)
  const [barrierDialogOpen, setBarrierDialogOpen] = useState(false)
  const [barrierBusy, setBarrierBusy] = useState(false)
  const [barrierError, setBarrierError] = useState('')
  const canCreateBarriers = sources.some(
    (source) => source.online && source.snapshot?.threadBarriersSupported === true,
  )
  const captainSource = useMemo(
    () =>
      sources.find(
        (source) =>
          source.runtimeId === activeRuntimeId &&
          source.online &&
          captainsSupported(source.snapshot) &&
          captainAttachSupported(source.snapshot),
      ) ??
      sources.find(
        (source) =>
          source.online &&
          captainsSupported(source.snapshot) &&
          captainAttachSupported(source.snapshot),
      ),
    [sources, activeRuntimeId],
  )
  const [waitingBarriers, setWaitingBarriers] = useState<
    { runtimeId: string | null; barrier: ThreadWaitBarrier }[]
  >([])
  const barrierSourcesKey = sources
    .filter((source) => source.online && source.snapshot?.threadBarriersSupported === true)
    .map((source) => source.runtimeId ?? '')
    .join('|')
  const watchedBarrierTargetKey = useMemo(() => {
    if (!waitingBarriers.length) return ''
    const statusByTaskKey = new Map(
      sources.flatMap((source) =>
        source.workspace.tasks.map(
          (task) => [taskCollectionKey(source.runtimeId, task.id), task.status] as const,
        ),
      ),
    )
    return waitingBarriers
      .flatMap(({ runtimeId, barrier }) =>
        barrier.targets.map((target) => {
          const key = taskCollectionKey(runtimeId, target.taskId)
          return `${key}:${statusByTaskKey.get(key) ?? ''}`
        }),
      )
      .join('|')
  }, [waitingBarriers, sources])
  const sourcesRef = useRef(sources)
  sourcesRef.current = sources
  const storeRef = useRef(store)
  storeRef.current = store
  useEffect(() => {
    const supportedSources = sourcesRef.current.filter(
      (source) => source.online && source.snapshot?.threadBarriersSupported === true,
    )
    if (!supportedSources.length) {
      setWaitingBarriers((previous) => (previous.length ? [] : previous))
      return
    }
    let active = true
    const load = () => {
      const currentSources = sourcesRef.current.filter(
        (source) => source.online && source.snapshot?.threadBarriersSupported === true,
      )
      void Promise.all(
        currentSources.map((source) =>
          taskActionClient(storeRef.current, source)
            .request(
              '/api/tasks/barriers/list',
              { status: 'waiting' },
              threadWaitBarrierListResponseSchema,
            )
            .then((res) =>
              res.barriers
                .filter((barrier) => barrier.status === 'waiting')
                .map((barrier) => ({ runtimeId: source.runtimeId, barrier })),
            )
            .catch(() => [] as { runtimeId: string | null; barrier: ThreadWaitBarrier }[]),
        ),
      ).then((results) => {
        if (!active) return
        const next = results.flat()
        setWaitingBarriers((previous) =>
          previous.length === 0 && next.length === 0
            ? previous
            : JSON.stringify(previous) === JSON.stringify(next)
              ? previous
              : next,
        )
      })
    }
    load()
    window.addEventListener('dovo:barriers-changed', load)
    return () => {
      active = false
      window.removeEventListener('dovo:barriers-changed', load)
    }
  }, [barrierSourcesKey, watchedBarrierTargetKey])
  const waitingBarrierTaskKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const { runtimeId, barrier } of waitingBarriers) {
      if (barrier.action.kind === 'send') {
        keys.add(taskCollectionKey(runtimeId, barrier.action.taskId))
      }
    }
    return keys
  }, [waitingBarriers])
  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkError, setLinkError] = useState('')
  const canLinkParents = sources.some(
    (source) => source.online && source.snapshot?.threadParentLinkingSupported === true,
  )
  const canPromoteSubthreads = sources.some(
    (source) => source.online && source.snapshot?.subthreadPromotionSupported === true,
  )
  const allEntries = useMemo(() => {
    const entries = collectTasks(sources)
    return temporaryEntry && !entries.some((entry) => entry.key === temporaryEntry.key)
      ? [temporaryEntry, ...entries]
      : entries
  }, [sources, temporaryEntry])
  const [selectedEnvironment, setEnvironment, environmentRef] = useApplicationState(
    () => readTaskListViewState(host).environment ?? '',
  )
  const environment = sources.length === 1 ? '' : selectedEnvironment
  const retainThreadTree = useMemo(() => {
    let previous: ReturnType<typeof buildThreadTree<TaskEntry>> | undefined
    return (
      entries: readonly TaskEntry[],
      include: (entry: TaskEntry) => boolean,
      options: Parameters<typeof buildThreadTree<TaskEntry>>[3],
    ) => {
      previous = buildThreadTree(entries, previous?.nodes, include, options)
      return previous
    }
  }, [])
  const scopeMatches = useMemo(
    () => (entry: TaskEntry) =>
      !entry.task.archivedAt &&
      !entry.task.bot &&
      (!environment || JSON.stringify(entry.source.runtimeId) === environment) &&
      (!projectId ||
        entry.projectKey === projectId ||
        entry.source.workspace.repositories.some(
          (repo) =>
            repo.id === entry.task.repositoryId &&
            ((projectId === 'scratch' && repo.kind === 'scratch') ||
              (!!repo.gitIdentity && `git:${repo.gitIdentity}` === projectId)),
        )),
    [environment, projectId],
  )
  const threadTree = useMemo(
    () =>
      retainThreadTree(
        allEntries.filter((entry) => !entry.task.bot),
        scopeMatches,
        {
          runtimeIds: new Map(
            sources.flatMap((source) =>
              source.snapshot?.runtimeId
                ? [[source.snapshot.runtimeId, source.runtimeId] as const]
                : [],
            ),
          ),
          includeSnapshot: (child) =>
            (!environment || JSON.stringify(child.runtimeId) === environment) &&
            (!projectId ||
              JSON.stringify([child.runtimeId, child.repositoryId]) === projectId ||
              (projectId === 'scratch' && child.projectKind === 'scratch') ||
              (!!child.projectIdentity && `git:${child.projectIdentity}` === projectId)),
        },
      ),
    [allEntries, retainThreadTree, scopeMatches, sources, environment, projectId],
  )
  const entries = threadTree.roots
  const retainOwners = useMemo(() => {
    let previous = new Map<string | null, TaskOwner>()
    return (next: readonly TaskSource[]) => {
      previous = new Map(
        next.map((source) => [
          source.runtimeId,
          retainTaskOwner(previous.get(source.runtimeId), source),
        ]),
      )
      return previous
    }
  }, [])
  const owners = useMemo(() => retainOwners(sources), [sources, retainOwners])
  const rowFacts = useMemo(
    () =>
      new Map(
        sources.map((source) => {
          const terminals = new Map<string, number>()
          for (const terminal of source.snapshot?.terminals ?? [])
            if (!terminal.exited)
              terminals.set(terminal.taskId, (terminals.get(terminal.taskId) ?? 0) + 1)
          return [
            source.runtimeId,
            {
              input: new Set(
                [...(source.snapshot?.questions ?? []), ...(source.snapshot?.approvals ?? [])].map(
                  (request) => request.taskId,
                ),
              ),
              terminals,
            },
          ]
        }),
      ),
    [sources],
  )
  const selectedEntry = allEntries.find((entry) => entry.key === selectedId)
  const selectedMainKey = useMemo(() => {
    if (!selectedEntry || selectedEntry.key === temporaryEntry?.key) return ''
    return threadTree.rootKeys.get(selectedEntry.key) ?? selectedEntry.key
  }, [threadTree, selectedEntry, temporaryEntry])
  // Rows keep their own labels current; the list only regroups when a snooze ends.
  const [now, setNow] = useApplicationState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const needsInput = useMemo(
    () => new Set(entries.filter((entry) => entry.needsInput).map((entry) => entry.key)),
    [entries],
  )
  const [query, setQuery, queryRef] = useApplicationState(
      () => readTaskListViewState(host).query ?? '',
    ),
    [focusFilter, setFocusFilter] = useState<WorkHomeFocusFilter>('all'),
    [actionError, setActionError] = useApplicationState('')
  const preferences = useAppPreferences()
  const sort = preferences.taskSort
  const grouping = preferences.taskGrouping
  const density = preferences.threadDensity
  const scroll = useRef<HTMLDivElement>(null)
  // Rows measure against the container after it commits; a ref is attached after their effects.
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null)
  const attachScroll = useCallback((element: HTMLDivElement | null) => {
    scroll.current = element
    setScrollRoot(element)
  }, [])
  const scrollTop = useRef(readTaskListViewState(host).scrollTop ?? 0)
  const rowHeights = useRef(new Map<string, number>(readTaskListViewState(host).rowHeights))
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scrollTop.current
  }, [])
  useEffect(
    () => () =>
      saveTaskListViewState(host, {
        query: queryRef.current,
        environment: environmentRef.current,
        scrollTop: scrollTop.current,
        rowHeights: [...rowHeights.current],
      }),
    [host, queryRef, environmentRef],
  )
  const projects = useMemo(
    () => new Map(entries.map((entry) => [entry.projectKey, entry.projectName])),
    [entries],
  )
  const listLimit =
    projectId || query.trim() || selecting || !!environment || !supportsSettledSummaryPaging(sort)
      ? undefined
      : settledLimit
  const pagingConnections = JSON.stringify(
    sources.flatMap((source) => (source.connection ? [source.connection] : [])),
  )
  const listConnections = useEffectEvent(() =>
    sources.flatMap((source) => (source.connection ? [source.connection] : [])),
  )
  useEffect(() => {
    const stops = listConnections().map((connection) => watchRuntimeSettled(connection, listLimit))
    return () => stops.forEach((stop) => stop())
  }, [pagingConnections, listLimit])
  const omittedSettled = useMemo(
    () =>
      listLimit === undefined
        ? 0
        : omittedSettledCount(
            sources.map((source) => ({
              runtimeId:
                source.snapshot?.runtimeId ??
                source.connection?.runtimeId ??
                source.runtimeId ??
                '',
              tasks: source.workspace.tasks,
              page: source.snapshot?.olderSettled,
            })),
          ),
    [listLimit, sources],
  )
  const deferredQuery = useDeferredValue(query)
  const search = useTaskSearch(allEntries, deferredQuery)
  const searchIdentity = JSON.stringify([...search.keys].sort())
  const focusCounts = useMemo(() => {
    let needsYouCount = 0
    let workingCount = 0
    let readyCount = 0
    for (const entry of entries) {
      if (entry.task.bot || entry.key === temporaryEntry?.key) continue
      const facts = { needsInput: entry.needsInput, now }
      if (matchesSidebarFocusFilter(entry.task, 'needs-you', facts)) needsYouCount++
      if (matchesSidebarFocusFilter(entry.task, 'working', facts)) workingCount++
      if (matchesSidebarFocusFilter(entry.task, 'ready', facts)) readyCount++
    }
    return { needsYouCount, workingCount, readyCount }
  }, [entries, temporaryEntry?.key, now])
  useEffect(() => {
    if (focusFilter === 'needs-you' && focusCounts.needsYouCount === 0) setFocusFilter('all')
    else if (focusFilter === 'working' && focusCounts.workingCount === 0) setFocusFilter('all')
    else if (focusFilter === 'ready' && focusCounts.readyCount === 0) setFocusFilter('all')
  }, [focusFilter, focusCounts.needsYouCount, focusCounts.workingCount, focusCounts.readyCount])
  const tasks = useMemo(() => {
    const needle = deferredQuery.toLowerCase()
    return (
      entries
        .filter((entry) => !entry.task.bot)
        // Never-started side chat drafts live in their parent's side chats; search still finds them.
        .filter((entry) => !!needle || entry.key === selectedId || !hiddenSideDraft(entry))
        .filter(
          (entry) =>
            focusFilter === 'all' ||
            entry.key === temporaryEntry?.key ||
            matchesSidebarFocusFilter(entry.task, focusFilter, {
              needsInput: entry.needsInput,
              now,
            }),
        )
        .filter(
          ({ task: t, source, key, projectKey, projectName }) =>
            key === temporaryEntry?.key ||
            (key === selectedId && t.status === 'draft' && !t.archivedAt) ||
            ((threadTree.contextKeys.has(key) ||
              ((!projectId ||
                projectKey === projectId ||
                source.workspace.repositories.some(
                  (repo) =>
                    repo.id === t.repositoryId &&
                    ((projectId === 'scratch' && repo.kind === 'scratch') ||
                      (!!repo.gitIdentity && `git:${repo.gitIdentity}` === projectId)),
                )) &&
                (!environment || JSON.stringify(source.runtimeId) === environment))) &&
              (!t.archivedAt || threadTree.contextKeys.has(key)) &&
              (!needle ||
                [
                  t.title,
                  t.checkoutBranch ??
                    source.workspace.repositories.find((r) => r.id === t.repositoryId)?.branch ??
                    '',
                  resolveTaskAgent(t, source.workspace.agents)?.name ?? '',
                  source.name,
                  projectName,
                ].some((text) => text.toLowerCase().includes(needle)) ||
                search.keys.has(key) ||
                threadDescendants(threadTree.nodes.get(key)?.children ?? []).some(
                  (child) =>
                    `${child.title} ${child.computerName}`.toLowerCase().includes(needle) ||
                    search.keys.has(child.key),
                ) ||
                t.messages.some((message) => message.text.toLowerCase().includes(needle)))),
        )
        // Build each sort key once, rather than twice per comparison.
        .map((entry) => ({
          entry,
          task: { ...entry.task, id: entry.key, repositoryId: entry.projectKey },
        }))
        .sort((a, b) => compareTasks(a.task, b.task, sort, needsInput, projects))
        .map(({ entry }) => entry)
    )
  }, [
    entries,
    temporaryEntry,
    selectedId,
    projectId,
    environment,
    deferredQuery,
    focusFilter,
    now,
    sort,
    needsInput,
    projects,
    searchIdentity,
    threadTree,
  ])
  const selectedEntries = entries.filter((entry) => selected.has(entry.key))
  const eligibleCaptainEntries = selectedEntries.filter(
    ({ task }) => !task.bot && !task.replica && !task.archivedAt,
  )
  const canStartCaptainSelection = Boolean(captainSource && eligibleCaptainEntries.length > 0)
  const startCaptainFromSelection = useCommittedCallback(async () => {
    if (!captainSource || !eligibleCaptainEntries.length || bulkBusy) return
    setBulkBusy(true)
    setActionError('')
    try {
      await startCaptainWatchingThreads({
        store,
        activeSource: captainSource,
        entries: eligibleCaptainEntries,
        host,
      })
      setSelected(new Set())
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (mounted.current) setBulkBusy(false)
    }
  })
  const readMoveSelection = useCommittedCallback(() => ({
    entries: eligibleCaptainEntries,
    sources,
  }))
  const hasLinkedSelected = selectedEntries.some((entry) => taskHasParentLink(entry.task))
  const confirm = useConfirmation(
    JSON.stringify([scope, selectedEntries.map((entry) => entry.key)]),
  )
  const bulk = async (
    action: 'archive' | 'reopen' | 'snooze' | 'delete' | 'read' | 'unread',
    until?: string,
  ) => {
    if (!selectedEntries.length || bulkLock.current) return
    if (action === 'snooze' && until === undefined) throw new Error('Choose a snooze duration.')
    bulkLock.current = true
    setBulkBusy(true)
    setActionError('')
    const capturedEntries = selectedEntries
    let confirmed = 0
    let inFlight: TaskEntry | undefined
    const isCurrent = () => mounted.current && currentScope.current === scope
    const sourceIsCurrent = (entry: TaskEntry) => {
      const current = currentSources.current.find(
        (source) => source.runtimeId === entry.source.runtimeId,
      )
      return (
        current?.online &&
        current.address === entry.source.address &&
        clientScopeKey(current.connection ?? null) ===
          clientScopeKey(entry.source.connection ?? null) &&
        current.workspace.tasks.some((task) => task.id === entry.task.id)
      )
    }
    try {
      if (
        action === 'delete' &&
        !(await confirm({
          title: `Delete ${capturedEntries.length} selected threads?`,
          description:
            'This cannot be undone. Clean Dovo-created worktrees follow each computer’s cleanup setting.',
          confirmLabel: 'Delete threads',
          destructive: true,
        }))
      )
        return
      const running =
        action === 'archive' &&
        archiveTerminalWarning(
          capturedEntries.map(({ task, source }) => ({
            task,
            terminals: source.snapshot?.terminals ?? [],
          })),
        )
      if (running) {
        const confirmed = await confirm({
          title: uiText('Stop {value0} running terminals and archive {value1} threads?', {
            value0: running.count,
            value1: capturedEntries.length,
          }),
          description: uiText('Archiving stops these programs. Cancel to keep them running.'),
          details: running.details,
          confirmLabel: uiText('Stop and archive'),
          destructive: true,
        })
        if (!confirmed) return
      } else if (
        action === 'archive' &&
        readAppPreferences().confirmArchive &&
        !(await confirm({
          title: `Archive ${capturedEntries.length} selected threads?`,
          description: 'You can restore them from Settings → Archived threads.',
          confirmLabel: 'Archive threads',
        }))
      )
        return
      for (const entry of capturedEntries) {
        if (!isCurrent()) return
        if (!sourceIsCurrent(entry)) {
          setActionError(
            `${confirmed} confirmed · ${capturedEntries.length - confirmed} not attempted. The selection changed or ${entry.source.name} is unavailable.`,
          )
          await store.refreshRuntimes().catch(() => undefined)
          return
        }
        const client = taskActionClient(store, entry.source)
        inFlight = entry
        if (action === 'archive' || action === 'delete')
          await client.request('/api/tasks/lifecycle', { id: entry.task.id, action }, responses.ok)
        else if (action === 'read' || action === 'unread') {
          const turn = latestCompletedTaskTurn(entry.task)
          if (!turn) throw new Error('This thread has no completed turn to mark.')
          if (action === 'unread' && entry.key === selectedId) flushSync(onDeselect)
          await client.request(
            '/api/tasks/viewed',
            {
              id: entry.task.id,
              turnId: turn.id,
              viewed: action === 'read',
              expectedRevision: entry.task.viewedRevision ?? 0,
            },
            responses.ok,
          )
        } else if (action === 'reopen') {
          if (entry.task.archivedAt)
            await client.request(
              '/api/tasks/lifecycle',
              { id: entry.task.id, action: 'restore' },
              responses.ok,
            )
          else await client.patch(entry.task, { archived: false, snoozedUntil: null })
        } else if (until)
          await client.patch(entry.task, {
            snoozedUntil: until,
          })
        confirmed += 1
        inFlight = undefined
        if (!isCurrent()) return
        if ((action === 'archive' || action === 'delete') && entry.key === selectedMainKey)
          onDeselect()
        setSelected((current) => {
          const remaining = new Set(current)
          remaining.delete(entry.key)
          return remaining
        })
      }
      setSelected(new Set())
      await store.refreshRuntimes().catch(() => undefined)
    } catch (cause) {
      if (!isCurrent()) return
      const reason = cause instanceof Error ? cause.message : String(cause)
      const remaining = capturedEntries.length - confirmed - (inFlight ? 1 : 0)
      setActionError(
        `${confirmed} confirmed · ${remaining} not attempted.${inFlight ? ` Could not confirm “${inFlight.task.title}” on ${inFlight.source.name}. Check its state before retrying.` : ''} ${reason}`,
      )
      await store.refreshRuntimes().catch(() => undefined)
    } finally {
      bulkLock.current = false
      if (mounted.current) setBulkBusy(false)
    }
  }
  const threadFilterSuggestions = useMemo(
    () =>
      collectFieldFilterSuggestions<ThreadSectionFilterField, TaskEntry>(tasks, {
        project: (entry) => entry.projectName,
        computer: (entry) => entry.source.name,
        branch: (entry) => entry.task.checkoutBranch,
        provider: (entry) =>
          resolveTaskAgent(entry.task, entry.source.workspace.agents)?.provider ??
          entry.task.harness?.provider ??
          entry.task.harnessHandoff?.provider,
        model: (entry) =>
          resolveTaskAgent(entry.task, entry.source.workspace.agents)?.model ??
          entry.task.harness?.model,
      }),
    [tasks],
  )
  const revealedEntryKey =
    temporaryEntry?.key ?? (selectedEntry?.task.status === 'draft' ? selectedMainKey : undefined)
  const groups = useMemo(() => {
    const sectionOpen = (id: string) => !preferences.collapsedThreadSections.includes(id)
    const sectionConfig = resolveThreadOverviewSections(
      preferences.threadOverviewSections,
      preferences.threadSectionOrder,
    )

    const { sections: runtimeThreadGroups, ungrouped } = partitionThreadGroups(sources, tasks)
    const threadGroupSections = runtimeThreadGroups.map((group) => ({
      id: group.id,
      name: group.name,
      tasks: group.tasks,
      open: group.tasks.some((entry) => entry.key === revealedEntryKey) || sectionOpen(group.id),
      ...(group.color ? { color: group.color } : {}),
    }))

    const isEntryWaiting = (entry: TaskEntry) =>
      Boolean(entry.task.waitingForFeedback || waitingBarrierTaskKeys.has(entry.key))
    const classifyStatus = (entry: TaskEntry): ThreadOverviewItemStatus => {
      if (entry.task.archived || entry.task.archivedAt) return 'settled'
      if (entry.needsInput) return 'needs-input'
      if (isSnoozed(entry.task, now)) return 'snoozed'
      if (isEntryWaiting(entry) && !taskIsWorking(entry.task)) return 'waiting'
      if (taskIsWorking(entry.task)) return 'working'
      return 'active'
    }

    const classified = ungrouped.map((entry) => {
      const agent = resolveTaskAgent(entry.task, entry.source.workspace.agents)
      return {
        entry,
        kind: isCaptain(entry.task) ? ('captain' as const) : ('thread' as const),
        pinned: Boolean(entry.task.pinned),
        status: classifyStatus(entry),
        project: entry.projectName,
        computer: entry.source.name,
        branch: entry.task.checkoutBranch,
        provider:
          agent?.provider ?? entry.task.harness?.provider ?? entry.task.harnessHandoff?.provider,
        model: agent?.model ?? entry.task.harness?.model,
        title: entry.task.title,
        role: threadOverviewItemRole(entry.task),
        hasPr: Boolean(entry.task.pullRequest),
        unread: hasUnviewedTaskCompletion(entry.task),
        failed: entry.task.status === 'failed',
        offline: !entry.source.online,
      }
    })
    const waitingTaskKeySet = new Set(
      classified
        .filter((item) => item.status === 'waiting' && !(sectionConfig.pinAllOnTop && item.pinned))
        .map((item) => item.entry.key),
    )
    const normalizedQuery = query.trim().toLowerCase()
    const visibleStandaloneBarriers = waitingBarriers.filter(({ runtimeId, barrier }) => {
      if (environment && JSON.stringify(runtimeId) !== environment) return false
      if (
        barrier.action.kind === 'send' &&
        waitingTaskKeySet.has(taskCollectionKey(runtimeId, barrier.action.taskId))
      ) {
        return false
      }
      if (normalizedQuery) {
        const title = barrier.action.kind === 'new-thread' ? (barrier.action.title ?? '') : ''
        const haystack =
          `${title} ${barrier.action.prompt} ${barrier.targets.map((t) => t.title ?? t.taskId).join(' ')}`.toLowerCase()
        if (!haystack.includes(normalizedQuery)) return false
      }
      return true
    })

    const keepEmptyIds = new Set<string>()
    if (visibleStandaloneBarriers.length > 0) keepEmptyIds.add('waiting')
    if (omittedSettled > 0) keepEmptyIds.add('settled')

    const { sections: groupedSections } = groupThreadOverviewItems(classified, sectionConfig, {
      groupWorking: preferences.workingSection,
      keepEmptyIds,
    })

    type ListGroup = {
      id: string
      name: string
      status?: ThreadSectionStatusFilter
      tasks: TaskEntry[]
      open: boolean
      total?: number
      color?: ThreadGroupColor
    }

    const result: ListGroup[] = []
    let insertedThreadGroups = false
    const insertThreadGroups = () => {
      if (insertedThreadGroups || threadGroupSections.length === 0) return
      insertedThreadGroups = true
      result.push(...threadGroupSections)
    }

    for (const section of groupedSections) {
      if (section.id === 'active') insertThreadGroups()
      const entriesInSection = section.items.map((item) => item.entry)

      if (section.id === 'active' && grouping === 'project') {
        const byProject = new Map<string, { id: string; name: string; tasks: TaskEntry[] }>()
        for (const entry of entriesInSection) {
          const repository = entry.source.workspace.repositories.find(
            (repo) => repo.id === entry.task.repositoryId,
          )
          const key = preferences.projectGrouping
            ? repository?.kind === 'scratch'
              ? 'scratch'
              : (repository?.gitIdentity ?? entry.projectKey)
            : entry.projectKey
          const group = byProject.get(key) ?? {
            id: `project:${key}`,
            name: entry.projectName,
            tasks: [],
          }
          group.tasks.push(entry)
          byProject.set(key, group)
        }
        result.push(
          ...[...byProject.values()]
            .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
            .map((group) => ({
              ...group,
              open:
                group.tasks.some((entry) => entry.key === revealedEntryKey) ||
                sectionOpen(group.id),
            })),
        )
        continue
      }

      if (section.status === 'settled') {
        const limit =
          showAllSettled || query.trim() || selecting ? undefined : settledThreadPreviewLimit
        const sliced = entriesInSection.slice(0, limit)
        const total = entriesInSection.length + (section.id === 'settled' ? omittedSettled : 0)
        result.push({
          id: section.id,
          name: section.name,
          status: section.status,
          tasks: sliced,
          total,
          open:
            entriesInSection.some((entry) => entry.key === revealedEntryKey) ||
            sectionOpen(section.id),
        })
        continue
      }

      if (section.id === 'waiting') {
        result.push({
          id: section.id,
          name: section.name,
          status: section.status,
          tasks: entriesInSection,
          ...(visibleStandaloneBarriers.length
            ? { total: entriesInSection.length + visibleStandaloneBarriers.length }
            : {}),
          open:
            entriesInSection.some((entry) => entry.key === revealedEntryKey) ||
            sectionOpen(section.id),
        })
        continue
      }

      result.push({
        id: section.id,
        name: section.name,
        status: section.status,
        tasks: entriesInSection,
        open:
          entriesInSection.some((entry) => entry.key === revealedEntryKey) ||
          sectionOpen(section.id),
      })
    }

    if (!insertedThreadGroups && threadGroupSections.length > 0) {
      const insertAt = result.findIndex(
        (group) => group.id !== 'pinned' && group.id !== 'needs-input' && group.id !== 'captains',
      )
      if (insertAt < 0) result.push(...threadGroupSections)
      else result.splice(insertAt, 0, ...threadGroupSections)
    }

    if (visibleStandaloneBarriers.length > 0 && !result.some((group) => group.id === 'waiting')) {
      result.push({
        id: 'waiting',
        name: 'Waiting',
        status: 'waiting',
        tasks: [],
        total: visibleStandaloneBarriers.length,
        open: sectionOpen('waiting'),
      })
    }

    return result
  }, [
    sources,
    tasks,
    now,
    grouping,
    preferences.projectGrouping,
    preferences.workingSection,
    preferences.threadOverviewSections,
    preferences.threadSectionOrder,
    preferences.collapsedThreadSections,
    revealedEntryKey,
    showAllSettled,
    omittedSettled,
    query,
    selecting,
    environment,
    waitingBarriers,
    waitingBarrierTaskKeys,
  ])
  const standaloneWaitingBarriers = useMemo(() => {
    const waitingGroup = groups.find((group) => group.id === 'waiting')
    const waitingTaskKeySet = new Set(waitingGroup?.tasks.map((entry) => entry.key) ?? [])
    const normalizedQuery = query.trim().toLowerCase()
    return waitingBarriers.filter(({ runtimeId, barrier }) => {
      if (environment && JSON.stringify(runtimeId) !== environment) return false
      if (
        barrier.action.kind === 'send' &&
        waitingTaskKeySet.has(taskCollectionKey(runtimeId, barrier.action.taskId))
      ) {
        return false
      }
      if (normalizedQuery) {
        const title = barrier.action.kind === 'new-thread' ? (barrier.action.title ?? '') : ''
        const haystack =
          `${title} ${barrier.action.prompt} ${barrier.targets.map((t) => t.title ?? t.taskId).join(' ')}`.toLowerCase()
        if (!haystack.includes(normalizedQuery)) return false
      }
      return true
    })
  }, [groups, waitingBarriers, environment, query])
  useEffect(() => {
    onOrderChange?.(
      groups
        .filter((group) => group.open)
        .flatMap((group) => group.tasks.filter((entry) => entry.key !== temporaryEntry?.key)),
    )
  }, [groups, onOrderChange, temporaryEntry])
  // Rows address commands by key. Each command resolves the latest committed entry, so a row
  // never dispatches an older task or keeps a removed entry alive.
  const entryByKey = useMemo(
    () => new Map(allEntries.map((entry) => [entry.key, entry])),
    [allEntries],
  )
  const withEntry =
    <Args extends unknown[]>(action: (entry: TaskEntry, ...args: Args) => void) =>
    (key: string, ...args: Args) => {
      const entry = entryByKey.get(key)
      if (entry) action(entry, ...args)
    }
  const visibleOrder = () =>
    groups
      .filter((group) => group.open)
      .flatMap((group) =>
        group.tasks.filter((item) => item.key !== temporaryEntry?.key).map((item) => item.key),
      )
  const openRow = useCommittedCallback(withEntry(onSelect))
  const splitRow = useCommittedCallback(withEntry((entry) => onSplit?.(entry)))
  const templateRow = useCommittedCallback(
    withEntry((entry, templateId: string) => onTemplate?.(entry, templateId)),
  )
  const createRow = useCommittedCallback(withEntry((entry) => onCreate(entry.projectKey)))
  const filterRow = useCommittedCallback(
    withEntry((entry) => {
      const repository = entry.source.workspace.repositories.find(
        (repo) => repo.id === entry.task.repositoryId,
      )
      onProjectChange(
        repository?.kind === 'scratch' && preferences.projectGrouping
          ? 'scratch'
          : repository?.gitIdentity
            ? `git:${repository.gitIdentity}`
            : entry.projectKey,
      )
      setQuery('')
    }),
  )
  const deselectRow = useCommittedCallback(() => onDeselect())
  const rowClickCapture = useCommittedCallback((key: string, event: MouseEvent<HTMLDivElement>) => {
    if (bulkBusy || busy || key === temporaryEntry?.key) return
    if (
      !(event.target instanceof Element) ||
      event.target.closest('button') !== event.currentTarget.querySelector('button')
    )
      return
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
      setSelected((current) => (current.size ? new Set() : current))
      selectionAnchor.current = key
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const order = visibleOrder()
    setSelected((current) =>
      selectTaskKeys(
        current.size || !selectedMainKey ? current : new Set([selectedMainKey]),
        key,
        order,
        selectionAnchor.current,
        event.shiftKey,
        !event.shiftKey || event.metaKey || event.ctrlKey,
      ),
    )
    if (!event.shiftKey) selectionAnchor.current = key
  })
  const rowContextMenuCapture = useCommittedCallback((key: string) => {
    if (key !== temporaryEntry?.key && selecting && !selected.has(key) && !bulkBusy)
      setSelected(new Set([key]))
  })
  const rowActions = useMemo<TaskListRowActions>(
    () => ({
      open: openRow,
      split: splitRow,
      template: templateRow,
      create: createRow,
      filter: filterRow,
      deselect: deselectRow,
      error: setActionError,
      projectDeleted: () => onProjectChange('scratch'),
      clickCapture: rowClickCapture,
      contextMenuCapture: rowContextMenuCapture,
    }),
    [
      openRow,
      splitRow,
      templateRow,
      createRow,
      filterRow,
      deselectRow,
      setActionError,
      onProjectChange,
      rowClickCapture,
      rowContextMenuCapture,
    ],
  )
  useThreadJump(scrollRoot, openRow)
  const [emptyBotMount, setEmptyBotMount] = useState<HTMLDivElement | null>(null)
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: '[data-task-row-key][role="button"], [data-task-row-key] button.studio-thread-card',
    clearSearch: () => setQuery(''),
  })
  const rowCount = groups.reduce((count, group) => count + (group.open ? group.tasks.length : 0), 0)
  const rowWindow = useMemo<TaskListWindow>(
    () => ({
      root: scrollRoot,
      scrollTop,
      height: (key, estimate) => rowHeights.current.get(key) ?? estimate,
      measure: (key, height) => {
        if (height) rowHeights.current.set(key, height)
      },
    }),
    [scrollRoot],
  )
  useEffect(() => {
    for (const key of rowHeights.current.keys())
      if (!entryByKey.has(key)) rowHeights.current.delete(key)
  }, [entryByKey])
  const blockedAction = (action: (typeof selectionActions)[number]['id']) =>
    busy ||
    bulkBusy ||
    !selectedEntries.length ||
    selectedEntries.some(
      ({ task, source }) =>
        !!task.replica ||
        !source.online ||
        ((action === 'archive' || action === 'delete' || action === 'reopen') &&
          task.status === 'running') ||
        ((action === 'read' || action === 'unread') &&
          (!latestCompletedTaskTurn(task) || task.archived || !!task.archivedAt)) ||
        (action === 'snooze' && (task.archived || !!task.archivedAt)),
    )
  const runBulk = useCommittedCallback(bulk)
  // Rows share one menu element; rebuild it only when its count or disabled actions change.
  const blockedKey = selectionActions.map(({ id }) => (blockedAction(id) ? 1 : 0)).join('')
  const selectedCount = selectedEntries.length
  const selectedComputerCount = new Set(selectedEntries.map(({ source }) => source.runtimeId)).size
  useEffect(() => {
    if (!selecting) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.closest('input, textarea, select, [role="dialog"], [role="alertdialog"]')) return
      event.preventDefault()
      setSelected(new Set())
    }
    window.addEventListener('keydown', onEscape)
    return () => window.removeEventListener('keydown', onEscape)
  }, [selecting, setSelected])
  const activeProjectLabel = useMemo(() => {
    if (!projectId) return ''
    if (projectId === 'scratch') return uiText('Scratch')
    const direct = projects.get(projectId)
    if (direct) return direct
    for (const source of sources) {
      for (const repo of source.workspace.repositories) {
        if (
          taskCollectionKey(source.runtimeId, repo.id) === projectId ||
          (repo.gitIdentity && `git:${repo.gitIdentity}` === projectId)
        ) {
          return repo.name
        }
      }
    }
    return projectId
  }, [projectId, projects, sources, uiText])
  const activeComputerLabel = useMemo(() => {
    if (!environment) return ''
    return (
      sources.find((source) => JSON.stringify(source.runtimeId) === environment)?.name ??
      uiText('Unavailable computer')
    )
  }, [environment, sources, uiText])
  // The pressed focus pill already shows and clears the filter. A chip is needed once it empties.
  const emptyFocusLabel =
    focusFilter === 'needs-you' && !focusCounts.needsYouCount
      ? uiText('Needs you')
      : focusFilter === 'working' && !focusCounts.workingCount
        ? uiText('Working')
        : focusFilter === 'ready' && !focusCounts.readyCount
          ? uiText('Ready')
          : ''
  const hasActiveFilters = Boolean(projectId || environment || emptyFocusLabel || query.trim())
  const selectionMenu = useMemo(() => {
    const blocked = (index: number) => blockedKey[index] === '1'
    return (
      <>
        <ContextMenu.Label className="px-2.5 py-1.5 text-xs text-muted-foreground">
          {selectedCount} {selectedCount === 1 ? 'thread' : 'threads'} selected
          {selectedComputerCount > 1 && ` across ${selectedComputerCount} computers`}
        </ContextMenu.Label>
        {canStartCaptainSelection && (
          <ContextMenu.Item
            className="flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none data-[highlighted]:bg-accent/65"
            disabled={bulkBusy}
            onSelect={() => void startCaptainFromSelection()}
          >
            <Compass className="size-3.5 text-primary" />
            {eligibleCaptainEntries.length === 1
              ? uiText('Start a Director with 1 thread')
              : uiText('Start a Director with {value0} threads', {
                  value0: eligibleCaptainEntries.length,
                })}
          </ContextMenu.Item>
        )}
        <MoveToDirectorMenu
          read={readMoveSelection}
          itemClass="flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none data-[highlighted]:bg-accent/65 [&>svg]:size-3.5"
          menuClass="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
          disabled={bulkBusy}
        />
        {canCreateBarriers && (
          <ContextMenu.Item
            className="flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none data-[highlighted]:bg-accent/65"
            onSelect={() => {
              setBarrierError('')
              setBarrierDialogOpen(true)
            }}
          >
            <Clock className="size-3.5" />
            When done, start prompt…
          </ContextMenu.Item>
        )}
        {canLinkParents && (
          <ContextMenu.Item
            className="flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65"
            onSelect={() => {
              setLinkError('')
              setLinkDialogOpen(true)
            }}
          >
            Group under thread…
          </ContextMenu.Item>
        )}
        {(canPromoteSubthreads || canLinkParents) && hasLinkedSelected && (
          <ContextMenu.Item
            className="flex cursor-default items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65"
            onSelect={() => {
              const promotableSource =
                selectedEntries.find(
                  (e) => e.source.online && e.source.snapshot?.subthreadPromotionSupported,
                )?.source ??
                sources.find((s) => s.online && s.snapshot?.subthreadPromotionSupported)
              if (promotableSource) {
                void taskActionClient(store, promotableSource)
                  .request(
                    '/api/tasks/promote-subthread',
                    { taskIds: selectedEntries.map((e) => e.task.id) },
                    promoteSubthreadResultSchema,
                  )
                  .then(() => setSelected(new Set()))
                  .catch(() => undefined)
                return
              }
              const targetSource =
                selectedEntries.find(
                  (e) => e.source.online && e.source.snapshot?.threadParentLinkingSupported,
                )?.source ??
                sources.find((s) => s.online && s.snapshot?.threadParentLinkingSupported)
              if (!targetSource) return
              void taskActionClient(store, targetSource)
                .request(
                  '/api/tasks/group-parent/unlink',
                  { taskIds: selectedEntries.map((e) => e.task.id) },
                  Schema.Unknown,
                )
                .then(() => setSelected(new Set()))
                .catch(() => undefined)
            }}
          >
            Promote to normal thread
          </ContextMenu.Item>
        )}
        {selectionActions.map(({ id, label }, index) =>
          id === 'snooze' ? (
            <ContextMenu.Sub key={id}>
              <ContextMenu.SubTrigger
                disabled={blocked(index)}
                className="rounded-lg px-2.5 py-2 text-xs"
              >
                Snooze
              </ContextMenu.SubTrigger>
              <ContextMenu.SubContent className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-40 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground">
                {taskSnoozeMenuChoices(
                  preferences.taskSnoozeMinutes,
                  preferences.taskSnoozeSchedule,
                ).map((option) => (
                  <ContextMenu.Item
                    key={option.id}
                    className="rounded-sm px-2 py-1.5 text-xs data-[highlighted]:bg-accent/55"
                    onSelect={() => void runBulk(id, option.until())}
                  >
                    {option.label}
                  </ContextMenu.Item>
                ))}
              </ContextMenu.SubContent>
            </ContextMenu.Sub>
          ) : (
            <ContextMenu.Item
              key={id}
              className={`flex cursor-default rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65 data-[disabled]:pointer-events-none data-[disabled]:opacity-40 ${id === 'delete' ? 'text-destructive' : ''}`}
              disabled={blocked(index)}
              onSelect={() => void runBulk(id)}
            >
              {label}
            </ContextMenu.Item>
          ),
        )}
      </>
    )
  }, [
    selectedCount,
    selectedComputerCount,
    blockedKey,
    runBulk,
    preferences.taskSnoozeMinutes,
    preferences.taskSnoozeSchedule,
    canStartCaptainSelection,
    eligibleCaptainEntries.length,
    bulkBusy,
    readMoveSelection,
  ])
  let bottomSectionIndex = 0
  groups.forEach((group, index) => {
    if (group.open) bottomSectionIndex = index + 1
  })
  const appPreferences = useAppPreferences()
  const recentThreadSearches = Array.isArray(appPreferences.recentThreadSearches)
    ? appPreferences.recentThreadSearches
    : []
  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) return
    const timer = setTimeout(() => {
      const stored = readAppPreferences().recentThreadSearches
      const current = Array.isArray(stored) ? stored : []
      const next = addRecentSearch(current, trimmed)
      if (next.length !== current.length || next[0] !== current[0]) {
        updateAppPreferences({ recentThreadSearches: next })
      }
    }, 1200)
    return () => clearTimeout(timer)
  }, [query])
  return (
    <aside
      className="studio-task-sidebar flex h-full w-full min-w-0 flex-col"
      aria-label="Thread sidebar"
      onKeyDown={onKeyDown}
      data-thread-density={density}
    >
      <SidebarHeader />
      <div className="studio-overview-pane studio-thread-list-pane flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="studio-thread-sidebar-controls studio-sidebar-controls shrink-0 space-y-1.5 px-2.5 pt-2.5 pb-1.5">
          <div className="group/search">
            <div className="flex items-center gap-1">
              <SearchField
                inputRef={searchRef}
                aria-label="Search threads"
                value={query}
                onValueChange={setQuery}
                placeholder={uiText('Search')}
                containerClassName="studio-thread-search min-w-0 flex-1"
                className="h-7.5 rounded-lg border-border-hairline bg-transparent text-xs shadow-none transition-colors placeholder:text-muted-foreground/65 hover:border-border focus-visible:border-ring md:text-xs"
              />
              <div className="flex shrink-0 items-center gap-1">
                <div ref={setEmptyBotMount} className="empty:hidden" />
                <div className="studio-thread-toolbar flex shrink-0 items-center gap-0.5 [&_button]:size-7.5 [&_button]:text-muted-foreground [&_button:hover]:text-foreground">
                  <ProjectsMenu
                    compact
                    allDevices
                    value={projectId}
                    onChange={onProjectChange}
                    disabled={busy}
                  />
                  <ThreadDisplayOptions threadSuggestions={threadFilterSuggestions} />
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="studio-thread-new size-7.5 shrink-0 rounded-lg text-foreground/80 hover:bg-accent hover:text-foreground"
                  aria-label={uiText('New thread')}
                  title={uiText('New thread')}
                  onClick={onNewThread}
                  disabled={busy}
                >
                  <SquarePen className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
            {!query.trim() && recentThreadSearches.length > 0 && (
              <div
                className="hidden flex-wrap items-center gap-1 pt-0.5 group-has-[.studio-thread-search:focus-within]/search:flex focus-within:flex"
                aria-label="Recent searches"
              >
                {recentThreadSearches.slice(0, 6).map((recent) => (
                  <button
                    key={recent}
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault()
                      setQuery(recent)
                    }}
                    className="max-w-36 truncate rounded-full bg-muted/60 px-2 py-0.5 text-micro text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {recent}
                  </button>
                ))}
                <button
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault()
                    updateAppPreferences({ recentThreadSearches: [] })
                  }}
                  className="ml-auto px-1 text-micro text-muted-foreground hover:text-foreground"
                >
                  {uiText('Clear')}
                </button>
              </div>
            )}
          </div>
          {(sources.length > 1 || (sources.length === 0 && environment)) && (
            <div
              className="flex min-w-0 items-center gap-1"
              role="group"
              aria-label="Thread filters and organization"
            >
              <div className="relative min-w-0 flex-1">
                <Monitor
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2 top-1/2 z-10 size-3 -translate-y-1/2 text-muted-foreground"
                />
                <ChoicePicker
                  aria-label="Filter threads by computer"
                  className="studio-thread-computer h-6.5 w-full rounded-md border-transparent bg-transparent pl-6.5 pr-2 text-xs text-muted-foreground shadow-none hover:bg-accent/40 hover:text-foreground"
                  value={environment}
                  onValueChange={(value) => {
                    setEnvironment(value)
                    scrollTop.current = 0
                    if (scroll.current) scroll.current.scrollTop = 0
                  }}
                >
                  <option value="">All computers</option>
                  {environment &&
                    !sources.some((source) => JSON.stringify(source.runtimeId) === environment) && (
                      <option value={environment}>Unavailable computer</option>
                    )}
                  {sources.map((source) => (
                    <option
                      key={JSON.stringify(source.runtimeId)}
                      value={JSON.stringify(source.runtimeId)}
                    >
                      {source.name}
                      {source.online ? '' : ' · Offline'}
                    </option>
                  ))}
                </ChoicePicker>
              </div>
            </div>
          )}
          {(focusFilter !== 'all' ||
            (!selecting &&
              !query.trim() &&
              (focusCounts.needsYouCount > 0 ||
                focusCounts.workingCount > 0 ||
                focusCounts.readyCount > 0))) && (
            <div
              role="group"
              aria-label={uiText('Live focus filters')}
              data-sidebar-focus-strip=""
              className="flex items-center gap-1 overflow-x-auto whitespace-nowrap pt-0.5 [scrollbar-width:none] [&_button]:shrink-0"
            >
              {focusCounts.needsYouCount > 0 && (
                <button
                  type="button"
                  aria-pressed={focusFilter === 'needs-you'}
                  onClick={() =>
                    setFocusFilter((current) => (current === 'needs-you' ? 'all' : 'needs-you'))
                  }
                  className={`inline-flex h-5.5 items-center gap-1 rounded-full border px-2 text-micro font-medium transition-colors ${
                    focusFilter === 'needs-you'
                      ? 'border-status-warning-border bg-status-warning-soft text-status-warning'
                      : 'border-border-hairline bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  }`}
                >
                  <span className="size-1.5 rounded-full bg-status-warning" aria-hidden="true" />
                  <span className="tabular-nums">
                    {focusCounts.needsYouCount === 1
                      ? uiText('1 needs you')
                      : uiText('{count} need you', { count: focusCounts.needsYouCount })}
                  </span>
                </button>
              )}
              {focusCounts.workingCount > 0 && (
                <button
                  type="button"
                  aria-pressed={focusFilter === 'working'}
                  onClick={() =>
                    setFocusFilter((current) => (current === 'working' ? 'all' : 'working'))
                  }
                  className={`inline-flex h-5.5 items-center gap-1 rounded-full border px-2 text-micro font-medium transition-colors ${
                    focusFilter === 'working'
                      ? 'border-primary/40 bg-primary/15 text-foreground'
                      : 'border-border-hairline bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  }`}
                >
                  <span
                    className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse"
                    aria-hidden="true"
                  />
                  <span className="tabular-nums">
                    {uiText('{count} working', { count: focusCounts.workingCount })}
                  </span>
                </button>
              )}
              {focusCounts.readyCount > 0 && (
                <button
                  type="button"
                  aria-pressed={focusFilter === 'ready'}
                  onClick={() =>
                    setFocusFilter((current) => (current === 'ready' ? 'all' : 'ready'))
                  }
                  className={`inline-flex h-5.5 items-center gap-1 rounded-full border px-2 text-micro font-medium transition-colors ${
                    focusFilter === 'ready'
                      ? 'border-status-success/40 bg-status-success/15 text-status-success'
                      : 'border-border-hairline bg-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  }`}
                >
                  <span className="size-1.5 rounded-full bg-status-success" aria-hidden="true" />
                  <span className="tabular-nums">
                    {uiText('{count} ready', { count: focusCounts.readyCount })}
                  </span>
                </button>
              )}
            </div>
          )}
          {hasActiveFilters && (
            <div
              role="region"
              aria-label={uiText('Active thread filters')}
              data-active-thread-filters=""
              className="flex flex-wrap items-center gap-1 pt-0.5"
            >
              {activeProjectLabel && (
                <button
                  type="button"
                  onClick={() => onProjectChange('')}
                  aria-label={uiText('Remove project filter {value0}', {
                    value0: activeProjectLabel,
                  })}
                  className="inline-flex h-5.5 max-w-full items-center gap-1 rounded-full bg-accent/80 px-2 text-micro text-foreground hover:bg-accent"
                >
                  <span className="truncate">{activeProjectLabel}</span>
                  <X className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                </button>
              )}
              {activeComputerLabel && (
                <button
                  type="button"
                  onClick={() => setEnvironment('')}
                  aria-label={uiText('Remove computer filter {value0}', {
                    value0: activeComputerLabel,
                  })}
                  className="inline-flex h-5.5 max-w-full items-center gap-1 rounded-full bg-accent/80 px-2 text-micro text-foreground hover:bg-accent"
                >
                  <span className="truncate">{activeComputerLabel}</span>
                  <X className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                </button>
              )}
              {emptyFocusLabel && (
                <button
                  type="button"
                  onClick={() => setFocusFilter('all')}
                  aria-label={uiText('Remove focus filter {value0}', { value0: emptyFocusLabel })}
                  className="inline-flex h-5.5 max-w-full items-center gap-1 rounded-full bg-accent/80 px-2 text-micro text-foreground hover:bg-accent"
                >
                  <span className="truncate">{emptyFocusLabel}</span>
                  <X className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                </button>
              )}
              {query.trim() && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={uiText('Clear search filter')}
                  className="inline-flex h-5.5 max-w-36 items-center gap-1 rounded-full bg-accent/80 px-2 text-micro text-foreground hover:bg-accent"
                >
                  <span className="truncate">“{query.trim()}”</span>
                  <X className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setEnvironment('')
                  setFocusFilter('all')
                  onProjectChange('')
                }}
                className="ml-auto px-1 text-micro font-medium text-muted-foreground hover:text-foreground"
              >
                {uiText('Reset all')}
              </button>
            </div>
          )}
        </div>
        {(error || actionError) && (
          <p role="alert" className="px-3 pb-2 text-xs text-destructive">
            {actionError || error}
          </p>
        )}
        {search.failures.map(({ runtimeId, name, error }) => (
          <p
            key={JSON.stringify(runtimeId)}
            role="alert"
            className="px-3 pb-2 text-xs text-destructive"
          >
            {name}: {error}{' '}
            <button type="button" className="underline" onClick={() => search.retry(runtimeId)}>
              {uiText('Retry {value0}', { value0: name })}
            </button>
          </p>
        ))}
        <div
          ref={attachScroll}
          onScroll={(event) => {
            scrollTop.current = event.currentTarget.scrollTop
          }}
          className="studio-sidebar-list flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5"
          aria-busy={busy || search.loading}
        >
          <BotStrip
            emptyMount={query.trim() ? null : emptyBotMount}
            entries={allEntries.filter(
              (entry) =>
                entry.task.bot &&
                !entry.task.archivedAt &&
                !entry.task.delegation &&
                !entry.task.replica &&
                (!environment || JSON.stringify(entry.source.runtimeId) === environment) &&
                `${entry.task.title} ${entry.task.bot.role} ${entry.source.name}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )}
            onOpen={onSelect}
            busy={busy || bulkBusy}
            onPin={(entry) => {
              setActionError('')
              void taskActionClient(store, entry.source)
                .patch(entry.task, { pinned: !entry.task.pinned })
                .catch((error: unknown) => {
                  if (mounted.current)
                    setActionError(error instanceof Error ? error.message : String(error))
                })
            }}
          />
          <ActiveBarriersPill />
          {search.loading && (
            <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
              Searching conversation history…
            </p>
          )}
          {groups.map((group, index) => {
            // Collapsed sections do not build rows; opening one renders its rows on demand.
            const rows =
              group.open &&
              group.tasks.map((entry) => {
                const facts = rowFacts.get(entry.source.runtimeId)
                const temporary = entry.key === temporaryEntry?.key
                const rowTask =
                  waitingBarrierTaskKeys.has(entry.key) && !entry.task.waitingForFeedback
                    ? { ...entry.task, waitingForFeedback: true }
                    : entry.task
                return (
                  <TaskListRow
                    key={entry.key}
                    entryKey={entry.key}
                    task={rowTask}
                    owner={
                      owners.get(entry.source.runtimeId) ?? retainTaskOwner(undefined, entry.source)
                    }
                    needsInput={!!facts?.input.has(entry.task.id)}
                    terminals={facts?.terminals.get(entry.task.id) ?? 0}
                    selected={entry.key === selectedId}
                    selectedMain={entry.key === selectedMainKey}
                    selectedChildId={
                      entry.key === selectedMainKey &&
                      selectedEntry &&
                      selectedEntry.task.id !== entry.task.id
                        ? selectedEntry.task.id
                        : undefined
                    }
                    selectedThreadKey={entry.key === selectedMainKey ? selectedId : undefined}
                    multiSelected={selected.has(entry.key)}
                    editable={!temporary && entry.source.online && !busy}
                    disabled={
                      busy ||
                      bulkBusy ||
                      (!entry.source.online && entry.source.runtimeId !== activeRuntimeId)
                    }
                    menuBusy={busy || temporary}
                    selectionMenu={selecting && !temporary ? selectionMenu : undefined}
                    canSplit={!!onSplit}
                    canTemplate={!!onTemplate}
                    actions={rowActions}
                    rowWindow={rowCount > windowedRowCount ? rowWindow : null}
                    thread={threadTree.nodes.get(entry.key)}
                    density={density}
                    hideProject={!!projectId}
                  />
                )
              })
            if (groups[0]?.id === 'active' && group.id === 'active' && group.open)
              return (
                <div
                  key={group.id}
                  data-section={group.id}
                  className="studio-thread-section-card mb-1 shrink-0"
                >
                  {rows}
                </div>
              )
            return (
              <details
                key={group.id}
                data-section={group.id}
                data-section-status={group.status}
                open={group.open}
                className={`group studio-list-section mb-1.5 shrink-0 ${index === bottomSectionIndex ? 'mt-auto' : ''}`}
              >
                <summary
                  onClick={(event) => {
                    // Native toggle events also fire for programmatic reveals. Only save user clicks
                    // (including keyboard activation), leaving temporary expansion out of preferences.
                    event.preventDefault()
                    const open = !group.open
                    const collapsed = new Set(readAppPreferences().collapsedThreadSections)
                    if (open) collapsed.delete(group.id)
                    else {
                      collapsed.add(group.id)
                      if (group.id === 'settled') {
                        setShowAllSettled(false)
                        setSettledLimit(settledSummaryPageSize)
                      }
                    }
                    updateAppPreferences({ collapsedThreadSections: [...collapsed] })
                  }}
                  className="studio-list-section-header"
                >
                  <ChevronDown
                    size={11}
                    className="studio-list-section-chevron"
                    aria-hidden="true"
                  />
                  {['needs-input', 'working', 'waiting', 'snoozed', 'settled'].includes(
                    group.status ?? group.id,
                  ) && <span className="studio-thread-section-dot" aria-hidden="true" />}
                  {group.color && (
                    <span
                      className={`size-2 shrink-0 rounded-full ${THREAD_GROUP_COLOR_CLASSES[group.color]}`}
                      aria-hidden="true"
                    />
                  )}
                  <span className="min-w-0 truncate">{group.name}</span>
                  {!group.open && group.tasks.some((entry) => entry.key === selectedMainKey) && (
                    <span className="text-micro font-normal normal-case tracking-normal text-primary">
                      Current
                    </span>
                  )}
                  <span className="ml-auto tabular-nums text-micro font-normal opacity-60">
                    {group.total ?? group.tasks.length}
                  </span>
                  {group.id.startsWith('thread-group:') && (
                    <ThreadGroupMenu
                      name={group.name}
                      entries={group.tasks}
                      sources={sources}
                      onError={setActionError}
                    />
                  )}
                </summary>
                {(rows ||
                  (group.open &&
                    group.id === 'waiting' &&
                    standaloneWaitingBarriers.length > 0)) && (
                  <div className="studio-thread-section-card mt-0.5">
                    {rows}
                    {group.open &&
                      group.id === 'waiting' &&
                      standaloneWaitingBarriers.map(({ runtimeId, barrier }) => {
                        const barrierSource = sources.find((s) => s.runtimeId === runtimeId)
                        const doneCount = barrier.targets.filter((t) => t.satisfied).length
                        const title =
                          barrier.action.kind === 'new-thread'
                            ? barrier.action.title?.trim() || barrier.action.prompt
                            : barrier.action.prompt
                        return (
                          <div
                            key={`barrier:${runtimeId ?? ''}:${barrier.id}`}
                            className="space-y-1.5 border-t border-border-hairline/70 px-2.5 py-2 text-xs first:border-t-0"
                          >
                            <div className="flex items-start gap-2">
                              <Clock
                                size={13}
                                className="mt-0.5 shrink-0 text-ink-accent"
                                aria-hidden="true"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="truncate font-medium text-ink-primary" title={title}>
                                  {title}
                                </p>
                                <p className="truncate text-micro tabular-nums text-ink-tertiary">
                                  Waiting to run · {doneCount}/{barrier.targets.length} ready (
                                  {barrier.mode})
                                </p>
                              </div>
                            </div>
                            {barrierSource?.online && (
                              <div className="flex items-center gap-1 pl-5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-5 rounded-[var(--radius-control)] px-2 text-micro"
                                  onClick={() => {
                                    void taskActionClient(store, barrierSource)
                                      .request(
                                        '/api/tasks/barriers/trigger-now',
                                        { barrierId: barrier.id },
                                        threadWaitBarrierSingleResponseSchema,
                                      )
                                      .then(() =>
                                        window.dispatchEvent(
                                          new CustomEvent('dovo:barriers-changed'),
                                        ),
                                      )
                                      .catch(() => undefined)
                                  }}
                                >
                                  Run now
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-5 rounded-[var(--radius-control)] px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
                                  onClick={() => {
                                    void taskActionClient(store, barrierSource)
                                      .request(
                                        '/api/tasks/barriers/cancel',
                                        { barrierId: barrier.id },
                                        threadWaitBarrierSingleResponseSchema,
                                      )
                                      .then(() =>
                                        window.dispatchEvent(
                                          new CustomEvent('dovo:barriers-changed'),
                                        ),
                                      )
                                      .catch(() => undefined)
                                  }}
                                >
                                  {uiText('Cancel')}
                                </Button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                  </div>
                )}
                {group.open &&
                  group.id === 'settled' &&
                  (group.total ?? 0) > settledThreadPreviewLimit &&
                  !query.trim() &&
                  !selecting && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mx-2 text-xs text-muted-foreground"
                      onClick={() => {
                        if (!showAllSettled) setShowAllSettled(true)
                        else if (omittedSettled)
                          setSettledLimit((value) =>
                            Math.min(100000, value + settledSummaryPageSize),
                          )
                        else {
                          setShowAllSettled(false)
                          setSettledLimit(settledSummaryPageSize)
                        }
                      }}
                    >
                      {showAllSettled
                        ? omittedSettled
                          ? 'Load more settled threads'
                          : 'Show fewer settled threads'
                        : omittedSettled
                          ? 'Show more settled threads'
                          : `Show all ${group.total} settled threads`}
                    </Button>
                  )}
              </details>
            )
          })}
          {!tasks.length && !search.loading && (
            <div className="space-y-2 px-3 py-6 text-xs">
              <p className="font-medium">
                {query || projectId || environment || focusFilter !== 'all'
                  ? 'No matching threads'
                  : 'Ready for your next idea'}
              </p>
              <p className="leading-5 text-muted-foreground">
                {query || projectId || environment || focusFilter !== 'all'
                  ? 'Try a different search or clear your filters.'
                  : 'Start with a question, a fix, or something you want to build.'}
              </p>
              {query || projectId || environment || focusFilter !== 'all' ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery('')
                    setEnvironment('')
                    setFocusFilter('all')
                    onProjectChange('')
                  }}
                >
                  {uiText('Clear filters')}
                </Button>
              ) : (
                <Button size="sm" disabled={busy} onClick={onNewThread}>
                  {uiText('New thread')}
                </Button>
              )}
            </div>
          )}
        </div>
        {selecting && (
          <div
            role="region"
            aria-label="Multi-thread actions"
            data-thread-bulk-bar=""
            className="flex shrink-0 flex-col gap-1.5 border-t border-border-hairline bg-muted/40 px-2.5 py-2 text-xs"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="truncate font-medium tabular-nums text-foreground">
                {selectedCount} {uiText('selected')}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                  onClick={() => setSelected(new Set(visibleOrder()))}
                >
                  {uiText('Select visible')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-micro"
                  onClick={() => setSelected(new Set())}
                >
                  {uiText('Clear')}
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={blockedAction('archive')}
                className="h-6.5 gap-1 px-2 text-micro"
                onClick={() => void runBulk('archive')}
              >
                <Archive className="size-3" aria-hidden="true" />
                {uiText('Archive')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={blockedAction('read')}
                className="h-6.5 gap-1 px-2 text-micro"
                onClick={() => void runBulk('read')}
              >
                <Check className="size-3" aria-hidden="true" />
                {uiText('Read')}
              </Button>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={blockedAction('snooze')}
                    className="h-6.5 gap-1 px-2 text-micro"
                  >
                    <Clock className="size-3" aria-hidden="true" />
                    {uiText('Snooze')}
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content
                  align="start"
                  side="top"
                  className="max-h-[var(--available-height)] min-w-36 overflow-y-auto overscroll-contain"
                >
                  {taskSnoozeMenuChoices(
                    preferences.taskSnoozeMinutes,
                    preferences.taskSnoozeSchedule,
                  ).map((option) => (
                    <DropdownMenu.Item
                      key={option.id}
                      onSelect={() => void runBulk('snooze', option.until())}
                    >
                      {option.label}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Root>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={blockedAction('delete')}
                className="h-6.5 gap-1 px-2 text-micro text-destructive hover:text-destructive"
                onClick={() => void runBulk('delete')}
              >
                <Trash2 className="size-3" aria-hidden="true" />
                {uiText('Delete')}
              </Button>
              {canStartCaptainSelection && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={bulkBusy}
                  className="h-6.5 gap-1 px-2 text-micro"
                  onClick={() => void startCaptainFromSelection()}
                >
                  <Compass className="size-3 text-primary" aria-hidden="true" />
                  {uiText('Start Director ({value0})', { value0: eligibleCaptainEntries.length })}
                </Button>
              )}
              <MoveToDirectorButton
                entries={eligibleCaptainEntries}
                sources={sources}
                disabled={bulkBusy}
                className="h-6.5 gap-1 px-2 text-micro"
              />
              {canCreateBarriers && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6.5 gap-1 px-2 text-micro"
                  onClick={() => {
                    setBarrierError('')
                    setBarrierDialogOpen(true)
                  }}
                >
                  <Clock className="size-3" aria-hidden="true" />
                  When done → Prompt
                </Button>
              )}
              {canLinkParents && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6.5 px-2 text-micro"
                  onClick={() => {
                    setLinkError('')
                    setLinkDialogOpen(true)
                  }}
                >
                  Group under…
                </Button>
              )}
            </div>
          </div>
        )}
        {linkDialogOpen && (
          <LinkSubthreadsDialog
            open={linkDialogOpen}
            onOpenChange={setLinkDialogOpen}
            childTitles={selectedEntries.map((e) => e.task.title || e.task.id)}
            candidates={allEntries
              .filter(
                (e) =>
                  !e.task.archived &&
                  !e.task.archivedAt &&
                  !e.task.replica &&
                  !selectedEntries.some((s) => s.task.id === e.task.id),
              )
              .map((e) => ({
                taskId: e.task.id,
                ...(e.source.runtimeId ? { runtimeId: e.source.runtimeId } : {}),
                title: e.task.title || e.task.id,
                status: e.task.status,
                project: e.source.workspace.repositories.find((r) => r.id === e.task.repositoryId)
                  ?.name,
              }))}
            busy={linkBusy}
            error={linkError}
            onConfirm={(input) => {
              const targetSource =
                selectedEntries.find(
                  (e) => e.source.online && e.source.snapshot?.threadParentLinkingSupported,
                )?.source ??
                sources.find((s) => s.online && s.snapshot?.threadParentLinkingSupported)
              if (!targetSource) {
                setLinkError('No online computer supporting subthread linking is available.')
                return
              }
              setLinkBusy(true)
              setLinkError('')
              void taskActionClient(store, targetSource)
                .request(
                  '/api/tasks/group-parent/link',
                  {
                    taskIds: selectedEntries.map((e) => e.task.id),
                    parentTaskId: input.parentTaskId,
                    ...(input.parentRuntimeId && input.parentRuntimeId !== targetSource.runtimeId
                      ? { parentRuntimeId: input.parentRuntimeId }
                      : {}),
                    ...(input.label ? { label: input.label } : {}),
                  },
                  Schema.Unknown,
                )
                .then(() => {
                  setLinkDialogOpen(false)
                  setSelected(new Set())
                })
                .catch((cause) =>
                  setLinkError(cause instanceof Error ? cause.message : String(cause)),
                )
                .finally(() => setLinkBusy(false))
            }}
          />
        )}
        {barrierDialogOpen && (
          <WaitForThreadsDialog
            open={barrierDialogOpen}
            onOpenChange={setBarrierDialogOpen}
            candidates={allEntries
              .filter((e) => !e.task.archived && !e.task.archivedAt && !e.task.replica)
              .map((e) => ({
                taskId: e.task.id,
                ...(e.source.runtimeId ? { runtimeId: e.source.runtimeId } : {}),
                title: e.task.title || e.task.id,
                status: e.task.status,
                project: e.source.workspace.repositories.find((r) => r.id === e.task.repositoryId)
                  ?.name,
              }))}
            initialTargets={selectedEntries
              .filter((e) => !e.task.archived && !e.task.archivedAt && !e.task.replica)
              .map((e) => ({
                taskId: e.task.id,
                ...(e.source.runtimeId ? { runtimeId: e.source.runtimeId } : {}),
                title: e.task.title || e.task.id,
                desiredStates: ['done'],
              }))}
            showPromptInput
            busy={barrierBusy}
            error={barrierError}
            onSchedulePrompt={(input) => {
              const targetSource =
                selectedEntries.find(
                  (e) => e.source.online && e.source.snapshot?.threadBarriersSupported,
                )?.source ?? sources.find((s) => s.online && s.snapshot?.threadBarriersSupported)
              if (!targetSource) {
                setBarrierError('No online computer supporting wait barriers is available.')
                return
              }
              setBarrierBusy(true)
              setBarrierError('')
              void taskActionClient(store, targetSource)
                .request(
                  '/api/tasks/barriers/create',
                  {
                    mode: input.mode,
                    targets: input.targets,
                    action:
                      input.destination === 'send' && input.destinationTaskId
                        ? { kind: 'send', taskId: input.destinationTaskId, prompt: input.prompt }
                        : {
                            kind: 'new-thread',
                            ...(selectedEntries[0]?.task.repositoryId
                              ? { repositoryId: selectedEntries[0].task.repositoryId }
                              : {}),
                            ...(input.title ? { title: input.title } : {}),
                            prompt: input.prompt,
                          },
                  },
                  threadWaitBarrierSingleResponseSchema,
                )
                .then(() => {
                  setBarrierDialogOpen(false)
                  setSelected(new Set())
                  window.dispatchEvent(new CustomEvent('dovo:barriers-changed'))
                })
                .catch((cause) =>
                  setBarrierError(cause instanceof Error ? cause.message : String(cause)),
                )
                .finally(() => setBarrierBusy(false))
            }}
          />
        )}
      </div>
    </aside>
  )
}
