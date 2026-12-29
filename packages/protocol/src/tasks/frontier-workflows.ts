import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(Schema.String, 500)

// #245-#248 Bot Computers: WebRTC signaling, Warm Standby, and DVR Scrubber
export const botWebRtcSignalSchema = mutableStruct({
  sessionId: id,
  botId: id,
  transport: Schema.Literals(['webrtc', 'http-fallback']),
  codec: Schema.Literals(['vp8', 'h264', 'jpeg-fallback']),
  targetFps: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  ),
  cdpFastPathEnabled: Schema.Boolean,
  takeoverLocked: Schema.Boolean,
  warmStandbyState: Schema.Literals(['running', 'warm-paused', 'stopped']),
})
export type BotWebRtcSignal = Schema.Schema.Type<typeof botWebRtcSignalSchema>

export const botDvrFrameSchema = mutableStruct({
  seq: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  timestamp: isoDateTime(Schema.String),
  actionKind: Schema.Literals([
    'cdp_click',
    'cua_click',
    'type',
    'navigate',
    'download',
    'takeover_paused',
  ]),
  label: shortText,
  url: Schema.optional(maxValue(Schema.String, 2000)),
  keyframeHash: Schema.optional(maxValue(Schema.String, 128)),
  redactedForTakeover: Schema.Boolean,
})
export type BotDvrFrame = Schema.Schema.Type<typeof botDvrFrameSchema>

// #253-#256 Warm CoW Pool, Adaptive Routing, Prompt Cache Telemetry, Working-State Handoff Packet
export const worktreeWarmPoolEntrySchema = mutableStruct({
  repositoryId: id,
  worktreePath: maxValue(Schema.String, 1000),
  baseCommit: maxValue(Schema.String, 128),
  status: Schema.Literals(['warming', 'ready', 'claimed', 'invalidated']),
  warmedAt: isoDateTime(Schema.String),
})
export type WorktreeWarmPoolEntry = Schema.Schema.Type<typeof worktreeWarmPoolEntrySchema>

export const complexityRoutingDecisionSchema = mutableStruct({
  taskId: id,
  recommendedTier: Schema.Literals(['local', 'fast', 'balanced', 'frontier']),
  estimatedSavingsPct: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  escalatedOnRetry: Schema.Boolean,
  rationale: shortText,
  promptCacheHitRatio: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
})
export type ComplexityRoutingDecision = Schema.Schema.Type<typeof complexityRoutingDecisionSchema>

export const workingStatePacketSchema = mutableStruct({
  taskId: id,
  goal: maxValue(Schema.String, 2000),
  lockedDecisions: maxValue(mutableArray(shortText), 24),
  activeDiffSummary: maxValue(Schema.String, 4000),
  verifiedChecks: maxValue(mutableArray(shortText), 24),
  rejectedHypotheses: maxValue(mutableArray(shortText), 24),
  openTodos: maxValue(mutableArray(shortText), 32),
  preservedTerminalIds: maxValue(mutableArray(id), 16),
  createdAt: isoDateTime(Schema.String),
})
export type WorkingStatePacket = Schema.Schema.Type<typeof workingStatePacketSchema>

// #257-#259 Intent Diff, Stacked-PR Slicer, Red-Team Pre-Review
export const intentDiffGroupSchema = mutableStruct({
  id,
  title: shortText,
  category: Schema.Literals(['contract', 'runtime', 'ui', 'tests', 'config', 'cleanup']),
  summary: maxValue(Schema.String, 2000),
  files: maxValue(mutableArray(maxValue(Schema.String, 500)), 100),
  callerCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  blastRadiusScore: Schema.Number.pipe(
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  ),
  proofStatus: Schema.Literals(['verified', 'unverified', 'failed']),
  foldedByDefault: Schema.Boolean,
})
export type IntentDiffGroup = Schema.Schema.Type<typeof intentDiffGroupSchema>

export const stackedPrSliceSchema = mutableStruct({
  order: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  branchName: maxValue(minValue(Schema.String, 1), 160),
  title: shortText,
  files: maxValue(mutableArray(maxValue(Schema.String, 500)), 100),
  dependsOnOrder: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  compilesCleanly: Schema.Boolean,
})
export type StackedPrSlice = Schema.Schema.Type<typeof stackedPrSliceSchema>

