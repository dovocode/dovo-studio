import { Schema } from 'effect'
import {
  autopilotBudgetSchema,
  architectureTwinNodeSchema,
  behavioralForkSchema,
  blindedOracleGateSchema,
  blindProvingVerdictSchema,
  botDvrFrameSchema,
  bugCapsuleSchema,
  capabilityLeaseSchema,
  clientVaultSchema,
  compiledBeliefSchema,
  compiledProtocolServerSchema,
  darkCodeReportSchema,
  decisionDeckItemSchema,
  decisionDeckResolutionSchema,
  distinguishingWitnessSchema,
  egressAuditEntrySchema,
  egressPolicySchema,
  episodicLessonSchema,
  federatedMemorySyncPolicySchema,
  fileCollisionAlertSchema,
  fileOwnershipClaimSchema,
  intentDiffGroupSchema,
  knowledgeSearchHitSchema,
  localModelPoolEntrySchema,
  meshwareChannelSchema,
  meshwarePeerGrantSchema,
  missionProgramSchema,
  morningExecutiveBriefSchema,
  mutableArray,
  mutableStruct,
  pairReviewRoomSchema,
  privateEvalBenchmarkSchema,
  protocolKernelSchema,
  redTeamFindingSchema,
  safeProbeLeaseSchema,
  sovereignAppSchema,
  stackedPrSliceSchema,
  tacticCapsuleSchema,
  tacticCommonsBundleSchema,
  tacticPeerTrustSchema,
  wireTraceEventSchema,
  type BugCapsuleToolInput,
  type CapabilityLeaseToolInput,
  type ClientVaultToolInput,
  type CounterfactualSovereigntyToolInput,
  type DecisionDeckToolInput,
  type EgressPolicy,
  type EgressProxyToolInput,
  type FrontierOpsToolInput,
  type KnowledgeBrainToolInput,
  type MeshwareToolInput,
  type MissionProgramToolInput,
  type ProofLedgerToolInput,
  type ProtocolCompilerToolInput,
  type RuntimeSnapshot,
  type SovereignAppToolInput,
  type TacticCommonsToolInput,
} from '@dovo/protocol'
import type { InterfaceValues } from './interface-language'
import { fleetFeatureAccess, type FleetFeature } from './fleet-capabilities'
import type { WorkspaceRequest } from './workspace/context'

/** One owner computer: requests and its snapshot must belong to the same connection. */
export type FleetClient = {
  request: WorkspaceRequest
  snapshot: RuntimeSnapshot | null | undefined
  uiText: (text: string, values?: InterfaceValues) => string
}

/** Unavailable is an expected answer from an older computer. Failed requests still throw. */
export type FleetResult<T> =
  | { status: 'ready'; data: T }
  | { status: 'unavailable'; reason: 'connect' | 'update'; message: string }

type FleetInputs = {
  'knowledge-brain': KnowledgeBrainToolInput
  'egress-proxy': EgressProxyToolInput
  'capability-leases': CapabilityLeaseToolInput
  'decision-deck': DecisionDeckToolInput
  'bug-capsule': BugCapsuleToolInput
  'proof-ledger': ProofLedgerToolInput
  'sovereign-apps': SovereignAppToolInput
  'mission-programs': MissionProgramToolInput
  'client-vaults': ClientVaultToolInput
  'frontier-workflows': FrontierOpsToolInput
  'tactic-commons': TacticCommonsToolInput
  'counterfactual-sovereignty': CounterfactualSovereigntyToolInput
  'protocol-compiler': ProtocolCompilerToolInput
  meshware: MeshwareToolInput
}
type FleetRoute = keyof FleetInputs

/** Must match `devicePath` in packages/runtime/src/agent-tools/domain-tools.ts. */
export const fleetRoutes = {
  'knowledge-brain': '/api/knowledge-brain',
  'egress-proxy': '/api/egress-proxy',
  'capability-leases': '/api/capability-lease',
  'decision-deck': '/api/decision-deck',
  'bug-capsule': '/api/bug-capsule',
  'proof-ledger': '/api/proof-ledger',
  'sovereign-apps': '/api/sovereign-app',
  'mission-programs': '/api/mission-program',
  'client-vaults': '/api/client-vault',
  'frontier-workflows': '/api/frontier-ops',
  'tactic-commons': '/api/tactic-commons',
  'counterfactual-sovereignty': '/api/counterfactual-sovereignty',
  'protocol-compiler': '/api/protocol-compiler',
  meshware: '/api/meshware',
} as const satisfies Record<
  Exclude<
    FleetFeature,
    | 'extensions-v2'
    | 'proof-carrying-protocols'
    | 'sovereign-app-runner'
    | 'peer-sync'
    | 'captains'
    | 'captain-attach'
    | 'director-v2'
    | 'director-takeover'
  >,
  string
>

/** What a command acts on. The computer rejects a command outside this thread or project. */
export type FleetTarget = { taskId?: string; repositoryId?: string }

