import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

// ---------------------------------------------------------------------------
// #32 Dual-Model Orchestrator mode (Planner + Fast/Local Executor)
// ---------------------------------------------------------------------------

export const orchestratorRoleModelSchema = mutableStruct({
  provider: maxValue(minValue(Schema.String, 1), 64),
  model: maxValue(minValue(Schema.String, 1), 160),
  effort: Schema.optional(Schema.Literals(['low', 'medium', 'high', 'max'])),
})
export type OrchestratorRoleModel = Schema.Schema.Type<typeof orchestratorRoleModelSchema>

export const orchestratorPresetSchema = mutableStruct({
  enabled: Schema.Boolean,
  planner: orchestratorRoleModelSchema,
  executor: orchestratorRoleModelSchema,
  escalateOnTestFailure: Schema.Boolean,
  maxExecutorStepsPerPlan: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
})
export type OrchestratorPreset = Schema.Schema.Type<typeof orchestratorPresetSchema>

// ---------------------------------------------------------------------------
// #33 Scriptable Dynamic Multi-Agent Workflows (/run-workflow)
// ---------------------------------------------------------------------------

export const dynamicWorkflowAgentStateSchema = Schema.Literals([
  'pending',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'skipped',
])
export type DynamicWorkflowAgentState = Schema.Schema.Type<typeof dynamicWorkflowAgentStateSchema>

export const dynamicWorkflowAgentSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  phaseId: maxValue(minValue(Schema.String, 1), 120),
  role: maxValue(minValue(Schema.String, 1), 160),
  prompt: maxValue(Schema.String, 8000),
  state: dynamicWorkflowAgentStateSchema,
  resultSummary: Schema.optional(maxValue(Schema.String, 4000)),
  error: Schema.optional(maxValue(Schema.String, 1000)),
  childTaskId: Schema.optional(maxValue(Schema.String, 160)),
})
export type DynamicWorkflowAgent = Schema.Schema.Type<typeof dynamicWorkflowAgentSchema>

export const dynamicWorkflowPhaseSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  title: maxValue(minValue(Schema.String, 1), 200),
  mode: Schema.Literals(['parallel', 'pipeline']),
  status: Schema.Literals(['pending', 'running', 'completed', 'failed', 'cancelled']),
  logs: mutableArray(maxValue(Schema.String, 500)),
})
export type DynamicWorkflowPhase = Schema.Schema.Type<typeof dynamicWorkflowPhaseSchema>

export const dynamicWorkflowRunSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  title: maxValue(minValue(Schema.String, 1), 240),
  script: maxValue(minValue(Schema.String, 1), 64_000),
  approved: Schema.Boolean,
  status: Schema.Literals(['awaiting_approval', 'running', 'completed', 'failed', 'cancelled']),
  phases: mutableArray(dynamicWorkflowPhaseSchema),
  agents: mutableArray(dynamicWorkflowAgentSchema),
  savedTemplateName: Schema.optional(maxValue(Schema.String, 120)),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type DynamicWorkflowRun = Schema.Schema.Type<typeof dynamicWorkflowRunSchema>

export function planDynamicWorkflowResume(run: DynamicWorkflowRun): {
  skipAgentIds: string[]
  rerunAgentIds: string[]
} {
  const skipAgentIds: string[] = []
  const rerunAgentIds: string[] = []
  for (const agent of run.agents) {
    if (agent.state === 'completed') skipAgentIds.push(agent.id)
    else rerunAgentIds.push(agent.id)
  }
  return { skipAgentIds, rerunAgentIds }
}

// ---------------------------------------------------------------------------
// #34 Shared-Board Agent Swarms (/swarm)
// ---------------------------------------------------------------------------

export const swarmMemberStateSchema = Schema.Literals(['working', 'waiting', 'stopped', 'killed'])
export type SwarmMemberState = Schema.Schema.Type<typeof swarmMemberStateSchema>

export const swarmMemberSchema = mutableStruct({
  name: maxValue(minValue(Schema.String, 1), 40),
  role: Schema.Literals(['coordinator', 'worker', 'verifier', 'monitor']),
  model: maxValue(minValue(Schema.String, 1), 160),
  workspace: Schema.Literals(['inherit', 'share', 'branch']),
  state: swarmMemberStateSchema,
  brief: maxValue(Schema.String, 4000),
  worktreePath: Schema.optional(maxValue(Schema.String, 1024)),
})
export type SwarmMember = Schema.Schema.Type<typeof swarmMemberSchema>

