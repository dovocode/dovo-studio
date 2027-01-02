import { terminalViewChange } from '@dovo/protocol'
import { ProjectsMenu } from '@dovo/extension-scm/projects'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotStrip } from '../bots/bot-strip'
import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import {
  ChevronDown,
  ChevronRight,
  Globe2,
  House,
  Monitor,
  Plus,
  ScrollText,
  SquarePen,
  Terminal,
  Unlink2,
  X,
} from 'lucide-react'
import {
  applyBrowserTabGroup,
  collectFieldFilterSuggestions,
  extractUrlHostname,
  isGroupableBrowserTabItem,
  omittedSettledCount,
  normalizeUnifiedWorkspaceSections,
  partitionBrowserTabGroups,
  settledThreadPreviewLimit,
  templateTaskFields,
  watchRuntimeSettled,
  workspacePatchResultSchema,
  isPrivateBrowserProfile,
  sortWorkspaceActivity,
  taskPromptTime,
  randomUUID,
  runtimeComputerName,
  resolveThreadRuntime,
  preferredThreadCopies,
  STUDIO_BROWSER_SCOPE,
  STUDIO_TERMINAL_SCOPE,
  taskFamilyInputIds,
  previewUrl,
  wakeBrowserTab,
  type BrowserTabTreeRow,
  type Repository,
  type RuntimeSnapshot,
  type TerminalInfo,
  type UnifiedSectionFilterField,
  type UnifiedSectionStatusFilter,
  type UpdateTerminal,
} from '@dovo/protocol'
import {
  responses,
  createTask,
  resolveTaskDefaults,
  StudioHostProvider,
  updateAppPreferences,
  useAppPreferences,
  useStudioHost,
  useWorkspace,
  workspaceTabShortcutIndex,
  WorkspaceScope,
  type StudioHostApi,
  type StudioNavigation,
  type StudioViewProps,
  type Task,
} from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  DropdownMenu,
  ErrorBoundary,
  HeaderContent,
  IconButton,
  Popover,
  SearchField,
  SidebarHeader,
  useNavigationSidebar,
  cn,
} from '@dovo/studio-ui'
import TasksView from '../view'
import { BriefPane } from '../briefs/brief-pane'
import {
  BrowserPane,
  restoredSharedBrowserTabs,
  sharedBrowserWindowId,
  type BrowserLifecycleRequest,
  type BrowserOpenLink,
  type BrowserTabTarget,
} from '../browser/browser-pane'
import { groupColors } from '../browser/browser-groups'
import type { BrowserTab } from '../browser/shared-browser-tabs'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { ThreadDisplayOptions } from '../list/thread-display-options'
import {
  collectTasks,
  retainTaskOwner,
  taskCollectionKey,
  type TaskEntry,
  type TaskOwner,
} from '../list/task-collection'
import { buildThreadTree, threadDescendants } from '../list/thread-tree'
import { WorkspaceToolsFrame } from '../detail/workspace-tools-frame'
import { ResizableSidebar } from '../detail/resizable-sidebar'
import {
  NewWorkspaceTerminal,
  WorkspaceTerminalSurface,
  terminalContext,
  useWorkspaceComputers,
} from '../terminal/terminal-workspace'
import type { TerminalPaneCommand } from '../terminal/terminal-pane'
import { terminalStatus, type TerminalStatusTone } from '../terminal/terminal-status'
import { WorkspaceInput } from './workspace-input'
import { WorkHomeDesk } from '../task-creation/work-home-desk'
import {
  workspaceMenuClass,
  workspaceMenuItemClass,
  type WorkspaceResourceMenuProps,
} from './workspace-resource-menu'
import { workspaceIdentity } from './workspace-identity'
import {
  matchesWorkspaceFocus,
  matchesWorkspaceScope,
  resolveWorkspaceProject,
  workspaceFocusCounts,
  workspaceProjectKey,
  type WorkspaceFocus,
} from './workspace-filters'
import { useWorkspaceNavigation } from './use-workspace-navigation'
import {
  WorkspacePageRow,
  WorkspaceTerminalRow,
  WorkspaceThreadRow,
  type WorkspaceRowStatus,
  type WorkspaceThreadCommands,
} from './workspace-rows'
import {
  describeUnifiedResourceFilterMeta,
  isLater,
  laterSummary,
  pageStatus,
  terminalSectionStatus,
  threadStatus,
  unifiedWorkspaceSections,
  workspaceSectionTotal,
  type LaterSectionId,
  type WorkspaceSection,
  type WorkspaceStatus,
} from './workspace-sections'
import { UnifiedSectionsDialog } from './unified-sections-dialog'
import { ThreadRenameHost } from '../detail/rename-thread'
import { MiniPlayerHost } from '../detail/mini-player'
import {
  closeWorkspaceTab,
  cycleWorkspaceTabMru,
  mountedPanes,
  openWorkspaceTab,
  reconcileWorkspaceTabs,
  showWorkspaceOverview,
  readWorkspaceTabs,
  saveWorkspaceTabs,
  workspaceTabKey,
  type WorkspaceTab,
} from './workspace-tabs'

const WorkspaceThreadView = memo(TasksView)

/** One sidebar row; every kind exposes the same Pin / Settle / Snooze workflow. */
type WorkspaceResource = {
  tab: WorkspaceTab
  title: string
  detail: string
  offline: boolean
  pinned: boolean
  status: WorkspaceStatus
  snoozedUntil?: string
  settleDisabled?: boolean
  pin: () => Promise<void> | void
  settle: () => Promise<void> | void
  snooze: (until: string | null) => Promise<void> | void
  detachParent?: () => Promise<void>
  readAction?: { label: string; run: () => Promise<void> }
  /** Presentation facts for the kind's own row design. */
  row:
    | { kind: 'thread'; task: Task; owner: TaskOwner; needsInput: boolean; terminals: number }
    | { kind: 'browser'; page: BrowserTab }
    | {
        kind: 'terminal'
        owner: ReturnType<typeof useWorkspaceComputers>[number]
        session: TerminalInfo
        project: string
        checkout: string
        /** True only for a known branch; folders and unknown checkouts are not branches. */
        repository?: Repository
        checkoutIsBranch: boolean
        state: string
        stateTone: TerminalStatusTone
        stateDetail?: string
        childAttention?: string
        computer: string
        runtimeIcon?: RuntimeIcon
      }
}
type RuntimeIcon = RuntimeSnapshot['runtimeIcon']
const typeFilters = [
  { id: 'all', name: 'All' },
  { id: 'thread', name: 'Threads' },
  { id: 'browser', name: 'Pages' },
  { id: 'terminal', name: 'Terminals' },
] as const
type TypeFilter = (typeof typeFilters)[number]['id']
const WORKSPACE_TYPE_FILTER_KEY = 'dovo.workspace.typeFilter.v1'

function readStoredWorkspaceTypeFilter(): TypeFilter {
  try {
    const raw = window.sessionStorage.getItem(WORKSPACE_TYPE_FILTER_KEY)
    if (raw === 'all' || raw === 'thread' || raw === 'browser' || raw === 'terminal') return raw
  } catch {
    // Ignore storage unavailability.
  }
  return 'all'
}
type SectionId = string
/** Bots have their own strip above the sections. */
const isBot = (resource: WorkspaceResource) =>
  resource.row.kind === 'thread' && !!resource.row.task.bot
const focusHomeInput = () =>
  document.querySelector<HTMLElement>('[data-workspace-input] textarea')?.focus()
const isoTime = (time: number) => new Date(time).toISOString()

export default function UnifiedWorkspace({
  entityId,
  browserTarget,
  threadConnection,
  messageId,
  threadRequest,
  threadParent,
  nativeAgentKey,
  navigationKey,
}: StudioViewProps) {
  const uiText = useInterfaceText()

  const enabled = useAppPreferences().unifiedWorkspaceEnabled
  const host = useStudioHost()
  if (!enabled)
    return (
      <div className="p-6 text-sm">
        <p>Enable Unified workspace in Settings → General → Experimental.</p>
        <Button className="mt-3" onClick={() => host.navigate({ viewId: 'general' })}>
          {uiText('Open settings')}
        </Button>
      </div>
    )
  return (
    <WorkspaceContent
      browserTabId={entityId}
      browserTarget={browserTarget}
      threadConnection={threadConnection}
      messageId={messageId}
      threadRequest={threadRequest}
      threadParent={threadParent}
      nativeAgentKey={nativeAgentKey}
      navigationKey={navigationKey}
    />
  )
}

const workspaceContentPreferenceKeys = [
  'threadSectionOrder',
  'unifiedWorkspaceSections',
  'workingSection',
  'threadDensity',
  'projectGrouping',
] as const

const focusLabels = { 'needs-you': 'Needs you', working: 'Working' } as const

