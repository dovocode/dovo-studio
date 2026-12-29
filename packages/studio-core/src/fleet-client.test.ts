import { describe, expect, it, vi } from 'vite-plus/test'
import {
  bugCapsuleToolInputSchema,
  capabilityLeaseToolInputSchema,
  clientVaultToolInputSchema,
  counterfactualSovereigntyToolInputSchema,
  decisionDeckToolInputSchema,
  decode,
  decodeResult,
  egressProxyToolInputSchema,
  frontierOpsToolInputSchema,
  knowledgeBrainToolInputSchema,
  meshwareToolInputSchema,
  missionProgramToolInputSchema,
  proofLedgerToolInputSchema,
  protocolCompilerToolInputSchema,
  sovereignAppToolInputSchema,
  tacticCommonsToolInputSchema,
  type RuntimeSnapshot,
} from '@dovo/protocol'
import {
  addCompiledBelief,
  attachWitnessToMeshwareChannel,
  bootstrapMilestoneEscrowChannel,
  captureBugCapsule,
  captureBrowserProtocolTraces,
  closePairRoom,
  compileHostProtocol,
  compileWitnessChoice,
  confirmEscrowSettlement,
  createClientVault,
  createLease,
  createMissionProgram,
  createSovereignApp,
  executeEscrowSettlement,
  exportTacticCommonsBundle,
  fleetRoutes,
  issueMeshwarePeerGrant,
  issueSafeProbeLease,
  joinPairRoom,
  launchSovereignApp,
  liftProtocolToMeshware,
  listBenchmarks,
  listBugCapsules,
  listClientVaults,
  listCompiledProtocols,
  listDecisions,
  listEscrowSettlements,
  listLeases,
  listLessons,
  listLocalModels,
  listMeshwareChannels,
  listMissionPrograms,
  listSignedCommits,
  listSovereignApps,
  listSovereigntyState,
  listTacticCommons,
  openPairRoom,
  pinSovereignApp,
  prepareEscrowSettlement,
  previewStackPlan,
  querySovereignApp,
  readArchitecture,
  readAutopilotBudget,
  readBillingReport,
  readBotRecording,
  readClientVaultIsolation,
  readPairRoom,
  readEgressAudit,
  readEgressPolicy,
  readFileLocks,
  readIntentDiff,
  readKnowledgeSync,
  readMorningBrief,
  refundEscrowSettlement,
  removeCompiledBelief,
  resolveDecision,
  revokeLease,
  revokeMeshwarePeerGrant,
  revokeSafeProbeLease,
  revokeTacticCommonsPeer,
  rollbackMeshwareKernel,
  rollbackSovereignApp,
  runActiveProtocolProbe,
  runRedTeamReview,
  saveBenchmark,
  saveEgressPolicy,
  searchKnowledge,
  sendToPairRoom,
  setBotRecording,
  setLessonStatus,
  setLocalModelLoaded,
  setMissionPaused,
  syncTacticCommonsPeer,
  toggleCompiledBelief,
  trustTacticCommonsPeer,
  verifyMeshwareOracleGate,
  verifyProof,
  type FleetClient,
} from './fleet-client'
import type { WorkspaceRequest } from './workspace/context'

const current = {
  knowledgeBrainSupported: true,
  egressProxySupported: true,
  capabilityLeasesSupported: true,
  decisionDeckSupported: true,
  bugCapsuleSupported: true,
  signedProofLedgerSupported: true,
  sovereignAppsSupported: true,
  missionProgramsSupported: true,
  clientVaultsSupported: true,
  frontierWorkflowsSupported: true,
  tacticCommonsSupported: true,
  counterfactualSovereigntySupported: true,
  protocolCompilerSupported: true,
  meshwareProtocolSupported: true,
  proofCarryingProtocolsSupported: true,
  sovereignAppRunnerSupported: true,
  peerSyncAndRailsSupported: true,
} as RuntimeSnapshot