export const redTeamFindingSchema = mutableStruct({
  id,
  severity: Schema.Literals(['critical', 'high', 'medium']),
  category: Schema.Literals(['bug', 'security', 'invariant', 'contract', 'race']),
  filePath: maxValue(Schema.String, 500),
  line: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  title: shortText,
  reproSummary: maxValue(Schema.String, 2000),
  reviewerModel: maxValue(Schema.String, 120),
  executableExploitVerified: Schema.Boolean,
})
export type RedTeamFinding = Schema.Schema.Type<typeof redTeamFindingSchema>

// #261 Live File-Ownership Lock Graph
export const fileOwnershipClaimSchema = mutableStruct({
  filePath: maxValue(minValue(Schema.String, 1), 500),
  taskId: id,
  taskTitle: shortText,
  repositoryId: id,
  mode: Schema.Literals(['advisory', 'exclusive']),
  claimedAt: isoDateTime(Schema.String),
})
export type FileOwnershipClaim = Schema.Schema.Type<typeof fileOwnershipClaimSchema>

export const fileCollisionAlertSchema = mutableStruct({
  filePath: maxValue(minValue(Schema.String, 1), 500),
  ownerTaskId: id,
  challengerTaskId: id,
  severity: Schema.Literals(['warning', 'blocked']),
  suggestedResolution: Schema.Literals(['worktree_isolate', 'handoff', 'serialize']),
})
export type FileCollisionAlert = Schema.Schema.Type<typeof fileCollisionAlertSchema>

// #266 Visual Token Patch, #269 Unified MDX Block Spec, #270 Normalized Entity Patch, #273 Pair Review Room
export const visualTokenPatchSchema = mutableStruct({
  sourceFile: maxValue(minValue(Schema.String, 1), 500),
  line: Schema.Number.pipe(Schema.check(Schema.isInt())),
  selector: shortText,
  beforeCss: Schema.Record(Schema.String, maxValue(Schema.String, 200)),
  afterCss: Schema.Record(Schema.String, maxValue(Schema.String, 200)),
  tokenMapping: Schema.Record(Schema.String, maxValue(Schema.String, 200)),
})
export type VisualTokenPatch = Schema.Schema.Type<typeof visualTokenPatchSchema>

export const unifiedMdxBlockSpecSchema = mutableStruct({
  kind: Schema.Literals(['Checklist', 'Steps', 'Table', 'MetricGrid', 'Finding']),
  version: Schema.Literal(1),
  title: Schema.optional(shortText),
  ariaRole: maxValue(Schema.String, 64),
  items: maxValue(mutableArray(Schema.Record(Schema.String, Schema.Unknown)), 100),
})
export type UnifiedMdxBlockSpec = Schema.Schema.Type<typeof unifiedMdxBlockSpecSchema>

export const normalizedEntityPatchSchema = mutableStruct({
  revision: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  entityKind: Schema.Literals([
    'task',
    'message_chunk',
    'tool_call',
    'approval',
    'bot',
    'terminal',
    'file_lock',
  ]),
  entityId: id,
  op: Schema.Literals(['upsert', 'patch', 'delete']),
  payload: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  timestamp: isoDateTime(Schema.String),
})
export type NormalizedEntityPatch = Schema.Schema.Type<typeof normalizedEntityPatchSchema>

export const pairReviewCommentSchema = mutableStruct({
  id,
  roomId: id,
  authorLabel: maxValue(minValue(Schema.String, 1), 120),
  filePath: maxValue(Schema.String, 500),
  line: Schema.Number.pipe(Schema.check(Schema.isInt())),
  body: maxValue(minValue(Schema.String, 1), 4000),
  status: Schema.Literals(['pending', 'accepted', 'dismissed']),
  createdAt: isoDateTime(Schema.String),
})
export type PairReviewComment = Schema.Schema.Type<typeof pairReviewCommentSchema>

export const pairReviewRoomSchema = mutableStruct({
  id,
  taskId: id,
  pairingCode: maxValue(minValue(Schema.String, 6), 64),
  transport: Schema.Literals(['lan-sse', 'tailscale-sse', 'webrtc-e2ee']),
  ownerOnlyExecution: Schema.Literal(true),
  activePeerCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  expiresAt: isoDateTime(Schema.String),
  comments: maxValue(mutableArray(pairReviewCommentSchema), 100),
})
export type PairReviewRoom = Schema.Schema.Type<typeof pairReviewRoomSchema>

// #274-#298 Frontier Workflows
export const computeMeshCapabilityTagSchema = Schema.Literals([
  'macos-xcode',
  'linux-docker',
  'gpu-local',
  'ios-device',
  'android-device',
  'high-ram',
])
export type ComputeMeshCapabilityTag = Schema.Schema.Type<typeof computeMeshCapabilityTagSchema>