export const swarmBoardPostSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  author: maxValue(minValue(Schema.String, 1), 40),
  mentions: mutableArray(maxValue(Schema.String, 40)),
  body: maxValue(minValue(Schema.String, 1), 8000),
  createdAt: isoDateTime(Schema.String),
})
export type SwarmBoardPost = Schema.Schema.Type<typeof swarmBoardPostSchema>

export const swarmSessionSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  title: maxValue(minValue(Schema.String, 1), 200),
  members: mutableArray(swarmMemberSchema),
  posts: mutableArray(swarmBoardPostSchema),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type SwarmSession = Schema.Schema.Type<typeof swarmSessionSchema>

export function extractSwarmMentions(body: string, roster: readonly string[]): string[] {
  const valid = new Set(roster.map((r) => r.toLowerCase()))
  const found = new Set<string>()
  const re = /(?:^|[\s(])@([a-z0-9][a-z0-9_-]{0,31})\b/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(body)) !== null) {
    const token = match[1]!.toLowerCase()
    if (token === 'all') {
      for (const name of roster) found.add(name)
    } else if (valid.has(token)) {
      const exact = roster.find((r) => r.toLowerCase() === token)
      if (exact) found.add(exact)
    }
  }
  return [...found]
}

export function canHotSwapSwarmModel(member: SwarmMember): {
  allowed: boolean
  reason?: string
} {
  if (member.state === 'killed') {
    return { allowed: false, reason: 'Killed swarm members cannot switch models.' }
  }
  if (member.state === 'working') {
    return {
      allowed: false,
      reason: 'Wait until the member finishes its current turn before swapping models.',
    }
  }
  return { allowed: true }
}

// ---------------------------------------------------------------------------
// #35 Preserved failed subagents, #36 Child wakeups, #37 Sandbox workspace reuse
// ---------------------------------------------------------------------------

export const preservedSubagentSchema = mutableStruct({
  subagentId: maxValue(minValue(Schema.String, 1), 160),
  parentTaskId: maxValue(minValue(Schema.String, 1), 160),
  role: maxValue(minValue(Schema.String, 1), 160),
  failureReason: maxValue(minValue(Schema.String, 1), 2000),
  worktreePath: Schema.optional(maxValue(Schema.String, 1024)),
  branch: Schema.optional(maxValue(Schema.String, 256)),
  preservedAt: isoDateTime(Schema.String),
  resumedCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type PreservedSubagent = Schema.Schema.Type<typeof preservedSubagentSchema>

export const childWakeupEventSchema = mutableStruct({
  childTaskId: maxValue(minValue(Schema.String, 1), 160),
  parentTaskId: maxValue(minValue(Schema.String, 1), 160),
  outcome: Schema.Literals(['completed', 'failed', 'needs_input']),
  summary: maxValue(Schema.String, 2000),
  wokeParent: Schema.Boolean,
  at: isoDateTime(Schema.String),
})
export type ChildWakeupEvent = Schema.Schema.Type<typeof childWakeupEventSchema>

export const sandboxWorkspaceModeSchema = Schema.Literals(['new_worktree', 'reuse_existing'])
export type SandboxWorkspaceMode = Schema.Schema.Type<typeof sandboxWorkspaceModeSchema>

// ---------------------------------------------------------------------------
// #38 Bot Asks Ledger, #39 Automation Run Summary, #40 Supervised Sidecars,
// #41 Host User Profile, #42 Project-Scoped Agent Isolation, #43 Neural TTS, #44 Audit CSV
// ---------------------------------------------------------------------------

export const botAskStateSchema = Schema.Literals(['waiting', 'answered', 'delivered', 'dismissed'])
export type BotAskState = Schema.Schema.Type<typeof botAskStateSchema>

export const botAskRecordSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  botId: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  prompt: maxValue(minValue(Schema.String, 1), 2000),
  state: botAskStateSchema,
  answerText: Schema.optional(maxValue(Schema.String, 4000)),
  createdAt: isoDateTime(Schema.String),
  answeredAt: Schema.optional(isoDateTime(Schema.String)),
  deliveredAt: Schema.optional(isoDateTime(Schema.String)),
})
export type BotAskRecord = Schema.Schema.Type<typeof botAskRecordSchema>

export function transitionBotAskState(
  record: BotAskRecord,
  next: 'answered' | 'delivered' | 'dismissed',
  nowIso: string,
  answerText?: string,
): BotAskRecord {
  if (next === 'answered') {
    return {
      ...record,
      state: 'answered',
      answerText: answerText ?? record.answerText,
      answeredAt: nowIso,
    }
  }
  if (next === 'delivered') {
    return {
      ...record,
      state: 'delivered',
      deliveredAt: nowIso,
    }
  }
  return { ...record, state: 'dismissed' }
}

