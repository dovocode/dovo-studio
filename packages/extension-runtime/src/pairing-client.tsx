import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Disclosure } from '@dovo/studio-ui'
import { LinuxSetupGuide } from './linux-setup-guide'
import { SavedActions } from './saved-actions'
import {
  connectionProgress,
  activeRuntimeStreamRoute,
  selectedRuntimeRoute,
  runtimeRouteLabel,
  runtimeRouteVersion,
  subscribeRuntimeRoutes,
  runtimeReachability,
  runtimeConnectionMap,
  workspaceRecoveriesSchema,
  type WorkspaceRecovery,
  type RuntimeConnection,
  runtimeSyncStatus,
  retryRuntimeSync,
  sameRuntimeConnection,
  PAIRING_PROTOCOL_VERSION,
  pairingAddress,
  summarizeMissingCapabilities,
  lanDiscoveryResultSchema,
  type LanDiscoveredRuntime,
} from '@dovo/protocol'
import { ComputerUpdates } from './computer-updates'
import { describeRecoveredEdit } from './recovered-edit'
import { RecoveredEditDetails } from './recovered-edit-details'
import { Effect, Schema } from 'effect'
import { runtimeRequestEffect } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { RuntimeProfile, WorkspaceContextValue } from '@dovo/studio-core'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  Plus,
  Circle,
  ChevronDown,
  ArrowRight,
  Pin,
  PinOff,
  Lock,
  Radar,
  Activity,
} from 'lucide-react'
import { QuickUnlockDialog } from './locked-use/quick-unlock-dialog'
import {
  isRuntimePinned,
  orderRuntimeOverviews,
  togglePinnedRuntime,
  usePinnedRuntimeOverrides,
} from './runtime-pins'
import { responses, runtimeRequest, startPolling } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FormField,
  Input,
  DropdownMenu,
  cn,
} from '@dovo/studio-ui'
/** The recovered edits of one computer, while their dialog is open. */
type RecoveredEdits = {
  owner: RuntimeProfile
  edits: readonly WorkspaceRecovery[]
  nextCursor?: string
  warnings: readonly string[]
}

function recoveredEditTitle(edit: WorkspaceRecovery): string {
  const { record, fields } = describeRecoveredEdit(edit)
  return [record, fields.map((field) => field.label).join(', ')].filter(Boolean).join(' · ')
}
function classifyRuntimeTransport(connection: RuntimeConnection): {
  label: string
  tone: string
} {
  const route = selectedRuntimeRoute(connection)
  const routeText = runtimeRouteLabel(route).toLowerCase()
  if (
    routeText.includes('relay') ||
    routeText.includes('internet') ||
    routeText.includes('webrtc')
  ) {
    return { label: 'Relay / Internet', tone: 'bg-status-info/15 text-status-info' }
  }
  let parsed: URL | null = null
  try {
    parsed = new URL(connection.address)
  } catch {
    parsed = null
  }
  const host = (parsed?.hostname ?? '').toLowerCase()
  const protocol = parsed?.protocol ?? 'http:'
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
    return { label: 'Local', tone: 'bg-status-success/15 text-status-success' }
  }
  if (host.endsWith('.ts.net') || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) {
    return {
      label: protocol === 'https:' ? 'Tailscale HTTPS' : 'Tailscale HTTP',
      tone: 'bg-primary/15 text-primary',
    }
  }
  if (host.endsWith('.netbird.cloud') || host.endsWith('.netbird.selfhosted')) {
    return {
      label: protocol === 'https:' ? 'NetBird HTTPS' : 'NetBird HTTP',
      tone: 'bg-primary/15 text-primary',
    }
  }
  return {
    label: protocol === 'https:' ? 'LAN / VPN HTTPS' : 'LAN HTTP',
    tone: 'bg-muted text-foreground',
  }
}