const calls: Record<string, (client: FleetClient) => Promise<unknown>> = {
  searchKnowledge: (client) => searchKnowledge(client, 'task', { query: 'reconnect', limit: 5 }),
  listLessons: (client) => listLessons(client, 'task'),
  setLessonStatus: (client) => setLessonStatus(client, 'task', 'lesson', 'accepted'),
  readKnowledgeSync: (client) => readKnowledgeSync(client, 'task'),
  listLeases: (client) => listLeases(client, { taskId: 'task' }),
  createLease: (client) =>
    createLease(
      client,
      { repositoryId: 'repo' },
      { label: 'Tests', commandPrefixes: ['pnpm test'], durationMinutes: 60 },
    ),
  revokeLease: (client) => revokeLease(client, 'lease'),
  readEgressPolicy: (client) =>
    readEgressPolicy(client, { scopeId: 'repo', scopeKind: 'repository' }),
  saveEgressPolicy: (client) =>
    saveEgressPolicy(client, {
      scopeId: 'repo',
      scopeKind: 'repository',
      mode: 'allowlisted',
      allowedDomains: ['registry.npmjs.org'],
      blockedDomains: [],
      allowLocalNetwork: true,
    }),
  readEgressAudit: (client) => readEgressAudit(client, 'repo'),
  listDecisions,
  resolveDecision: (client) =>
    resolveDecision(client, { itemId: 'item', requestId: 'request', decision: 'approve' }),
  readMorningBrief: (client) => readMorningBrief(client),
  readAutopilotBudget,
  captureBugCapsule: (client) =>
    captureBugCapsule(client, { taskId: 'task', url: 'http://localhost:3000' }),
  listBugCapsules: (client) => listBugCapsules(client, 'task'),
  listSignedCommits: (client) => listSignedCommits(client, 'task'),
  verifyProof: (client) => verifyProof(client, 'task', 'a'.repeat(40)),
  listSovereignApps: (client) => listSovereignApps(client, 'repo'),
  createSovereignApp: (client) =>
    createSovereignApp(client, 'repo', {
      slug: 'prices',
      name: 'Prices',
      uiEntryKind: 'a2ui',
      uiSource: '{}',
    }),
  rollbackSovereignApp: (client) => rollbackSovereignApp(client, 'repo', 'app'),
  pinSovereignApp: (client) => pinSovereignApp(client, 'repo', 'app', { pinnedDesktop: false }),
  launchSovereignApp: (client) => launchSovereignApp(client, 'app', 'repo'),
  querySovereignApp: (client) => querySovereignApp(client, 'app', 'SELECT 1', 'repo'),
  listMissionPrograms,
  createMissionProgram: (client) =>
    createMissionProgram(client, {
      name: 'Reliability',
      repositoryIds: ['repo'],
      dailySpendCapUsd: 5,
      dailyRetryCap: 3,
    }),
  setMissionPaused: (client) => setMissionPaused(client, 'program', true),
  listClientVaults,
  createClientVault: (client) =>
    createClientVault(client, { name: 'Acme', repositoryIds: ['repo'], strictIsolation: true }),
  readBillingReport: (client) => readBillingReport(client, 'vault'),
  readClientVaultIsolation: (client) => readClientVaultIsolation(client, 'vault'),
  readIntentDiff: (client) => readIntentDiff(client, { taskId: 'task' }),
  previewStackPlan: (client) => previewStackPlan(client, { taskId: 'task' }),
  runRedTeamReview: (client) => runRedTeamReview(client, { taskId: 'task' }),
  readFileLocks: (client) => readFileLocks(client, 'repo'),
  readArchitecture: (client) => readArchitecture(client, 'task'),
  listLocalModels,
  setLocalModelLoaded: (client) => setLocalModelLoaded(client, false),
  listBenchmarks: (client) => listBenchmarks(client, 'repo'),
  saveBenchmark: (client) =>
    saveBenchmark(client, 'task', { name: 'Fix login', verifyCommand: 'pnpm test' }),
  openPairRoom: (client) => openPairRoom(client, 'task'),
  joinPairRoom: (client) => joinPairRoom(client, 'task', 'room', 'code'),
  sendToPairRoom: (client) =>
    sendToPairRoom(client, 'task', 'room', { kind: 'encrypted_comment', data: 'AAAA' }),
  readPairRoom: (client) => readPairRoom(client, 'task', 'room', 3),
  closePairRoom: (client) => closePairRoom(client, 'task', 'room'),
  readBotRecording: (client) => readBotRecording(client, 'bot'),
  setBotRecording: (client) => setBotRecording(client, 'bot', true),
  listTacticCommons,
  listSovereigntyState: (client) => listSovereigntyState(client, { taskId: 'task' }),
  compileWitnessChoice: (client) => compileWitnessChoice(client, 'task', 'witness-1', 'left'),
  addCompiledBelief: (client) =>
    addCompiledBelief(
      client,
      { repositoryId: 'repo' },
      {
        label: 'Block force push',
        matcherKind: 'command_prefix',
        pattern: 'git push --force',
        effect: 'deny',
        reason: 'Require manual force push.',
      },
    ),
  toggleCompiledBelief: (client) => toggleCompiledBelief(client, 'belief-1', false),
  removeCompiledBelief: (client) => removeCompiledBelief(client, 'belief-1'),
  listCompiledProtocols: (client) => listCompiledProtocols(client, 'portal.local'),
  issueSafeProbeLease: (client) => issueSafeProbeLease(client, 'portal.local', { maxRequests: 10 }),
  revokeSafeProbeLease: (client) => revokeSafeProbeLease(client, 'lease-1'),
  compileHostProtocol: (client) => compileHostProtocol(client, 'portal.local'),
  captureBrowserProtocolTraces: (client) =>
    captureBrowserProtocolTraces(client, 'portal.local', { taskId: 'task' }),
  liftProtocolToMeshware: (client) =>
    liftProtocolToMeshware(client, 'proto-1', { totalQuota: 1000 }),
  listEscrowSettlements: (client) => listEscrowSettlements(client, 'ch-1'),
  prepareEscrowSettlement: (client) =>
    prepareEscrowSettlement(client, {
      channelId: 'ch-1',
      amount: 500,
      currency: 'EUR',
      rail: 'manual_sepa',
      invoiceRef: 'INV-1',
      milestoneKey: 'milestone-1',
    }),
  confirmEscrowSettlement: (client) => confirmEscrowSettlement(client, 'settle-1', 'SEPA-001'),
  executeEscrowSettlement: (client) => executeEscrowSettlement(client, 'settle-1'),
  refundEscrowSettlement: (client) => refundEscrowSettlement(client, 'settle-1', 'Client dispute'),
  runActiveProtocolProbe: (client) =>
    runActiveProtocolProbe(client, 'lease-1', 'http://portal.local:8080', { autoCompile: true }),
  listMeshwareChannels,
  bootstrapMilestoneEscrowChannel: (client) =>
    bootstrapMilestoneEscrowChannel(client, {
      name: 'Client Portal Delivery',
      totalBudgetCents: 250000,
      currency: 'EUR',
    }),
  issueMeshwarePeerGrant: (client) =>
    issueMeshwarePeerGrant(client, {
      channelId: 'ch-1',
      actorId: 'client',
      lensId: 'client-lens',
      label: 'Client portal review',
      allowedTransitions: ['approve_milestone'],
      durationHours: 48,
    }),
  revokeMeshwarePeerGrant: (client) => revokeMeshwarePeerGrant(client, 'mgrant-1'),
  attachWitnessToMeshwareChannel: (client) =>
    attachWitnessToMeshwareChannel(client, {
      channelId: 'ch-1',
      witnessId: 'w-1',
      label: 'Positive invoice amount',
      checkCode: '(nextState.invoiceAmountCents || 1) > 0',
    }),
  rollbackMeshwareKernel: (client) => rollbackMeshwareKernel(client, 'ch-1'),
  verifyMeshwareOracleGate: (client) =>
    verifyMeshwareOracleGate(client, {
      channelId: 'ch-1',
      patchDigest: 'a'.repeat(64),
      testDigest: 'b'.repeat(64),
      oraclePassed: true,
    }),
  exportTacticCommonsBundle: (client) => exportTacticCommonsBundle(client, true),
  trustTacticCommonsPeer: (client) =>
    trustTacticCommonsPeer(client, {
      peerId: 'peer-a',
      name: 'Peer A',
      publicKeyBase64: 'A'.repeat(60),
      maxImportsPerHour: 20,
    }),
  revokeTacticCommonsPeer: (client) => revokeTacticCommonsPeer(client, 'peer-a'),
  syncTacticCommonsPeer: (client) =>
    syncTacticCommonsPeer(client, 'http://100.64.0.10:3000/api/tactic-commons/bundle'),
}

