import { useEffect, useRef } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RoutineOptions } from './routine-options'
import {
  responses,
  automationBotJobSummary,
  githubEventChoices,
  type AutomationDryRunFields,
} from '@dovo/protocol'
import { PageHeader } from '@dovo/studio-ui'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  ArrowLeft,
  Copy,
  Download,
  Ellipsis,
  LayoutGrid,
  Monitor,
  Plus,
  Redo2,
  Settings2,
  Undo2,
  Upload,
  Workflow,
  X,
} from 'lucide-react'
import { useAutomationRun, type Automation } from '@dovo/studio-core'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  EmptyState,
  IconButton,
  Input,
  useCompactLayout,
} from '@dovo/studio-ui'
import {
  autoLayoutAutomation,
  parseAutomationImport,
  serializeAutomationJson,
  serializeAutomationYaml,
} from './automation-helpers'
import { seedDryRunFieldsFromRun } from './automation-refinements'
import { JobControls } from './job-controls'
import { AutomationCanvas } from './automation-canvas'
import { NodeInspector } from './node-inspector'
import { newNode, validateGraph } from './graph'
import { useAutomation } from './use-automation'
import { useJobActions } from './use-job-actions'
import { RunDetails } from './run-details'
import { AutomaticPauseSource, RoutineHistory, useRoutineProvenance } from './routine-provenance'
import { useSelectedWorkspace } from './workspace-selector'

