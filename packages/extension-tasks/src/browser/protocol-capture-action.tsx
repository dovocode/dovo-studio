import { useState } from 'react'
import { Network } from 'lucide-react'
import {
  evaluateSafeProbeLease,
  type CompiledProtocolServer,
  type MeshwareChannel,
  type ProtocolKernel,
  type SafeProbeLease,
  type WireTraceEvent,
} from '@dovo/protocol'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  captureBrowserProtocolTraces,
  compileHostProtocol,
  issueSafeProbeLease,
  liftProtocolToMeshware,
  listCompiledProtocols,
  revokeSafeProbeLease,
  runActiveProtocolProbe,
  type FleetResult,
} from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FormField,
  IconButton,
  Input,
} from '@dovo/studio-ui'
import type { BrowserTabOwner } from './browser-tab-owner'

export function extractProtocolHost(url: string): string {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

/** Browser traces keep the port. Probe leases and probe traces use only the host name. */
export function protocolHosts(url: string): string[] {
  const host = extractProtocolHost(url)
  return host ? [...new Set([host, new URL(url).hostname.toLowerCase()])] : []
}

/** The active probe sends GET requests, so the lease must allow GET for this address now. */
export function canProbe(lease: SafeProbeLease, address: string, nowMs: number): boolean {
  const host = protocolHosts(address).at(-1)
  return !!host && evaluateSafeProbeLease(lease, { host, method: 'GET' }, nowMs).allowed
}

export function formatLiftedProtocolSummary(input: {
  channel: MeshwareChannel
  kernel: ProtocolKernel
}): string {
  return `${input.channel.name} (${input.channel.id}) using signed kernel ${input.kernel.id} (${input.kernel.byteSize} bytes)`
}

/** Capture the requests of a tab, probe its site read-only, and compile or share its protocol. */
export function ProtocolCaptureAction({
  owner,
  taskId,
  url,
  enabled,
}: {
  /** Traces, probes and compiled servers all belong to the computer of the tab. */
  owner: BrowserTabOwner
  taskId?: string
  url: string
  enabled: boolean
}) {
  const uiText = useInterfaceText()
  const { request, snapshot } = owner
  const client = { request, snapshot, uiText }
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [statusNote, setStatusNote] = useState('')
  const [servers, setServers] = useState<CompiledProtocolServer[]>([])
  const [leases, setLeases] = useState<SafeProbeLease[]>([])
  const [traces, setTraces] = useState<WireTraceEvent[]>([])
  const [liftedSummary, setLiftedSummary] = useState('')
  const [probeAddress, setProbeAddress] = useState('')

  const hosts = protocolHosts(url)
  const host = hosts[0] ?? ''
  const canLift = snapshot?.proofCarryingProtocolsSupported === true
  const canRunProbe = fleetFeatureAccess(snapshot, 'peer-sync', uiText).available

  const refresh = async () => {
    const results = await Promise.all(hosts.map((name) => listCompiledProtocols(client, name)))
    const ready = results.flatMap((result) => (result.status === 'ready' ? [result.data] : []))
    const unavailable = results.find((result) => result.status === 'unavailable')
    if (unavailable) setMessage(unavailable.message)
    setServers(ready[0]?.servers ?? [])
    setLeases(ready.flatMap((data) => data.leases))
    setTraces(ready.flatMap((data) => data.traces))
  }
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    setStatusNote('')
    try {
      await action()
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const change = <T,>(
    request: () => Promise<FleetResult<T>>,
    describe?: (data: T) => string,
  ): Promise<void> =>
    run(async () => {
      const result = await request()
      if (result.status === 'unavailable') {
        setMessage(result.message)
        return
      }
      if (describe) setStatusNote(describe(result.data))
      await refresh()
    })

  const handleOpen = () => {
    setOpen(true)
    setProbeAddress(new URL(url).origin)
    void run(refresh)
  }
  const handleCaptureLiveTab = () =>
    change(
      () => captureBrowserProtocolTraces(client, host, { taskId, autoCompile: true }),
      ({ capturedCount }) =>
        capturedCount > 0
          ? uiText('Captured {value0} live requests from this tab.', {
              value0: String(capturedCount),
            })
          : uiText('No live requests recorded for this host yet. Interact with the page first.'),
    )
  const handleIssueLease = () =>
    change(() =>
      issueSafeProbeLease(client, hosts.at(-1) ?? host, { maxRequests: 30, durationMinutes: 15 }),
    )
  const handleProbe = (leaseId: string) =>
    change(
      () => runActiveProtocolProbe(client, leaseId, probeAddress.trim(), { autoCompile: true }),
      ({ probedCount, remainingBudget }) =>
        uiText('Probed {count} pages. {remaining} requests remain in this lease.', {
          count: probedCount,
          remaining: remainingBudget,
        }),
    )
  const handleLiftToMeshware = (serverId: string) => {
    setLiftedSummary('')
    return run(async () => {
      const result = await liftProtocolToMeshware(client, serverId)
      if (result.status === 'ready') setLiftedSummary(formatLiftedProtocolSummary(result.data))
      else setMessage(result.message)
    })
  }

  const activeLeases = leases.filter(
    (lease) => !lease.revokedAt && Date.parse(lease.expiresAt) > Date.now(),
  )
  const hostServers = servers.filter((server) => hosts.includes(server.host))
  const compileHost = hosts.find((name) => traces.some((trace) => trace.host === name))

  return (
    <>
      <IconButton
        type="button"
        label={uiText('API & protocol capture')}
        disabled={!enabled || !host}
        onClick={handleOpen}
      >
        <Network size={16} />
      </IconButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] max-w-xl flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{uiText('API & protocol capture')}</DialogTitle>
          <DialogDescription className="shrink-0">
            {uiText(
              'Compile observed browser traces into local MCP tools, SQLite schemas, and signed channels that you can share with peers. Active probes stay read-only and reversible.',
            )}
          </DialogDescription>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            {message && (
              <p role="alert" className="break-words text-sm text-destructive">
                {message}
              </p>
            )}

            {statusNote && (
              <p className="rounded-md border border-border-hairline bg-surface-inset/70 p-2 text-xs text-ink-primary">
                {statusNote}
              </p>
            )}

            {liftedSummary && (
              <p className="rounded-md border border-border-hairline bg-surface-inset/70 p-2 text-xs text-ink-primary">
                {uiText('Shared channel ready')}: {liftedSummary}
              </p>
            )}

            <div className="grid gap-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline p-2.5">
                <div>
                  <div className="font-medium text-ink-primary">{host || uiText('No host')}</div>
                  <div className="text-muted-foreground">
                    {traces.length} {uiText('captured traces')}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canLift && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !host}
                      onClick={() => void handleCaptureLiveTab()}
                    >
                      {uiText('Capture live tab')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !host}
                    onClick={() => void handleIssueLease()}
                  >
                    {uiText('Issue read-only probe lease')}
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || !compileHost}
                    onClick={() => {
                      if (compileHost) void change(() => compileHostProtocol(client, compileHost))
                    }}
                  >
                    {uiText('Compile local MCP')}
                  </Button>
                </div>
              </div>

              {activeLeases.length > 0 && (
                <div className="grid gap-1.5">
                  <div className="font-semibold text-ink-primary">
                    {uiText('Active probe leases')}
                  </div>
                  {canRunProbe && (
                    <>
                      <FormField label={uiText('Address to probe')}>
                        <Input
                          type="url"
                          value={probeAddress}
                          onChange={(event) => setProbeAddress(event.target.value)}
                        />
                      </FormField>
                      <p className="text-muted-foreground">
                        {uiText(
                          'The connected computer sends only GET requests to this address, without your sign-in. It stops when the lease budget is used.',
                        )}
                      </p>
                    </>
                  )}
                  {activeLeases.map((lease) => (
                    <div
                      key={lease.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline p-2"
                    >
                      <span className="min-w-0 break-all">
                        {lease.host} {lease.allowedMethods.join(', ')} ({lease.usedRequests}/
                        {lease.maxRequests})
                      </span>
                      <span className="flex flex-wrap gap-2">
                        {canRunProbe && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || !canProbe(lease, probeAddress, Date.now())}
                            onClick={() => void handleProbe(lease.id)}
                          >
                            {uiText('Run safe active probe')}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void change(() => revokeSafeProbeLease(client, lease.id))}
                        >
                          {uiText('Revoke')}
                        </Button>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {hostServers.map((server) => (
                <div
                  key={server.id}
                  className="grid gap-1.5 rounded-md border border-border-hairline p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-ink-primary">
                      {server.name} ({server.states.length} states, {server.transitions.length}{' '}
                      transitions)
                    </div>
                    {canLift && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleLiftToMeshware(server.id)}
                      >
                        {uiText('Share as peer channel')}
                      </Button>
                    )}
                  </div>
                  <div className="text-muted-foreground">{server.generatedMcpTools.join(', ')}</div>
                  <pre className="overflow-x-auto rounded bg-surface-inset/70 p-2 text-micro">
                    {server.sqliteExportDdl}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