const inputSchemas = {
  [fleetRoutes['knowledge-brain']]: knowledgeBrainToolInputSchema,
  [fleetRoutes['egress-proxy']]: egressProxyToolInputSchema,
  [fleetRoutes['capability-leases']]: capabilityLeaseToolInputSchema,
  [fleetRoutes['decision-deck']]: decisionDeckToolInputSchema,
  [fleetRoutes['bug-capsule']]: bugCapsuleToolInputSchema,
  [fleetRoutes['proof-ledger']]: proofLedgerToolInputSchema,
  [fleetRoutes['sovereign-apps']]: sovereignAppToolInputSchema,
  [fleetRoutes['mission-programs']]: missionProgramToolInputSchema,
  [fleetRoutes['client-vaults']]: clientVaultToolInputSchema,
  [fleetRoutes['frontier-workflows']]: frontierOpsToolInputSchema,
  [fleetRoutes['tactic-commons']]: tacticCommonsToolInputSchema,
  [fleetRoutes['counterfactual-sovereignty']]: counterfactualSovereigntyToolInputSchema,
  [fleetRoutes['protocol-compiler']]: protocolCompilerToolInputSchema,
  [fleetRoutes.meshware]: meshwareToolInputSchema,
}

const client = (snapshot: RuntimeSnapshot, request: WorkspaceRequest): FleetClient => ({
  snapshot,
  request,
  uiText: (text) => text,
})

