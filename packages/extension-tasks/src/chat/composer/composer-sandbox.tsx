import { useState } from 'react'
import { Activity, Box, ChevronDown, FileText, Monitor, RefreshCw } from 'lucide-react'
import {
  containerSandboxBuildLogSchema,
  containerSandboxEnabled,
  containerSandboxNetworkWarning as sandboxNetworkWarning,
  containerSandboxRebuildResultSchema,
  containerSandboxStatsSchema,
  createRuntimeClient,
  resolveScopedSettings,
  taskContainerSandbox,
  type ContainerSandbox,
  type ContainerSandboxBuildLog,
  type ContainerSandboxStats,
} from '@dovo/protocol'
import {
  canChangeTaskCheckout,
  updateTask,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, DropdownMenu, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'

/** Sandbox choice before the first message, and the thread's sandbox badge with telemetry & rebuild afterwards. */
export function ComposerSandbox({ task, disabled }: { task: Task; disabled: boolean }) {
  const uiText = useInterfaceText()
  const {
    supported,
    telemetrySupported,
    connection,
    setWorkspace,
    repository,
    defaults,
    status,
    thread,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const snap = store.snapshot
    const containerSandbox = snap?.containerSandbox
    return {
      supported: snap?.containerSandboxSupported === true,
      telemetrySupported: snap?.sandboxTelemetryAndRebuildSupported === true,
      connection: store.connection,
      setWorkspace: store.setWorkspace,
      repository: store.workspace.repositories.find((item) => item.id === task.repositoryId),
      defaults: snap?.defaults,
      status: containerSandbox,
      thread: containerSandbox?.threads.find((item) => item.taskId === task.id),
    }
  })
  const [stats, setStats] = useState<ContainerSandboxStats | null>(null)
  const [log, setLog] = useState<ContainerSandboxBuildLog | null>(null)
  const [busyAction, setBusyAction] = useState<'stats' | 'log' | 'rebuild' | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)

  if (!supported) return null
  const projectDefault = resolveScopedSettings(defaults, repository).taskDefaults?.containerSandbox
  const editable = canChangeTaskCheckout(task)
  const sandbox = taskContainerSandbox(task, defaults, repository)
  const enabled = containerSandboxEnabled(sandbox)
  const detail = [
    thread?.detail,
    sandbox?.network === 'none' ? uiText(sandboxNetworkWarning) : '',
    enabled && status && !status.available ? status.message : '',
  ]
    .filter(Boolean)
    .join('\n')

  const refreshStats = async () => {
    if (!connection || !telemetrySupported) return
    setBusyAction('stats')
    setActionNotice(null)
    try {
      const client = createRuntimeClient(connection)
      const next = await client.request(
        '/api/sandbox/stats',
        { taskId: task.id },
        containerSandboxStatsSchema,
      )
      setStats(next)
    } catch (cause) {
      setActionNotice(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction(null)
    }
  }

  const loadLog = async () => {
    if (!connection || !telemetrySupported) return
    setBusyAction('log')
    setActionNotice(null)
    try {
      const client = createRuntimeClient(connection)
      const next = await client.request(
        '/api/sandbox/logs',
        { taskId: task.id },
        containerSandboxBuildLogSchema,
      )
      setLog(next)
      if (!next.available) setActionNotice(uiText('No sandbox build or setup log recorded yet.'))
    } catch (cause) {
      setActionNotice(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction(null)
    }
  }

  const rebuildContainer = async () => {
    if (!connection || !telemetrySupported) return
    setBusyAction('rebuild')
    setActionNotice(null)
    try {
      const client = createRuntimeClient(connection)
      const next = await client.request(
        '/api/sandbox/rebuild',
        { taskId: task.id },
        containerSandboxRebuildResultSchema,
      )
      setActionNotice(next.detail)
      if (next.rebuilt) setStats(null)
    } catch (cause) {
      setActionNotice(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyAction(null)
    }
  }

  if (!editable) {
    if (!enabled) return null
    const badgeContent = (
      <span
        className={`inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-micro ${thread?.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
        data-sandbox-state={thread?.state ?? 'stopped'}
      >
        <Box className="size-3" aria-hidden="true" />
        {uiText('Sandbox')}
        {thread && thread.state !== 'running' ? ` · ${uiText(thread.state)}` : ''}
        {sandbox?.network === 'none' ? ` · ${uiText('no network')}` : ''}
      </span>
    )
    if (!telemetrySupported || !connection) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>{badgeContent}</TooltipTrigger>
          <TooltipContent>
            {detail || uiText('This thread runs in a Mise container sandbox.')}
          </TooltipContent>
        </Tooltip>
      )
    }
    return (
      <DropdownMenu.Root
        onOpenChange={(open) => {
          if (open) void refreshStats()
        }}
      >
        <DropdownMenu.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            className={`h-6 gap-1.5 px-2 text-micro font-normal ${thread?.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
            aria-label={uiText('Inspect container sandbox')}
            data-sandbox-state={thread?.state ?? 'stopped'}
          >
            <Box className="size-3" aria-hidden="true" />
            {uiText('Sandbox')}
            {thread && thread.state !== 'running' ? ` · ${uiText(thread.state)}` : ''}
            {sandbox?.network === 'none' ? ` · ${uiText('no network')}` : ''}
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          className="studio-menu-surface z-50 max-h-[var(--available-height)] w-96 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="font-medium text-foreground">{uiText('Container sandbox')}</span>
            <span className="text-micro text-muted-foreground">
              {thread?.state ? uiText(thread.state) : uiText('stopped')}
            </span>
          </div>
          {stats?.running ? (
            <div className="mb-2 grid grid-cols-2 gap-1.5 rounded-md border border-border-hairline bg-surface-l2 p-2 text-micro">
              <div>
                <span className="text-muted-foreground">{uiText('CPU')}: </span>
                <span className="font-mono">
                  {stats.cpuPercent !== undefined ? `${stats.cpuPercent.toFixed(1)}%` : 'n/a'}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">{uiText('Memory')}: </span>
                <span className="font-mono">{stats.memoryUsage ?? 'n/a'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">{uiText('PIDs')}: </span>
                <span className="font-mono">{stats.pids ?? 'n/a'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">{uiText('Disk I/O')}: </span>
                <span className="font-mono">{stats.blockIo ?? 'n/a'}</span>
              </div>
            </div>
          ) : (
            <p className="mb-2 text-micro text-muted-foreground">
              {busyAction === 'stats'
                ? uiText('Sampling container stats…')
                : (stats?.error ?? uiText('Container is currently idle or stopped.'))}
            </p>
          )}
          {detail && (
            <p className="mb-2 whitespace-pre-line text-micro text-muted-foreground">{detail}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void refreshStats()}
            >
              <Activity className="mr-1 size-3" />
              {uiText('Refresh stats')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void loadLog()}
            >
              <FileText className="mr-1 size-3" />
              {uiText('Build log')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void rebuildContainer()}
            >
              <RefreshCw className="mr-1 size-3" />
              {uiText('Rebuild container')}
            </Button>
          </div>
          {actionNotice && (
            <p role="status" className="mt-2 text-micro text-muted-foreground">
              {actionNotice}
            </p>
          )}
          {log?.available && (
            <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-border-hairline bg-surface-l1 p-2 font-mono text-micro leading-relaxed text-foreground">
              {log.content}
            </pre>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    )
  }
  const choose = (mode: ContainerSandbox['mode']) =>
    setWorkspace((current) =>
      updateTask(current, task.id, (draft) =>
        canChangeTaskCheckout(draft)
          ? {
              ...draft,
              containerSandbox: {
                ...(draft.containerSandbox ?? projectDefault ?? { mode: 'off' }),
                mode,
              },
            }
          : draft,
      ),
    )
  return (
    <DropdownMenu.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenu.Trigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="h-6 gap-1.5 px-2 text-micro font-normal"
              aria-label={uiText('Container sandbox')}
              data-sandbox-trigger=""
              data-value={enabled ? 'mise' : 'off'}
              disabled={disabled}
            >
              {enabled ? <Box className="size-3" /> : <Monitor className="size-3" />}
              {enabled ? uiText('Sandbox') : uiText('Host')}
              <ChevronDown className="size-3" />
            </Button>
          </DropdownMenu.Trigger>
        </TooltipTrigger>
        <TooltipContent>
          {detail || uiText('Choose whether this thread runs on host or in a sandbox')}
        </TooltipContent>
      </Tooltip>
      <DropdownMenu.Content
        side="top"
        align="start"
        sideOffset={8}
        className="studio-menu-surface z-50 max-h-[var(--available-height)] w-80 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1.5"
      >
        <DropdownMenu.RadioGroup
          value={enabled ? 'mise' : 'off'}
          onValueChange={(value) => choose(value === 'mise' ? 'mise' : 'off')}
        >
          {(
            [
              ['off', 'Host', 'The agent runs on this computer with your user account.'],
              [
                'mise',
                'Mise sandbox',
                'The agent, its commands and its terminals run in a container. Only this checkout and the harness login are mounted.',
              ],
            ] as const
          ).map(([value, label, description]) => (
            <DropdownMenu.RadioItem
              key={value}
              value={value}
              data-value={value}
              className="flex cursor-default items-start gap-3 rounded-md px-3 py-2 text-xs outline-none focus:bg-accent data-[checked]:bg-accent"
            >
              {value === 'mise' ? (
                <Box className="mt-0.5 size-4 shrink-0" />
              ) : (
                <Monitor className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="space-y-1">
                <span className="block font-medium">{uiText(label)}</span>
                <span className="block text-micro leading-relaxed text-muted-foreground">
                  {uiText(description)}
                </span>
              </span>
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.RadioGroup>
        {enabled && detail && (
          <p className="whitespace-pre-line px-3 py-2 text-micro text-muted-foreground">{detail}</p>
        )}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}