async function callFleet<F extends FleetRoute, S extends Schema.Codec<unknown, unknown>>(
  { request, snapshot, uiText }: FleetClient,
  feature: F,
  command: FleetInputs[F],
  schema: S,
  { taskId, repositoryId }: FleetTarget = {},
  /** Extra data that only a paired device can send. Agents cannot use it. */
  details?: Record<string, unknown>,
  requiredFeature?: FleetFeature,
): Promise<FleetResult<S['Type']>> {
  const access = fleetFeatureAccess(snapshot, requiredFeature ?? feature, uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  const body = {
    ...(taskId ? { taskId } : {}),
    ...(repositoryId ? { repositoryId } : {}),
    command,
    ...(details ? { details } : {}),
  }
  return { status: 'ready', data: await request(fleetRoutes[feature], body, schema) }
}

const lessons = mutableStruct({ lessons: mutableArray(episodicLessonSchema) })
const lesson = mutableStruct({ lesson: episodicLessonSchema })
const hits = mutableStruct({ hits: mutableArray(knowledgeSearchHitSchema) })
const syncPolicy = mutableStruct({ policy: federatedMemorySyncPolicySchema })

/** Lessons cite files, so the computer reads them through one thread's checkout. */
export const searchKnowledge = (
  client: FleetClient,
  taskId: string,
  input: { query: string; limit?: number },
) => callFleet(client, 'knowledge-brain', { action: 'search', ...input }, hits, { taskId })
export const searchKnowledgeByRepository = (
  client: FleetClient,
  repositoryId: string,
  input: { query: string; limit?: number },
) => callFleet(client, 'knowledge-brain', { action: 'search', ...input }, hits, { repositoryId })
export const reindexKnowledgeByRepository = (client: FleetClient, repositoryId: string) =>
  callFleet(
    client,
    'knowledge-brain',
    { action: 'index' },
    mutableStruct({ indexed: Schema.Number }),
    { repositoryId },
  )
export async function searchKnowledgeGlobal(
  client: FleetClient,
  query: string,
  options?: { repositoryId?: string; limit?: number },
): Promise<FleetResult<typeof hits.Type>> {
  const access = fleetFeatureAccess(client.snapshot, 'knowledge-brain', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  if (client.snapshot?.knowledgeBrainGlobalSearchSupported) {
    const params = new URLSearchParams({ q: query })
    if (options?.repositoryId) params.set('repositoryId', options.repositoryId)
    if (options?.limit !== undefined) params.set('limit', String(options.limit))
    return {
      status: 'ready',
      data: await client.request(
        `/api/knowledge-brain/search?${params.toString()}`,
        undefined,
        hits,
        'GET',
      ),
    }
  }
  return { status: 'ready', data: { hits: [] } }
}
export const listLessons = (client: FleetClient, taskId: string) =>
  callFleet(client, 'knowledge-brain', { action: 'list_lessons' }, lessons, { taskId })
export const setLessonStatus = (
  client: FleetClient,
  taskId: string,
  lessonId: string,
  status: 'proposed' | 'accepted' | 'dismissed',
) =>
  callFleet(client, 'knowledge-brain', { action: 'set_lesson_status', lessonId, status }, lesson, {
    taskId,
  })
export const readKnowledgeSync = (client: FleetClient, taskId: string) =>
  callFleet(client, 'knowledge-brain', { action: 'sync_status' }, syncPolicy, { taskId })

const leases = mutableStruct({ leases: mutableArray(capabilityLeaseSchema) })
const lease = mutableStruct({ lease: capabilityLeaseSchema })

export const listLeases = (client: FleetClient, target: FleetTarget = {}) =>
  callFleet(client, 'capability-leases', { action: 'list' }, leases, target)
export type NewLease = Pick<
  CapabilityLeaseToolInput,
  'label' | 'pathGlobs' | 'commandPrefixes' | 'domains' | 'durationMinutes'
>
export const createLease = (client: FleetClient, target: FleetTarget, input: NewLease) =>
  callFleet(client, 'capability-leases', { action: 'propose', ...input }, lease, target)
export const revokeLease = (client: FleetClient, leaseId: string) =>
  callFleet(client, 'capability-leases', { action: 'revoke', leaseId }, lease)

const policy = mutableStruct({ policy: egressPolicySchema })
const auditLog = mutableStruct({ entries: mutableArray(egressAuditEntrySchema) })

export type EgressScope = Pick<EgressPolicy, 'scopeId' | 'scopeKind'>
export const readEgressPolicy = (client: FleetClient, scope: EgressScope) =>
  callFleet(client, 'egress-proxy', { action: 'get_policy', ...scope }, policy)
export const saveEgressPolicy = (
  client: FleetClient,
  {
    scopeId,
    scopeKind,
    mode,
    allowedDomains,
    blockedDomains,
    allowLocalNetwork,
  }: Omit<EgressPolicy, 'credentialInjections' | 'updatedAt'>,
) =>
  callFleet(
    client,
    'egress-proxy',
    {
      action: 'set_policy',
      scopeId,
      scopeKind,
      mode,
      allowedDomains,
      blockedDomains,
      allowLocalNetwork,
    },
    policy,
  )
export const readEgressAudit = (
  client: FleetClient,
  scopeId: string,
  limit = 50,
  scopeKind?: EgressScope['scopeKind'],
) =>
  callFleet(
    client,
    'egress-proxy',
    {
      action: 'audit_log',
      scopeId,
      ...(scopeKind ? { scopeKind } : {}),
      limit,
    },
    auditLog,
  )

const egressOverview = mutableStruct({
  policy: egressPolicySchema,
  audit: mutableArray(egressAuditEntrySchema),
})
export type EgressOverviewData = typeof egressOverview.Type

export async function readEgressOverview(
  client: FleetClient,
  scope: EgressScope,
): Promise<FleetResult<EgressOverviewData>> {
  const access = fleetFeatureAccess(client.snapshot, 'egress-proxy', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  const [policyRes, auditRes] = await Promise.all([
    readEgressPolicy(client, scope),
    readEgressAudit(client, scope.scopeId, 50, scope.scopeKind),
  ])
  if (policyRes.status !== 'ready') return policyRes
  if (auditRes.status !== 'ready') return auditRes
  return {
    status: 'ready',
    data: {
      policy: policyRes.data.policy,
      audit: auditRes.data.entries,
    },
  }
}

const deckItems = mutableStruct({ items: mutableArray(decisionDeckItemSchema) })
const resolution = mutableStruct({ resolution: decisionDeckResolutionSchema })
const brief = mutableStruct({ brief: morningExecutiveBriefSchema })
const budget = mutableStruct({ budget: autopilotBudgetSchema })

export const listDecisions = (client: FleetClient) =>
  callFleet(client, 'decision-deck', { action: 'list' }, deckItems)
/** Send the same `requestId` again after a lost reply. The computer returns the first receipt. */
export const resolveDecision = (
  client: FleetClient,
  input: Required<Pick<DecisionDeckToolInput, 'itemId' | 'requestId' | 'decision'>> &
    Pick<DecisionDeckToolInput, 'note'>,
) => callFleet(client, 'decision-deck', { action: 'resolve', ...input }, resolution)
export const readMorningBrief = (client: FleetClient, periodHours = 12) =>
  callFleet(client, 'decision-deck', { action: 'morning_brief', periodHours }, brief)
export const readAutopilotBudget = (client: FleetClient) =>
  callFleet(client, 'decision-deck', { action: 'budget_status' }, budget)

const capsule = mutableStruct({ capsule: bugCapsuleSchema })
const capsules = mutableStruct({ capsules: mutableArray(bugCapsuleSchema) })

export const captureBugCapsule = (
  client: FleetClient,
  { taskId, url, summary }: { taskId: string; url: string; summary?: string },
) =>
  callFleet(
    client,
    'bug-capsule',
    { action: 'capture', url, ...(summary ? { summary } : {}) },
    capsule,
    { taskId },
  )
export const listBugCapsules = (client: FleetClient, taskId?: string) =>
  callFleet(client, 'bug-capsule', { action: 'list' }, capsules, { taskId })

const signedCommits = mutableStruct({ commits: mutableArray(Schema.String) })
const verification = Schema.Union([
  mutableStruct({
    valid: Schema.Literal(true),
    commitSha: Schema.String,
    checks: Schema.Number,
    failed: Schema.Number,
  }),
  mutableStruct({ valid: Schema.Literal(false), reason: Schema.String }),
])
export type ProofVerification = typeof verification.Type

const signedProofResponse = mutableStruct({
  entry: mutableStruct({
    algorithm: Schema.Literal('ed25519'),
    publicKeyBase64: Schema.String,
    signatureBase64: Schema.String,
  }),
})

const proofIdentityResponse = mutableStruct({
  commitSha: Schema.String,
  treeOid: Schema.String,
  matchesExpectedTree: Schema.Boolean,
  signed: Schema.Boolean,
  valid: Schema.Boolean,
  checks: Schema.optional(Schema.Number),
  failed: Schema.optional(Schema.Number),
  reason: Schema.optional(Schema.String),
})
export type ProofIdentity = typeof proofIdentityResponse.Type

export type ProofLookupOptions = {
  checkoutId?: string
  expectedTreeOid?: string
}

/** Proofs are Git notes, so the computer reads them through one thread's checkout. */
export const listSignedCommits = (
  client: FleetClient,
  taskId: string,
  options?: Pick<ProofLookupOptions, 'checkoutId'>,
) =>
  callFleet(
    client,
    'proof-ledger',
    {
      action: 'list',
      ...(options?.checkoutId ? { checkoutId: options.checkoutId } : {}),
    },
    signedCommits,
    { taskId },
  )
export const verifyProof = (
  client: FleetClient,
  taskId: string,
  commitSha: string,
  options?: ProofLookupOptions,
) =>
  callFleet(
    client,
    'proof-ledger',
    {
      action: 'verify',
      commitSha,
      ...(options?.checkoutId ? { checkoutId: options.checkoutId } : {}),
      ...(options?.expectedTreeOid ? { expectedTreeOid: options.expectedTreeOid } : {}),
    },
    verification,
    { taskId },
  )
export const signProof = (
  client: FleetClient,
  taskId: string,
  commitSha: string,
  options?: ProofLookupOptions,
) =>
  callFleet(
    client,
    'proof-ledger',
    {
      action: 'sign',
      commitSha,
      ...(options?.checkoutId ? { checkoutId: options.checkoutId } : {}),
      ...(options?.expectedTreeOid ? { expectedTreeOid: options.expectedTreeOid } : {}),
    },
    signedProofResponse,
    { taskId },
  )
export async function resolveProofIdentity(
  client: FleetClient,
  taskId: string,
  options?: ProofLookupOptions & { commitSha?: string },
): Promise<FleetResult<ProofIdentity>> {
  const access = fleetFeatureAccess(client.snapshot, 'proof-ledger', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  if (!client.snapshot?.proofIdentityResolutionSupported) {
    return {
      status: 'unavailable',
      reason: 'update',
      message: client.uiText('Update this computer to resolve checkout proof identity.'),
    }
  }
  return callFleet(
    client,
    'proof-ledger',
    {
      action: 'resolve',
      ...(options?.commitSha ? { commitSha: options.commitSha } : {}),
      ...(options?.checkoutId ? { checkoutId: options.checkoutId } : {}),
      ...(options?.expectedTreeOid ? { expectedTreeOid: options.expectedTreeOid } : {}),
    },
    proofIdentityResponse,
    { taskId },
  )
}

const app = mutableStruct({ app: sovereignAppSchema })
const apps = mutableStruct({ apps: mutableArray(sovereignAppSchema) })

export const listSovereignApps = (client: FleetClient, repositoryId: string) =>
  callFleet(client, 'sovereign-apps', { action: 'list' }, apps, { repositoryId })
export async function listAllSovereignApps(
  client: FleetClient,
): Promise<FleetResult<typeof apps.Type>> {
  const access = fleetFeatureAccess(client.snapshot, 'sovereign-apps', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  return {
    status: 'ready',
    data: await client.request('/api/sovereign-apps', undefined, apps, 'GET'),
  }
}
export const createSovereignApp = (
  client: FleetClient,
  repositoryId: string,
  input: Required<Pick<SovereignAppToolInput, 'slug' | 'name' | 'uiEntryKind' | 'uiSource'>> &
    Pick<SovereignAppToolInput, 'description' | 'pinnedDesktop'>,
) => callFleet(client, 'sovereign-apps', { action: 'create', ...input }, app, { repositoryId })
export const rollbackSovereignApp = (
  client: FleetClient,
  repositoryId: string | undefined,
  appId: string,
) =>
  callFleet(
    client,
    'sovereign-apps',
    { action: 'rollback', appId },
    app,
    repositoryId ? { repositoryId } : {},
  )
export async function rollbackSovereignAppToVersion(
  client: FleetClient,
  appId: string,
  targetVersion: number,
): Promise<FleetResult<typeof app.Type>> {
  const access = fleetFeatureAccess(client.snapshot, 'sovereign-apps', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  return {
    status: 'ready',
    data: await client.request('/api/sovereign-apps/rollback', { id: appId, targetVersion }, app),
  }
}
export const pinSovereignApp = (
  client: FleetClient,
  repositoryId: string | undefined,
  appId: string,
  pins: { pinnedDesktop?: boolean; pinnedMobile?: boolean },
) =>
  callFleet(
    client,
    'sovereign-apps',
    { action: 'set_pin', appId, ...pins },
    app,
    repositoryId ? { repositoryId } : {},
  )

const sovereignAppLaunchResponse = mutableStruct({
  app: sovereignAppSchema,
  tables: mutableArray(Schema.String),
  previewRows: Schema.Record(
    Schema.String,
    mutableArray(Schema.Record(Schema.String, Schema.Unknown)),
  ),
  a2uiSurface: Schema.optional(Schema.Unknown),
})
export type SovereignAppLaunchData = typeof sovereignAppLaunchResponse.Type

const sovereignAppQueryResponse = mutableStruct({
  appId: Schema.String,
  columns: mutableArray(Schema.String),
  rows: mutableArray(Schema.Record(Schema.String, Schema.Unknown)),
  truncated: Schema.Boolean,
  rowCount: Schema.Number,
})
export type SovereignAppQueryData = typeof sovereignAppQueryResponse.Type

export const launchSovereignApp = (client: FleetClient, appId: string, repositoryId?: string) =>
  callFleet(
    client,
    'sovereign-apps',
    { action: 'launch', appId },
    sovereignAppLaunchResponse,
    repositoryId ? { repositoryId } : {},
    undefined,
    'sovereign-app-runner',
  )

export const querySovereignApp = (
  client: FleetClient,
  appId: string,
  sql: string,
  repositoryId?: string,
) =>
  callFleet(
    client,
    'sovereign-apps',
    { action: 'query', appId, sql },
    sovereignAppQueryResponse,
    repositoryId ? { repositoryId } : {},
    undefined,
    'sovereign-app-runner',
  )

const program = mutableStruct({ program: missionProgramSchema })
const programs = mutableStruct({ programs: mutableArray(missionProgramSchema) })

export const listMissionPrograms = (client: FleetClient) =>
  callFleet(client, 'mission-programs', { action: 'list' }, programs)
export const setMissionPaused = (client: FleetClient, programId: string, paused: boolean) =>
  callFleet(client, 'mission-programs', { action: paused ? 'pause' : 'resume', programId }, program)

export const createMissionProgram = (
  client: FleetClient,
  input: Required<
    Pick<MissionProgramToolInput, 'name' | 'repositoryIds' | 'dailySpendCapUsd' | 'dailyRetryCap'>
  >,
) => callFleet(client, 'mission-programs', { action: 'create', ...input }, program)

const vault = mutableStruct({ vault: clientVaultSchema })
const vaults = mutableStruct({ vaults: mutableArray(clientVaultSchema) })

export const listClientVaults = (client: FleetClient) =>
  callFleet(client, 'client-vaults', { action: 'list' }, vaults)
export const createClientVault = (
  client: FleetClient,
  input: Required<Pick<ClientVaultToolInput, 'name' | 'repositoryIds' | 'strictIsolation'>>,
) => callFleet(client, 'client-vaults', { action: 'create', ...input }, vault)

const vaultIsolationStatus = mutableStruct({
  vaultId: Schema.String,
  name: Schema.String,
  strictIsolation: Schema.Boolean,
  isolationRoot: Schema.String,
  exists: Schema.Boolean,
  env: Schema.Record(Schema.String, Schema.String),
  repositoryIds: mutableArray(Schema.String),
})
export const readClientVaultIsolation = (client: FleetClient, vaultId: string) =>
  callFleet(client, 'client-vaults', { action: 'isolation_status', vaultId }, vaultIsolationStatus)

export const readIntentDiff = (client: FleetClient, target: FleetTarget) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'intent_diff' },
    mutableStruct({ groups: mutableArray(intentDiffGroupSchema) }),
    target,
  )
/** `dryRun` keeps this a preview: no branch or pull request is created. */
export const previewStackPlan = (client: FleetClient, target: FleetTarget) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'stack_plan', dryRun: true },
    mutableStruct({ slices: mutableArray(stackedPrSliceSchema) }),
    target,
  )
export const runRedTeamReview = (client: FleetClient, target: FleetTarget) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'red_team_review' },
    mutableStruct({ findings: mutableArray(redTeamFindingSchema) }),
    target,
  )