type GraphSnapshot = {
  nodes: Automation['nodes']
  edges: Automation['edges']
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
export function AutomationDetail({
  automationId,
  onBack,
  initialSurface = 'runs',
  initialRunId,
}: {
  automationId: string
  onBack: () => void
  initialSurface?: 'runs' | 'canvas'
  initialRunId?: string
}) {
  const uiText = useInterfaceText()

  const {
    workspace,
    flow,
    selectedNode,
    selectNode,
    messages,
    setMessages,
    update: rawUpdate,
    duplicate,
    drafts,
  } = useAutomation(automationId)
  const { snapshot, connected, connection, request } = useSelectedWorkspace((store) => ({
    snapshot: store.snapshot,
    connected: store.connected,
    connection: store.connection,
    request: store.request,
  }))
  const [history, setHistory] = useApplicationState<{
    past: GraphSnapshot[]
    future: GraphSnapshot[]
  }>({ past: [], future: [] })
  const importInputRef = useRef<HTMLInputElement>(null)
  const update = (transform: (current: Automation) => Automation) => {
    if (!flow) return
    const previous: GraphSnapshot = {
      nodes: flow.nodes,
      edges: flow.edges,
    }
    let graphChanged = false
    rawUpdate((current) => {
      const next = transform(current)
      if (next.nodes !== current.nodes || next.edges !== current.edges) {
        graphChanged = true
      }
      return next
    })
    if (graphChanged) {
      setHistory((current) => ({
        past: [...current.past.slice(-39), previous],
        future: [],
      }))
    }
  }
  const undo = () => {
    if (!flow || !history.past.length) return
    const previous = history.past[history.past.length - 1]!
    const currentSnapshot: GraphSnapshot = { nodes: flow.nodes, edges: flow.edges }
    setHistory((current) => ({
      past: current.past.slice(0, -1),
      future: [currentSnapshot, ...current.future.slice(0, 39)],
    }))
    rawUpdate((current) => ({
      ...current,
      nodes: previous.nodes,
      edges: previous.edges,
    }))
  }
  const redo = () => {
    if (!flow || !history.future.length) return
    const next = history.future[0]!
    const currentSnapshot: GraphSnapshot = { nodes: flow.nodes, edges: flow.edges }
    setHistory((current) => ({
      past: [...current.past.slice(-39), currentSnapshot],
      future: current.future.slice(1),
    }))
    rawUpdate((current) => ({
      ...current,
      nodes: next.nodes,
      edges: next.edges,
    }))
  }
  const flowFileBase =
    (flow?.name || 'automation')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-|-$/g, '') || 'automation'
  const botJob = flow && automationBotJobSummary(flow, workspace.tasks)
  const provenance = useRoutineProvenance(flow?.id)
  const compact = useCompactLayout()
  const actions = useJobActions()
  const [runId, setRunId] = useApplicationState<string | null>(initialRunId ?? null)
  const [surface, setSurface] = useApplicationState<'runs' | 'canvas' | 'triggers'>(initialSurface)
  const [deliveries, setDeliveries] = useApplicationState<
    { at: string; disposition: string; runId: string | null }[]
  >([])
  const [webhookHistoryOpen, setWebhookHistoryOpen] = useApplicationState(false)
  const [deleting, setDeleting] = useApplicationState(false)
  const [renaming, setRenaming] = useApplicationState(false)
  const [nameDraft, setNameDraft] = useApplicationState('')
  const [dryRunSeed, setDryRunSeed] = useApplicationState<{
    key: string
    fields: AutomationDryRunFields
  } | null>(null)
  const active = snapshot?.runs.some(
    (run) => run.automationId === automationId && ['running', 'waiting'].includes(run.status),
  )
  const [inspectorOpen, setInspectorOpen] = useApplicationState(false)
  const runs = (snapshot?.runs.filter((run) => run.automationId === flow?.id) ?? []).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  )
  const selected = useAutomationRun({
    automationId,
    runId,
    summary: runId ? runs.find((item) => item.id === runId) : undefined,
    connection,
    connected,
    supported: snapshot?.automationRunLookupSupported,
    request,
  })
  const run = runId
    ? selected.run
    : (runs.find((item) => item.status === 'running' || item.status === 'waiting') ?? runs[0])
  const selectRun = (id: string) => {
    setRunId(id)
    setSurface('runs')
    setInspectorOpen(false)
  }
  const configure = (id: string | null) => {
    selectNode(id)
    setInspectorOpen(!!id)
  }
  const node = flow?.nodes.find((item) => item.id === selectedNode)
  const addStep = (kind: 'trigger' | 'task' | 'review' | 'pipeline-wait') => {
    if (!flow) return
    const next = newNode(kind, workspace, flow.nodes.length)
    update((current) => ({
      ...current,
      nodes: [...current.nodes, next],
    }))
    configure(next.id)
  }
  const triggers = flow?.nodes.filter((item) => item.data.kind === 'trigger') ?? []
  useEffect(() => {
    if (surface !== 'canvas') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return
      }
      const key = event.key.toLowerCase()
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault()
        undo()
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
  const menuItem =
    'flex cursor-default items-center gap-2 rounded-md px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent'
  const inspector = node && flow && (
    <NodeInspector
      node={node}
      flow={flow}
      defaults={snapshot?.defaults}
      workspace={workspace}
      onChange={(data) =>
        update((current) => ({
          ...current,
          nodes: current.nodes.map((item) =>
            item.id === node.id
              ? {
                  ...item,
                  data,
                }
              : item,
          ),
        }))
      }
      onDelete={() => {
        update((current) => ({
          ...current,
          nodes: current.nodes.filter((item) => item.id !== node.id),
          edges: current.edges.filter((edge) => edge.source !== node.id && edge.target !== node.id),
        }))
        selectNode(null)
        setInspectorOpen(false)
      }}
    />
  )
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col">
      <AutomaticPauseSource state={provenance} enabled={flow?.enabled} />
      <PageHeader
        title={flow?.name ?? 'Automation unavailable'}
        description={
          <>
            <Monitor className="size-3" />
            Runs on {snapshot?.runtimeHost ?? 'the selected computer'}
            {!connected && ' · offline'}
            {botJob && <span className="truncate"> · {botJob}</span>}
          </>
        }
        leading={
          <IconButton label="Back to automations" className="size-8" onClick={onBack}>
            <ArrowLeft className="size-4" />
          </IconButton>
        }
      >
        {flow && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <IconButton label="Automation actions" className="size-8">
                <Ellipsis className="size-4" />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
            >
              <DropdownMenu.Item
                className={menuItem}
                onSelect={() => {
                  setNameDraft(flow.name)
                  setRenaming(true)
                }}
              >
                Rename automation
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItem}
                onSelect={() => {
                  const issues = validateGraph(flow, workspace)
                  setMessages(issues.length ? issues : ['Automation is valid.'])
                }}
              >
                Validate automation
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItem} onSelect={drafts}>
                Create thread drafts
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItem} onSelect={() => void duplicate()}>
                <Copy className="size-3.5" />
                Duplicate automation
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border-hairline" />
              <DropdownMenu.Item
                className={menuItem}
                onSelect={() => {
                  downloadTextFile(
                    `${flowFileBase}.json`,
                    serializeAutomationJson(flow),
                    'application/json',
                  )
                }}
              >
                <Download className="size-3.5" />
                Export JSON
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItem}
                onSelect={() => {
                  downloadTextFile(
                    `${flowFileBase}.yaml`,
                    serializeAutomationYaml(flow),
                    'application/yaml',
                  )
                }}
              >
                <Download className="size-3.5" />
                Export YAML
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={menuItem}
                onSelect={() => importInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                Import JSON…
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border-hairline" />
              <DropdownMenu.Item
                className={cn(menuItem, 'text-destructive data-[disabled]:opacity-50')}
                disabled={!connected || actions.busy || active}
                onSelect={() => setDeleting(true)}
              >
                Delete automation
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        )}
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="Import automation JSON"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            void file
              .text()
              .then((text) => {
                const imported = parseAutomationImport(text)
                update((current) => ({
                  ...current,
                  ...(imported.name ? { name: imported.name } : {}),
                  nodes: imported.nodes,
                  edges: imported.edges,
                }))
                setMessages([
                  `Imported ${imported.nodes.length} steps and ${imported.edges.length} connections.`,
                ])
              })
              .catch((cause: unknown) => {
                setMessages([cause instanceof Error ? cause.message : String(cause)])
              })
          }}
        />
      </PageHeader>
      {flow && (
        <Dialog open={renaming} onOpenChange={setRenaming}>
          <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Rename automation</DialogTitle>
            <DialogDescription className="shrink-0">
              Choose a clear name for this automation across runs and triggers.
            </DialogDescription>
            <form
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden"
              onSubmit={(event) => {
                event.preventDefault()
                const name = nameDraft.trim() || 'Untitled automation'
                update((current) => ({ ...current, name }))
                setRenaming(false)
              }}
            >
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
                <Input
                  aria-label="Automation name"
                  autoFocus
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                />
              </div>
              <div className="flex shrink-0 justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setRenaming(false)}>
                  {uiText('Cancel')}
                </Button>
                <Button type="submit">{uiText('Save')}</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {flow && (
        <Dialog open={deleting} onOpenChange={(open) => !actions.busy && setDeleting(open)}>
          <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Delete “{flow.name}”?</DialogTitle>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
              <DialogDescription>
                This removes the automation and its triggers. Existing threads and run history are
                kept.
              </DialogDescription>
              {actions.error && (
                <p role="alert" className="text-sm text-destructive">
                  {actions.error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              <Button variant="outline" disabled={actions.busy} onClick={() => setDeleting(false)}>
                {uiText('Cancel')}
              </Button>
              <Button
                variant="destructive"
                disabled={!connected || actions.busy || active}
                onClick={() => void actions.remove(flow.id, onBack)}
              >
                Delete automation
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {flow ? (
        <>
          <JobControls
            key={flow.id}
            flow={flow}
            actions={actions}
            onRun={selectRun}
            configuringTriggers={surface === 'triggers'}
            dryRunSeed={dryRunSeed}
            onClearDryRunSeed={() => setDryRunSeed(null)}
            onEnabled={(enabled) =>
              update((current) => ({
                ...current,
                enabled,
              }))
            }
          >
            <div
              role="group"
              aria-label="Automation view"
              className="inline-flex items-center gap-0.5"
            >
              {(['runs', 'canvas', 'triggers'] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  data-active={surface === view || undefined}
                  aria-pressed={surface === view}
                  className="studio-pane-tab inline-flex h-7.5 items-center px-2.5 text-xs text-muted-foreground transition-colors data-[active]:text-foreground"
                  onClick={() => {
                    setSurface(view)
                    setInspectorOpen(false)
                  }}
                >
                  {view === 'runs' ? 'Runs' : view === 'canvas' ? 'Canvas' : 'Triggers'}
                </button>
              ))}
            </div>
            {surface === 'canvas' && (
              <>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button size="sm" variant="outline" className="h-7.5 px-2.5 text-xs">
                      <Plus className="size-3.5" />
                      Add step
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content
                    align="start"
                    sideOffset={6}
                    className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
                  >
                    {(['trigger', 'task', 'review'] as const).map((kind) => (
                      <DropdownMenu.Item
                        className={menuItem}
                        key={kind}
                        onSelect={() => addStep(kind)}
                      >
                        {kind === 'trigger'
                          ? 'Trigger'
                          : kind === 'task'
                            ? 'Agent thread'
                            : 'Review gate'}
                      </DropdownMenu.Item>
                    ))}
                    {snapshot?.automationPipelineWaitSupported && (
                      <DropdownMenu.Item
                        className={menuItem}
                        onSelect={() => addStep('pipeline-wait')}
                      >
                        Wait for CI
                      </DropdownMenu.Item>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
                <div className="inline-flex items-center gap-0.5">
                  <IconButton
                    label="Undo graph edit"
                    className="size-7.5"
                    disabled={!history.past.length}
                    onClick={undo}
                  >
                    <Undo2 className="size-3.5" />
                  </IconButton>
                  <IconButton
                    label="Redo graph edit"
                    className="size-7.5"
                    disabled={!history.future.length}
                    onClick={redo}
                  >
                    <Redo2 className="size-3.5" />
                  </IconButton>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7.5 gap-1.5 px-2 text-xs"
                    disabled={!flow.nodes.length}
                    onClick={() => update((current) => autoLayoutAutomation(current))}
                  >
                    <LayoutGrid className="size-3.5" />
                    Auto-layout
                  </Button>
                </div>
              </>
            )}
          </JobControls>
          {snapshot?.webhookHistorySupported &&
            triggers.some((t) => t.data.trigger === 'webhook') && (
              <div className="flex shrink-0 items-center border-b border-border-hairline px-4 py-1.5 text-xs">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setWebhookHistoryOpen(true)
                    void request(
                      '/api/jobs/webhook-history',
                      { id: automationId },
                      responses.webhookHistory,
                    )
                      .then(setDeliveries)
                      .catch((e: unknown) => setMessages([String(e)]))
                  }}
                >
                  Recent webhook deliveries
                </Button>
                <Dialog open={webhookHistoryOpen} onOpenChange={setWebhookHistoryOpen}>
                  <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col overflow-hidden">
                    <DialogTitle className="shrink-0">Recent webhook deliveries</DialogTitle>
                    <DialogDescription className="shrink-0">
                      Recent incoming webhook events received by this automation.
                    </DialogDescription>
                    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1 text-xs">
                      {deliveries.length === 0 ? (
                        <p className="text-muted-foreground">No recent webhook deliveries.</p>
                      ) : (
                        deliveries.map((entry, i) => (
                          <div key={i} className="flex items-center gap-2 tabular-nums">
                            <span>
                              {new Date(entry.at).toLocaleString()} · {entry.disposition}
                            </span>
                            {entry.runId && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setWebhookHistoryOpen(false)
                                  selectRun(entry.runId!)
                                }}
                              >
                                View run
                              </Button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            )}
          {messages.length > 0 && (
            <div
              role="status"
              className="flex items-start gap-2 border-b border-border-hairline px-4 py-2 text-xs"
            >
              <div className="min-w-0 flex-1">
                {messages.map((message) => (
                  <p key={message}>{message}</p>
                ))}
              </div>
              <IconButton
                label="Dismiss automation notice"
                className="size-6"
                onClick={() => setMessages([])}
              >
                <X className="size-3.5" />
              </IconButton>
            </div>
          )}
          <div className="flex min-h-0 min-w-0 flex-1">
            {surface === 'runs' ? (
              <div className="@container/automation-runs mx-auto flex min-h-0 w-full max-w-5xl flex-col">
                {runId && !run && (
                  <div className="grid justify-items-start gap-3 p-4">
                    <p role="status" className="text-sm text-muted-foreground">
                      {selected.loading
                        ? 'Loading the requested run…'
                        : (selected.error ??
                          (snapshot?.automationRunLookupSupported && !connected
                            ? 'Reconnect to load the requested run.'
                            : 'This run is not in this computer’s recent history.'))}
                    </p>
                    {selected.error && connected && (
                      <Button size="sm" variant="outline" onClick={selected.retry}>
                        {uiText('Retry')}
                      </Button>
                    )}
                    {runs.length > 0 && (
                      <Button size="sm" variant="outline" onClick={() => setRunId(null)}>
                        Show latest run
                      </Button>
                    )}
                  </div>
                )}
                {(!runId || run) && (
                  <RunDetails
                    flow={flow}
                    runs={run && !runs.some((item) => item.id === run.id) ? [...runs, run] : runs}
                    run={run}
                    provenance={provenance}
                    selectRun={selectRun}
                    actions={actions}
                    onStep={(id) => {
                      setSurface('canvas')
                      configure(id)
                    }}
                    onDryRunFromRun={(sourceRun) =>
                      setDryRunSeed({
                        key: sourceRun.id,
                        fields: seedDryRunFieldsFromRun(flow, sourceRun),
                      })
                    }
                  />
                )}
              </div>
            ) : surface === 'canvas' ? (
              <div className="min-h-0 min-w-0 flex-1">
                <AutomationCanvas
                  key={flow.id}
                  flow={flow}
                  steps={[]}
                  selectedNode={selectedNode}
                  onSelect={configure}
                  update={update}
                />
              </div>
            ) : (
              <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5">
                <div className="mx-auto max-w-2xl">
                  <h2 className="text-sm font-medium">When this automation runs</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {flow.enabled
                      ? 'Automatic triggers are enabled.'
                      : 'Automatic triggers are paused. You can still run manually.'}{' '}
                    This computer runs the automation.
                  </p>
                  <div className="mt-4 divide-y divide-border-hairline overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2">
                    {triggers.map((trigger) => (
                      <button
                        key={trigger.id}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-l3"
                        onClick={() => configure(trigger.id)}
                      >
                        <Workflow className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-control font-medium">
                            {trigger.data.label}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {trigger.data.trigger === 'once'
                              ? `One time · ${trigger.data.runAt?.replace('T', ' ') ?? 'Choose a time'} · ${trigger.data.timezone}`
                              : trigger.data.trigger === 'schedule'
                                ? `${trigger.data.schedule} · ${trigger.data.timezone}`
                                : trigger.data.trigger === 'github'
                                  ? `GitHub · ${githubEventChoices.find((item) => item.id === trigger.data.github?.event)?.name ?? 'Event'} · ${trigger.data.github?.repository ?? ''}`
                                  : trigger.data.trigger === 'mcp-event'
                                    ? `MCP event · ${trigger.data.mcpEvent?.name || 'Choose an event'}`
                                    : trigger.data.trigger === 'webhook'
                                      ? 'Authenticated webhook'
                                      : 'Manual start'}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground">{uiText('Configure')}</span>
                      </button>
                    ))}
                  </div>
                  <Button
                    className="mt-3"
                    variant="outline"
                    size="sm"
                    onClick={() => addStep('trigger')}
                  >
                    <Plus className="size-3.5" />
                    Add trigger
                  </Button>
                  <RoutineOptions
                    key={flow.id}
                    flow={flow}
                    jsonMonitoringSupported={snapshot?.routineJsonMonitoringSupported}
                    mcpMonitoringSupported={snapshot?.routineMcpMonitoringSupported}
                    findingGroupsSupported={snapshot?.routineFindingGroupsSupported}
                    disabled={!connected || actions.busy || !!active}
                    onSave={(options) => update((current) => ({ ...current, ...options }))}
                  />
                  <RoutineHistory state={provenance} />
                </div>
              </div>
            )}
            {!compact && surface !== 'runs' && inspectorOpen && node && (
              <aside
                aria-label="Step settings"
                className="studio-side-panel flex w-80 min-w-0 shrink-0 flex-col border-l border-border-hairline bg-sidebar"
              >
                <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border-hairline px-3 text-xs">
                  <Settings2 aria-hidden="true" size={15} />
                  <h2 className="min-w-0 flex-1 truncate">Step settings</h2>
                  <IconButton
                    label="Close step settings"
                    className="size-7"
                    onClick={() => setInspectorOpen(false)}
                  >
                    <X size={14} />
                  </IconButton>
                </header>
                {inspector}
              </aside>
            )}
          </div>
          <Dialog open={compact && inspectorOpen && !!node} onOpenChange={setInspectorOpen}>
            <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
              <DialogTitle>Step settings</DialogTitle>
              <DialogDescription className="sr-only">
                Configure the selected automation step.
              </DialogDescription>
              {inspector}
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <EmptyState
          icon={<Workflow />}
          title="Automation unavailable"
          description="This automation may have been removed. Return to the list to choose another."
          action={<Button onClick={onBack}>Back to automations</Button>}
        />
      )}
    </section>
  )
}