function LiveFocusFilters({
  counts,
  focus,
  onChange,
}: {
  counts: ReturnType<typeof workspaceFocusCounts>
  focus: WorkspaceFocus
  onChange: (focus: WorkspaceFocus) => void
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const badge = focus === 'all' ? (counts['needs-you'] ? 'needs-you' : 'working') : focus
  const description = `${uiText(focusLabels[badge])} · ${counts[badge]}`
  const toneClass =
    badge === 'needs-you'
      ? 'bg-status-warning/15 text-status-warning'
      : 'bg-primary/10 text-primary'
  return (
    <div className="inline-flex shrink-0 items-center">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          {focus !== 'all' ? (
            <button
              type="button"
              aria-label={uiText('Live focus filters')}
              aria-description={description}
              className={cn(
                'inline-flex h-5.5 items-center gap-1 rounded-l-full pl-2 pr-1 text-micro font-medium tabular-nums transition-colors hover:opacity-90',
                toneClass,
              )}
            >
              <span className="truncate">{uiText(focusLabels[focus])}</span>
              <span>· {counts[focus]}</span>
            </button>
          ) : (
            <IconButton
              label={description}
              size="sm"
              aria-label={uiText('Live focus filters')}
              aria-description={description}
              className={cn('h-5 min-w-5 rounded-full px-1 text-micro tabular-nums', toneClass)}
            >
              {counts[badge]}
            </IconButton>
          )}
        </Popover.Trigger>
        <Popover.Content
          aria-label={uiText('Live focus filters')}
          align="start"
          sideOffset={4}
          className={workspaceMenuClass}
        >
          {(['needs-you', 'working'] as const).map((id) => (
            <Button
              key={id}
              variant="ghost"
              size="sm"
              className="flex h-8 w-full justify-between px-2 text-xs aria-pressed:bg-accent"
              disabled={!counts[id]}
              aria-pressed={focus === id}
              onClick={() => {
                onChange(focus === id ? 'all' : id)
                setOpen(false)
              }}
            >
              {uiText(focusLabels[id])}
              <span className="tabular-nums text-muted-foreground">{counts[id]}</span>
            </Button>
          ))}
        </Popover.Content>
      </Popover.Root>
      {focus !== 'all' && (
        <button
          type="button"
          aria-label={uiText('Clear live focus filter')}
          title={uiText('Clear live focus filter')}
          onClick={() => onChange('all')}
          className={cn(
            'inline-flex h-5.5 items-center rounded-r-full pr-1.5 pl-0.5 text-micro hover:opacity-80',
            toneClass,
          )}
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

/** Home and creation controls, shared by the sidebar and the bar that replaces it when collapsed. */
function WorkspaceNavigation({
  atHome,
  collapsed,
  attention,
  children,
  newThreadDisabled,
  onHome,
  onNewThread,
  onNewPage,
  onNewTerminal,
  onOpenBrief,
}: {
  atHome: boolean
  collapsed: boolean
  attention: ReactNode
  children: ReactNode
  newThreadDisabled: boolean
  onHome: () => void
  onNewThread: () => void
  onNewPage: () => void
  onNewTerminal: () => void
  /** Absent when the computer does not support Briefs. */
  onOpenBrief?: () => void
}) {
  const uiText = useInterfaceText()
  // The chosen item moves focus into its own surface. Dismissing the menu returns to the button.
  const [chosen, setChosen] = useState(false)
  const choose = (action: () => void) => () => {
    setChosen(true)
    action()
  }
  return (
    <div className="flex h-7 min-w-0 flex-1 items-center @[264px]/sidebar:gap-0.5">
      <Button
        size="sm"
        variant="ghost"
        aria-label="Workspace home"
        data-workspace-home=""
        aria-current={atHome ? 'page' : undefined}
        className={cn(
          'h-7 min-w-7 gap-1 px-1 text-xs',
          atHome ? 'bg-accent text-foreground' : 'text-muted-foreground',
        )}
        onClick={onHome}
      >
        <House className="size-3.5" aria-hidden="true" />
        <span className={collapsed ? '' : 'hidden @[300px]/sidebar:inline'}>{uiText('Home')}</span>
      </Button>
      {(!atHome || collapsed) && attention}
      {children}
      <Button
        size="sm"
        variant="ghost"
        className="h-7 min-w-7 shrink gap-1 px-0.5 text-micro @[264px]/sidebar:px-1 @[264px]/sidebar:text-xs"
        aria-label={uiText('New thread')}
        title={uiText('New thread')}
        disabled={newThreadDisabled}
        onClick={onNewThread}
      >
        <SquarePen className="size-3.5" aria-hidden="true" />
        <span className={collapsed ? 'truncate' : 'hidden truncate @[242px]/sidebar:inline'}>
          {uiText('New thread')}
        </span>
      </Button>
      <DropdownMenu.Root onOpenChange={(open) => open && setChosen(false)}>
        <DropdownMenu.Trigger asChild>
          <IconButton label={uiText('New item')} className="size-7 shrink-0">
            <Plus className="size-3.5" aria-hidden="true" />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          className={workspaceMenuClass}
          align="end"
          sideOffset={4}
          collisionPadding={8}
          finalFocus={chosen ? 'none' : 'trigger'}
        >
          <DropdownMenu.Item className={workspaceMenuItemClass} onSelect={choose(onNewPage)}>
            <Globe2 aria-hidden="true" />
            {uiText('Browser page')}
          </DropdownMenu.Item>
          <DropdownMenu.Item className={workspaceMenuItemClass} onSelect={choose(onNewTerminal)}>
            <Terminal aria-hidden="true" />
            {uiText('Terminal')}
          </DropdownMenu.Item>
          {onOpenBrief && (
            <DropdownMenu.Item className={workspaceMenuItemClass} onSelect={choose(onOpenBrief)}>
              <ScrollText aria-hidden="true" />
              {uiText('Brief')}
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  )
}

function SidebarSection({
  id,
  name,
  status,
  count,
  breakdown,
  expanded,
  revealMatches,
  onToggle,
  children,
}: {
  id: SectionId
  name: string
  status?: UnifiedSectionStatusFilter
  count: number
  breakdown?: string
  expanded: boolean
  revealMatches: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  const showStatusDot =
    id === 'needs-input' ||
    id === 'working' ||
    id === 'snoozed' ||
    id === 'settled' ||
    status === 'needs-input' ||
    status === 'working'
  return (
    <section aria-label={`${name} workspace items`}>
      <details
        data-section={id}
        data-section-status={status && status !== 'all' ? status : undefined}
        open={expanded || revealMatches}
        className="group studio-list-section mb-1 shrink-0"
      >
        <summary
          aria-disabled={revealMatches || undefined}
          className="studio-list-section-header"
          onClick={(event) => {
            event.preventDefault()
            if (!revealMatches) onToggle()
          }}
        >
          <ChevronDown size={11} className="studio-list-section-chevron" aria-hidden="true" />
          {showStatusDot && <span className="studio-thread-section-dot" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">{uiText(name)}</span>
          {breakdown && <span className="truncate text-micro font-normal">{breakdown}</span>}
          <span>{count}</span>
        </summary>
        {(expanded || revealMatches) && <div className="pt-1">{children}</div>}
      </details>
    </section>
  )
}

function WorkspaceContent({
  browserTabId,
  browserTarget,
  threadConnection,
  messageId,
  threadRequest,
  threadParent,
  nativeAgentKey,
  navigationKey,
}: {
  browserTabId?: string
  browserTarget?: StudioViewProps['browserTarget']
  threadConnection?: StudioViewProps['threadConnection']
  messageId?: StudioViewProps['messageId']
  threadRequest?: StudioViewProps['threadRequest']
  threadParent?: StudioViewProps['threadParent']
  nativeAgentKey?: StudioViewProps['nativeAgentKey']
  navigationKey?: number
}) {
  const uiText = useInterfaceText()

  const preferences = useAppPreferences(workspaceContentPreferenceKeys)
  const store = useWorkspace()
  const computers = useWorkspaceComputers()
  const host = useStudioHost()
  const sidebar = useNavigationSidebar()
  const [restored] = useState(readWorkspaceTabs)
  const [state, setState] = useState(restored.state)
  const taskStore = useTaskActionStore()
  const browserWindowId = sharedBrowserWindowId(host)
  // BrowserPane reads and writes this list while its page surface is hidden, so the sidebar and pane
  // share one authoritative copy; undefined until a pane hydrates a fresh browser workspace.
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[] | undefined>(() =>
    restoredSharedBrowserTabs(browserWindowId),
  )
  const [browserLifecycleRequest, setBrowserLifecycleRequest] = useState<BrowserLifecycleRequest>()
  const browserTabsRef = useRef(browserTabs)
  useLayoutEffect(() => {
    browserTabsRef.current = browserTabs
  })
  const [browserTabTargets, setBrowserTabTargets] = useState<readonly BrowserTabTarget[]>([])
  const registerTabTarget = useCallback(
    (target: BrowserTabTarget | null, element: HTMLDivElement) => {
      setBrowserTabTargets((previous) => {
        const remaining = previous.filter((entry) => entry.element !== element)
        return target
          ? [...remaining, target]
          : remaining.length === previous.length
            ? previous
            : remaining
      })
    },
    [],
  )
  const setControlledBrowserTabs = useCallback<Dispatch<SetStateAction<BrowserTab[]>>>((action) => {
    // The pane can select another page before this list commits. Compare with the newest one.
    if (typeof action !== 'function') browserTabsRef.current = action
    setBrowserTabs((previous) => (typeof action === 'function' ? action(previous ?? []) : action))
  }, [])
  const pages = useMemo(() => (browserTabs ?? []).filter((tab) => !tab.previewOf), [browserTabs])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const [pendingActions, setPendingActions] = useState<ReadonlySet<string>>(() => new Set())
  const pendingActionsRef = useRef(new Set<string>())
  const taskOwners = useRef(new Map<string, TaskOwner>())
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    pinned: true,
    'needs-input': true,
    active: true,
    working: false,
    later: false,
    snoozed: true,
    settled: true,
  })
  const [showAllSettled, setShowAllSettled] = useState(false)
  const [search, setSearch] = useState('')
  const [emptyBotMount, setEmptyBotMount] = useState<HTMLDivElement | null>(null)
  const clearSearch = useCallback(() => setSearch(''), [])
  const [filter, setFilter] = useState<TypeFilter>(readStoredWorkspaceTypeFilter)
  useEffect(() => {
    try {
      window.sessionStorage.setItem(WORKSPACE_TYPE_FILTER_KEY, filter)
    } catch {
      // Ignore storage unavailability.
    }
  }, [filter])
  const handleTypeShortcut = useCallback((index: number) => {
    const target = typeFilters[index]
    if (target) setFilter(target.id)
  }, [])
  const { sidebarRef, searchRef } = useWorkspaceNavigation(clearSearch, handleTypeShortcut)
  const searching = !!search.trim()
  const [focus, setFocus] = useState<WorkspaceFocus>('all')
  const [chosenComputer, setChosenComputer] = useState('')
  // A removed computer must not keep filtering the list after its switcher is gone.
  const computer =
    computers.length > 1 && computers.some((owner) => owner.profile.id === chosenComputer)
      ? chosenComputer
      : ''
  const [projectFilter, setProjectFilter] = useState('')
  const project = resolveWorkspaceProject(projectFilter, computers)
  const preferredThreads = useMemo(
    () =>
      preferredThreadCopies(
        computers.map((owner) => ({
          runtimeId:
            owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
          connected: owner.connected,
          tasks: owner.snapshot?.workspace.tasks ?? [],
        })),
      ),
    [computers],
  )
  const threadEntries = useMemo(
    () =>
      collectTasks(
        computers.flatMap((owner) =>
          owner.snapshot
            ? [
                {
                  runtimeId: owner.profile.id,
                  name: runtimeComputerName(owner),
                  online: owner.connected,
                  snapshot: owner.snapshot,
                  workspace: {
                    ...owner.snapshot.workspace,
                    tasks: owner.snapshot.workspace.tasks.filter((task) =>
                      preferredThreads.has(task),
                    ),
                  },
                },
              ]
            : [],
        ),
      ),
    [computers, preferredThreads],
  )
  // Use the Threads forest across computers, retaining unchanged branches while tasks stream.
  const retainThreadTree = useMemo(() => {
    let previous: ReturnType<typeof buildThreadTree<TaskEntry>> | undefined
    return (
      entries: readonly TaskEntry[],
      computer: string,
      runtimeIds: ReadonlyMap<string, string | null>,
    ) => {
      previous = buildThreadTree(
        entries,
        previous?.nodes,
        (entry) => !entry.task.archivedAt && (!computer || entry.source.runtimeId === computer),
        {
          runtimeIds,
          includeSnapshot: (child) => !computer || child.runtimeId === computer,
        },
      )
      return previous
    }
  }, [])
  const threadTree = useMemo(
    () =>
      retainThreadTree(
        threadEntries,
        computer,
        new Map(
          computers.flatMap((owner) =>
            owner.snapshot?.runtimeId
              ? [[owner.snapshot.runtimeId, owner.profile.id] as const]
              : [],
          ),
        ),
      ),
    [retainThreadTree, threadEntries, computer, computers],
  )
  const threadRoots = new Map(threadTree.roots.map((entry) => [entry.key, entry]))
  const [creatingTerminal, setCreatingTerminal] = useState(false)
  const [terminalCommand, setTerminalCommand] = useState<{
    key: string
    command: TerminalPaneCommand
  }>()
  const [terminalStarterVersion, setTerminalStarterVersion] = useState(0)
  const [error, setError] = useState(restored.error ?? '')
  const [lifecycleError, setLifecycleError] = useState('')
  const [switching, setSwitching] = useState(false)
  // A failed computer switch keeps its tab and offers a retry instead of a blank panel.
  const [switchFailure, setSwitchFailure] = useState<{ runtimeId: string; message: string }>()
  const [switchAttempt, setSwitchAttempt] = useState(0)
  const [browserRequest, setBrowserRequest] = useState('')
  const pendingBrowserAction = useRef(false)
  const requestedBrowserTab = useRef<string | undefined>(undefined)
  const [browserLink, setBrowserLink] = useState<BrowserOpenLink | null>(null)
  const pendingBrowserLink = useRef<{ id: string; reject: (error: Error) => void }>(undefined)
  const [threadNavigation, setThreadNavigation] = useState<
    ReadonlyMap<string, StudioNavigation & { navigationKey: number }>
  >(() => new Map())
  const navigationSerial = useRef(0)
  /** Each request gets a new key, so asking twice for the same message or tool works twice. */
  const requestThread = useCallback((tab: WorkspaceTab, target: StudioNavigation) => {
    const request = { ...target, navigationKey: ++navigationSerial.current }
    setThreadNavigation((previous) => new Map(previous).set(workspaceTabKey(tab), request))
  }, [])
  // An evicted thread must open plainly next time. Before paint, so a newer request is never lost.
  useLayoutEffect(() => {
    const warm = new Set(state.tabs.map(workspaceTabKey))
    setThreadNavigation((previous) =>
      [...previous.keys()].every((key) => warm.has(key))
        ? previous
        : new Map([...previous].filter(([key]) => warm.has(key))),
    )
  }, [state.tabs])
  const active = state.tabs.find((tab) => workspaceTabKey(tab) === state.active)
  const surface = creatingTerminal ? 'new-terminal' : active ? 'item' : 'home'
  const current = useRef(state)
  const tabMruRef = useRef<string[]>([])
  useEffect(() => {
    if (!state.active) return
    tabMruRef.current = [
      state.active,
      ...tabMruRef.current.filter((key) => key !== state.active),
    ].slice(0, 24)
  }, [state.active])
  useEffect(() => {
    const onTabKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], .xterm, [data-terminal]',
        )
      )
        return
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab') {
        const nextTab = cycleWorkspaceTabMru(
          current.current,
          tabMruRef.current,
          event.shiftKey ? -1 : 1,
        )
        if (!nextTab) return
        event.preventDefault()
        setCreatingTerminal(false)
        setState((prev) => ({ ...prev, active: workspaceTabKey(nextTab) }))
        return
      }
      const slot = workspaceTabShortcutIndex(event)
      if (slot !== null) {
        const targetTab = current.current.tabs[slot]
        if (!targetTab) return
        event.preventDefault()
        setCreatingTerminal(false)
        setState((prev) => ({ ...prev, active: workspaceTabKey(targetTab) }))
      }
    }
    window.addEventListener('keydown', onTabKeyDown)
    return () => window.removeEventListener('keydown', onTabKeyDown)
  }, [])
  useEffect(() => {
    if (terminalCommand && (state.active !== terminalCommand.key || creatingTerminal))
      setTerminalCommand(undefined)
  }, [terminalCommand, state.active, creatingTerminal])
  current.current = state
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      pendingBrowserLink.current?.reject(new Error('The workspace closed before the link opened.'))
      pendingBrowserLink.current = undefined
    }
  }, [])
  // Older saved tabs may point at thread terminals. Drop the tab once its computer's snapshot
  // confirms the shell is thread-scoped; the shell itself keeps running.
  const threadTerminalKeys = state.tabs
    .filter(
      (tab) =>
        tab.kind === 'terminal' &&
        computers
          .find((entry) => entry.profile.id === tab.runtimeId)
          ?.snapshot?.terminals.some(
            (session) => session.id === tab.id && session.taskId !== STUDIO_TERMINAL_SCOPE,
          ),
    )
    .map(workspaceTabKey)
  useEffect(() => {
    if (!threadTerminalKeys.length) return
    const ineligible = new Set(threadTerminalKeys)
    setState((previous) =>
      reconcileWorkspaceTabs(previous, (tab) =>
        ineligible.has(workspaceTabKey(tab)) ? 'missing' : 'unknown',
      ),
    )
  }, [threadTerminalKeys.join('\n')])
  useEffect(() => {
    try {
      saveWorkspaceTabs(state)
    } catch {
      setError('Could not save workspace tabs. They remain available in this session.')
    }
  }, [state])
  // Threads retain the existing active-computer mutation path; terminals and pages can use
  // explicit remote ownership without changing the user's active computer.
  // Paired computers can load after a restored tab; re-run once its owner appears.
  const activeOwnerPresent =
    active?.kind === 'thread' && computers.some((entry) => entry.profile.id === active.runtimeId)
  useEffect(() => {
    if (active?.kind !== 'thread' || active.runtimeId === store.activeRuntimeId) {
      setSwitching(false)
      setSwitchFailure(undefined)
      return
    }
    if (!activeOwnerPresent) {
      setSwitching(false)
      return
    }
    let alive = true
    const runtimeId = active.runtimeId
    setSwitching(true)
    setSwitchFailure(undefined)
    void store
      .switchRuntime(runtimeId)
      .catch((cause: unknown) => {
        if (alive)
          setSwitchFailure({
            runtimeId,
            message: cause instanceof Error ? cause.message : String(cause),
          })
      })
      .finally(() => {
        if (alive) setSwitching(false)
      })
    return () => {
      alive = false
    }
  }, [
    active?.kind,
    active?.runtimeId,
    activeOwnerPresent,
    store.activeRuntimeId,
    store.switchRuntime,
    switchAttempt,
  ])
  const open = useCallback(
    (tab: WorkspaceTab) => {
      setCreatingTerminal(false)
      const page =
        tab.kind === 'browser'
          ? browserTabsRef.current?.find((page) => page.id === tab.id)
          : undefined
      if (page?.detached && host.browser) {
        void host
          .browser({ action: 'focus-detached-browser', key: page.detached })
          .catch((cause) =>
            setLifecycleError(cause instanceof Error ? cause.message : String(cause)),
          )
        return
      }
      if (tab.kind === 'browser')
        setBrowserTabs((previous) =>
          previous?.map((page) => (page.id === tab.id ? wakeBrowserTab(page) : page)),
        )
      setState((previous) => openWorkspaceTab(previous, tab))
    },
    [host.browser],
  )
  const openBrowser = useCallback(
    (id: string) => open({ kind: 'browser', runtimeId: '', id }),
    [open],
  )
  const selectedExternalTab = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (selectedExternalTab.current === browserTabId) return
    if (browserTabId && !browserTabs?.some((tab) => tab.id === browserTabId)) return
    selectedExternalTab.current = browserTabId
    if (browserTabId) openBrowser(browserTabId)
  }, [browserTabId, browserTabs, openBrowser])
  const selectBrowser = useCallback((id: string) => {
    pendingBrowserAction.current = false
    requestedBrowserTab.current = id
    setCreatingTerminal(false)
    setState((previous) => {
      const placeholder = previous.tabs.find((tab) => tab.kind === 'browser' && tab.id === 'new')
      return openWorkspaceTab(
        placeholder ? closeWorkspaceTab(previous, workspaceTabKey(placeholder)) : previous,
        { kind: 'browser', runtimeId: '', id },
      )
    })
  }, [])
  const newBrowser = useCallback(() => {
    pendingBrowserAction.current = true
    setBrowserRequest(randomUUID())
    openBrowser('new')
  }, [openBrowser])
  const openBrowserLink = useCallback(
    async (url: string, target?: { runtimeId: string; profileId: string }) => {
      if (pendingBrowserLink.current) throw new Error('Wait for the current browser link to open.')
      const address = previewUrl(url)
      if (host.browser) {
        const remoteRuntimeId =
          target?.runtimeId && target.runtimeId !== store.localRuntimeId
            ? target.runtimeId
            : undefined
        const focused = await host.browser({
          action: 'focus-detached-browser',
          key: 'studio:browser:main',
          url: address,
          ...(target?.profileId ? { profileId: target.profileId } : {}),
          ...(remoteRuntimeId ? { runtimeId: remoteRuntimeId } : {}),
        })
        if (focused?.focusedWindowId) return
      }
      const id = randomUUID()
      await new Promise<void>((resolve, reject) => {
        pendingBrowserLink.current = { id, reject }
        setBrowserLink({
          id,
          url: address,
          ...target,
          onResult: (result) => {
            if (pendingBrowserLink.current?.id !== id) return
            pendingBrowserLink.current = undefined
            setBrowserLink(null)
            if ('error' in result) reject(new Error(result.error))
            else {
              selectBrowser(result.tabId)
              resolve()
            }
          },
        })
      })
    },
    [host.browser, selectBrowser, store.localRuntimeId],
  )
  const reportBrowserError = useCallback(
    (cause: unknown) => setLifecycleError(cause instanceof Error ? cause.message : String(cause)),
    [],
  )
  const openBrowserTarget = useCallback(
    async (target: NonNullable<StudioViewProps['browserTarget']>) => {
      if (pendingBrowserLink.current) throw new Error('Wait for the current browser link to open.')
      const id = randomUUID()
      await new Promise<void>((resolve, reject) => {
        pendingBrowserLink.current = { id, reject }
        setBrowserLink({
          id,
          url: '',
          runtimeId: target.runtimeId,
          browserTargetId: target.browserId,
          title: target.title,
          onResult: (result) => {
            if (pendingBrowserLink.current?.id !== id) return
            pendingBrowserLink.current = undefined
            setBrowserLink(null)
            if ('error' in result) reject(new Error(result.error))
            else {
              selectBrowser(result.tabId)
              resolve()
            }
          },
        })
      })
    },
    [selectBrowser],
  )
  const handledBrowserTarget = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!browserTarget) return
    const key = `${navigationKey ?? 0}:${browserTarget.runtimeId}:${browserTarget.browserId}`
    if (handledBrowserTarget.current === key) return
    handledBrowserTarget.current = key
    void openBrowserTarget(browserTarget).catch(reportBrowserError)
  }, [browserTarget, navigationKey, openBrowserTarget, reportBrowserError])
  const handledThreadConnection = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!threadConnection?.threadId) return
    const resolved = resolveThreadRuntime(
      threadConnection,
      computers.map((entry) => entry.profile),
      computers,
    )
    const runtimeId = resolved?.id ?? threadConnection.runtimeId ?? ''
    if (!runtimeId) return
    const resolvedMessageId = messageId ?? threadConnection.messageId
    const resolvedNativeAgentKey = nativeAgentKey ?? threadConnection.nativeAgentKey
    const resolvedThreadRequest = threadRequest ?? threadConnection.threadRequest
    const key = `${navigationKey ?? 0}:${runtimeId}:${threadConnection.threadId}:${resolvedMessageId ?? ''}:${resolvedNativeAgentKey ?? ''}:${resolvedThreadRequest?.id ?? ''}`
    if (handledThreadConnection.current === key) return
    handledThreadConnection.current = key
    const tab: WorkspaceTab = {
      kind: 'thread',
      runtimeId,
      id: threadConnection.threadId,
    }
    if (resolvedMessageId || resolvedNativeAgentKey || resolvedThreadRequest || threadParent) {
      requestThread(tab, {
        viewId: 'tasks',
        entityId: threadConnection.threadId,
        messageId: resolvedMessageId,
        nativeAgentKey: resolvedNativeAgentKey,
        threadRequest: resolvedThreadRequest,
        threadParent,
      })
    }
    open(tab)
  }, [
    threadConnection,
    messageId,
    nativeAgentKey,
    threadRequest,
    threadParent,
    navigationKey,
    computers,
    requestThread,
    open,
  ])
  const routing = useRef({ computers, activeRuntimeId: store.activeRuntimeId })
  useLayoutEffect(() => {
    routing.current = { computers, activeRuntimeId: store.activeRuntimeId }
  })
  const api = useMemo<StudioHostApi>(
    () => ({
      ...host,
      taskNavigationGuard: () => {
        const key = current.current.active
        return () => mounted.current && current.current.active === key
      },
      navigate: (target: StudioNavigation, options?: { replace?: boolean }) => {
        if (target.viewId === 'tasks') {
          // Navigation comes from the visible thread; keep its computer even mid-switch.
          const origin = current.current.tabs.find(
            (tab) => workspaceTabKey(tab) === current.current.active,
          )
          const tab: WorkspaceTab = {
            kind: 'thread',
            runtimeId:
              origin?.kind === 'thread' && origin.runtimeId
                ? origin.runtimeId
                : (routing.current.activeRuntimeId ?? ''),
            id: target.entityId ?? '',
          }
          requestThread(tab, target)
          setState((previous) => {
            const selected = previous.tabs.find((tab) => workspaceTabKey(tab) === previous.active)
            const base =
              selected?.kind === 'thread' && !selected.id
                ? closeWorkspaceTab(previous, previous.active)
                : previous
            return openWorkspaceTab(base, tab)
          })
        } else if (target.viewId === 'browser') {
          if (target.browserTarget)
            void openBrowserTarget(target.browserTarget).catch(reportBrowserError)
          else if (target.entityId) void openBrowserLink(target.entityId).catch(reportBrowserError)
          else newBrowser()
        } else host.navigate(target, options)
      },
      openThread: (target: Parameters<NonNullable<typeof host.openThread>>[0]) => {
        const computers = routing.current.computers
        const owner = resolveThreadRuntime(
          target,
          computers.map((entry) => entry.profile),
          computers,
        )
        if (!owner) {
          return host.openThread?.(target)
        }
        const tab: WorkspaceTab = {
          kind: 'thread',
          runtimeId: owner.id,
          id: target.threadId,
        }
        requestThread(tab, {
          viewId: 'tasks',
          entityId: target.threadId,
          messageId: target.messageId,
          nativeAgentKey: target.nativeAgentKey,
          threadRequest: target.threadRequest,
          threadParent: target.parent,
        })
        open(tab)
      },
      openBrowserLink,
      getLinkActions: (url, options) =>
        host.getLinkActions?.(url, { ...options, browser: options?.browser ?? openBrowserLink }) ??
        [],
      openLink: (url, options) => {
        if (options?.signal?.aborted) return
        const browser = options?.browser ?? openBrowserLink
        if (host.openLink) host.openLink(url, { ...options, browser })
        else if (
          !host.openPullLink?.(url, options?.origin) &&
          !host.openPipelineLink?.(url, options?.origin)
        )
          void Promise.resolve(browser(url)).catch(reportBrowserError)
      },
    }),
    [host, open, requestThread, openBrowserLink, newBrowser, reportBrowserError],
  )
  /** Serialize lifecycle changes per item; closing or hiding never ends a session. */
  const runLifecycle = (tab: WorkspaceTab, action: () => Promise<void> | void) => {
    const key = workspaceTabKey(tab)
    if (pendingActionsRef.current.has(key)) return
    pendingActionsRef.current.add(key)
    setPendingActions(new Set(pendingActionsRef.current))
    setLifecycleError('')
    void (async () => {
      try {
        await action()
      } catch (cause: unknown) {
        if (mounted.current)
          setLifecycleError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        pendingActionsRef.current.delete(key)
        if (mounted.current) setPendingActions(new Set(pendingActionsRef.current))
      }
    })()
  }
  const createThread = (task: Task, owner: TaskOwner, templateId?: string) => {
    const tab: WorkspaceTab = { kind: 'thread', runtimeId: owner.runtimeId ?? '', id: task.id }
    runLifecycle(tab, async () => {
      const computer = computers.find((entry) => entry.profile.id === owner.runtimeId)
      if (!computer?.connected) throw new Error(`${owner.name} is offline.`)
      const repository = computer.snapshot?.workspace.repositories.find(
        (entry) => entry.id === task.repositoryId,
      )
      if (!repository) throw new Error('This project is no longer available.')
      const template = repository.templates?.find((entry) => entry.id === templateId)
      if (templateId && !template) throw new Error('This template is no longer available.')
      const created = {
        ...createTask({
          title: template?.name ?? 'New thread',
          objective: '',
          agentId: '',
          ...resolveTaskDefaults(computer.snapshot?.defaults, repository),
          repositoryId: repository.id,
        }),
        ...(template
          ? templateTaskFields(template, computer.snapshot?.linkedCheckoutTemplatesSupported)
          : {}),
      }
      const result = await store.readRuntime(
        computer.profile,
        '/api/workspace',
        { collection: 'tasks', id: created.id, create: created, changes: {} },
        workspacePatchResultSchema,
        'PATCH',
      )
      if (result.outcome === 'rejected')
        throw new Error(result.reason ?? 'The new thread could not be saved.')
      await store.refreshRuntime(computer.profile).catch((cause: unknown) => {
        if (mounted.current)
          setLifecycleError(`Thread created, but its status could not refresh: ${String(cause)}`)
      })
      if (mounted.current) open({ kind: 'thread', runtimeId: computer.profile.id, id: created.id })
    })
  }
  const sectionRule = { now }
  const resources: WorkspaceResource[] = [
    ...computers.flatMap((owner) => {
      const source = {
        runtimeId: owner.profile.id,
        name: runtimeComputerName(owner),
        online: owner.connected,
      }
      const snapshot = owner.snapshot
      // Every resource below comes from the snapshot; none exist before it arrives.
      if (!snapshot) return []
      // Reuse the previous owner object while its facts are unchanged, so thread rows stay memoized.
      const taskOwner = retainTaskOwner(taskOwners.current.get(owner.profile.id), {
        ...source,
        connection: owner.profile.connection,
        address: owner.profile.connection.address,
        workspace: snapshot.workspace,
        snapshot,
      })
      taskOwners.current.set(owner.profile.id, taskOwner)
      const input = taskFamilyInputIds(
        snapshot.workspace.tasks,
        [
          ...(snapshot.questions ?? []).filter((question) => question.routing !== 'parent'),
          ...(snapshot.approvals ?? []),
          ...(snapshot.secureInputs ?? []),
        ].map((request) => request.taskId),
      )
      const shellCounts = new Map<string, number>()
      for (const session of snapshot.terminals)
        if (!session.exited)
          shellCounts.set(session.taskId, (shellCounts.get(session.taskId) ?? 0) + 1)
      // An archived parent can represent active work in its thread family.
      const threads = snapshot.workspace.tasks
        .filter(
          (task) =>
            preferredThreads.has(task) &&
            !task.example &&
            (!task.archivedAt ||
              threadTree.contextKeys.has(taskCollectionKey(owner.profile.id, task.id))),
        )
        .map((task): WorkspaceResource => {
          const tab = { kind: 'thread' as const, runtimeId: owner.profile.id, id: task.id }
          // Capture the owner now so a later active-computer switch cannot redirect the write.
          const patch = (updates: Parameters<ReturnType<typeof taskActionClient>['patch']>[1]) =>
            taskActionClient(taskStore, source).patch(task, updates)
          const needsInput = input.has(task.id)
          return {
            tab,
            title: task.title || 'Untitled thread',
            detail: source.name,
            offline: !owner.connected,
            pinned: !!task.pinned,
            status: threadStatus(task, { ...sectionRule, needsInput }),
            snoozedUntil: task.snoozedUntil ?? undefined,
            settleDisabled: task.status === 'running',
            pin: () => patch({ pinned: !task.pinned }),
            settle: () => patch({ archived: !task.archived, snoozedUntil: null }),
            snooze: (until) => patch({ snoozedUntil: until }),
            row: {
              kind: 'thread',
              task,
              owner: taskOwner,
              needsInput,
              terminals: shellCounts.get(task.id) ?? 0,
            },
          }
        })
      // Thread terminals belong to their thread, as browser previews do; only standalone shells mix in.
      const terminals = snapshot.terminals
        .filter((session) => session.taskId === STUDIO_TERMINAL_SCOPE)
        .map((session: TerminalInfo): WorkspaceResource => {
          // Workflow metadata only; settling or snoozing never stops the shell.
          const update = async (updates: Omit<UpdateTerminal, 'id'>) => {
            if (!owner.connected) throw new Error(`${source.name} is offline.`)
            await store.readRuntime(
              owner.profile,
              '/api/terminals/update',
              { id: session.id, ...updates },
              responses.terminal,
              'POST',
            )
            // The write committed; a failed refresh must not report the change as failed.
            await store.refreshRuntime(owner.profile).catch(() => undefined)
          }
          const view = terminalViewChange(session, snapshot.terminalTurnsSupported)
          const activity = terminalStatus(session, owner.connected, snapshot.terminals)
          const repository = snapshot.workspace.repositories.find(
            (item) => item.id === session.repositoryId,
          )
          // A worktree with an unknown branch must not claim the project's main branch.
          const branch =
            session.checkoutBranch ??
            (session.execution === 'worktree' ? undefined : repository?.branch)
          return {
            tab: { kind: 'terminal' as const, runtimeId: owner.profile.id, id: session.id },
            title: session.title,
            detail: `${source.name} · ${terminalContext(session, snapshot.workspace)}`,
            offline: !owner.connected,
            pinned: !!session.pinned,
            status: terminalSectionStatus(session, activity, sectionRule),
            snoozedUntil: session.snoozedUntil,
            detachParent:
              session.parentTerminalId && snapshot.terminalChildrenSupported
                ? () => update({ parentTerminalId: null })
                : undefined,
            readAction: view && {
              label: view.seen ? 'Mark read' : 'Mark unread',
              run: () => update({ view }),
            },
            pin: () => update({ pinned: !session.pinned }),
            settle: () => update({ settled: !session.settledAt, snoozedUntil: null }),
            snooze: (until) => update({ snoozedUntil: until }),
            row: {
              kind: 'terminal',
              owner,
              session,
              project: repository?.name ?? 'Home folder',
              checkout:
                branch ??
                (!repository
                  ? 'Home folder'
                  : (session.directory ??
                    (session.execution === 'worktree' ? 'Worktree' : 'Local checkout'))),
              repository,
              checkoutIsBranch: branch !== undefined,
              state: activity.label,
              stateTone: activity.tone,
              stateDetail: activity.detail,
              childAttention: activity.childAttention,
              computer: source.name,
              runtimeIcon: snapshot.runtimeIcon,
            },
          }
        })
      return [...threads, ...terminals]
    }),
    ...pages.map((page): WorkspaceResource => {
      const status = pageStatus(page, now)
      return {
        tab: { kind: 'browser' as const, runtimeId: '', id: page.id },
        title: page.title || page.url || 'New browser tab',
        detail: `${page.url || 'Browser'}${isPrivateBrowserProfile(page.profileId) ? ' · Private' : ''}`,
        offline: false,
        pinned: !!page.pinned,
        status,
        snoozedUntil:
          status === 'snoozed' && page.snoozedUntil !== undefined
            ? isoTime(page.snoozedUntil)
            : undefined,
        pin: () =>
          setBrowserLifecycleRequest({
            requestId: randomUUID(),
            tabId: page.id,
            action: page.pinned ? 'unpin' : 'pin',
          }),
        settle: () =>
          setBrowserLifecycleRequest({
            requestId: randomUUID(),
            tabId: page.id,
            action: status === 'settled' ? 'wake' : 'settle',
          }),
        snooze: (until) =>
          setBrowserLifecycleRequest(
            until === null
              ? { requestId: randomUUID(), tabId: page.id, action: 'wake' }
              : {
                  requestId: randomUUID(),
                  tabId: page.id,
                  action: 'snooze',
                  until: Date.parse(until),
                },
          ),
        row: {
          kind: 'browser',
          page,
        },
      }
    }),
  ]
  const threadKey = (resource: WorkspaceResource) =>
    taskCollectionKey(resource.tab.runtimeId, resource.tab.id)
  const listResources = sortWorkspaceActivity(
    resources.flatMap((resource): WorkspaceResource[] => {
      if (resource.row.kind !== 'thread') return [resource]
      const root = threadRoots.get(threadKey(resource))
      if (!root) return []
      return [
        {
          ...resource,
          status: !resource.row.task.archived && root.needsInput ? 'needs-input' : resource.status,
          row: { ...resource.row, needsInput: root.needsInput },
        },
      ]
    }),
    (resource) => ({
      key: taskCollectionKey(resource.tab.runtimeId, resource.tab.id),
      kind: resource.row.kind,
      pinned: resource.pinned,
      activityAt:
        resource.row.kind === 'thread'
          ? Date.parse(taskPromptTime(resource.row.task))
          : resource.row.kind === 'browser'
            ? resource.row.page.visitedAt
            : undefined,
    }),
  )
  const selectedThreadKey =
    active?.kind === 'thread' ? taskCollectionKey(active.runtimeId, active.id) : undefined
  const selectedRootKey = selectedThreadKey && threadTree.rootKeys.get(selectedThreadKey)
  const scopedResources = listResources.filter(
    (resource) =>
      !isBot(resource) &&
      matchesWorkspaceScope(resource, {
        computers,
        computer:
          resource.row.kind === 'thread' && threadTree.contextKeys.has(threadKey(resource))
            ? ''
            : computer,
        project,
      }),
  )
  const typedResources = scopedResources.filter(
    (resource) => filter === 'all' || resource.tab.kind === filter,
  )
  const focusCounts = workspaceFocusCounts(typedResources)
  const exhausted = focus !== 'all' && !focusCounts[focus]
  useEffect(() => {
    if (exhausted) setFocus('all')
  }, [exhausted])
  const matchingResources = typedResources.filter(
    (resource) =>
      (exhausted || matchesWorkspaceFocus(resource, focus)) &&
      (`${resource.title} ${resource.detail}`.toLowerCase().includes(search.toLowerCase()) ||
        (resource.tab.kind === 'thread' &&
          threadDescendants(threadTree.nodes.get(threadKey(resource))?.children ?? []).some(
            (child) =>
              `${child.title} ${child.computerName}`.toLowerCase().includes(search.toLowerCase()),
          ))),
  )
  const currentResources = scopedResources.filter((resource) => !isLater(resource))
  // A thread list elsewhere may limit settled threads. Ask for all of them only while they show.
  const scopedComputers = computers.filter((owner) => !computer || owner.profile.id === computer)
  const settledConnections = () => scopedComputers.map((owner) => owner.profile.connection)
  const watchedSettled = JSON.stringify(
    showAllSettled || searching || projectFilter ? settledConnections() : [],
  )
  const watchAllSettled = useEffectEvent(() =>
    settledConnections().map((connection) => watchRuntimeSettled(connection)),
  )
  useEffect(() => {
    if (watchedSettled === '[]') return
    const stops = watchAllSettled()
    return () => stops.forEach((stop) => stop())
  }, [watchedSettled])
  const omittedSettled =
    searching || projectFilter || focus !== 'all' || (filter !== 'all' && filter !== 'thread')
      ? 0
      : omittedSettledCount(
          scopedComputers.map((owner) => ({
            runtimeId:
              owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
            tasks: owner.snapshot?.workspace.tasks ?? [],
            page: owner.snapshot?.olderSettled,
          })),
        )
  // Row commands resolve current committed resources, including after a computer switch.
  const rowContext = {
    resources: new Map(resources.map((item) => [workspaceTabKey(item.tab), item])),
    open,
    runLifecycle,
    createThread,
    projectGrouping: preferences.projectGrouping,
  }
  const rowContextRef = useRef(rowContext)
  useLayoutEffect(() => {
    rowContextRef.current = rowContext
  })
  const threadCommands = useMemo<WorkspaceThreadCommands>(
    () => ({
      open: (key) => {
        const context = rowContextRef.current,
          resource = context.resources.get(key)
        if (resource) context.open(resource.tab)
      },
      pin: (key) => {
        const context = rowContextRef.current,
          resource = context.resources.get(key)
        if (resource) context.runLifecycle(resource.tab, resource.pin)
      },
      settle: (key) => {
        const context = rowContextRef.current,
          resource = context.resources.get(key)
        if (resource) context.runLifecycle(resource.tab, resource.settle)
      },
      snooze: (key, until) => {
        const context = rowContextRef.current,
          resource = context.resources.get(key)
        if (resource) context.runLifecycle(resource.tab, () => resource.snooze(until))
      },
      create: (key, templateId) => {
        const context = rowContextRef.current,
          resource = context.resources.get(key)
        if (resource?.row.kind === 'thread')
          context.createThread(resource.row.task, resource.row.owner, templateId)
      },
      filter: (key) => {
        const resource = rowContextRef.current.resources.get(key)
        if (resource?.row.kind !== 'thread') return
        const { task, owner } = resource.row
        const repository = owner.repositories.find((entry) => entry.id === task.repositoryId)
        if (!repository) return
        setProjectFilter(
          workspaceProjectKey(
            resource.tab.runtimeId,
            repository,
            rowContextRef.current.projectGrouping,
          ),
        )
        setSearch('')
        setChosenComputer('')
        setFilter('all')
        setFocus('all')
      },
      deselect: () => setState((previous) => ({ ...previous, active: '' })),
      error: setLifecycleError,
    }),
    [],
  )
  /** One row per item, in its kind's established design. */
  const sectionConfig = useMemo(
    () => normalizeUnifiedWorkspaceSections(preferences.unifiedWorkspaceSections),
    [preferences.unifiedWorkspaceSections],
  )
  const browserTabGroupsEnabled = preferences.browserTabGroupsEnabled !== false
  const browserNestedTabsEnabled = preferences.browserNestedTabsEnabled !== false
  const collapsedBrowserTabGroups = useMemo(
    () => new Set(preferences.collapsedBrowserTabGroupNames ?? []),
    [preferences.collapsedBrowserTabGroupNames],
  )
  const collapsedBrowserTabs = useMemo(
    () => new Set(preferences.collapsedBrowserTabIds ?? []),
    [preferences.collapsedBrowserTabIds],
  )
  const toggleBrowserTabGroup = useCallback(
    (name: string) => {
      const current = preferences.collapsedBrowserTabGroupNames ?? []
      updateAppPreferences({
        collapsedBrowserTabGroupNames: current.includes(name)
          ? current.filter((entry) => entry !== name)
          : [...current, name],
      })
    },
    [preferences.collapsedBrowserTabGroupNames],
  )
  const toggleBrowserTabChildren = useCallback(
    (tabId: string) => {
      const current = preferences.collapsedBrowserTabIds ?? []
      updateAppPreferences({
        collapsedBrowserTabIds: current.includes(tabId)
          ? current.filter((entry) => entry !== tabId)
          : [...current, tabId],
      })
    },
    [preferences.collapsedBrowserTabIds],
  )
  const ungroupBrowserTabGroup = useCallback(
    (name: string) => {
      setBrowserTabs((previous) => {
        if (!previous) return previous
        const ids = new Set(
          previous
            .filter((item) => isGroupableBrowserTabItem(item) && item.groupName?.trim() === name)
            .map((item) => item.id),
        )
        if (!ids.size) return previous
        return applyBrowserTabGroup(previous, ids, '', 'blue', {
          includeDescendants: browserNestedTabsEnabled,
        })
      })
    },
    [browserNestedTabsEnabled],
  )
  const renderResource = (
    resource: WorkspaceResource,
    pinnedPage = false,
    browserRow?: BrowserTabTreeRow<BrowserTab>,
  ) => {
    const key = workspaceTabKey(resource.tab)
    const status: WorkspaceRowStatus =
      resource.status === 'settled' || resource.status === 'snoozed' ? resource.status : 'active'
    const shell = {
      title: resource.title,
      selected:
        surface === 'item' &&
        (key === state.active ||
          (resource.tab.kind === 'thread' && threadKey(resource) === selectedRootKey)),
      disabled: switching,
      status,
      onSelect: () => open(resource.tab),
      actions: {
        title: resource.title,
        pinned: resource.pinned,
        settled: resource.status === 'settled',
        snoozedUntil: resource.snoozedUntil,
        disabled:
          switching ||
          pendingActions.has(key) ||
          resource.offline ||
          (resource.row.kind === 'browser' && !!resource.row.page.detached),
        detachParent:
          resource.detachParent && (() => runLifecycle(resource.tab, resource.detachParent!)),
        readAction: resource.readAction && {
          label: resource.readAction.label,
          run: () => runLifecycle(resource.tab, resource.readAction!.run),
        },
        settleDisabled: resource.settleDisabled,
        onPin: () => runLifecycle(resource.tab, resource.pin),
        onSettle: () => runLifecycle(resource.tab, resource.settle),
        onSnooze: (until: string | null) =>
          runLifecycle(resource.tab, () => resource.snooze(until)),
      } satisfies WorkspaceResourceMenuProps,
    }
    const row = resource.row
    return row.kind === 'thread' ? (
      <WorkspaceThreadRow
        key={key}
        density={preferences.threadDensity}
        hideProject={!!projectFilter}
        showComputer={computers.length > 1}
        rowKey={key}
        commands={threadCommands}
        title={shell.title}
        selected={shell.selected}
        disabled={shell.disabled}
        pinned={resource.pinned}
        showPinBadge={!sectionConfig.pinAllOnTop && resource.pinned}
        settled={resource.status === 'settled'}
        snoozedUntil={resource.snoozedUntil}
        actionDisabled={shell.actions.disabled}
        settleDisabled={resource.settleDisabled}
        {...row}
        thread={threadTree.nodes.get(threadKey(resource))}
        selectedThreadKey={threadKey(resource) === selectedRootKey ? selectedThreadKey : undefined}
      />
    ) : row.kind === 'browser' ? (
      <WorkspacePageRow
        key={key}
        {...shell}
        {...row}
        pinnedPage={pinnedPage}
        nestDepth={browserRow?.depth ?? 0}
        hasChildren={browserRow?.hasChildren ?? false}
        childCount={browserRow?.childCount ?? 0}
        childrenCollapsed={browserRow?.collapsed ?? false}
        onToggleChildren={
          browserRow?.hasChildren ? () => toggleBrowserTabChildren(row.page.id) : undefined
        }
        registerTabTarget={registerTabTarget}
      />
    ) : (
      <WorkspaceTerminalRow
        key={key}
        density={preferences.threadDensity}
        hideProject={!!projectFilter}
        showComputer={computers.length > 1}
        workspaceType
        {...shell}
        {...row}
        pinned={resource.pinned}
        showPinBadge={!sectionConfig.pinAllOnTop && resource.pinned}
        offline={resource.offline}
        menu={{
          owner: row.owner,
          session: row.session,
          onError: setLifecycleError,
          onNew: () => setCreatingTerminal(true),
          onCommand: (action) => {
            open(resource.tab)
            setTerminalCommand({ key, command: { requestId: randomUUID(), action } })
          },
        }}
      />
    )
  }
  const showHome = () => {
    setCreatingTerminal(false)
    setState(showWorkspaceOverview)
    requestAnimationFrame(focusHomeInput)
  }
  /** Leaving an item shows Home. Its thread, shell or Brief is unchanged. */
  const leaveItem = (key: string) => {
    if (current.current.active === key) requestAnimationFrame(focusHomeInput)
    setState((previous) => closeWorkspaceTab(previous, key))
  }
  const clearFilters = () => {
    setSearch('')
    setChosenComputer('')
    setFilter('all')
    setProjectFilter('')
    setFocus('all')
  }
  const { main: mainSections, later: laterSections } = unifiedWorkspaceSections(
    matchingResources,
    sectionConfig,
    preferences.threadSectionOrder,
    preferences.workingSection,
  )
  const unifiedFilterSuggestions = collectFieldFilterSuggestions(
    resources.map((resource) => describeUnifiedResourceFilterMeta(resource)),
    {
      project: (meta) => meta.project,
      computer: (meta) => meta.computer,
      branch: (meta) => meta.branch,
      provider: (meta) => meta.provider,
      domain: (meta) => extractUrlHostname(meta.url),
      'browser-group': (meta) => meta.browserGroup,
    } satisfies Partial<
      Record<
        UnifiedSectionFilterField,
        (meta: ReturnType<typeof describeUnifiedResourceFilterMeta>) => string | undefined
      >
    >,
  )
  const later = laterSummary(laterSections, omittedSettled)
  const isSectionExpanded = (id: SectionId, collapsedByDefault = false) =>
    openSections[id] ?? !collapsedByDefault
  const revealMatches = searching || focus !== 'all'
  const renderItems = (section: WorkspaceSection<string, WorkspaceResource>) => {
    const total = workspaceSectionTotal(section, omittedSettled)
    const previewed = section.id === 'settled' && !searching && total > settledThreadPreviewLimit
    const items =
      previewed && !showAllSettled
        ? section.items.slice(0, settledThreadPreviewLimit)
        : section.items
    const pinnedPages =
      section.id === 'pinned' || !sectionConfig.pinAllOnTop
        ? items.filter((item) => item.tab.kind === 'browser' && item.pinned)
        : []
    const nonPinned = items.filter((item) => !pinnedPages.includes(item))
    const sectionBrowserItems = nonPinned.filter(
      (item): item is WorkspaceResource & { row: { kind: 'browser'; page: BrowserTab } } =>
        item.row.kind === 'browser',
    )
    const allowBrowserGroups =
      browserTabGroupsEnabled && section.id !== 'settled' && section.id !== 'snoozed'
    const renderedBody: ReactNode[] = []
    if (!sectionBrowserItems.length || (!allowBrowserGroups && !browserNestedTabsEnabled)) {
      for (const item of nonPinned) renderedBody.push(renderResource(item))
    } else {
      const resourceByTabId = new Map(sectionBrowserItems.map((item) => [item.row.page.id, item]))
      const partition = partitionBrowserTabGroups(
        sectionBrowserItems.map((item) => item.row.page),
        {
          tabGroupsEnabled: allowBrowserGroups,
          nestedTabsEnabled: browserNestedTabsEnabled,
          collapsedTabIds: collapsedBrowserTabs,
          expandAll: revealMatches,
          revealTabId: active?.kind === 'browser' ? active.id : undefined,
        },
      )
      const groupByTabId = new Map<string, (typeof partition.namedGroups)[number]>()
      for (const group of partition.namedGroups) {
        for (const tab of group.tabs) groupByTabId.set(tab.id, group)
      }
      const ungroupedRootSlices = new Map<string, BrowserTabTreeRow<BrowserTab>[]>()
      let currentSlice: BrowserTabTreeRow<BrowserTab>[] | undefined
      for (const row of partition.ungroupedRows) {
        if (row.depth === 0) {
          currentSlice = [row]
          ungroupedRootSlices.set(row.tab.id, currentSlice)
        } else if (currentSlice) {
          currentSlice.push(row)
        }
      }
      const emittedGroups = new Set<string>()
      const emittedTabIds = new Set<string>()
      for (const item of nonPinned) {
        if (item.row.kind !== 'browser') {
          renderedBody.push(renderResource(item))
          continue
        }
        const tabId = item.row.page.id
        if (emittedTabIds.has(tabId)) continue
        const group = groupByTabId.get(tabId)
        if (group) {
          if (emittedGroups.has(group.name)) continue
          emittedGroups.add(group.name)
          for (const tab of group.tabs) emittedTabIds.add(tab.id)
          const collapsed = !revealMatches && collapsedBrowserTabGroups.has(group.name)
          renderedBody.push(
            <div
              key={`${section.id}:tab-group:${group.name}`}
              data-browser-tab-group={group.name}
              className="studio-browser-tab-group-folder mb-1"
            >
              <div className="studio-browser-tab-group-header group/tabgroup flex items-center gap-1 rounded-[var(--radius-control)] px-1.5 py-1 text-xs font-medium text-ink-secondary hover:bg-control-hover">
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  aria-label={
                    collapsed
                      ? uiText('Expand tab group {value0}', { value0: group.name })
                      : uiText('Collapse tab group {value0}', { value0: group.name })
                  }
                  onClick={() => toggleBrowserTabGroup(group.name)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {collapsed ? (
                    <ChevronRight size={12} className="shrink-0 text-ink-tertiary" aria-hidden />
                  ) : (
                    <ChevronDown size={12} className="shrink-0 text-ink-tertiary" aria-hidden />
                  )}
                  <span
                    aria-hidden="true"
                    className={cn(
                      'inline-block size-2 shrink-0 rounded-full',
                      groupColors[group.color],
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate text-ink-primary">{group.name}</span>
                  <span className="shrink-0 text-micro tabular-nums text-ink-tertiary">
                    {group.tabs.length}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/tabgroup:opacity-100 group-focus-within/tabgroup:opacity-100 [@media(hover:none)]:opacity-100">
                  <IconButton
                    type="button"
                    label={uiText('Ungroup {value0}', { value0: group.name })}
                    className="size-5"
                    onClick={() => ungroupBrowserTabGroup(group.name)}
                  >
                    <Unlink2 size={11} />
                  </IconButton>
                </div>
              </div>
              {!collapsed && (
                <div className="studio-browser-tab-group-body mt-0.5 flex flex-col gap-0.5">
                  {group.rows.map((row) => {
                    const member = resourceByTabId.get(row.tab.id)
                    return member ? renderResource(member, false, row) : null
                  })}
                </div>
              )}
            </div>,
          )
        } else {
          const slice = ungroupedRootSlices.get(tabId)
          if (!slice) continue
          for (const row of slice) {
            emittedTabIds.add(row.tab.id)
            const member = resourceByTabId.get(row.tab.id)
            if (member) renderedBody.push(renderResource(member, false, row))
          }
        }
      }
    }
    return (
      <>
        {!!pinnedPages.length && (
          <div
            role="group"
            aria-label="Pinned browser tabs"
            className="studio-workspace-pinned-pages"
          >
            {pinnedPages.map((item) => renderResource(item, true))}
          </div>
        )}
        {renderedBody}
        {previewed && (
          <Button
            variant="ghost"
            size="sm"
            className="mx-2 text-xs text-muted-foreground"
            onClick={() => setShowAllSettled(!showAllSettled)}
          >
            {showAllSettled ? uiText('Show fewer') : uiText('Show all {count}', { count: total })}
          </Button>
        )}
      </>
    )
  }
  const toggleSection = (id: SectionId, collapsedByDefault = false) =>
    setOpenSections((previous) => ({
      ...previous,
      [id]: !(previous[id] ?? !collapsedByDefault),
    }))
  const renderSection = (
    section: WorkspaceSection<string, WorkspaceResource> & {
      status?: UnifiedSectionStatusFilter
      collapsedByDefault?: boolean
    },
  ) => (
    <SidebarSection
      key={section.id}
      id={section.id}
      name={section.name}
      status={section.status}
      count={workspaceSectionTotal(section, omittedSettled)}
      expanded={isSectionExpanded(section.id, section.collapsedByDefault)}
      revealMatches={revealMatches}
      onToggle={() => toggleSection(section.id, section.collapsedByDefault)}
    >
      {renderItems(section)}
    </SidebarSection>
  )
  // New work starts on the filtered computer, so it appears in the list the user is looking at.
  const newItemRuntimeId = computer || (store.activeRuntimeId ?? '')
  const openNewItem = (kind: 'thread' | 'brief') =>
    open({ kind, runtimeId: newItemRuntimeId, id: '' })
  const identity = active && workspaceIdentity(active, { computers, browserTabs })
  const navigation = (
    <WorkspaceNavigation
      atHome={surface === 'home'}
      collapsed={!!sidebar?.collapsed}
      attention={
        (focusCounts['needs-you'] > 0 || focusCounts.working > 0) && (
          <LiveFocusFilters
            counts={focusCounts}
            focus={focus}
            onChange={(next) => {
              setFocus(next)
              if (sidebar?.collapsed) sidebar.setCollapsed?.(false)
            }}
          />
        )
      }
      newThreadDisabled={switching || !newItemRuntimeId}
      onHome={showHome}
      onNewThread={() => openNewItem('thread')}
      onNewPage={newBrowser}
      onNewTerminal={() => setCreatingTerminal(true)}
      onOpenBrief={
        computers.find((entry) => entry.profile.id === newItemRuntimeId)?.snapshot?.briefsSupported
          ? () => {
              openNewItem('brief')
              requestAnimationFrame(() => document.getElementById('workspace-content')?.focus())
            }
          : undefined
      }
    >
      {sidebar?.collapsed ? (
        <div className="flex min-w-0 flex-1 items-baseline gap-2 px-2">
          {creatingTerminal ? (
            <span className="truncate text-xs">{uiText('New terminal')}</span>
          ) : (
            identity && (
              <>
                <span className="text-micro text-muted-foreground">
                  {uiText(identity.kindLabel)}
                </span>
                <span className="truncate text-xs font-medium">{identity.title}</span>
              </>
            )
          )}
        </div>
      ) : (
        <div className="studio-thread-toolbar ml-auto flex shrink-0 items-center [&_button]:size-7">
          <ProjectsMenu
            compact
            allDevices
            triggerLabel={uiText('Filter workspace by project')}
            value={projectFilter}
            onChange={(value) => {
              // Adding a folder returns a repository ID on the active computer.
              const added = store.workspace.repositories.find((repo) => repo.id === value)
              setProjectFilter(
                added && value !== 'scratch'
                  ? taskCollectionKey(store.activeRuntimeId, value)
                  : value,
              )
            }}
          />
          <ThreadDisplayOptions
            sectionsTrigger={(closeMenu) => (
              <UnifiedSectionsDialog
                menuItem
                onOpen={closeMenu}
                suggestions={unifiedFilterSuggestions}
              />
            )}
          />
        </div>
      )}
    </WorkspaceNavigation>
  )
  const openHomeThread = (runtimeId: string, id: string, target?: StudioNavigation) => {
    const tab: WorkspaceTab = {
      kind: 'thread',
      runtimeId: runtimeId === 'local' ? (store.activeRuntimeId ?? '') : runtimeId,
      id,
    }
    if (target) requestThread(tab, target)
    open(tab)
  }
  /** The pane selects a neighbor when a page closes. Here Home follows, except for a preview. */
  const pageSelected = (id: string) => {
    const selected = current.current.tabs.find(
      (tab) => tab.kind === 'browser' && workspaceTabKey(tab) === current.current.active,
    )
    const page = selected && browserTabs?.find((item) => item.id === selected.id)
    const closed =
      page && !page.previewOf && !browserTabsRef.current?.some((item) => item.id === page.id)
    if (!closed) selectBrowser(id)
  }
  const browserTabsChanged = useCallback((tabs: BrowserTab[], activeId: string) => {
    // A new-page selection can arrive before its updated browser tab list commits.
    if (requestedBrowserTab.current && !tabs.some((tab) => tab.id === requestedBrowserTab.current))
      return
    requestedBrowserTab.current = undefined
    // The pane's explicit tab list is authoritative: drop every workspace ref to a closed page,
    // but keep the "new" placeholder while its page is still being created. The list leaves out
    // previews, so the page the pane shows also counts as open.
    const live = new Set([...tabs.map((tab) => tab.id), activeId])
    const closed = (tab: WorkspaceTab) =>
      tab.kind === 'browser' &&
      !live.has(tab.id) &&
      !(tab.id === 'new' && pendingBrowserAction.current)
    const lostFocus = current.current.tabs.some(
      (tab) => closed(tab) && workspaceTabKey(tab) === current.current.active,
    )
    setState((previous) =>
      previous.tabs
        .filter(closed)
        .reduce((next, tab) => closeWorkspaceTab(next, workspaceTabKey(tab)), previous),
    )
    // A page can close on its own. Take focus only when nothing else has it.
    if (lostFocus)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) focusHomeInput()
      })
  }, [])
  return (
    <StudioHostProvider api={api}>
      <section aria-label="Unified workspace" className="flex min-h-0 min-w-0 flex-1">
        <SidebarHeader enabled={Boolean(sidebar?.collapsed)} />
        {!sidebar?.collapsed && (
          <ResizableSidebar
            preference="threadListWidth"
            side="left"
            label="Workspace sidebar"
            aria-label="Workspace sidebar"
            maxFraction={0.45}
            maxWidth={640}
            minPaneWidth={220}
            className="studio-task-sidebar flex min-h-0 flex-col"
            data-thread-density={preferences.threadDensity}
          >
            <SidebarHeader />
            <div
              ref={sidebarRef}
              className="studio-overview-pane @container/sidebar flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <div className="studio-thread-sidebar-controls studio-sidebar-controls shrink-0 space-y-1 border-b border-border-hairline/60 px-2 pb-1.5 pt-0.5">
                {navigation}
                <div className="flex items-center gap-1">
                  <div className="relative min-w-0 flex-1">
                    <SearchField
                      inputRef={searchRef}
                      aria-label="Search workspace"
                      aria-keyshortcuts="/"
                      placeholder={uiText('Search')}
                      clearLabel={uiText('Clear search')}
                      containerClassName="studio-thread-search"
                      className="h-7.5 pr-8 text-xs md:text-xs"
                      value={search}
                      onValueChange={setSearch}
                    />
                    {!search && (
                      <kbd
                        aria-hidden="true"
                        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border-hairline px-1 text-micro text-muted-foreground"
                      >
                        /
                      </kbd>
                    )}
                  </div>
                  <div ref={setEmptyBotMount} className="shrink-0 empty:hidden" />
                </div>
                <div
                  role="group"
                  aria-label="Workspace type filter"
                  className="flex h-6 flex-nowrap gap-0.5"
                >
                  {typeFilters.map(({ id, name }, index) => {
                    const count = currentResources.filter(
                      (resource) => id === 'all' || resource.tab.kind === id,
                    ).length
                    return (
                      <Button
                        key={id}
                        size="sm"
                        variant="ghost"
                        title={`${uiText(name)} (${index + 1})`}
                        className={cn(
                          'h-6 min-w-0 flex-auto gap-1 rounded-full px-0.5 text-micro text-muted-foreground',
                          filter === id && 'bg-accent font-medium text-foreground',
                        )}
                        aria-label={`${uiText(name)} ${count}`}
                        aria-pressed={filter === id}
                        onClick={() => setFilter(id)}
                      >
                        <span className="truncate">{uiText(name)}</span>{' '}
                        <span className="hidden tabular-nums opacity-70 @[280px]/sidebar:inline">
                          {count}
                        </span>
                      </Button>
                    )
                  })}
                </div>
                {(computers.length > 1 || project || focus !== 'all' || filter !== 'all') && (
                  <div className="flex flex-wrap items-center gap-1">
                    {filter !== 'all' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 max-w-full gap-1 rounded-full bg-accent px-2 text-micro"
                        aria-label={uiText('Reset workspace type filter')}
                        onClick={() => setFilter('all')}
                      >
                        <span className="truncate">
                          {uiText(typeFilters.find((item) => item.id === filter)?.name ?? filter)}
                        </span>
                        <X className="size-3" />
                      </Button>
                    )}
                    {computers.length > 1 && (
                      <ChoicePicker
                        aria-label="Workspace computer filter"
                        className="studio-thread-computer h-6 w-auto max-w-full gap-1 border-0 bg-transparent px-1 text-micro text-muted-foreground shadow-none"
                        icons={{ [computer]: <Monitor className="size-3.5" /> }}
                        value={computer}
                        onValueChange={setChosenComputer}
                      >
                        <option value="">{uiText('All computers')}</option>
                        {computers.map((owner) => (
                          <option key={owner.profile.id} value={owner.profile.id}>
                            {runtimeComputerName(owner)}
                          </option>
                        ))}
                      </ChoicePicker>
                    )}
                    {project && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 max-w-full gap-1 rounded-full bg-accent px-2 text-micro"
                        aria-label="Clear workspace project filter"
                        onClick={() => setProjectFilter('')}
                      >
                        <span className="truncate">{project.name}</span>
                        <X className="size-3" />
                      </Button>
                    )}
                    {focus !== 'all' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 max-w-full gap-1 rounded-full bg-accent px-2 text-micro"
                        aria-label={uiText('Clear workspace focus filter')}
                        onClick={() => setFocus('all')}
                      >
                        {uiText(focusLabels[focus])} {focusCounts[focus]}
                        <X className="size-3" />
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div
                className="studio-sidebar-list min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
                data-workspace-list={filter === 'all' ? 'mixed' : 'single'}
                data-thread-density={preferences.threadDensity}
              >
                <BotStrip
                  emptyMount={searching ? null : emptyBotMount}
                  entries={threadEntries.filter(
                    (entry) =>
                      entry.task.bot &&
                      !entry.task.archivedAt &&
                      !entry.task.delegation &&
                      !entry.task.replica &&
                      (!computer || entry.source.runtimeId === computer) &&
                      `${entry.task.title} ${entry.task.bot.role} ${entry.source.name}`
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                  )}
                  onOpen={(entry) =>
                    open({
                      kind: 'thread',
                      runtimeId: entry.source.runtimeId ?? '',
                      id: entry.task.id,
                    })
                  }
                  onPin={(entry) =>
                    runLifecycle(
                      {
                        kind: 'thread',
                        runtimeId: entry.source.runtimeId ?? '',
                        id: entry.task.id,
                      },
                      () =>
                        taskActionClient(taskStore, entry.source).patch(entry.task, {
                          pinned: !entry.task.pinned,
                        }),
                    )
                  }
                />
                {mainSections.map(renderSection)}
                {!!laterSections.length && (
                  <SidebarSection
                    id="later"
                    name="Later"
                    count={later.total}
                    breakdown={later.breakdown}
                    expanded={openSections.later}
                    revealMatches={searching}
                    onToggle={() => toggleSection('later')}
                  >
                    {later.single ? (
                      <section aria-label={`${later.single.name} workspace items`}>
                        {renderItems(later.single)}
                      </section>
                    ) : (
                      <div className="pl-2">{laterSections.map(renderSection)}</div>
                    )}
                  </SidebarSection>
                )}
                {!matchingResources.length &&
                  (searching || computer || projectFilter || filter !== 'all' || focus !== 'all' ? (
                    <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                      <p>{uiText('No matching workspace items.')}</p>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="mt-2 h-7 text-xs"
                        onClick={clearFilters}
                      >
                        {uiText('Clear filters')}
                      </Button>
                    </div>
                  ) : (
                    <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                      Your threads, pages and terminals will appear here.
                    </p>
                  ))}
              </div>
            </div>
          </ResizableSidebar>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {sidebar?.collapsed && (
            <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">{navigation}</div>
          )}
          {error && (
            <p role="alert" className="p-3 text-xs text-destructive">
              {error}
            </p>
          )}
          {lifecycleError && (
            <p role="alert" className="p-3 text-xs text-destructive">
              {lifecycleError}
            </p>
          )}
          <Activity mode={creatingTerminal ? 'visible' : 'hidden'}>
            <div
              className="studio-workspace-home flex min-h-0 flex-1 flex-col"
              data-terminal-starter
            >
              <div className="flex h-10 shrink-0 items-center justify-end px-3">
                <Button size="sm" variant="ghost" onClick={() => setCreatingTerminal(false)}>
                  {active ? 'Return to work' : 'Return to workspace'}
                </Button>
              </div>
              <NewWorkspaceTerminal
                key={terminalStarterVersion}
                onOpen={(target) => {
                  open({ ...target, kind: 'terminal' })
                  setTerminalStarterVersion((value) => value + 1)
                }}
              />
            </div>
          </Activity>
          {/* Keep the Home draft mounted without taking space above an active workspace tab. */}
          <WorkspaceToolsFrame scope="unified-home" visible={surface === 'home'}>
            {(tools) => (
              <>
                <HeaderContent enabled={surface === 'home'}>
                  <header className="studio-task-thread-header studio-pane-header">
                    <House size={16} aria-hidden="true" />
                    <h1 className="studio-titlebar-heading">{uiText('Workspace')}</h1>
                    <span className="studio-pane-shoulder" aria-hidden="true" />
                    {tools}
                  </header>
                </HeaderContent>
                <div className="studio-workspace-home flex min-h-0 flex-1 flex-col overflow-y-auto">
                  <WorkspaceInput
                    visible={surface !== 'new-terminal'}
                    active={active}
                    onOpen={open}
                    onBrowser={openBrowserLink}
                  >
                    {({ mode }) =>
                      mode === 'thread' && (
                        <WorkHomeDesk
                          onOpenThread={(runtimeId, taskId) => openHomeThread(runtimeId, taskId)}
                          onReviewThread={(runtimeId, taskId) =>
                            openHomeThread(runtimeId, taskId, {
                              viewId: 'tasks',
                              entityId: taskId,
                              threadSurface: 'changes',
                            })
                          }
                        />
                      )
                    }
                  </WorkspaceInput>
                </div>
              </>
            )}
          </WorkspaceToolsFrame>
          <div
            id="workspace-content"
            role="region"
            aria-label={identity && `${identity.kindLabel}: ${identity.title}`}
            tabIndex={-1}
            className={cn(
              'flex min-h-0 min-w-0 flex-1 flex-col',
              active?.kind === 'terminal' && 'studio-terminal-work-pane',
              surface !== 'item' && 'hidden',
            )}
          >
            {switching && (
              <p role="status" className="p-3 text-xs text-muted-foreground">
                Opening thread’s computer…
              </p>
            )}
            {!switching &&
              active?.kind === 'thread' &&
              switchFailure?.runtimeId === active.runtimeId && (
                <div role="alert" className="p-6 text-sm">
                  <p className="text-destructive">
                    Couldn’t open this thread’s computer: {switchFailure.message}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3"
                    onClick={() => setSwitchAttempt((attempt) => attempt + 1)}
                  >
                    {uiText('Retry')}
                  </Button>
                </div>
              )}
            {mountedPanes(state).map(({ key, tab }) => {
              const owner = computers.find((entry) => entry.profile.id === tab.runtimeId)
              const visible =
                surface === 'item' &&
                state.active === key &&
                (tab.kind !== 'thread' || !owner || store.activeRuntimeId === tab.runtimeId)
              const content = (
                <Activity key={key} mode={visible ? 'visible' : 'hidden'}>
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                    {tab.kind === 'terminal' ? (
                      <WorkspaceTerminalSurface
                        embedded
                        visible={visible}
                        target={tab}
                        onFamilyOpen={(target) => open({ kind: 'terminal', ...target })}
                        command={terminalCommand?.key === key ? terminalCommand.command : undefined}
                        onCommandHandled={(id) =>
                          setTerminalCommand((previous) =>
                            previous?.command.requestId === id ? undefined : previous,
                          )
                        }
                        onHide={() => leaveItem(key)}
                        onNew={() => setCreatingTerminal(true)}
                        onLifecycleError={setLifecycleError}
                      />
                    ) : tab.kind === 'brief' ? (
                      owner ? (
                        <BriefPane
                          briefId={tab.id || undefined}
                          repositoryId={
                            project?.copies.find((copy) => copy.runtimeId === owner.profile.id)
                              ?.repository.id
                          }
                          onSelectThread={(threadId) =>
                            open({ kind: 'thread', runtimeId: owner.profile.id, id: threadId })
                          }
                          onClose={() => leaveItem(key)}
                        />
                      ) : (
                        <p role="status" className="p-6 text-sm text-muted-foreground">
                          This Brief’s computer is no longer paired.
                        </p>
                      )
                    ) : owner ? (
                      <WorkspaceThreadView
                        embedded
                        entityId={tab.id || undefined}
                        {...threadNavigation.get(key)}
                      />
                    ) : (
                      <p role="status" className="p-6 text-sm text-muted-foreground">
                        This thread’s computer is no longer paired.
                      </p>
                    )}
                  </div>
                </Activity>
              )
              // Keep the scope outside Activity so host ownership guards stay current while
              // the hidden body retains its last snapshot and local editor state.
              return (tab.kind === 'thread' || tab.kind === 'brief') && owner ? (
                <WorkspaceScope key={key} profile={owner.profile} suspended={!visible}>
                  {content}
                </WorkspaceScope>
              ) : (
                content
              )
            })}
            <div
              className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col',
                active?.kind !== 'browser' && 'hidden',
              )}
            >
              <ErrorBoundary
                scope="pane"
                label="Browser"
                diagnosticContext={{ surface: 'unified browser pane' }}
              >
                <BrowserPane
                  taskId={STUDIO_BROWSER_SCOPE}
                  shared
                  openLink={browserLink}
                  workspaceControl={{
                    tabTargets: browserTabTargets,
                    visible: surface === 'item' && active?.kind === 'browser',
                    lifecycleRequest: browserLifecycleRequest,
                    onLifecycleHandled: (requestId) =>
                      setBrowserLifecycleRequest((previous) =>
                        previous?.requestId === requestId ? undefined : previous,
                      ),
                    onError: setLifecycleError,
                    focusTabId: active?.kind === 'browser' ? active.id : undefined,
                    onSelect: pageSelected,
                    onTabsChange: browserTabsChanged,
                    newTabRequest: browserRequest,
                    tabs: browserTabs,
                    onSetTabs: setControlledBrowserTabs,
                  }}
                />
              </ErrorBoundary>
            </div>
          </div>
        </div>
      </section>
      <ThreadRenameHost />
      <MiniPlayerHost />
    </StudioHostProvider>
  )
}
