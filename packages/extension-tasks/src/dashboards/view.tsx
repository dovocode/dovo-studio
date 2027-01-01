import {
  Button,
  Disclosure,
  DropdownMenu,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  cn,
} from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Maximize2, Minimize2, MoreHorizontal, Pause, Play, Plus, RefreshCw } from 'lucide-react'
import { DataSource } from './data-source'
import {
  LayoutEditor,
  TileHeaderActions,
  TileHeaderPortalContext,
  grid,
  isFullCanvasTile,
  tileCell,
  tileIcons,
  tileLayout,
} from './layout'
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import {
  STUDIO_BROWSER_SCOPE,
  pipelineSignal,
  taskThreadInputSummary,
  randomUUID,
  runtimeComputerName,
  isStudioDataSource,
  needsStudioDataSources,
  studioDataPanelLimit,
  type StudioDataPanel,
  type Dashboard,
  type DashboardTile,
  type Task,
} from '@dovo/protocol'
import {
  encodeWorkTarget,
  clientScopeKey,
  dashboardTemplate,
  dashboardTemplateFilename,
  dashboardTemplateMime,
  maxDashboardTemplateBytes,
  importDashboardTemplate,
  dashboardTileFields,
  dashboardProjectOptions,
  dashboardDisplayLabels,
  isDashboardDisplay,
  readDashboardDataSource,
  dashboardTileLabels,
  dashboardTileGroups,
  moveDashboardTile,
  newDashboardTile,
  useConfirmation,
  useDashboardTile,
  useDashboards,
  useMarketplaceSources,
  useSettingsDraft,
  useConfirmSettingsNavigation,
  extensionTileOptions,
  useStudioExtensions,
  extensionComponentVersion,
  useStudioHost,
  useWorkspace,
  WorkspaceScope,
} from '@dovo/studio-core'
const ExtensionTile = lazy(async () => ({
  default: (await import('../studio-extensions/view')).ExtensionTile,
}))
const TerminalSession = lazy(async () => ({
  default: (await import('../terminal/terminal-session')).TerminalSession,
}))
const McpAppView = lazy(async () => ({ default: (await import('../chat/mcp-app')).McpAppView }))
const BrowserPane = lazy(async () => ({
  default: (await import('../browser/browser-pane')).BrowserPane,
}))

const RemoteDesktopViewer = lazy(async () => ({
  default: (await import('@dovo/extension-runtime/remote-desktop-viewer')).RemoteDesktopViewer,
}))

const menu =
  'studio-menu-surface z-50 max-h-[var(--available-height)] min-w-44 overflow-auto overscroll-contain border p-1'
const menuItem =
  'cursor-pointer rounded-md px-2.5 py-1.5 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50'
const EMPTY_SELECT = '__empty__'
const tileButton = 'h-7 px-2.5 text-xs'
const tileList = '-mx-3 divide-y divide-border-hairline'
const tileRow =
  'flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs motion-safe:transition-colors hover:bg-control-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'

type DashboardStarter = {
  id: string
  title: string
  description: string
  build: (options: { firstRepoId: string; dataSources: boolean }) => Dashboard
}

