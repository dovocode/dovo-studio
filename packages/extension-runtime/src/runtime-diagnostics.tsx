import { DatabaseSpace } from './database-space'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Disclosure } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { Copy, Download } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  runtimeBackupResponseSchema,
  runtimeComputerName,
  runtimeDiagnosticsSchema,
  scrubSecretsFromText,
  type RuntimeDiagnostics,
  type RuntimeMemoryDiagnostics,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from './workspace-selector'
import { buildFleetCapabilityDriftMatrix, computeMemoryDelta } from './runtime-refinements'

function selectDiagnosticsWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connected: store.connected,
    connection: store.connection,
    snapshot: store.snapshot,
    runtimes: store.runtimes,
    policy: store.snapshot?.managedPolicy,
    databaseSpaceRecoverySupported: store.snapshot?.databaseSpaceRecoverySupported === true,
    runtimeTimingsSupported: store.snapshot?.runtimeTimingsSupported === true,
  }
}

function buildRedactedSupportBundle(input: {
  connected: boolean
  connection: WorkspaceContextValue['connection']
  snapshot: WorkspaceContextValue['snapshot']
  diagnostics: RuntimeDiagnostics | null
  recentClientErrorCount: number
}): string {
  const knownSecrets: string[] = []
  if (input.connection?.token) knownSecrets.push(input.connection.token)
  const payload = {
    generatedAt: new Date().toISOString(),
    client: {
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      platform: typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
      recentClientErrorCount: input.recentClientErrorCount,
    },
    runtime: {
      connected: input.connected,
      address: input.connection?.address ?? null,
      runtimeId: input.snapshot?.runtimeId ?? input.connection?.runtimeId ?? null,
      runtimeHost: input.snapshot?.runtimeHost ?? null,
      releaseVersion: input.snapshot?.releaseVersion ?? null,
      releaseDistribution: input.snapshot?.releaseDistribution ?? null,
      buildEnvironment: input.snapshot?.buildEnvironment ?? null,
      protocolVersion: input.snapshot?.protocolVersion ?? null,
    },
    diagnostics: input.diagnostics,
  }
  const serialized = JSON.stringify(payload, null, 2)
  const scrubbed = scrubSecretsFromText(serialized, knownSecrets)
  // Extra pass scrubbing any bearer tokens or device token fields.
  return scrubbed.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
}