describe('fleet client', () => {
  it.each(Object.entries(calls))('sends a valid request for %s', async (_, call) => {
    const request = vi.fn(async () => undefined)
    await call(client(current, request as unknown as WorkspaceRequest))
    expect(request).toHaveBeenCalledTimes(1)
    const [path, body] = request.mock.calls[0] as unknown as [string, { command: unknown }]
    const schema = inputSchemas[path as keyof typeof inputSchemas]
    if (!schema) throw new Error(`Unknown route ${path}`)
    expect(decodeResult(schema, body.command)).toMatchObject({ success: true })
  })

  it.each(Object.entries(calls))('%s sends nothing to an older runtime', async (_, call) => {
    const request = vi.fn()
    const result = await call(client({} as RuntimeSnapshot, request))
    expect(request).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      status: 'unavailable',
      reason: 'update',
      message: expect.stringMatching(/^Update this computer to use /),
    })
  })

  it('names the thread or project next to the command, as the computer expects', async () => {
    const request = vi.fn(async () => undefined)
    await verifyProof(client(current, request as unknown as WorkspaceRequest), 'task', 'abcdef0')
    await listSovereignApps(client(current, request as unknown as WorkspaceRequest), 'repo')
    await listDecisions(client(current, request as unknown as WorkspaceRequest))
    expect(request.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      { taskId: 'task', command: { action: 'verify', commitSha: 'abcdef0' } },
      { repositoryId: 'repo', command: { action: 'list' } },
      { command: { action: 'list' } },
    ])
  })

  it('sends device-only data outside the command that agents share', async () => {
    const request = vi.fn(async () => undefined)
    const fleet = client(current, request as unknown as WorkspaceRequest)
    await setLocalModelLoaded(fleet, true)
    await joinPairRoom(fleet, 'task', 'room', 'code')
    await setBotRecording(fleet, 'bot', false)
    expect(request.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      { command: { action: 'local_models', target: 'load' } },
      {
        taskId: 'task',
        command: { action: 'pair_room' },
        details: { operation: 'join', roomId: 'room', pairingCode: 'code' },
      },
      { taskId: 'bot', command: { action: 'bot_dvr', botId: 'bot' }, details: { enabled: false } },
    ])
  })

  it('rejects a reply that does not match the contract', async () => {
    const request: WorkspaceRequest = async (_path, _input, schema) =>
      decode(schema, { leases: [{ id: 'lease' }] })
    await expect(listLeases(client(current, request))).rejects.toThrow()
  })

  it('reports a failed request as an error, never as an old version', async () => {
    const request: WorkspaceRequest = async () => {
      throw new Error('The computer is offline.')
    }
    await expect(listDecisions(client(current, request))).rejects.toThrow(
      'The computer is offline.',
    )
  })
})
