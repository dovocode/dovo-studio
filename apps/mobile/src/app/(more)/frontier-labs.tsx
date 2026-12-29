import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { Schema } from 'effect'
import {
  behavioralForkSchema,
  blindedOracleGateSchema,
  blindProvingVerdictSchema,
  escrowSettlementReceiptSchema,
  meshwareChannelSchema,
  meshwarePeerGrantSchema,
  missionProgramSchema,
  mutableArray,
  mutableStruct,
  protocolKernelSchema,
  responses,
  sovereignAppSchema,
  tacticCapsuleSchema,
  tacticPeerTrustSchema,
  type BehavioralFork,
  type BlindedOracleGate,
  type BlindProvingVerdict,
  type EscrowSettlementReceipt,
  type MeshwareChannel,
  type MeshwarePeerGrant,
  type MissionProgram,
  type ProtocolKernel,
  type SovereignApp,
  type TacticCapsule,
  type TacticPeerTrust,
} from '@dovo/protocol'
import {
  modelScorecardResponseSchema as scorecardResponseSchema,
  type ScorecardViewRow as ScorecardRow,
  formatScorecardCost,
  formatScorecardVerification,
  supportsModelScorecardEvidence,
  summarizeScorecardRecommendation as summarizeRecommendation,
} from '@dovo/studio-core/model-scorecard-view'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRuntime } from '../../runtime/connection/provider'
import { MobileMeshwareChannelCard } from '../../meshware/meshware-channel-card'
import { MobileMissionProgramCard } from '../../missions/mission-program-card'
import { MobileSovereignAppCard } from '../../sovereign-apps/sovereign-app-card'
import { MobileTacticCommonsCard } from '../../tactics/tactic-commons-card'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Chip } from '../../ui/controls/chip'
import { IconButton } from '../../ui/controls/icon-button'
import { Switch } from '../../ui/controls/switch'
import { useTheme } from '../../ui/theme'

const sovereignAppsListSchema = mutableStruct({
  apps: mutableArray(sovereignAppSchema),
})

const missionProgramsListSchema = mutableStruct({
  programs: mutableArray(missionProgramSchema),
})

const tacticCommonsResponseSchema = mutableStruct({
  capsules: mutableArray(tacticCapsuleSchema),
  forks: mutableArray(behavioralForkSchema),
  verdicts: mutableArray(blindProvingVerdictSchema),
  trustedPeers: Schema.optional(mutableArray(tacticPeerTrustSchema)),
})

const meshwareChannelsResponseSchema = mutableStruct({
  channels: mutableArray(meshwareChannelSchema),
  kernels: mutableArray(protocolKernelSchema),
  oracleGates: mutableArray(blindedOracleGateSchema),
  grants: Schema.optional(mutableArray(meshwarePeerGrantSchema)),
  settlements: Schema.optional(mutableArray(escrowSettlementReceiptSchema)),
})

const peerSyncStatusSchema = mutableStruct({
  config: mutableStruct({
    enabled: Schema.Boolean,
    intervalSeconds: Schema.Number,
    autoDiscoverPairedPeers: Schema.Boolean,
    syncTactics: Schema.Boolean,
    meshwareSubscriptions: mutableArray(
      mutableStruct({
        channelId: Schema.String,
        peerUrl: Schema.String,
        actorId: Schema.String,
      }),
    ),
    updatedAt: Schema.String,
  }),
  running: Schema.Boolean,
  totalRuns: Schema.Number,
  discoveredPeers: mutableArray(
    mutableStruct({
      id: Schema.String,
      name: Schema.String,
      address: Schema.String,
    }),
  ),
  lastRun: Schema.optional(
    mutableStruct({
      ranAt: Schema.String,
      syncedChannels: Schema.Number,
      syncedTacticPeers: Schema.Number,
      discoveredPeers: Schema.Number,
      errors: mutableArray(Schema.String),
    }),
  ),
})

const peerSyncNowSchema = mutableStruct({
  status: peerSyncStatusSchema,
  run: mutableStruct({
    ranAt: Schema.String,
    syncedChannels: Schema.Number,
    syncedTacticPeers: Schema.Number,
    discoveredPeers: Schema.Number,
    errors: mutableArray(Schema.String),
  }),
})

