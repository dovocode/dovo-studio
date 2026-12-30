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
  captureBugCapsule,
  captureBrowserProtocolTraces,
  closePairRoom,
  compileHostProtocol,
  compileWitnessChoice,
  createClientVault,
  createLease,
  createMissionProgram,
  createSovereignApp,
  exportTacticCommonsBundle,
  fleetRoutes,
  issueMeshwarePeerGrant,
  issueSafeProbeLease,
  joinPairRoom,
  launchSovereignApp,
  liftProtocolToMeshware,
  listAllSovereignApps,
  listBenchmarks,
  listBugCapsules,
  listClientVaults,
  listCompiledProtocols,
  listDecisions,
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
  previewStackPlan,
  querySovereignApp,
  readArchitecture,
  readAutopilotBudget,
  readBotRecording,
  readClientVaultIsolation,
  readPairRoom,
  readEgressAudit,
  readEgressOverview,
  readEgressPolicy,
  readFileLocks,
  readIntentDiff,
  readKnowledgeSync,
  readMorningBrief,
  reindexKnowledgeByRepository,
  removeCompiledBelief,
  resolveDecision,
  resolveProofIdentity,
  revokeLease,
  revokeMeshwarePeerGrant,
  revokeSafeProbeLease,
  revokeTacticCommonsPeer,
  rollbackMeshwareKernel,
  rollbackSovereignApp,
  rollbackSovereignAppToVersion,
  runActiveProtocolProbe,
  runRedTeamReview,
  saveBenchmark,
  saveEgressPolicy,
  searchKnowledge,
  searchKnowledgeByRepository,
  searchKnowledgeGlobal,
  sendToPairRoom,
  setBotRecording,
  setLessonStatus,
  setLocalModelLoaded,
  setMissionPaused,
  signProof,
  subscribeMeshwarePeerSync,
  syncTacticCommonsPeer,
  toggleCompiledBelief,
  trustTacticCommonsPeer,
  unsubscribeMeshwarePeerSync,
  verifyMeshwareOracleGate,
  verifyProof,
  type FleetClient,
} from './fleet-client'
import type { WorkspaceRequest } from './workspace/context'

const current = {
  knowledgeBrainSupported: true,
  knowledgeBrainGlobalSearchSupported: true,
  proofIdentityResolutionSupported: true,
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
  peerSyncSupported: true,
} as RuntimeSnapshot