function ConnectionRoutes({
  connection,
  profile,
  readRuntime,
}: {
  connection: RuntimeConnection
  profile: RuntimeProfile
  readRuntime: WorkspaceContextValue['readRuntime']
}) {
  const uiText = useInterfaceText()
  const stream = activeRuntimeStreamRoute(connection)
  const transport = classifyRuntimeTransport(connection)
  const [rttMs, setRttMs] = useState<number | null>(null)
  const [pinging, setPinging] = useState(false)
  const measureRtt = useCallback(async () => {
    if (pinging || !readRuntime) return
    setPinging(true)
    const started = performance.now()
    try {
      await readRuntime(profile, '/health', undefined, Schema.Unknown, 'GET')
      setRttMs(Math.max(1, Math.round(performance.now() - started)))
    } catch {
      setRttMs(null)
    } finally {
      setPinging(false)
    }
  }, [pinging, profile, readRuntime])
  useEffect(() => {
    if (!readRuntime) return
    let active = true
    const started = performance.now()
    void readRuntime(profile, '/health', undefined, Schema.Unknown, 'GET')
      .then(() => {
        if (active) setRttMs(Math.max(1, Math.round(performance.now() - started)))
      })
      .catch(() => {
        if (active) setRttMs(null)
      })
    return () => {
      active = false
    }
  }, [profile, readRuntime])
  return (
    <div className="space-y-1 break-words text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn('rounded px-1.5 py-0.5 text-micro font-medium', transport.tone)}>
          {transport.label}
        </span>
        <button
          type="button"
          onClick={() => void measureRtt()}
          disabled={pinging}
          title="Measure round-trip latency"
          className="inline-flex items-center gap-1 rounded border border-border-hairline px-1.5 py-0.5 font-mono text-micro tabular-nums text-muted-foreground hover:text-foreground"
        >
          <Activity aria-hidden="true" className="size-2.5" />
          {pinging ? '…' : rttMs !== null ? `${rttMs} ms` : 'Ping'}
        </button>
      </div>
      <p>
        {uiText('HTTP requests: {value0}', {
          value0: runtimeRouteLabel(selectedRuntimeRoute(connection)),
        })}
      </p>
      <p>
        {uiText('Live updates: {value0}', {
          value0: stream ? runtimeRouteLabel(stream) : uiText('HTTP polling'),
        })}
      </p>
    </div>
  )
}

type PairingClientSelection = {
  connect: WorkspaceContextValue['connect']
  cancelPairing: WorkspaceContextValue['cancelPairing']
  runtimeRegistry: WorkspaceContextValue['runtimeRegistry']
  runtimes: WorkspaceContextValue['runtimes']
  refreshRuntime: WorkspaceContextValue['refreshRuntime']
  readRuntime: WorkspaceContextValue['readRuntime']
  forgetRuntime: WorkspaceContextValue['forgetRuntime']
  retrySync: WorkspaceContextValue['retrySync']
  discardAndReload: WorkspaceContextValue['discardAndReload']
  pendingSync: WorkspaceContextValue['pendingSync']
  mutationStatus: WorkspaceContextValue['mutationStatus']
  discardMutations: WorkspaceContextValue['discardMutations']
  pendingCounts: number[]
  connectionMapKey: string
}

function samePairingClientSelection(
  left: PairingClientSelection,
  right: PairingClientSelection,
): boolean {
  if (
    left.connect !== right.connect ||
    left.cancelPairing !== right.cancelPairing ||
    left.runtimeRegistry !== right.runtimeRegistry ||
    left.refreshRuntime !== right.refreshRuntime ||
    left.readRuntime !== right.readRuntime ||
    left.forgetRuntime !== right.forgetRuntime ||
    left.retrySync !== right.retrySync ||
    left.discardAndReload !== right.discardAndReload ||
    left.pendingSync !== right.pendingSync ||
    left.mutationStatus !== right.mutationStatus ||
    left.discardMutations !== right.discardMutations ||
    left.connectionMapKey !== right.connectionMapKey
  )
    return false
  if (
    left.pendingCounts.length !== right.pendingCounts.length ||
    left.runtimes.length !== right.runtimes.length
  )
    return false
  for (let i = 0; i < left.pendingCounts.length; i++) {
    if (left.pendingCounts[i] !== right.pendingCounts[i]) return false
  }
  if (left.runtimes === right.runtimes) return true
  for (let i = 0; i < left.runtimes.length; i++) {
    const a = left.runtimes[i]!
    const b = right.runtimes[i]!
    if (
      a.profile !== b.profile ||
      a.connected !== b.connected ||
      a.unauthorized !== b.unauthorized ||
      a.lastSeen !== b.lastSeen ||
      a.error !== b.error ||
      Boolean(a.snapshot) !== Boolean(b.snapshot) ||
      a.snapshot?.runtimeIcon !== b.snapshot?.runtimeIcon ||
      a.snapshot?.owner !== b.snapshot?.owner ||
      a.snapshot?.runtimeId !== b.snapshot?.runtimeId ||
      a.snapshot?.runtimeHost !== b.snapshot?.runtimeHost ||
      a.snapshot?.desktopLockSummary !== b.snapshot?.desktopLockSummary ||
      a.snapshot?.cuaLockedUseSupported !== b.snapshot?.cuaLockedUseSupported ||
      a.snapshot?.lanDiscoverySupported !== b.snapshot?.lanDiscoverySupported ||
      (a.snapshot?.lockedUseChallenges?.length ?? 0) !==
        (b.snapshot?.lockedUseChallenges?.length ?? 0)
    )
      return false
  }
  return true
}