export const readFileLocks = (client: FleetClient, repositoryId: string) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'file_locks' },
    mutableStruct({
      claims: mutableArray(fileOwnershipClaimSchema),
      collisions: mutableArray(fileCollisionAlertSchema),
    }),
    { repositoryId },
  )
/** The computer reads the packages and Git history of one thread's checkout. */
export const readArchitecture = (client: FleetClient, taskId: string) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'arch_twin' },
    mutableStruct({ nodes: mutableArray(architectureTwinNodeSchema) }),
    { taskId },
  )

const localModels = mutableStruct({ models: mutableArray(localModelPoolEntrySchema) })
export const listLocalModels = (client: FleetClient) =>
  callFleet(client, 'frontier-workflows', { action: 'local_models' }, localModels)
/** The computer manages one local model, so the command names no model. */
export const setLocalModelLoaded = (client: FleetClient, loaded: boolean) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'local_models', target: loaded ? 'load' : 'unload' },
    localModels,
  )

export const listBenchmarks = (client: FleetClient, repositoryId: string) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'eval_arena' },
    mutableStruct({ benchmarks: mutableArray(privateEvalBenchmarkSchema) }),
    { repositoryId },
  )
/** Save a finished thread as a benchmark. The command decides if an attempt passes. */
export const saveBenchmark = (
  client: FleetClient,
  taskId: string,
  input: { name: string; verifyCommand: string },
) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'eval_arena', target: input.name, command: input.verifyCommand },
    mutableStruct({ benchmark: privateEvalBenchmarkSchema }),
    { taskId },
  )