export const computeMeshRouteSchema = mutableStruct({
  stepId: id,
  requiredCapability: computeMeshCapabilityTagSchema,
  selectedRuntimeId: id,
  selectedRuntimeName: shortText,
  estimatedDeltaBytes: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  reason: shortText,
})
export type ComputeMeshRoute = Schema.Schema.Type<typeof computeMeshRouteSchema>

export const architectureTwinNodeSchema = mutableStruct({
  id,
  label: shortText,
  kind: Schema.Literals(['package', 'route', 'table', 'queue', 'ui_surface']),
  churnCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  blastRadius: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  dependencies: maxValue(mutableArray(id), 64),
  layerViolation: Schema.Boolean,
})
export type ArchitectureTwinNode = Schema.Schema.Type<typeof architectureTwinNodeSchema>

export const localModelPoolEntrySchema = mutableStruct({
  id,
  name: shortText,
  backend: Schema.Literals(['mlx', 'llama.cpp', 'vllm', 'onnx']),
  runtimeId: id,
  vramMb: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  loaded: Schema.Boolean,
  roles: maxValue(
    mutableArray(
      Schema.Literals(['title', 'diff_cluster', 'redaction', 'routing', 'coding', 'vision']),
    ),
    6,
  ),
})
export type LocalModelPoolEntry = Schema.Schema.Type<typeof localModelPoolEntrySchema>

export const compiledBotSkillSchema = mutableStruct({
  id,
  botId: id,
  name: shortText,
  triggerPattern: shortText,
  compiledCode: maxValue(Schema.String, 32000),
  runCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  selfHealCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  estimatedUsdSaved: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  updatedAt: isoDateTime(Schema.String),
})
export type CompiledBotSkill = Schema.Schema.Type<typeof compiledBotSkillSchema>

export const privateEvalBenchmarkSchema = mutableStruct({
  id,
  name: shortText,
  repositoryId: id,
  baseCommit: maxValue(Schema.String, 128),
  prompt: maxValue(Schema.String, 4000),
  verifyCommand: shortText,
  createdAt: isoDateTime(Schema.String),
})
export type PrivateEvalBenchmark = Schema.Schema.Type<typeof privateEvalBenchmarkSchema>

/** Detect overlapping active file ownership claims across distinct tasks in the same repo. */
export function detectFileOwnershipCollisions(
  claims: readonly FileOwnershipClaim[],
): FileCollisionAlert[] {
  const byKey = new Map<string, FileOwnershipClaim[]>()
  for (const claim of claims) {
    const key = `${claim.repositoryId}\0${claim.filePath}`
    const list = byKey.get(key)
    if (list) list.push(claim)
    else byKey.set(key, [claim])
  }
  const alerts: FileCollisionAlert[] = []
  for (const group of byKey.values()) {
    const distinct = group.filter(
      (item, idx) => group.findIndex((other) => other.taskId === item.taskId) === idx,
    )
    if (distinct.length < 2) continue
    const owner = distinct[0]!
    for (const challenger of distinct.slice(1)) {
      const exclusive = owner.mode === 'exclusive' || challenger.mode === 'exclusive'
      alerts.push({
        filePath: owner.filePath,
        ownerTaskId: owner.taskId,
        challengerTaskId: challenger.taskId,
        severity: exclusive ? 'blocked' : 'warning',
        suggestedResolution: exclusive ? 'serialize' : 'worktree_isolate',
      })
    }
  }
  return alerts
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)

export const frontierOpsToolInputSchema = strictStruct({
  action: Schema.Literals([
    'intent_diff',
    'stack_plan',
    'red_team_review',
    'file_locks',
    'mesh_route',
    'spec_proof',
    'builder_breaker',
    'fork_timeline',
    'arch_twin',
    'compile_skill',
    'digital_twin',
    'evolutionary_opt',
    'local_models',
    'eval_arena',
    'lockstep_drift',
    'migration_plan',
    'red_team_daemon',
    'pair_room',
    'bot_dvr',
    'warm_pool',
  ]),
  repositoryId: Schema.optional(id),
  taskId: Schema.optional(id),
  botId: Schema.optional(id),
  target: Schema.optional(toolShortText),
  capability: Schema.optional(
    Schema.Literals([
      'macos-xcode',
      'linux-docker',
      'gpu-local',
      'ios-device',
      'android-device',
      'high-ram',
    ]),
  ),
  command: Schema.optional(toolShortText),
  dryRun: Schema.optional(Schema.Boolean),
})
export type FrontierOpsToolInput = Schema.Schema.Type<typeof frontierOpsToolInputSchema>