const appLaunchPreviewSchema = mutableStruct({
  tables: mutableArray(Schema.String),
  previewRows: Schema.Record(
    Schema.String,
    mutableArray(Schema.Record(Schema.String, Schema.Unknown)),
  ),
})

export default function FrontierLabsScreen() {
  const uiText = useInterfaceText()
  const { connected, call, snapshot } = useRuntime()
  const { colors, styles } = useTheme()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rows, setRows] = useState<ScorecardRow[]>([])
  const [sovereignApps, setSovereignApps] = useState<SovereignApp[]>([])
  const [missionPrograms, setMissionPrograms] = useState<MissionProgram[]>([])
  const [tacticCapsules, setTacticCapsules] = useState<TacticCapsule[]>([])
  const [tacticForks, setTacticForks] = useState<BehavioralFork[]>([])
  const [tacticVerdicts, setTacticVerdicts] = useState<BlindProvingVerdict[]>([])
  const [tacticTrustedPeers, setTacticTrustedPeers] = useState<TacticPeerTrust[]>([])
  const [meshwareChannels, setMeshwareChannels] = useState<MeshwareChannel[]>([])
  const [meshwareKernels, setMeshwareKernels] = useState<ProtocolKernel[]>([])
  const [meshwareOracleGates, setMeshwareOracleGates] = useState<BlindedOracleGate[]>([])
  const [meshwareGrants, setMeshwareGrants] = useState<MeshwarePeerGrant[]>([])
  const [meshwareSettlements, setMeshwareSettlements] = useState<EscrowSettlementReceipt[]>([])
  const [peerSyncStatus, setPeerSyncStatus] = useState<Schema.Schema.Type<
    typeof peerSyncStatusSchema
  > | null>(null)
  const [appPreviews, setAppPreviews] = useState<
    Record<string, { tables: string[]; rowCounts: Record<string, number> }>
  >({})
  const [surfaceBusy, setSurfaceBusy] = useState(false)
  const [selectedRepositoryId, setSelectedRepositoryId] = useState<string | undefined>(undefined)
  const requestSeq = useRef(0)

  const evidenceSupported = supportsModelScorecardEvidence(snapshot)
  const sovereignAppsSupported = snapshot?.sovereignAppsSupported === true
  const sovereignAppRunnerSupported = snapshot?.sovereignAppRunnerSupported === true
  const peerSyncAndRailsSupported = snapshot?.peerSyncAndRailsSupported === true
  const missionProgramsSupported = snapshot?.missionProgramsSupported === true
  const tacticCommonsSupported = snapshot?.tacticCommonsSupported === true
  const meshwareProtocolSupported = snapshot?.meshwareProtocolSupported === true
  const repositories = useMemo(
    () => (snapshot?.workspace.repositories ?? []).filter((repo) => !repo.kind && !repo.archived),
    [snapshot?.workspace.repositories],
  )

  useEffect(() => {
    if (selectedRepositoryId && !repositories.some((repo) => repo.id === selectedRepositoryId)) {
      setSelectedRepositoryId(undefined)
    }
  }, [repositories, selectedRepositoryId])

  const loadScorecard = useCallback(async () => {
    const reqId = ++requestSeq.current
    setRows([])
    if (!connected) {
      setBusy(false)
      return
    }
    const query = selectedRepositoryId
      ? `?repositoryId=${encodeURIComponent(selectedRepositoryId)}`
      : ''
    setBusy(true)
    setError('')
    try {
      const result = await call(
        `/api/analytics/model-scorecard${query}`,
        undefined,
        scorecardResponseSchema,
        'GET',
      )
      if (requestSeq.current !== reqId) return
      setRows(result.scorecard)
    } catch (cause: unknown) {
      if (requestSeq.current !== reqId) return
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (requestSeq.current === reqId) setBusy(false)
    }
  }, [call, connected, selectedRepositoryId])

  useEffect(() => {
    void loadScorecard()
  }, [loadScorecard])

  useEffect(() => {
    if (!connected || !sovereignAppsSupported) {
      setSovereignApps([])
      return
    }
    let active = true
    void call('/api/sovereign-apps', undefined, sovereignAppsListSchema, 'GET')
      .then((res) => {
        if (active) setSovereignApps(res.apps)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [call, connected, sovereignAppsSupported])

  useEffect(() => {
    if (!connected || !missionProgramsSupported) {
      setMissionPrograms([])
      return
    }
    let active = true
    void call('/api/missions', undefined, missionProgramsListSchema, 'GET')
      .then((res) => {
        if (active) setMissionPrograms(res.programs)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [call, connected, missionProgramsSupported])

  const loadTacticCommons = useCallback(async () => {
    if (!connected || !tacticCommonsSupported) {
      setTacticCapsules([])
      setTacticForks([])
      setTacticVerdicts([])
      setTacticTrustedPeers([])
      return
    }
    try {
      const res = await call('/api/tactic-commons', undefined, tacticCommonsResponseSchema, 'GET')
      setTacticCapsules(res.capsules)
      setTacticForks(res.forks)
      setTacticVerdicts(res.verdicts)
      setTacticTrustedPeers(res.trustedPeers ?? [])
    } catch {
      // Keep previous summary if offline.
    }
  }, [call, connected, tacticCommonsSupported])

  const loadMeshwareChannels = useCallback(async () => {
    if (!connected || !meshwareProtocolSupported) {
      setMeshwareChannels([])
      setMeshwareKernels([])
      setMeshwareOracleGates([])
      setMeshwareGrants([])
      setMeshwareSettlements([])
      return
    }
    try {
      const res = await call(
        '/api/meshware/channels',
        undefined,
        meshwareChannelsResponseSchema,
        'GET',
      )
      setMeshwareChannels(res.channels)
      setMeshwareKernels(res.kernels)
      setMeshwareOracleGates(res.oracleGates)
      setMeshwareGrants(res.grants ?? [])
      setMeshwareSettlements(res.settlements ?? [])
    } catch {
      // Keep previous summary if offline.
    }
  }, [call, connected, meshwareProtocolSupported])

  useEffect(() => {
    void loadTacticCommons()
  }, [loadTacticCommons])

  useEffect(() => {
    void loadMeshwareChannels()
  }, [loadMeshwareChannels])

  const loadPeerSync = useCallback(async () => {
    if (!connected || !peerSyncAndRailsSupported) {
      setPeerSyncStatus(null)
      return
    }
    try {
      const res = await call('/api/peer-sync', undefined, peerSyncStatusSchema, 'GET')
      setPeerSyncStatus(res)
    } catch {
      // Keep previous peer sync state when offline.
    }
  }, [call, connected, peerSyncAndRailsSupported])

  useEffect(() => {
    void loadPeerSync()
  }, [loadPeerSync])

  const handleTogglePeerSync = async (enabled: boolean) => {
    setSurfaceBusy(true)
    try {
      const res = await call('/api/peer-sync', { enabled }, peerSyncStatusSchema)
      setPeerSyncStatus(res)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSurfaceBusy(false)
    }
  }

  const handleSyncPeersNow = async () => {
    setSurfaceBusy(true)
    try {
      const res = await call('/api/peer-sync', { action: 'sync_now' }, peerSyncNowSchema)
      setPeerSyncStatus(res.status)
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSurfaceBusy(false)
    }
  }

  const handlePreviewApp = async (appId: string) => {
    setSurfaceBusy(true)
    try {
      const res = await call(
        '/api/sovereign-app',
        { command: { action: 'launch', appId } },
        appLaunchPreviewSchema,
      )
      const rowCounts: Record<string, number> = {}
      for (const table of res.tables) {
        rowCounts[table] = res.previewRows[table]?.length ?? 0
      }
      setAppPreviews((prev) => ({ ...prev, [appId]: { tables: res.tables, rowCounts } }))
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSurfaceBusy(false)
    }
  }

  const handleTogglePinMobile = async (appId: string, pinned: boolean) => {
    setSurfaceBusy(true)
    try {
      await call('/api/sovereign-apps/pin', { id: appId, pinnedMobile: pinned }, responses.ok)
      setSovereignApps((prev) =>
        prev.map((item) => (item.id === appId ? { ...item, pinnedMobile: pinned } : item)),
      )
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSurfaceBusy(false)
    }
  }

  const handleRollbackApp = async (appId: string, targetVersion: number) => {
    setSurfaceBusy(true)
    try {
      await call('/api/sovereign-apps/rollback', { id: appId, targetVersion }, Schema.Unknown)
      setSovereignApps((prev) =>
        prev.map((item) =>
          item.id === appId
            ? { ...item, activeVersion: targetVersion, status: 'rolled_back' }
            : item,
        ),
      )
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSurfaceBusy(false)
    }
  }

  const handleToggleMissionPause = async (programId: string, nextPaused: boolean) => {
    setSurfaceBusy(true)
    try {
      await call(
        nextPaused ? '/api/missions/pause' : '/api/missions/resume',
        { id: programId },
        responses.ok,
      )
      setMissionPrograms((prev) =>
        prev.map((item) =>
          item.id === programId
            ? {
                ...item,
                status: nextPaused ? 'paused' : 'active',
                charter: { ...item.charter, paused: nextPaused },
              }
            : item,
        ),
      )
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSurfaceBusy(false)
    }
  }

  const recommendation = useMemo(
    () => summarizeRecommendation(rows, evidenceSupported, uiText),
    [rows, evidenceSupported, uiText],
  )

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          paddingTop: 16,
          gap: 12,
        }}
      >
        <Text
          accessibilityRole="header"
          style={[styles.title, { fontSize: 20, flex: 1, minWidth: 0 }]}
        >
          {uiText('Frontier Labs')}
        </Text>
        <IconButton
          label={uiText('Close')}
          icon="close"
          variant="bordered"
          onPress={() => router.back()}
        />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        {!connected ? (
          <View style={[styles.card, { gap: 8 }]}>
            <Text style={styles.muted}>
              {uiText('Connect a computer to see recorded usage and account limits.')}
            </Text>
          </View>
        ) : (
          <View style={[styles.card, { gap: 10 }]}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Model scorecard')}</Text>
              <Action
                label={busy ? uiText('Loading…') : uiText('Refresh')}
                secondary
                disabled={busy}
                onPress={() => void loadScorecard()}
              />
            </View>

            {repositories.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                <Chip
                  label={uiText('All projects')}
                  selected={!selectedRepositoryId}
                  onPress={() => setSelectedRepositoryId(undefined)}
                />
                {repositories.map((repo) => (
                  <Chip
                    key={repo.id}
                    label={repo.name}
                    selected={selectedRepositoryId === repo.id}
                    onPress={() => setSelectedRepositoryId(repo.id)}
                  />
                ))}
              </ScrollView>
            )}

            {recommendation && (
              <View
                style={{
                  borderWidth: 0.5,
                  borderColor: colors.border,
                  borderRadius: 10,
                  padding: 10,
                  gap: 4,
                }}
              >
                {recommendation.kind === 'recommended' ? (
                  <>
                    <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>
                      {uiText('Advisory routing recommendation')}: {recommendation.modelLabel}
                    </Text>
                    <Text style={[styles.text, { fontSize: 13 }]}>{recommendation.detail}</Text>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {recommendation.advisoryNote}
                    </Text>
                  </>
                ) : recommendation.kind === 'none' ? (
                  <>
                    <Text style={[styles.text, { fontSize: 13 }]}>{recommendation.detail}</Text>
                    <Text style={[styles.muted, { fontSize: 12 }]}>
                      {recommendation.advisoryNote}
                    </Text>
                  </>
                ) : (
                  <Text style={[styles.muted, { fontSize: 12 }]}>{recommendation.detail}</Text>
                )}
              </View>
            )}

            {error ? (
              <Text style={{ color: colors.error, fontSize: 13 }}>{error}</Text>
            ) : rows.length === 0 && !busy ? (
              <Text style={styles.muted}>{uiText('No runs yet.')}</Text>
            ) : (
              rows.map((row) => {
                const tokensText =
                  evidenceSupported && row.tokenRuns === 0
                    ? '—'
                    : `${Math.round(row.avgTokens ?? 0).toLocaleString()} ${uiText('Tokens')}`
                const cost = formatScorecardCost(row, evidenceSupported, uiText)
                const costText = [cost.primary, cost.secondary].filter(Boolean).join(' · ')
                const verification = formatScorecardVerification(row, uiText)
                return (
                  <View
                    key={`${row.provider}:${row.model}:${row.mixedModels ? 'mixed' : 'single'}`}
                    style={{
                      borderTopWidth: 0.5,
                      borderColor: colors.border,
                      paddingTop: 8,
                      gap: 3,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text style={[styles.text, { fontWeight: '600', flexShrink: 1 }]}>
                        {row.provider} / {row.model}
                      </Text>
                      {evidenceSupported && row.routing?.status === 'recommended' && (
                        <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
                          {uiText('Recommended')}
                        </Text>
                      )}
                      {evidenceSupported && row.mixedModels && (
                        <Text style={[styles.muted, { fontSize: 12 }]}>{uiText('Mixed')}</Text>
                      )}
                    </View>
                    {evidenceSupported && (
                      <Text style={[styles.text, { fontSize: 12 }]}>
                        {`${uiText('Verified')}: ${[verification.primary, verification.secondary].filter(Boolean).join(' · ')}`}
                      </Text>
                    )}
                    <Text style={styles.muted}>
                      {`${row.runs} ${uiText('Runs')} · ${tokensText} · ${costText}`}
                    </Text>
                  </View>
                )
              })
            )}
          </View>
        )}

        {connected && (
          <>
            {sovereignApps.length > 0 ? (
              sovereignApps.map((app) => (
                <MobileSovereignAppCard
                  key={app.id}
                  supported={sovereignAppsSupported}
                  runnerSupported={sovereignAppRunnerSupported}
                  app={app}
                  preview={appPreviews[app.id] ?? null}
                  busy={surfaceBusy}
                  onTogglePinMobile={handleTogglePinMobile}
                  onRollback={handleRollbackApp}
                  onPreviewApp={handlePreviewApp}
                />
              ))
            ) : (
              <MobileSovereignAppCard
                supported={sovereignAppsSupported}
                runnerSupported={sovereignAppRunnerSupported}
                app={null}
                busy={surfaceBusy}
                onTogglePinMobile={handleTogglePinMobile}
                onRollback={handleRollbackApp}
              />
            )}

            <View style={[styles.card, { gap: 10 }]}>
              <Text style={[styles.text, { fontWeight: '600' }]}>
                {uiText('Background peer sync')}
              </Text>
              {!peerSyncAndRailsSupported ? (
                <Text style={styles.muted}>
                  {uiText(
                    'Update this computer to use background peer sync, active probing, and payment rails.',
                  )}
                </Text>
              ) : (
                <>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.text}>{uiText('Enable periodic peer sync')}</Text>
                      <Text style={[styles.muted, { fontSize: 12 }]}>
                        {peerSyncStatus
                          ? uiText(
                              '{value0} discovered peers · {value1} channel subscriptions · {value2} runs',
                              {
                                value0: String(peerSyncStatus.discoveredPeers.length),
                                value1: String(peerSyncStatus.config.meshwareSubscriptions.length),
                                value2: String(peerSyncStatus.totalRuns),
                              },
                            )
                          : uiText('Run one immediate sync cycle now.')}
                      </Text>
                    </View>
                    <Switch
                      value={peerSyncStatus?.config.enabled ?? false}
                      disabled={surfaceBusy}
                      onValueChange={(next) => void handleTogglePeerSync(next)}
                      accessibilityLabel={uiText('Enable periodic peer sync')}
                    />
                  </View>
                  <Action
                    secondary
                    disabled={surfaceBusy}
                    label={uiText('Sync now')}
                    onPress={() => void handleSyncPeersNow()}
                  />
                </>
              )}
            </View>

            {missionPrograms.length > 0 ? (
              missionPrograms.map((program) => (
                <MobileMissionProgramCard
                  key={program.id}
                  supported={missionProgramsSupported}
                  program={program}
                  busy={surfaceBusy}
                  onTogglePause={handleToggleMissionPause}
                />
              ))
            ) : (
              <MobileMissionProgramCard
                supported={missionProgramsSupported}
                program={null}
                busy={surfaceBusy}
                onTogglePause={handleToggleMissionPause}
              />
            )}

            <MobileTacticCommonsCard
              supported={tacticCommonsSupported}
              capsules={tacticCapsules}
              forks={tacticForks}
              verdicts={tacticVerdicts}
              trustedPeers={tacticTrustedPeers}
              busy={surfaceBusy}
              onRefresh={loadTacticCommons}
            />

            <MobileMeshwareChannelCard
              supported={meshwareProtocolSupported}
              channels={meshwareChannels}
              kernels={meshwareKernels}
              oracleGates={meshwareOracleGates}
              grants={meshwareGrants}
              settlements={meshwareSettlements}
              busy={surfaceBusy}
              onRefresh={loadMeshwareChannels}
            />
          </>
        )}
      </ScrollView>
    </View>
  )
}