const roomPacketKinds = ['offer', 'answer', 'ice', 'encrypted_comment', 'encrypted_review'] as const
const roomMessages = mutableStruct({
  roomId: Schema.String,
  activePeerCount: Schema.Number,
  cursor: Schema.Number,
  packets: mutableArray(
    mutableStruct({
      seq: Schema.Number,
      kind: Schema.Literals(roomPacketKinds),
      data: Schema.String,
    }),
  ),
})
export type PairRoomMessages = typeof roomMessages.Type
export type PairRoomPacket = { kind: (typeof roomPacketKinds)[number]; data: string }

const pairRoom = <S extends Schema.Codec<unknown, unknown>>(
  client: FleetClient,
  taskId: string,
  details: Record<string, unknown>,
  schema: S,
) => callFleet(client, 'frontier-workflows', { action: 'pair_room' }, schema, { taskId }, details)
export const openPairRoom = (client: FleetClient, taskId: string) =>
  pairRoom(client, taskId, { operation: 'create' }, pairReviewRoomSchema)
export const joinPairRoom = (
  client: FleetClient,
  taskId: string,
  roomId: string,
  pairingCode: string,
) => pairRoom(client, taskId, { operation: 'join', roomId, pairingCode }, roomMessages)
/** The computer relays packets. It cannot read an encrypted comment. */
export const sendToPairRoom = (
  client: FleetClient,
  taskId: string,
  roomId: string,
  packet: PairRoomPacket,
) => pairRoom(client, taskId, { operation: 'send', roomId, packet }, roomMessages)
export const readPairRoom = (client: FleetClient, taskId: string, roomId: string, after: number) =>
  pairRoom(client, taskId, { operation: 'read', roomId, after }, roomMessages)