const DASHBOARD_STARTERS: DashboardStarter[] = [
  {
    id: 'workspace-overview',
    title: 'Workspace overview',
    description: 'Live threads, scheduled automations, and CI pipelines side by side.',
    build: ({ firstRepoId }) => {
      const threads = { ...newDashboardTile('threads'), span: 2, height: 2 }
      const jobs = { ...newDashboardTile('jobs'), span: 2, height: 2 }
      const pipelines = {
        ...newDashboardTile('pipelines'),
        span: 4,
        height: 2,
        ...(firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      return {
        id: randomUUID(),
        title: 'Workspace overview',
        revision: 0,
        tiles: [threads, jobs, pipelines],
      }
    },
  },
  {
    id: 'ops-metrics',
    title: 'Operations & metrics',
    description: 'HTTP trend chart, CLI metric readout, and a quick command runner.',
    build: ({ firstRepoId, dataSources }) => {
      const api = {
        ...newDashboardTile('api'),
        title: 'Service trend',
        span: 2,
        height: 2,
        chart: 'line' as const,
      }
      const metric = dataSources
        ? {
            ...newDashboardTile('cli'),
            title: 'Local metric',
            span: 2,
            height: 2,
            chart: 'number' as const,
            ...(firstRepoId ? { repositoryId: firstRepoId } : {}),
          }
        : {
            ...newDashboardTile('api'),
            title: 'Key metric',
            span: 2,
            height: 2,
            chart: 'number' as const,
          }
      const command = {
        ...newDashboardTile('command'),
        title: 'Quick command',
        span: 4,
        height: 2,
        ...(firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      return {
        id: randomUUID(),
        title: 'Operations & metrics',
        revision: 0,
        tiles: [api, metric, command],
      }
    },
  },
  {
    id: 'live-console',
    title: 'Live console',
    description: 'Full-width TUI session paired with active threads and an embedded browser.',
    build: () => {
      const tui = { ...newDashboardTile('tui'), title: 'Machine console', span: 4, height: 3 }
      const threads = { ...newDashboardTile('threads'), span: 2, height: 2 }
      const browser = { ...newDashboardTile('browser'), title: 'Preview', span: 2, height: 2 }
      return {
        id: randomUUID(),
        title: 'Live console',
        revision: 0,
        tiles: [tui, threads, browser],
      }
    },
  },
  {
    id: 'fleet-spend',
    title: 'Fleet spend',
    description: 'Track token spend trend, daily budget readout, and active automation jobs.',
    build: ({ firstRepoId, dataSources }) => {
      const spendTrend = {
        ...newDashboardTile(dataSources ? 'cli' : 'api'),
        title: 'Daily spend trend',
        span: 2,
        height: 2,
        chart: 'line' as const,
        ...(dataSources && firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      const spendMetric = {
        ...newDashboardTile(dataSources ? 'cli' : 'api'),
        title: 'Current spend readout',
        span: 2,
        height: 2,
        chart: 'number' as const,
        ...(dataSources && firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      const jobs = { ...newDashboardTile('jobs'), title: 'Scheduled jobs', span: 4, height: 2 }
      return {
        id: randomUUID(),
        title: 'Fleet spend',
        revision: 0,
        tiles: [spendTrend, spendMetric, jobs],
      }
    },
  },
  {
    id: 'pr-queue',
    title: 'PR queue',
    description: 'Open pull requests, active review threads, and CI status across your repo.',
    build: ({ firstRepoId, dataSources }) => {
      const queue = {
        ...newDashboardTile(dataSources ? 'cli' : 'api'),
        title: 'Open PR queue',
        span: 2,
        height: 2,
        chart: 'table' as const,
        ...(dataSources && firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      const threads = {
        ...newDashboardTile('threads'),
        title: 'Review threads',
        span: 2,
        height: 2,
      }
      const pipelines = {
        ...newDashboardTile('pipelines'),
        title: 'PR pipelines',
        span: 4,
        height: 2,
        ...(firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      return {
        id: randomUUID(),
        title: 'PR queue',
        revision: 0,
        tiles: [queue, threads, pipelines],
      }
    },
  },
  {
    id: 'ci-health',
    title: 'CI health',
    description: 'Recent pipeline runs, pass-rate trend, and a quick rerun command tile.',
    build: ({ firstRepoId }) => {
      const pipelines = {
        ...newDashboardTile('pipelines'),
        title: 'Recent pipeline runs',
        span: 2,
        height: 2,
        ...(firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      const trend = {
        ...newDashboardTile('api'),
        title: 'CI pass-rate trend',
        span: 2,
        height: 2,
        chart: 'line' as const,
      }
      const command = {
        ...newDashboardTile('command'),
        title: 'Quick CI check',
        span: 4,
        height: 2,
        ...(firstRepoId ? { repositoryId: firstRepoId } : {}),
      }
      return {
        id: randomUUID(),
        title: 'CI health',
        revision: 0,
        tiles: [pipelines, trend, command],
      }
    },
  },
]

export function pipelineStatusDot(status: string): string {
  const signal = pipelineSignal(status)
  if (signal.tone === 'success') return 'bg-status-success'
  if (signal.tone === 'danger') return 'bg-status-error'
  if (signal.tone === 'warning') return 'bg-status-warning'
  if (signal.tone === 'info') return 'bg-status-info'
  if (signal.phase !== 'unknown') return 'bg-ink-tertiary'
  const normalized = status.toLowerCase()
  if (/(partial|action|wait|stale|expir)/.test(normalized)) return 'bg-status-warning'
  if (/(fail|error|crash|timeout|timed_out|timed-out)/.test(normalized)) return 'bg-status-error'
  if (/(pass|success|succeed|ok)/.test(normalized)) return 'bg-status-success'
  if (/(run|pend|queue|progress)/.test(normalized)) return 'bg-status-info'
  return 'bg-ink-tertiary'
}

/** Active primary threads shown by a dashboard tile (excluding archived, replicas, delegations, and bot runs). */
export function dashboardActiveThreads(tasks: readonly Task[]): Task[] {
  return tasks.filter(
    (task) =>
      !task.archived &&
      !task.archivedAt &&
      !task.replica &&
      !task.delegation &&
      !task.botJob &&
      !task.botMention,
  )
}

const taskStatusSignals: Record<Task['status'], { dot: string; label: string }> = {
  draft: { dot: 'bg-ink-tertiary', label: 'Draft' },
  running: { dot: 'bg-ink-accent', label: 'Working' },
  review: { dot: 'bg-status-success', label: 'Ready' },
  done: { dot: 'bg-status-success', label: 'Done' },
  failed: { dot: 'bg-status-error', label: 'Failed' },
  cancelled: { dot: 'bg-ink-tertiary', label: 'Stopped' },
}

export function taskStatusSignal(
  task: Pick<Task, 'status' | 'activeRunId'>,
  needsInput: boolean,
): { dot: string; label: string } {
  if (needsInput) return { dot: 'bg-status-warning', label: 'Needs input' }
  return taskStatusSignals[task.activeRunId ? 'running' : task.status]
}

export default function DashboardsView() {
  const uiText = useInterfaceText()
  const { runtimes, activeRuntimeId } = useWorkspace()
  const [owner, setOwner] = useState(activeRuntimeId ?? '')
  const computers = runtimes.filter((entry) => entry.snapshot?.dashboardsSupported)
  const selected =
    computers.find((entry) => entry.profile.id === owner) ??
    computers.find((entry) => entry.profile.id === activeRuntimeId) ??
    computers[0]
  return (
    <main className="studio-page-pane studio-page-surface flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <PageHeader title={uiText('Dashboards')} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {selected ? (
          <WorkspaceScope
            key={clientScopeKey(selected.profile.connection)}
            profile={selected.profile}
          >
            <Board
              owner={selected.profile.id}
              computers={computers.map((entry) => ({
                id: entry.profile.id,
                name: runtimeComputerName(entry),
              }))}
              setOwner={setOwner}
            />
          </WorkspaceScope>
        ) : (
          <p className="px-4 py-3 text-xs text-ink-secondary md:px-5">
            {uiText('Connect a computer with dashboard support.')}
          </p>
        )}
      </div>
    </main>
  )
}

function Board({
  owner,
  computers,
  setOwner,
}: {
  owner: string
  computers: { id: string; name: string }[]
  setOwner: (id: string) => void
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(`dashboard:${owner}`)
  const { request, connected, readCache, snapshot, workspace } = useWorkspace()
  const dataSources = snapshot?.studioDataSourcesSupported === true
  const state = useDashboards(
    request,
    connected,
    readCache,
    true,
    dataSources,
    snapshot?.dashboardSaveReceiptsSupported === true,
  )
  const { dashboard, draft } = state
  useSettingsDraft(state.dirty, !!draft && state.pending)
  const confirmNavigation = useConfirmSettingsNavigation()
  const supported = snapshot?.studioExtensionsSupported === true
  const extensions = useStudioExtensions(
    request,
    connected && supported && (draft?.tiles.some((tile) => tile.kind === 'extension') ?? false),
    null,
    snapshot?.studioExtensionsRevision,
    extensionComponentVersion(snapshot),
  )
  const extensionOptions = extensionTileOptions(extensions.entries)
  const tileGroups = dashboardTileGroups.map(({ label, kinds }) => ({
    label,
    kinds: kinds.filter(
      (kind) => (kind !== 'extension' || supported) && (kind !== 'cli' || dataSources),
    ),
  }))
  const needsUpdate = !!draft && !dataSources && needsStudioDataSources(draft)

  const [editingTile, setEditingTile] = useState<string>()
  const [template, setTemplate] = useState<string>()
  const [templateError, setTemplateError] = useState('')
  const [importedId, setImportedId] = useState('')
  const [expandedTile, setExpandedTile] = useState('')
  const [readingFile, setReadingFile] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [livePaused, setLivePaused] = useState(false)
  const [wallboard, setWallboard] = useState(false)
  const [tileSearch, setTileSearch] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const selectedIndex = draft?.tiles.findIndex((tile) => tile.id === editingTile) ?? -1
  const selectedTile = draft?.tiles[selectedIndex]

  useEffect(() => {
    if (!wallboard) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setWallboard(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [wallboard])

  function duplicateDashboard() {
    if (!dashboard) return
    const copy: Dashboard = {
      ...dashboard,
      id: randomUUID(),
      revision: 0,
      title: `${dashboard.title} (copy)`.slice(0, 100),
      tiles: dashboard.tiles.map((tile) => ({ ...tile, id: randomUUID() })),
    }
    setEditingTile(copy.tiles[0]?.id)
    state.beginEdit(copy)
  }

  function selectTile(id: string) {
    setEditingTile(id)
    requestAnimationFrame(() => {
      const panel = inspector.current
      const layout = panel?.parentElement?.firstElementChild
      if (
        !panel ||
        !layout ||
        panel.getBoundingClientRect().top <= layout.getBoundingClientRect().top + 1
      )
        return
      panel.scrollIntoView({ block: 'nearest' })
    })
  }

  function editBoard() {
    if (!dashboard) return
    setEditingTile(dashboard.tiles[0]?.id)
    state.beginEdit(dashboard)
  }

  function startFromTemplate(starter: DashboardStarter) {
    const built = starter.build({
      firstRepoId: workspace.repositories[0]?.id ?? '',
      dataSources,
    })
    setEditingTile(built.tiles[0]?.id)
    state.beginEdit(built)
  }

  function quickAddTile(kind: DashboardTile['kind']) {
    if (!dashboard) return
    const tile = newDashboardTile(kind)
    const next = { ...dashboard, tiles: [...dashboard.tiles, tile] }
    setEditingTile(tile.id)
    state.beginEdit(next)
  }

  async function importFile(file: File) {
    setReadingFile(true)
    setTemplateError('')
    try {
      if (file.size > maxDashboardTemplateBytes)
        throw new Error('Choose a dashboard file of 1 MB or less.')
      openTemplate(await file.text())
    } catch (cause) {
      setTemplateError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setReadingFile(false)
    }
  }

  function exportFile(dashboard: Dashboard) {
    const file = new Blob([dashboardTemplate(dashboard)], { type: dashboardTemplateMime })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = dashboardTemplateFilename(dashboard.title)
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  function openTemplate(source: string) {
    const imported = importDashboardTemplate(source)
    state.beginEdit(imported)
    setEditingTile(imported.tiles[0]?.id)
    setImportedId(imported.id)
    setTemplate(undefined)
    setTemplateError('')
  }

  function importTemplate() {
    if (template === undefined) return
    try {
      openTemplate(template)
    } catch (cause) {
      setTemplateError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <div
      className={cn(
        'flex min-h-0 w-full flex-1 flex-col overflow-hidden',
        wallboard && 'fixed inset-0 z-50 bg-surface-l1',
      )}
    >
      <div className="shrink-0 border-b border-border-hairline px-4 py-1.5 md:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {!draft ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {computers.length === 1 && (
                <span className="min-w-0 truncate text-xs text-ink-secondary">
                  {computers[0].name}
                </span>
              )}
              {computers.length > 1 && (
                <Select
                  disabled={state.pending || readingFile}
                  value={owner}
                  onValueChange={setOwner}
                >
                  <SelectTrigger aria-label={uiText('Computer')} className="h-7.5 w-44 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {computers.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {state.dashboards.length > 0 && (
                <Select
                  disabled={state.pending || readingFile}
                  value={dashboard?.id || EMPTY_SELECT}
                  onValueChange={(next) => {
                    if (next !== EMPTY_SELECT) state.select(next)
                  }}
                >
                  <SelectTrigger
                    aria-label={uiText('Dashboard')}
                    className="h-7.5 w-56 max-w-full text-xs font-medium"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {state.dashboards.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {dashboard && (
                <span className="text-xs tabular-nums text-ink-tertiary">
                  {dashboard.tiles.length} {dashboard.tiles.length === 1 ? 'tile' : 'tiles'}
                </span>
              )}
            </div>
          ) : (
            <label className="flex max-w-md grow items-center gap-2 whitespace-nowrap text-xs text-ink-tertiary">
              {uiText('Dashboard title')}
              <Input
                className="h-7.5 text-xs font-medium text-ink-primary"
                maxLength={100}
                value={draft.title}
                disabled={state.pending}
                onChange={(event) => state.edit({ ...draft, title: event.target.value })}
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-1">
            {draft ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7.5 px-2.5 text-xs"
                  disabled={state.pending}
                  onClick={async () => {
                    if (await confirmNavigation()) state.edit(undefined)
                  }}
                >
                  Cancel edits
                </Button>
                {draft.revision > 0 && state.error && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7.5 px-2.5 text-xs"
                    disabled={state.pending}
                    onClick={state.copyDraft}
                  >
                    Keep as new dashboard
                  </Button>
                )}
                <Button
                  size="sm"
                  className="h-7.5 px-2.5 text-xs"
                  disabled={!connected || state.pending || needsUpdate}
                  onClick={() => void state.save()}
                >
                  Save dashboard
                </Button>
              </>
            ) : (
              <>
                {dashboard && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7.5 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      disabled={!connected || state.pending}
                      onClick={() => {
                        setRefreshTick((tick) => tick + 1)
                        void state.load()
                      }}
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      Refresh all
                    </Button>
                    <Button
                      size="sm"
                      variant={livePaused ? 'secondary' : 'ghost'}
                      aria-pressed={livePaused}
                      className="h-7.5 gap-1 px-2 text-xs"
                      onClick={() => setLivePaused((prev) => !prev)}
                    >
                      {livePaused ? (
                        <Play className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Pause className="size-3.5" aria-hidden="true" />
                      )}
                      {livePaused ? 'Resume live' : 'Pause live'}
                    </Button>
                    <Button
                      size="sm"
                      variant={wallboard ? 'secondary' : 'ghost'}
                      aria-pressed={wallboard}
                      className="h-7.5 gap-1 px-2 text-xs"
                      onClick={() => setWallboard((prev) => !prev)}
                    >
                      {wallboard ? (
                        <Minimize2 className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="size-3.5" aria-hidden="true" />
                      )}
                      {wallboard ? 'Exit focus' : 'Wallboard'}
                    </Button>
                  </>
                )}
                {!wallboard && (
                  <Button
                    size="sm"
                    variant={dashboard ? 'ghost' : 'default'}
                    className={cn(
                      'h-7.5 px-2.5 text-xs',
                      dashboard && 'text-ink-secondary hover:text-ink-primary',
                    )}
                    disabled={state.pending || readingFile}
                    onClick={() => {
                      setEditingTile(undefined)
                      state.create()
                    }}
                  >
                    New dashboard
                  </Button>
                )}
                {dashboard && !wallboard && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7.5 px-2.5 text-xs"
                    disabled={state.pending || readingFile}
                    onClick={editBoard}
                  >
                    Edit dashboard
                  </Button>
                )}
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7.5 text-ink-secondary hover:text-ink-primary"
                      aria-label="Dashboard actions"
                      disabled={state.pending || readingFile}
                    >
                      <MoreHorizontal className="size-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content className={menu} align="end" sideOffset={6}>
                    <DropdownMenu.Item
                      className={menuItem}
                      onSelect={() => picker.current?.click()}
                    >
                      Import dashboard
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      className={menuItem}
                      onSelect={() => {
                        setTemplate('')
                        setTemplateError('')
                      }}
                    >
                      Paste template
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Label className="px-2.5 py-1 text-micro font-medium text-ink-tertiary">
                      Starter templates
                    </DropdownMenu.Label>
                    {DASHBOARD_STARTERS.map((starter) => (
                      <DropdownMenu.Item
                        key={starter.id}
                        className={menuItem}
                        onSelect={() => startFromTemplate(starter)}
                      >
                        {starter.title}
                      </DropdownMenu.Item>
                    ))}
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    {dashboard && (
                      <>
                        <DropdownMenu.Item className={menuItem} onSelect={duplicateDashboard}>
                          Duplicate dashboard
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          className={menuItem}
                          onSelect={() => exportFile(dashboard)}
                        >
                          Export dashboard
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          className={menuItem}
                          onSelect={() => {
                            setTemplate(dashboardTemplate(dashboard))
                            setTemplateError('')
                          }}
                        >
                          View template
                        </DropdownMenu.Item>
                      </>
                    )}
                    <DropdownMenu.Item
                      className={menuItem}
                      disabled={!connected}
                      onSelect={() => void state.load()}
                    >
                      Reload
                    </DropdownMenu.Item>
                    {dashboard && (
                      <>
                        <DropdownMenu.Separator className="my-1 h-px bg-border" />
                        <DropdownMenu.Item
                          className={`${menuItem} text-destructive`}
                          disabled={!connected}
                          onSelect={async () => {
                            if (
                              await confirm({
                                title: uiText('Delete dashboard?'),
                                description: uiText('Delete "{title}"?', {
                                  title: dashboard.title,
                                }),
                                confirmLabel: uiText('Delete dashboard'),
                                destructive: true,
                              })
                            )
                              void state.remove()
                          }}
                        >
                          {uiText('Delete dashboard')}
                        </DropdownMenu.Item>
                      </>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </>
            )}
          </div>
          <input
            ref={picker}
            aria-label="Dashboard file"
            hidden
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void importFile(file)
            }}
          />
        </div>
      </div>
      <div
        className={`@container flex min-h-0 flex-1 flex-col p-4 md:px-5 ${
          draft ? 'overflow-y-auto @min-[64rem]:overflow-hidden' : 'overflow-auto'
        }`}
      >
        {!draft && template !== undefined && (
          <div className="mb-4 grid max-w-2xl gap-2.5">
            <label className="grid gap-1.5 text-xs font-medium text-ink-secondary">
              {uiText('Dashboard template (JSON)')}
              <Textarea
                rows={8}
                className="font-mono text-xs"
                value={template}
                onChange={(event) => setTemplate(event.target.value)}
              />
            </label>
            <div className="flex gap-2">
              <Button size="sm" disabled={!template.trim() || readingFile} onClick={importTemplate}>
                {uiText('Open as draft')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setTemplate(undefined)}>
                {uiText('Close template')}
              </Button>
            </div>
          </div>
        )}
        {needsUpdate && (
          <p role="alert" className="mb-3 text-xs text-status-warning">
            Update the paired computer to use these data displays.
          </p>
        )}
        {templateError && (
          <p role="alert" className="mb-3 text-xs text-status-error">
            {templateError}
          </p>
        )}
        {!connected && (
          <p role="status" className="mb-3 text-xs text-ink-secondary">
            {state.loaded || draft
              ? uiText('Computer offline. Save your edits when it reconnects.')
              : uiText('Computer offline. Its dashboards appear when it reconnects.')}
          </p>
        )}
        {state.cacheError && (
          <p role="status" className="mb-3 text-xs text-ink-secondary">
            {state.cacheError}
          </p>
        )}
        {state.error && (state.loaded || draft) && (
          <p role="alert" className="mb-3 text-xs text-status-error">
            {state.error}
          </p>
        )}
        {draft && draft.id === importedId && (
          <p className="mb-3 text-xs text-ink-primary">
            Review the imported tiles and bind sources on this computer before you save.
          </p>
        )}
        {draft ? (
          <fieldset
            data-dashboard-editing
            disabled={state.pending}
            className="min-w-0 @min-[64rem]:flex @min-[64rem]:min-h-0 @min-[64rem]:flex-1 @min-[64rem]:flex-col"
          >
            <LayoutEditor
              tiles={draft.tiles}
              selected={editingTile}
              select={selectTile}
              reorder={(tiles) => state.edit({ ...draft, tiles })}
              addTile={
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7.5 px-2.5 text-xs"
                      disabled={state.pending || draft.tiles.length >= 32}
                    >
                      <Plus className="size-3.5" aria-hidden="true" /> Add tile
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content className={menu} align="end" sideOffset={6}>
                    <div className="p-1.5">
                      <Input
                        type="search"
                        aria-label="Filter tile types"
                        placeholder="Search tiles…"
                        className="h-7 text-xs"
                        value={tileSearch}
                        onKeyDown={(event) => event.stopPropagation()}
                        onChange={(event) => setTileSearch(event.target.value)}
                      />
                    </div>
                    {tileGroups
                      .map(({ label, kinds }) => ({
                        label,
                        kinds: tileSearch.trim()
                          ? kinds.filter((kind) =>
                              `${label} ${dashboardTileLabels[kind]} ${kind}`
                                .toLowerCase()
                                .includes(tileSearch.trim().toLowerCase()),
                            )
                          : kinds,
                      }))
                      .filter(({ kinds }) => kinds.length > 0)
                      .map(({ label, kinds }) => (
                        <DropdownMenu.Group key={label}>
                          <DropdownMenu.Label className="px-2.5 pb-1 pt-2 text-xs font-medium text-ink-tertiary">
                            {label}
                          </DropdownMenu.Label>
                          {kinds.map((kind) => {
                            const Icon = tileIcons[kind]
                            return (
                              <DropdownMenu.Item
                                key={kind}
                                className={`${menuItem} flex items-center gap-2`}
                                onSelect={() => {
                                  const tile = newDashboardTile(kind)
                                  state.edit({ ...draft, tiles: [...draft.tiles, tile] })
                                  selectTile(tile.id)
                                  setTileSearch('')
                                }}
                              >
                                <Icon size={15} className="text-ink-tertiary" aria-hidden="true" />
                                {dashboardTileLabels[kind]}
                              </DropdownMenu.Item>
                            )
                          })}
                        </DropdownMenu.Group>
                      ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              }
              settings={
                selectedTile && (
                  <aside
                    ref={inspector}
                    aria-label="Tile settings"
                    className="min-w-0 border-t border-border-hairline pt-3 @min-[64rem]:min-h-0 @min-[64rem]:overflow-y-auto @min-[64rem]:border-l @min-[64rem]:border-t-0 @min-[64rem]:pl-4 @min-[64rem]:pt-0"
                  >
                    <div className="flex h-7.5 items-center gap-2 text-xs">
                      <h2 className="font-medium text-ink-primary">Tile settings</h2>
                      <p className="text-ink-tertiary">{dashboardTileLabels[selectedTile.kind]}</p>
                    </div>
                    <TileEditor
                      key={selectedTile.id}
                      extensionOptions={extensionOptions}
                      tile={selectedTile}
                      change={(tile) =>
                        state.edit({
                          ...draft,
                          tiles: draft.tiles.map((entry) => (entry.id === tile.id ? tile : entry)),
                        })
                      }
                      move={(offset) =>
                        state.edit({
                          ...draft,
                          tiles: moveDashboardTile(draft.tiles, selectedIndex, offset),
                        })
                      }
                      first={selectedIndex === 0}
                      last={selectedIndex === draft.tiles.length - 1}
                      canDuplicate={draft.tiles.length < 32}
                      duplicate={() => {
                        if (draft.tiles.length >= 32) return
                        const copy: DashboardTile = {
                          ...selectedTile,
                          id: randomUUID(),
                          title: `${selectedTile.title} (copy)`.slice(0, 100),
                        }
                        const nextTiles = [
                          ...draft.tiles.slice(0, selectedIndex + 1),
                          copy,
                          ...draft.tiles.slice(selectedIndex + 1),
                        ]
                        state.edit({ ...draft, tiles: nextTiles })
                        selectTile(copy.id)
                      }}
                      remove={() => {
                        const remaining = draft.tiles.filter(
                          (entry) => entry.id !== selectedTile.id,
                        )
                        state.edit({ ...draft, tiles: remaining })
                        setEditingTile(remaining[Math.min(selectedIndex, remaining.length - 1)]?.id)
                      }}
                    />
                  </aside>
                )
              }
            />
          </fieldset>
        ) : dashboard?.tiles.length ? (
          <div
            className={
              dashboard.tiles.length === 1 && isFullCanvasTile(dashboard.tiles[0]!)
                ? 'flex min-h-full flex-1 flex-col'
                : grid
            }
            aria-label={dashboard.title}
            role="group"
          >
            {dashboard.tiles.map((tile) => (
              <BoardTile
                key={`${dashboard.id}:${tile.id}:${dashboard.revision}`}
                dashboard={dashboard}
                tile={tile}
                refreshTick={refreshTick}
                livePaused={livePaused}
                solo={dashboard.tiles.length === 1 && isFullCanvasTile(tile)}
                expanded={expandedTile === tile.id}
                toggle={() => setExpandedTile((id) => (id === tile.id ? '' : tile.id))}
              />
            ))}
          </div>
        ) : dashboard ? (
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-ink-secondary">This dashboard has no tiles yet.</p>
              <Button size="sm" variant="outline" className={tileButton} onClick={editBoard}>
                Add tiles
              </Button>
            </div>
            <div className="-ml-2 flex flex-wrap items-center gap-0.5">
              {(['threads', 'jobs', 'pipelines', 'api', 'command'] as const).map((kind) => (
                <Button
                  key={kind}
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                  onClick={() => quickAddTile(kind)}
                >
                  {dashboardTileLabels[kind]}
                </Button>
              ))}
            </div>
          </div>
        ) : !state.loaded ? (
          connected &&
          (state.error ? (
            <div role="alert">
              <EmptyState
                title={uiText('Dashboards could not be loaded')}
                description={state.error}
                action={
                  <Button size="sm" variant="outline" onClick={() => void state.load()}>
                    {uiText('Retry')}
                  </Button>
                }
              />
            </div>
          ) : (
            <p role="status" className="py-6 text-center text-xs text-ink-secondary">
              {uiText('Loading dashboards…')}
            </p>
          ))
        ) : (
          <div className="max-w-2xl text-xs">
            <p className="pb-2 text-ink-secondary">
              {uiText('No dashboards yet. Start from a template or create an empty one.')}
            </p>
            <div className="divide-y divide-border-hairline border-y border-border-hairline">
              {DASHBOARD_STARTERS.map((starter) => (
                <button
                  key={starter.id}
                  type="button"
                  disabled={state.pending || readingFile}
                  onClick={() => startFromTemplate(starter)}
                  className="flex w-full items-baseline gap-3 px-2 py-2 text-left motion-safe:transition-colors hover:bg-control-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                >
                  <span className="shrink-0 font-medium text-ink-primary">{starter.title}</span>
                  <span className="min-w-0 text-ink-secondary">{starter.description}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function BoardTile({
  dashboard,
  tile,
  refreshTick,
  livePaused,
  solo = false,
  expanded,
  toggle,
}: {
  dashboard: Dashboard
  tile: DashboardTile
  refreshTick: number
  livePaused: boolean
  solo?: boolean
  expanded: boolean
  toggle: () => void
}) {
  const id = useId()
  const Icon = tileIcons[tile.kind]
  const [headerActions, setHeaderActions] = useState<HTMLDivElement | null>(null)
  return (
    <section
      aria-labelledby={id}
      className={`${solo ? 'flex min-h-[calc(100dvh-10rem)] w-full flex-1' : `${tileCell} flex ${expanded ? 'min-h-[calc(100dvh-11rem)]' : ''}`} min-h-0 min-w-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-border-hairline text-ink-primary`}
      style={tileLayout(tile, expanded)}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 px-3">
        <Icon className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
        <h2
          id={id}
          className="min-w-0 flex-1 truncate text-xs font-medium text-ink-primary"
          title={tile.title}
        >
          {tile.title}
        </h2>
        <div ref={setHeaderActions} className="flex shrink-0 items-center gap-1 empty:hidden" />
        {!solo && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 text-ink-tertiary hover:text-ink-primary"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${tile.title}`}
            aria-expanded={expanded}
            onClick={toggle}
          >
            {expanded ? (
              <Minimize2 className="size-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <TileHeaderPortalContext.Provider value={headerActions}>
          <Suspense
            fallback={<p className="px-3 pb-3 text-xs text-ink-secondary">Loading tile…</p>}
          >
            <TileContent
              dashboard={dashboard}
              tile={tile}
              refreshTick={refreshTick}
              livePaused={livePaused}
            />
          </Suspense>
        </TileHeaderPortalContext.Provider>
      </div>
    </section>
  )
}

function TileEditor({
  tile,
  extensionOptions,
  change,
  move,
  first,
  last,
  canDuplicate,
  duplicate,
  remove,
}: {
  tile: DashboardTile
  extensionOptions: ReturnType<typeof extensionTileOptions>
  change: (value: DashboardTile) => void
  move: (offset: number) => void
  first: boolean
  last: boolean
  canDuplicate: boolean
  duplicate: () => void
  remove: () => void
}) {
  const uiText = useInterfaceText()
  const { workspace, snapshot, request, connected } = useWorkspace()
  const appSources = useMarketplaceSources(
    request,
    tile.kind === 'app' ? tile.taskId : undefined,
    connected && snapshot?.studioExtensionMarketplaceSupported === true,
  )
  const apps = appSources?.data?.apps ?? []
  return (
    <div className="grid min-w-0 gap-3 pb-4 pt-2 text-xs">
      <label className="grid gap-1 text-ink-secondary">
        {uiText('Tile title')}
        <Input
          className="h-7.5 text-xs text-ink-primary"
          maxLength={100}
          value={tile.title}
          onChange={(event) => change({ ...tile, title: event.target.value })}
        />
      </label>
      <div className="space-y-2.5 border-b border-border-hairline pb-3.5">
        <div className="grid grid-cols-2 gap-2">
          {(['span', 'height'] as const).map((key) => {
            const dimLabel = key === 'span' ? uiText('Width') : uiText('Height')
            return (
              <div key={key} className="grid gap-1">
                <span className="font-medium text-ink-secondary">{dimLabel}</span>
                <Select
                  value={String(tile[key])}
                  onValueChange={(next) => change({ ...tile, [key]: Number(next) })}
                >
                  <SelectTrigger aria-label={dimLabel} className="h-7.5 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4].map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}{' '}
                        {key === 'span'
                          ? size === 1
                            ? 'column'
                            : 'columns'
                          : size === 1
                            ? 'row'
                            : 'rows'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className={tileButton}
            disabled={first}
            onClick={() => move(-1)}
          >
            {uiText('Move earlier')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={tileButton}
            disabled={last}
            onClick={() => move(1)}
          >
            {uiText('Move later')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={tileButton}
            disabled={!canDuplicate}
            onClick={duplicate}
          >
            {uiText('Duplicate tile')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 px-2 text-xs text-destructive"
            onClick={remove}
          >
            {uiText('Remove tile')}
          </Button>
        </div>
      </div>
      {tile.kind === 'extension' && (
        <div className="grid gap-1 text-xs">
          <span>{uiText('Extension contribution')}</span>
          <Select
            value={tile.extensionId ? `${tile.extensionId}/${tile.contributionId}` : EMPTY_SELECT}
            onValueChange={(next) => {
              const option = extensionOptions.find((item) => item.id === next)
              if (option)
                change({
                  ...tile,
                  extensionId: option.extensionId,
                  contributionId: option.contributionId,
                })
            }}
          >
            <SelectTrigger aria-label={uiText('Extension contribution')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!tile.extensionId ? (
                <SelectItem value={EMPTY_SELECT}>
                  {uiText('Choose an installed contribution')}
                </SelectItem>
              ) : (
                !extensionOptions.some(
                  (option) => option.id === `${tile.extensionId}/${tile.contributionId}`,
                ) && (
                  <SelectItem value={`${tile.extensionId}/${tile.contributionId}`}>
                    {`${tile.extensionId}/${tile.contributionId}`}
                  </SelectItem>
                )
              )}
              {extensionOptions.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {tile.kind !== 'extension' &&
        dashboardTileFields(tile).map(([key, label, value]) =>
          key === 'repositoryId' || key === 'terminalId' || key === 'taskId' ? (
            <div key={key} className="grid gap-1 text-xs">
              <span>{label}</span>
              <Select
                value={value || EMPTY_SELECT}
                onValueChange={(next) => {
                  const chosen = next === EMPTY_SELECT ? '' : next
                  change(
                    tile.kind === 'app' && key === 'taskId'
                      ? { ...tile, taskId: chosen, appId: '' }
                      : { ...tile, [key]: chosen },
                  )
                }}
              >
                <SelectTrigger aria-label={label}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EMPTY_SELECT}>
                    {key === 'repositoryId' && tile.kind === 'tui'
                      ? uiText('Choose a folder')
                      : `Select ${label.toLowerCase()}`}
                  </SelectItem>
                  {(key === 'repositoryId'
                    ? dashboardProjectOptions(tile.kind, workspace.repositories).map((item) => [
                        item.id,
                        item.name,
                      ])
                    : key === 'taskId'
                      ? workspace.tasks.map((item) => [item.id, item.title])
                      : (snapshot?.terminals ?? []).map((item) => [
                          item.id,
                          item.customTitle ?? item.title,
                        ])
                  ).map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <label key={key} className="grid gap-1 text-xs">
              {label}
              {key === 'command' || key === 'arguments' ? (
                <Textarea
                  value={value}
                  onChange={(event) => change({ ...tile, [key]: event.target.value })}
                />
              ) : (
                <Input
                  value={value}
                  onChange={(event) => change({ ...tile, [key]: event.target.value })}
                />
              )}
            </label>
          ),
        )}
      {tile.kind === 'app' && (
        <div className="grid gap-2 text-xs">
          {!!apps.length && (
            <div className="grid gap-1">
              <span>{uiText('Saved app or A2UI card')}</span>
              <Select
                value={tile.appId || EMPTY_SELECT}
                onValueChange={(next) =>
                  change({ ...tile, appId: next === EMPTY_SELECT ? '' : next })
                }
              >
                <SelectTrigger aria-label={uiText('Saved app or A2UI card')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EMPTY_SELECT}>{uiText('Choose a saved app')}</SelectItem>
                  {tile.appId && !apps.some(({ id }) => id === tile.appId) && (
                    <SelectItem value={tile.appId}>{tile.appId}</SelectItem>
                  )}
                  {apps.map(({ id, title }) => (
                    <SelectItem key={id} value={id}>
                      {title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Disclosure title={uiText('Enter app ID')} open={apps.length ? undefined : true}>
            <label className="mt-2 grid gap-1">
              {uiText('MCP App ID')}
              <Input
                value={tile.appId}
                onChange={(event) => change({ ...tile, appId: event.target.value })}
              />
            </label>
          </Disclosure>
        </div>
      )}
      {isStudioDataSource(tile) && snapshot?.studioDataSourcesSupported && (
        <label className="grid gap-1 text-xs">
          {uiText('Refresh interval in seconds')}
          <Input
            type="number"
            min={30}
            max={86400}
            placeholder="Manual refresh"
            value={tile.refreshSeconds ?? ''}
            onChange={(event) => {
              const { refreshSeconds: _, ...manual } = tile
              const value = event.currentTarget.valueAsNumber
              change(Number.isFinite(value) ? { ...manual, refreshSeconds: value } : manual)
            }}
          />
        </label>
      )}
      {(isStudioDataSource(tile) || tile.kind === 'mcp') && (
        <DisplayEditor
          tile={tile}
          change={change}
          compound={snapshot?.studioDataSourcesSupported === true}
        />
      )}
    </div>
  )
}

function DisplayEditor({
  tile,
  change,
  compound,
}: {
  tile: Extract<DashboardTile, { kind: 'api' | 'cli' | 'mcp' }>
  change: (tile: DashboardTile) => void
  compound: boolean
}) {
  const uiText = useInterfaceText()
  const panels = tile.panels ?? []
  const changePanels = (next: StudioDataPanel[]) => {
    const { panels: _, ...single } = tile
    change(next.length ? { ...single, panels: next } : single)
  }
  const display = (
    chart: StudioDataPanel['chart'],
    onChange: (chart: StudioDataPanel['chart']) => void,
  ) => (
    <div className="grid gap-1 text-xs">
      <span>{uiText('Display')}</span>
      <Select
        value={chart}
        onValueChange={(value) => {
          if (isDashboardDisplay(value)) onChange(value)
        }}
      >
        <SelectTrigger aria-label={uiText('Display')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(dashboardDisplayLabels).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
  return (
    <div className="grid gap-2.5 border-t border-border-hairline pt-3">
      {panels.length === 0 && (
        <div className="max-w-xs">{display(tile.chart, (chart) => change({ ...tile, chart }))}</div>
      )}
      {panels.map((panel, index) => {
        const update = (patch: Partial<StudioDataPanel>) =>
          changePanels(
            panels.map((item, position) => (position === index ? { ...item, ...patch } : item)),
          )
        return (
          <div key={index} className="grid gap-2 border-b border-border-hairline pb-2.5">
            <label className="grid gap-1 text-xs font-medium text-ink-secondary">
              {uiText('Display title')}
              <Input
                className="h-7.5 text-xs text-ink-primary"
                value={panel.title}
                maxLength={100}
                onChange={(event) => update({ title: event.currentTarget.value })}
              />
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-secondary">
              {uiText('JSON pointer')}
              <Input
                className="h-7.5 font-mono text-xs text-ink-primary"
                value={panel.pointer}
                onChange={(event) => update({ pointer: event.currentTarget.value })}
              />
            </label>
            {display(panel.chart, (chart) => update({ chart }))}
            <Button
              className="justify-self-start text-ink-secondary hover:text-status-error"
              variant="ghost"
              size="sm"
              onClick={() => changePanels(panels.filter((_, position) => position !== index))}
            >
              {uiText('Remove display')}
            </Button>
          </div>
        )
      })}
      {compound && (
        <Button
          className="justify-self-start"
          variant="outline"
          size="sm"
          disabled={panels.length >= studioDataPanelLimit}
          onClick={() => {
            const chart = panels.length ? 'number' : tile.chart
            changePanels([...panels, { title: dashboardDisplayLabels[chart], chart, pointer: '' }])
          }}
        >
          <Plus className="size-3.5" aria-hidden="true" /> {uiText('Add display')}
        </Button>
      )}
    </div>
  )
}

function TileContent({
  dashboard,
  tile,
  refreshTick,
  livePaused,
}: {
  dashboard: Dashboard
  tile: DashboardTile
  refreshTick: number
  livePaused: boolean
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(`dashboard-tile:${dashboard.id}:${tile.id}`)
  const { request, connected, snapshot, workspace, activeRuntimeId, runtimes } = useWorkspace()
  const host = useStudioHost()
  const state = useDashboardTile(request, dashboard, tile, connected)
  const { terminalId, busy, error, pipelines } = state
  const [embedded, setEmbedded] = useState(false)
  const commandSession = snapshot?.terminals.find((entry) => entry.id === terminalId)
  const project =
    tile.kind === 'command' || tile.kind === 'tui'
      ? (dashboardProjectOptions(tile.kind, workspace.repositories).find(
          (entry) => entry.id === tile.repositoryId,
        )?.name ?? tile.repositoryId)
      : undefined
  const computer = runtimeComputerName({
    profile: runtimes.find((item) => item.profile.id === activeRuntimeId)?.profile,
    snapshot,
  })

  if (isStudioDataSource(tile) || tile.kind === 'mcp')
    return (
      <div className="px-3 pb-3">
        <DataSource
          owner={['dashboard', dashboard.id]}
          revision={dashboard.revision}
          refreshTick={refreshTick}
          livePaused={livePaused}
          source={tile}
          read={(automatic) => readDashboardDataSource(request, dashboard, tile, automatic)}
        />
      </div>
    )
  if (tile.kind === 'extension')
    return <ExtensionTile id={tile.extensionId} contributionId={tile.contributionId} />
  if (tile.kind === 'app' && embedded)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <TileHeaderActions>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
            onClick={() => setEmbedded(false)}
          >
            {uiText('Close app')}
          </Button>
        </TileHeaderActions>
        <McpAppView
          embedded
          reference={{ id: tile.appId, taskId: tile.taskId, title: tile.title }}
        />
      </div>
    )
  if (tile.kind === 'browser' && embedded)
    return (
      <BrowserPane
        taskId={STUDIO_BROWSER_SCOPE}
        paneScope={`dashboard:${dashboard.id}:${tile.id}`}
        openLink={{
          id: `${tile.id}:${dashboard.revision}`,
          url: tile.url,
          remote: true,
          runtimeId: activeRuntimeId,
        }}
        onClose={() => setEmbedded(false)}
      />
    )
  if (tile.kind === 'gui' && embedded)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <TileHeaderActions>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
            onClick={() => setEmbedded(false)}
          >
            {uiText('Close viewer')}
          </Button>
        </TileHeaderActions>
        <div className="min-h-0 flex-1">
          <RemoteDesktopViewer />
        </div>
      </div>
    )
  if (tile.kind === 'terminal') return <TerminalSession id={tile.terminalId} active inset />
  if (tile.kind === 'iframe')
    return embedded ? (
      <div className="flex h-full min-h-0 flex-1 flex-col">
        <TileHeaderActions>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-micro text-ink-secondary hover:text-ink-primary"
            onClick={() => setEmbedded(false)}
          >
            {uiText('Close iframe')}
          </Button>
        </TileHeaderActions>
        <iframe
          title={tile.title}
          src={tile.url}
          className="min-h-0 w-full flex-1 border-0"
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
        />
      </div>
    ) : (
      <div className="flex flex-col items-start gap-2 px-3 pb-3">
        <span className="min-w-0 break-all font-mono text-xs text-ink-secondary">
          {tile.url || 'No URL configured'}
        </span>
        <Button
          size="sm"
          variant="outline"
          className={tileButton}
          onClick={() => setEmbedded(true)}
        >
          {uiText('Load iframe')}
        </Button>
      </div>
    )

  const activeTileTasks = dashboardActiveThreads(workspace.tasks)
  const tileTasks = activeTileTasks.slice(0, 8).map((entry) => ({
    entry,
    input: connected ? taskThreadInputSummary(snapshot, entry.id) : undefined,
  }))

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 px-3 pb-3 text-xs">
      {(tile.kind === 'command' || tile.kind === 'tui') && (
        <>
          <div className="flex items-center justify-between gap-2 text-ink-tertiary">
            <span className="truncate">
              {tile.kind === 'tui' ? `${project} · ${computer}` : project}
            </span>
            {commandSession?.exited && (
              <span
                className={`shrink-0 tabular-nums ${
                  commandSession.exitCode === 0 ? 'text-status-success' : 'text-status-error'
                }`}
              >
                Exited
                {commandSession.exitCode === undefined
                  ? ''
                  : ` with code ${commandSession.exitCode}`}
              </span>
            )}
          </div>
          <code className="whitespace-pre-wrap break-all font-mono text-xs text-ink-primary">
            {tile.command || 'No command configured'}
          </code>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className={tileButton}
              disabled={
                !connected ||
                busy ||
                state.sessionLoading ||
                (!!terminalId && commandSession?.exited !== true)
              }
              onClick={async () => {
                if (
                  state.recovering ||
                  (await confirm({
                    title:
                      tile.kind === 'tui' ? uiText('Start this TUI?') : uiText('Run this command?'),
                    description:
                      tile.kind === 'tui'
                        ? uiText('Start this TUI in {project} on {computer}?', {
                            project: project ?? '',
                            computer,
                          })
                        : uiText('Run this command in {project} on the selected computer?', {
                            project: project ?? '',
                          }),
                    details: tile.command,
                    confirmLabel: tile.kind === 'tui' ? uiText('Start TUI') : uiText('Run command'),
                  }))
                )
                  void state.run()
              }}
            >
              {busy
                ? uiText('Working…')
                : state.recovering
                  ? uiText('Recover run')
                  : tile.kind === 'tui'
                    ? uiText('Start TUI')
                    : uiText('Run command')}
            </Button>
            {terminalId && (
              <Button
                size="sm"
                variant="outline"
                className={tileButton}
                disabled={!connected || busy}
                onClick={() => void state.close()}
              >
                {uiText('Close session')}
              </Button>
            )}
          </div>
          {terminalId && (
            <div className="-mx-3 -mb-3 min-h-28 flex-1 overflow-hidden border-t border-border-hairline">
              <TerminalSession id={terminalId} active readOnly={tile.kind === 'command'} inset />
            </div>
          )}
        </>
      )}
      {tile.kind === 'browser' && (
        <div className="flex flex-col items-start gap-2">
          <span className="min-w-0 break-all font-mono text-xs text-ink-secondary">
            {tile.url || 'No URL configured'}
          </span>
          <Button
            size="sm"
            variant="outline"
            className={tileButton}
            disabled={!connected}
            onClick={() => setEmbedded(true)}
          >
            {uiText('Open browser tile')}
          </Button>
        </div>
      )}
      {tile.kind === 'gui' && (
        <div className="flex flex-col items-start gap-2">
          <Button
            size="sm"
            variant="outline"
            className={tileButton}
            disabled={!connected || !snapshot?.remoteDesktopEnabled}
            onClick={() => setEmbedded(true)}
          >
            {uiText('Open remote desktop')}
          </Button>
          {!snapshot?.remoteDesktopEnabled && (
            <p className="text-xs text-ink-secondary">
              {uiText('Enable Remote desktop on this computer to use this tile.')}
            </p>
          )}
        </div>
      )}
      {tile.kind === 'app' && (
        <div className="flex flex-col items-start gap-2">
          <Button
            size="sm"
            variant="outline"
            className={tileButton}
            disabled={!connected}
            onClick={() => setEmbedded(true)}
          >
            {uiText('Open MCP App')}
          </Button>
        </div>
      )}
      {tile.kind === 'pipelines' && (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="tabular-nums text-ink-tertiary">
              {pipelines
                ? `${pipelines.items.length} ${pipelines.items.length === 1 ? 'run' : 'runs'}`
                : 'Recent runs'}
            </span>
            <Button
              size="sm"
              variant="outline"
              className={tileButton}
              disabled={!connected || busy}
              onClick={() => void state.refreshPipelines()}
            >
              <RefreshCw className={`size-3 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
              {uiText('Refresh pipelines')}
            </Button>
          </div>
          {pipelines?.refreshError && (
            <p role="status" className="text-xs text-status-warning">
              {pipelines.refreshError}
            </p>
          )}
          {!!pipelines?.items.length && (
            <div className={tileList}>
              {pipelines.items.slice(0, 8).map((run) => (
                <button
                  key={run.id}
                  type="button"
                  className={tileRow}
                  onClick={() => {
                    if (activeRuntimeId)
                      host.navigate({
                        viewId: 'pipelines',
                        entityId: encodeWorkTarget({
                          runtimeId: activeRuntimeId,
                          repositoryId: tile.repositoryId,
                          id: run.id,
                          url: run.url,
                        }),
                      })
                  }}
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${pipelineStatusDot(run.status)}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-primary">
                    {run.title} · {run.status}
                  </span>
                </button>
              ))}
            </div>
          )}
          {pipelines?.items.length === 0 && (
            <p className="text-ink-secondary">{uiText('No pipelines found.')}</p>
          )}
        </>
      )}
      {tile.kind === 'jobs' && (
        <>
          <TileHeaderActions>
            <span className="mr-1 text-micro tabular-nums text-ink-tertiary">
              {workspace.automations.length}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
              onClick={() => host.navigate({ viewId: 'jobs' })}
            >
              {uiText('Open automations')}
            </Button>
          </TileHeaderActions>
          {workspace.automations.length ? (
            <div className={tileList}>
              {workspace.automations.slice(0, 8).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={tileRow}
                  onClick={() => {
                    if (activeRuntimeId)
                      host.navigate({
                        viewId: 'jobs',
                        automationTarget: { runtimeId: activeRuntimeId, automationId: entry.id },
                      })
                  }}
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-primary">
                    {entry.name}
                  </span>
                  <span
                    className={`shrink-0 ${
                      entry.enabled ? 'text-status-success' : 'text-ink-tertiary'
                    }`}
                  >
                    {entry.enabled ? 'Active' : uiText('Paused')}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-ink-secondary">{uiText('No automations configured yet.')}</p>
          )}
        </>
      )}
      {tile.kind === 'threads' && (
        <>
          <TileHeaderActions>
            <span className="mr-1 text-micro tabular-nums text-ink-tertiary">
              {activeTileTasks.length}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-micro text-ink-secondary hover:text-ink-primary"
              onClick={() => host.navigate({ viewId: 'tasks' })}
            >
              {uiText('Open threads')}
            </Button>
          </TileHeaderActions>
          {tileTasks.length ? (
            <div className={tileList}>
              {tileTasks.map(({ entry, input }) => {
                const signal = taskStatusSignal(entry, !!input)
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={tileRow}
                    onClick={() =>
                      host.openThread?.({
                        runtimeId: activeRuntimeId,
                        threadId: entry.id,
                        title: entry.title,
                      })
                    }
                  >
                    <span
                      className={`size-2 shrink-0 rounded-full ${signal.dot}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink-primary">
                        {entry.title}
                      </span>
                      {input && (
                        <span className="block truncate text-micro text-ink-secondary">
                          {input.inputText ?? uiText('Needs input')}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-micro text-ink-tertiary">
                      {uiText(signal.label)}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="text-ink-secondary">{uiText('No active threads yet.')}</p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-status-error">
          {error}
        </p>
      )}
    </div>
  )
}
