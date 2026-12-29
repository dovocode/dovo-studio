import { useCallback, useEffect, useMemo, useState } from 'react'
import { Schema } from 'effect'
import {
  capabilityLeaseSchema,
  clientVaultSchema,
  egressAuditEntrySchema,
  egressPolicySchema,
  escrowSettlementReceiptSchema,
  knowledgeSearchHitSchema,
  missionProgramSchema,
  mutableArray,
  mutableStruct,
  safeProbeLeaseSchema,
  sovereignAppSchema,
  type CapabilityLease,
  type ClientProofOfWorkReport,
  type ClientVault,
  type EgressAuditEntry,
  type EgressPolicy,
  type EscrowSettlementReceipt,
  type KnowledgeSearchHit,
  type MissionProgram,
  type SafeProbeLease,
  type SovereignApp,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { fleetFeatureAccess } from '@dovo/studio-core/fleet-capabilities'
import {
  configurePeerSync,
  executeEscrowSettlement,
  launchSovereignApp,
  listCompiledProtocols,
  listEscrowSettlements,
  pinSovereignApp,
  querySovereignApp,
  readBillingReport,
  readPeerSyncStatus,
  refundEscrowSettlement,
  revokeLease,
  rollbackSovereignApp,
  runActiveProtocolProbe,
  saveEgressPolicy,
  setMissionPaused,
  triggerPeerSyncNow,
  type ActiveProbeData,
  type ExecuteSettlementData,
  type FleetClient,
  type PeerSyncStatusData,
  type SovereignAppLaunchData,
  type SovereignAppQueryData,
} from '@dovo/studio-core/fleet-client'
import { Badge, Button, Input } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'
import { SettingRow, SettingsGroup, SettingsPage, Toggle } from './layout'
import { SettingsSelect } from './settings-select'

const embeddingStatusSchema = mutableStruct({
  backend: Schema.String,
  modelPath: Schema.optional(Schema.String),
  dimension: Schema.Number,
  onnxAvailable: Schema.Boolean,
})

const sovereignAppsListSchema = mutableStruct({
  apps: mutableArray(sovereignAppSchema),
})

const missionProgramsListSchema = mutableStruct({
  programs: mutableArray(missionProgramSchema),
})

const clientVaultsListSchema = mutableStruct({
  vaults: mutableArray(clientVaultSchema),
})

const capabilityLeasesListSchema = mutableStruct({
  leases: mutableArray(capabilityLeaseSchema),
})

const egressOverviewSchema = mutableStruct({
  policy: egressPolicySchema,
  audit: mutableArray(egressAuditEntrySchema),
})

const knowledgeSearchResponseSchema = mutableStruct({
  hits: mutableArray(knowledgeSearchHitSchema),
  embedding: Schema.optional(embeddingStatusSchema),
})

const knowledgeIndexResponseSchema = mutableStruct({
  indexed: Schema.Number,
  embedding: Schema.optional(embeddingStatusSchema),
})

export default function GovernanceToolsSettings() {
  const uiText = useInterfaceText()
  const { connected, request, snapshot } = useSelectedWorkspace((store) => ({
    connected: store.connected,
    request: store.request,
    snapshot: store.snapshot,
  }))

  const fleet = useMemo<FleetClient>(
    () => ({ request, snapshot, uiText }),
    [request, snapshot, uiText],
  )

  const repositories = useMemo(
    () =>
      (snapshot?.workspace.repositories ?? []).filter(
        (repo) => repo.kind !== 'scratch' && !repo.archived,
      ),
    [snapshot?.workspace.repositories],
  )

  const peerSyncAccess = fleetFeatureAccess(snapshot, 'peer-sync-and-rails', uiText)
  const brainAccess = fleetFeatureAccess(snapshot, 'knowledge-brain', uiText)
  const egressAccess = fleetFeatureAccess(snapshot, 'egress-proxy', uiText)
  const leaseAccess = fleetFeatureAccess(snapshot, 'capability-leases', uiText)
  const appAccess = fleetFeatureAccess(snapshot, 'sovereign-apps', uiText)
  const appRunnerAccess = fleetFeatureAccess(snapshot, 'sovereign-app-runner', uiText)
  const missionAccess = fleetFeatureAccess(snapshot, 'mission-programs', uiText)
  const vaultAccess = fleetFeatureAccess(snapshot, 'client-vaults', uiText)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusNote, setStatusNote] = useState('')

  // Peer Sync
  const [peerSync, setPeerSync] = useState<PeerSyncStatusData | null>(null)

  // Knowledge Brain
  const [embeddingStatus, setEmbeddingStatus] = useState<Schema.Schema.Type<
    typeof embeddingStatusSchema
  > | null>(null)
  const [selectedRepoId, setSelectedRepoId] = useState('')
  const [brainQuery, setBrainQuery] = useState('')
  const [brainHits, setBrainHits] = useState<KnowledgeSearchHit[]>([])

  // Egress Proxy & Capability Leases
  const [egressPolicy, setEgressPolicy] = useState<EgressPolicy | null>(null)
  const [egressAudit, setEgressAudit] = useState<EgressAuditEntry[]>([])
  const [leases, setLeases] = useState<CapabilityLease[]>([])

  // Sovereign Apps & Live Runner
  const [apps, setApps] = useState<SovereignApp[]>([])
  const [launchedApp, setLaunchedApp] = useState<SovereignAppLaunchData | null>(null)
  const [sqlInput, setSqlInput] = useState('')
  const [sqlResult, setSqlResult] = useState<SovereignAppQueryData | null>(null)

  // Missions & Vaults
  const [missions, setMissions] = useState<MissionProgram[]>([])
  const [vaults, setVaults] = useState<ClientVault[]>([])
  const [billingReport, setBillingReport] = useState<ClientProofOfWorkReport | null>(null)

  // Protocol Probing & Settlement Rails
  const [probeLeases, setProbeLeases] = useState<SafeProbeLease[]>([])
  const [selectedLeaseId, setSelectedLeaseId] = useState('')
  const [probeBaseUrl, setProbeBaseUrl] = useState('')
  const [probeResult, setProbeResult] = useState<ActiveProbeData | null>(null)
  const [settlements, setSettlements] = useState<EscrowSettlementReceipt[]>([])
  const [settlementResult, setSettlementResult] = useState<ExecuteSettlementData | null>(null)

  useEffect(() => {
    if (!selectedRepoId && repositories[0]) {
      setSelectedRepoId(repositories[0].id)
    } else if (selectedRepoId && !repositories.some((r) => r.id === selectedRepoId)) {
      setSelectedRepoId(repositories[0]?.id ?? '')
    }
  }, [repositories, selectedRepoId])

  const loadAll = useCallback(async () => {
    if (!connected) return
    setError('')
    const tasks: Promise<void>[] = []

    if (peerSyncAccess.available) {
      tasks.push(
        readPeerSyncStatus(fleet)
          .then((res) => {
            if (res.status === 'ready') setPeerSync(res.data)
          })
          .catch(() => {}),
      )
      tasks.push(
        listCompiledProtocols(fleet)
          .then((res) => {
            if (res.status === 'ready') {
              const active = res.data.leases.filter((lease) => !lease.revokedAt)
              setProbeLeases(active)
              if (active[0]) setSelectedLeaseId((prev) => prev || active[0]!.id)
            }
          })
          .catch(() => {}),
      )
      tasks.push(
        listEscrowSettlements(fleet)
          .then((res) => {
            if (res.status === 'ready') setSettlements(res.data.settlements)
          })
          .catch(() => {}),
      )
    }

    if (brainAccess.available) {
      tasks.push(
        request('/api/knowledge-brain/status', undefined, embeddingStatusSchema, 'GET')
          .then((res) => setEmbeddingStatus(res))
          .catch(() => {}),
      )
    }

    if (egressAccess.available) {
      tasks.push(
        request(
          '/api/egress-proxy?scopeKind=sandbox&scopeId=default',
          undefined,
          egressOverviewSchema,
          'GET',
        )
          .then((res) => {
            setEgressPolicy(res.policy)
            setEgressAudit(res.audit)
          })
          .catch(() => {}),
      )
    }

    if (leaseAccess.available) {
      tasks.push(
        request('/api/capability-leases', undefined, capabilityLeasesListSchema, 'GET')
          .then((res) => setLeases(res.leases))
          .catch(() => {}),
      )
    }

    if (appAccess.available) {
      tasks.push(
        request('/api/sovereign-apps', undefined, sovereignAppsListSchema, 'GET')
          .then((res) => setApps(res.apps))
          .catch(() => {}),
      )
    }

    if (missionAccess.available) {
      tasks.push(
        request('/api/missions', undefined, missionProgramsListSchema, 'GET')
          .then((res) => setMissions(res.programs))
          .catch(() => {}),
      )
    }

    if (vaultAccess.available) {
      tasks.push(
        request('/api/client-vaults', undefined, clientVaultsListSchema, 'GET')
          .then((res) => setVaults(res.vaults))
          .catch(() => {}),
      )
    }

    await Promise.all(tasks)
  }, [
    appAccess.available,
    brainAccess.available,
    connected,
    egressAccess.available,
    fleet,
    leaseAccess.available,
    missionAccess.available,
    peerSyncAccess.available,
    request,
    vaultAccess.available,
  ])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setStatusNote('')
    try {
      await fn()
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleUpdatePeerSync = (patch: {
    enabled?: boolean
    intervalSeconds?: number
    autoDiscoverPairedPeers?: boolean
    syncTactics?: boolean
  }) =>
    void runAction(async () => {
      const res = await configurePeerSync(fleet, patch)
      if (res.status === 'ready') setPeerSync(res.data)
    })

  const handleSyncPeersNow = () =>
    void runAction(async () => {
      const res = await triggerPeerSyncNow(fleet)
      if (res.status === 'ready') {
        setPeerSync(res.data.status)
        setStatusNote(
          uiText('Peer sync finished: {value0} channels, {value1} tactic peers.', {
            value0: String(res.data.run.syncedChannels),
            value1: String(res.data.run.syncedTacticPeers),
          }),
        )
      }
    })

  const handleSearchBrain = () =>
    void runAction(async () => {
      if (!selectedRepoId || !brainQuery.trim()) return
      const res = await request(
        '/api/knowledge-brain',
        {
          repositoryId: selectedRepoId,
          command: { action: 'search', query: brainQuery.trim(), limit: 8 },
        },
        knowledgeSearchResponseSchema,
      )
      setBrainHits(res.hits)
      if (res.embedding) setEmbeddingStatus(res.embedding)
    })

  const handleReindexBrain = () =>
    void runAction(async () => {
      if (!selectedRepoId) return
      const res = await request(
        '/api/knowledge-brain',
        {
          repositoryId: selectedRepoId,
          command: { action: 'index' },
        },
        knowledgeIndexResponseSchema,
      )
      if (res.embedding) setEmbeddingStatus(res.embedding)
      setStatusNote(
        uiText('Indexed {value0} project records into Knowledge Brain.', {
          value0: String(res.indexed),
        }),
      )
    })

  const handleUpdateEgress = (patch: Partial<Pick<EgressPolicy, 'mode' | 'allowLocalNetwork'>>) =>
    void runAction(async () => {
      if (!egressPolicy) return
      const res = await saveEgressPolicy(fleet, {
        scopeId: egressPolicy.scopeId,
        scopeKind: egressPolicy.scopeKind,
        mode: patch.mode ?? egressPolicy.mode,
        allowedDomains: egressPolicy.allowedDomains,
        blockedDomains: egressPolicy.blockedDomains,
        allowLocalNetwork: patch.allowLocalNetwork ?? egressPolicy.allowLocalNetwork,
      })
      if (res.status === 'ready') setEgressPolicy(res.data.policy)
    })

  const handleRevokeLease = (leaseId: string) =>
    void runAction(async () => {
      await revokeLease(fleet, leaseId)
      setLeases((prev) => prev.filter((item) => item.id !== leaseId))
    })

  const handleLaunchApp = (appId: string) =>
    void runAction(async () => {
      const res = await launchSovereignApp(fleet, appId)
      if (res.status === 'ready') {
        setLaunchedApp(res.data)
        setSqlResult(null)
        const firstTable = res.data.tables[0]
        setSqlInput(firstTable ? `SELECT * FROM "${firstTable}" LIMIT 25` : 'SELECT 1 AS ok')
      }
    })

  const handleRunSql = () =>
    void runAction(async () => {
      if (!launchedApp || !sqlInput.trim()) return
      const res = await querySovereignApp(fleet, launchedApp.app.id, sqlInput.trim())
      if (res.status === 'ready') setSqlResult(res.data)
    })

  const handleTogglePin = (appItem: SovereignApp, target: 'desktop' | 'mobile', next: boolean) =>
    void runAction(async () => {
      const res = await pinSovereignApp(
        fleet,
        undefined,
        appItem.id,
        target === 'desktop' ? { pinnedDesktop: next } : { pinnedMobile: next },
      )
      if (res.status === 'ready') {
        setApps((prev) => prev.map((a) => (a.id === appItem.id ? res.data.app : a)))
      }
    })

  const handleRollbackApp = (appItem: SovereignApp) =>
    void runAction(async () => {
      const res = await rollbackSovereignApp(fleet, undefined, appItem.id)
      if (res.status === 'ready') {
        setApps((prev) => prev.map((a) => (a.id === appItem.id ? res.data.app : a)))
      }
    })

  const handleToggleMission = (program: MissionProgram) =>
    void runAction(async () => {
      const nextPaused = program.status !== 'paused'
      const res = await setMissionPaused(fleet, program.id, nextPaused)
      if (res.status === 'ready') {
        setMissions((prev) => prev.map((p) => (p.id === program.id ? res.data.program : p)))
      }
    })

  const handleBillingReport = (vaultId: string) =>
    void runAction(async () => {
      const res = await readBillingReport(fleet, vaultId, 7)
      if (res.status === 'ready') setBillingReport(res.data.report)
    })

  const handleRunActiveProbe = () =>
    void runAction(async () => {
      if (!selectedLeaseId || !probeBaseUrl.trim()) return
      const res = await runActiveProtocolProbe(fleet, selectedLeaseId, probeBaseUrl.trim(), {
        autoCompile: true,
      })
      if (res.status === 'ready') {
        setProbeResult(res.data)
        setStatusNote(
          uiText('Probed {value0} endpoints ({value1} budget left).', {
            value0: String(res.data.probedCount),
            value1: String(res.data.remainingBudget),
          }),
        )
      }
    })

  const handleExecuteSettlement = (receiptId: string) =>
    void runAction(async () => {
      const res = await executeEscrowSettlement(fleet, receiptId)
      if (res.status === 'ready') {
        setSettlementResult(res.data)
        setSettlements((prev) => prev.map((s) => (s.id === receiptId ? res.data.receipt : s)))
      }
    })

  const handleRefundSettlement = (receiptId: string) =>
    void runAction(async () => {
      const res = await refundEscrowSettlement(fleet, receiptId, 'Refunded from settings')
      if (res.status === 'ready') {
        setSettlements((prev) => prev.map((s) => (s.id === receiptId ? res.data.receipt : s)))
      }
    })

  return (
    <SettingsPage
      title={uiText('Governance & local tools')}
      description={uiText(
        'Manage local Knowledge Brain, network egress rules, timed leases, SovereignApps, client vaults, peer sync, and payment rails on this computer.',
      )}
    >
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {statusNote && (
        <p className="rounded-md border border-border bg-card p-3 text-xs text-foreground">
          {statusNote}
        </p>
      )}

      {!connected ? (
        <SettingsGroup title={uiText('Computer connection')}>
          <p className="p-4 text-xs text-muted-foreground">
            {uiText('Connect to this computer to load this.')}
          </p>
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup title={uiText('Background peer sync')}>
            {!peerSyncAccess.available ? (
              <p className="p-4 text-xs text-muted-foreground">{peerSyncAccess.message}</p>
            ) : (
              <>
                <SettingRow
                  label={uiText('Enable periodic peer sync')}
                  description={uiText(
                    'Automatically sync Meshware channels and signed Tactic Commons bundles over LAN, Tailscale, or HTTPS.',
                  )}
                >
                  <Toggle
                    checked={peerSync?.config.enabled ?? false}
                    disabled={busy}
                    onChange={(enabled) => handleUpdatePeerSync({ enabled })}
                    label={uiText('Enable periodic peer sync')}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Sync interval')}
                  description={uiText('How often this computer syncs with paired peers.')}
                >
                  <SettingsSelect
                    label={uiText('Sync interval')}
                    value={String(peerSync?.config.intervalSeconds ?? 120)}
                    options={[
                      ['30', uiText('Every 30 seconds')],
                      ['60', uiText('Every minute')],
                      ['120', uiText('Every 2 minutes')],
                      ['300', uiText('Every 5 minutes')],
                      ['900', uiText('Every 15 minutes')],
                    ]}
                    onChange={(value) => handleUpdatePeerSync({ intervalSeconds: Number(value) })}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Auto-discover paired LAN & Tailscale peers')}
                  description={uiText(
                    'Discover paired computers from your local network and VPN peer registry.',
                  )}
                >
                  <Toggle
                    checked={peerSync?.config.autoDiscoverPairedPeers ?? true}
                    disabled={busy}
                    onChange={(autoDiscoverPairedPeers) =>
                      handleUpdatePeerSync({ autoDiscoverPairedPeers })
                    }
                    label={uiText('Auto-discover paired LAN & Tailscale peers')}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Sync verified Tactic Commons bundles')}
                  description={uiText(
                    'Import only Ed25519-signed tactics from explicitly trusted peers.',
                  )}
                >
                  <Toggle
                    checked={peerSync?.config.syncTactics ?? true}
                    disabled={busy}
                    onChange={(syncTactics) => handleUpdatePeerSync({ syncTactics })}
                    label={uiText('Sync verified Tactic Commons bundles')}
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Manual sync')}
                  description={
                    peerSync
                      ? uiText(
                          '{value0} discovered peers · {value1} channel subscriptions · {value2} runs',
                          {
                            value0: String(peerSync.discoveredPeers.length),
                            value1: String(peerSync.config.meshwareSubscriptions.length),
                            value2: String(peerSync.totalRuns),
                          },
                        )
                      : uiText('Run one immediate sync cycle now.')
                  }
                >
                  <Button variant="outline" size="sm" disabled={busy} onClick={handleSyncPeersNow}>
                    {uiText('Sync now')}
                  </Button>
                </SettingRow>
              </>
            )}
          </SettingsGroup>

          <SettingsGroup title={uiText('Knowledge Brain')}>
            {!brainAccess.available ? (
              <p className="p-4 text-xs text-muted-foreground">{brainAccess.message}</p>
            ) : (
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-muted-foreground">{uiText('Embedding engine')}:</span>
                    <Badge variant="outline">
                      {embeddingStatus?.backend ?? 'hash-ngram'}
                      {embeddingStatus ? ` (${embeddingStatus.dimension}d)` : ''}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {repositories.length > 0 && (
                      <SettingsSelect
                        label={uiText('Project')}
                        value={selectedRepoId}
                        options={repositories.map((repo) => [repo.id, repo.name])}
                        onChange={setSelectedRepoId}
                      />
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !selectedRepoId}
                      onClick={handleReindexBrain}
                    >
                      {uiText('Reindex project')}
                    </Button>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={brainQuery}
                    onChange={(event) => setBrainQuery(event.target.value)}
                    placeholder={uiText('Search local lessons, notes, and summaries…')}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') handleSearchBrain()
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !selectedRepoId || !brainQuery.trim()}
                    onClick={handleSearchBrain}
                  >
                    {uiText('Search')}
                  </Button>
                </div>
                {brainHits.length > 0 && (
                  <div className="space-y-1.5 border-t border-border pt-2">
                    {brainHits.map((hit) => (
                      <div
                        key={hit.documentId}
                        className="rounded border border-border/70 bg-background/60 p-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{hit.title}</span>
                          <span className="font-mono text-micro text-muted-foreground">
                            {hit.kind} · {hit.score.toFixed(2)}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-muted-foreground">{hit.snippet}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </SettingsGroup>

          <SettingsGroup title={uiText('SovereignApps & live runner')}>
            {!appAccess.available ? (
              <p className="p-4 text-xs text-muted-foreground">{appAccess.message}</p>
            ) : apps.length === 0 ? (
              <p className="p-4 text-xs text-muted-foreground">
                {uiText('No local SovereignApps installed on this computer yet.')}
              </p>
            ) : (
              <div className="divide-y divide-border">
                {apps.map((appItem) => (
                  <div key={appItem.id} className="space-y-2 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">{appItem.name}</div>
                        <div className="text-muted-foreground">
                          v{appItem.activeVersion} · {appItem.status} · {appItem.uiEntryKind}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            handleTogglePin(appItem, 'desktop', !appItem.pinnedDesktop)
                          }
                        >
                          {appItem.pinnedDesktop ? uiText('Unpin desktop') : uiText('Pin desktop')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => handleTogglePin(appItem, 'mobile', !appItem.pinnedMobile)}
                        >
                          {appItem.pinnedMobile ? uiText('Unpin mobile') : uiText('Pin mobile')}
                        </Button>
                        {appItem.versions.length > 1 && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleRollbackApp(appItem)}
                          >
                            {uiText('Roll back')}
                          </Button>
                        )}
                        {appRunnerAccess.available && (
                          <Button
                            variant="default"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleLaunchApp(appItem.id)}
                          >
                            {uiText('Open live app')}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
                {launchedApp && (
                  <div className="space-y-3 bg-muted/30 p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        {uiText('Live app preview')}: {launchedApp.app.name}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setLaunchedApp(null)
                          setSqlResult(null)
                        }}
                      >
                        {uiText('Close')}
                      </Button>
                    </div>
                    <div className="text-muted-foreground">
                      {uiText('Tables')}:{' '}
                      {launchedApp.tables.length > 0
                        ? launchedApp.tables.join(', ')
                        : uiText('None')}
                    </div>
                    {Object.entries(launchedApp.previewRows).map(([table, rows]) => (
                      <div key={table} className="space-y-1">
                        <div className="font-mono text-micro font-medium">
                          {table} ({rows.length})
                        </div>
                        <pre className="max-h-36 overflow-auto rounded border border-border bg-background p-2 font-mono text-micro">
                          {JSON.stringify(rows, null, 2)}
                        </pre>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <Input
                        value={sqlInput}
                        onChange={(event) => setSqlInput(event.target.value)}
                        placeholder={uiText('Read-only SELECT query…')}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy || !sqlInput.trim()}
                        onClick={handleRunSql}
                      >
                        {uiText('Run SELECT')}
                      </Button>
                    </div>
                    {sqlResult && (
                      <pre className="max-h-40 overflow-auto rounded border border-border bg-background p-2 font-mono text-micro">
                        {JSON.stringify(sqlResult.rows, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </SettingsGroup>

          <SettingsGroup title={uiText('Network rules & timed permissions')}>
            {!egressAccess.available ? (
              <p className="p-4 text-xs text-muted-foreground">{egressAccess.message}</p>
            ) : egressPolicy ? (
              <>
                <SettingRow
                  label={uiText('Default egress mode')}
                  description={uiText(
                    'Controls outbound requests from sandboxed Bot Desktops on this computer.',
                  )}
                >
                  <SettingsSelect
                    label={uiText('Default egress mode')}
                    value={egressPolicy.mode}
                    options={[
                      ['allow_all', uiText('Allow all')],
                      ['allowlisted', uiText('Allowlisted domains')],
                      ['offline', uiText('Offline only')],
                    ]}
                    onChange={(value) =>
                      handleUpdateEgress({ mode: value as EgressPolicy['mode'] })
                    }
                  />
                </SettingRow>
                <SettingRow
                  label={uiText('Allow local LAN & VPN addresses')}
                  description={uiText(
                    'Keep plain HTTP loopback, LAN, and Tailscale services reachable.',
                  )}
                >
                  <Toggle
                    checked={egressPolicy.allowLocalNetwork}
                    disabled={busy}
                    onChange={(allowLocalNetwork) => handleUpdateEgress({ allowLocalNetwork })}
                    label={uiText('Allow local LAN & VPN addresses')}
                  />
                </SettingRow>
                <div className="px-4 py-2 text-xs text-muted-foreground">
                  {uiText('Recent egress audit entries')}: {egressAudit.length}
                </div>
              </>
            ) : null}

            {leaseAccess.available && (
              <div className="border-t border-border p-4 text-xs">
                <div className="mb-2 font-medium">
                  {uiText('Active capability leases ({value0})', {
                    value0: String(leases.filter((l) => !l.revokedAt).length),
                  })}
                </div>
                {leases.filter((l) => !l.revokedAt).length === 0 ? (
                  <p className="text-muted-foreground">{uiText('No active timed permissions.')}</p>
                ) : (
                  <div className="space-y-1.5">
                    {leases
                      .filter((l) => !l.revokedAt)
                      .map((leaseItem) => (
                        <div
                          key={leaseItem.id}
                          className="flex items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5"
                        >
                          <div>
                            <div className="font-medium">{leaseItem.label}</div>
                            <div className="text-muted-foreground">
                              {uiText('Expires')}: {leaseItem.expiresAt}
                            </div>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleRevokeLease(leaseItem.id)}
                          >
                            {uiText('Revoke')}
                          </Button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </SettingsGroup>

          <SettingsGroup title={uiText('Mission programs & client vaults')}>
            {missionAccess.available && (
              <div className="space-y-2 p-4 text-xs">
                <div className="font-medium">{uiText('Mission programs')}</div>
                {missions.length === 0 ? (
                  <p className="text-muted-foreground">{uiText('No mission programs yet.')}</p>
                ) : (
                  missions.map((program) => (
                    <div
                      key={program.id}
                      className="flex items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5"
                    >
                      <div>
                        <div className="font-medium">{program.charter.name}</div>
                        <div className="text-muted-foreground">
                          {program.status} · ${program.charter.dailySpendCapUsd}/day
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleToggleMission(program)}
                      >
                        {program.status === 'paused' ? uiText('Resume') : uiText('Pause')}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            )}

            {vaultAccess.available && (
              <div className="space-y-2 border-t border-border p-4 text-xs">
                <div className="font-medium">{uiText('Client vaults')}</div>
                {vaults.length === 0 ? (
                  <p className="text-muted-foreground">{uiText('No client vaults yet.')}</p>
                ) : (
                  vaults.map((vaultItem) => (
                    <div
                      key={vaultItem.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5"
                    >
                      <div>
                        <div className="font-medium">{vaultItem.name}</div>
                        {vaultItem.isolationRoot && (
                          <div className="font-mono text-micro text-muted-foreground">
                            {vaultItem.isolationRoot}
                          </div>
                        )}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleBillingReport(vaultItem.id)}
                      >
                        {uiText('Weekly report')}
                      </Button>
                    </div>
                  ))
                )}
                {billingReport && (
                  <pre className="max-h-40 overflow-auto rounded border border-border bg-background p-2 font-mono text-micro">
                    {billingReport.summaryMarkdown}
                  </pre>
                )}
              </div>
            )}
          </SettingsGroup>

          <SettingsGroup title={uiText('Active protocol probing & payment rails')}>
            {!peerSyncAccess.available ? (
              <p className="p-4 text-xs text-muted-foreground">{peerSyncAccess.message}</p>
            ) : (
              <div className="space-y-4 p-4 text-xs">
                <div className="space-y-2">
                  <div className="font-medium">{uiText('Read-only active protocol probe')}</div>
                  <div className="flex flex-wrap gap-2">
                    {probeLeases.length > 0 ? (
                      <SettingsSelect
                        label={uiText('Safe probe lease')}
                        value={selectedLeaseId}
                        options={probeLeases.map((leaseItem) => [
                          leaseItem.id,
                          `${leaseItem.host} (${leaseItem.usedRequests}/${leaseItem.maxRequests})`,
                        ])}
                        onChange={setSelectedLeaseId}
                      />
                    ) : (
                      <span className="text-muted-foreground">
                        {uiText('Issue a SafeProbeLease first to run active probing.')}
                      </span>
                    )}
                    <Input
                      value={probeBaseUrl}
                      onChange={(event) => setProbeBaseUrl(event.target.value)}
                      placeholder="http://localhost:8080"
                      className="max-w-xs"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || !selectedLeaseId || !probeBaseUrl.trim()}
                      onClick={handleRunActiveProbe}
                    >
                      {uiText('Run safe probe')}
                    </Button>
                  </div>
                  {probeResult && (
                    <div className="rounded border border-border bg-background p-2 font-mono text-micro">
                      {probeResult.host}: {probeResult.probedCount} traces,{' '}
                      {probeResult.remainingBudget} budget remaining
                      {probeResult.server
                        ? ` (${probeResult.server.transitions.length} compiled transitions)`
                        : ''}
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t border-border pt-3">
                  <div className="font-medium">{uiText('Escrow settlement rails')}</div>
                  {settlements.length === 0 ? (
                    <p className="text-muted-foreground">
                      {uiText('No escrow settlement receipts yet.')}
                    </p>
                  ) : (
                    settlements.map((receipt) => (
                      <div
                        key={receipt.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5"
                      >
                        <div>
                          <div className="font-medium">
                            {receipt.invoiceRef} · {(receipt.amountCents / 100).toFixed(2)}{' '}
                            {receipt.currency}
                          </div>
                          <div className="text-muted-foreground">
                            {receipt.rail} · {receipt.status}
                          </div>
                        </div>
                        <div className="flex gap-2">
                          {receipt.status === 'prepared' && (
                            <Button
                              variant="default"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleExecuteSettlement(receipt.id)}
                            >
                              {uiText('Execute rail')}
                            </Button>
                          )}
                          {receipt.status !== 'refunded' && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleRefundSettlement(receipt.id)}
                            >
                              {uiText('Refund')}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                  {settlementResult && (
                    <pre className="max-h-36 overflow-auto rounded border border-border bg-background p-2 font-mono text-micro">
                      {JSON.stringify(settlementResult.execution, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </SettingsGroup>
        </>
      )}
    </SettingsPage>
  )
}