export const closePairRoom = (client: FleetClient, taskId: string, roomId: string) =>
  pairRoom(
    client,
    taskId,
    { operation: 'close', roomId },
    mutableStruct({ closed: Schema.Boolean }),
  )

const recording = mutableStruct({
  enabled: Schema.Boolean,
  frames: mutableArray(botDvrFrameSchema),
})
export const readBotRecording = (client: FleetClient, botId: string) =>
  callFleet(client, 'frontier-workflows', { action: 'bot_dvr', botId }, recording, {
    taskId: botId,
  })
export const setBotRecording = (client: FleetClient, botId: string, enabled: boolean) =>
  callFleet(
    client,
    'frontier-workflows',
    { action: 'bot_dvr', botId },
    recording,
    { taskId: botId },
    { enabled },
  )

const tacticCommonsSummary = mutableStruct({
  capsules: mutableArray(tacticCapsuleSchema),
  forks: mutableArray(behavioralForkSchema),
  verdicts: mutableArray(blindProvingVerdictSchema),
  trustedPeers: Schema.optional(mutableArray(tacticPeerTrustSchema)),
  publicKeyBase64: Schema.optional(Schema.String),
})
const tacticBundleResponse = mutableStruct({ bundle: tacticCommonsBundleSchema })
const tacticPeerResponse = mutableStruct({ peer: tacticPeerTrustSchema })
const tacticBundleSyncResponse = mutableStruct({
  bundleId: Schema.String,
  publisherPeerId: Schema.String,
  admitted: mutableArray(tacticCapsuleSchema),
  rejected: mutableArray(
    mutableStruct({ capsuleId: Schema.String, code: Schema.String, reason: Schema.String }),
  ),
})
export const listTacticCommons = (client: FleetClient) =>
  callFleet(client, 'tactic-commons', { action: 'list' }, tacticCommonsSummary)
