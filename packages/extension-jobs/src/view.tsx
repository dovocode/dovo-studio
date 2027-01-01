import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  automationRunNeedsReview,
  randomUUID,
  resolveRuntimeTarget,
  runtimeComputerName,
  runtimeReachability,
  type RuntimeTarget,
} from '@dovo/protocol'
import { PageHeader, SidebarHeader, useLeftSidebar, useSidebarKeyboard } from '@dovo/studio-ui'
import { SearchField } from '@dovo/studio-ui/search-field'
import { ToggleButton } from '@dovo/studio-ui/toggle-button'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  ChevronRight,
  Clock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Undo2,
  Workflow,
} from 'lucide-react'
import * as studioCore from '@dovo/studio-core'
import {
  clientScopeKey,
  formatDateTime,
  isActiveRuntime,
  type RuntimeConnection,
  type RuntimeOverview,
  type StudioViewProps,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  Button,
  ChoicePicker,
  cn,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogDescription,
  DialogTitle,
  EmptyState,
  IconButton,
  Input,
} from '@dovo/studio-ui'
import {
  starterAutomation,
  AUTOMATION_STARTER_EXAMPLES,
  type AutomationStarterExample,
} from '@dovo/protocol'
import { AutomationDetail } from './automation-detail'
import { CachedAutomation } from './cached-automation'
import { aggregateAutomations, liveAutomationRuntimes, type FleetAutomation } from './fleet'
import {
  DEFAULT_JOBS_FILTER_PREFS,
  filterFleetAutomations,
  hasAutomaticTriggers,
  readJobsFilterPrefs,
  writeJobsFilterPrefs,
  type JobsEnabledFilter,
  type JobsTriggerFilter,
} from './automation-refinements'
import { newNode } from './graph'
import { automationDestination } from './automation-destination'
type Selection = {
  runtimeId: string
  automationId: string
  canvas?: boolean
  runId?: string
}
const remembered: {
  search: string
  attentionOnly: boolean
  scroll: number
  selected: Selection | null
} = {
  search: '',
  attentionOnly: false,
  scroll: 0,
  selected: null,
}
type PauseUndo = {
  /** The computer and pairing that made the change. Undo never applies to another one. */
  runtime: RuntimeTarget
  automationId: string
  name: string
  previousEnabled: boolean
}
type Creation = {
  example?: { starter: AutomationStarterExample; repositoryId: string }
  runtimeId: string
  connection: RuntimeConnection
  id: string
  name: string
}
const useJobsWorkspaceSelector: <T>(
  select: (store: WorkspaceContextValue) => T,
  equals: (a: T, b: T) => boolean,
) => T =
  typeof studioCore.useWorkspaceSelector === 'function'
    ? (select, equals) => studioCore.useWorkspaceSelector(select, equals)
    : (select) => select(studioCore.useWorkspace())

function botSummaryKey(entry: RuntimeOverview) {
  const tasks = entry.snapshot?.workspace.tasks
  if (!tasks?.length) return ''
  let key = ''
  for (const task of tasks) {
    if (task.bot) key += `${task.id}\0${task.title}\n`
  }
  return key
}

function selectJobsWorkspace(store: WorkspaceContextValue) {
  const entries = liveAutomationRuntimes(store.runtimes, {
    activeRuntimeId: store.activeRuntimeId,
    connection: store.connection,
    connected: store.connected,
    snapshot: store.snapshot,
    workspace: store.workspace,
  })
  return {
    runtimes: store.runtimes,
    entries,
    botKeys: entries.map(botSummaryKey),
    activeRuntimeId: store.activeRuntimeId,
    connection: store.connection,
    connected: store.connected,
    switchRuntime: store.switchRuntime,
    setWorkspace: store.setWorkspace,
    flush: store.flush,
    refreshRuntimes: store.refreshRuntimes,
  }
}