export const automationRunActionSchema = mutableStruct({
  kind: Schema.Literals(['file_edit', 'pr_action', 'message_sent', 'api_call', 'command']),
  target: maxValue(minValue(Schema.String, 1), 400),
  summary: maxValue(minValue(Schema.String, 1), 500),
  at: isoDateTime(Schema.String),
})
export type AutomationRunAction = Schema.Schema.Type<typeof automationRunActionSchema>

export const automationRunSummarySchema = mutableStruct({
  runId: maxValue(minValue(Schema.String, 1), 160),
  automationId: maxValue(minValue(Schema.String, 1), 160),
  headline: maxValue(Schema.String, 400),
  mutationsCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  messagesSentCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  actions: mutableArray(automationRunActionSchema),
})
export type AutomationRunSummary = Schema.Schema.Type<typeof automationRunSummarySchema>

export function summarizeAutomationRun(
  runId: string,
  automationId: string,
  actions: readonly AutomationRunAction[],
): AutomationRunSummary {
  const mutationsCount = actions.filter((a) => a.kind !== 'message_sent').length
  const messagesSentCount = actions.filter((a) => a.kind === 'message_sent').length
  const headline =
    actions.length === 0
      ? 'No external mutations or messages recorded.'
      : `${mutationsCount} change${mutationsCount === 1 ? '' : 's'}, ${messagesSentCount} message${messagesSentCount === 1 ? '' : 's'} sent`
  return {
    runId,
    automationId,
    headline,
    mutationsCount,
    messagesSentCount,
    actions: [...actions],
  }
}

export const sidecarRestartPolicySchema = Schema.Literals(['always', 'on-failure', 'never'])
export type SidecarRestartPolicy = Schema.Schema.Type<typeof sidecarRestartPolicySchema>

export const sidecarConfigSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  displayName: maxValue(minValue(Schema.String, 1), 160),
  description: Schema.optional(maxValue(Schema.String, 500)),
  command: maxValue(minValue(Schema.String, 1), 512),
  args: mutableArray(maxValue(Schema.String, 512)),
  restartPolicy: sidecarRestartPolicySchema,
  enabled: Schema.Boolean,
  trusted: Schema.Boolean,
  projectId: Schema.optional(maxValue(Schema.String, 160)),
})
export type SidecarConfig = Schema.Schema.Type<typeof sidecarConfigSchema>

export const sidecarStatusSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  state: Schema.Literals(['stopped', 'running', 'crashed', 'untrusted']),
  restartCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lastError: Schema.optional(maxValue(Schema.String, 1000)),
  lastEventAt: Schema.optional(isoDateTime(Schema.String)),
})
export type SidecarStatus = Schema.Schema.Type<typeof sidecarStatusSchema>

export const hostUserProfileSchema = mutableStruct({
  aboutMe: maxValue(Schema.String, 4000),
  globalAgentRules: maxValue(Schema.String, 8000),
  updatedAt: isoDateTime(Schema.String),
})
export type HostUserProfile = Schema.Schema.Type<typeof hostUserProfileSchema>

export function filterAgentsForChatPicker<T extends { id: string; scopedRepositoryId?: string }>(
  agents: readonly T[],
  currentRepositoryId?: string,
): T[] {
  return agents.filter(
    (agent) => !agent.scopedRepositoryId || agent.scopedRepositoryId === currentRepositoryId,
  )
}

export const localNeuralTtsConfigSchema = mutableStruct({
  engine: Schema.Literals(['system', 'supertonic-local', 'onnx-local']),
  voiceId: maxValue(Schema.String, 120),
  gainDb: Schema.Number.check(Schema.isBetween({ minimum: -12, maximum: 12 })),
  speed: Schema.Number.check(Schema.isBetween({ minimum: 0.5, maximum: 2.5 })),
})
export type LocalNeuralTtsConfig = Schema.Schema.Type<typeof localNeuralTtsConfigSchema>

export interface AuditTrailRow {
  timestamp: string
  category: string
  taskId: string
  actor: string
  action: string
  outcome: string
  detail: string
}

function escapeCsvCell(value: string): string {
  // Neutralize spreadsheet formula prefixes (=, +, -, @) when exporting untrusted fields.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`
  return safe
}

export function formatAuditTrailCsv(rows: readonly AuditTrailRow[]): string {
  const header = 'timestamp,category,task_id,actor,action,outcome,detail'
  const lines = rows.map((r) =>
    [r.timestamp, r.category, r.taskId, r.actor, r.action, r.outcome, r.detail]
      .map(escapeCsvCell)
      .join(','),
  )
  return [header, ...lines].join('\n')
}