export const exportTacticCommonsBundle = (client: FleetClient, verifiedOnly = false) =>
  callFleet(
    client,
    'tactic-commons',
    { action: 'export_bundle' },
    tacticBundleResponse,
    {},
    verifiedOnly ? { verifiedOnly: true } : undefined,
    'proof-carrying-protocols',
  )
export const trustTacticCommonsPeer = (
  client: FleetClient,
  input: { peerId: string; name?: string; publicKeyBase64: string; maxImportsPerHour?: number },
) =>
  callFleet(
    client,
    'tactic-commons',
    { action: 'trust_peer', ...input },
    tacticPeerResponse,
    {},
    undefined,
    'proof-carrying-protocols',
  )
export const revokeTacticCommonsPeer = (client: FleetClient, peerId: string) =>
  callFleet(
    client,
    'tactic-commons',
    { action: 'revoke_peer_trust', peerId },
    tacticPeerResponse,
    {},
    undefined,
    'proof-carrying-protocols',
  )
export const syncTacticCommonsPeer = (
  client: FleetClient,
  mirrorUrl: string,
  bearerToken?: string,
) =>
  callFleet(
    client,
    'tactic-commons',
    { action: 'sync_peer_bundle', mirrorUrl },
    tacticBundleSyncResponse,
    {},
    bearerToken ? { bearerToken } : undefined,
    'proof-carrying-protocols',
  )

const sovereigntyState = mutableStruct({
  beliefs: mutableArray(compiledBeliefSchema),
  witnesses: mutableArray(distinguishingWitnessSchema),
  darkCodeReports: mutableArray(darkCodeReportSchema),
})
const compiledWitness = mutableStruct({ witness: distinguishingWitnessSchema })
const beliefRecord = mutableStruct({ belief: compiledBeliefSchema })
const removedBelief = mutableStruct({ removed: Schema.Literal(true), beliefId: Schema.String })

export const listSovereigntyState = (client: FleetClient, target: FleetTarget = {}) =>
  callFleet(
    client,
    'counterfactual-sovereignty',
    { action: 'list_beliefs' },
    sovereigntyState,
    target,
  )
export const compileWitnessChoice = (
  client: FleetClient,
  taskId: string,
  witnessId: string,
  chosenCandidateId: string,
) =>
  callFleet(
    client,
    'counterfactual-sovereignty',
    { action: 'compile_choice', witnessId, chosenCandidateId },
    compiledWitness,
    { taskId },
  )
export const addCompiledBelief = (
  client: FleetClient,
  target: FleetTarget,
  input: {
    label: string
    matcherKind: 'command_prefix' | 'path_glob' | 'domain' | 'action_kind'
    pattern: string
    effect: 'deny' | 'ask'
    reason: string
    scope?: 'global' | 'repository'
  },
) =>
  callFleet(
    client,
    'counterfactual-sovereignty',
    { action: 'add_belief', ...input },
    beliefRecord,
    target,
  )
export const toggleCompiledBelief = (client: FleetClient, beliefId: string, active: boolean) =>
  callFleet(
    client,
    'counterfactual-sovereignty',
    { action: 'toggle_belief', beliefId, active },
    beliefRecord,
  )
export const removeCompiledBelief = (client: FleetClient, beliefId: string) =>
  callFleet(
    client,
    'counterfactual-sovereignty',
    { action: 'remove_belief', beliefId },
    removedBelief,
  )