function sameJobsWorkspace(
  a: ReturnType<typeof selectJobsWorkspace>,
  b: ReturnType<typeof selectJobsWorkspace>,
) {
  return (
    a.activeRuntimeId === b.activeRuntimeId &&
    a.connection === b.connection &&
    a.connected === b.connected &&
    a.switchRuntime === b.switchRuntime &&
    a.setWorkspace === b.setWorkspace &&
    a.flush === b.flush &&
    a.refreshRuntimes === b.refreshRuntimes &&
    a.entries.length === b.entries.length &&
    a.entries.every((entry, index) => {
      const other = b.entries[index]
      if (!other) return false
      if (
        entry.profile !== other.profile ||
        entry.connected !== other.connected ||
        entry.error !== other.error ||
        a.botKeys[index] !== b.botKeys[index]
      )
        return false
      const snapA = entry.snapshot
      const snapB = other.snapshot
      if (snapA === snapB) return true
      if (!snapA || !snapB) return false
      return (
        snapA.runtimeId === snapB.runtimeId &&
        snapA.runtimeHost === snapB.runtimeHost &&
        snapA.automationConcurrencySupported === snapB.automationConcurrencySupported &&
        snapA.automationReviewPromptSupported === snapB.automationReviewPromptSupported &&
        snapA.workspace.automations === snapB.workspace.automations &&
        snapA.workspace.repositories === snapB.workspace.repositories &&
        snapA.runs === snapB.runs &&
        snapA.approvals === snapB.approvals &&
        snapA.questions === snapB.questions &&
        snapA.secureInputs === snapB.secureInputs
      )
    })
  )
}

