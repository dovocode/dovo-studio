import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, RefreshCw, Timer } from 'lucide-react'
import { SCRATCH_PROJECT_ID, type dashboardReadResultSchema } from '@dovo/protocol'
import {
  dashboardDataRows,
  studioReadingKey,
  useConfirmation,
  useStudioDataSource,
  useStudioSourcePolicy,
  useWorkspace,
  type StudioReadingOwner,
  type StudioReadingSource,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { DataView } from './data-view'

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`
  return value
}

export function serializeDashboardCsv(value: unknown): string {
  const { columns, rows } = dashboardDataRows(value)
  const header = columns.map(escapeCsvCell).join(',')
  const body = rows.map((row) => row.map(escapeCsvCell).join(','))
  return [header, ...body].join('\n')
}

function downloadCsvFile(title: string, csv: string) {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'dashboard-tile'
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${slug}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type Props = {
  source: StudioReadingSource
  owner: StudioReadingOwner
  revision?: number
  refreshTick?: number
  livePaused?: boolean
  read: (automatic?: boolean) => Promise<typeof dashboardReadResultSchema.Type>
  onData?: (value: unknown) => void
}

export function DataSource(props: Props) {
  const { connection, activeRuntimeId, snapshot, workspace } = useWorkspace()
  const { owner, source } = props
  const project =
    source.kind === 'cli'
      ? workspace.repositories.find((entry) => entry.id === source.repositoryId)
      : undefined
  const identity = studioReadingKey(
    connection,
    snapshot?.runtimeId ?? activeRuntimeId,
    owner,
    source,
    project?.path,
  )
  const seconds = 'refreshSeconds' in source ? source.refreshSeconds : undefined
  return (
    <DataSourceView
      key={JSON.stringify([identity, seconds])}
      {...props}
      identity={identity}
      projectName={project?.name}
    />
  )
}

function DataSourceView({
  source,
  owner,
  revision,
  refreshTick = 0,
  livePaused = false,
  read,
  onData,
  identity,
  projectName,
}: Props & { identity: string; projectName?: string }) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(identity)
  const { connected, snapshot, request } = useWorkspace()
  const seconds = 'refreshSeconds' in source ? source.refreshSeconds : undefined
  // Existing HTTP tiles continue to work with runtimes that predate structured sources.
  const supported =
    source.kind === 'mcp' ||
    (source.kind === 'api' && seconds === undefined && !source.panels) ||
    snapshot?.studioDataSourcesSupported === true
  const { host, visible, canRead } = useVisibleStudioSource(source.kind === 'api')
  const policy = useStudioSourcePolicy(
    request,
    connected && !!snapshot?.studioSourcePoliciesSupported,
    owner,
    revision,
    source.id,
  )
  const autoLoad = !!policy.policy?.autoLoad && !livePaused
  const state = useStudioDataSource(
    identity,
    source,
    connected && supported && visible && !livePaused,
    read,
    onData,
    canRead,
    autoLoad,
  )
  const lastRefreshTick = useRef(refreshTick)
  useEffect(() => {
    if (refreshTick === lastRefreshTick.current) return
    lastRefreshTick.current = refreshTick
    if (supported && connected && source.kind !== 'cli') {
      void state.refresh()
    }
  }, [refreshTick, supported, connected, source.kind, state])
  const project =
    source.kind === 'cli'
      ? (projectName ??
        (source.repositoryId === SCRATCH_PROJECT_ID ? 'No Project' : source.repositoryId))
      : undefined
  const detail =
    source.kind === 'cli'
      ? source.command
      : source.kind === 'api'
        ? source.url
        : `${source.server} · ${source.tool}`
  return (
    <div ref={host} className="min-w-0 space-y-2.5 text-sm">
      {onData && <p className="text-xs font-medium text-ink-primary">{source.title}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-micro text-ink-tertiary">
        {project && (
          <span className="rounded-[var(--radius-sm)] border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-medium text-ink-secondary">
            {project}
          </span>
        )}
        <span className="min-w-0 truncate font-mono text-micro text-ink-tertiary" title={detail}>
          {detail}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 gap-1.5 rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs hover:bg-control-hover"
          disabled={!supported || !connected || state.busy}
          onClick={async () => {
            if (
              source.kind !== 'cli' ||
              (await confirm({
                title: uiText('Run this command?'),
                description: uiText('Run this command in {project}?', { project: project ?? '' }),
                details: detail,
                confirmLabel: uiText('Run command'),
              }))
            )
              void state.refresh()
          }}
        >
          <RefreshCw
            className={`size-3 shrink-0 ${state.busy ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {state.busy
            ? uiText('Reading…')
            : source.kind === 'cli'
              ? uiText('Run command')
              : uiText('Refresh data')}
        </Button>
        {policy.policy && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-[var(--radius-control)] border-border-default bg-surface-l2/60 px-2.5 text-xs hover:bg-control-hover"
            aria-pressed={autoLoad}
            disabled={policy.saving}
            onClick={async () => {
              if (autoLoad) void policy.save({ access: 'off', autoLoad: false })
              else if (
                source.kind !== 'cli' ||
                (await confirm({
                  title: uiText('Enable automatic loading for this command?'),
                  description: seconds
                    ? uiText('Refresh every {seconds} seconds while open', { seconds })
                    : uiText('This command runs automatically when you open this view.'),
                  details: `${project}\n${detail}`,
                  confirmLabel: uiText('Load on open'),
                }))
              )
                void policy.save({ access: 'persistent', autoLoad: true })
            }}
          >
            {uiText(autoLoad ? 'Disable load on open' : 'Load on open')}
          </Button>
        )}
        {seconds !== undefined && !autoLoad && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 rounded-[var(--radius-control)] border-border-default bg-surface-l2/60 px-2.5 text-xs hover:bg-control-hover"
            disabled={!state.running && (!supported || !connected || state.busy)}
            onClick={async () => {
              if (state.running) state.stop()
              else if (
                source.kind === 'api' ||
                (await confirm({
                  title: uiText('Start automatic refresh?'),
                  description: uiText(
                    'Run this command in {project} every {seconds} seconds while this tile is open?',
                    { project: project ?? '', seconds },
                  ),
                  details: detail,
                  confirmLabel: uiText('Start auto refresh'),
                }))
              )
                state.start()
            }}
          >
            <Timer className="size-3 shrink-0" aria-hidden="true" />
            {state.running
              ? uiText('Stop auto refresh')
              : uiText('Start auto refresh ({seconds}s)', { seconds })}
          </Button>
        )}
        {state.data && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 rounded-[var(--radius-control)] px-2 text-xs text-ink-secondary hover:text-ink-primary"
            onClick={() => downloadCsvFile(source.title, serializeDashboardCsv(state.data!.data))}
          >
            <Download className="size-3 shrink-0" aria-hidden="true" />
            {uiText('Export CSV')}
          </Button>
        )}
        {state.data && (
          <time
            className="ml-auto text-micro tabular-nums text-ink-tertiary"
            dateTime={new Date(state.data.updatedAt).toISOString()}
          >
            {uiText(state.stale ? 'Last result {time} · stale' : 'Updated {time}', {
              time: new Date(state.data.updatedAt).toLocaleTimeString(),
            })}
          </time>
        )}
        {!supported && (
          <span className="text-xs text-status-warning">
            Update the paired computer to use these data displays.
          </span>
        )}
        {!connected && <span className="text-xs text-status-warning">Computer offline</span>}
      </div>
      {(state.error || policy.error) && (
        <p
          role="alert"
          className="rounded-[var(--radius-control)] border border-status-error/25 bg-status-error/10 px-2.5 py-1.5 text-xs text-status-error"
        >
          {state.error || policy.error}
        </p>
      )}
      {!onData && state.data && (
        <DataView value={state.data.data} chart={source.chart} panels={source.panels} />
      )}
    </div>
  )
}

export function useVisibleStudioSource(requireFocus = false) {
  const host = useRef<HTMLDivElement>(null)
  const disclosures = useRef<HTMLDetailsElement[]>([])
  const canRead = useCallback(
    () =>
      !document.hidden &&
      (!requireFocus || document.hasFocus()) &&
      disclosures.current.every((node) => node.open),
    [requireFocus],
  )
  const [visible, setVisible] = useState(false)
  useLayoutEffect(() => {
    const ancestors: HTMLDetailsElement[] = []
    for (let node = host.current?.parentElement; node; node = node.parentElement)
      if (node instanceof HTMLDetailsElement) ancestors.push(node)
    disclosures.current = ancestors
    const update = () => setVisible(canRead())
    const observer = new MutationObserver(update)
    for (const node of ancestors)
      observer.observe(node, { attributes: true, attributeFilter: ['open'] })
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    update()
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
    }
  }, [canRead])
  return { host, visible, canRead }
}