const compiledProtocolList = mutableStruct({
  servers: mutableArray(compiledProtocolServerSchema),
  leases: mutableArray(safeProbeLeaseSchema),
  traces: mutableArray(wireTraceEventSchema),
})
const probeLeaseResponse = mutableStruct({ lease: safeProbeLeaseSchema })
const compiledServerResponse = mutableStruct({ server: compiledProtocolServerSchema })

export const listCompiledProtocols = (client: FleetClient, host?: string) =>
  callFleet(
    client,
    'protocol-compiler',
    { action: 'list_servers', ...(host ? { host } : {}) },
    compiledProtocolList,
  )
export const issueSafeProbeLease = (
  client: FleetClient,
  host: string,
  input?: { maxRequests?: number; durationMinutes?: number },
) =>
  callFleet(
    client,
    'protocol-compiler',
    { action: 'issue_probe_lease', host, ...input },
    probeLeaseResponse,
  )
export const revokeSafeProbeLease = (client: FleetClient, leaseId: string) =>
  callFleet(
    client,
    'protocol-compiler',
    { action: 'revoke_probe_lease', leaseId },
    probeLeaseResponse,
  )
export const compileHostProtocol = (client: FleetClient, host: string, name?: string) =>
  callFleet(
    client,
    'protocol-compiler',
    { action: 'compile_server', host, ...(name ? { name } : {}) },
    compiledServerResponse,
  )

const browserCaptureResponse = mutableStruct({
  host: Schema.String,
  capturedCount: Schema.Int,
  traces: mutableArray(wireTraceEventSchema),
  server: Schema.optional(compiledProtocolServerSchema),
})
const liftedMeshwareResponse = mutableStruct({
  server: compiledProtocolServerSchema,
  kernel: protocolKernelSchema,
  channel: meshwareChannelSchema,
})

export const captureBrowserProtocolTraces = (
  client: FleetClient,
  host: string,
  options?: { taskId?: string; leaseId?: string; autoCompile?: boolean },
) =>
  callFleet(
    client,
    'protocol-compiler',
    {
      action: 'capture_from_browser',
      host,
      ...(options?.leaseId ? { leaseId: options.leaseId } : {}),
    },
    browserCaptureResponse,
    { taskId: options?.taskId },
    options?.autoCompile ? { autoCompile: true } : undefined,
    'proof-carrying-protocols',
  )

export const liftProtocolToMeshware = (
  client: FleetClient,
  serverId: string,
  options?: {
    name?: string
    actorIds?: string[]
  },
) =>
  callFleet(
    client,
    'protocol-compiler',
    {
      action: 'lift_to_meshware',
      serverId,
      ...(options?.name ? { name: options.name } : {}),
    },
    liftedMeshwareResponse,
    {},
    options?.actorIds ? { actorIds: options.actorIds } : undefined,
    'proof-carrying-protocols',
  )

const activeProbeResponse = mutableStruct({
  host: Schema.String,
  probedCount: Schema.Number,
  remainingBudget: Schema.Number,
  traces: mutableArray(wireTraceEventSchema),
  server: Schema.optional(compiledProtocolServerSchema),
})
export type ActiveProbeData = typeof activeProbeResponse.Type

export const runActiveProtocolProbe = (
  client: FleetClient,
  leaseId: string,
  baseUrl: string,
  options?: { seedPaths?: string[]; maxDepth?: number; autoCompile?: boolean; name?: string },
) =>
  callFleet(
    client,
    'protocol-compiler',
    {
      action: 'active_probe',
      leaseId,
      baseUrl,
      ...(options?.name ? { name: options.name } : {}),
    },
    activeProbeResponse,
    {},
    options?.seedPaths || options?.maxDepth !== undefined || options?.autoCompile
      ? {
          ...(options.seedPaths ? { seedPaths: options.seedPaths } : {}),
          ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
          ...(options.autoCompile ? { autoCompile: true } : {}),
        }
      : undefined,
    'peer-sync',
  )