export function PairingClient({
  onManage,
  discovered,
}: {
  onManage: (profile: RuntimeProfile) => void
  discovered?: { address: string }
}) {
  const uiText = useInterfaceText()
  useSyncExternalStore(subscribeRuntimeRoutes, runtimeRouteVersion, runtimeRouteVersion)
  const pinOverrides = usePinnedRuntimeOverrides()

  const [showMap, setShowMap] = useApplicationState(false)
  const selectPairingClient = useCallback(
    (store: WorkspaceContextValue): PairingClientSelection => ({
      connect: store.connect,
      cancelPairing: store.cancelPairing,
      runtimeRegistry: store.runtimeRegistry,
      runtimes: store.runtimes,
      refreshRuntime: store.refreshRuntime,
      readRuntime: store.readRuntime,
      forgetRuntime: store.forgetRuntime,
      retrySync: store.retrySync,
      discardAndReload: store.discardAndReload,
      pendingSync: store.pendingSync,
      mutationStatus: store.mutationStatus,
      discardMutations: store.discardMutations,
      pendingCounts: store.runtimes.map((entry) => store.mutationStatus(entry.profile).pending),
      connectionMapKey: showMap ? JSON.stringify(runtimeConnectionMap(store.runtimes)) : '',
    }),
    [showMap],
  )
  const {
    connect,
    cancelPairing,
    runtimeRegistry,
    runtimes: rawRuntimes,
    refreshRuntime,
    readRuntime,
    forgetRuntime,
    retrySync,
    discardAndReload,
    pendingSync,
    mutationStatus,
    discardMutations,
  } = useSelectedWorkspace(selectPairingClient, samePairingClientSelection)
  const runtimes = orderRuntimeOverviews(rawRuntimes, pinOverrides)
  const [recovery, setRecovery] = useApplicationState<RecoveredEdits | null>(null)
  const [address, setAddress] = useApplicationState(''),
    [name, setName] = useApplicationState('My computer'),
    [code, setCode] = useApplicationState(''),
    [replaceId, setReplaceId] = useApplicationState<string | undefined>(undefined),
    [open, setOpen] = useApplicationState(false),
    [reloadOpen, setReloadOpen] = useApplicationState(false)
  const [pending, setPending] = useApplicationState<{
      id: string
      secret: string
      expiresAt: string
    } | null>(null),
    [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false)
  const lanDiscoveryHost = runtimes.find(
    (entry) => entry.connected && entry.snapshot?.lanDiscoverySupported === true,
  )
  const [lanScanning, setLanScanning] = useState(false)
  const [lanRuntimes, setLanRuntimes] = useState<LanDiscoveredRuntime[]>([])
  const [lanScanError, setLanScanError] = useState('')
  const [lanScanned, setLanScanned] = useState(false)
  const scanLan = useCallback(async () => {
    if (!lanDiscoveryHost || lanScanning) return
    setLanScanning(true)
    setLanScanError('')
    try {
      const res = await readRuntime(
        lanDiscoveryHost.profile,
        '/api/runtime/lan-discover',
        {},
        lanDiscoveryResultSchema,
      )
      setLanRuntimes(res.runtimes)
      setLanScanned(true)
    } catch (cause) {
      setLanScanError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLanScanning(false)
    }
  }, [lanDiscoveryHost, lanScanning, readRuntime])
  const lanDiscoveryHostId = lanDiscoveryHost?.profile.id
  const scannedOnOpen = useRef(new Set<string>())
  useEffect(() => {
    if (!open) scannedOnOpen.current.clear()
    else if (lanDiscoveryHostId && !lanScanning && !scannedOnOpen.current.has(lanDiscoveryHostId)) {
      scannedOnOpen.current.add(lanDiscoveryHostId)
      void scanLan()
    }
  }, [open, lanDiscoveryHostId, lanScanning, scanLan])
  useEffect(() => {
    if (discovered) {
      setAddress(discovered.address)
      setCode('')
      setReplaceId(undefined)
      setOpen(true)
    }
  }, [discovered])
  const [forgetTarget, setForgetTarget] = useApplicationState<RuntimeProfile | null>(null)
  const [discardTarget, setDiscardTarget] = useApplicationState<RuntimeProfile | null>(null)
  const [unlockTarget, setUnlockTarget] = useApplicationState<{
    profile: RuntimeProfile
    name: string
  } | null>(null)
  const generation = useRef(0)
  const pairingPhase = useRef<'waiting' | 'cancelled' | 'saving'>('waiting')
  const connectRef = useRef(connect)
  connectRef.current = connect
  const cancel = () => {
    if (busy || pairingPhase.current === 'saving') return
    if (pending) {
      pairingPhase.current = 'cancelled'
      setBusy(true)
      void cancelPairing(address, pending)
        .then(() => {
          setPending(null)
          setOpen(false)
          setError('')
        })
        .catch((cause: unknown) => {
          // Restore waiting so claim polling resumes if cancellation failed.
          if (pairingPhase.current === 'cancelled') pairingPhase.current = 'waiting'
          setError(cause instanceof Error ? cause.message : String(cause))
        })
        .finally(() => setBusy(false))
      return
    }
    generation.current++
    setPending(null)
    setOpen(false)
    setBusy(false)
    setError('')
  }
  useEffect(() => {
    if (!pending) return
    pairingPhase.current = 'waiting'
    let stopped = false
    const poll = Effect.gen(function* () {
      if (Date.parse(pending.expiresAt) <= Date.now()) {
        setError('This pairing request expired. Generate a new code on that computer.')
        setPending(null)
        return
      }
      if (pairingPhase.current !== 'waiting') return
      const result = yield* runtimeRequestEffect(
        null,
        address,
        '/api/pair/claim',
        {
          id: pending.id,
          secret: pending.secret,
        },
        responses.pairClaim,
      )
      if (stopped || pairingPhase.current !== 'waiting') return
      if (result.status === 'approved' && result.token) {
        pairingPhase.current = 'saving'
        setBusy(true)
        const token = result.token
        yield* Effect.tryPromise({
          try: () => connectRef.current({ address, token }, pending, replaceId),
          catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        }).pipe(
          Effect.uninterruptible,
          Effect.ensuring(
            Effect.sync(() => {
              if (!stopped) setBusy(false)
            }),
          ),
        )
        pairingPhase.current = 'waiting'
        if (!stopped) {
          setPending(null)
          setOpen(false)
          setCode('')
          setError('')
        }
      } else if (result.status === 'denied') {
        setError('The computer declined this device. Generate a new code to try again.')
        setPending(null)
      } else setError('')
    })
    const polling = startPolling(poll, {
      interval: 1500,
      onError: (error) => {
        if (pairingPhase.current === 'saving') pairingPhase.current = 'waiting'
        if (!stopped)
          setError(`Connection interrupted. Retrying until the code expires. ${error.message}`)
      },
    })
    const foreground = () => {
      if (document.visibilityState === 'visible') polling.refresh()
    }
    document.addEventListener('visibilitychange', foreground)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', foreground)
      void polling.stop()
    }
  }, [pending, address, replaceId])
  const act = async (work: () => Promise<void>) => {
    setError('')
    setBusy(true)
    try {
      await work()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  const loadOlderEdits = async (shown: RecoveredEdits) => {
    if (!shown.nextCursor) return
    const older = await readRuntime(
      shown.owner,
      '/api/workspace/recovered-edits?cursor=' + encodeURIComponent(shown.nextCursor),
      undefined,
      workspaceRecoveriesSchema,
      'GET',
    )
    // Closing the dialog or opening another computer replaces the edits this page belongs to.
    setRecovery((current) =>
      current === shown
        ? {
            ...shown,
            edits: [
              ...new Map([...shown.edits, ...older.edits].map((edit) => [edit.id, edit])).values(),
            ],
            nextCursor: older.nextCursor,
          }
        : current,
    )
  }
  const openNewConnection = () => {
    setError('')
    setReplaceId(undefined)
    setAddress('')
    setCode('')
    setOpen(true)
  }
  return (
    <section className="studio-settings-group space-y-4" aria-label="Your computers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight">Your computers</h2>
          <p className="mt-1 text-control leading-relaxed text-muted-foreground">
            Threads and projects from these computers appear in your workspace.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ComputerUpdates />
          <LinuxSetupGuide onConnect={openNewConnection} />
          <Button size="sm" onClick={openNewConnection}>
            <Plus size={14} className="mr-1.5" />
            Connect computer
          </Button>
        </div>
      </div>
      {!!runtimeRegistry.pendingPairings?.length && (
        <p role="status" className="text-xs text-muted-foreground">
          A connection is waiting to finish pairing. Keep the computer online; recovery retries when
          you return to this window.
        </p>
      )}
      {pendingSync && (
        <div className="space-y-3 border-y border-status-warning/30 py-4">
          <div>
            <h3 className="text-xs font-medium">Unsent changes</h3>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Edits for{' '}
              {runtimeRegistry.profiles.find((entry) => entry.id === runtimeRegistry.activeId)
                ?.name ?? 'this computer'}{' '}
              stay on this device until they sync. Saved edits resume automatically after
              reconnecting. Conflicting edits resolve automatically and remain available in
              Recovered edits.
            </p>
          </div>

          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void act(retrySync)}>
              Retry sync
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReloadOpen(true)}>
              Reload host workspace
            </Button>
          </div>
        </div>
      )}
      {!!runtimes.length && (
        <Button
          size="sm"
          variant="outline"
          aria-expanded={showMap}
          onClick={() => setShowMap(!showMap)}
        >
          {showMap ? 'Connection list' : 'Connection map'}
        </Button>
      )}
      {showMap && runtimes.length > 0 ? (
        <section aria-label="Connection map" className="space-y-3">
          <p className="text-xs font-medium">This Studio</p>
          <ul className="divide-y divide-border border-l pl-4">
            {runtimeConnectionMap(runtimes).map((computer, index) => (
              <li key={computer.profileId} className="space-y-2 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 text-xs">
                    <p className="font-medium">
                      {computer.name} · <span className="capitalize">{computer.status}</span>
                    </p>
                    <p className="break-words text-muted-foreground">
                      HTTP requests · {computer.http}
                    </p>
                    {computer.live && (
                      <p className="break-words text-muted-foreground">
                        Live updates · {computer.live}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onManage(runtimes[index]!.profile)}
                  >
                    {uiText('Manage')} {computer.name}
                  </Button>
                </div>
                {computer.links.length > 0 && (
                  <ul aria-label="Linked thread computers" className="space-y-2 border-l pl-3">
                    {computer.links.map((link) => (
                      <li key={link.id} className="flex items-center gap-2 text-xs">
                        <ArrowRight size={14} aria-hidden="true" />
                        <span>
                          {link.name} · {link.count}{' '}
                          {link.count === 1 ? 'linked thread' : 'linked threads'} ·{' '}
                          {link.reachable ? 'Reachable' : 'Last known link'}
                          {!link.paired && ' · Pair to interact'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <div className="divide-y divide-border/50">
          {runtimes.map((entry) => {
            const pinned = isRuntimePinned(entry.profile, pinOverrides)
            return (
              <div
                key={entry.profile.id}
                className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
              >
                <RuntimeIcon
                  icon={entry.snapshot?.runtimeIcon}
                  aria-hidden="true"
                  size={17}
                  className="mt-0.5 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 break-words font-medium">{entry.profile.name}</span>
                    {pinned && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-0.5 text-micro text-muted-foreground">
                        <Pin aria-hidden="true" size={10} />
                        {uiText('Pinned')}
                      </span>
                    )}
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 text-micro',
                        entry.connected ? 'text-status-success' : 'text-muted-foreground',
                      )}
                    >
                      <Circle aria-hidden="true" size={6} fill="currentColor" />
                      {entry.connected
                        ? runtimeSyncStatus(entry.profile.connection) === 'live'
                          ? 'Live'
                          : runtimeSyncStatus(entry.profile.connection)
                            ? 'Online · HTTP updates'
                            : uiText('Online')
                        : entry.unauthorized
                          ? 'Pairing expired'
                          : runtimeReachability(entry) === 'connecting'
                            ? uiText('Connecting…')
                            : uiText('Offline')}
                    </span>
                    {entry.connected && entry.snapshot?.desktopLockSummary?.state === 'locked' && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-status-warning/50 bg-status-warning/10 px-1.5 py-0.5 text-micro font-medium text-status-warning">
                        <Lock className="size-2.5" aria-hidden="true" />
                        {uiText('Locked')}
                      </span>
                    )}
                  </p>
                  {!entry.connected && (
                    <ol
                      aria-label="Connection stages"
                      className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
                    >
                      {connectionProgress(entry).map((step) => (
                        <li
                          key={step.label}
                          aria-current={
                            step.state === 'current' || step.state === 'failed' ? 'step' : undefined
                          }
                          className={cn(
                            'flex items-center gap-1 whitespace-nowrap',
                            step.state === 'failed'
                              ? 'text-status-error'
                              : step.state === 'current'
                                ? 'text-foreground'
                                : 'text-muted-foreground',
                          )}
                        >
                          <span aria-hidden="true">
                            {step.state === 'done'
                              ? '✓'
                              : step.state === 'failed'
                                ? '×'
                                : step.state === 'current'
                                  ? '◉'
                                  : '○'}
                          </span>
                          {step.label}
                          <span className="sr-only"> · {step.state}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  {entry.connected ? (
                    <>
                      <ConnectionRoutes
                        connection={entry.profile.connection}
                        profile={entry.profile}
                        readRuntime={readRuntime}
                      />
                      {(() => {
                        const summary = summarizeMissingCapabilities(
                          entry.snapshot,
                          entry.profile.name,
                        )
                        return summary.count > 0 ? (
                          <p className="mt-1 break-words text-xs text-status-warning">
                            {summary.headline}{' '}
                            {summary.missing
                              .slice(0, 3)
                              .map((item) => item.label)
                              .join(', ')}
                            {summary.count > 3 ? ` (+${summary.count - 3} more)` : ''}
                          </p>
                        ) : null
                      })()}
                    </>
                  ) : (
                    <p className="truncate text-xs text-muted-foreground">
                      {entry.profile.connection.address}
                    </p>
                  )}
                  {!entry.connected && entry.lastSeen && (
                    <p className="text-xs text-muted-foreground">
                      Last connected {new Date(entry.lastSeen).toLocaleString()}
                    </p>
                  )}
                  {!entry.connected && entry.error && (
                    <p className="break-words text-xs text-destructive">{entry.error}</p>
                  )}
                </div>
                <div className="col-start-2 flex items-center gap-1 sm:col-start-3 sm:row-start-1">
                  <SavedActions profile={entry.profile} connected={entry.connected} />
                  {entry.connected &&
                    (entry.snapshot?.desktopLockSummary?.platform === 'darwin' ||
                      entry.snapshot?.cuaLockedUseSupported) &&
                    (entry.snapshot?.desktopLockSummary?.state === 'locked' ||
                      (entry.snapshot?.lockedUseChallenges?.length ?? 0) > 0 ||
                      entry.snapshot?.crossMachineUnlockSupported) && (
                      <Button
                        size="sm"
                        variant={
                          entry.snapshot?.desktopLockSummary?.state === 'locked' ||
                          (entry.snapshot?.lockedUseChallenges?.length ?? 0) > 0
                            ? 'default'
                            : 'outline'
                        }
                        aria-label={`Unlock ${entry.profile.name}`}
                        disabled={busy}
                        onClick={() =>
                          setUnlockTarget({
                            profile: entry.profile,
                            name: entry.snapshot?.runtimeHost || entry.profile.name,
                          })
                        }
                      >
                        <Lock className="size-3.5" aria-hidden="true" />
                        {entry.snapshot?.desktopLockSummary?.state === 'locked' ||
                        (entry.snapshot?.lockedUseChallenges?.length ?? 0) > 0
                          ? uiText('Unlock')
                          : uiText('Remote unlock')}
                      </Button>
                    )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={
                      pinned ? `Unpin ${entry.profile.name}` : `Pin ${entry.profile.name}`
                    }
                    aria-pressed={pinned}
                    title={pinned ? 'Unpin favorite computer' : 'Pin favorite computer'}
                    disabled={busy}
                    onClick={() => void togglePinnedRuntime(runtimeRegistry, entry.profile.id)}
                  >
                    {pinned ? (
                      <PinOff className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Pin className="size-3.5" aria-hidden="true" />
                    )}
                    <span className="sr-only">{pinned ? 'Unpin' : 'Pin'}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Manage ${entry.profile.name}`}
                    disabled={busy}
                    onClick={() => onManage(entry.profile)}
                  >
                    {uiText('Manage')}
                  </Button>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`More actions for ${entry.profile.name}`}
                        title={`More actions for ${entry.profile.name}`}
                        disabled={busy}
                      >
                        {uiText('More')} <ChevronDown className="size-3" aria-hidden="true" />
                      </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content
                      align="end"
                      sideOffset={6}
                      className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
                    >
                      {!entry.snapshot?.owner && (
                        <DropdownMenu.Item
                          className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                          disabled={busy}
                          aria-label={`Update address for ${entry.profile.name}`}
                          onSelect={() => {
                            setReplaceId(entry.profile.id)
                            setAddress('')
                            setCode('')
                            setError('')
                            setOpen(true)
                          }}
                        >
                          Update address
                        </DropdownMenu.Item>
                      )}
                      {entry.connected && (
                        <DropdownMenu.Item
                          className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                          disabled={busy || !entry.connected}
                          onSelect={() =>
                            void act(async () => {
                              const value = await readRuntime(
                                entry.profile,
                                '/api/workspace/recovered-edits',
                                undefined,
                                workspaceRecoveriesSchema,
                                'GET',
                              )
                              setRecovery({
                                owner: entry.profile,
                                edits: value.edits,
                                nextCursor: value.nextCursor,
                                warnings: value.warnings ?? [],
                              })
                            })
                          }
                        >
                          Recovered edits
                        </DropdownMenu.Item>
                      )}
                      <DropdownMenu.Item
                        className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                        aria-label={`Reconnect ${entry.profile.name}`}
                        disabled={busy}
                        onSelect={() =>
                          void act(() => {
                            retryRuntimeSync(entry.profile.connection)
                            return refreshRuntime(entry.profile)
                          })
                        }
                      >
                        {uiText('Reconnect')}
                      </DropdownMenu.Item>
                      <DropdownMenu.Separator className="my-1 h-px bg-border" />
                      {mutationStatus(entry.profile).pending > 0 && (
                        <DropdownMenu.Item
                          className="cursor-default rounded px-3 py-2 text-xs text-destructive outline-none data-[highlighted]:bg-destructive/10 data-[disabled]:opacity-40"
                          disabled={busy}
                          onSelect={() => {
                            setError('')
                            setDiscardTarget(entry.profile)
                          }}
                        >
                          Discard saved actions ({mutationStatus(entry.profile).pending})
                        </DropdownMenu.Item>
                      )}
                      <DropdownMenu.Item
                        className="cursor-default rounded px-3 py-2 text-xs text-destructive outline-none data-[highlighted]:bg-destructive/10 data-[disabled]:opacity-40"
                        aria-label={`Forget ${entry.profile.name}`}
                        title="Remove this saved connection from this device"
                        disabled={busy}
                        onSelect={() => {
                          setError('')
                          setForgetTarget(entry.profile)
                        }}
                      >
                        Forget
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {!runtimes.length && (
        <p className="text-xs leading-5 text-muted-foreground">
          Connect a computer with its address and a pairing code. Local network, Tailscale, and
          NetBird addresses are supported.
        </p>
      )}
      {error && !open && !forgetTarget && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <QuickUnlockDialog
        open={unlockTarget !== null}
        onOpenChange={(value) => {
          if (!value) setUnlockTarget(null)
        }}
        profile={unlockTarget?.profile}
        computerName={unlockTarget?.name ?? ''}
      />
      <Dialog
        open={forgetTarget !== null}
        onOpenChange={(value) => {
          if (!value && !busy) setForgetTarget(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">
            {uiText('Forget {value0}?', { value0: forgetTarget?.name ?? '' })}
          </DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            <DialogDescription>
              {uiText(
                'Studio will remove this saved connection and try to revoke this device’s access on the computer. Connecting again needs a new pairing code.',
              )}
            </DialogDescription>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setForgetTarget(null)}>
              {uiText('Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (!forgetTarget) return
                const profile = runtimeRegistry.profiles.find(({ id }) => id === forgetTarget.id)
                if (
                  !profile ||
                  !sameRuntimeConnection(profile.connection, forgetTarget.connection)
                ) {
                  setError(uiText('The saved connection changed. Close this dialog and try again.'))
                  return
                }
                const owner = runtimes.find((entry) => entry.profile.id === profile.id)
                void act(async () => {
                  const revoked = await forgetRuntime(profile.id)
                  setForgetTarget(null)
                  if (!revoked && !owner?.snapshot?.owner)
                    setError(
                      'Computer forgotten on this device. Remote access removal could not be confirmed. Check Trusted devices on that computer.',
                    )
                })
              }}
            >
              {uiText('Forget computer')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={reloadOpen} onOpenChange={setReloadOpen}>
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Discard unsent edits?</DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            <DialogDescription>
              This replaces this device’s unsent workspace edits with the current host version. A
              local backup is saved first. Files and running threads on the host are unchanged.
            </DialogDescription>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setReloadOpen(false)}>
              Keep editing
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await discardAndReload()
                  setReloadOpen(false)
                })
              }
            >
              Discard edits and reload
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!discardTarget}
        onOpenChange={(value) => {
          if (!value && !busy) setDiscardTarget(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Discard saved actions?</DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            <DialogDescription>
              This removes saved commands for {discardTarget?.name} from this device, including
              unsent messages. Actions already applied on the computer remain applied. Workspace
              edits remain saved. The computer can be offline.
            </DialogDescription>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setDiscardTarget(null)}>
              Keep actions
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  if (!discardTarget) return
                  await discardMutations(discardTarget)
                  setDiscardTarget(null)
                })
              }
            >
              Discard saved actions
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) cancel()
          else setOpen(true)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">
            {replaceId ? 'Update connection address' : 'Connect a computer'}
          </DialogTitle>
          <DialogDescription className="shrink-0">
            {replaceId &&
              'Pair the new address using a fresh code from the same computer. The saved connection stays unchanged until pairing succeeds. '}
            On the computer you want to connect, open Devices & runtime and generate a pairing code,
            or run the pair command. Use an address this device can reach.
          </DialogDescription>
          <form
            className="flex min-h-0 flex-1 flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              const attempt = ++generation.current
              setBusy(true)
              setError('')
              void Promise.resolve()
                .then(() => {
                  const target = pairingAddress(address, { allowLoopback: true })
                  setAddress(target)
                  return runtimeRequest(
                    null,
                    target,
                    '/api/pair/request',
                    {
                      protocolVersion: PAIRING_PROTOCOL_VERSION,
                      code,
                      name,
                    },
                    responses.pairRequest,
                  )
                })
                .then((result) => {
                  if (generation.current === attempt) setPending(result)
                })
                .catch((error) => {
                  if (generation.current === attempt)
                    setError(error instanceof Error ? error.message : String(error))
                })
                .finally(() => {
                  if (generation.current === attempt) setBusy(false)
                })
            }}
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1">
              {lanDiscoveryHost && (
                <div className="space-y-2 rounded-md border border-border-hairline bg-muted/30 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Radar aria-hidden="true" className="size-3.5 text-primary" />
                      Computers on this network
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6.5 px-2 text-micro"
                      disabled={lanScanning || !!pending || busy}
                      onClick={() => void scanLan()}
                    >
                      {lanScanning ? 'Scanning…' : 'Scan network'}
                    </Button>
                  </div>
                  {lanScanError && (
                    <p role="alert" className="text-micro text-destructive">
                      {lanScanError}
                    </p>
                  )}
                  {lanRuntimes.length > 0 ? (
                    <ul className="space-y-1">
                      {lanRuntimes.map((item) => (
                        <li key={`${item.runtimeId ?? item.address}`}>
                          <button
                            type="button"
                            disabled={!!pending || busy}
                            onClick={() => setAddress(item.address)}
                            className="flex w-full items-center justify-between gap-2 rounded border border-border-hairline bg-background px-2 py-1.5 text-left transition-colors hover:bg-accent"
                          >
                            <span className="min-w-0 truncate">
                              <span className="block truncate font-medium text-foreground">
                                {item.name}
                              </span>
                              <span className="block truncate font-mono text-micro text-muted-foreground">
                                {item.address}
                              </span>
                            </span>
                            <span className="shrink-0 text-micro text-primary">Use</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    lanScanned &&
                    !lanScanning && (
                      <p className="text-micro text-muted-foreground">
                        No computers found on this network. Enter a LAN or VPN address below.
                      </p>
                    )
                  )}
                </div>
              )}
              <FormField label="Runtime address">
                <Input
                  aria-label="Runtime address"
                  required
                  inputMode="url"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="http://my-desktop:51464"
                  disabled={!!pending || busy}
                  spellCheck={false}
                  autoCapitalize="off"
                />
              </FormField>
              <p className="-mt-2 text-xs text-muted-foreground">
                Use the computer’s LAN or VPN address, or its loopback address if Dovo runs on this
                computer. HTTP works, and HTTPS is optional.
              </p>
              <FormField label="This device’s name">
                <Input
                  aria-label="Pairing device name"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  disabled={!!pending || busy}
                />
              </FormField>
              <FormField label="Pairing code">
                <Input
                  aria-label="Pairing code"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{8}"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
                  disabled={!!pending || busy}
                />
              </FormField>
              {pending && (
                <p role="status" className="text-xs text-muted-foreground">
                  Connecting… If this code requires approval, approve this device on that computer.
                </p>
              )}
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              <Button type="button" variant="ghost" onClick={cancel}>
                {uiText('Cancel')}
              </Button>
              <Button disabled={busy || !!pending}>
                {pending ? uiText('Connecting…') : 'Connect computer'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={recovery !== null}
        onOpenChange={(open) => {
          if (!open) setRecovery(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Recovered edits</DialogTitle>
          <DialogDescription className="shrink-0">
            These edits did not apply, so the computer kept its own values. Copy anything you still
            need.
          </DialogDescription>
          {recovery?.warnings.map((warning) => (
            <p key={warning} role="status" className="shrink-0">
              {warning}
            </p>
          ))}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            {recovery?.edits.length === 0 && <p>No recovered edits.</p>}
            {recovery?.edits.map((edit) => (
              <Disclosure
                key={edit.id}
                title={
                  <span className="flex min-w-0 flex-col text-left">
                    <span>{recoveredEditTitle(edit)}</span>
                    <span className="break-all text-micro font-normal text-muted-foreground">
                      {edit.createdAt} · {edit.patch.collection}/{edit.patch.id}
                    </span>
                  </span>
                }
              >
                <RecoveredEditDetails edit={edit} />
              </Disclosure>
            ))}
          </div>
          {recovery?.nextCursor && (
            <Button disabled={busy} onClick={() => void act(() => loadOlderEdits(recovery))}>
              Load older edits
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