const calls: Record<string, (client: FleetClient) => Promise<unknown>> = {
  searchKnowledge: (client) => searchKnowledge(client, 'task', { query: 'reconnect', limit: 5 }),
  searchKnowledgeByRepository: (client) =>
    searchKnowledgeByRepository(client, 'repo', { query: 'reconnect', limit: 5 }),
  reindexKnowledgeByRepository: (client) => reindexKnowledgeByRepository(client, 'repo'),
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
  signProof: (client) => signProof(client, 'task', 'a'.repeat(40)),
  resolveProofIdentity: (client) =>
    resolveProofIdentity(client, 'task', {
      checkoutId: 'linked-1',
      expectedTreeOid: 'b'.repeat(40),
    }),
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
  liftProtocolToMeshware: (client) => liftProtocolToMeshware(client, 'proto-1'),
  runActiveProtocolProbe: (client) =>
    runActiveProtocolProbe(client, 'lease-1', 'http://portal.local:8080', { autoCompile: true }),
  listMeshwareChannels,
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
      label: 'Positive revision count',
      checkCode: '(nextState.revision || 1) > 0',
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

  it('uses global knowledge search when supported and falls back safely on older runtimes', async () => {
    const request = vi.fn(async () => ({ hits: [] }))
    await searchKnowledgeGlobal(client(current, request as unknown as WorkspaceRequest), 'vault', {
      repositoryId: 'repo-1',
      limit: 0,
    })
    expect(request).toHaveBeenCalledWith(
      '/api/knowledge-brain/search?q=vault&repositoryId=repo-1&limit=0',
      undefined,
      expect.anything(),
      'GET',
    )

    const fallbackRequest = vi.fn(async () => ({ hits: [] }))
    const olderSnapshot = { knowledgeBrainSupported: true } as RuntimeSnapshot
    const unscoped = await searchKnowledgeGlobal(
      client(olderSnapshot, fallbackRequest as unknown as WorkspaceRequest),
      'vault',
    )
    expect(unscoped).toEqual({ status: 'ready', data: { hits: [] } })
    const scoped = await searchKnowledgeGlobal(
      client(olderSnapshot, fallbackRequest as unknown as WorkspaceRequest),
      'vault',
      { repositoryId: 'repo-1', limit: 4 },
    )
    expect(scoped).toEqual({ status: 'ready', data: { hits: [] } })
    expect(fallbackRequest).not.toHaveBeenCalled()
  })

  it('reads egress overview via POST compatibility routes, lists all sovereign apps, and manages peer sync subscriptions', async () => {
    const request = vi.fn(
      async (_path: string, body?: unknown, _schema?: unknown, _method?: string) => {
        const cmd = (body as { command?: { action?: string } } | undefined)?.command?.action
        if (cmd === 'get_policy') return { policy: { scopeId: 'bot-1' } }
        if (cmd === 'audit_log') return { entries: [] }
        return { ok: true }
      },
    )
    const fleet = client(current, request as unknown as WorkspaceRequest)

    const overview = await readEgressOverview(fleet, { scopeKind: 'bot', scopeId: 'bot-1' })
    expect(overview).toEqual({
      status: 'ready',
      data: { policy: { scopeId: 'bot-1' }, audit: [] },
    })
    await listAllSovereignApps(fleet)
    await subscribeMeshwarePeerSync(fleet, {
      channelId: 'ch-1',
      peerUrl: 'http://100.64.0.10:3000',
      actorId: 'client',
    })
    await unsubscribeMeshwarePeerSync(fleet, 'ch-1', 'http://100.64.0.10:3000')
    await expect(unsubscribeMeshwarePeerSync(fleet, 'ch-1', '')).rejects.toThrow(
      'Peer address cannot be empty',
    )

    expect(request.mock.calls.map((c) => [c[0], c[1], c[3]])).toEqual([
      [
        fleetRoutes['egress-proxy'],
        { command: { action: 'get_policy', scopeKind: 'bot', scopeId: 'bot-1' } },
        undefined,
      ],
      [
        fleetRoutes['egress-proxy'],
        { command: { action: 'audit_log', scopeId: 'bot-1', scopeKind: 'bot', limit: 50 } },
        undefined,
      ],
      ['/api/sovereign-apps', undefined, 'GET'],
      [
        '/api/peer-sync',
        {
          action: 'subscribe',
          channelId: 'ch-1',
          peerUrl: 'http://100.64.0.10:3000',
          actorId: 'client',
        },
        undefined,
      ],
      [
        '/api/peer-sync',
        { action: 'unsubscribe', channelId: 'ch-1', peerUrl: 'http://100.64.0.10:3000' },
        undefined,
      ],
    ])

    const emptyRequest = vi.fn()
    const olderFleet = client({} as RuntimeSnapshot, emptyRequest)
    expect(
      await readEgressOverview(olderFleet, { scopeKind: 'bot', scopeId: 'bot-1' }),
    ).toMatchObject({ status: 'unavailable', reason: 'update' })
    expect(await listAllSovereignApps(olderFleet)).toMatchObject({
      status: 'unavailable',
      reason: 'update',
    })
    expect(
      await subscribeMeshwarePeerSync(olderFleet, {
        channelId: 'ch-1',
        peerUrl: 'http://100.64.0.10:3000',
        actorId: 'client',
      }),
    ).toMatchObject({ status: 'unavailable', reason: 'update' })
    expect(emptyRequest).not.toHaveBeenCalled()
  })

  it('uses version-checked SovereignApp rollback and gates proof identity resolution', async () => {
    const request = vi.fn(async () => ({ app: { id: 'app-1' } }))
    const fleet = client(current, request as unknown as WorkspaceRequest)
    await rollbackSovereignAppToVersion(fleet, 'app-1', 2)
    expect(request).toHaveBeenCalledWith(
      '/api/sovereign-apps/rollback',
      { id: 'app-1', targetVersion: 2 },
      expect.anything(),
    )

    const olderFleet = client(
      { signedProofLedgerSupported: true } as RuntimeSnapshot,
      vi.fn() as unknown as WorkspaceRequest,
    )
    expect(await resolveProofIdentity(olderFleet, 'task')).toMatchObject({
      status: 'unavailable',
      reason: 'update',
    })
  })
})