export const peerSyncStatusSchema = mutableStruct({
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
export type PeerSyncStatusData = typeof peerSyncStatusSchema.Type

const peerSyncNowResponseSchema = mutableStruct({
  status: peerSyncStatusSchema,
  run: mutableStruct({
    ranAt: Schema.String,
    syncedChannels: Schema.Number,
    syncedTacticPeers: Schema.Number,
    discoveredPeers: Schema.Number,
    errors: mutableArray(Schema.String),
  }),
})

export async function readPeerSyncStatus(
  client: FleetClient,
): Promise<FleetResult<PeerSyncStatusData>> {
  const access = fleetFeatureAccess(client.snapshot, 'peer-sync', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  return {
    status: 'ready',
    data: await client.request('/api/peer-sync', undefined, peerSyncStatusSchema, 'GET'),
  }
}

export async function configurePeerSync(
  client: FleetClient,
  patch: {
    enabled?: boolean
    intervalSeconds?: number
    autoDiscoverPairedPeers?: boolean
    syncTactics?: boolean
  },
): Promise<FleetResult<PeerSyncStatusData>> {
  const access = fleetFeatureAccess(client.snapshot, 'peer-sync', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  return {
    status: 'ready',
    data: await client.request('/api/peer-sync', patch, peerSyncStatusSchema),
  }
}

export async function triggerPeerSyncNow(
  client: FleetClient,
): Promise<FleetResult<typeof peerSyncNowResponseSchema.Type>> {
  const access = fleetFeatureAccess(client.snapshot, 'peer-sync', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  return {
    status: 'ready',
    data: await client.request('/api/peer-sync', { action: 'sync_now' }, peerSyncNowResponseSchema),
  }
}

export async function subscribeMeshwarePeerSync(
  client: FleetClient,
  input: { channelId: string; peerUrl: string; actorId: string; peerToken?: string },
): Promise<FleetResult<PeerSyncStatusData>> {
  const access = fleetFeatureAccess(client.snapshot, 'peer-sync', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  return {
    status: 'ready',
    data: await client.request(
      '/api/peer-sync',
      { action: 'subscribe', ...input },
      peerSyncStatusSchema,
    ),
  }
}

export async function unsubscribeMeshwarePeerSync(
  client: FleetClient,
  channelId: string,
  peerUrl?: string,
): Promise<FleetResult<PeerSyncStatusData>> {
  const access = fleetFeatureAccess(client.snapshot, 'peer-sync', client.uiText)
  if (!access.available)
    return { status: 'unavailable', reason: access.reason, message: access.message }
  if (peerUrl !== undefined && !peerUrl.trim()) {
    throw new Error('Peer address cannot be empty when unsubscribing a single peer.')
  }
  return {
    status: 'ready',
    data: await client.request(
      '/api/peer-sync',
      {
        action: 'unsubscribe',
        channelId,
        ...(peerUrl !== undefined ? { peerUrl: peerUrl.trim() } : {}),
      },
      peerSyncStatusSchema,
    ),
  }
}

const meshwareList = mutableStruct({
  channels: mutableArray(meshwareChannelSchema),
  kernels: mutableArray(protocolKernelSchema),
  oracleGates: mutableArray(blindedOracleGateSchema),
  grants: Schema.optional(mutableArray(meshwarePeerGrantSchema)),
})
const issuedGrantResponse = mutableStruct({
  grant: meshwarePeerGrantSchema,
  grantToken: Schema.String,
})
const singleGrantResponse = mutableStruct({ grant: meshwarePeerGrantSchema })
const witnessAttachResponse = mutableStruct({
  channel: meshwareChannelSchema,
  kernel: protocolKernelSchema,
  previousKernelId: Schema.String,
})
const rollbackKernelResponse = mutableStruct({
  channel: meshwareChannelSchema,
  kernel: protocolKernelSchema,
})
const oracleGateResponse = mutableStruct({ gate: blindedOracleGateSchema })

export const listMeshwareChannels = (client: FleetClient) =>
  callFleet(client, 'meshware', { action: 'list_channels' }, meshwareList)

export const issueMeshwarePeerGrant = (
  client: FleetClient,
  input: {
    channelId: string
    actorId: string
    lensId: string
    label: string
    allowedTransitions?: string[]
    durationHours?: number
  },
) =>
  callFleet(
    client,
    'meshware',
    {
      action: 'issue_peer_grant',
      channelId: input.channelId,
      actorId: input.actorId,
      lensId: input.lensId,
      label: input.label,
      ...(input.durationHours ? { durationHours: input.durationHours } : {}),
    },
    issuedGrantResponse,
    {},
    input.allowedTransitions ? { allowedTransitions: input.allowedTransitions } : undefined,
    'proof-carrying-protocols',
  )

export const revokeMeshwarePeerGrant = (client: FleetClient, grantId: string) =>
  callFleet(
    client,
    'meshware',
    { action: 'revoke_peer_grant', grantId },
    singleGrantResponse,
    {},
    undefined,
    'proof-carrying-protocols',
  )

export const attachWitnessToMeshwareChannel = (
  client: FleetClient,
  input: { channelId: string; witnessId: string; label: string; checkCode: string },
) =>
  callFleet(
    client,
    'meshware',
    {
      action: 'attach_witness_invariant',
      channelId: input.channelId,
      witnessId: input.witnessId,
      label: input.label,
      sourceCode: input.checkCode,
    },
    witnessAttachResponse,
    {},
    undefined,
    'proof-carrying-protocols',
  )

export const rollbackMeshwareKernel = (client: FleetClient, channelId: string, kernelId?: string) =>
  callFleet(
    client,
    'meshware',
    { action: 'rollback_kernel', channelId, ...(kernelId ? { kernelId } : {}) },
    rollbackKernelResponse,
    {},
    undefined,
    'proof-carrying-protocols',
  )

export const verifyMeshwareOracleGate = (
  client: FleetClient,
  input: {
    channelId: string
    patchDigest: string
    testDigest: string
    oraclePassed?: boolean
    verificationScript?: string
  },
) =>
  callFleet(
    client,
    'meshware',
    {
      action: 'verify_oracle_gate',
      channelId: input.channelId,
      patchDigest: input.patchDigest,
      testDigest: input.testDigest,
      ...(input.oraclePassed !== undefined ? { oraclePassed: input.oraclePassed } : {}),
    },
    oracleGateResponse,
    {},
    input.verificationScript ? { verificationScript: input.verificationScript } : undefined,
    'proof-carrying-protocols',
  )