export default function JobsView({ entityId, automationTarget, navigationKey }: StudioViewProps) {
  const uiText = useInterfaceText()

  const {
    runtimes,
    entries,
    activeRuntimeId,
    connection,
    connected,
    switchRuntime,
    setWorkspace,
    flush,
    refreshRuntimes,
  } = useJobsWorkspaceSelector(selectJobsWorkspace, sameJobsWorkspace)
  const getStorage = () => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
      return null
    }
  }
  const initialPrefs = readJobsFilterPrefs(getStorage())
  const [selected, setSelected] = useApplicationState<Selection | null>(remembered.selected)
  const [sidebarVisible] = useLeftSidebar()
  const [search, setSearch] = useApplicationState(remembered.search || initialPrefs.search)
  const { searchRef, onKeyDown } = useSidebarKeyboard({
    rows: '[data-automation-row]',
    clearSearch: () => setSearch(''),
  })
  const [attentionOnly, setAttentionOnly] = useApplicationState(
    remembered.attentionOnly || initialPrefs.attentionOnly,
  )
  const [computerId, setComputerId] = useApplicationState(initialPrefs.computerId)
  const [triggerKind, setTriggerKind] = useApplicationState<JobsTriggerFilter>(
    initialPrefs.triggerKind,
  )
  const [enabledFilter, setEnabledFilter] = useApplicationState<JobsEnabledFilter>(
    initialPrefs.enabledFilter,
  )
  const [pauseUndo, setPauseUndo] = useApplicationState<PauseUndo | null>(null)
  const activePauseUndo =
    pauseUndo && isActiveRuntime(pauseUndo.runtime, activeRuntimeId, connection) ? pauseUndo : null
  const list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = remembered.scroll
  }, [])
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [refreshing, setRefreshing] = useApplicationState(false)
  const [creating, setCreating] = useApplicationState(false)
  const [owner, setOwner] = useApplicationState('')
  const [starterId, setStarterId] = useApplicationState('')
  const [repositoryId, setRepositoryId] = useApplicationState('')
  const starter = AUTOMATION_STARTER_EXAMPLES.find((item) => item.id === starterId)
  const [name, setName] = useApplicationState('')
  const [pending, setPending] = useApplicationState<Creation | null>(null)
  useEffect(() => {
    // A new automation opens its canvas once; returning later shows its runs.
    remembered.selected = selected && {
      runtimeId: selected.runtimeId,
      automationId: selected.automationId,
      runId: selected.runId,
    }
    remembered.search = search
    remembered.attentionOnly = attentionOnly
    writeJobsFilterPrefs(getStorage(), {
      search,
      attentionOnly,
      computerId,
      triggerKind,
      enabledFilter,
    })
  }, [selected, search, attentionOnly, computerId, triggerKind, enabledFilter])
  const completedCreation = useRef('')
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current++
    },
    [],
  )
  const destinationSnapshot = entries.find((entry) => entry.profile.id === owner)?.snapshot
  const projects =
    destinationSnapshot?.workspace.repositories.filter((repo) => !repo.kind && !repo.archived) ?? []
  const canSchedule =
    destinationSnapshot?.automationConcurrencySupported &&
    destinationSnapshot.automationReviewPromptSupported
  const invalidStarter =
    !!starter && (!canSchedule || !projects.some((repo) => repo.id === repositoryId))
  const rows = aggregateAutomations(entries)
  const destination = automationDestination(rows, activeRuntimeId, entityId, automationTarget)
  const notifiedRow = destination?.row
  const query = search.trim().toLowerCase()
  const filtering =
    !!query ||
    attentionOnly ||
    computerId !== 'all' ||
    triggerKind !== 'all' ||
    enabledFilter !== 'all'
  const needsAttention = (row: FleetAutomation) =>
    row.needsInput || automationRunNeedsReview(row.latest) || row.latest?.status === 'failed'
  const attentionCount = rows.filter(needsAttention).length
  const visible = filterFleetAutomations(
    rows,
    { search, attentionOnly, computerId, triggerKind, enabledFilter },
    needsAttention,
  )
  const toggleRowEnabled = async (row: FleetAutomation, nextEnabled: boolean) => {
    if (!connected || !isActiveRuntime(row.runtime.profile, activeRuntimeId, connection)) {
      return
    }
    const previousEnabled = Boolean(row.flow.enabled)
    setWorkspace((current) => ({
      ...current,
      automations: current.automations.map((item) =>
        item.id === row.flow.id ? { ...item, enabled: nextEnabled } : item,
      ),
    }))
    try {
      await flush()
      setPauseUndo({
        runtime: row.runtime.profile,
        automationId: row.flow.id,
        name: row.flow.name,
        previousEnabled,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const undoPauseToggle = async () => {
    if (!activePauseUndo || !connected) return
    const target = activePauseUndo
    setPauseUndo(null)
    setWorkspace((current) => ({
      ...current,
      automations: current.automations.map((item) =>
        item.id === target.automationId ? { ...item, enabled: target.previousEnabled } : item,
      ),
    }))
    try {
      await flush()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const resetFleetFilters = () => {
    setSearch(DEFAULT_JOBS_FILTER_PREFS.search)
    setAttentionOnly(DEFAULT_JOBS_FILTER_PREFS.attentionOnly)
    setComputerId(DEFAULT_JOBS_FILTER_PREFS.computerId)
    setTriggerKind(DEFAULT_JOBS_FILTER_PREFS.triggerKind)
    setEnabledFilter(DEFAULT_JOBS_FILTER_PREFS.enabledFilter)
  }
  const loading = refreshing || entries.some((entry) => !entry.snapshot && !entry.error)
  const incomplete = entries.some((entry) => !entry.connected || entry.error || !entry.snapshot)
  const available = entries.some((entry) => entry.connected && !entry.error && entry.snapshot)
  const unavailable = entries.length > 0 && !available && !rows.length
  const chosen =
    selected && (!automationTarget || destination)
      ? rows.find(
          (row) =>
            row.runtime.profile.id === selected.runtimeId && row.flow.id === selected.automationId,
        )
      : undefined
  const activeRunId =
    selected?.runId ?? (notifiedRow?.key === chosen?.key ? destination?.runId : undefined)
  const ownDetail =
    !!chosen && connected && isActiveRuntime(chosen.runtime.profile, activeRuntimeId, connection)
  const back = () => {
    setSelected(null)
    setError('')
  }
  const open = async (row: FleetAutomation, reconnect = false, runId?: string) => {
    if (busy) return
    const attempt = ++request.current
    setSelected({
      runtimeId: row.runtime.profile.id,
      automationId: row.flow.id,
      runId,
    })
    setError('')
    if (!row.runtime.connected && !reconnect) return
    if (row.runtime.profile.id === activeRuntimeId && connected) return
    setBusy(true)
    try {
      await switchRuntime(row.runtime.profile.id)
    } catch (cause) {
      if (request.current === attempt)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (request.current === attempt) setBusy(false)
    }
  }
  useEffect(() => {
    if (notifiedRow) void open(notifiedRow)
  }, [entityId, notifiedRow?.key, automationTarget?.runId, navigationKey])
  const startCreation = async () => {
    const destination = entries.find((entry) => entry.profile.id === owner)
    if (busy || invalidStarter || !destination?.connected || !name.trim()) return
    const attempt = ++request.current
    setError('')
    setBusy(true)
    setPending({
      runtimeId: owner,
      connection: destination.profile.connection,
      id: randomUUID(),
      name: name.trim(),
      example: starter ? { starter, repositoryId } : undefined,
    })
    try {
      if (activeRuntimeId !== owner) await switchRuntime(owner)
    } catch (cause) {
      if (request.current === attempt) {
        setPending(null)
        setError(cause instanceof Error ? cause.message : String(cause))
        setBusy(false)
      }
    }
  }
  const create = (example?: AutomationStarterExample) => {
    setStarterId(example?.id ?? '')
    setRepositoryId('')
    setOwner(
      entries.find((entry) => entry.profile.id === activeRuntimeId && entry.connected)?.profile
        .id ??
        entries.find((entry) => entry.connected)?.profile.id ??
        '',
    )
    setName(example?.name ?? '')
    setError('')
    setCreating(true)
  }
  const refresh = () => {
    if (refreshing) return
    setRefreshing(true)
    setError('')
    void refreshRuntimes()
      .catch((cause) => setError(String(cause)))
      .finally(() => setRefreshing(false))
  }
  useEffect(() => {
    const target = pending && { id: pending.runtimeId, connection: pending.connection }
    if (
      target &&
      !resolveRuntimeTarget(
        runtimes.map((entry) => entry.profile),
        target,
      )
    ) {
      setPending(null)
      setBusy(false)
      setError(
        'This computer’s connection changed. Choose it again before creating the automation.',
      )
      return
    }
    if (
      !pending ||
      !target ||
      !isActiveRuntime(target, activeRuntimeId, connection) ||
      completedCreation.current === pending.id
    )
      return
    completedCreation.current = pending.id
    try {
      setWorkspace((current) =>
        current.automations.some((flow) => flow.id === pending.id)
          ? current
          : {
              ...current,
              automations: [
                ...current.automations,
                pending.example
                  ? starterAutomation(current, {
                      id: pending.id,
                      name: pending.name,
                      ...pending.example,
                    })
                  : {
                      id: pending.id,
                      name: pending.name,
                      nodes: [newNode('trigger', current, 0)],
                      edges: [],
                    },
              ],
            },
      )
      setSelected({
        runtimeId: pending.runtimeId,
        automationId: pending.id,
        canvas: true,
      })
      setCreating(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
    setPending(null)
    setBusy(false)
  }, [pending, activeRuntimeId, connection, setWorkspace, runtimes])
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {!selected && (
        <PageHeader title="Automations">
          <Button
            size="icon"
            variant="ghost"
            aria-label={uiText('Refresh')}
            title={uiText('Refresh')}
            className="size-8"
            disabled={busy || refreshing}
            onClick={refresh}
          >
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </Button>
          <Button
            size="icon"
            aria-label={uiText('New automation')}
            title={uiText('New automation')}
            disabled={busy || !entries.some((entry) => entry.connected)}
            onClick={() => create()}
          >
            <Plus aria-hidden="true" className="size-3.5" />
          </Button>
        </PageHeader>
      )}
      {!selected && error && (
        <p role="alert" className="px-4 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          onKeyDown={onKeyDown}
          style={selected && !sidebarVisible ? { display: 'none' } : undefined}
          className={cn(
            'studio-navigation-sidebar studio-side-panel min-h-0 min-w-0 flex-col',
            selected ? 'hidden w-72 shrink-0 lg:flex' : 'flex flex-1',
          )}
        >
          <SidebarHeader enabled={!!selected} />
          <div
            className={cn(
              'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
              selected ? 'studio-overview-pane studio-embedded-list' : 'studio-page-surface',
            )}
          >
            <div className={cn('shrink-0', selected ? 'px-2 pt-2' : 'px-4 pb-2 pt-3 sm:px-6')}>
              <div
                className={cn(
                  selected
                    ? 'flex items-center gap-1'
                    : 'mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2',
                )}
              >
                <SearchField
                  inputRef={searchRef}
                  aria-label="Search automations"
                  placeholder={
                    selected
                      ? 'Search automations…'
                      : 'Search automations, Bots, projects or computers…'
                  }
                  className={selected ? 'h-7.5 text-xs md:text-xs' : undefined}
                  containerClassName={selected ? 'min-w-0 flex-1' : 'min-w-52 flex-1'}
                  value={search}
                  onValueChange={setSearch}
                />
                <ToggleButton
                  variant="ghost"
                  size="sm"
                  aria-label={uiText('Needs attention')}
                  title={uiText('Needs attention')}
                  className={cn(
                    'studio-list-quick-filter h-8 shrink-0 gap-1.5 rounded-[var(--radius-control)] px-2.5 text-xs font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-status-warning/15 aria-pressed:text-status-warning',
                    selected && 'h-7.5 gap-1 px-2',
                  )}
                  pressed={attentionOnly}
                  onPressedChange={setAttentionOnly}
                >
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className={selected ? 'sr-only' : undefined}>
                    {uiText('Needs attention')}
                  </span>
                  {attentionCount > 0 && (
                    <span className="tabular-nums text-micro font-medium text-status-warning">
                      {attentionCount}
                    </span>
                  )}
                </ToggleButton>
              </div>
              {!selected && (
                <div className="mx-auto mt-2 flex w-full max-w-4xl flex-wrap items-center gap-2">
                  {entries.length > 1 && (
                    <ChoicePicker
                      aria-label="Filter by computer"
                      className="h-7 w-auto text-xs"
                      value={computerId}
                      onValueChange={setComputerId}
                    >
                      <option value="all">All computers</option>
                      {entries.map((entry) => (
                        <option key={entry.profile.id} value={entry.profile.id}>
                          {runtimeComputerName(entry)}
                        </option>
                      ))}
                    </ChoicePicker>
                  )}
                  <ChoicePicker
                    aria-label="Filter by trigger type"
                    className="h-7 w-auto text-xs"
                    value={triggerKind}
                    onValueChange={(value) => setTriggerKind(value as JobsTriggerFilter)}
                  >
                    <option value="all">All triggers</option>
                    <option value="schedule">Schedule</option>
                    <option value="once">One time</option>
                    <option value="webhook">Webhook</option>
                    <option value="github">GitHub</option>
                    <option value="mcp-event">MCP event</option>
                    <option value="manual">Manual</option>
                  </ChoicePicker>
                  <ChoicePicker
                    aria-label="Filter by trigger state"
                    className="h-7 w-auto text-xs"
                    value={enabledFilter}
                    onValueChange={(value) => setEnabledFilter(value as JobsEnabledFilter)}
                  >
                    <option value="all">All states</option>
                    <option value="enabled">Enabled</option>
                    <option value="paused">Paused</option>
                  </ChoicePicker>
                  {filtering && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={resetFleetFilters}
                    >
                      Reset filters
                    </Button>
                  )}
                  <p role="status" className="ml-auto text-micro text-ink-tertiary">
                    {loading && !rows.length ? (
                      uiText('Loading automations…')
                    ) : (
                      <>
                        {visible.length} automation{visible.length === 1 ? '' : 's'}
                        {filtering
                          ? ` of ${rows.length}`
                          : incomplete
                            ? ''
                            : ' across your computers'}
                      </>
                    )}
                  </p>
                </div>
              )}
              {activePauseUndo && (
                <div
                  role="status"
                  className="mx-auto mt-2 flex w-full max-w-4xl items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-3 py-1.5 text-xs"
                >
                  <span>
                    {activePauseUndo.previousEnabled ? 'Paused' : 'Resumed'} triggers for{' '}
                    <strong>{activePauseUndo.name}</strong>.
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 gap-1 px-2 text-micro"
                      disabled={!connected}
                      onClick={() => void undoPauseToggle()}
                    >
                      <Undo2 className="size-3" aria-hidden="true" />
                      Undo
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-micro"
                      onClick={() => setPauseUndo(null)}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}
            </div>
            {selected && (
              <p role="status" className="shrink-0 px-3 py-1 text-micro text-ink-secondary">
                {loading && !rows.length ? (
                  uiText('Loading automations…')
                ) : (
                  <>
                    {visible.length} automation{visible.length === 1 ? '' : 's'}
                    {filtering ? ` of ${rows.length}` : incomplete ? '' : ' across your computers'}
                  </>
                )}
              </p>
            )}
            <nav
              ref={list}
              onScroll={(event) => {
                remembered.scroll = event.currentTarget.scrollTop
              }}
              aria-label="Automations across computers"
              className={cn(
                'min-h-0 flex-1 overflow-y-auto',
                selected ? 'px-2 py-2' : 'px-4 pb-10 pt-1 sm:px-6',
              )}
            >
              <div className={cn(selected ? 'space-y-1' : 'mx-auto w-full max-w-4xl space-y-3')}>
                {entries
                  .filter((entry) => !entry.connected || entry.error || !entry.snapshot)
                  .map((entry) => {
                    const reachability = runtimeReachability(entry)
                    const status =
                      reachability === 'offline'
                        ? entry.snapshot
                          ? uiText('Offline · Showing saved automations')
                          : uiText('Offline')
                        : reachability === 'connecting' || (!entry.snapshot && !entry.error)
                          ? uiText('Connecting…')
                          : undefined
                    return (
                      <p
                        key={entry.profile.id}
                        role={entry.error ? 'alert' : undefined}
                        className={cn(
                          'break-words text-xs text-ink-secondary',
                          selected
                            ? 'px-2 py-1.5'
                            : 'rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3/70 px-3.5 py-2',
                        )}
                      >
                        {[runtimeComputerName(entry), status, entry.error]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )
                  })}
                {visible.length > 0 && (
                  <div
                    className={cn(
                      selected
                        ? 'space-y-0.5'
                        : 'divide-y divide-border-hairline border-y border-border-hairline',
                    )}
                  >
                    {visible.map((row) => {
                      const run = row.latest
                      const paused =
                        !row.flow.enabled &&
                        row.flow.nodes.some(
                          (node) => node.data.kind === 'trigger' && node.data.trigger !== 'manual',
                        )
                      const triggerNode = row.flow.nodes.find(
                        (node) => node.data.kind === 'trigger',
                      )
                      const scheduleText =
                        triggerNode?.data.kind === 'trigger' &&
                        triggerNode.data.trigger === 'schedule'
                          ? triggerNode.data.schedule
                          : undefined
                      const isScheduled =
                        triggerNode?.data.kind === 'trigger' &&
                        (triggerNode.data.trigger === 'schedule' ||
                          triggerNode.data.trigger === 'once')
                      const isWarning = row.needsInput || run?.status === 'waiting'
                      const isFailed = run?.status === 'failed'
                      const isRunning = run?.status === 'running' && !row.needsInput
                      const isCompleted = run?.status === 'completed'
                      const RowIcon = row.botJob
                        ? Bot
                        : paused
                          ? Pause
                          : isScheduled
                            ? Clock
                            : Workflow
                      const active = chosen?.key === row.key
                      return (
                        <div
                          key={row.key}
                          className={cn(
                            'group/row flex min-w-0 items-center gap-1 transition-colors duration-[var(--motion-instant)]',
                            selected
                              ? 'rounded-[var(--radius-control)]'
                              : 'hover:bg-control-hover/70',
                            active &&
                              (selected ? 'studio-nav-selected' : 'bg-surface-selection/60'),
                          )}
                        >
                          <button
                            disabled={busy}
                            data-automation-row=""
                            aria-current={active ? 'true' : undefined}
                            onClick={() => void open(row)}
                            className={cn(
                              'min-w-0 flex-1 text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus disabled:opacity-60',
                              selected
                                ? 'studio-collection-row'
                                : 'flex items-center gap-3 px-2.5 py-2.5',
                            )}
                          >
                            {!selected && (
                              <RowIcon
                                aria-hidden="true"
                                className={cn(
                                  'size-4 shrink-0',
                                  isWarning
                                    ? 'text-status-warning'
                                    : isFailed
                                      ? 'text-destructive'
                                      : isRunning
                                        ? 'text-ink-accent'
                                        : paused
                                          ? 'text-ink-tertiary'
                                          : 'text-ink-secondary',
                                )}
                              />
                            )}
                            <span className="studio-collection-body min-w-0 flex-1">
                              <span
                                className={cn(
                                  'studio-collection-title truncate',
                                  !selected && 'text-control font-medium leading-snug',
                                )}
                              >
                                {row.flow.name}
                              </span>
                              <span className="studio-collection-meta mt-0.5">
                                <span
                                  className={cn(
                                    'studio-collection-status',
                                    isWarning
                                      ? 'text-status-warning'
                                      : isFailed
                                        ? 'text-destructive'
                                        : isRunning
                                          ? 'text-ink-accent'
                                          : isCompleted
                                            ? 'text-ink-secondary'
                                            : 'text-ink-tertiary',
                                  )}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'size-1.5 shrink-0 rounded-full',
                                      isCompleted
                                        ? 'bg-status-success'
                                        : isRunning
                                          ? 'bg-current motion-safe:animate-pulse'
                                          : 'bg-current',
                                    )}
                                  />
                                  {isFailed && !row.needsInput
                                    ? uiText('Last run failed')
                                    : run
                                      ? uiText(row.status)
                                      : uiText('Not run yet')}
                                </span>
                                {paused && (
                                  <span className="text-micro font-normal text-ink-tertiary">
                                    · {uiText('Triggers paused')}
                                  </span>
                                )}
                                {!row.runtime.connected && (
                                  <span className="text-micro font-normal text-ink-tertiary">
                                    · {uiText(row.runtime.error ? 'Offline' : 'Connecting…')} ·{' '}
                                    {uiText('Last saved state')}
                                  </span>
                                )}
                              </span>
                              <span className="studio-collection-context mt-0.5 gap-x-1.5">
                                {row.botJob && (
                                  <>
                                    <span className="truncate text-ink-secondary">
                                      {row.botJob}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                  </>
                                )}
                                <span className="truncate">{row.runtimeName}</span>
                                {row.projects.length > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate">{row.projects.join(', ')}</span>
                                  </>
                                )}
                                {!selected && scheduleText && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate font-mono text-micro text-ink-tertiary">
                                      {scheduleText}
                                    </span>
                                  </>
                                )}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-2 self-center">
                              {row.latest && (
                                <time
                                  className="studio-collection-date pt-0"
                                  dateTime={row.latest.updatedAt ?? row.latest.createdAt}
                                  title={`Last run updated ${formatDateTime(row.latest.updatedAt ?? row.latest.createdAt)}`}
                                >
                                  {formatDateTime(row.latest.updatedAt ?? row.latest.createdAt, {
                                    month: 'short',
                                    day: 'numeric',
                                  })}
                                </time>
                              )}
                              {!selected && (
                                <ChevronRight
                                  aria-hidden="true"
                                  className="size-4 shrink-0 text-ink-tertiary transition-transform duration-[var(--motion-instant)] group-hover/row:translate-x-0.5 group-hover/row:text-ink-primary"
                                />
                              )}
                            </span>
                          </button>
                          {!selected &&
                            hasAutomaticTriggers(row.flow) &&
                            connected &&
                            isActiveRuntime(row.runtime.profile, activeRuntimeId, connection) && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="mr-1 h-7 shrink-0 gap-1 px-2 text-micro"
                                disabled={busy}
                                aria-label={
                                  row.flow.enabled
                                    ? `Pause triggers for ${row.flow.name}`
                                    : `Resume triggers for ${row.flow.name}`
                                }
                                onClick={() => void toggleRowEnabled(row, !row.flow.enabled)}
                              >
                                {row.flow.enabled ? (
                                  <>
                                    <Pause className="size-3" aria-hidden="true" />
                                    Pause
                                  </>
                                ) : (
                                  <>
                                    <Play className="size-3" aria-hidden="true" />
                                    Resume
                                  </>
                                )}
                              </Button>
                            )}
                          {run &&
                            (row.needsInput ||
                              run.status === 'waiting' ||
                              run.status === 'failed') && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="mr-3 shrink-0"
                                disabled={busy}
                                onClick={() => void open(row, false, run.id)}
                              >
                                {uiText('View run')}
                              </Button>
                            )}
                        </div>
                      )
                    })}
                  </div>
                )}
                {!visible.length && !loading && (
                  <div
                    className={cn(
                      !selected &&
                        'rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 py-8',
                    )}
                  >
                    <EmptyState
                      icon={<Workflow />}
                      title={
                        !entries.length
                          ? uiText('Connect a computer')
                          : unavailable
                            ? uiText('Automations unavailable')
                            : filtering
                              ? uiText('No matching automations.')
                              : incomplete
                                ? uiText('No automations on available computers')
                                : uiText('Create an automation')
                      }
                      description={
                        !entries.length
                          ? uiText('Connect a computer to load its automations.')
                          : unavailable
                            ? uiText('Reconnect a computer to load its automations.')
                            : incomplete
                              ? uiText('Some computers could not be checked.')
                              : filtering
                                ? 'Search by automation, Bot, project or computer.'
                                : uiText(
                                    'Run repeatable tasks manually or on a schedule, with review steps when you need them.',
                                  )
                      }
                      action={
                        query && !unavailable ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setSearch('')
                              setAttentionOnly(false)
                            }}
                          >
                            {uiText('Clear search')}
                          </Button>
                        ) : incomplete ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>
                            {uiText('Retry loading automations')}
                          </Button>
                        ) : entries.length ? (
                          <div className="flex w-full max-w-2xl flex-col items-center gap-3">
                            <Button size="sm" disabled={busy} onClick={() => create()}>
                              {uiText('New automation')}
                            </Button>
                            <div className="grid w-full grid-cols-1 gap-2 text-left sm:grid-cols-3">
                              {AUTOMATION_STARTER_EXAMPLES.map(
                                (starter: AutomationStarterExample) => (
                                  <button
                                    key={starter.id}
                                    type="button"
                                    disabled={busy}
                                    className="rounded-lg border border-border bg-card p-2.5 text-left text-xs transition-colors hover:bg-accent/50 disabled:opacity-50"
                                    onClick={() => create(starter)}
                                  >
                                    <div className="font-medium text-foreground">
                                      {starter.name}
                                    </div>
                                    <div className="mt-1 text-micro text-muted-foreground">
                                      {starter.summary}
                                    </div>
                                  </button>
                                ),
                              )}
                            </div>
                          </div>
                        ) : undefined
                      }
                    />
                  </div>
                )}
              </div>
            </nav>
          </div>
        </div>
        {selected && (
          <div className="min-h-0 min-w-0 flex-1">
            {chosen ? (
              ownDetail ? (
                <AutomationDetail
                  key={`${chosen.key}:${clientScopeKey(connection)}:${activeRunId ?? ''}:${navigationKey ?? ''}`}
                  automationId={chosen.flow.id}
                  initialRunId={activeRunId}
                  initialSurface={selected.canvas ? 'canvas' : 'runs'}
                  onBack={back}
                />
              ) : (
                <CachedAutomation
                  key={`${chosen.key}:${activeRunId ?? ''}`}
                  row={chosen}
                  initialRunId={activeRunId}
                  busy={busy}
                  error={error}
                  onOpen={() => void open(chosen, true, activeRunId)}
                  onBack={back}
                />
              )
            ) : (
              <section className="flex h-full min-h-0 flex-col">
                <PageHeader
                  title="Automation unavailable"
                  leading={
                    <IconButton label="Back to automations" className="size-8" onClick={back}>
                      <ArrowLeft className="size-4" />
                    </IconButton>
                  }
                />
                <EmptyState
                  icon={<Workflow />}
                  title="Automation unavailable"
                  description="This automation or its computer is no longer available."
                  action={<Button onClick={back}>Back to automations</Button>}
                />
              </section>
            )}
          </div>
        )}
      </div>
      <Dialog
        open={creating}
        onOpenChange={(open) => {
          if (!busy) setCreating(open)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">New automation</DialogTitle>
          <DialogDescription className="shrink-0">
            Choose where it runs, then connect its steps.
          </DialogDescription>
          <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto overscroll-contain pr-1">
            <label className="grid gap-2 text-xs text-muted-foreground">
              <span>{uiText('Name')}</span>
              <Input
                autoFocus
                placeholder="e.g. Review incoming changes"
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
              />
            </label>
            <label className="grid gap-2 text-xs text-muted-foreground">
              <span>Run on</span>
              <ChoicePicker
                aria-label="Automation computer"
                value={owner}
                onValueChange={(id) => {
                  setOwner(id)
                  setRepositoryId('')
                }}
                disabled={busy}
              >
                {entries.map((entry) => (
                  <option
                    key={entry.profile.id}
                    value={entry.profile.id}
                    disabled={!entry.connected}
                  >
                    {entry.snapshot?.runtimeHost ?? entry.profile.name}
                    {!entry.connected ? ' · Offline' : ''}
                  </option>
                ))}
              </ChoicePicker>
            </label>
            <label className="grid gap-2 text-xs text-muted-foreground">
              <span>{uiText('Start from')}</span>
              <ChoicePicker
                value={starterId}
                disabled={busy}
                onValueChange={(id) => {
                  const next = AUTOMATION_STARTER_EXAMPLES.find((item) => item.id === id)
                  if (!name.trim() || name === starter?.name) setName(next?.name ?? '')
                  setStarterId(id)
                }}
              >
                <option value="">{uiText('Blank automation')}</option>
                {AUTOMATION_STARTER_EXAMPLES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </ChoicePicker>
            </label>
            {starter && (
              <div className="grid gap-2 text-xs text-muted-foreground">
                <p>{starter.summary}</p>
                {canSchedule ? (
                  <>
                    <label className="grid gap-2">
                      <span>{uiText('Project')}</span>
                      <ChoicePicker
                        value={repositoryId}
                        disabled={busy}
                        onValueChange={setRepositoryId}
                      >
                        <option value="">{uiText('Choose a Git project')}</option>
                        {projects.map((repo) => (
                          <option key={repo.id} value={repo.id}>
                            {repo.name}
                          </option>
                        ))}
                      </ChoicePicker>
                    </label>
                    <p>
                      {uiText(
                        'Starts paused. Review the schedule, project defaults and limits before enabling. Each run uses a worktree, 30 minutes and 50,000 reported tokens.',
                      )}
                    </p>
                  </>
                ) : (
                  <p>{uiText('Update the selected computer to use scheduled examples.')}</p>
                )}
              </div>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="outline" disabled={busy} onClick={() => setCreating(false)}>
              {uiText('Cancel')}
            </Button>
            <Button
              disabled={
                busy ||
                invalidStarter ||
                !name.trim() ||
                !entries.find((entry) => entry.profile.id === owner)?.connected
              }
              onClick={() => void startCreation()}
            >
              {busy ? uiText('Creating…') : 'Create automation'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