export function RuntimeDiagnosticsPanel() {
  const uiText = useInterfaceText()

  const {
    request,
    connected,
    connection,
    snapshot,
    runtimes,
    policy,
    databaseSpaceRecoverySupported,
    runtimeTimingsSupported,
  } = useSelectedWorkspace(selectDiagnosticsWorkspace)
  const [status, setStatus] = useState<RuntimeDiagnostics | null>(null)
  const [previousMemory, setPreviousMemory] = useState<RuntimeMemoryDiagnostics | null>(null)
  const [liveMonitor, setLiveMonitor] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [copiedBundle, setCopiedBundle] = useState(false)
  const clientErrorCountRef = useRef(0)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const bump = () => {
      clientErrorCountRef.current += 1
    }
    window.addEventListener('error', bump)
    window.addEventListener('unhandledrejection', bump)
    return () => {
      window.removeEventListener('error', bump)
      window.removeEventListener('unhandledrejection', bump)
    }
  }, [])

  const applyDiagnostics = useCallback((next: RuntimeDiagnostics) => {
    setStatus((prev) => {
      if (prev?.memory) setPreviousMemory(prev.memory)
      return next
    })
  }, [])

  const memoryDelta = useMemo(
    () => computeMemoryDelta(previousMemory, status?.memory ?? null),
    [previousMemory, status?.memory],
  )

  const fleetMatrix = useMemo(
    () =>
      buildFleetCapabilityDriftMatrix(
        (runtimes ?? []).map((entry) => ({
          id: entry.profile.id,
          name: runtimeComputerName(entry),
          connected: entry.connected,
          snapshot: entry.snapshot,
        })),
      ),
    [runtimes],
  )
  const fleetDriftCount = fleetMatrix.filter((row) => row.hasDrift).length

  const copySupportBundle = () => {
    const bundle = buildRedactedSupportBundle({
      connected,
      connection,
      snapshot,
      diagnostics: status,
      recentClientErrorCount: clientErrorCountRef.current,
    })
    void copyTextToClipboard(bundle)
      .then(() => {
        setCopiedBundle(true)
        setTimeout(() => setCopiedBundle(false), 2000)
      })
      .catch(() => setError('Could not copy the support bundle to the clipboard.'))
  }
  const downloadSupportBundle = () => {
    const bundle = buildRedactedSupportBundle({
      connected,
      connection,
      snapshot,
      diagnostics: status,
      recentClientErrorCount: clientErrorCountRef.current,
    })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const blob = new Blob([bundle + '\n'], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `dovo-support-bundle-${stamp}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const refresh = useCallback(async () => {
    const result = await request('/api/runtime/diagnostics', {}, runtimeDiagnosticsSchema)
    applyDiagnostics(result)
  }, [request, applyDiagnostics])
  useEffect(() => {
    if (!connected) return
    let active = true
    void request('/api/runtime/diagnostics', {}, runtimeDiagnosticsSchema).then(
      (result) => {
        if (active) {
          applyDiagnostics(result)
          setError('')
        }
      },
      (cause) => {
        clientErrorCountRef.current += 1
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      active = false
    }
  }, [request, connected, applyDiagnostics])
  const backupActive = backingUp || !!status?.backups.active
  useEffect(() => {
    if (!connected || (!backupActive && !liveMonitor)) return
    let active = true
    let running = false
    const intervalMs = backupActive ? 2000 : 5000
    const timer = setInterval(() => {
      if (running || document.visibilityState === 'hidden') return
      running = true
      void request('/api/runtime/diagnostics', {}, runtimeDiagnosticsSchema)
        .then(
          (result) => {
            if (active) applyDiagnostics(result)
          },
          () => {
            clientErrorCountRef.current += 1
          },
        )
        .finally(() => {
          running = false
        })
    }, intervalMs)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [backupActive, liveMonitor, connected, request, applyDiagnostics])
  const run = async (backup: boolean) => {
    setBusy(true)
    setBackingUp(backup)
    setError('')
    try {
      if (backup) await request('/api/runtime/backup', {}, runtimeBackupResponseSchema)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
      setBackingUp(false)
    }
  }
  return (
    <article className="space-y-3 rounded-md border p-4 text-xs">
      {databaseSpaceRecoverySupported && <DatabaseSpace key={JSON.stringify(connection)} />}
      {policy && (
        <section
          aria-label="Managed runtime policy"
          className="space-y-2 rounded-md border bg-muted/30 p-3"
        >
          <p className="font-medium">Managed by {policy.organization}</p>
          <p className="break-all text-muted-foreground">
            Policy fingerprint: {policy.fingerprint}
          </p>
          <p>
            This computer enforces these rules for desktop, web, mobile and agents. Changes require
            an administrator and a runtime restart.
          </p>
          {policy.maxPermission && <p>Maximum access: {policy.maxPermission}.</p>}
          {policy.allowedClients && <p>Allowed clients: {policy.allowedClients.join(', ')}.</p>}
          {policy.allowedProviders && (
            <p>Allowed providers: {policy.allowedProviders.join(', ')}.</p>
          )}
          {!!policy.lockedSettings.length && (
            <p>Locked settings: {policy.lockedSettings.join(', ')}.</p>
          )}
          {!!policy.disabledCapabilities.length && (
            <p>Unavailable: {policy.disabledCapabilities.join(', ')}.</p>
          )}
          {Object.entries(policy.lockedProviderFields).map(([provider, fields]) => (
            <p key={provider}>
              Managed {provider} fields: {fields.join(', ')}.
            </p>
          ))}
          {policy.supportUrl && (
            <a className="underline" href={policy.supportUrl} target="_blank" rel="noreferrer">
              Contact your administrator
            </a>
          )}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Runtime readiness & recovery</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="gap-1"
            title="Copy a redacted diagnostics JSON bundle with tokens and secrets stripped"
            onClick={copySupportBundle}
          >
            <Copy aria-hidden="true" className="size-3" />
            {copiedBundle ? 'Copied bundle' : 'Copy support bundle'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1"
            title="Download a redacted diagnostics JSON bundle"
            onClick={downloadSupportBundle}
          >
            <Download aria-hidden="true" className="size-3" />
            Download bundle
          </Button>
          <Button
            size="sm"
            variant={liveMonitor ? 'default' : 'outline'}
            aria-pressed={liveMonitor}
            disabled={!connected}
            onClick={() => setLiveMonitor((value) => !value)}
          >
            {liveMonitor ? 'Live monitor: On (5s)' : 'Live monitor (5s)'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !connected}
            onClick={() => void run(false)}
          >
            {uiText('Refresh')}
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {status && (
        <>
          <p>
            {status.ready ? 'Ready' : 'Needs attention'} · Checked{' '}
            {new Date(status.checkedAt).toLocaleString()}
          </p>
          {status.warnings.map((warning) => (
            <p key={warning} className="text-status-warning">
              {warning}
            </p>
          ))}
          {status.replication && (
            <section aria-label="Replication health" className="space-y-2">
              <h3 className="font-medium">Replication</h3>
              {status.replication.map((channel) => (
                <div key={channel.channel}>
                  <p>
                    {channel.channel}:{' '}
                    {channel.error
                      ? uiText('Unavailable')
                      : channel.peers.some((peer) => peer.error)
                        ? 'Retrying'
                        : 'Ready'}{' '}
                    · Revision {channel.revision}
                  </p>
                  {channel.peers.map((peer, index) => (
                    <p key={index}>
                      {peer.name} · Last sync:{' '}
                      {peer.lastSuccess
                        ? new Date(peer.lastSuccess).toLocaleString()
                        : 'None since startup'}
                      {peer.error ? ` · ${peer.error}` : ''}
                    </p>
                  ))}
                </div>
              ))}
              <p className="text-muted-foreground">
                Paired computers retry sync automatically. For an unavailable channel, check storage
                and restart the runtime. Keep existing pairings and stored records.
              </p>
            </section>
          )}
          <dl className="space-y-1 break-all">
            <div>
              <dt className="inline font-medium">Database: </dt>
              <dd className="inline">{status.roots.database}</dd>
            </div>
            <div>
              <dt className="inline font-medium">New worktrees: </dt>
              <dd className="inline">
                {status.roots.worktrees} ({status.roots.worktreesSource})
              </dd>
            </div>
          </dl>
          <p>
            {status.queues.queued} queued · {status.queues.paused} paused queues ·{' '}
            {status.queues.waitingQuestions} questions · {status.queues.waitingApprovals} approvals
          </p>
          {status.operations.map((operation) => (
            <p key={operation.taskId}>
              {operation.title}: {operation.state} · {Math.floor(operation.durationMs / 60_000)} min
            </p>
          ))}
          <p>
            Last thread scheduler tick: {status.schedulers.tasks.lastSuccess ?? uiText('None')} ·
            Automation tick: {status.schedulers.jobs.lastSuccess ?? uiText('None')}
          </p>
          {status.memory && (
            <RuntimeMemory
              memory={status.memory}
              timings={runtimeTimingsSupported}
              delta={memoryDelta}
            />
          )}
          {fleetMatrix.length > 0 && (
            <Disclosure
              className="space-y-2"
              title={
                <span className="inline-flex items-center gap-2">
                  <span>Fleet capability drift matrix</span>
                  <span
                    className={`inline-flex h-4.5 items-center rounded-full border px-1.5 text-micro font-normal ${fleetDriftCount > 0 ? 'border-transparent bg-secondary text-secondary-foreground' : 'border-border-default text-muted-foreground'}`}
                  >
                    {fleetDriftCount > 0 ? `${fleetDriftCount} drifted` : 'In sync'}
                  </span>
                </span>
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-hairline text-muted-foreground">
                      <th className="py-1 pr-3 font-medium">Capability</th>
                      {fleetMatrix[0]!.values.map((host) => (
                        <th key={host.id} className="px-2 py-1 font-medium">
                          {host.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-hairline">
                    {fleetMatrix.map((row) => (
                      <tr key={row.key} className={row.hasDrift ? 'bg-status-warning/5' : ''}>
                        <td className="py-1 pr-3 font-medium">{row.label}</td>
                        {row.values.map((cell) => (
                          <td
                            key={cell.id}
                            className={`px-2 py-1 ${cell.supported ? 'text-status-success' : 'text-muted-foreground'}`}
                          >
                            {cell.supported ? 'Yes' : 'No'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Disclosure>
          )}
          {status.internet && (
            <Disclosure className="space-y-2" title={<>Internet connection diagnostics</>}>
              <p>
                Signaling: {status.internet.signaling.online} /{' '}
                {status.internet.signaling.configured} online
                {' · '}
                {status.internet.signaling.reconnecting} reconnecting
                {' · '}
                {status.internet.active} active connections
              </p>
              {status.internet.signaling.lastError && (
                <p className="text-status-warning">{status.internet.signaling.lastError}</p>
              )}
              {!status.internet.recent.length && (
                <p className="text-muted-foreground">
                  No WebRTC connections observed since this runtime started. Connect a paired phone
                  over the internet to check its route.
                </p>
              )}
              {status.internet.recent.map((peer, index) => (
                <div key={`${peer.startedAt}-${index}`} className="space-y-1 rounded border p-2">
                  <p>
                    {new Date(peer.startedAt).toLocaleTimeString()} · {peer.state} ·{' '}
                    {peer.route === 'direct'
                      ? 'Direct'
                      : peer.route === 'relay'
                        ? 'TURN relay'
                        : 'Route not established'}
                    {peer.roundTripMs !== null ? ` · ${peer.roundTripMs} ms` : ''}
                  </p>
                  {(peer.answerMs != null || peer.setupMs != null) && (
                    <p>
                      {peer.trickle ? 'Trickle ICE' : 'Complete SDP'}
                      {peer.answerMs != null ? ` · Answer ${peer.answerMs} ms` : ''}
                      {peer.setupMs != null ? ` · Ready ${peer.setupMs} ms` : ''}
                    </p>
                  )}
                  <p>
                    Computer candidates: {peer.localCandidates.host} local ·{' '}
                    {peer.localCandidates.srflx} STUN · {peer.localCandidates.relay} TURN. Phone
                    candidates: {peer.remoteCandidates.host} local · {peer.remoteCandidates.srflx}{' '}
                    STUN · {peer.remoteCandidates.relay} TURN.
                  </p>
                  <p>
                    Relay policy: {peer.relay}. Candidate counts show gathered routes; the selected
                    route above shows traffic.
                  </p>
                  {peer.error && <p className="text-status-warning">{peer.error}</p>}
                </div>
              ))}
              <p className="text-muted-foreground">
                Keeps the latest 20 connection attempts in memory. Includes no ICE passwords, relay
                credentials, candidate addresses or raw SDP.
              </p>
            </Disclosure>
          )}
          <h3 className="font-medium">Database backups</h3>
          <p className="text-muted-foreground">
            Daily verified backups retain up to {status.backups.maxCount} copies within{' '}
            {(status.backups.maxBytes / 1024 / 1024).toFixed(0)} MB. The budget grows with the
            database. Includes conversation history, credentials and attachment data. Repository
            files need their own backup.
          </p>
          <Button
            size="sm"
            disabled={busy || !connected || status.backups.active}
            onClick={() => void run(true)}
          >
            {backupActive ? 'Backing up…' : 'Create backup now'}
          </Button>
          {status.backups.progress && <BackupProgress progress={status.backups.progress} />}
          {status.backups.entries.map((entry) => (
            <p key={entry.path} className="break-all">
              {new Date(entry.createdAt).toLocaleString()} · {(entry.size / 1024 / 1024).toFixed(1)}{' '}
              MB · {entry.path}
            </p>
          ))}
          <p className="text-muted-foreground">
            To restore, stop this runtime and its service, then use{' '}
            <code>dovo-server restore --backup &lt;path&gt;</code> on its computer. A pre-restore
            backup is kept. If history cannot load, use{' '}
            <code>dovo-server recovery-export --output &lt;new-directory&gt;</code> to preserve raw
            records for inspection.
          </p>
        </>
      )}
    </article>
  )
}

function BackupProgress({
  progress,
}: {
  progress: NonNullable<RuntimeDiagnostics['backups']['progress']>
}) {
  const uiText = useInterfaceText()
  const labels = {
    preparing: uiText('Preparing backup'),
    copying: uiText('Copying database pages'),
    verifying: uiText('Verifying backup'),
    publishing: uiText('Saving backup'),
  }
  return (
    <div className="space-y-1 text-muted-foreground">
      <p>
        {labels[progress.phase]} · {new Date(progress.startedAt).toLocaleTimeString()}
      </p>
      {progress.phase === 'copying' && !!progress.totalPages && (
        <progress
          aria-label={labels.copying}
          className="w-full"
          value={progress.copiedPages}
          max={progress.totalPages}
        />
      )}
    </div>
  )
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`
function RuntimeMemory({
  memory,
  timings,
  delta,
}: {
  memory: RuntimeMemoryDiagnostics
  timings: boolean
  delta: { rssDeltaMb: number; heapDeltaMb: number; eventLoopDeltaPct: number | null } | null
}) {
  const fmtDelta = (val: number, unit: string) => `${val > 0 ? '+' : ''}${val} ${unit}`
  return (
    <Disclosure className="space-y-2" title={<>Runtime memory</>}>
      <p>
        Runtime: {megabytes(memory.rssBytes)} resident
        {delta ? ` (${fmtDelta(delta.rssDeltaMb, 'MB')})` : ''} · JavaScript heap{' '}
        {megabytes(memory.heapUsedBytes)} of {megabytes(memory.heapLimitBytes)}
        {delta ? ` (${fmtDelta(delta.heapDeltaMb, 'MB')})` : ''}
      </p>
      {memory.externalBytes !== undefined && (
        <p>
          External memory: {megabytes(memory.externalBytes)}
          {memory.arrayBufferBytes !== undefined &&
            `, including ${megabytes(memory.arrayBufferBytes)} of buffers`}
        </p>
      )}
      {memory.gc && (
        <p>
          Garbage collection: {memory.gc.collections} collections ·{' '}
          {Math.round(memory.gc.durationMs)} ms since monitoring started
        </p>
      )}
      {memory.eventLoopUtilization !== undefined && (
        <p>
          Event loop active: {Math.round(memory.eventLoopUtilization * 100)}% since monitoring
          started
          {delta?.eventLoopDeltaPct !== null && delta?.eventLoopDeltaPct !== undefined
            ? ` (${delta.eventLoopDeltaPct > 0 ? '+' : ''}${delta.eventLoopDeltaPct}% since last tick)`
            : ''}
        </p>
      )}
      {timings &&
        (
          [
            ['Monitoring timer delay', memory.timerDelay],
            ['Notification preparation before delivery', memory.notificationPreparation],
          ] as const
        ).map(
          ([label, stats]) =>
            stats && (
              <p key={label}>
                {label} · {stats.count} samples · p95 {stats.p95Ms} ms · p99 {stats.p99Ms} ms · peak{' '}
                {stats.maxMs} ms
              </p>
            ),
        )}
      <p>
        {memory.children
          ? `Agents, terminals and tools started by the runtime: ${memory.children.processes} processes · ${megabytes(memory.children.rssBytes)} resident${memory.children.truncated ? ' (partial)' : ''}. Shared memory is counted once per process.`
          : 'Memory of processes started by the runtime is not available on this computer.'}
      </p>
      {memory.spikes.map((spike) => (
        <div key={spike.at} className="space-y-1 rounded border p-2">
          <p className="text-status-warning">
            {new Date(spike.at).toLocaleString()} · Heap grew {megabytes(spike.growthBytes)} to{' '}
            {megabytes(spike.heapUsedBytes)}
            {spike.externalGrowthBytes
              ? ` · external grew ${megabytes(spike.externalGrowthBytes)}`
              : ''}{' '}
            · {spike.concurrentOperations} operations running
          </p>
          <p>
            Suspects:{' '}
            {spike.suspects
              .map(
                (suspect) =>
                  `${suspect.name} +${megabytes(suspect.heapGrowthBytes)}${suspect.running ? ' (running)' : ''}`,
              )
              .join(', ') || 'none recorded'}
          </p>
        </div>
      ))}
      {memory.recent.length > 0 && <h3 className="font-medium">Recent expensive operations</h3>}
      {memory.recent.map((operation, index) => (
        <p key={`${operation.endedAt}-${index}`}>
          {new Date(operation.endedAt).toLocaleTimeString()} · {operation.name} ·{' '}
          {operation.durationMs} ms · heap {operation.heapGrowthBytes >= 0 ? '+' : ''}
          {megabytes(operation.heapGrowthBytes)}
        </p>
      ))}
      <p className="text-muted-foreground">
        Heap growth includes concurrent work and garbage collection, so suspects are leads, not
        proof. Keeps the latest 32 operations and 5 spikes in memory.
      </p>
    </Disclosure>
  )
}
