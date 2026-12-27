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
} from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  Clock3,
  Globe,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Monitor,
  PanelsTopLeft,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Terminal,
} from 'lucide-react'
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
import { lazy, Suspense, useId, useRef, useState } from 'react'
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
  'studio-menu-surface z-50 max-h-[var(--available-height)] min-w-44 overflow-auto border p-1'
const menuItem =
  'cursor-pointer rounded-md px-2.5 py-1.5 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50'
const EMPTY_SELECT = '__empty__'

type DashboardStarter = {
  id: string
  title: string
  description: string
  icon: typeof LayoutGrid
  build: (options: { firstRepoId: string; dataSources: boolean }) => Dashboard
}

const DASHBOARD_STARTERS: DashboardStarter[] = [
  {
    id: 'workspace-overview',
    title: 'Workspace overview',
    description: 'Live threads, scheduled automations, and CI pipelines side by side.',
    icon: LayoutGrid,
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
    icon: Activity,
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
    icon: Terminal,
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
]

export function pipelineStatusDot(status: string): string {
  const signal = pipelineSignal(status)
  if (signal.tone === 'success') return 'bg-status-success'
  if (signal.tone === 'danger') return 'bg-status-error'
  if (signal.tone === 'warning' || signal.tone === 'info') return 'bg-status-warning'
  if (signal.phase !== 'unknown') return 'bg-ink-tertiary'
  const normalized = status.toLowerCase()
  if (/(partial|action|wait|stale|expir)/.test(normalized)) return 'bg-status-warning'
  if (/(fail|error|crash|timeout|timed_out|timed-out)/.test(normalized)) return 'bg-status-error'
  if (/(pass|success|succeed|ok)/.test(normalized)) return 'bg-status-success'
  if (/(run|pend|queue|progress)/.test(normalized)) return 'bg-status-warning'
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

function taskStatusDot(status?: string, activeRunId?: string | null, needsInput = false): string {
  if (needsInput) return 'bg-status-warning'
  if (activeRunId || status === 'running') return 'bg-ink-accent'
  if (status === 'error' || status === 'failed') return 'bg-status-error'
  if (status === 'done' || status === 'review') return 'bg-status-success'
  return 'bg-ink-tertiary'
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
          <div className="flex flex-1 items-center justify-center p-6">
            <div className="flex max-w-md flex-col items-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-10 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl bg-control-bg text-ink-tertiary">
                <Server className="size-5" aria-hidden="true" />
              </span>
              <p className="text-sm text-ink-secondary">
                {uiText('Connect a computer with dashboard support.')}
              </p>
            </div>
          </div>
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
  const picker = useRef<HTMLInputElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const selectedIndex = draft?.tiles.findIndex((tile) => tile.id === editingTile) ?? -1
  const selectedTile = draft?.tiles[selectedIndex]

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
    <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-border-hairline bg-surface-l2/55 px-4 py-2 md:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {!draft ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {computers.length === 1 && (
                <span className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3/80 px-2.5 text-xs text-ink-secondary">
                  <Server className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
                  <span className="truncate">{computers[0].name}</span>
                </span>
              )}
              {computers.length > 1 && (
                <Select
                  disabled={state.pending || readingFile}
                  value={owner}
                  onValueChange={setOwner}
                >
                  <SelectTrigger aria-label={uiText('Computer')} className="h-8 w-44 text-xs">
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
                    className="h-8 w-56 max-w-full text-xs font-medium"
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
                <span className="hidden rounded-full border border-border-hairline bg-surface-l3/70 px-2 py-0.5 text-micro tabular-nums text-ink-tertiary sm:inline-flex">
                  {dashboard.tiles.length} {dashboard.tiles.length === 1 ? 'tile' : 'tiles'}
                </span>
              )}
            </div>
          ) : (
            <label className="grid max-w-md grow gap-1 text-xs font-medium text-ink-tertiary">
              {uiText('Dashboard title')}
              <Input
                className="h-8 text-sm font-medium text-ink-primary"
                maxLength={100}
                value={draft.title}
                disabled={state.pending}
                onChange={(event) => state.edit({ ...draft, title: event.target.value })}
              />
            </label>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {draft ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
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
                    disabled={state.pending}
                    onClick={state.copyDraft}
                  >
                    Keep as new dashboard
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={!connected || state.pending || needsUpdate}
                  onClick={() => void state.save()}
                >
                  Save dashboard
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant={dashboard ? 'ghost' : 'default'}
                  className={dashboard ? 'text-ink-secondary hover:text-ink-primary' : undefined}
                  disabled={state.pending || readingFile}
                  onClick={() => {
                    setEditingTile(undefined)
                    state.create()
                  }}
                >
                  <Plus className="size-3.5" aria-hidden="true" /> New dashboard
                </Button>
                {dashboard && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={state.pending || readingFile}
                    onClick={editBoard}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" /> Edit dashboard
                  </Button>
                )}
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8"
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
                    {dashboard && (
                      <>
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
        {!draft && state.dashboards.length > 1 && (
          <div
            aria-label={uiText('Switch dashboard')}
            className="mt-2 flex items-center gap-1 overflow-x-auto border-t border-border-hairline/70 pt-2 [scrollbar-width:none]"
          >
            {state.dashboards.map((entry) => {
              const active = entry.id === dashboard?.id
              return (
                <button
                  key={entry.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  disabled={state.pending || readingFile}
                  onClick={() => state.select(entry.id)}
                  className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium motion-safe:transition-colors ${
                    active
                      ? 'bg-surface-selection text-ink-primary'
                      : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary'
                  }`}
                >
                  <span className="max-w-44 truncate">{entry.title}</span>
                  <span className="text-micro tabular-nums text-ink-tertiary">
                    {entry.tiles.length}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      <div className="@container flex min-h-0 flex-1 flex-col overflow-auto bg-surface-l1/35 bg-[radial-gradient(color-mix(in_srgb,var(--border-hairline)_55%,transparent)_1px,transparent_1px)] [background-size:20px_20px] p-4 md:p-5">
        {!draft && template !== undefined && (
          <div className="mb-4 grid max-w-2xl gap-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-4">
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
          <p
            role="alert"
            className="mb-3 rounded-[var(--radius-control)] border border-status-warning/25 bg-status-warning/10 px-3.5 py-2 text-xs text-status-warning"
          >
            Update the paired computer to use these data displays.
          </p>
        )}
        {templateError && (
          <p
            role="alert"
            className="mb-3 rounded-[var(--radius-control)] border border-status-error/25 bg-status-error/10 px-3.5 py-2 text-xs text-status-error"
          >
            {templateError}
          </p>
        )}
        {!connected && (
          <p
            role="status"
            className="mb-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3.5 py-2 text-xs text-ink-secondary"
          >
            {state.loaded || draft
              ? uiText('Computer offline. Save your edits when it reconnects.')
              : uiText('Computer offline. Its dashboards appear when it reconnects.')}
          </p>
        )}
        {state.cacheError && (
          <p
            role="status"
            className="mb-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3.5 py-2 text-xs text-ink-secondary"
          >
            {state.cacheError}
          </p>
        )}
        {state.error && (state.loaded || draft) && (
          <p
            role="alert"
            className="mb-3 rounded-[var(--radius-control)] border border-status-error/25 bg-status-error/10 px-3.5 py-2 text-xs text-status-error"
          >
            {state.error}
          </p>
        )}
        {draft && draft.id === importedId && (
          <p className="mb-3 rounded-[var(--radius-control)] border border-ink-accent/30 bg-surface-selection/55 px-3.5 py-2 text-xs text-ink-primary">
            Review the imported tiles and bind sources on this computer before you save.
          </p>
        )}
        {draft ? (
          <fieldset data-dashboard-editing disabled={state.pending} className="min-w-0">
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
                      disabled={state.pending || draft.tiles.length >= 32}
                    >
                      <Plus className="size-3.5" aria-hidden="true" /> Add tile
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content className={menu} align="end" sideOffset={6}>
                    {tileGroups.map(({ label, kinds }) => (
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
                    className="min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 @min-[64rem]:sticky @min-[64rem]:top-0 @min-[64rem]:max-h-[calc(100dvh-8rem)] @min-[64rem]:overflow-auto"
                  >
                    <div className="border-b border-border-hairline bg-surface-l2/60 px-4 py-3">
                      <h2 className="text-sm font-medium text-ink-primary">Tile settings</h2>
                      <p className="mt-0.5 text-xs text-ink-secondary">
                        {dashboardTileLabels[selectedTile.kind]}
                      </p>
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
                solo={dashboard.tiles.length === 1 && isFullCanvasTile(tile)}
                expanded={expandedTile === tile.id}
                toggle={() => setExpandedTile((id) => (id === tile.id ? '' : tile.id))}
              />
            ))}
          </div>
        ) : dashboard ? (
          <div className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-4 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-12 text-center">
            <span className="flex size-11 items-center justify-center rounded-xl bg-control-bg text-ink-accent">
              <LayoutGrid className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink-primary">
                This dashboard has no tiles yet.
              </p>
              <p className="text-xs text-ink-secondary">
                Add a live tile below or open the layout editor to arrange your grid.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" onClick={editBoard}>
                <Plus className="size-3.5" aria-hidden="true" /> Add tiles
              </Button>
              {(['threads', 'jobs', 'pipelines', 'api', 'command'] as const).map((kind) => {
                const Icon = tileIcons[kind]
                return (
                  <Button
                    key={kind}
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => quickAddTile(kind)}
                  >
                    <Icon className="size-3.5 text-ink-tertiary" aria-hidden="true" />
                    {dashboardTileLabels[kind]}
                  </Button>
                )
              })}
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
          <div className="mx-auto max-w-4xl space-y-5">
            <div className="flex flex-col items-center gap-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-6 py-10 text-center">
              <span className="flex size-11 items-center justify-center rounded-xl bg-control-bg text-ink-accent">
                <LayoutGrid className="size-5" aria-hidden="true" />
              </span>
              <div className="space-y-1">
                <p className="text-base font-semibold text-ink-primary">
                  {uiText('Build your workspace dashboard')}
                </p>
                <p className="max-w-lg text-xs leading-relaxed text-ink-secondary">
                  {uiText(
                    'Create a dashboard to add your first tile. Pin live threads, automations, pipelines, metrics, commands, and browser panes on one grid.',
                  )}
                </p>
              </div>
            </div>
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 px-1">
                <Sparkles className="size-3.5 text-ink-accent" aria-hidden="true" />
                <p className="text-xs font-medium text-ink-secondary">
                  {uiText('Start from a template')}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {DASHBOARD_STARTERS.map((starter) => {
                  const Icon = starter.icon
                  return (
                    <button
                      key={starter.id}
                      type="button"
                      disabled={state.pending || readingFile}
                      onClick={() => startFromTemplate(starter)}
                      className="group flex flex-col items-start gap-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-4 text-left motion-safe:transition-colors hover:border-border-default hover:bg-control-hover/60 focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <span className="flex size-8 items-center justify-center rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 text-ink-accent">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-ink-primary">{starter.title}</p>
                        <p className="text-xs leading-relaxed text-ink-secondary">
                          {starter.description}
                        </p>
                      </div>
                      <span className="mt-auto inline-flex items-center gap-1 pt-1 text-xs font-medium text-ink-accent">
                        {uiText('Use template')}
                        <ChevronRight
                          className="size-3.5 motion-safe:transition-transform group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                    </button>
                  )
                })}
              </div>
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
  solo = false,
  expanded,
  toggle,
}: {
  dashboard: Dashboard
  tile: DashboardTile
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
      className={`${solo ? 'flex min-h-[calc(100dvh-10rem)] w-full flex-1' : `${tileCell} flex ${expanded ? 'min-h-[calc(100dvh-11rem)]' : ''}`} min-h-0 min-w-0 flex-col overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 text-ink-primary shadow-[0_1px_2px_rgba(0,0,0,0.2)]`}
      style={tileLayout(tile, expanded)}
    >
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border-hairline bg-surface-l2/65 px-3">
        <Icon className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
        <h2
          id={id}
          className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-primary"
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
          <Suspense fallback={<p className="p-3.5 text-xs text-ink-secondary">Loading tile…</p>}>
            <TileContent dashboard={dashboard} tile={tile} />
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
  remove,
}: {
  tile: DashboardTile
  extensionOptions: ReturnType<typeof extensionTileOptions>
  change: (value: DashboardTile) => void
  move: (offset: number) => void
  first: boolean
  last: boolean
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
    <div className="grid min-w-0 gap-3.5 p-4 text-xs">
      <label className="grid gap-1.5 font-medium text-ink-secondary">
        {uiText('Tile title')}
        <Input
          className="h-8 text-xs text-ink-primary"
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
                  <SelectTrigger aria-label={dimLabel} className="h-8 w-full text-xs">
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
          <Button size="sm" variant="outline" disabled={first} onClick={() => move(-1)}>
            {uiText('Move earlier')}
          </Button>
          <Button size="sm" variant="outline" disabled={last} onClick={() => move(1)}>
            {uiText('Move later')}
          </Button>
          <Button size="sm" variant="destructive" className="ml-auto" onClick={remove}>
            {uiText('Remove tile')}
          </Button>
        </div>
      </div>
      {tile.kind === 'extension' && (
        <div className="grid gap-1 text-sm">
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
            <div key={key} className="grid gap-1 text-sm">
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
            <label key={key} className="grid gap-1 text-sm">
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
        <div className="grid gap-2 text-sm">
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
        <label className="grid gap-1 text-sm">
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
    <div className="grid gap-1 text-sm">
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
          <div
            key={index}
            className="grid gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/65 p-2.5"
          >
            <label className="grid gap-1 text-xs font-medium text-ink-secondary">
              {uiText('Display title')}
              <Input
                className="h-8 text-xs text-ink-primary"
                value={panel.title}
                maxLength={100}
                onChange={(event) => update({ title: event.currentTarget.value })}
              />
            </label>
            <label className="grid gap-1 text-xs font-medium text-ink-secondary">
              {uiText('JSON pointer')}
              <Input
                className="h-8 font-mono text-xs text-ink-primary"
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

function TileContent({ dashboard, tile }: { dashboard: Dashboard; tile: DashboardTile }) {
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
      <div className="p-3.5">
        <DataSource
          owner={['dashboard', dashboard.id]}
          revision={dashboard.revision}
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
      <div className="flex h-full flex-col items-start justify-center gap-2.5 p-4">
        <div className="flex min-w-0 max-w-full items-center gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-2.5 py-1.5 text-xs text-ink-secondary">
          <PanelsTopLeft className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
          <span className="min-w-0 break-all font-mono text-micro">
            {tile.url || 'No URL configured'}
          </span>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
          onClick={() => setEmbedded(true)}
        >
          <Play className="size-3" aria-hidden="true" />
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
    <div className="flex h-full min-h-0 flex-col gap-2.5 p-3.5 text-sm">
      {(tile.kind === 'command' || tile.kind === 'tui') && (
        <>
          <div className="flex items-center justify-between gap-2 text-micro text-ink-tertiary">
            <span className="truncate font-medium text-ink-secondary">
              {tile.kind === 'tui' ? `${project} · ${computer}` : project}
            </span>
            {commandSession?.exited && (
              <span
                className={`shrink-0 rounded-full border px-2 py-px text-micro font-medium ${
                  commandSession.exitCode === 0
                    ? 'border-status-success/25 bg-status-success/10 text-status-success'
                    : 'border-status-error/25 bg-status-error/10 text-status-error'
                }`}
              >
                Exited
                {commandSession.exitCode === undefined
                  ? ''
                  : ` with code ${commandSession.exitCode}`}
              </span>
            )}
          </div>
          <code className="whitespace-pre-wrap break-all rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-xs text-ink-primary">
            {tile.command || 'No command configured'}
          </code>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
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
              <Play className="size-3" aria-hidden="true" />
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
                className="h-7 rounded-[var(--radius-control)] px-2.5 text-xs"
                disabled={!connected || busy}
                onClick={() => void state.close()}
              >
                {uiText('Close session')}
              </Button>
            )}
          </div>
          {terminalId && (
            <div className="min-h-28 flex-1 overflow-hidden rounded-[var(--radius-control)] border border-border-hairline">
              <TerminalSession id={terminalId} active readOnly={tile.kind === 'command'} inset />
            </div>
          )}
        </>
      )}
      {tile.kind === 'browser' && (
        <div className="flex h-full flex-col items-start justify-center gap-2.5">
          <div className="flex min-w-0 max-w-full items-center gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-2.5 py-1.5 text-xs text-ink-secondary">
            <Globe className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
            <span className="min-w-0 break-all font-mono text-micro">
              {tile.url || 'No URL configured'}
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 self-start rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
            disabled={!connected}
            onClick={() => setEmbedded(true)}
          >
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
            {uiText('Open browser tile')}
          </Button>
        </div>
      )}
      {tile.kind === 'gui' && (
        <div className="flex h-full flex-col items-start justify-center gap-2.5">
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 self-start rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
            disabled={!connected || !snapshot?.remoteDesktopEnabled}
            onClick={() => setEmbedded(true)}
          >
            <Monitor className="size-3.5" aria-hidden="true" />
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
        <div className="flex h-full flex-col items-start justify-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 self-start rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
            disabled={!connected}
            onClick={() => setEmbedded(true)}
          >
            <Play className="size-3" aria-hidden="true" />
            {uiText('Open MCP App')}
          </Button>
        </div>
      )}
      {tile.kind === 'pipelines' && (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-micro tabular-nums text-ink-tertiary">
              {pipelines
                ? `${pipelines.items.length} ${pipelines.items.length === 1 ? 'run' : 'runs'}`
                : 'Recent runs'}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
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
            <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/45">
              {pipelines.items.slice(0, 8).map((run) => (
                <button
                  key={run.id}
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs motion-safe:transition-colors hover:bg-control-hover"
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
                  <ChevronRight
                    className="size-3.5 shrink-0 text-ink-tertiary"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          )}
          {pipelines?.items.length === 0 && (
            <p className="text-xs text-ink-secondary">{uiText('No pipelines found.')}</p>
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
              className="h-6 gap-1 px-2 text-micro text-ink-secondary hover:text-ink-primary"
              onClick={() => host.navigate({ viewId: 'jobs' })}
            >
              {uiText('Open automations')}
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </Button>
          </TileHeaderActions>
          {workspace.automations.length ? (
            <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/45">
              {workspace.automations.slice(0, 8).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs motion-safe:transition-colors hover:bg-control-hover"
                  onClick={() => {
                    if (activeRuntimeId)
                      host.navigate({
                        viewId: 'jobs',
                        automationTarget: { runtimeId: activeRuntimeId, automationId: entry.id },
                      })
                  }}
                >
                  <Clock3 className="size-3.5 shrink-0 text-ink-tertiary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-primary">
                    {entry.name}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-px text-micro ${
                      entry.enabled
                        ? 'bg-status-success/10 text-status-success'
                        : 'bg-surface-l3 text-ink-tertiary'
                    }`}
                  >
                    {entry.enabled ? 'Active' : uiText('Paused')}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-ink-secondary">{uiText('No automations configured yet.')}</p>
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
              className="h-6 gap-1 px-2 text-micro text-ink-secondary hover:text-ink-primary"
              onClick={() => host.navigate({ viewId: 'tasks' })}
            >
              {uiText('Open threads')}
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </Button>
          </TileHeaderActions>
          {tileTasks.length ? (
            <div className="divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/45">
              {tileTasks.map(({ entry, input }) => (
                <button
                  key={entry.id}
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs motion-safe:transition-colors hover:bg-control-hover"
                  onClick={() =>
                    host.openThread?.({
                      runtimeId: activeRuntimeId,
                      threadId: entry.id,
                      title: entry.title,
                    })
                  }
                >
                  <span
                    className={`size-2 shrink-0 rounded-full ${taskStatusDot(entry.status, entry.activeRunId, !!input)}`}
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
                  <MessageSquare
                    className="size-3.5 shrink-0 text-ink-tertiary opacity-60"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-ink-secondary">{uiText('No active threads yet.')}</p>
          )}
        </>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-[var(--radius-control)] border border-status-error/25 bg-status-error/10 px-2.5 py-1.5 text-xs text-status-error"
        >
          {error}
        </p>
      )}
    </div>
  )
}
